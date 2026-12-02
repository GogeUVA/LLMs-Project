import { test, expect } from "@playwright/test";
import { fixtureApp, noOverflow } from "./diaryFixture";

test("issue #44 keeps the page and composer stationary when Enter starts and continues a chat", async ({
  page,
}) => {
  await fixtureApp(page);
  await page.route("**/api/requests/interpret", async (route) => {
    await route.fulfill({
      json: {
        status: "needs_clarification",
        message: "Which dining location would you like?",
        constraints: {},
        clarifications: [],
        unsupported_details: [],
        state: { intent: {}, asked: ["location"], awaiting: "location" },
      },
    });
  });
  await page.goto("/#chat");
  const composer = page.getByLabel("Describe your meal");
  await expect(composer).toBeVisible();
  const header = page.locator(".site-header");
  const headerBefore = await header.boundingBox();
  const composerBefore = await composer.boundingBox();
  for (let index = 0; index < 8; index += 1) {
    await composer.fill(`Find a meal ${index}`);
    await composer.press("Enter");
    await expect(
      page.getByRole("button", { name: "Send message" }),
    ).toBeVisible();
    await expect(page.getByRole("log")).toContainText(`Find a meal ${index}`);
    await expect
      .poll(async () => (await header.boundingBox())?.y)
      .toBe(headerBefore?.y);
    expect(
      Math.abs((await composer.boundingBox())!.y - composerBefore!.y),
    ).toBeLessThan(2);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
  await expect(composer).toBeFocused();
});

test("issue #44 keeps a continuous refinement chat, shows full macros, and logs a validated meal", async ({
  page,
}, testInfo) => {
  const duplicateKeys: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("same key")) duplicateKeys.push(message.text());
  });
  await fixtureApp(page);
  const state = {
    intent: { restrictions: ["vegetarian"] },
    asked: ["category"],
    awaiting: "category",
  };
  const requests: Record<string, unknown>[] = [];
  await page.route("**/api/requests/interpret", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    await route.fulfill({
      json:
        requests.length === 1
          ? {
              status: "needs_clarification",
              message: "What type of meal sounds good?",
              constraints: {},
              clarifications: [],
              unsupported_details: [],
              choices: [
                { field: "category", value: "bowl", label: "Bowl" },
                { field: "category", value: "sandwich", label: "Sandwich" },
              ],
              state,
            }
          : {
              status: "recommended",
              explanation: "This option matches your dietary requirements.",
              state: { ...state, awaiting: null },
              remaining: {
                calories_kcal: 600,
                protein_g: 40,
                carbs_g: 80,
                fat_g: 20,
              },
              meal: {
                id: "fixture-bowl",
                name: "Falafel bowl",
                location: "The Halal Shack",
                variant: "Regular",
                serving_description: "1 bowl",
                serving_size: { amount: 1, unit: "bowl" },
                nutrition_status: "unverified",
                meal_exchange_status: "unknown",
                quality_warnings: [],
                nutrition: {
                  calories_kcal: 450,
                  protein_g: 30,
                  total_carbohydrate_g: 50,
                  total_fat_g: 12,
                },
              },
            },
    });
  });
  await page.goto("/#chat");
  await page
    .getByLabel("Describe your meal")
    .fill("Find a vegetarian meal on Grounds.");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: "Bowl", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Falafel bowl" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Falafel bowl" }),
  ).toBeInViewport();
  expect(requests[1]).toMatchObject({ discovery: true, text: "Bowl", state });
  expect(requests[1]).not.toHaveProperty("history");
  await expect(
    page.getByText("You: Find a vegetarian meal on Grounds.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "After this meal" }),
  ).toContainText("150 kcal left");
  await expect(page.getByLabel("Nutrition highlights")).toContainText("12 g");
  await noOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("meal-discovery.png"),
    fullPage: true,
  });
  await page.getByText("Full nutrition information", { exact: true }).click();
  await noOverflow(page);
  await page.getByRole("button", { name: "Log meal", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(duplicateKeys).toEqual([]);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Log meal", exact: true })
    .click();
  await expect(page.getByRole("status")).toHaveText("Meal logged.");
  await page.getByRole("link", { name: "View diary" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Find a meal on Grounds" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("log", { name: "Meal conversation" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Food diary", exact: true })
      .getByText("Falafel bowl", { exact: true }),
  ).toBeVisible();
});
