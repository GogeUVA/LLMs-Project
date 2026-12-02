import { expect, test } from "@playwright/test";
import { noOverflow } from "./diaryFixture";

test("issue #41 public landing and protected destinations remain keyboard accessible", async ({
  page,
}) => {
  await page.route("**/src/main.tsx", async (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import App from '/src/App.tsx';
    import '/src/styles.css';
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{account:{getSession:async()=>null,subscribe:()=>()=>{}}}));
  `,
    }),
  );
  await page.goto("/#home");
  await expect(
    page.getByRole("heading", { name: "Find meals for your day on Grounds." }),
  ).toBeVisible();
  await expect(page.getByLabel("Describe your meal")).toHaveCount(0);
  await noOverflow(page);
  await page.getByRole("link", { name: "Get Started for Free" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Create account" }),
  ).toBeVisible();
  await noOverflow(page);
  for (const destination of ["profile", "nutrition", "chat"]) {
    await page.goto(`/#${destination}`);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Describe your meal")).toHaveCount(0);
    await noOverflow(page);
  }
});

test("issue #41 keeps the orbit interactive without playback controls", async ({
  page,
}) => {
  await page.goto("/#home");
  const first = page.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  await expect(page.getByRole("link", { name: /Open meal chat/ })).toHaveCount(
    17,
  );
  await expect(
    page.getByRole("button", { name: /Pause animation|Resume animation/ }),
  ).toHaveCount(0);
  await expect(page.locator(".landing-menu-note")).toHaveCount(0);
  const initial = await first.evaluate(
    (element) => (element as HTMLElement).style.transform,
  );
  await expect
    .poll(() =>
      first.evaluate((element) => (element as HTMLElement).style.transform),
    )
    .not.toBe(initial);
  await first.focus();
  await expect(first).toHaveAttribute("data-active", "");
  await expect(first.locator(".orbit-open")).toHaveText("Try Now");
  await expect(first.locator(".orbit-open")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await noOverflow(page);
});

test("issue #41 keeps a reduced-motion orbit static and every logo keyboard accessible", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#home");
  await expect(page.getByTestId("rotating-phrase")).toHaveText("your day");
  await expect(
    page.getByRole("button", { name: "Pause animation" }),
  ).toHaveCount(0);
  await expect(page.locator(".orbit-stage")).toHaveAttribute(
    "data-paused",
    "true",
  );
  const final = page.getByRole("link", {
    name: "Open meal chat — Got Dumplings",
  });
  const stopped = await final.getAttribute("style");
  await page.waitForTimeout(120);
  expect(await final.getAttribute("style")).toBe(stopped);
  await final.focus();
  await expect(final).toHaveAttribute("data-active", "");
  await expect(final).toBeInViewport();
  await noOverflow(page);
});

test("issue #41 supports dragging the orbit with momentum", async ({
  page,
}) => {
  await page.goto("/#home");
  const stage = page.locator(".orbit-stage");
  const first = page.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  const box = (await stage.boundingBox())!;
  const initial = await first.getAttribute("style");
  await page.mouse.move(20, box.y + box.height * 0.2);
  await page.mouse.down();
  await expect(stage).toHaveAttribute("data-dragging", "");
  await page.mouse.move(145, box.y + box.height * 0.2, { steps: 5 });
  await page.mouse.up();
  await expect(stage).not.toHaveAttribute("data-dragging");
  expect(await first.getAttribute("style")).not.toBe(initial);
  const released = await first.getAttribute("style");
  await expect.poll(() => first.getAttribute("style")).not.toBe(released);
  await expect(
    page.getByRole("heading", { name: "Find meals for your day on Grounds." }),
  ).toBeVisible();
});

test("issue #41 pixelates the changing phrase and shifts the surrounding headline", async ({
  page,
}) => {
  await page.goto("/#home");
  await expect(page.locator(".hero-morph")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await expect(page.locator(".orbit-label")).toHaveCount(0);
  const initial = await page
    .locator(".hero-visual .hero-leading")
    .boundingBox();
  if (page.viewportSize()!.width >= 700) {
    const phrase = await page.locator(".hero-morph").boundingBox();
    const gap = phrase!.x - (initial!.x + initial!.width);
    expect(gap).toBeGreaterThan(4);
    expect(gap).toBeLessThan(24);
  }
  await page.waitForFunction(
    () =>
      Number(
        document.querySelector(".hero-morph")?.getAttribute("data-block"),
      ) > 1,
  );
  await page.waitForFunction(
    () =>
      document.querySelector(".hero-morph")?.getAttribute("data-block") === "1",
  );
  if (page.viewportSize()!.width >= 700) {
    const after = await page
      .locator(".hero-visual .hero-leading")
      .boundingBox();
    expect(Math.abs(after!.x - initial!.x)).toBeGreaterThan(1);
  }
  const visual = (await page.locator(".hero-visual > span").boundingBox())!;
  const description = (await page
    .locator(".landing-description")
    .boundingBox())!;
  expect(description.y).toBeGreaterThan(visual.y + visual.height + 8);
  await noOverflow(page);
});

test("issue #41 presents original logos without white cards, borders, or shadows", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#home");
  const artwork = page.locator(".orbit-art").first();
  await expect(artwork).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(artwork).toHaveCSS("box-shadow", "none");
  await expect(artwork).toHaveCSS("outline-style", "none");
  await expect(artwork.locator("svg")).toHaveAttribute(
    "preserveAspectRatio",
    "xMidYMid meet",
  );
  await expect(artwork.locator("image")).toHaveAttribute(
    "href",
    "/images/meal-exchange-logos.png",
  );
  await expect(page.locator(".orbit-label")).toHaveCount(0);
  await noOverflow(page);
});

test("issue #41 keeps sign-out in Profile rather than the header", async ({
  page,
}) => {
  await page.route("**/src/main.tsx", async (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import App from '/src/App.tsx';
    import '/src/styles.css';
    let listener=()=>{};
    const account={getSession:async()=>({id:'fixture-student',email:'fixture@example.invalid'}),subscribe:callback=>{listener=callback;return()=>{};},loadProfile:async()=>null,signOut:async()=>listener(null)};
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App,{account}));
  `,
    }),
  );
  await page.goto("/#chat");
  await expect(page.getByLabel("Describe your meal")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  const signOut = page
    .getByRole("region", { name: "Account", exact: true })
    .getByRole("button", { name: "Sign out" });
  await expect(signOut).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Sign out" }),
  ).toHaveCount(0);
  await signOut.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Find meals for your day on Grounds." }),
  ).toBeVisible();
  await noOverflow(page);
});
