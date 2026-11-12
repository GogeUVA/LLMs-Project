import { expect, test } from "@playwright/test";
import { fixtureApp, noOverflow } from "./diaryFixture";

test.use({ timezoneId: "America/New_York" });
test("issue #26 edits and removes a logged portion with accessible controls", async ({
  page,
}, testInfo) => {
  await fixtureApp(page);
  await page.goto("/#nutrition");
  await expect(
    page.getByRole("heading", { name: "Nutrition", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Fixture bowl")).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: `/private/tmp/hoos-diary-${testInfo.project.name}.png`,
    fullPage: true,
  });
  const edit = page.getByRole("button", { name: "Edit Fixture bowl" });
  await edit.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Servings")).toBeFocused();
  await dialog.getByLabel("Servings").fill("0.5");
  await dialog.getByRole("button", { name: "Save portion" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Calories", exact: true })
      .getByText("200", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove Fixture bowl" }).click();
  await expect(page.getByText("Fixture bowl")).not.toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Calories", exact: true })
      .getByText("0", { exact: true }),
  ).toBeVisible();
  await noOverflow(page);
});

test("issue #26 logs a recommended meal explicitly and opens its diary", async ({
  page,
}) => {
  await fixtureApp(page);
  await page.route("**/api/requests/interpret", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({
          type: "reply",
          reply: {
            status: "recommended",
            explanation: "A fixture menu match.",
            meal: {
              id: "fixture-dinner",
              name: "Fixture dinner",
              location: "Test kitchen",
              serving_size: { amount: 1, unit: "bowl" },
              nutrition: {
                calories_kcal: 400,
                protein_g: 30,
                total_carbohydrate_g: 40,
                total_fat_g: 12,
              },
            },
          },
        }) + "\n",
    }),
  );
  await page.goto("/#home");
  await page.getByLabel("Describe your meal").fill("Find a meal.");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: "Log meal", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Meal", exact: true })
    .selectOption("dinner");
  await dialog.getByLabel("Servings").fill("0.5");
  await dialog.getByRole("button", { name: "Log meal", exact: true }).click();
  await dialog.getByRole("link", { name: "View diary" }).click();
  await expect(
    page
      .getByRole("region", { name: "Food diary" })
      .getByText("Fixture dinner"),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Calories", exact: true })
      .getByText("600", { exact: true }),
  ).toBeVisible();
  await noOverflow(page);
  await page.getByRole("button", { name: "Edit goals" }).click();
  await expect(
    page.getByRole("heading", { name: "Your profile" }),
  ).toBeVisible();
});
