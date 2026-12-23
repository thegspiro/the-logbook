# Testing Guide for The Logbook

How to run the test suites, what continuous integration (CI) runs, and how to
write a test that is worth having. The rules a test must follow are in
[CLAUDE.md](CLAUDE.md) (Pitfalls 13, 22, 28, 30, 37, 38 and 40); this page does
not repeat them.

| Suite            | Runner                   | Where                                    | Run from the repo root                    |
| ---------------- | ------------------------ | ---------------------------------------- | ----------------------------------------- |
| Backend          | pytest                   | `backend/tests/`                         | `npm run test:backend`                    |
| Frontend         | Vitest + Testing Library | beside the source, `src/**/*.test.ts(x)` | `npm run test:frontend`                   |
| Browser (E2E)    | Playwright               | `frontend/src/e2e/`                      | `cd frontend && npm run test:e2e`         |
| Repo scripts     | unittest                 | `scripts/test_*.py`                      | `python3 -m unittest discover -s scripts` |
| Both unit suites |                          |                                          | `npm test` (or `make test`)               |

## Run what the change can break

Run the tests covering the module you changed first, and the wider suite when
the change touches a schema or shared code. A change to prose alone needs no
suite. CI re-tests everything the change can affect.

## Backend

The database-backed tests need MySQL. The suite names its own database,
`intranet_test`, creates it and its tables on the first run, and leaves your
working database alone, **unless `DB_NAME` is set in the environment**, which
wins.

```bash
cd backend

pytest                                         # everything
pytest tests/test_event_lifecycle.py                # one file
pytest tests/test_event_lifecycle.py -k cancel      # by name
pytest -m "not integration and not slow and not docker" -n auto   # no database
pytest -m integration                          # the database-backed tests
```

After merging a branch that changes models, drop the test database and let the
next run rebuild it. The rebuild adds missing tables, never missing columns:

```bash
mysql -e 'DROP DATABASE intranet_test'
```

### Inside the development container

The Compose file sets `DB_NAME` to the application's own database, so a bare
`docker compose exec backend pytest` reads the data you are working with, and
tests that expect an empty database fail. Name the test database, and let the
application's user create it (once per database volume):

```bash
docker compose exec mysql sh -c \
  'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "GRANT ALL ON intranet_test.* TO \"$MYSQL_USER\"@\"%\""'

docker compose exec -e DB_NAME=intranet_test backend pytest tests/test_onboarding_integration.py -v
```

The production image does not carry the tests, so none of this runs
against a production stack. Check a new version there with the
[preflight command](docs/DEPLOYMENT.md), not with the suite.

### Markers

`backend/pytest.ini` registers `unit`, `integration`, `slow`, `docker`,
`onboarding` and `asyncio`, and an unregistered marker fails the run. A test
that uses the `db_session` fixture must be marked `integration`; otherwise CI
hands it to the job that has no database. Each test has 30 seconds
(`--timeout=30`). Async tests need no decorator.

The API contract tests and the container tests are opt-in; their commands are in
[Development: Backend](wiki/Development-Backend.md#testing).

## Frontend

```bash
cd frontend

npx vitest run src/pages/EventDetailPage.test.tsx   # one file
npx vitest run src/pages/EventDetailPage.test.tsx -t "duplicate"   # one test
npx vitest run --coverage                           # everything, with coverage
npm run typecheck && npm run typecheck:tests        # the app, then the tests
```

`npm test` starts Vitest in watch mode in a terminal. Setup that every test
shares (`matchMedia`, the observers, the accessibility matcher) is in
`src/test/setup.ts`, and shared render helpers are in `src/test/utils.tsx`.

An accessibility check is one assertion; `src/components/Modal.a11y.test.tsx`
is an example:

```typescript
import { axe } from 'vitest-axe';

const { container } = render(<MyComponent />);
expect(await axe(container)).toHaveNoViolations();
```

## Browser tests

```bash
cd frontend
npx playwright test src/e2e/<file>.spec.ts --project=chromium --trace off
npx playwright test src/e2e/<file>.spec.ts --project=chromium --repeat-each=5 --trace off
```

A test that passes only on a retry fails CI. Run a new or changed spec several
times, on every project CI uses, before pushing it. Running Mobile Safari
locally takes extra setup, described in CLAUDE.md's Pitfall 38.

## What CI runs

A pull request runs the jobs its changed paths can affect; both unit suites run
on every pull request. The table of which job runs when is in
[CLAUDE.md](CLAUDE.md#what-ci-runs-by-what-changed-2026-11-19).

### Coverage floors

Coverage floors are a **ratchet** set a couple of points under the measured
number. They block a regression; they are not a target. Raise them as coverage
grows, and never lower them.

- **Frontend** (`frontend/vitest.config.ts`): 31% of lines, 23% of functions,
  25% of branches and 30% of statements, over the whole source tree and not
  only the files a test imports.
- **Backend** (`.github/workflows/ci.yml`): 51% of the whole app, and
  separately 35% of `app/api`, `app/services`, `app/core` and `app/utils`. The
  second floor exists because models and schemas count as covered as soon as
  they are imported, which would hide a loss of coverage in the code that can
  hold a bug.

## Property-based tests

`hypothesis` generates inputs for the Pydantic schemas; see
`backend/tests/test_schema_property.py`.

```python
from hypothesis import given
from hypothesis import strategies as st


@given(title=st.text(min_size=1, max_size=200).filter(str.strip))
def test_any_real_title_is_accepted(title): ...
```

## Mutation testing (a diagnostic, not part of CI)

Coverage says a line ran. It does not say a test would notice if the line were
wrong. Stryker changes the code a little at a time and reports which changes no
test caught.

**Stryker is deliberately not a declared dependency.** It is an occasional
diagnostic with a large dependency tree. Install it for the run, pinned, so
that a new major version does not change the score you are comparing against:

```bash
# from the repo root; --no-save keeps it out of package.json and the lockfile
npm install --no-save @stryker-mutator/core@10.0.0 @stryker-mutator/vitest-runner@10.0.0

cd frontend
npx stryker run stryker.pilot.json                                 # the pilot set
npx stryker run stryker.pilot.json --mutate src/utils/apiCache.ts  # one file

# An interrupted run leaves a sandbox behind
rm -rf .stryker-tmp
```

Run the install line first. Without it, `npx stryker` offers to download
`stryker`, which is an **unrelated package**, instead of `@stryker-mutator/core`.

The `mutate` list in `stryker.pilot.json` names the files to change, and
`vitest.stryker.config.ts` names the test files to run. A file whose tests are
missing from the second list reports every change as survived, which looks like
a collapse in test quality and is not one, so add both together.

**Look at each survivor before calling it a gap.** Some changes leave the
code's behaviour the same, and no test can catch those. Two in `apiCache.ts`
will always survive:

| Change                                  | Why no test can catch it                                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `cache.size > MAX_CACHE_ENTRIES` → `>=` | At exactly the cap there is nothing to evict, so both forms do the same.                                                          |
| `if (!oldest.done)` → `if (true)`       | The condition is always true at run time. It is there to narrow the type, and removing it fails the type check instead of a test. |
