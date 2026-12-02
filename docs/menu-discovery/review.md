# Menu discovery review

Issue: [#44 — Discover personalized meals from a database-backed menu](https://github.com/GogeUVA/LLMs-Project/issues/44)

Status: implemented on `feature/menu-discovery`, prepared for pull-request review.
Test commit: `300b0f2` — `test: cover menu discovery and chat history`.
The branch and pull request build on `feature/authenticated-onboarding` from PR #43. Main was
fetched for the final check; no unrelated branches or pull requests were merged.

## Changes

- Migrations 005–009 and versioned, transactional import: 1,248 supplied rows plus
  10 original Halal Shack records, 19 locations. Applied and imported into the
  connected Supabase project. Existing profile and diary records were preserved.
- Static SQL search, fuzzy names/aliases, independent hard-constraint validation,
  supported additive bowl construction, deterministic ranking and source warnings.
- Compact Groq intent extraction, simple requests without inference, structured
  multi-turn state, candidate-derived choices, and honest incomplete-search states.
- Owner-protected saved conversations, optimistic updates, account-switch guards,
  actual diary logging, four macro totals, daily remaining targets and expandable
  source/nutrition details in the updated chat.
- Homepage, onboarding and account interface designs were retained. No package or
  external service was added. Playwright's existing Chromium runtime was installed
  for the browser checks.

## Verification

| Check | Result |
|---|---|
| Backend unittest | 234 passed |
| Backend application line coverage | 100% |
| Frontend Vitest | 322 passed |
| Frontend application line/function coverage | 100% / 100% |
| Playwright desktop/phone workflows | 40 passed |
| Deterministic 25-prompt conversations | 25 expected outcomes, zero model calls |
| SQL contracts | Retrieval/security, imports, context/ownership and build rules passed locally; retrieval/security, import rollback and two-user context also passed on Supabase |
| Ruff, ESLint, Prettier, TypeScript/build | Passed |
| Proxy/API health and unauthenticated request boundary | HTTP 200 health; HTTP 401 without a session |

Tests were added before their corresponding behavior changes and observed failing
for missing implementations, ignored constraints, incorrect grouping, malformed
arguments, or UI regressions. Existing behavior assertions were retained. The
existing dependency-boundary test now verifies PostgreSQL retrieval rather than
patching a JSON loader. No coverage threshold or production exclusion was reduced.

Follow-up regressions verify distinct chat/dialog component keys, removal of the
chat when opening the diary, and neutral search-limit wording for fixed meals.

## Evidence and limits

- [Import report](import-report.json)
- [Research and REA observations](research.md)
- [Performance results and limitations](performance.md)
- [Adding locations and updating menus](operations.md)
- [Final database benchmark](benchmark-final.json)
- [Live provider comparison](live-provider-metrics.json)

Cash prices, opening hours, most allergen evidence and individual exchange
eligibility remain unconfirmed by the supplied data. The interface distinguishes
unknown data from compatible/verified data. Custom builds cover sourced Blenz
rules; additional restaurant customizations need sourced components and rules.
Large synthetic searches do not all meet the 50 ms database target. Production
Core Web Vitals and authenticated live-user end-to-end percentiles are unmeasured.
The preview is at http://127.0.0.1:4176/#chat; sign in with an existing account.
