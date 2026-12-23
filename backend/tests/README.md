# Backend Tests

This directory holds the whole backend suite, more than 2,000 test modules. How
to run it, inside or outside Docker, is in the
[Testing Guide](../../TESTING.md). This page covers the fixtures in
`conftest.py`.

## The test database

The suite uses real MySQL, in a database of its own (`intranet_test` unless
`DB_NAME` is exported), created on the first run.

`db_session` gives each test a session inside a transaction that is always
rolled back:

- Rows written through `db_session` are gone when the test ends, even when the
  service under test calls `commit()`: the session joins the outer transaction
  with `join_transaction_mode="create_savepoint"`, so a commit only releases a
  savepoint.
- A test that opens its own connection or session is outside that transaction.
  It must delete what it writes.
- Mark a test that uses `db_session` as `integration`.

## Fixtures

| Fixture                                                                | Gives you                                             |
| ---------------------------------------------------------------------- | ----------------------------------------------------- |
| `db_session`                                                           | An async session, rolled back after the test          |
| `setup_org_and_admin`                                                  | An organization and an administrator, already created |
| `sample_org_data`, `sample_admin_data`                                 | Valid input for creating each                         |
| `sample_roles_data`, `sample_departments_data`, `sample_stations_data` | Input for the matching onboarding steps               |

Some behaviour applies to every test without being asked for:

- **Malware scanning is off** and uploads go to a scratch directory. A test
  about scanning turns it on and replaces the scanner.
- **Sessions count as recently re-verified**, so an endpoint behind
  `require_stepup` lets the caller in. Tests about that check opt out.
- **A test that leaves a `patch()` behind fails**, with the attribute named. See
  Pitfall 22 in [CLAUDE.md](../../CLAUDE.md).

## The onboarding tests

`test_onboarding_integration.py` creates the organization, the default
positions and the system owner through the service, which is the path a new
installation depends on. The other `test_onboarding_*.py` files cover each step.

`run_onboarding_tests.sh` runs the first, or all of them with `--all`:

```bash
cd backend
./run_onboarding_tests.sh
./run_onboarding_tests.sh --all
```

A `MissingGreenlet` error in one of these means a lazy relationship was read
outside the async session. Load it first, for example with
`await db.refresh(user, ["positions"])`.
