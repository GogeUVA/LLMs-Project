# Nutrition diary

Sign in and open **Nutrition** to view a date's food diary, nutrient totals,
and current goals. **Edit goals** opens the profile's existing goal editor.
Use the pencil to change consumed servings or the trash icon to remove a log.

To log a recommended meal, use **Log meal** in the chat and choose the date,
meal group, and servings. Selecting a recommendation does not log consumption.
General food search is a separate upcoming integration.

Logs sync through Supabase using the existing authenticated session. Apply
`backend/migrations/002_food_diary_entries.sql` after the profile migration.
No additional credentials or dependencies are required.

Each row stores a nutrition snapshot per serving, source identifier, date,
meal group, and consumed servings. Nutrients missing from the source remain
unknown. Totals scale known values by servings; incomplete totals do not show
an exact remaining allowance. Goals are the current profile targets, including
when viewing earlier dates. No historical goal snapshots are stored yet.

Row-level security restricts reads and writes to the authenticated owner.
Updates and deletions require the loaded version to prevent stale edits.
Retries reuse the logging request ID, so uncertain network outcomes cannot
insert the same log twice. A duplicate prompts the user to inspect the diary.

## Checks

```sh
cd frontend
npm test
npm run test:e2e
npm run lint
npm run build
```

Run database checks against an isolated Supabase-compatible database:

```sh
psql "$TEST_DATABASE_URL" -f backend/tests/food_diary_entries.sql
```

The SQL checks create synthetic users and roll back their changes. They cover
ownership, anonymous restrictions, portion validation, stale edits, and deletion.
