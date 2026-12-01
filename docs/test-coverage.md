# Test coverage

Issue #37 extends regression coverage for account/session isolation, profile
validation, nutrition calculation, diary writes, food search, chat streams,
recommendation evidence, provider failures, and application startup.

## Scope

Frontend coverage includes every production `.ts` and `.tsx` module under
`frontend/src`, including the entry point and chat stream reader. Test files,
test setup, and TypeScript declarations are excluded. Backend coverage includes
every Python module under `backend/app`. Reports measure application code;
CSS, SQL migrations, dependencies, and tooling configuration are not executable
JavaScript or Python application code.

Vitest requires 100% line and function coverage for each frontend module.
Coverage.py requires 100% backend line coverage. The existing GitHub Checks
workflow runs both coverage commands. Frontend statement and branch metrics
remain visible in the report and are separate from the line-coverage gate.

## Run

From `frontend`, run `npm run test:coverage`. The HTML report is written to
`frontend/coverage/index.html`.

From `backend`, run:

```sh
../.venv/bin/python -m coverage run -m unittest discover -s tests -v
../.venv/bin/python -m coverage report
../.venv/bin/python -m coverage html
```

The backend HTML report is written to `backend/htmlcov/index.html`.

All new provider tests use mocked HTTP/model responses. Account and diary tests
use controlled service doubles; these tests do not sign up real users, change
hosted data, or require API credentials. Browser tests cover desktop and mobile
workflows separately and do not contribute to the unit-test line report.
