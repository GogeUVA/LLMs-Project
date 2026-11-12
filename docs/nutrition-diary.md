# Nutrition diary

Sign in and open **Nutrition** to view a date's food diary, nutrient totals,
and current goals. **Edit goals** opens the profile's existing goal editor.
Use the pencil to change consumed servings or the trash icon to remove a log.

To log a recommended meal, use **Log meal** in the chat and choose the date,
meal group, and servings. Selecting a recommendation does not log consumption.
Use **Add food** beside a meal to search USDA foods by name or brand. Select a
result, serving size, and amount, then log it. The preview updates with the
quantity, and the diary refreshes after saving.

Logs sync through Supabase using the existing authenticated session. Apply
`backend/migrations/002_food_diary_entries.sql` after the profile migration.
Food search needs `USDA_API_KEY` in the backend environment. It uses the existing
HTTP client and does not require a new database migration or dependency.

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

## Food data

USDA common foods use reported household gram weights or weight-based portions.
Branded foods retain their reported gram or milliliter basis and use published
label values when available. Missing nutrients remain unknown. The source link
opens the corresponding USDA record. Search failures preserve the query; failed
logs preserve serving choices and reuse the request ID on retry.

- [USDA API guide](https://fdc.nal.usda.gov/api-guide/)
- [USDA branded-food data documentation](https://fdc.nal.usda.gov/docs/Branded_Foods_Documentation_Apr2024.pdf)
