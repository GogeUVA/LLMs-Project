import { expect, test } from "@playwright/test";
import { fixtureApp, noOverflow } from "./diaryFixture";

test.use({ timezoneId: "America/New_York" });
const nutrients = {
  calories_kcal: 150,
  protein_g: 3,
  carbs_g: 30,
  fat_g: 1.5,
  calcium_mg: 15,
  iron_mg: 0.75,
  potassium_mg: 450,
  vitamin_d_mcg: null,
};
const detail = {
  fdc_id: 101,
  name: "Fixture banana",
  brand: null,
  source_url: "https://fdc.nal.usda.gov/food-details/101/nutrients",
  portions: [
    { id: "p10", label: "1 cup (150 g)", nutrients },
    { id: "g1", label: "1 g", nutrients: { ...nutrients, calories_kcal: 1 } },
  ],
};
test("issue #27 searches, logs a fractional serving, edits it and removes it", async ({
  page,
}, testInfo) => {
  await fixtureApp(page);
  await page.route("**/api/foods/search?*", (route) =>
    route.fulfill({
      json: {
        foods: [
          {
            fdc_id: 101,
            name: "Fixture banana",
            brand: null,
            data_type: "SR Legacy",
          },
        ],
        page: 1,
        has_more: false,
      },
    }),
  );
  await page.route("**/api/foods/101", (route) =>
    route.fulfill({ json: detail }),
  );
  await page.goto("/#nutrition");
  const add = page.getByRole("button", { name: "Add food to Lunch" });
  await add.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("searchbox", { name: "Search foods" }),
  ).toBeFocused();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await dialog.getByRole("button", { name: /Fixture banana/ }).click();
  await expect(
    dialog
      .getByRole("region", { name: "Nutrition preview" })
      .getByText("150 kcal"),
  ).toBeVisible();
  await dialog.getByLabel("Servings").fill("0.5");
  await expect(
    dialog
      .getByRole("region", { name: "Nutrition preview" })
      .getByText("75 kcal", { exact: true }),
  ).toBeVisible();
  await noOverflow(page);
  await dialog.getByRole("button", { name: "Log food", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("Fixture banana", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Calories", exact: true })
      .getByText("475", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit Fixture banana" }).click();
  await page.getByRole("dialog").getByLabel("Servings").fill("1");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save portion" })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Calories", exact: true })
      .getByText("550", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Remove Fixture banana" }).click();
  await expect(
    page.getByText("Fixture banana", { exact: true }),
  ).not.toBeVisible();
  await noOverflow(page);
  await add.click();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await dialog.getByRole("button", { name: /Fixture banana/ }).click();
  await expect(dialog.getByLabel("Serving size")).toBeVisible();
  await page.screenshot({
    path: `/private/tmp/hoos-food-search-${testInfo.project.name}.png`,
    fullPage: false,
  });
});

test("issue #27 recovers from a failed search and closes by keyboard", async ({
  page,
}) => {
  await fixtureApp(page);
  let failed = true;
  await page.route("**/api/foods/search?*", (route) =>
    failed
      ? route.fulfill({ status: 503, json: { detail: "private diagnostic" } })
      : route.fulfill({ json: { foods: [], page: 1, has_more: false } }),
  );
  await page.goto("/#nutrition");
  await page.getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill("unknown");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(
    dialog.getByText("Couldn’t search foods. Please try again."),
  ).toBeVisible();
  await expect(dialog.getByText("private diagnostic")).not.toBeVisible();
  failed = false;
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByText("No foods found.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add food to Breakfast" }),
  ).toBeFocused();
});
