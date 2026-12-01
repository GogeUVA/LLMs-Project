# Authenticated onboarding implementation plan

Research and repository assessment: 2026-12-01. Related issues: #41 (account-only
access), then #42 (interactive onboarding). This file is a proposal; no feature code
or hosted database changes have been made for these issues.

## Current foundation and gaps

React/TypeScript/Vite uses hash navigation in `App.tsx`, Supabase JS through
`accountGateway.ts`/`useAccount.ts`, an editable `Profile`/`NutritionGoalEditor`,
`NutritionDiary`/`FoodSearch`/`LogMeal`, and `MealRequest` chat. Existing styling uses
Jefferson Blue, Rotunda Orange, white, system-ui, compact controls and responsive
layouts. Reuse those screens, tokens, forms and tests rather than make an onboarding
copy of each screen.

Private profiles and diary rows already use authenticated ownership RLS and optimistic
versions. However, unauthenticated visitors can open Profile and Chat, and the FastAPI
meal-request, nutrition-calculation and food APIs have no verified-session dependency.
Browser requests to those APIs currently carry no access token. A public health check
is appropriate; a UI-only gate would not meet the new access requirement.

This request explicitly replaces the earlier guest-core-feature policy. Preserve old
browser profile data for explicit account import; do not expose a guest editing route
or silently upload it. Existing account recovery and email settings remain intact.

PR #40 contains the unrelated greeting fix and remains open. Base this work on fetched
main, retain compatibility, and do not merge that PR without approval. The uncommitted
#34 goal-aware chat work and handoff docs remain in their original worktrees.

## Research informing the design

- MyFitnessPal's official [initial-goal explanation](https://support.myfitnesspal.com/hc/en-us/articles/360032625391-How-does-MyFitnessPal-calculate-my-initial-goals)
  documents collection of profile/activity information to derive nutrition goals.
  Adapt the profile → goals → diary activation pattern using our existing calculator;
  this is public documentation, not a signed-in observation of its current full tour.
- Nielsen Norman Group's [Onboarding Tutorials vs. Contextual Help](https://www.nngroup.com/articles/onboarding-tutorials/)
  (Page Laubheimer, 2023-02-12) warns that detached tutorials interrupt and are forgotten.
  Use brief, skippable guidance at the real control, followed by an opportunity to act.
- NN/G's [Help and Documentation](https://www.nngroup.com/articles/help-and-documentation/)
  (Alita Kendrick, 2020-12-13) supports concise task-focused contextual help and user
  control. The proposed profile replay action makes help available later.
