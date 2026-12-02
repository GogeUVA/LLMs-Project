# Accounts and profile sync

The React interface uses Supabase Auth and the official JavaScript client.
Signed-in profile reads and saves use the student's session. The database
policies restrict access to the student's own row. Profile, Nutrition, and Chat require an account. The public landing page and
authentication screens remain available without a session.

## Configure locally

Set these values in the ignored frontend/.env.local file:

```dotenv
VITE_SUPABASE_URL=https://khyfpjwelksxlgynzxqc.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-project-publishable-key
```

The publishable key is intended for browser applications. Database access is
controlled by the authenticated session and row-level security.
Keep secret/service-role keys out of the frontend.

The profile migration is applied to the configured Supabase project. For a new
project, inspect its schema before applying
backend/migrations/001_student_profiles.sql. The migration creates
student_profiles and its policies. It fails if the table already exists.

In Supabase Auth settings, enable email/password sign-in and email confirmation.
Allow the exact confirmation callback URL for each frontend origin, for example
`http://localhost:5173/?auth=confirm`. The current preview uses
`http://127.0.0.1:4176/?auth=confirm`. Password-reset links use `/#account`,
which must also be allowed when testing recovery. A callback outside the allowlist
falls back to Supabase's Site URL.

The configured project now allows confirmation callbacks for localhost:5173,
127.0.0.1:5173, and 127.0.0.1:4176. Its existing Site URL is unchanged.
After registration, a dedicated confirmation screen offers resend, change-email,
and sign-in actions. Confirmation callbacks restore the session and open Profile;
expired links offer a new confirmation email without displaying provider diagnostics.

The backend also needs these process environment variables:

```dotenv
SUPABASE_URL=https://khyfpjwelksxlgynzxqc.supabase.co
SUPABASE_PUBLISHABLE_KEY=your-project-publishable-key
```

Use the same project as the frontend. Every core API request sends the current
user's bearer token. FastAPI verifies it with Supabase Auth before running food
search, goal calculations, or meal recommendations. Missing or expired sessions
return 401; unavailable account verification returns 503. `/api/health` stays public.
Neither a database password nor a service-role key is needed for this verification.
Environment files remain ignored; export variables in the launching terminal or
load the ignored file before starting the process.

Restart the relevant development server after changing its configuration.

## Data behavior

A student can explicitly import a browser profile into an empty account.
Existing account profiles take precedence. A successful save advances the
row's version. An update must match the version originally loaded, so a
conflict prompts the student to reload before saving again. Unsaved edits
remain visible when a save fails.

Sign-out clears the account interface and returns to the public landing page.
An expired session closes private controls and requests sign-in. Direct visits to
protected pages resume at the requested page after sign-in.
Account profiles are not copied into guest browser storage.

## New-account onboarding

Apply `backend/migrations/003_user_onboarding.sql`, followed by
`backend/migrations/004_restrict_onboarding_functions.sql`, after reviewing the
project's existing schema. Both are applied to the configured project.

A signup trigger creates pending tutorial progress for future accounts. Existing
accounts are marked not-required, including accounts created before the migration
that have an empty profile. Profile does not include a tutorial restart action.
Welcome, Profile, Nutrition, and Chat use the existing application screens.
Profile answers are optional; Next does not save them automatically. Chat examples
fill the composer without sending a request.

Authenticated users can read and update only their own progress. Version checks
protect against stale writes, and account changes discard obsolete results.
Completion, Skip, and Close persist; a load or save failure does not block the app.
A failed dismissal stays hidden locally with a retry action for persistence.

## Verification

Component tests use mocked account services. Before declaring hosted sync
verified, apply the migration to a test project and check sign-up, email
confirmation, password recovery, persistence in another browser session,
and isolation between two independent users. A second user must not be able
to read or update the first user's row or insert a row under that user's ID.
Use two loaded copies of a profile to verify a stale update fails after the
other copy saves.

Run the database checks on an isolated PostgreSQL database configured with
Supabase-compatible auth roles, or on a Supabase test project:

```sh
psql "$TEST_DATABASE_URL" -f backend/tests/student_profiles.sql
```

The checks create synthetic users inside a transaction and roll them back.
They verified profile ownership, version conflicts, schema validation, and
anonymous-access restrictions on both the local database and the configured
Supabase project. Email confirmation and password-recovery delivery require a
separate browser check with an authorized email address.

Run the onboarding SQL checks with:

```sh
psql "$TEST_DATABASE_URL" -f backend/tests/user_onboarding.sql
```

These transactional checks passed locally and on the configured Supabase project.
They cover signup eligibility, owner isolation, state validation, optimistic
versions, anonymous access, and restricted trigger-function privileges. Synthetic
accounts are rolled back. Browser tests cover confirmation handoffs with a mocked
Auth provider; actual email delivery remains a separate live check.
