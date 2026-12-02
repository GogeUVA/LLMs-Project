# Performance and validation evidence

Measurements are local, dated December 2, 2026. Raw results are adjacent JSON
files. They are development evidence, not production latency or capacity claims.

## Baseline and architecture

The original 10-record JSON load/filter/compact path measured P50 0.0876 ms,
P95 0.1026 ms, and P99 0.1464 ms across 200 warm local iterations. Its selector
received 5,009 characters of menu JSON in addition to request/schema context.
The ordinary production flow used two sequential model calls before correction
retries. Those measurements exclude authentication, transport and inference.

The new catalogue contains 1,248 spreadsheet rows plus 10 original sourced Halal
Shack records across 19 locations. The normal chat uses zero model calls for the
supported simple grammar and one interpretation call for unfamiliar requests.
The model receives compact intent state rather than menu records. Menu growth
does not increase this prompt's menu content. No model performs nutrition math.

The JSON baseline and expanded SQL workload have different data sizes and query
semantics, so their sub-millisecond timings are not a like-for-like speedup claim.
The measurable reduction is model calls/menu context; complete production
end-to-end latency requires an authenticated deployment evaluation.

## Local PostgreSQL retrieval

`backend/benchmarks/menu_catalogue.sql` measures the full search RPC, including
candidate counts, ranking and bounded serialization. Synthetic menu copies remain
inside a rollback transaction. Initial results used 30 warm samples per scenario;
optimized results used 10. Small samples do not establish production tail latency.

| Scale | Records | Broad P95 | Location + protein P95 | Vegetarian P95 |
|---|---:|---:|---:|---:|
| Original catalogue | 1,258 | 6.683 ms | 2.902 ms | 10.237 ms |
| 10× | 12,580 | 89.647 ms | 10.708 ms | 23.653 ms |
| 100× | 125,800 | 321.615 ms | 35.046 ms | 139.878 ms |

These final figures include migration 008’s direct-RPC guard. Frontend/browser
test jobs ran during part of the final benchmark, adding development-machine
contention; they are not an isolated comparison of guard overhead. Skipping unused daily-target
scoring and disabling JIT reduced broad-search P95 from 17.952 to 6.413 ms at
1× and from 1,223.627 to 348.569 ms at 100×. An intermediate optimization without
JIT disabled became slower and was stopped; it is not counted as a successful run.

EXPLAIN ANALYZE at 100× selected `menu_variants_location_protein` for a direct
location/protein query: five returned rows, approximately 0.048 ms execution.
This narrower direct SQL plan is not the full RPC timing. Broad counts still
require scanning eligible rows; the 50 ms target is not met for all 100× queries.

Eight concurrent local connections completed 80 broad RPC queries with P95
11.064 ms and no query errors. Throughput including CLI startup was 633 queries/s.
This excludes authentication, HTTP, model inference and custom bowl construction;
it is not application-user capacity. See `concurrency.json`.

## Composition, conversation and live-provider observations

A local vegan/vegetarian build workload evaluated 10,164 supported combinations
in about 451 ms before precomputing decimal contributions and retaining only the
best result per base. The revised constructor measured about 252 ms for the same
vegan workload. These are single-run diagnostic timings, not percentile claims.
It uses lazy combinations, incremental maximum/minimum pruning and a fixed node
budget, with explicit incomplete-search reporting. Construction runs off the API
event loop; shared caches contain versioned menu metadata, never user context.

The deterministic 25-prompt evaluation reaches all 25 expected final outcomes in
one or two turns, with zero model calls. It distinguishes unavailable constraints,
impossible goals, broad requests, source-supported vegan/vegetarian meals and
actual dynamic refinements. See `evaluation-25.json`. Unit and SQL tests separately
assert nutrition arithmetic, boundaries, dietary evidence and independent final
validation; status matching alone is not a nutritional accuracy metric.

Early live interpretation checks included four parsed responses and one provider
failure; retrying the vegetarian transformation parsed successfully. A subsequent
matched synthetic request ran through both actual recommendation flows using
`openai/gpt-oss-120b`, with the same Halal Shack source records and no saved profile:

| Flow | Model calls | Input tokens | Output tokens | Total tokens | Local flow wall time |
|---|---:|---:|---:|---:|---:|
| Original filtering + interpretation + validated selection | 2 | 1,936 | 752 | 2,688 | 2,376 ms |
| Database discovery, compact intent bounds | 1 | 1,199 | 538 | 1,737 | 1,656 ms |

Both returned validated recommendations. These provider samples preceded the
approximate-target follow-up in migration 009. Compact bounds omit unused nutrients,
reducing total tokens by about 35% in this sample. The initial verbose structured
format used 2,645 tokens, so the response schema was revised after a failing
regression test. See `live-provider-metrics.json`; the separate unfiltered-selector
diagnostic is retained as `provider-transport-diagnostic.json`, not treated as an
equivalent production baseline.

At the [published Groq model rates](https://console.groq.com/docs/models) checked
December 2, 2026 ($0.33/million input tokens and $0.71/million output tokens), these
samples correspond to estimated uncached list-price costs of $0.001173 and
$0.000778 respectively. They are pricing estimates, not observed charges. Free
quotas and actual billing may differ. Cache-hit counts were not reported by the
provider; no cache savings are claimed. One request per flow cannot establish
P50/P95/P99 or a stable latency improvement. New-flow wall time includes local
`psql` startup; neither flow includes account verification or browser rendering.

Streaming sends an actual search-progress event before the validated response.
It never streams generated nutrition values. Browser tests use fixture network
responses and verify refinement, visible meal headings, macro/remaining displays,
source notes and successful diary logging on desktop and phone viewports.
Production Core Web Vitals, authenticated live user throughput and deployed
end-to-end P50/P95/P99 have not been measured.

## Remaining data limitations

- Cash prices, current opening hours and individual meal-exchange eligibility are
  not established by the spreadsheet. Explicit requests for unsupported facts
  receive clarification rather than an invented match.
- Complete allergen evidence is not available for most records. Unknown records
  cannot satisfy an allergy restriction. Official dietary overlays cover only
  explicitly documented items/components, not every restaurant.
- Customization rules currently cover sourced Blenz bowl configurations. Other
  restaurants' fixed combos use their provided complete totals. Further supported
  customizations require sourced rules and nutrient components.
- Some locations have no matching supplied or verified logo; their name remains
  visible without substituted or invented artwork.
- Supabase's security advisor reported the existing disabled leaked-password
  protection setting, and no menu/history policy findings. Configuration guidance:
  https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