- [WAI-ARIA dialog guidance](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
  distinguishes modal focus containment from interaction outside a modal. Use a native
  modal only for Welcome; Profile/Nutrition/Chat guidance must remain non-modal so users
  can operate the highlighted controls. Do not trap focus in a tip while claiming the
  page behind it is interactive.
- Supabase's [JWT guidance](https://supabase.com/docs/guides/auth/jwts) and
  [getUser reference](https://supabase.com/docs/reference/javascript/auth-getuser)
  distinguish token/session storage from authoritative user verification. Verify bearer
  access tokens against the configured Auth server with existing HTTPX; do not trust a
  decoded JWT or browser-supplied owner ID.
- Supabase's [user-data guidance](https://supabase.com/docs/guides/auth/managing-user-data)
  describes public user-linked tables and signup triggers. The trigger/migration must
  be tested because an error can break registration. Use authenticated RLS for tour
  data, narrow privileges, and version checks as in the existing project.

No new library is needed: this is four known routes/anchors, not a general-purpose
third-party tour engine. A tour library would add package/style/focus integration work;
custom small components fit the existing stack. Reassess only if positioning or
accessibility requirements cannot be met reliably with native primitives.

## Stage 1 — #41 authenticated access

- Public: a concise landing screen, sign-up/sign-in and account recovery.
- Protected: Chat, Profile, Nutrition and all feature actions. Retain `#home` as the
  public entry for signed-out visitors and a compatible chat entry for signed-in users;
  use an explicit `#chat` destination for the Chat tab.
- Wait for session restoration before showing private controls. Redirect protected deep
  links to sign-in without a flash of private UI. Preserve only an allowlisted internal
  destination and return there after login; never forward arbitrary external URLs.
- Reuse Supabase Auth. Add a shared authenticated-fetch boundary for chat, goal
  calculation, search and food details. Send the current bearer token. A rejected or
  expired session removes private UI, aborts obsolete requests and requests sign-in;
  preserve the intended destination. Do not expose provider errors or tokens.
- FastAPI verifies the token with configured Supabase Auth using HTTPX, HTTPS and a
  bounded timeout. Missing/invalid/expired tokens return 401 before feature work or
  streaming. Missing configuration or Auth-server failure fails closed with a safe
  unavailable error. Do not treat the publishable key itself as a user login.
- Protect every core router, leaving health public. Preserve existing database RLS,
  ownership and conflict protections; no profile/diary schema rewrite is needed.

Expected files: `App`, `Account`, account gateway/session hook, a small public landing
component, shared API-request helper, the four API-fetching components, `styles.css`,
backend auth dependency/router assembly, configuration documentation and relevant tests.
Do not duplicate the nutrition/profile forms or introduce React Router unnecessarily.

## Stage 2 — #42 contextual tour

| Step | Real interface and interaction |
|---|---|
| Welcome | Native welcome dialog; one short purpose statement, four-step progress, Begin, Skip Tutorial and accessible X. |
| Profile | Navigate to Profile; highlight existing personal details/dietary fields and goal editor. User can edit/save in place. Next does not require optional data, a calorie estimate, or a profile save. Never discard unsaved edits silently. |
| Nutrition | Navigate to Nutrition; highlight goals/consumed/remaining and Add food. Explain search, source servings, portion edit and remove using existing controls. Let users search/log real food if desired; never fabricate a log or require logging to continue. Suspend the tour callout while a normal food dialog is open. |
| Chat | Navigate to Chat; highlight composer and offer relevant, clickable prompt suggestions that fill the draft rather than auto-send. Use supported examples such as Halal Shack/protein or calorie limits, not undocumented prices. Finish in chat and retain the draft. Explain only shipped personalization; do not claim #34 daily-intake awareness is already merged. |

Desktop uses a compact anchored guide beside the active content with an orange focus
outline. Mobile/tablet use an in-flow guide positioned to keep the target usable, not
an oversized overlay covering fields. Reposition/scroll on navigation/resize; if an
anchor is absent, retain a usable in-flow tip or allow Next rather than throw or trap.
Use visible step counts, Next/Back, Skip Tutorial and X as applicable. Back retains
real form edits where possible. Keyboard focus follows deliberate step navigation;
Escape exits; focus restores appropriately; statuses are announced; reduced-motion
preferences disable animated scrolling/transitions. Keep copy short and existing tokens.

Add Restart tutorial in Profile for voluntary replay. Never force existing users to
replay after adding this feature or incrementing a tour version.

## Persistence proposal and safeguards

Use a separate `user_onboarding` record keyed to authenticated `auth.users.id`, not
browser-only storage or user-editable auth metadata. Keep status, current step, tour
version, optimistic row version and timestamps. Proposed states distinguish pending,
in-progress, completed, skipped and legacy/not-required users. Exact migration is
written after test review, following the Supabase Postgres skill.

Migration creates state for newly created Auth users via a narrowly scoped trigger;
existing users are explicitly marked not-required. Do not infer “new user” from an
empty profile, a new device, a local-storage flag or the absence of a state row.
Email-confirmed signups start after the first authenticated session, not before login.
Test immediate-session signup and email-confirmation return paths separately.

Persist step changes so refresh/sign-in/another device resumes the current step instead
of restarting Welcome. Completed/skipped/closed tours do not automatically return.
Close/X counts as dismissal. Explicit restart begins a new run. Serialize rapid state
writes and use versions so stale devices cannot overwrite a terminal completion or skip.
Account changes clear pending UI/read results. Progress-load errors must not lock users
out of core features. Exit always dismisses the local tour; surface/retry unsaved status
without falsely promising cross-device persistence during a network outage.

No automatic writes of optional profile answers, fake sample foods or automatic model
requests. A missing anchor, profile load failure, incomplete goals or interrupted food
dialog must not strand the tour. Existing under-18 target behavior is retained.

## Access/configuration and dependencies

No new paid API, account system, service-role key in the browser, or product-tour
subscription. Existing Supabase/Groq/USDA access is sufficient. Backend will additionally
need `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; reuse securely configured project
values, never copy credentials into committed docs or tests.

A reviewed versioned migration must be applied to the configured Supabase project for
cross-device onboarding. No Supabase management tool is currently exposed in this
session. Prepare and test the migration locally first; do not claim hosted verification
or apply a blind migration. Arrange approved secure database/MCP access or a reviewed
SQL-editor application when the concrete migration is ready.

## Release ordering

Ship the backend guards and token-sending frontend together so an older open client
can recover through sign-in instead of appearing to lose food search/chat. Test and
apply the onboarding migration before releasing the tour UI: future signups need
durable eligibility even when email confirmation delays their first session. Recheck
existing schema and auth settings immediately before applying it; do not change email
confirmation settings as part of this work.

## Tests and checkpoints

Work one issue at a time with two review checkpoints: tests committed only after user
approval, then implementation committed only after user approval. #41's initial tests
cover every API guard, bearer verification, safe errors, public health, protected deep
links, intended return route, expiry/logout, and existing recovery access. Existing
logic tests can use explicit authenticated fixtures; actual auth-boundary tests must
exercise verification, not bypass it globally. Guest-flow expectations need deliberate
updates because the user changed the access policy, not weaker assertions.

#42 tests will cover new vs legacy eligibility, signup/confirmation, four-step order,
real feature interaction, optional fields, backward navigation, skip/X/replay, refresh,
two-device persistence/conflicts, network failures, missing anchors, account isolation,
keyboard/focus/reduced motion and desktop/tablet/mobile. Add SQL ownership/transition
checks before the migration. Retain 100% application line coverage and existing frontend
function gates; report other metrics honestly. Run unit/component/API regressions,
Ruff/ESLint/Prettier, TS/build, and relevant Playwright flows. Hosted auth/RLS checks are
separate from mocked local success.
