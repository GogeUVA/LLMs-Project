import { test, expect } from "@playwright/test";
import { fixtureApp, noOverflow } from "./diaryFixture";
const pending = {
  status: "pending" as const,
  step: "welcome" as const,
  version: 1,
  tourVersion: 1,
};

test("issue #42 confirmation return starts the real four-step tour and persists completion", async ({
  page,
}) => {
  const fixture = await fixtureApp(page, pending);
  let requests = 0;
  await page.route("**/api/requests/interpret", async (route) => {
    requests++;
    await route.abort();
  });
  await page.goto("/?auth=confirm#home");
  const welcome = page.getByRole("dialog", { name: "Welcome to Hoos Eating" });
  await expect(welcome).toBeVisible();
  await expect(welcome.getByRole("button", { name: "Begin" })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("welcome.png") });
  await welcome.getByRole("button", { name: "Begin" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(page.locator(".profile-form")).toHaveClass(/tour-highlight/);
  await page.screenshot({ path: test.info().outputPath("profile-guide.png") });
  await page.getByLabel("Name", { exact: true }).fill("Casey");
  const guide = page.getByRole("region", { name: "Getting started" });
  await guide.getByRole("button", { name: "Next" }).click();
  await expect(page.getByLabel("Diary date")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Your nutrition diary" }),
  ).toBeVisible();
  await guide.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Casey");
  await guide.getByRole("button", { name: "Next" }).click();
  await expect(page.getByLabel("Diary date")).toBeVisible();
  await guide.getByRole("button", { name: "Next" }).click();
  await expect(page.getByLabel("Describe your meal")).toBeVisible();
  await page
    .getByRole("button", { name: "Find a vegetarian meal on Grounds" })
    .click();
  await expect(page.getByLabel("Describe your meal")).toHaveValue(
    "Find a vegetarian meal on Grounds",
  );
  expect(requests).toBe(0);
  await guide.getByRole("button", { name: "Finish" }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByLabel("Describe your meal")).toBeFocused();
  expect(fixture.getTour()?.status).toBe("completed");
  await page.reload();
  await expect(page.getByLabel("Describe your meal")).toBeVisible();
  await expect(welcome).toHaveCount(0);
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Restart tutorial" }),
  ).toHaveCount(0);
  expect(fixture.getTour()?.status).toBe("completed");
  await noOverflow(page);
});

test("issue #42 resumes a saved step on a new browser page and supports skipping", async ({
  page,
  context,
}) => {
  const fixture = await fixtureApp(page, {
    ...pending,
    status: "in_progress",
    step: "nutrition",
    version: 3,
  });
  await page.goto("/#home");
  await expect(page.getByLabel("Diary date")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Getting started" }),
  ).toContainText("3 of 4");
  await page.getByRole("button", { name: "Skip tutorial" }).click();
  await expect(
    page.getByRole("region", { name: "Getting started" }),
  ).toHaveCount(0);
  expect(fixture.getTour()?.status).toBe("skipped");
  const next = await context.newPage();
  await fixtureApp(next, fixture.getTour()!);
  await next.goto("/#chat");
  await expect(next.getByLabel("Describe your meal")).toBeVisible();
  await expect(
    next.getByRole("region", { name: "Getting started" }),
  ).toHaveCount(0);
  await noOverflow(next);
});

async function signupFixture(page: import("@playwright/test").Page) {
  await page.route("**/src/main.tsx", async (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import App from '/src/App.tsx';
    import '/src/styles.css';
    const user={id:'fixture-new-student',email:'new@example.invalid'};
    let listener=()=>{};
    const account={getSession:async()=>sessionStorage.getItem('fixture-confirmed')?user:null,getAccessToken:async()=>'fixture-token',subscribe:callback=>{listener=callback;return()=>{};},signUp:async()=>({needsEmailConfirmation:true}),resendConfirmation:async()=>{},signIn:async()=>{sessionStorage.setItem('fixture-confirmed','yes');listener(user);},loadProfile:async()=>null,saveProfile:async()=>1};
    const onboarding={load:async()=>JSON.parse(sessionStorage.getItem('fixture-tour')||'{"status":"pending","step":"welcome","version":1,"tourVersion":1}'),save:async update=>{const before=await onboarding.load();const next={...before,...update,version:before.version+1};sessionStorage.setItem('fixture-tour',JSON.stringify(next));return next;}};
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{account,onboarding}));
  `,
    }),
  );
}

test("issue #42 signup gives clear confirmation actions and resumes after email verification", async ({
  page,
}) => {
  await signupFixture(page);
  await page.goto("/#signup");
  await page.getByLabel("Email", { exact: true }).fill("new@example.invalid");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await expect(
    page.getByText("new@example.invalid", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Resend email", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    "Check your email for a new confirmation link.",
  );
  await page.getByRole("button", { name: "Continue to sign in" }).click();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(
    "new@example.invalid",
  );
  // Simulate the Auth provider restoring a confirmed session on the callback.
  await page.evaluate(() => sessionStorage.setItem("fixture-confirmed", "yes"));
  await page.goto("/?auth=confirm#home");
  await expect(
    page.getByRole("dialog", { name: "Welcome to Hoos Eating" }),
  ).toBeVisible();
  await noOverflow(page);
});

test("issue #42 recovers an expired confirmation link without raw provider errors", async ({
  page,
}) => {
  await signupFixture(page);
  await page.goto(
    "/?auth=confirm#error=access_denied&error_code=otp_expired&error_description=private-diagnostic",
  );
  await expect(
    page.getByRole("heading", { name: "Confirmation link expired" }),
  ).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("new@example.invalid");
  await page.getByRole("button", { name: "Resend email", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await expect(
    page.getByText("private-diagnostic", { exact: true }),
  ).toHaveCount(0);
  await noOverflow(page);
});
