# Authenticated onboarding implementation plan

Research and repository assessment: 2026-12-01. Related issues: #41 (account-only
access), then #42 (interactive onboarding). Approved local commits:
`c64d70d` (#41 tests), `ba3967f` (#41 implementation), and `4be05b6` (#42 tests).
The user approved opening the pull request after reviewing the account and tutorial design.

## Current foundation and gaps

React/TypeScript/Vite uses hash navigation in `App.tsx`, Supabase JS through
`accountGateway.ts`/`useAccount.ts`, an editable `Profile`/`NutritionGoalEditor`,
`NutritionDiary`/`FoodSearch`/`LogMeal`, and `MealRequest` chat. Existing styling uses
Jefferson Blue, Rotunda Orange, white, system-ui, compact controls and responsive
layouts. Reuse those screens, tokens, forms and tests rather than make an onboarding
copy of each screen.

Private profiles and diary rows already use authenticated ownership RLS and optimistic
versions. At initial assessment, unauthenticated visitors could open Profile and Chat, and the
FastAPI feature APIs lacked verified-session checks. These gaps are addressed by #41. A public health check
is appropriate; a UI-only gate would not meet the new access requirement.

This request explicitly replaces the earlier guest-core-feature policy. Preserve old
browser profile data for explicit account import; do not expose a guest editing route
or silently upload it. Existing account recovery and email settings remain intact.

At initial assessment, PR #40 contained the greeting fix and remained open. It has
since been merged into main; the PR branch now includes that main baseline. The uncommitted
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
  control. Users can dismiss the guidance without blocking normal app use.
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

The user removed the Profile restart action. Existing users are not forced to
replay after adding this feature or incrementing a tour version.

## Persistence proposal and safeguards

Use a separate `user_onboarding` record keyed to authenticated `auth.users.id`, not
browser-only storage or user-editable auth metadata. Keep status, current step, tour
version, optimistic row version and timestamps. Proposed states distinguish pending,
in-progress, completed, skipped and legacy/not-required users. The implementation uses migrations 003 and 004, written after the test checkpoint
and following the Supabase Postgres skill.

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

Migrations 003 and 004 have been applied through the reconnected Supabase MCP after
checking the existing schema and Auth triggers. Transactional SQL checks passed on
the hosted project. Four existing accounts were backfilled as not-required; no
synthetic test accounts were retained. The browser verified that the signed-in
application loads progress. The three exact local
confirmation redirects are saved in Auth settings with the user's approval;
Site URL and email-confirmation settings remain unchanged.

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
real feature interaction, optional fields, backward navigation, skip/X, refresh,
two-device persistence/conflicts, network failures, missing anchors, account isolation,
keyboard/focus/reduced motion and desktop/tablet/mobile. Add SQL ownership/transition
checks before the migration. Retain 100% application line coverage and existing frontend
function gates; report other metrics honestly. Run unit/component/API regressions,
Ruff/ESLint/Prettier, TS/build, and relevant Playwright flows. Hosted auth/RLS checks are
separate from mocked local success.

## Account-access validation (#41)

Core routes now require a Supabase-verified bearer session before invoking the
interpreter, recommender, goal calculator, or food provider. The public health
endpoint remains available. Frontend requests retrieve the current session token;
expired sessions close private controls and preserve an allowlisted destination.
Legacy browser profiles remain available only through explicit account import.

Business-logic API tests use an explicit verified-user fixture; authentication
boundary tests exercise the real dependency with controlled Auth-server responses.
Component fixtures separate feature behavior from route protection. No hosted user
records or database policies were changed. Signed-in browser tests use synthetic
account/diary fixtures, so they do not establish live two-user RLS verification.

The new cases cover missing/forged/expired sessions, provider failures, malformed
configuration and identities, streaming authorization, session changes during
requests, bearer propagation, public signup/recovery, and destination restoration.
The implementation introduces no dependency or schema changes.

Local validation on 2026-12-01: 262 frontend tests, 164 backend tests, and 30
Playwright checks passed. Frontend line/function coverage and backend line coverage
are 100%; frontend statements are 98.53% and branches 92.12%. ESLint, Prettier, Ruff,
TypeScript, and the Vite build passed. The configured live Auth server rejected an
invalid fixture token with 401; public health returned 200 and missing credentials
returned 401. No real signup, recovery email, or cross-device account flow was run.
Desktop/mobile landing screenshots were inspected. With Supabase configured, Vite
reports a 525 kB application chunk; code splitting remains outside this change.

The landing page uses Sign In/Sign Up actions, a centered headline with a transforming
middle phrase, and an elliptical orbit of all 17 supplied food-spot logos around the
hero. The earlier scrolling strip, location captions, lunch-specific heading, and
“What can I ask?” disclosure have been removed. Accessible logo names remain intact.

Design reference: [Melius](https://www.melius.com/), inspected through its public
page, browser screenshots, public UI bundle, and REA CDP evidence
`ev_243d9b3eec4ede3cb4fd9d620a316e7e1c21ecd18614df27be186f42556fa738`.
The public bundle showed an elliptical orbit with perspective scaling, front/back
depth styling, 0.0022-radian drift per nominal frame, pointer-driven momentum, and
content-clearance fitting. Its headline swaps use a 650ms pixelation transition
with interpolated word width. The local React implementation adapts those patterns;
no Melius branding, videos, or bundled scripts are shipped. This public UI evidence
does not establish anything about its backend or signed-in behavior.

The original user-supplied PNG remains unchanged at
`frontend/public/images/meal-exchange-logos.png`. Clipped SVG view boxes isolate the
artwork without stretching or redrawing it, including in portrait/landscape frames.
Logo links open protected meal chat without claiming location menu availability.

New geometry, interaction, and headline-renderer tests were run red before their
implementation. The current suite passes 262 frontend tests with 100% line/function
coverage, 98.53% statements and 92.12% branches. All 30 Playwright checks pass,
including dragging/momentum, keyboard focus, static reduced-motion
presentation, text pixelation and width interpolation, natural word spacing, and
mobile headline/description clearance. Manual checks cover 320/375/768/1440px widths
without horizontal page overflow. The orbit stays static for reduced motion;
keyboard focus brings each logo to the front. A readable text fallback is retained
when canvas drawing is unavailable. Lint, type checks, and the Vite build passed.
The implementation is prepared for PR review; no hosted database changes are included.

The logo orbit retains the accepted ellipse spacing and sizing independently of the
headline's changing width. White card fills, borders, and shadows are removed. The
hero uses white so the supplied image's white surroundings blend into the page;
the logo file remains byte-for-byte identical to the user's original attachment.
No logo artwork, internal white details, proportions, or colors were edited. Tests
verify the stable geometry, original asset reference, and absence of card styling.

The visible pause/play control and menu-data note are removed at the user's request.
Logo hover/focus actions read “Try Now”; their protected chat destinations are
unchanged. System reduced-motion preferences still stop automatic animation.
The current validation passes 262 frontend tests and 30 browser checks.

Sign out now appears in an Account section within Profile, outside the profile form,
including during loading and read failures. The top navigation contains only Chat,
Nutrition, and Profile for signed-in users. Pending and safe error behavior are
preserved. New component/browser tests verify navigation placement and keyboard
sign-out. The first parallel browser run passed 29 checks and stalled on the older
carousel drag check; it was interrupted. A sequential rerun passed all 30 checks.

Before opening the PR, fetched main included the merged #40 greeting fix. The local,
unpublished test commit was rebased onto that main without a merge commit. Its SHA
is now `c64d70d`. Greeting regression tests use the same authenticated business-logic
fixtures as the other feature tests; the greeting implementation is unchanged.

## Signup/onboarding follow-up (#42): implementation review

The approved test commit is `4be05b6`. Initial Red results were 19 failing UI/auth
cases and one passing case; the gateway suite could not collect before the module
existed. SQL checks failed on the expected missing user_onboarding relation.
Tests were reviewed and refined before implementation. An additional account-switch
race reproduced a failure before its fix; it now prevents a pending save for one
account from blocking or overwriting another account's progress.

Implemented a dedicated confirmation screen, resend/change-email actions, expired
link recovery, and a query-based callback. The native Welcome dialog leads into
nonmodal guidance on the real Profile, Nutrition, and Chat screens. Back retains
unsaved optional profile edits within the active tour. Examples fill the chat draft
without submitting. Completion, skip, close, network retries, concurrent
writes, and account isolation use the owner-scoped progress gateway.

Migration 003 seeds eligibility at signup and backfills existing accounts as
not-required. Migration 004 removes Supabase's default direct execute grants on
trigger functions. A matching privilege test first failed locally under those
default grants, then passed after the fix. Both migrations are applied hosted;
the SQL suite passed in a rolled-back transaction. Existing account profiles and
food logs were not modified.

Validation: 303 frontend tests pass with 100% line/function coverage; statements
98.56% and branches 92.33%. All 38 desktop/mobile Playwright checks pass, including
the signup confirmation handoff, keyboard focus, real-screen tour interaction,
unsaved drafts, skip, refresh, and expired links. ESLint, TypeScript, and the
production build pass. All 164 backend tests pass with 100% line coverage. Prettier, Ruff,
and the final diff whitespace check pass. Browser Auth fixtures do not verify actual email
delivery. Issue closure and merging require separate approval.

## Account and tutorial design refinement

At the user's request, the homepage remains unchanged. The account and tutorial
screens use a separate scoped stylesheet, an original dining illustration,
editorial headings, a navy visual panel, quiet form controls, and compact step
guidance. Profile has no tutorial restart action. The public Melius homepage and
its login modal were observed directly on 2026-12-02: the useful patterns were
focused form content, generous spacing, restrained controls, and a distinct visual
panel. This adapts those layout principles without copying its assets or adding
unconfigured Google or passwordless authentication.

A password visibility regression test failed before implementation and passes
afterward, including password clearing/concealment when changing forms. Current
validation passes 304 frontend tests with 100% line/function coverage and all 38
browser checks; the eight tutorial checks were repeated after a focus-style
refinement. ESLint, TypeScript, and the production build pass. Desktop and phone
screenshots were inspected. No new dependency was added.
