# Menu operations

The normal chat uses authenticated Supabase RPC retrieval. The compatibility API
also loads its original records from PostgreSQL. The original Halal Shack JSON is
retained for offline import and provenance regression checks.

Apply migrations 005 through 009 in order to an existing configured project.
They add versioned menu tables, read-only retrieval, owner-protected chat history,
and predictable query execution settings. Existing diary records retain their food
snapshots and have no mutable foreign key to menu nutrition.

Prepare a repeatable import from the repository root:

```sh
PYTHONPATH=backend .venv/bin/python -m app.menu_import \
  backend/data/nutrition/uva_meal_nutrition.csv \
  --legacy backend/data/nutrition/halal_shack.json \
  --metadata backend/data/nutrition/dietary_metadata.json \
  --rules backend/data/nutrition/component_rules.json \
  --output /tmp/menu-batch.json --sql /tmp/menu-import.sql
```

Review the generated report before executing the SQL through an administrator
connection. Never expose administrator credentials in frontend configuration.
Imports switch the active version only after the complete transaction succeeds.
The content-derived ID makes identical imports no-ops; changed inputs create a new
version. Schema constraints and report counts reject partial or invalid batches.

To add a location, supply its original rows using the same 13 columns. Keep serving
sizes and location-specific variants distinct. Missing nutrient cells are unknown,
not zero. Do not replace uncertain values with inferred nutrition. Attach sourced
dietary metadata by stable row ID in the overlay; include an HTTPS source URL.
Define additive customization groups only where a source supports the components
and combination rules. Complete combo totals never receive implicit sides.

## Runtime configuration

### Vercel

The root `vercel.json` deploys the Vite frontend and FastAPI backend as two
services in one project. Keep the project's Framework Preset set to Services
and its Root Directory at the repository root. Clear project-wide install,
build and output overrides; the frontend service defines `npm ci`,
`npm run build` and `dist`. The backend service uses `app.main:app` relative
to `backend/`, its requirements file, and Python 3.12. Set Node.js to 22.x.
Top-level rewrites send `/api/*` to FastAPI and other paths to Vite, preserving
the existing API paths and shared origin.

Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `GROQ_API_KEY`, and `USDA_API_KEY` in the Vercel
project's Preview and Production environments. `GROQ_MODEL` is optional and
defaults to `openai/gpt-oss-120b`. Only the publishable Supabase configuration
belongs in `VITE_` variables. Enter private provider keys directly in Vercel;
no database password or service-role key is needed by this application.

In Supabase Authentication URL Configuration, set the production Site URL and
allow the actual frontend origin's `/?auth=confirm` and `/#account` callbacks.
Add exact preview callback URLs when testing previews. The existing project's
migrations and menu import are already applied; do not reapply them blindly.

Preview `feature/menu-discovery` to test the current changes. Main will include
them only after the dependency PR #43 and this feature PR are merged in order.
After deployment, check `/api/health`, account confirmation/recovery, profile
and diary sync, food search, and chat recommendations from the hosted origin.

Use the existing ignored environment files or process environment:
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `GROQ_API_KEY`, and optional
`GROQ_MODEL` for the backend. The frontend uses its existing
`VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. No new provider is needed.
`VITE_API_TARGET` optionally changes Vite's API proxy; its default remains port 8000.

The application pools database HTTP calls within its FastAPI lifespan. Menu build
metadata is cached for four project/version pairs. Personalized context is fetched
fresh under the caller's session and is never placed in the shared menu cache.
Chat writes verify the expected account and use RLS plus version checks. The only
browser history persistence is the current chat's opaque ID; messages live in the
owner-protected database. Failed writes preserve the visible conversation.

Restaurant questions list the catalogue's dining locations without choosing a
meal. “A different place” excludes the last recommended location while retaining
dietary and nutrition constraints. Balanced follow-ups prefer another location
when a validated candidate is available; explicit locations and nutrition ranking
take precedence. Chat scrolling stays within the transcript, preserving the
header and composer position when Enter submits a message.

Migration 010 adds the optional `food_style: sweet` search filter. It filters before
ranking and pagination using explicit menu names such as cookies, pastries,
smoothies, and French toast. The API independently checks the same name evidence
and requires a complete serving. This is culinary name matching, not verified
taste metadata; sugar values never establish a match or dietary compatibility.
Sweet requests retain their style across meal-type and location changes. If a
meal-only search has no match, an explicit action can include sweet snacks and
drinks without dropping allergies, dietary requirements, or numeric limits.
Broad sweet-food and approximate-target requests use the same candidate-derived
food-type and location choices as other broad searches. A wording prefix such as
“Help me find” does not require a model call when the remaining request matches
the supported deterministic grammar.

Request parsing shares nutrient aliases, gram/milligram conversion, food-type
wording, and conservative vegetarian/vegan spelling normalization. Bare nutrient
amounts are soft targets; explicit minimums and maximums remain hard constraints.
Unrecognized wording goes to the structured interpreter rather than being ignored.
Interpretation failures retain unresolved messages and existing constraints for
retry or a follow-up, including recovery of saved chats with the retired generic
clarification. Invalid model output is retried once; provider outages and timeouts
show recovery actions instead of asking an unrelated food question. At six pending
messages, the user must retry, edit, or start a new chat rather than silently lose
earlier requirements. These rules do not bypass menu or dietary validation.
The Groq adapter converts single-value literals to enums and optional scalars to
nullable types, following its [structured-output schema requirements](https://console.groq.com/docs/structured-outputs).

## Verification

Use the established frontend `npm run test:coverage`, `npm run lint`,
`npm run format:check`, `npm run build`, and `npm run test:e2e` commands. Install
Playwright's Chromium runtime with `npx playwright install chromium` when absent.
Backend commands from `backend/` are `python -m coverage run -m unittest discover
-s tests -v`, `python -m coverage report`, `ruff check .`, and `ruff format --check .`.

SQL contracts in `backend/tests/*.sql` use synthetic data and roll back. Execute
with `psql -v ON_ERROR_STOP=1` in a designated test database with the migrations and
catalogue installed. The scaling benchmark in `backend/benchmarks/menu_catalogue.sql`
must run only in an isolated database: it temporarily creates 100× menu data and
rolls it back. Run `VACUUM ANALYZE` in that isolated database afterward to remove
benchmark dead tuples before repeating measurements.

A deterministic 25-prompt evaluation uses the imported test catalogue:

```sh
PYTHONPATH=backend .venv/bin/python backend/benchmarks/evaluate_discovery.py \
  --database postgresql://127.0.0.1:55444/hoos_menu44 --output /tmp/evaluation.json
```

This script requires `psql` and the isolated test database's auth fixture. It does
not authenticate a production user or call Groq. Its wall time includes CLI
connection startup, so it is not a pooled API latency measurement.

Approximate amounts (for example, “around 40 grams of protein”) are typed soft
targets and ranked by normalized distance. They do not create an invented minimum,
maximum, or tolerance range. Explicit limits and profile dietary needs remain hard.
