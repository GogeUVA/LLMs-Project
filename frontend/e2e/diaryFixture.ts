import type { TourRecord } from "../src/onboardingGateway";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

export async function fixtureApp(page: Page, initialTour?: TourRecord) {
  let tour = initialTour ? { ...initialTour } : null;
  if (initialTour)
    await page.route("**/__fixture/onboarding", async (route) => {
      if (route.request().method() === "POST") {
        const { update, expectedVersion } = route.request().postDataJSON();
        if (expectedVersion !== tour!.version) {
          await route.fulfill({ status: 409, json: {} });
          return;
        }
        tour = { ...tour!, ...update, version: tour!.version + 1 };
      }
      await route.fulfill({ json: tour });
    });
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
      const account = {getAccessToken:async()=>"fixture-user-token",getSession:async()=>({id:'fixture-student',email:'test@example.invalid'}),subscribe:()=>()=>{},loadProfile:async()=>({profile,version:1}),saveProfile:async(p)=>{profile=p;return 2;}};
      const diary = {loadDay:async d=>structuredClone(rows.filter(r=>r.day===d)),logFood:async input=>{const entry={...input,version:1};rows.push(entry);return entry;},updatePortion:async(id,servings)=>{rows=rows.map(r=>r.id===id?{...r,servings,version:r.version+1}:r);return rows.find(r=>r.id===id);},removeEntry:async id=>{rows=rows.filter(r=>r.id!==id);}};
      const onboarding = ${initialTour ? `{load:async()=>fetch('/__fixture/onboarding').then(r=>r.json()),save:async(update,options)=>{const r=await fetch('/__fixture/onboarding',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({update,...options})});if(!r.ok)throw {code:'ONBOARDING_CONFLICT'};return r.json();}}` : "undefined"};
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{account,diary,onboarding}));
    `,
    });
  });
  return { getTour: () => tour };
}
export async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}
