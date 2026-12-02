# Menu discovery assessment

Scope: expanded menu storage, deterministic discovery and refinement, personalization,
and chat presentation. The supplied request is the acceptance specification. Work
uses a separate feature/menu-discovery branch based on PR #43; that PR stays unchanged.
Issue #15 covers the existing sourced Halal Shack records, and #34 overlaps daily
nutrition context. Existing uncommitted work in other checkouts is not modified.

## Baseline

304 frontend tests and 164 backend tests pass, with 100% application line coverage.
React/Vite uses a bearer-token API boundary and Supabase Auth. Profiles, diary
snapshots, and onboarding use owner RLS. The backend has HTTPX but no PostgreSQL
driver. It reloads 10 Halal Shack records from JSON per recommendation. The
interpreter and meal-ID selector normally make two sequential Groq requests.
Each creates a fresh HTTP client. Alternative requests exclude IDs but replace the
last visible turn. Chat state is component-local and is lost on navigation.

A 200-sample warm local load/filter/compact benchmark measured P50 0.0876 ms,
P95 0.1026 ms and P99 0.1464 ms, with 5,009 menu JSON characters in the selector
prompt. This excludes authentication, network and inference. SQL is unlikely to
improve a ten-record local scan; reducing inference calls is the larger opportunity.
No live latency or token measurement is claimed by this baseline.

The workbook has 1,248 rows across 18 locations. Row types are 1,152 Menu item,
46 Supplemental option and 50 Side. Those labels do not establish completeness,
meal-exchange eligibility, dietary compatibility, or official nutrition verification.
Names and serving descriptions include assumptions and encoding artifacts. Preserve
source rows and blanks alongside normalized values and quality warnings. The current
Halal Shack JSON contains 10 fixed meals, not customizable-component rules.

## Implementation sequence

1. Write import, retrieval, security, and composition tests before schema/import code.
2. Add a normalized Supabase/PostgreSQL catalogue, immutable import provenance,
   numeric columns, variants and explicit component rules. Retain original source
   files. Import idempotently inside a transaction and emit a quality report.
3. Add a narrow authenticated retrieval RPC using static SQL and existing HTTPX.
   This reuses Supabase/PostgREST without a new backend driver, service-role browser
   key, vector store, Redis, or solver dependency. Test SQL locally before hosted DDL.
4. Build typed discovery intent, short deterministic fast paths, one-call fallback,
   independent validation, stable ranking, distinct-option counts and candidate-
   derived questions. Keep old API contracts compatible during the transition.
5. Fetch account context under the verified session, preserve structured refinements,
   and use dietary needs as hard constraints and remaining daily targets as soft
   ranking signals unless the current request explicitly makes them hard.
6. Integrate functional chat choices, meal summaries/logging, state restoration and
   nutrition contributions. Do not change home, onboarding, or authentication.
7. Run regression/security/accessibility checks and before/after benchmarks with
   real-data and isolated synthetic scale fixtures. Report limits and actual metrics.

## Research and decisions

- [Groq latency](https://console.groq.com/docs/production-readiness/optimizing-latency),
  [structured outputs](https://console.groq.com/docs/structured-outputs),
  [prompt caching](https://console.groq.com/docs/prompt-caching), and
  [prompting](https://console.groq.com/docs/prompting): use a stable instruction
  prefix, compact structured state, bounded output and schema validation. Cache
  availability and hits must be measured, not assumed. Check the configured model's
  strict-mode support before changing transport settings.
- [OpenAI latency guidance](https://developers.openai.com/api/docs/guides/latency-optimization),
  [Anthropic workflows](https://www.anthropic.com/research/building-effective-agents),
  and [context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents):
  prefer a small predictable pipeline; omit the meal-selection inference call when
  ordinary retrieval/ranking can decide. Do not give the model SQL execution access.
- PostgreSQL [indexes](https://www.postgresql.org/docs/current/indexes-multicolumn.html),
  [EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html), and
  [trigrams](https://www.postgresql.org/docs/current/pgtrgm.html): index actual filter
  and join paths, verify plans at scale, and preserve exact/alias matching before
  bounded fuzzy matching. A sequential scan can be appropriate at this size.
  [SQLite planning](https://www.sqlite.org/queryplanner.html) was considered, but a
  second production database is unnecessary. [CP-SAT](https://developers.google.com/optimization/cp/cp_solver)
  is deferred until measured rule complexity warrants it; bounded composition must
  report an inconclusive search separately from no valid solution.
- [Google clarification research](https://research.google/pubs/asking-clarifying-questions-for-preference-elicitation-with-large-language-models-2/)
  and [Microsoft HAX](https://www.microsoft.com/en-us/haxtoolkit/ai-guidelines/): ask
  only candidate-derived questions that reduce the result set and make corrections
  easy. The DOI full-text endpoint returned 403; no full-text observation is claimed.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and
  [Web Vitals](https://web.dev/articles/vitals): retain keyboard and screen reader
  status/stop controls, reduced motion, readable typography and stable dimensions.
- [Anthropic evals](https://www.anthropic.com/research/demystifying-evals-for-ai-agents):
  distinguish deterministic regression evidence from live-provider evaluations.
  [OWASP SQL](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)
  and [prompt injection](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html):
  validate bounded arguments, use static parameterized queries, constrain privileges,
  and never trust instructions or nutrition claims in model/retrieved text.

Dietary metadata requires independently sourced evidence. The official Halal Shack
Fall 2026–Spring 2027 chart explicitly marks Falafel Pita vegetarian and lists milk,
sesame and wheat. It must not be labeled vegan. A tofu or vegan word in an imported
name is not a complete-dish certification. Unknown allergies remain unknown.
