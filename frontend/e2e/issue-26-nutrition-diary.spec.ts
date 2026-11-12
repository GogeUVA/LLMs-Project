import { expect, test, type Page } from "@playwright/test";

test.use({ timezoneId: "America/New_York" });
async function fixtureApp(page: Page) {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.route("**/src/main.tsx", async (route) => {
    await route.fulfill({
      contentType: "application/javascript",
      body: `
      import React from '/node_modules/.vite/deps/react.js';
      import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
      import App from '/src/App.tsx';
      import { todayDate } from '/src/diaryNutrition.ts';
      import '/src/styles.css';
      const day = todayDate();
      const food = {source:'campus',sourceId:'fixture',name:'Fixture bowl',serving:'1 bowl',nutrients:{calories_kcal:400,protein_g:30,carbs_g:40,fat_g:12,calcium_mg:100,iron_mg:2,potassium_mg:300,vitamin_d_mcg:null}};
      let rows = [{id:'f412d29f-15e4-4d02-97a8-156b31450273',day,meal:'lunch',servings:1,version:1,food}];
      let profile = {name:'Test student',age:'21',height:'70',weight:'175',dietary:{allergies:[],restrictions:[],preferences:[],dislikes:[]},nutritionGoals:{mode:'custom',survey:null,macro_percentages:{protein:20,carbs:50,fat:30},targets:{calories_kcal:2000,protein_g:100,carbs_g:250,fat_g:66.7,calcium_mg:1000,iron_mg:8,potassium_mg:3400,vitamin_d_mcg:15},method:'Custom targets',calorie_floor_applied:false}};
      const account = {getSession:async()=>({id:'fixture-student',email:'test@example.invalid'}),subscribe:()=>()=>{},loadProfile:async()=>({profile,version:1}),saveProfile:async(p)=>{profile=p;return 2;}};
      const diary = {loadDay:async d=>structuredClone(rows.filter(r=>r.day===d)),logFood:async input=>{const entry={...input,version:1};rows.push(entry);return entry;},updatePortion:async(id,servings)=>{rows=rows.map(r=>r.id===id?{...r,servings,version:r.version+1}:r);return rows.find(r=>r.id===id);},removeEntry:async id=>{rows=rows.filter(r=>r.id!==id);}};
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{account,diary}));
    `,
    });
  });
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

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
  await expect(page.getByText("Fixture dinner")).toBeVisible();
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
