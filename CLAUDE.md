# CLAUDE.md — Project Context for Claude Code

## IMPORTANT: Fix All Errors — Non-Negotiable

**Never ignore or silently pass over an error you encounter — compilation
errors, type errors, lint violations, warnings, or failing tests — regardless
of whether it is pre-existing or outside the scope of your current task. Every
error you encounter must be addressed before the task is complete. There are
exactly two acceptable responses, and silence is neither:**

1. **Fix it** at its root cause, in the same commit. This is the default and
   the strongly preferred response.
2. **Escalate it** — when, and only when, the fix genuinely exceeds the current
   scope (see "Hard Stop" below) — by stopping and reporting the complete list
   of errors before proceeding.

These two paths share one non-negotiable principle: **you never continue past a
known error without either fixing it or surfacing it.** Acknowledging an error
and moving on is a violation; describing it as context and continuing is a
violation.

### There Are No Acceptable Pre-Existing Errors

The phrase "pre-existing error" is not a valid reason to skip a fix. If an
error existed before your current task began, it still must be resolved — by
default in the same commit. If you discover it, you own it. The age or origin
of an error never downgrades your obligation to address it; it only ever
determines which of the two responses above applies.

### What "Fix" Means

Fixing an error means resolving its root cause. The following are **not** fixes:

- Adding `// @ts-ignore`, `// eslint-disable`, or `# noqa` to silence a
  violation (see Pitfall #10 "Python Lint Violations" for the narrow `# noqa: F401` exception)
- Casting to `any` or `unknown` to suppress a type error
- Wrapping a broken call in a try/catch to hide a runtime failure
- Deleting a test that is failing

### Hard Stop Before Continuing

This is the escalation path from response #2 above — the _only_ sanctioned
alternative to fixing an error, never a license to ignore one. If fixing a
discovered error would genuinely exceed the scope of the current task (e.g.,
hundreds of strict-mode violations across unrelated files), **stop and report
the full list of errors before proceeding.** A complete inventory with no
action taken is acceptable; silently continuing past a known error is not.

### Completion Gate

A task is not complete if any of the following are true after your changes:

- `tsc --noEmit` reports errors in any file (not just files you touched)
- `flake8` reports violations in any modified Python file
- `npm run lint` exits non-zero
- Any existing test is newly failing

## Code Comments & Documentation

Comments exist to explain **why**, not **what**. Experienced developers can read
the code. A comment that restates the syntax it sits next to adds noise and
becomes a maintenance liability the moment the code changes. Delete it.

### What Belongs in a Comment

Write a comment when the code alone cannot communicate:

- **Business rules and domain constraints** — e.g., why a specific status
  transition is prohibited, or why a field has a seemingly arbitrary length limit
- **Non-obvious technical decisions** — e.g., why a query is structured to avoid
  a MySQL optimizer pitfall, or why a particular async pattern was chosen over a
  simpler one
- **External dependencies and their quirks** — e.g., a third-party API behavior,
  a browser inconsistency, or a known library bug being worked around
- **Safety-critical invariants** — e.g., a condition that must remain true to
  prevent a security or data integrity issue, where a casual refactor could
  silently break it
- **Intentional departures from convention** — if code deliberately does
  something that looks wrong but is correct for a specific reason, say so

## Changelog Entries Are No Longer Part of a Pull Request

**Do not add an entry to `CHANGELOG.md`.** The file was closed on 2026-09-08 and
is a historical record through that date; nothing appends to it, and nothing
appends to the monthly archives under `docs/changelog/` either.

The reason is mechanical rather than a judgement that the history stopped
mattering. Several sessions work this repository at once, every one of them
added its entry at the top of `## [Unreleased]`, and two branches writing
different content at the same file offset conflict on the pair every time — not
because they disagree, but because neither can be placed relative to the other
without a rule. `.gitattributes` supplies that rule for a local merge, but
GitHub's server-side merge ignores merge drivers, so the merge button still
refused and every pair had to be resolved by hand. The changelog was the largest
single tax on merging parallel work, and it bought nothing the merged pull
requests do not already record.

So the narrative goes where it was already going, in files that are per-feature
and therefore rarely land at the same offset:

| What                                       | Where                                                                      |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Why a change was made, what it fixed       | the pull request's Summary and Changes                                     |
| A security-review finding and its fix      | `docs/security-review/<FEATURE>.md` and its `PROGRESS.md`                  |
| An app-review pass                         | `docs/app-review/PROGRESS.md`                                              |
| A documentation pass's change audit        | top of `docs/CHANGE_AUDIT_YYYY-MM.md` and `wiki/Recent-Changes-YYYY-MM.md` |
| Something the owner must decide, or accept | `docs/KNOWN_LIMITATIONS.md`                                                |
| Anything that can stop an upgrade booting  | `docs/UPGRADING.md` — **still required**, and not covered by the freeze    |

**Change audits are filed by month, one section per pass.** A documentation
pass adds its section at the top of the current month's
`docs/CHANGE_AUDIT_YYYY-MM.md` and `wiki/Recent-Changes-YYYY-MM.md` (creating
both files when a month begins), never a new per-pass file: twenty per-pass
files had piled up by 2026-10-12 and were merged into monthly ones. A pass is
one writer a day, so a shared monthly file does not reintroduce the offset
collisions described above.

`docs/UPGRADING.md` is the one exemption and is deliberate: an operator
upgrading an existing installation has nowhere else to read that a flag now
refuses to start, and that file is per-change prose that concurrent branches do
not collide on the way an append-only ledger does.

**Branches opened before the freeze still carry entries.** Merging one is
unchanged — resolve the `## [Unreleased]` conflict by keeping both sides, as
below. Do not strip an existing entry out of someone else's open branch, and do
not delete anything already in `CHANGELOG.md`.

**Two things still edit the file, and neither is a per-PR entry.** A **release
cut** — `docs/RELEASE_CANDIDATE_PLAN.md` item 3.2, retitling `## [Unreleased]`
as a dated version section — rearranges frozen history rather than adding to it,
and stays part of the release process. A **monthly archive move** does the same,
relocating closed `###` sections into `docs/changelog/`. Both are deliberate,
infrequent, and done alone rather than riding along with a feature branch, so
neither reintroduces the offset collision this freeze exists to end. What is
banned is a pull request appending its own change's entry.

## Pre-Commit Verification Checklist

Before committing any changes, mentally verify these items (the most frequent sources of bugs):

- [ ] **No `??` on form values** — used `||` to coerce empty strings to `undefined` for all optional API fields
- [ ] **`nullable=True` on SET NULL FKs** — every `ondelete="SET NULL"` column has `nullable=True`
- [ ] **Indexed access has fallbacks** — `arr[0] ?? ''` not bare `arr[0]` (due to `noUncheckedIndexedAccess`)
- [ ] **Schema fields match** — Pydantic `Optional` for any field the frontend may omit; enum values are lowercase
- [ ] **No `BaseHTTPMiddleware`** — new middleware uses pure ASGI `__call__(scope, receive, send)`
- [ ] **Module axios has auth** — new module axios instances include `withCredentials: true` + CSRF interceptor
- [ ] **No unused imports (frontend or backend)** — TypeScript strict mode rejects them; Python flake8 F401 catches them. Remove all unused imports before committing
- [ ] **No Python lint violations** — no F401 (unused imports), F811 (redefined unused), F821 (undefined names), E303 (excess blank lines), or W291/W293 (trailing whitespace). Run `flake8` on changed files before committing
- [ ] **Seed migrations registered** — new seed data files added to `SEED_DATA_FILES`; org_id is nullable for system records
- [ ] **No `CHANGELOG.md` entry in the diff** — the file is closed to new entries (see above). `docs/UPGRADING.md` carries upgrade-blocking changes instead; a release cut or archive move may still edit `CHANGELOG.md`, on its own branch
- [ ] **JSON column deep copy** — code modifying nested keys in JSON columns uses `copy.deepcopy()` or `flag_modified()`, never `dict()` shallow copy
- [ ] **New route registered in all three registries** — `APPLICATION_PAGES.md`, `testingRegistry.ts` and `e2e/mobile-route-inventory.ts`, policed by three different CI jobs (see Pitfall #30a)
- [ ] **DB-backed tests marked `integration`** — a `db_session` test under a module-level `pytest.mark.unit` runs in the no-database job and fails on the fixture (see Pitfall #30b)
- [ ] **Log messages formatted once** — never an f-string message combined with logger arguments; an id rather than user-supplied text where the id is enough (see Pitfall #33)
- [ ] **New dependency verified** — name checked against the registry and the project's own docs, pinned like its neighbours, and named in the PR Summary (see Pitfall #34)
- [ ] **Migration handles existing rows** — a tightened column, new unique or foreign key, or required column settles the rows already there, and a test proves it with rows present (see Pitfall #35)
- [ ] **Safe to run twice** — a new webhook handler, scheduled task or retried write names the id that makes a second run a no-op, constrains it, and tests a double delivery (see Pitfall #36)
- [ ] **The test was seen to fail** — a bug fix's test went red against the unfixed code; a test and the code it checks are not changed in one commit without a stated reason (see Pitfall #37)
- [ ] **No clock read at import in a test** — `NOW`/`TODAY` come from a `_clock()` registered with `tests/clock_support.py`, read as each test starts (see Pitfall #40)
- [ ] **E2E passes on the first attempt** — a new or changed spec was run with `--repeat-each` on every project CI runs it on, Mobile Safari included; a pass on retry fails CI (see Pitfall #38)

## Project Overview

The Logbook is an open-source modular intranet platform for fire departments and emergency services. It is a monorepo with an npm workspaces structure containing a React frontend and a Python backend.

**One department per installation** _(owner policy, 2026-11-01)_. Each
installation serves one department. The multi-organization code already in the
tree (`organization_id` on every table, Pitfall #14's scoping) stays and is
still enforced, but new work does not add multi-department handling: a question
that arises only when several departments share one install is answered for the
single-department case. See "Owner Decisions of 2026-11-01" in
`docs/KNOWN_LIMITATIONS.md`.

**Not deployed yet** _(owner statement, 2026-12-11)_. No department runs The
Logbook in production, so there is no stored data, no client and no saved
configuration that a change has to stay compatible with. Until the owner says
a deployment exists:

- Fix a wrong behaviour outright. Do not keep the old behaviour alive for
  rows, payloads or settings that "might already exist", and do not ask
  whether a fix is acceptable because it could reject something saved before.
- A tighter validation rule, a narrower permission or a changed response shape
  is an ordinary change, not a breaking one. Say what changed in the pull
  request; no migration path or rollout plan is needed.
- This does not loosen the migration rules. Migrations still chain, still run
  both ways and are still idempotent, and one that has merged to `main` is
  still never edited: development and demo databases have run it.

When that stops being true this paragraph is wrong, and the owner will say so.
Remove it then, in the same change that first treats existing data as real.

## Tech Stack

### Frontend (`/frontend`)

- **Bundler:** Vite 8.4
- **Framework:** React 19.3 (SPA, not Next.js or React Native)
- **Language:** TypeScript 5.9 (strict mode — see below)
- **Routing:** react-router 8.5 (core package; react-router-dom was retired with v7)
- **State management:** Zustand 5.1
- **Forms:** react-hook-form 7.93 + Zod 4.6 validation
- **Styling:** Tailwind CSS 4.3 (dark mode via `class` strategy)
- **HTTP client:** Axios 1.22
- **Auth (client):** httpOnly cookies (managed by backend); no client-side JWT handling
- **Icons:** lucide-react
- **PWA:** vite-plugin-pwa

### Backend (`/backend`)

- **Framework:** FastAPI 0.168 (starlette 1.x) + Uvicorn
- **Language:** Python 3.13
- **ORM:** SQLAlchemy 2.1 (async via aiomysql)
- **Database:** MySQL 8.0
- **Migrations:** Alembic
- **Cache / sessions:** Redis 7
- **Auth:** PyJWT + bcrypt + Argon2 + TOTP (pyotp) + OAuth/OIDC via authlib (Google, Microsoft Azure AD); SAML/LDAP not implemented
- **Task queue:** Celery
- **Payments:** Stripe
- **Email:** built-in SMTP/provider service + Jinja2 templates
- **SMS:** Twilio
- **Monitoring:** Sentry SDK + Loguru

### Deployment

- Docker Compose (multi-stage builds)
- Nginx reverse proxy (production profile)
- Optional services: Elasticsearch, MinIO (S3-compatible), Mailhog

## TypeScript Strictness

Strict mode is **on** (`"strict": true` in `frontend/tsconfig.json`) with additional checks:

- `noUncheckedIndexedAccess: true`
- `noImplicitReturns: true`
- `noImplicitOverride: true`
- `allowUnreachableCode: false`
- `allowUnusedLabels: false`
- `noUnusedLocals: true` / `noUnusedParameters: true` — the mechanism behind the "no unused imports" rule repeated throughout this doc
- `noFallthroughCasesInSwitch: true`
- `exactOptionalPropertyTypes: true` — **important gotcha.** Assigning `undefined` to an optional property is only legal if that property's type explicitly includes `| undefined`. This interacts directly with Pitfall #1: the `|| undefined` form-value coercion compiles only when the optional field is typed `field?: T | undefined` (or the payload type allows it). If you hit a TS error coercing a form value to `undefined`, widen the target type rather than casting.

All frontend source files use `.ts` / `.tsx` exclusively. Path alias `@/*` maps to `./src/*`.

### Two TypeScript installs — do not "tidy" this away

Two TypeScripts are resolved, on purpose, and **both halves are declared** —
neither depends on npm choosing to auto-install anything.

**What `frontend/package.json` declares:**

| Declared as                                     | Version | Used by                                            |
| ----------------------------------------------- | ------- | -------------------------------------------------- |
| `typescript`                                    | 5.9.3   | typescript-eslint — i.e. type-aware `npm run lint` |
| `typescript-native` (npm alias of `typescript`) | 7.0.2   | `npm run typecheck`, `npm run build`, the editor   |

**What resolves in `package-lock.json`:**

| Lock path                        | Version | Why it is there                         |
| -------------------------------- | ------- | --------------------------------------- |
| `node_modules/typescript`        | 5.9.3   | The frontend's own declaration, hoisted |
| `node_modules/typescript-native` | 7.0.2   | The aliased compiler, hoisted           |

**Correction (2026-09-10), re-confirmed against the actual committed
lockfile:** the claim that nothing nests under `frontend/node_modules/`
does not hold. `frontend/node_modules/typescript` resolves to `7.0.2`
while the hoisted root `node_modules/typescript` is `5.9.3`, so `npm ls
typescript` reports the nested one `invalid` (`ELSPROBLEMS`), and a bare
`tsc` run from inside `frontend/` resolves `7.0.2`, not `5.9.3` — verified
via a fresh `npm ci` (exactly what CI and the Docker build run) directly
against `origin/main`, with no local edits. (An intermediate version of
this note briefly claimed the opposite — "verified clean" — based on
testing against a lockfile that had been hand-merged with an unrelated
branch's changes via `git merge`, which is not a reliable way to test a
generated lockfile; that claim was wrong and has been reverted. The
finding below is the one confirmed twice, independently, against a clean
`npm ci`.)

This appears to be an inherent consequence of `typescript-native:
npm:typescript@7.0.2` sharing its real package name with the direct
`typescript` dependency, not a stale artifact fixable by regenerating —
`npm ci`, `eslint`, and `tsc-native.mjs --noEmit` are all still verified
clean under it (CI's own "Frontend Lint, Typecheck & Build" job has been
green across every PR touching this tree), so nothing in the actual
build/test path is failing, but `npm ls typescript`'s own `ELSPROBLEMS` is
a real, standing dependency-check failure. Closing it needs a restructure
of how `typescript-native` is aliased, which is beyond a manifest-text fix
and hasn't been done — **this is escalated, not resolved:** see
`docs/KNOWN_LIMITATIONS.md`'s "Frontend — `typescript`'s declared version
has drifted..." entry for the open item awaiting that decision.

**Separately: this lockfile is not safely regenerable from scratch either.**
`rm package-lock.json && npm install` — a full, lockfile-free
re-resolution — is unreliable for this tree: across repeated attempts it
has produced a spurious invalid `typescript` entry, silently shifted the
_root_ `typescript` to an unrelated, undeclared `6.0.3` (which broke
type-aware lint locally), and crashed npm outright with an internal error
(`Cannot read properties of null (reading 'edgesOut')`, npm 10.9.7) — three
different failure modes from the same starting state on different
attempts. Never run `rm package-lock.json && npm install` to "clean up" or
diagnose this tree, and never hand-merge a generated lockfile across
branches with `git merge` — regenerate a _specific_ package's resolution
with a targeted `npm install <pkg>@<version> --workspace frontend` (run
from the repo root, per this repo's single-lockfile convention — the
`--workspace` flag is what targets `frontend/package.json` rather than
the root one; omitting it can put the dependency in the wrong manifest
while still touching the shared lockfile) against a lockfile freshly
checked out from the base branch, and verify with `npm ci` afterward
(never `npm install`, which re-resolves from the manifest rather than
trusting the lockfile), the way #2452 and the `@vitest/ui` fix below both
did.

**typescript-eslint cannot run on TypeScript 7.** It throws
`typescript-eslint does not support TS 7.0` from a hard version guard, and
every published version — including the `^8.71.1` this repo uses — caps its
peer range at `>=4.8.4 <6.1.0` (typescript-eslint#10940 tracks TS >=7.1
support). A workspace can only declare one package named `typescript`, so the
plain name is the version the linter needs and the compiler the project builds
with is the same package installed again under an alias.

This is not cosmetic. It is what keeps `npm install` able to resolve at all:
with `typescript` declared at 7.0.2, `rm package-lock.json && npm install`
failed outright with ERESOLVE against typescript-eslint's peer range — a
different, worse failure than anything below, since it couldn't even produce
a lockfile. The alias fixes that specific rejection. It does **not** make a
from-scratch regeneration safe in general: see "Separately: this lockfile is
not safely regenerable from scratch either" above for the three failure
modes still observed with the alias correctly in place. Never run `rm
package-lock.json && npm install` on this tree regardless of which problem
you're trying to solve.

Consequences worth knowing:

- `npm run typecheck` / `npm run build` go through `frontend/scripts/tsc-native.mjs`,
  which resolves the aliased compiler explicitly. Keep it that way — the
  wrapper is what makes "which compiler ran" a fact rather than a hoisting
  outcome. **Bare `tsc` resolves differently depending on the current
  directory, against the committed lockfile:** `5.9.3` from the repo root,
  but `7.0.2` from `frontend/` — the nested `frontend/node_modules/.bin/tsc`
  the "Correction" above documents shadows the root's own bin. Verified via
  `npx --no-install tsc --version` in both directories, after a fresh
  `npm ci`. Never trust a bare `tsc` invocation's version from either
  directory; use `tsc-native.mjs` (or, to deliberately run the `5.9.3` the
  linter uses, `node_modules/typescript/bin/tsc` from the repo root).
- **The editor runs the aliased compiler, and the setting is committed.**
  `.vscode/` is gitignored, but `.vscode/settings.json` and
  `.vscode/extensions.json` are tracked, so a fresh clone already carries:

  ```json
  "js/ts.experimental.useTsgo": true,
  "js/ts.tsdk.path": "node_modules/typescript-native/lib"
  ```

  Do not swap these back for `typescript.tsdk`. TypeScript 7 ships no
  `tsserver.js`, so the classic key cannot load it from any path, and VS Code
  quietly falls back to its own bundled version instead of the compiler the
  build runs. The keys above are read by the TypeScript 7 extension
  (`TypeScriptTeam.native-preview`, in the recommended extensions). If the
  editor does not pick the workspace version up on its own, run
  **TypeScript: Select TypeScript Version → Use Workspace Version** once.

- Type-aware lint runs against 5.9.3 while the build uses 7.0.2. That gap is
  forced by upstream, not chosen. **When typescript-eslint ships TS 7 support,
  collapse this to a single `typescript` dependency** and delete the alias, the
  wrapper script, and this section.
- **A Dependabot bump of `typescript` will reopen this.** Raising the plain
  `typescript` past typescript-eslint's `<6.1.0` cap is what broke the
  arrangement on 2026-08-17: it left the linter running on a 5.9.3 that no
  manifest asked for, surviving only as an npm-auto-installed peer, and made
  the lockfile unregenerable. Bump `typescript-native` for a newer compiler;
  the plain `typescript` moves only when the linter's cap does.

## Testing

### Frontend (Vitest + Testing Library)

- **Runner:** Vitest 5.1 with jsdom environment (jsdom held at 30.0.1 — see "jsdom held at 30.0.1" in `docs/KNOWN_LIMITATIONS.md`)
- **Libraries:** @testing-library/react, @testing-library/jest-dom, @testing-library/user-event
- **E2E:** Playwright. CI retries a failed test twice, and a test that passes only on a retry fails the job (Pitfall #38)
- **Coverage:** @vitest/coverage-v8. Thresholds are a **ratchet floor** set a couple of points under current measured coverage (see `frontend/vitest.config.ts`) — they block regressions rather than demanding an aspirational number. Raise them as coverage grows; don't lower them
- **Run:** `npm run test:frontend` or `cd frontend && npm test`
- Test files are co-located with source: `src/**/*.test.ts(x)`

### Backend (pytest)

- **Runner:** pytest + pytest-asyncio
- **Coverage:** pytest-cov
- **Test data:** Faker
- **Run:** `npm run test:backend` or `cd backend && pytest`
- Test files live in `backend/tests/`
- **Config:** `asyncio_mode = auto` in `pytest.ini` — no need for `@pytest.mark.asyncio` on individual tests. `addopts` enables `--strict-markers` and `--strict-config` (an undefined marker fails the run, so register new markers in `pytest.ini` before using them) and `--timeout=30` (each test has a 30s timeout; mark genuinely long tests with `slow`). Registered markers: `asyncio`, `integration`, `unit`, `slow`, `onboarding`, `docker`
- **Fixtures:** `conftest.py` provides `db_session` (auto-rolled-back transaction per test), `sample_org_data`, `sample_admin_data`, `sample_roles_data`, `sample_stations_data`

### Match the Verification to the Change

Run the suites that can actually fail because of what you changed. The full
backend and frontend runs together take the better part of ten minutes, and
spending that on a change no test can observe is time taken from the person
waiting on the work.

**Documentation-only changes need no local suite at all.** `README.md`,
`docs/**`, `wiki/**` and `CHANGELOG.md` are prose: nothing imports them, no test
asserts on them, and no migration reads them. Resolve, commit and push — CI
still runs the lint jobs, the docs link check and both unit suites on a
prose-only pull request, and those hold the few tests that do read a prose
file (see "What CI runs" below). The changelog
conflict this used to describe — both branches appending under
`## [Unreleased]` — now only arises on branches opened before the 2026-09-08
freeze; while any remain open, resolve it the same way: keep both sets and move
on.

The exceptions are the prose a CI job does parse: links in any Markdown file,
and the permission claims in endpoint docstrings, which are documentation even
though they sit in `.py` files. Each is cheap to check on its own rather than
by running everything:

| Changed                                        | Run                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------- |
| Any `.md` with links                           | the Docs Link Check job's own script, if links moved                         |
| An endpoint docstring under `backend/app/api/` | `python3 scripts/check_endpoint_permissions.py --strict`, from the repo root |
| Prose only, otherwise                          | nothing                                                                      |

For code, scale it the same way: the tests covering the changed module first,
then the wider suite when the change is broad, a schema or a shared utility.
A merge that only brings in commits already tested on `main` is not itself a
reason to run everything — CI re-tests the combination, which is its job.

### What CI Runs, by What Changed _(2026-11-19)_

A pull request no longer starts every job. `scripts/ci_changed_areas.py`
classifies the changed paths and the `changes` job hands the result to the
rest of `ci.yml`:

| Runs                                                                                 | When                                                  |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Migration Chain, Backend Lint, Docs Link Check                                       | always                                                |
| Backend Unit Tests, Frontend Tests (Vitest), AWS CDK App, CI Success                 | always                                                |
| Only the jobs in the two rows above, and CI Success fails                            | a draft pull request                                  |
| Backend Type Check, Security Scan, Integration and Contract Tests                    | `backend/**` changed                                  |
| Frontend Lint/Build (including PWA smoke), both Playwright suites                    | `frontend/**` or the root `package*.json` changed     |
| Docker Image Build                                                                   | either of the two above                               |
| Everything                                                                           | any path the script does not recognize                |
| Static checks, unit suites, and PWA smoke (no database, browser E2E, or Docker jobs) | a push to `main`                                      |
| Everything, and the MariaDB legs                                                     | nightly on `main`, a merge queue commit, a manual run |

A draft pull request fails `CI Success` on purpose, with "draft: mark it ready
to run the full checks". Its heavy suites have not run, and a green check left
on the commit would let auto-merge take it the moment it is marked ready.
Marking it ready starts the full run. To test a draft in full before that,
start the CI workflow by hand on its branch.

Vitest runs as two shards. Neither is held to the coverage floor on its own:
`CI Success` merges their reports and applies the thresholds in
`vitest.config.ts` to the whole suite, so a coverage failure is reported by
that job and not by a shard.

Backend Integration Tests runs as three shards per database engine. pytest's
`--shard INDEX/TOTAL` option (`backend/tests/conftest.py`, with the rule in
`backend/tests/shard_support.py`) gives each test file to one leg by a hash of
its path. To reproduce a leg locally, run the same command with the same
`--shard`. `tests/test_shard_support.py` fails if the legs in `ci.yml` name
different totals, since a file no leg selects is never run and nothing fails.

The two unit suites are never skipped because they read across the tree:
backend unit tests parse frontend sources, and Vitest reads `backend/`, `wiki/`
and root Markdown. **Do not add an `if:` or a `paths` filter to a job in
`ci.yml`** — `ci-success` fails any skip that `changes` did not sanction, and
`scripts/check_ci_gate.py` rejects any other condition. A new top-level
directory runs everything until it is classified in `ci_changed_areas.py`.

A pull request therefore does not test MariaDB, and a backend-only one does not
run the browser suites. To run them on a branch before merging, start the CI
workflow by hand on that branch (Actions → CI → Run workflow). A new main push
cancels only the previous push run, not nightly or manual validation. See
"CI — What a Pull Request No Longer Runs" in `docs/KNOWN_LIMITATIONS.md`.

The test setup (`src/test/setup.ts`) automatically mocks `window.matchMedia`, `IntersectionObserver`, `ResizeObserver`, and `window.print`. Test utilities (`src/test/utils.tsx`) provide:

- **`renderWithRouter(ui)`** — wraps component in `BrowserRouter`
- **Mock data** — `mockEvent`, `mockUser`, `mockRSVP`, `mockQRCheckInData`
- **Mock factories** — `createMockApiResponse(data)`, `createMockApiError(msg, status)`, `createMockEventService()`
- **Navigation mocks** — `mockNavigate`, `mockUseParams`

**Component test pattern:**

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
```

**Store test pattern** (mock dependencies _before_ importing the store):

```typescript
const mockLogin = vi.fn();
vi.mock("../services/api", () => ({
  authService: { login: (...args: unknown[]) => mockLogin(...args) as unknown },
}));
// Import store AFTER mocks are in place
import { useMyStore } from "./myStore";

// Access state via getState(), reset in beforeEach:
beforeEach(() => {
  useMyStore.setState({/* initial state */});
  vi.clearAllMocks();
});
```

## Linting & Formatting

### Frontend

- ESLint 10 with @typescript-eslint (max-warnings 10)
- Prettier 3.10 with prettier-plugin-tailwindcss

### Backend

- Black (line length 88, the default)
- flake8
- isort
- mypy
- pylint

### Git Hooks

- Husky + lint-staged (pre-commit runs ESLint/Prettier on TS/JS, Black/flake8/isort on Python)

## Common Commands

```bash
npm run dev              # Start both frontend + backend dev servers
npm run test             # Run all tests (backend + frontend)
npm run lint             # Lint everything
npm run format           # Format everything
npm run build            # Build frontend (backend build is a no-op)
npm run db:migrate       # Run Alembic migrations (also applies seed data via SEED_DATA_FILES)
npm run db:seed          # No-op notice; seed data is applied by db:migrate
npm run docker:up        # Start Docker Compose stack
```

## Package Manager

npm (with workspaces). Node >= 22 — the root install builds the frontend
workspace, so the frontend's floor is the real floor; the old root `>= 18` / npm
`>= 9` range understated it. Run `npm install` from the repo root only: the root
`package-lock.json` is the single lockfile (see "No nested
`frontend/package-lock.json`" in KNOWN_LIMITATIONS.md).

## Architecture & Conventions

### Frontend Directory Structure

```
frontend/src/
├── App.tsx                    # Root routing with lazy-loaded pages
├── main.tsx                   # Entry point
├── components/                # Shared UI (ErrorBoundary, Modal, ProtectedRoute, etc.)
├── pages/                     # Top-level page components (Dashboard, EventsPage, etc.)
├── modules/                   # Feature modules (self-contained)
│   └── <module>/
│       ├── index.ts           # Barrel export (routes, pages, components, types)
│       ├── routes.tsx          # Route definitions (returns React.Fragment of <Route>s)
│       ├── pages/             # Module-specific pages
│       ├── components/        # Module-specific components
│       ├── services/          # Module-specific API service (local axios instance)
│       ├── store/             # Module-specific Zustand store
│       └── types/             # Module-specific TypeScript types
├── stores/                    # Global Zustand stores (authStore.ts, etc.)
├── services/                  # Global API service layer (api.ts, errorTracking.ts)
├── hooks/                     # Custom React hooks (use*.ts)
├── contexts/                  # React contexts (ThemeContext)
├── types/                     # Global TypeScript types (auth.ts, event.ts, etc.)
├── constants/                 # App constants (config.ts, enums.ts)
├── utils/                     # Utility functions (errorHandling.ts, dateFormatting.ts)
├── styles/                    # Global styles/themes
├── test/                      # Test utilities
└── e2e/                       # Playwright E2E tests
```

### Backend Directory Structure

```
backend/app/
├── api/
│   ├── v1/
│   │   ├── api.py             # APIRouter combining all endpoints
│   │   └── endpoints/         # One file per resource (apparatus.py, events.py, etc.)
│   ├── public/                # Public endpoints (no auth required)
│   └── dependencies.py        # DI: get_current_user, require_permission, etc.
├── core/                      # Config, database, security, middleware, permissions
├── models/                    # SQLAlchemy ORM models (one file per domain)
├── schemas/                   # Pydantic request/response schemas (one file per domain)
├── services/                  # Business logic classes ({feature}_service.py)
└── utils/                     # Shared utilities
```

### Naming Conventions

| Item               | Frontend                            | Backend                                    |
| ------------------ | ----------------------------------- | ------------------------------------------ |
| Components / Pages | `PascalCase.tsx`                    | N/A                                        |
| Hooks              | `useCamelCase.ts`                   | N/A                                        |
| Stores             | `camelCaseStore.ts`                 | N/A                                        |
| Services           | `camelCase.ts`                      | `snake_case_service.py`                    |
| Types              | `PascalCase` (interfaces)           | `PascalCase` (Pydantic/Enum classes)       |
| Utilities          | `camelCase.ts`                      | `snake_case.py`                            |
| DB tables          | N/A                                 | `plural_snake_case`                        |
| DB columns         | N/A                                 | `snake_case`                               |
| API endpoints      | N/A                                 | `snake_case` functions, `/kebab-case` URLs |
| Constants          | `SCREAMING_SNAKE`                   | `SCREAMING_SNAKE`                          |
| Enums (frontend)   | `as const` objects + extracted type | N/A                                        |

### Frontend Patterns

- **Components:** Functional React components, props defined as `interface`, typed with `React.FC<Props>`. Route-level permission gating via `<ProtectedRoute requiredPermission="resource.action">` or `requiredRole="admin"`
- **Routing:** Critical pages (Dashboard, Login) imported directly; others use `lazyWithRetry()` (`utils/lazyWithRetry.ts`) instead of bare `React.lazy()` — this retries chunk loads after deployments. Module routes exported as `get{Module}Routes()` functions called in `App.tsx`
- **State:** Zustand stores define state interface + actions in one `create()` call. Async actions use `set({ isLoading: true })` / `try/catch` / `set({ isLoading: false })`
- **API calls:** The global `services/api.ts` creates a shared axios instance (`baseURL: '/api/v1'`, `withCredentials: true`) with request/response interceptors for caching, CSRF, and auth refresh. Each module also has a `services/api.ts` with its own axios instance. Services are plain objects with async methods returning typed promises
- **API response caching:** The global axios instance includes an in-memory stale-while-revalidate cache (`utils/apiCache.ts`). GET responses are cached with a 30s fresh / 90s stale window. Mutations (POST/PUT/PATCH/DELETE) auto-invalidate related cache entries by URL prefix. HIPAA-sensitive endpoints (`/auth/`, `/users/`, `/security/`, etc.) are excluded from caching via `UNCACHEABLE_PREFIXES`. When adding new sensitive endpoints, add them to this list
- **Auth (httpOnly cookies):** Auth tokens are stored exclusively in **httpOnly cookies** set by the backend — never in `localStorage`. The global axios instance uses `withCredentials: true` so cookies are sent automatically. A lightweight `has_session` flag in `localStorage` tells `loadUser()` whether to attempt an API call on page refresh. **Never store tokens in localStorage or send `Authorization` headers.** CSRF protection: state-changing requests (POST/PUT/PATCH/DELETE) read a `csrf_token` cookie and attach it as an `X-CSRF-Token` header (double-submit pattern). Response interceptor catches 401 → attempts cookie-based refresh via `POST /auth/refresh` → retries original request. A shared `refreshPromise` prevents concurrent refresh races (token rotation).
- **Toast notifications:** `react-hot-toast` — use `toast.success()`, `toast.error()` for user feedback. `<Toaster>` is mounted in `App.tsx`
- **Styling:** Tailwind CSS with `theme-*` CSS variable classes defined in `styles/index.css` (e.g., `bg-theme-surface`, `text-theme-text-primary`, `border-theme-surface-border`). Dark mode via `class` strategy. High-contrast mode also supported (`ThemeContext` handles `'light' | 'dark' | 'system' | 'high-contrast'`). Size variants as objects (`{ sm: 'max-w-md', md: 'max-w-lg' }`)
- **Contrast is AAA, and the palette is one decision** _(2026-08-23)_: the primary fill is **red-800** (`#991b1b`), not red-600 — white on red-600 measures 4.83:1, which is AA for large text only, and a button label is not large text. The light text tiers are slate-700 / slate-600, and in dark mode `--text-primary`, `--text-secondary` and `--text-muted` are **all `#ffffff`**: no tint of grey clears 7:1 against a 6% surface on this gradient, so dark-mode hierarchy comes from size and weight, never colour. Do not reintroduce a grey text tier in `.dark`, and do not add a red-600 primary fill — a mixed palette is worse than either choice, which is why the uplift was applied to every call site at once rather than screen by screen.
- **"Every call site at once" was not true, and the check is what makes it true now** _(2026-09-07)_: the 2026-08-23 sweep searched for a _red_, so it raised `btn-primary` and `nav-item-active` and never looked at the other three shared fills. `btn-success` sat at green-600 (**3.22:1**) and `btn-warning` at yellow-600 (**2.94:1**) — below the 4.5:1 AA floor for normal text, not merely short of AAA — and `btn-info` at blue-600 (5.25:1) was AA only. They are now green-800, amber-800 and blue-800 (amber, because yellow-800 is 6.84:1 and misses AAA by a hair). `primaryFillContrast.test.ts` no longer bans one shade by name: it reads every `@utility` pairing `text-white` with a fill out of `index.css` and measures it, so a new one is checked the day it is added and an unknown shade fails loudly rather than being skipped. **The shade hexes in the bullet above are Tailwind v3 values and are not what this build paints** — v4 authors the palette in OKLCH, so red-600 is `oklch(57.7% 0.245 27.325)` and measures 4.77:1, not the 4.83:1 the v3 `#dc2626` gives. Every ratio quoted here is measured from `node_modules/tailwindcss/theme.css`, which is also where the test reads the palette from, so an upgrade that moves a shade is reported rather than silently changing what these numbers mean. **Call sites are held to AA, not AAA** — `mobile-accessibility.spec.ts` asserts axe's AA contrast rule at zero and ratchets the AAA-only findings per route.
- **Shared component/mobile utilities:** `styles/index.css` defines reusable `@utility` classes (grouped and documented in that file) — prefer these over repeating inline class strings or hand-rolling arbitrary values. Component utilities: `form-input`/`form-label`, `card`/`card-secondary`, `card-grid` (a list of record cards — columns follow the grid's own width, never the viewport, so a tablet with the sidebar open gets two roomy columns instead of three cramped ones; use it instead of `sm:grid-cols-2 lg:grid-cols-3`; a grid of compact cards with no action footer may lower its 20rem floor with `[--card-grid-min:18rem]`, and one whose title shares its row with actions or badges raises it with `[--card-grid-min:22rem]`), `btn-primary`/`btn-icon` (44px touch target on a phone or touch screen; 36px with a mouse, as is `toggle-track`'s 44px hit box), `alert-*`, `badge`, `modal-body`. Mobile utilities: `tab-scroll` (scrollable bordered tab bar) and `hscroll` (scrollable strip) for tab/pill rows that would overflow a phone; `mobile-touch-target` (44px at every width) and `touch-target-phone` (44px on a phone-width **or touch** screen, for a control whose mouse-driven desktop density must not change — a wrapped row of status pills, a dense filter strip); for a one-off size use the `touch:` variant (`touch:min-h-11`), which means `(max-width: 767px), (pointer: coarse)` — never `max-md:min-h-[44px]`, which leaves a landscape phone or an iPad with desktop-size targets (`touchTargetIntegrity.test.ts` enforces it); `pb-safe` / `action-bar-safe` for bottom bars that must clear the iPhone home indicator; `rwd-table` for tables that reflow to stacked cards under 768px, plus container tiers (`rwd-table-narrow` / `-wide` / `-xwide` / `-2xwide`) for tables that must reflow on their card's width rather than the viewport's — see Pitfall #39 for choosing one and the spec every reflow table carries. Controls revealed on hover hide with `pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100`, never `sm:opacity-0` — the focus-within half keeps a keyboard user from tabbing onto an invisible button — a width breakpoint hides them on touch tablets, which cannot hover (`hoverRevealIntegrity.test.ts` enforces it). When adding a new shared pattern, define it as an `@utility` under the matching group header rather than scattering arbitrary values
- **Administration pages have one header and one style of section tabs** _(owner decision, 2026-12-26)_: a page under an administration root draws `AdminPageHeader` (or `AdminHubFrame` for a hub, or `SettingsLayout` with `adminHeader`), and its height is spent on the page rather than the header. Headline numbers go in its `stats` prop, one line under the title, never a `StatGrid` of tiles beneath it. Section tabs are `AdminPageTabs`; a hub's areas and pages are `AdminHubAreaNav`, or `AdminHubCardTabs` with `AdminHubLinkRow` inside an `AdminHubNavCard` when the pages are routes. **Every tab carries a one-line `description`**, which the card shows for the open tab and previews for the one pointed at. Do not add a small-caps line above the title, a strip of the module's member pages, or an always-open attention list. `src/adminHeaderIntegrity.test.ts` fails on a page that builds its own header or tab bar; the table of which component to use is in `wiki/Administration-Pages.md`
- **UX component library:** Reusable components in `components/ux/` — use these before building custom UI: `Skeleton`/`SkeletonCard`/`SkeletonPage` (loading states), `Pagination`, `EmptyState`, `ConfirmDialog`, `PromptDialog` (single typed value), `Tooltip`, `CommandPalette`, `SortableHeader` (with `CardSortControl`, its card-mode twin — see Pitfall #39), `Breadcrumbs`, `ProgressSteps`, `Collapsible`, `DateRangePicker`, `FileDropzone`, `InlineEdit`, `PageTransition`, `ScanSuccessFlash`/`FlashlightToggle` (barcode-scanner overlays), `ScrollCueRow` (a sideways-scrolling row that fades and puts a chevron on whichever edge has more — use it rather than a bare `hscroll` wherever a phone user could miss items past the edge), `FormField` + `ErrorSummary` with `hooks/useFieldErrors` (a labelled control with its required marker, hint and error wired by id; a 422 mapped onto its fields — use these for new form fields, and see "Forms — Save With an Error" in `docs/KNOWN_LIMITATIONS.md` for the owner rule they implement). **Confirmations go through `useConfirm()`**, whose dialog is mounted once by `ConfirmProvider` at the app root — see Pitfall #16
- **Settings screens:** Organization and Events render through `components/settings/SettingsLayout.tsx` — sections in the administration tab row with the open one described beneath it, body in a surface card, `aria-current` on the active section. A new standalone settings screen uses this rather than another design; one drawn inside an administration hub's area header uses the header's page strip as its section nav instead, as Scheduling's has since 2026-10-25 — the shell's own section row and title beneath the header listed the same sections twice; the section list is a `SettingsSection[]` declared beside the screen (see `modules/scheduling/components/schedulingSettingsSections.ts`). Show a Save/Reset footer **only** on sections the footer actually writes
- **How a section is addressed differs, deliberately** _(2026-09-05)_: Organization and Events mirror the selected section into `?tab=`; **Scheduling's sections are routes** (`/scheduling/admin/settings/<section>`). Scheduling moved when it moved into the Administration hub, where a section is a destination — a hub card, a link from Inventory, an officer's bookmark — and a `?tab=` that only a `useState` reads is not addressable: it cannot be linked to, refreshed into, or reached with the back button. The other two are reached one way, from their own screen, and have no such pressure. A new settings screen inside an administration hub should follow Scheduling; a standalone one should follow the other two. `/scheduling/admin/settings?tab=…` still resolves — `SchedulingSettingsRedirect` forwards it to the section's route — so links written against the older contract keep working
- **Barcode scanning & pull-to-refresh:** Camera scanning goes through the `useHtml5Scanner` hook (rear-camera constraint, secure-context guard, responsive scan box, flashlight support); pair it with `useScanFeedback` + `ScanSuccessFlash` for capture confirmation. App-wide pull-to-refresh is layout-level: a page opts in by calling `useRegisterPullToRefresh(handler)` (the gesture + indicator are mounted once in `AppLayout` via `PullToRefreshProvider`)
- **Form input classes:** Forms define shared Tailwind class constants (`inputClass`, `selectClass`, `labelClass`, `checkboxClass`) for consistency. Reuse these patterns in new forms
- **Types:** Defined as `interface` (not `type`) for domain objects. One file per domain in `types/`. Enums use `as const` objects with an extracted type of the same name (value union pattern):
  ```typescript
  export const EventType = {
    BUSINESS_MEETING: "business_meeting",
    TRAINING: "training",
  } as const;
  export type EventType = (typeof EventType)[keyof typeof EventType];
  ```
  All enums live in `constants/enums.ts` — use these constants instead of string literals. Status badge color mappings are also defined here as `Record<string, string>` with Tailwind classes
- **Floating promises:** Use `void` prefix for intentionally unhandled promises to satisfy `@typescript-eslint/no-floating-promises`: `void fetchData()`, `void handleSubmit()`
- **Date/time handling (ESLint-enforced):** All dates and times are stored as **UTC** in the database and API layer. They must always be displayed to the user in their **local timezone** (or the organization's configured timezone). Use `utils/dateFormatting.ts` utilities (which use `Intl.DateTimeFormat` internally) — all formatters accept an optional `timezone` parameter for IANA timezone support. Never display raw UTC values in the UI. **The following are banned by ESLint and will fail CI:**
  - `.toLocaleString()` — use `formatDateTime()` for dates or `formatNumber()` for numbers
  - `.toLocaleDateString()` — use `formatDate()` or `formatDateCustom()`
  - `.toLocaleTimeString()` — use `formatTime()`
  - `import { ... } from 'date-fns'` — use wrappers in `dateFormatting.ts` instead
  - `new Date().toISOString().slice(0,10)` — use `getTodayLocalDate(tz)` or `toLocalISODate()`
  - Always obtain `tz` via `const tz = useTimezone()` from `hooks/useTimezone` and pass it to every formatting call
- **Constants:** Magic numbers and config values are centralized in `constants/config.ts` (`API_TIMEOUT_MS`, `DEFAULT_PAGE_SIZE`, `PAGE_SIZE_OPTIONS`, `AUTO_SAVE_INTERVAL_MS`, etc.). Use these instead of inline values

### Backend Patterns

- **Endpoint layer** (`api/v1/endpoints/`): `APIRouter()` per file, registered in `api.py` with prefix/tags. Async handlers. Permission checks via `Depends(require_permission("resource.action"))`. Instantiate service class per request: `service = FooService(db)`. Audit-sensitive operations should call `log_audit_event()` from `core/audit.py`
- **Service layer** (`services/`): Class initialized with `AsyncSession`. Public methods are async. Private helpers prefixed with `_`. Raises `ValueError` for validation errors, `HTTPException` for HTTP-specific errors
- **Models** (`models/`): Inherit from `Base`. String UUIDs as primary keys (`default=generate_uuid`). `DateTime(timezone=True)` for timestamps — all datetimes are stored as **UTC**; conversion to the user's local timezone happens only in the frontend. `ForeignKey` with `ondelete="CASCADE"`. Relationships with `back_populates`. **Enums** inherit from `(str, Enum)` so they serialize cleanly:
  ```python
  class EventType(str, Enum):
      BUSINESS_MEETING = "business_meeting"
      TRAINING = "training"
  ```
- **Schemas** (`schemas/`): Separate classes: `{Resource}Base` (shared fields), `{Resource}Create`, `{Resource}Update`, `{Resource}Response`. Use `@model_validator(mode="after")` for cross-field validation. `Field()` for validation. **Response casing is per-module and split roughly one to two — check the module you are in before writing a frontend type against it** (see below)
- **Permissions:** Dot-notation strings (`"apparatus.view"`, `"settings.manage"`). Wildcards supported: `"*"` (global), `"module.*"` (module-level). OR logic via `require_permission()`, AND logic via `require_all_permissions()`
- **API URL convention:** All routes under `/api/v1/`. Resources as plural nouns (`/events`, `/users`). Sub-resources nested (`/training/programs`). Actions as verbs on resource (`/{id}/archive`)

## Error Handling

### Frontend

- **`ErrorBoundary`** (`components/ErrorBoundary.tsx`): Wraps entire app in `App.tsx`. Catches React render errors. Shows user-friendly page with retry/reload/go-home buttons. Logs to `errorTracker`. Dev mode shows stack trace
- **`toAppError()` / `getErrorMessage()`** (`utils/errorHandling.ts`): Converts unknown catch values to a typed `AppError { message, code?, status?, details? }`. Type guards narrow axios errors, Error objects, strings. Use in stores and async operations:
  ```typescript
  catch (err: unknown) {
    const appError = toAppError(err);
    set({
      isLoading: false,
      error: getErrorMessage(err, 'Fallback message'),
    });
    throw Object.assign(new Error(appError.message), appError);
  }
  ```
- **`errorTracker`** (`services/errorTracking.ts`): Singleton `ErrorTrackingService`. Maps error types to user-friendly messages + troubleshooting steps. Persists errors to backend API. Known types: `EVENT_NOT_FOUND`, `NETWORK_ERROR`, `AUTHENTICATION_REQUIRED`, etc.
- **Axios interceptors:** Response interceptor catches 401 → attempts cookie-based refresh via `POST /auth/refresh` → retries original request. Uses a shared `refreshPromise` to prevent concurrent refresh races. An authoritative auth failure clears `has_session` and redirects to `/login`; an explicit database outage response leaves the session intact for a later retry. A transport failure with no HTTP response requires sign-in: the server may have committed rotation, in which case retrying the cookie would trigger replay detection.

### Backend

- **`HTTPException`:** Raised in endpoint handlers and dependencies for HTTP errors (401, 403, 404, etc.)
- **`safe_error_detail()`** (`core/utils.py`): Sanitizes exception messages before returning to client. Passes through `ValueError`/`PermissionError` messages if they don't contain SQL, file paths, or tracebacks. All other exceptions return generic `"An unexpected error occurred"`. Always logs the real error at ERROR level
- **Pattern in endpoints:**
  ```python
  try:
      result = await service.do_something(...)
  except ValueError as e:
      raise HTTPException(status_code=400, detail=safe_error_detail(e))
  except Exception as e:
      raise HTTPException(status_code=500, detail=safe_error_detail(e))
  ```
- **Service-layer validation:** Raise `ValueError` with descriptive messages for business rule violations. These get passed through `safe_error_detail()` to the client
- **Audit logging:** Use `log_audit_event()` from `core/audit.py` in endpoint handlers for security-sensitive operations (login, permission changes, data access). Import and call after the action succeeds

## HIPAA Compliance & Security

This application handles protected health information (PHI) and must maintain HIPAA compliance. These patterns are enforced across the stack:

- **Auth tokens in httpOnly cookies only** — never in localStorage, sessionStorage, or JS-accessible state. See auth patterns above
- **CSRF double-submit** — state-changing requests include `X-CSRF-Token` header read from a non-httpOnly `csrf_token` cookie
- **API cache exclusions** — endpoints carrying PII/PHI are listed in `UNCACHEABLE_PREFIXES` in `utils/apiCache.ts` and must never be cached. When adding endpoints that return PII (user profiles, medical waivers, emergency contacts), add them to this list
- **PWA service worker** — configured with `NetworkOnly` for all `/api/` routes to prevent caching sensitive API responses in the service worker cache (`vite.config.ts`)
- **Source maps disabled in production** — `sourcemap: false` in vite build config to prevent source code exposure
- **`safe_error_detail()`** — sanitizes exception messages server-side to prevent leaking SQL, file paths, or stack traces to clients
- **Encryption at rest** — `ENCRYPTION_KEY` + `ENCRYPTION_SALT` env vars used for AES-256 encryption of sensitive fields

## Common Pitfalls & Prevention

These are recurring errors identified from the project's change history. Follow these rules to avoid re-introducing them.

A few entries state the rule here and keep their full text in `docs/rules/`,
loaded on demand (by the matching skill in `.claude/skills/`, or by anyone
following the link). **Only a rule with a machine check behind it is allowed to
move** — then a reader who never opens the linked file costs a red build, not a
shipped defect. Everything unenforced stays here in full. `docs/rules/` is used
rather than the skill directory because `AGENTS.md` makes these repository
rules and the other agents working this repo cannot read `.claude/skills/`.

### 1. Empty Strings: Always Use `||`, Never `??` for Form Values

**The #1 most common bug in this project.** React form fields initialize as empty strings (`""`). The nullish coalescing operator (`??`) only filters `null`/`undefined` — it does NOT filter `""`. This causes empty strings to be sent to the backend, where Pydantic validators reject them with 422 errors.

```typescript
// WRONG — empty string passes through ??
const phone = formData.phone?.trim() ?? undefined; // '' ?? undefined === ''

// CORRECT — empty string is converted to undefined by ||
const phone = formData.phone?.trim() || undefined; // '' || undefined === undefined
```

**Rule:** When converting form values to send to the API, always use `||` (logical OR), never `??` (nullish coalescing), to coerce empty strings to `undefined` so they are omitted from the JSON payload. This applies to all optional string fields in forms, onboarding flows, modals, and CSV exports.

#### …on **create**. On **update**, omitting the key is the bug _(2026-08-09)_

`|| undefined` is right on a create payload and **wrong on an update payload**.
Update payloads are `model_dump(exclude_unset=True)` on the backend, so an
**omitted key means "leave this alone"** — the user emptied the box, the key
never left the browser, and the old value survives behind a success toast.

Three states, three distinct wire values:

| Intent                | Send             | Backend reads it as |
| --------------------- | ---------------- | ------------------- |
| Leave the field alone | **omit the key** | untouched           |
| Clear the field       | **`null`**       | write NULL          |
| Set a value           | the value        | write the value     |

```typescript
// CREATE — omit blanks so "" never reaches a Pydantic validator
const phone = formData.phone?.trim() || undefined;

// UPDATE — send an explicit null so the clear actually persists
import { blankToNull, numberOrNull } from "@/utils/formValues";
const phone = blankToNull(formData.phone); // '' -> null
const hours = numberOrNull(formData.requiredHours); // '' -> null
```

On the backend, never write the mirror-image bug:

```python
# WRONG — drops the explicit null; acknowledges the write with a 200 and
# leaves the old value in the database
for key, value in updates.items():
    if value is not None:
        setattr(instance, key, value)

# CORRECT
from app.utils.model_updates import apply_updates
apply_updates(instance, updates, skip={"organization_id", "id"})
```

`apply_updates` clears on an explicit null, raises `ValueError` (→ 400) for a
null against a `NOT NULL` column rather than failing at flush time, and reports
a field the model does not have instead of dropping it. Protected columns —
tenancy and identity — go in `skip`, not in a hand-rolled per-field guard. Also
do not dump update payloads with `exclude_none`: it strips the nulls a layer
earlier, for the same result.

**Rule:** On an update path, use `blankToNull` / `numberOrNull` on the frontend
and `apply_updates` on the backend. Send **every** field the form owns on every
save — a requirement switched from hours to shifts kept grading against its stale
`required_hours` precisely because the payload omitted the field it no longer
used.

### 2. Database Models: `ondelete="SET NULL"` Requires `nullable=True`

Every foreign key column with `ondelete="SET NULL"` **must** also have `nullable=True`. MySQL error 1830 rejects SET NULL on NOT NULL columns. This has caused multiple container startup failures.

```python
# WRONG — will crash on deletion of referenced row
organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="SET NULL"))

# CORRECT
organization_id = Column(String(36), ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True)
```

**Rule:** When writing or reviewing any model with `ondelete="SET NULL"`, always verify the column is `nullable=True`. Also verify this when adding seed/lookup tables that may hold system-level (org-agnostic) records with NULL org references.

### 3. TypeScript: `noUncheckedIndexedAccess` Pitfalls

With `noUncheckedIndexedAccess: true`, array indexing and `.split()` results return `T | undefined`. This causes TS2322 build errors.

```typescript
// WRONG — TS error: string | undefined is not assignable to string
const datePart = isoString.split("T")[0];

// CORRECT — provide a fallback
const datePart = isoString.split("T")[0] ?? "";
```

**Rule:** Always add `?? defaultValue` after indexed access (`arr[0]`, `.split()[n]`, `Object.keys()[n]`). Never use non-null assertions (`!`) as a workaround — use safe fallbacks instead.

### 4. Backend Middleware: Use Pure ASGI, Not `BaseHTTPMiddleware`

Starlette's `BaseHTTPMiddleware` has known issues: it can strip `Set-Cookie` headers when multiple middleware layers are stacked, and it wraps the response body in ways that break streaming. This caused the post-login auth cookie loss that took 7 commits to debug.

```python
# WRONG — BaseHTTPMiddleware can strip headers
class MyMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        response = await call_next(request)
        return response

# CORRECT — Pure ASGI middleware preserves all headers
class MyMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        # Custom logic here, then:
        await self.app(scope, receive, send)
```

**Rule:** All new middleware must use the pure ASGI pattern (`__call__` with scope/receive/send). Never use `BaseHTTPMiddleware`. When the ASGI `receive` callable is wrapped or replaced, it **must** be `async`.

### 5. Frontend-Backend Schema Contract

Mismatches between Pydantic schemas and frontend TypeScript types cause 422 errors and broken UI. Common sub-issues:

- **Required vs optional fields:** If a frontend form field is optional, the corresponding Pydantic schema field must be `Optional[T] = None`. Do not mark fields as required in the schema if the frontend can omit them.
- **Enum casing:** Backend `(str, Enum)` values must be **lowercase** (`routine`, not `ROUTINE`). If the frontend sends uppercase, add `.lower()` conversion or a `@field_validator`.
- **Response shape — casing is per-module, not repo-wide** _(measured 2026-10-14; first measured 2026-10-05, app-review B1)_: of the **58** schema modules declaring a `Response` class, **17 carry `alias_generator=to_camel`** (so FastAPI serializes camelCase, since it dumps response models `by_alias=True`) and **41 carry no alias generator at all** (so the wire is snake_case, exactly as the Python attributes are named). An earlier version of this document asserted the camelCase form unconditionally; it describes under a third of the codebase.

  The two conventions are each internally consistent and the frontend types match their own module, which is why nothing is broken and why nothing catches a new mistake either. `schemas/apparatus.py` uses `to_camel` and `modules/apparatus/types` is `organizationId` / `unitNumber`; `schemas/medical_screening.py` does not and `modules/medical-screening/types` is `organization_id` / `screening_type`. Trusting one blanket rule gets it wrong two times in three, and the failure is silent: a hand-written interface in the wrong casing type-checks, passes lint, and reads every field as `undefined` at runtime.

  **So check the module before writing or destructuring a response type:** `grep alias_generator=to_camel backend/app/schemas/<module>.py`. A new schema in an existing module follows that module's existing choice — switching one is a breaking API change for its frontend. A brand-new module may pick either, and its frontend types must match the choice.

- **422 error display:** FastAPI returns 422 errors as `{"detail": [{"loc": [...], "msg": "..."}]}` — an array, not a string. The `toAppError()` utility handles this, but any custom error handling must also check for array-format details.

**Rule:** When adding or modifying an API endpoint, verify the Pydantic schema field requirements match what the frontend actually sends. When adding new fields to a response schema, verify the frontend type interface includes the camelCase version.

### 6. Cookie Path Matching

Cookie `path` attributes must match the request URL exactly, including trailing slashes. A cookie set with `path=/api/v1/auth` will NOT be sent to `/api/v1/auth/refresh` on all browsers.

**Rule:** When setting cookies with a path restriction, always include a trailing slash (`path=/api/v1/auth/`) or use the broadest appropriate path.

### 7. Module Axios Instances and Auth

Each module in `modules/*/services/api.ts` creates its own axios instance. These instances must include the same auth configuration as the global instance (`withCredentials: true`, CSRF header interceptor, Bearer token bridge if applicable). Missing auth headers on module-specific axios instances causes 401/403 errors that only appear in specific modules.

**Rule:** When creating a new module with its own axios instance, copy the auth interceptor setup from the global `services/api.ts` or import a shared interceptor factory.

### 8. Alembic Migrations: Seed Data and Ordering

Seed data migrations that insert system-level records (default facility types, status codes, etc.) must handle the case where the target table has `nullable=True` on `organization_id`. If seed data is inserted before the column is made nullable, or if the migration file isn't registered in `SEED_DATA_FILES` (defined in `backend/main.py`), fresh installs will have missing seed data and crash when code queries for expected defaults.

**Rule:** When adding seed/lookup data: (1) ensure the migration makes org_id nullable first, (2) register the seed migration in `SEED_DATA_FILES`, (3) add fallback logic in service code for when expected defaults are missing (auto-create or raise a clear error).

### 9. Unbounded In-Memory Caches

Backend middleware and services that track request state (rate limiting, security monitoring, IP logging) must have size limits and periodic eviction. Without these, tracking dicts grow unboundedly and cause memory exhaustion in long-running processes.

**Rule:** Any in-memory dict/set used for tracking must have: (1) a maximum size cap, (2) periodic eviction of stale entries, (3) a fallback behavior when the cap is reached.

### 10. Python Lint Violations: Never Ignore flake8 Errors

Python lint violations (flake8) must be fixed immediately, never suppressed with `# noqa` or left for later. These are the most common recurring violations:

- **F401 (unused import):** Remove any `import` that is not used in the file. Do not keep imports "for later" or "just in case."
- **F811 (redefined unused name):** A name was imported or defined but then redefined without being used. Remove the duplicate.
- **F821 (undefined name):** A variable or class is referenced but never imported or defined. Add the missing import or fix the typo.
- **E303 (too many blank lines):** Python allows at most 2 blank lines between top-level definitions and 1 inside a class/function. Remove excess blank lines.
- **W291/W293 (trailing whitespace):** Remove trailing spaces/tabs from lines. Formatters (Black) handle this automatically.
- **E302/E303 (blank line formatting):** Ensure exactly 2 blank lines before top-level function/class definitions, 1 blank line before methods.

```python
# WRONG — unused import (F401)
from app.models.user import User  # never referenced below

# WRONG — undefined name (F821)
result = await some_service.process(data)  # some_service never imported

# WRONG — too many blank lines (E303)
def foo():
    pass



    # three blank lines inside a function
```

**Rule:** Run `flake8` on all modified Python files before committing. Fix every violation — do not use `# noqa` comments to suppress errors unless there is a documented, unavoidable reason (e.g., a re-export in `__init__.py`, which should use `# noqa: F401` with the specific code). When you encounter pre-existing flake8 violations in files you are editing, fix them in the same commit. Zero flake8 errors is the standard.

### 11. Verify After Creating — Fetch Full Records

When creating a record (facility, ballot item, candidate, etc.) and immediately displaying it in a detail view, always fetch the full record from the API after creation. Do not rely on the creation response or list-item data, which may lack nested relationships or computed fields needed by the detail view.

**Rule:** After a successful create/update, re-fetch the full record via its detail endpoint before populating the UI. This also applies when selecting an item from a list view to show in a detail panel.

### 12. SQLAlchemy JSON Columns: Never Mutate via Shared References

Plain `Column(JSON)` does not track in-place mutations. If you read `org.settings`, shallow-copy it with `dict()`, modify a nested dict, and reassign `org.settings = new_dict`, SQLAlchemy may see old == new (because the shallow copy shares nested references that were mutated in both) and **skip the UPDATE entirely**. The change appears to work in-memory but is never written to the database.

```python
# WRONG — shallow copy shares nested dicts with SQLAlchemy's committed state
current_settings = dict(org.settings or {})
current_settings["events"]["visible"] = True  # also mutates org.settings["events"]!
org.settings = current_settings  # SQLAlchemy sees no change → silent no-op

# CORRECT (option A) — deep copy breaks shared references
import copy
current_settings = copy.deepcopy(org.settings or {})
current_settings["events"]["visible"] = True
org.settings = current_settings  # new value ≠ committed state → UPDATE issued

# CORRECT (option B) — flag_modified forces the UPDATE
from sqlalchemy.orm.attributes import flag_modified
org.settings["events"]["visible"] = True
flag_modified(org, "settings")  # tells SQLAlchemy the column changed
```

The `Organization.settings` column uses `MutableDict.as_mutable(JSON)` which auto-detects **top-level** key changes, but nested mutations still require `copy.deepcopy()` or `flag_modified()`. When modifying nested keys inside any JSON column, always use one of the two correct patterns above.

**Rule:** Never use `dict(obj.json_column)` (shallow copy) when you intend to modify nested values and reassign. Use `copy.deepcopy()` to create a fully independent copy, or use `flag_modified()` after in-place mutation.

### 13. Test Assertions: Never Use Bare `toHaveBeenCalledWith()`

`expect(mock).toHaveBeenCalledWith()` asserts the mock was called with **zero arguments**. This is almost never the intent — most service calls receive parameters (filter objects, IDs, `undefined` for optional args). This was the #1 source of test failures in this project (34 of 46 broken tests).

```typescript
// WRONG — asserts zero arguments; fails when store passes { active_only: false }
expect(mockGetRequirements).toHaveBeenCalledWith();

// CORRECT — assert the actual arguments
expect(mockGetRequirements).toHaveBeenCalledWith({ active_only: false });

// CORRECT — when you don't care about arguments, just that it was called
expect(mockGetRequirements).toHaveBeenCalled();

// CORRECT — for optional params that pass undefined
expect(mockGetTemplates).toHaveBeenCalledWith(undefined);
```

**Rule:** Never write bare `toHaveBeenCalledWith()` when you mean "called with
_something_". Use `toHaveBeenCalled()` if you don't care about arguments, or
specify the expected arguments explicitly.

**The tooling was the cause, not the cure.** An earlier version of this section
claimed `vitest/prefer-called-with` enforced this rule at `error` level. The
opposite was true: that rule is what _created_ these assertions.

`vitest/prefer-called-with` is auto-fixable. It rewrites
`expect(m).toHaveBeenCalled()` into `expect(m).toHaveBeenCalledWith()` — the
zero-argument form — without inspecting how the mock was actually called. The
pre-commit hook runs `eslint --fix`, so the rewrite happened silently on the way
into every commit, and for any mock called with arguments it converts a passing
assertion into a failing one:

```ts
const m = vi.fn();
m(1, 2);
expect(m).toHaveBeenCalled(); // passes
// -- eslint --fix -->
expect(m).toHaveBeenCalledWith(); // FAILS: expected call with []
```

That is the mechanism behind "34 of 46 broken tests". It was never developers
choosing the wrong matcher. It also made the rule above impossible to follow:
the advice is to use `toHaveBeenCalled()` when arguments are not the point, and
the hook rewrote exactly that.

**The rule is now `off` in `eslint.config.js` and must stay off.** With it
disabled, `toHaveBeenCalled()` survives a commit and the guidance above works.
Nothing now flags a hand-written zero-argument `toHaveBeenCalledWith()`, so that
part remains review discipline.

A lint rule banning the zero-argument form outright was tried and rejected: of
the 53 instances in the suite, at least 35 assert against genuinely zero-arity
functions, where `toHaveBeenCalledWith()` is the _stronger_ and correct
assertion — it proves no stray argument was passed. A blanket ban would delete
precision from correct tests, and no static selector can distinguish "asserts
zero args on purpose" from "meant to assert some args". Check it in review.

### 14. Multi-Tenant Isolation: Every By-Id Query and FK Must Be Org-Scoped

This is the dominant class of finding in the 2026-07 security audit (see
`docs/module-audit/`). Three distinct sub-rules, all about `organization_id`:

**14a — Every by-id read/update/delete filters `organization_id`.** A query that
fetches a row by its primary key (or any client-supplied id) MUST also filter
`organization_id == caller's org`, or resolve the row through a parent that was
already org-scoped. A bare `select(Model).where(Model.id == x)` on a
client-supplied id is an IDOR / cross-tenant leak.

```python
# WRONG — any org can read/mutate this row by guessing/knowing the id
result = await db.execute(select(Candidate).where(Candidate.id == candidate_id))

# CORRECT (a) — the model carries organization_id: filter it
result = await db.execute(
    select(Apparatus).where(
        Apparatus.id == apparatus_id,
        Apparatus.organization_id == organization_id,
    )
)

# CORRECT (b) — the model does NOT carry one: resolve the parent in-org, then
# constrain the child by its parent FK. 51 of the 305 mapped models are this
# shape — Candidate, FormField, ApprovalChainStep, Motion — and for them (a) is
# not merely discouraged, it raises AttributeError.
election = await service.get_election(election_id, current_user.organization_id)
if not election:
    raise HTTPException(status_code=404, detail="Election not found")
result = await db.execute(
    select(Candidate)
    .where(Candidate.id == str(candidate_id))
    .where(Candidate.election_id == str(election_id))
)
```

**14b — `require_permission(...)` does NOT scope the object (XC-3).** A permission
dependency only asserts the caller holds the permission _in their own org_. An
admin update/delete that then fetches the target by a path/body id without an org
filter lets an org-A admin mutate an org-B row. Always resolve the target through
an org-scoped fetch (e.g. `get_election(id, current_user.organization_id)`)
before mutating it — the permission check is not enough.

**14c — Validate client-supplied FK ids belong to the org on create/update
(XC-1).** When a create/update stores a client-supplied foreign key
(`user_id`, `category_id`, `apparatus_id`, `template_id`, `pipeline_id`,
`assignee_id`, …), verify that referenced row is in the caller's org before
storing it. Even when the write is org-stamped (so it can't be _read_
cross-tenant), an unvalidated FK persists a dangling/mis-attributed reference —
and in some cases (e.g. an eager-loaded template relationship with no org filter
on the join) it leaks the other org's data back in the response. Prefer a shared
`assert_in_org(db, Model, id, org_id)` helper over ad-hoc checks.

**Partly guarded, as of 2026-09-06.**
`tests/test_org_scoping_ratchet.py` freezes the unscoped by-id queries that
existed on that date and fails on any new one. It is a ratchet, not a rule: it
covers only ids that are **bare names** on models that **carry
`organization_id`**, so it says nothing about an id read off another object, and
nothing at all about the 48 models with no such column (`Candidate`,
`FormField`, `ApprovalChainStep`, …) which must use the parent-resolution shape
above. A green run is not coverage. `docs/ORG_SCOPING_SWEEP.md` records what was
measured, and why a precise check — including a Semgrep taint rule, which was
built and rejected — is not available.

**Rule:** When writing or reviewing any endpoint/service that takes an id or FK
from the client: (1) org-scope every by-id query, (2) resolve mutation targets
through an org-scoped fetch even behind `require_permission`, (3) validate
client-supplied FK ids are in-org before persisting them. Also fail _closed_ in
access-control helpers — if a referenced folder/parent can't be resolved, deny,
don't grant.

### 15. CSV / Spreadsheet Exports: Always Use `SafeCsvWriter`, Never Raw `csv.writer`

**Rule:** exported CSVs are opened in Excel / Google Sheets, which **execute**
any cell whose value begins with `=`, `+`, `-`, `@` (or a leading tab/CR). The
free-text fields in an export are attacker-influenceable, so a member named
`=cmd|…` runs a formula on whatever staff member opens the file. Any CSV that
leaves the system MUST be written with `SafeCsvWriter` / `SafeDictCsvWriter`
from `app/utils/csv_export.py` — never bare `csv.writer`. They are drop-in and
take the same arguments. Reading (`csv.reader`, `csv.DictReader`) is fine.

```python
from app.utils.csv_export import SafeCsvWriter
writer = SafeCsvWriter(output)
```

Full text in
**[docs/rules/tenancy.md](./docs/rules/tenancy.md#csv--spreadsheet-exports-always-use-safecsvwriter-never-raw-csvwriter)**.
`tests/test_csv_writer_sweep.py` enforces it with an AST sweep over `app/` and
`scripts/`.

### 16. Never Use `window.confirm` / `window.alert` / `window.prompt` _(2026-08-09)_

**A browser may suppress them, and a suppressed dialog is indistinguishable from
Cancel.** Chrome suppresses repeated dialogs and dialogs inside cross-origin
frames; iOS and Firefox offer the user a "prevent this page from creating further
dialogs" checkbox. `window.confirm` then returns `false` and `window.prompt`
returns `null` — the same values as pressing Cancel — so the action silently does
nothing, with no error and no clue as to why.

```typescript
// WRONG — suppressible, and indistinguishable from Cancel when it is
if (!window.confirm("Delete this?")) return;
const reason = window.prompt("Reason?");

// CORRECT — same control flow, promise-based
const confirm = useConfirm();
if (!(await confirm({ message: "Delete this?", confirmLabel: "Delete" })))
  return;
```

- `useConfirm()` returns **only** `confirm()`. The dialog is rendered once by
  `ConfirmProvider` at the app root, above the router so public routes get one
  too — there is nothing for a consumer to render and so nothing to forget.
- **Without a provider the hook throws.** Neither default is safe: `true` carries
  out a deletion nobody agreed to, `false` swallows the action without a word. A
  missing provider is a wiring mistake and should fail loudly at the call, not
  quietly at the consequence. `renderWithRouter` wraps in the provider, matching
  the app shell.
- For a single typed value, use `PromptDialog` from `components/ux` — validation
  is shown rather than swallowed, and the field resets on each open so a reason
  typed for one record cannot be filed against the next.
- **Name the decision on the buttons** ("Keep it" / "Delete", "Stay here" /
  "Discard changes"), and state the consequence a native one-liner had no room
  for.

**Rule:** No new `window.confirm` / `window.alert` / `window.prompt` anywhere in
the frontend. A `.ts` hook that cannot render JSX does not need to — it calls
`useConfirm()` like everything else.

**ESLint enforces this** (`no-restricted-syntax`, `noBlockingBrowserDialogs` in
`eslint.config.js`). It did not until 2026-08-30, and the gap was not
theoretical: the ban held across 58 call sites on review discipline alone and
then regressed anyway — `FacilitiesSettingsPage` reintroduced `window.confirm`
on 2026-08-27 and nothing caught it, because unlike every other invariant in
this document it had no machine check behind it. The two date-formatting files
that opt out of `no-restricted-syntax` opt out of the _locale-method_ selectors
only; the dialog ban still applies to them.

### 17. Form Controls: Use the `form-*` Utilities, Not a Hand-Rolled Box _(2026-08-10)_

`form-input`, `form-input-sm`, `form-checkbox`, `form-label`, `toggle-track` /
`toggle-track-sm` / `toggle-track-md` and `toggle-knob` are defined in
`styles/index.css` and are the app's standard at 800+ call sites. A hand-typed
class string drifts: the 2026-08-10 sweep found **169 distinct strings for what
is one control**, several of which had lost the 44px touch minimum or replaced
the theme focus-ring token with a raw palette colour.

```tsx
// WRONG — re-typed box; drifts, and loses the mobile touch minimum
<input className="w-full rounded-md border border-theme-surface-border px-3 py-2 focus:ring-1 focus:ring-violet-500" />

// CORRECT — width and other per-call-site concerns still go on the element
<input className="form-input w-28" />
```

Widths, icon padding, alignment, responsive sizes, disabled states and shadows
stay at the call site — their standalone rules are emitted **after** the
composite utility, so they still win.

**Rule:** Reach for the utility first. If a new shared pattern is needed, define
it as an `@utility` under the matching group header in `styles/index.css` rather
than assembling it at the call site — that is what left `toggle-knob` in the
sheet with no matching track and fifteen hand-built switches around it.

### 18. Notifications Are Email-First; SMS Is an Add-On Behind an Allowlist _(2026-08-16)_

Email is the primary channel and the channel of record. The in-app bell, web
push and SMS are additions layered on top of an email that still goes out —
never substitutes for it. A member who reads only their inbox must not miss
anything, because email is the only channel the department can prove reached
them.

SMS costs money per message, arrives outside working hours, and is legally
constrained (US TCPA requires express prior consent). So it is limited to the
alerts named in `SmsAlert` in `app/services/notification_channels.py`, and that
list is exhaustive. **Operational and administrative notices are email-only** —
low-stock and reorder alerts, overdue-property digests, renewal and deadline
reminders, anything whose recipient acts on it during business hours. A
quartermaster does not need a 2am text to learn the department is low on gloves,
and a text can carry neither the item list nor the quantities the email does.

```python
# WRONG — a hand-rolled filter at the call site, for a routine notice
sms_svc = SMSService()
if sms_svc.enabled:
    phones = [a.phone for a in admins if a.phone and str(a.id) in consented]
    await sms_svc.send_bulk_sms(phones, "Low Stock Alert: ...")

# CORRECT — the allowlist decides, and it resolves both opt-in gates
from app.services.notification_channels import SmsAlert, resolve_sms_recipients
numbers = await resolve_sms_recipients(db, recipients, SmsAlert.URGENT_DEPARTMENT_MESSAGE)
```

`resolve_sms_recipients` applies Twilio configuration, the recorded TCPA consent
(fails closed — a member never asked counts as having refused) and the member's
own `sms_notifications` preference, which mutes texts without touching the
emails they keep receiving.

**Rule:** Never call `SMSService` directly from a feature. Route through
`resolve_sms_recipients`, and give a notification a text only by adding a member
to `SmsAlert` — a visible, reviewable change rather than a call site nobody
sees. Whatever the SMS gates decide, send the email unconditionally.

### 19. A Config Switch Must Have a Reader Before It Has a UI _(2026-08-16)_

`notification_rules` shipped with a model, CRUD endpoints, an admin screen, a
create modal and an enable/disable toggle — and **no code that read the table**.
A chief could create "Event reminders", see it listed as _Active_, toggle it
off, and the reminders kept going out. A switch wired to nothing is worse than
no switch: it invites somebody to believe a notification is off when it is not,
and nothing about the UI says otherwise.

When adding org-level configuration, the reader comes first, and the UI only
ever offers what a reader consults:

- **Name the wired set in code, on the backend.** `ENFORCED_TRIGGERS` in
  `models/notification.py` is the authority; `NotificationRuleResponse` reports
  `enforced` per rule so the screen can label a stored-but-inert one instead of
  badging it Active. The frontend dropdown offers only the wired values.
- **Absence must mean "current behaviour", never "off".** A resolver that
  defaults to disabled when a table is empty silently kills every existing
  installation's notifications on upgrade, and nobody connects the missed drill
  notice to the deploy. `NotificationRuleResolver` returns
  `enabled=True` plus the sender's previous built-in defaults when an org has no
  rule.
- **Read free-form JSON config defensively.** `rule.config` is unvalidated JSON;
  `reminder_schedule_from` degrades a bad value to the built-in default rather
  than raising, because an exception inside a scheduled task takes out the whole
  organization's reminders rather than the one setting somebody typed wrong.

**Rule:** Do not ship a setting whose only effect is being stored. Either wire a
reader in the same change, or mark it in the UI as not yet in effect — and add a
test asserting the wired set, so the next trigger cannot be added to the list
without a sender that reads it.

### 20. Untyped JSON Columns Get One Canonical Shape, Settled at the Write _(2026-08-19)_

`shifts.positions`, `shift_templates.positions` and `basic_apparatus.positions`
are untyped JSON, and three writers filled them three different ways: bare
strings from onboarding and the pre-2026-08 UI, `{"position", "required"}`
objects from the current template form, and — on templates only — an
event-metadata dict that is not a seat list at all. Every reader then had to
tell those apart, and the templates screen did not: it rendered an entry
straight into a span and took the page down with React error #31.

The frontend types said `string[]`. The column had held objects for months.

**Rule:** a JSON column gets exactly one canonical stored shape, normalized on
every write path, plus a migration that settles the rows already there. A
reader-side conversion is a stopgap: it fixes the screen you are looking at and
leaves the next reader to rediscover the problem.

Seat lists are `[{"position": str, "required": bool}]`, one entry per seat.
`app/utils/positions.normalize_stored_positions` is the write-side authority.

**The four normalizers are deliberate, not duplication to tidy away:**

| Where                                   | Why it exists                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `app/utils/positions.py`                | write side — settles a flat list, passes a dict (event metadata) through untouched                                                  |
| `SchedulingService.normalize_positions` | display side — _flattens_ event metadata into seats, which is right for rendering and destructive as a value to save                |
| `frontend .../services/api.ts`          | read boundary — the API can still serve rows written before the migration                                                           |
| the migration's inlined `_normalize`    | frozen — a migration must keep transforming rows the way it did the day it ran, so it cannot import a helper that is free to change |

Collapsing the first two is the specific mistake to avoid: saving the display
normalizer's output turns an event template's resources into a flat seat list
and loses the structure the event screens read.

**Also:** a backfill that cannot be reversed needs its irreversibility stated in
the migration docstring and needs to preserve information the old shape carried
implicitly. `20260819_2037_1eeb053d59b7` expands a legacy `count` into that many
seats for exactly this reason — collapsing it would have cut a three-firefighter
template to one, permanently, with no downgrade to undo it.

### 21. A Fixed, Flex-Centred Dialog Needs the Height Cap on the PANEL _(2026-08-20)_

A panel centred by `fixed inset-0 flex items-center` and given no height cap
overflows that container in **both** directions once it is taller than the
viewport. Neither end can be reached: the title sits above the top of the
screen, the action row below the bottom, and no scrollbar appears anywhere
because the fixed container itself never overflows. What the user reports is a
box they cannot interact with — not a layout complaint, because nothing looks
broken, it just refuses to take a tap.

A sweep on 2026-08-20 found this at 38 sites. A phone in landscape is 390px
tall, so it bites dialogs that are comfortable in portrait, and `items-end`
sheets overflow upward the same way.

```tsx
// WRONG — the panel grows past the viewport and neither end is reachable
<div className="modal-overlay z-50 flex items-center justify-center p-4">
  <DialogPanel onClose={onClose} className="w-full max-w-md">

// CORRECT
<div className="modal-overlay z-50 flex items-center justify-center p-4">
  <DialogPanel onClose={onClose} className="modal-panel-scroll w-full max-w-md">
```

**The cap has to be on the panel, not the container.** Adding `overflow-y-auto`
to the container looks like the fix and is not: `align-items: center` still
pushes the panel's top edge into the negative-scroll region, which no scrollbar
reaches. (`components/Modal.tsx` and `Modal`'s own `modal-body` already do this
correctly — the defect is confined to hand-rolled shells.)

`src/dialogScrollIntegrity.test.ts` walks the source and fails on a new
uncapped panel, in the manner of `routeIntegrity.test.ts`.

**Related, same symptom, different cause:** a fixed element pinned near the
bottom of the viewport must add `var(--bottom-nav-height, 0px)` to its offset.
The mobile bottom bar is 56px tall at `z-50` and renders after the page, so it
paints over anything at `bottom-0` or `bottom-6` and swallows its taps — that
is what buried the FAB's lower half, the update banner's "Reload now" and the
events bulk-action bar. `pb-safe` and `action-bar-safe` already fold the
allowance in; a hand-written `bottom-*` does not. Dialogs get out of this by
registering with `useOverlaySurface` (which `useDialog` does for you), which
hides the bar outright.

### 22. Never Hold One `patch()` Open in Two Coroutines at Once _(2026-08-23)_

`unittest.mock.patch` saves whatever it finds as "the original" when it enters.
Two patches of the **same** target open at the same time therefore record each
other, and the second exit reinstalls the first one's mock permanently:

```
A enters -> saves the real function, installs mock A
B enters -> saves *mock A*, installs mock B
A exits  -> restores the real function
B exits  -> restores *mock A*      <- the module keeps a mock for the session
```

This is not a hypothetical ordering. `TestConcurrentShiftTemplateSubmission`
drove two `submit_check` calls through `asyncio.gather`, and each coroutine
entered the same `patch("...equipment_check_service.resolve_apparatus_ref", ...)`.
The `AsyncMock` it stranded returned a `SimpleNamespace` with no `full`
attribute, so every later test reaching `if ref.full is not None` raised — and
with `pytest-randomly` reshuffling module order each run, the victims changed
run to run. The same commit passed and failed on alternate CI runs for a day,
always failing in a file unrelated to the one at fault.

```python
# WRONG — both coroutines patch the same module attribute
async def run(service):
    with patch("app.services.equipment_check_service.resolve_apparatus_ref", AsyncMock(...)):
        return await service.submit_check(...)

await asyncio.gather(run(a), run(b))

# CORRECT — patch once, outside the concurrent section
with patch("app.services.equipment_check_service.resolve_apparatus_ref", AsyncMock(...)):
    await asyncio.gather(run(a), run(b))
```

`patch.object(instance, ...)` against a per-coroutine object is fine — each
targets a different object, and an instance built inside a test cannot outlive
it. Only shared targets (modules, classes) collide.

**Rule:** never enter the same `patch()` from concurrently running coroutines.
Hoist it above the `gather`, or patch each instance separately.
`tests/conftest.py` enforces this: an autouse guard records every module- and
class-level patch target and fails the test that leaves a mock behind, naming
the attribute and restoring the original. If you see that failure, the fix is
this rule, not a re-run.

### 23. A Seeded Rank Grant Reaches the Database Through a Position _(2026-08-24)_

**Rule:** `operational_ranks` has no `permissions` column, which makes
"removing a grant from a rank needs no data migration" sound obviously true. It
is false: `DEFAULT_POSITIONS["firefighter"]["permissions"]` **is** the rank's
list — the same object — so a rank's grants do reach the database, by way of a
system position, and an installation that has run onboarding keeps them until a
migration rewrites that row. Changing a seeded grant means changing the
registry **and** writing a migration covering every stored `positions` row that
carries it. A published revision is frozen: ship the delta as a new child
revision, never an in-place edit.

Full text — why `is_system = True` does not mean unedited, which direction
(revoking vs. adding) may run unconditionally, and why gating on a whole
permission list fails — in
**[docs/rules/migrations.md](./docs/rules/migrations.md#a-seeded-rank-grant-reaches-the-database-through-a-position)**.
`tests/test_baseline_member_grants.py` asserts the day-one grant set by name.

### 24. Do Not Reuse a Branch Name After Its Pull Request Merges _(2026-08-24)_

Start follow-up work on a new branch. Reusing the name of a branch whose PR has
merged (and whose remote ref was deleted) is correlated with GitHub not firing
`pull_request` workflows at all for the new PR: on #1795, no workflow of any
kind ran for the first two commits over 45 minutes, while `main` kept building
normally, and CI only started once a `main` merge produced a fresh head. GitHub
also back-associates the _old_ branch's runs with the new PR, so the checks tab
looks populated while nothing has actually run the new code — which is the part
that can get a change merged unverified.

Causation was never proven, and a stuck trigger is not reproducible on demand.
A distinct branch name costs nothing, so it is not worth diagnosing twice.

**If CI has not started within a few minutes of opening a PR**, check
`actions_list` for runs against the head SHA specifically — a green checks tab
can be entirely inherited. The fix is a substantive push (merging the base
branch in, which the PR usually needs anyway). Never an empty commit, and never
a close-and-reopen.

### 25. A `LIKE` Pattern Is Built by `like_pattern`, and the `ESCAPE` Clause Is Not Optional _(2026-08-25)_

**Rule:** a user's search string reaches SQL as a **pattern**, not a literal.
SQLAlchemy parameterizes the value, so this is not injection — but `%` and `_`
inside it are still wildcards, and a member who types `%` gets every row the
org has. Build the pattern with `like_pattern()` from `app/utils/sql_search.py`
and pass `escape=LIKE_ESCAPE_CHAR` on **every** `like`/`ilike`, including one
whose pattern is system-generated. Without the kwarg the escaping is inert
under MySQL's `NO_BACKSLASH_ESCAPES` and looks entirely correct in review.

```python
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern
q.where(Model.name.ilike(like_pattern(search), escape=LIKE_ESCAPE_CHAR))
```

Full text, including the Python-side `matched_field` corollary, in
**[docs/rules/tenancy.md](./docs/rules/tenancy.md#a-like-pattern-is-built-by-like_pattern-and-the-escape-clause-is-not-optional)**.
`tests/test_like_escaping.py` enforces both halves across the repository.

### 26. A Migration Must Tolerate a Table Only `create_all` Builds _(2026-08-25)_

**Rule:** 194 of this schema's 470 tables are never created by any migration —
they come into being when `main.py`'s `_fast_path_init()` calls `create_all()`.
CI runs `alembic upgrade head` against an **empty** database, so reflecting or
altering such a table raises `NoSuchTableError` and kills the whole upgrade,
not just the one step. Guard the step on the table's existence. Skipping is
correct, not merely safe: a table `create_all` builds later is built from the
models, which already declare the new column.

Full text — the detection helper, the `op.rename_table` subtlety, and why
`alembic upgrade head` alone does not produce a working schema — in
**[docs/rules/migrations.md](./docs/rules/migrations.md#a-migration-must-tolerate-a-table-only-create_all-builds)**.
`tests/test_migration_create_all_tables.py` enforces it and was clean when
written, so any failure is new.

### 27. A Capacity Check Is a Read-Then-Write, and Needs the Row Locked _(2026-08-25)_

**Rule:** anything with a limit — seats on a shift, `max_attendees`, a role on
a signup sheet — is enforced by counting what is there and then inserting. Two
requests arriving together both read before either commits, and the cap is
exceeded by however many people tapped at once. It takes **two** changes, and
the second is the one everybody misses:

1. **Lock the parent row** (`for_update=True`) to serialize the decision. Lock
   the parent, not the rows being counted — the conflicting rows do not exist
   yet.
2. **Make the count itself a locking read** (`.with_for_update()`). Under
   InnoDB's default REPEATABLE READ a plain `SELECT` answers from the snapshot
   taken at the transaction's first read, and taking a row lock does not
   refresh it. Every one of these checks runs behind an endpoint that already
   loaded the parent, so the snapshot predates the lock: the second
   transaction blocks, waits, acquires the lock, counts — and still sees the
   tally from before the first one committed.

Full text, including the demonstrated trace and the officer-override subtlety
that left named-seat caps racing, in
**[docs/rules/tenancy.md](./docs/rules/tenancy.md#a-capacity-check-is-a-read-then-write-and-needs-the-row-locked)**.
`tests/test_capacity_locking.py` asserts both halves at every site.

### 28. `vi.clearAllMocks()` Does Not Reset Implementations, So Mock Config Leaks Between `describe` Blocks _(2026-08-30)_

`vi.clearAllMocks()` resets recorded calls. It does **not** reset
implementations. A `mockImplementation` / `mockResolvedValue` set in one
`describe` survives into every block that runs after it, so a block that
configures nothing silently runs on whatever its neighbour left behind.

The dangerous direction is the one that looks fine: the borrowed value is the
value the test wanted, so it **passes for the wrong reason**. It goes red only
when run alone — which is the one way it is never run. A whole-file run is the
condition that supplies the leak, so CI's whole-suite run and the pre-commit
`vitest related` hook both mask it by construction.

```ts
// WRONG — this block runs on whatever configured getTemplate last
describe('creation guidance', () => {
  it('renders the preview', async () => {
    renderBuilder(); // getTemplate is a bare vi.fn() under a focused run
```

```ts
// CORRECT — the block states what it depends on, and resets first
describe('creation guidance', () => {
  beforeEach(() => {
    getTemplate.mockReset();
    getTemplate.mockResolvedValue(structuredClone(template));
  });
```

**`mockReset()`, not `vi.clearAllMocks()`, is what makes the default hold.** An
unconsumed `mockResolvedValueOnce` / `mockImplementationOnce` stays queued
through `vi.clearAllMocks()`, and a later `mockResolvedValue` only replaces the
_fallback_ — the queued one-shot is still handed out first. A test that queues a
once value and then fails, returns early, or simply never makes the call leaks
it into whichever test calls that mock next. Reproduce it in a scratch spec:

```
block A: clearAllMocks + mockResolvedValue('A-default'), queues 'A-ONCE', never calls
block B: clearAllMocks + mockResolvedValue('B-default'), then calls
      ->  B receives 'A-ONCE'      with clearAllMocks
      ->  B receives 'B-default'   with mockReset() before the default
```

This is live here, not theoretical: the failure paths in these suites are
written with `mockRejectedValueOnce`, so the queue is in constant use.

**Rule:** a `describe` states the mock implementations it depends on in its own
`beforeEach`, resets each mock before installing that default, and scopes a
single test's override by having a block default to return to.

**Check a new test with `vitest run -t` before trusting it, and know which half
that checks.** It proves the test does not _depend_ on state a predecessor
left — worth doing, since passing in the file run proves nothing there. It does
**not** prove the reverse: `-t` only selects matching tests, so a test that
installs a persistent implementation passes both focused and in place while a
later test quietly starts passing for the wrong reason. Nothing catches that
outbound direction by running the new test; the reset discipline above is what
prevents it.

### 28a. A Test Asserting Viewport-Specific Output Must Name the Viewport _(2026-08-30)_

Distinct from #28, and worth separating because it presents similarly and was
initially misdiagnosed as leakage. `src/test/setup.ts` installs a `matchMedia`
mock answering `false` to every query — phone — **before any test runs**. That
is the default every block starts from, inherited from nothing.

So a test asserting laptop-only output without setting a viewport fails on its
own merits, identically under a focused run, with no predecessor involved. The
equipment-check builder asserted a `Collapse Oxygen mask` button; that label
exists only in the `isLaptop` branch, because under 640px a row tap opens the
mobile editor sheet and the toggle reads `Edit …`. The assertion was
unsatisfiable from the day it was written, and it took `main` red. Swapping
`getByRole` for `findByRole` only converted an immediate miss into a 1s timeout.

**Rule:** when a component branches on `useMediaQuery`, assert branch-specific
output only at the width where that branch renders, and set that width
explicitly — asserting it at the other width is not a weaker test, it is an
impossible one. Use the `mockViewport` helper in
`EquipmentCheckTemplateBuilder.test.tsx` rather than re-typing the `matchMedia`
object. Because a viewport set this way is an implementation and #28 applies to
it, give the block an explicit default so a per-test override cannot leak
forward.

### 29. A Screen Reports What the Backend Decided; It Does Not Re-Derive It _(2026-09-05)_

Two screens describing the same member must not compute that description
independently. The compliance matrix redesign re-derived, in the frontend or in
its own endpoint, four things the backend already defined — and drifted from
every one of them. Thirteen review findings on that one change, nine of them
this single mistake wearing different clothes:

| Re-derived                              | Already defined by                                          | What the department saw                                                                                            |
| --------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Which requirements grade a member       | `_find_matching_profile` + `required_requirement_ids`       | Profile-scoped orgs graded against every requirement, contradicting the dashboard percentage the screen links from |
| The compliant / at-risk thresholds      | `ComplianceConfig`, per-profile overrides                   | A member "at risk" here, "non-compliant" there                                                                     |
| When a requirement is at risk           | `requirements_at_risk` — _any_ applicable member unmet      | 9 of 10 met read green here and at-risk on the dashboard, concealing the tenth member                              |
| Who the "non-compliant" deep link means | the intervention list — a non-empty unmet set, no threshold | Under a sub-100% threshold, the link hid the very member it was sent to find                                       |

The failure mode is quiet. None of these raised, none failed a test, and each
produced a number that looked entirely plausible on its own. They are only
visible by opening two screens and noticing they disagree — which is what a
chief does, not what CI does.

**Rule:** when a screen shows a status, a percentage, a threshold or a
population that some other endpoint also computes, call that computation or
consume its result. Do not re-implement the rule, and do not "simplify" it into
a local constant — `REQUIREMENT_HOLDING_PCT = 85` was invented on this screen
for a question `requirements_at_risk` had already answered. Where a rule must
exist on both sides of the wire, extract it (`classify_standing` in
`app/services/training_compliance.py`) so there is one definition and the
duplicate is a projection of it, and say so in a comment naming the other
caller.

**Corollary — a derived date is a value, not an assumption.** Compliance is
evaluated through a cut-off (`as_of`), not through the viewer's clock, and each
requirement can move its own via `include_current_month`. Measuring expiry from
`new Date()` turned a certificate the backend had accepted into a lapsed cell,
which put an open item on a member the same response called compliant. The
backend now reports `as_of` per cell for exactly this reason: when a decision
depends on a date the server chose, send that date rather than letting the
client guess it.

**Corollary — an empty set is not a passing set.** `total === 0` reporting
100%, and a member with no applicable requirements reading "every member meets
this requirement", are the same bug: a denominator of nothing rendered as
success. Say "not applicable" and mean it.

### 30. A New Route Must Reach Three Registries, and a DB Test Must Say So _(2026-09-11)_

Four CI gates that no obvious local command runs. Each took a build red on
#2488 or #2491 after `tsc`, `eslint`, `flake8` and the module's own tests had
all come back clean, because none of them is reachable from the commands a
contributor actually runs.

**30a — a new route needs three registry entries, enforced by three different
jobs.** Adding a `<Route>` is not the end of it. Nothing shares a check, so
missing one is a red build in a job whose name gives no hint of the cause:

| Registry                             | Enforced by                      | Job              | Run it locally                                                                  |
| ------------------------------------ | -------------------------------- | ---------------- | ------------------------------------------------------------------------------- |
| `APPLICATION_PAGES.md`               | `check_route_permissions.py`     | **Backend Lint** | `python3 scripts/check_route_permissions.py --strict`                           |
| `modules/testing/testingRegistry.ts` | `testingRegistry.test.ts`        | Frontend Tests   | `npx vitest run src/modules/testing/testingRegistry.test.ts`                    |
| `e2e/mobile-route-inventory.ts`      | `mobile-route-integrity.spec.ts` | Frontend E2E     | `npx playwright test src/e2e/mobile-route-integrity.spec.ts --project=chromium` |

Run the first from the repo root and the other two from `frontend/`.

The first is also the trap: a frontend route is policed from the **Backend**
Lint job, so every frontend check can be green while that one fails. The e2e spec
reads files rather than driving a browser, so it finishes in about ten seconds
— there is no reason to leave it to CI. Two of the three also check the
reverse direction, and will fail on an entry whose route no longer exists.

**30b — a backend test that touches the database must be marked
`integration`.** The unit job runs
`pytest tests/ -m "not integration and not slow and not docker"` **with no
database**. A module-level `pytestmark = pytest.mark.unit` on a file whose
tests use the `db_session` fixture therefore hands them to a job that cannot
run them, and they fail on fixture setup rather than on anything they assert —
which reads as a broken feature, not a mislabelled test.

Mark per class when a file holds both kinds, as
`test_navigation_layout_setting.py` does:

```python
@pytest.mark.unit
class TestTheMockedPart: ...

@pytest.mark.integration
@pytest.mark.onboarding
class TestTheRowsItWrites: ...
```

Check the split by collection, not by a local run — MySQL is available in most
dev environments, so both halves pass locally either way:

```bash
pytest tests/<file> -m "not integration and not slow and not docker" --collect-only -q
```

**30c — `docs/DATABASE_SCHEMA.md` is generated and checked.** A change under
`backend/app/models/` that alters the schema must regenerate it:
`cd backend && python scripts/generate_schema_docs.py`. Committed as a
separate concern from the model change is fine; leaving it stale fails the
Backend Unit Tests job in a step that has nothing to do with tests.

**When reading the failure, read the step conclusions and not the log tail.**
A job's tail shows the last step that _ran_, which is routinely a later,
successful one — the schema-docs step above was blamed for a failure two steps
earlier for exactly this reason. `actions_list` with `list_workflow_jobs`
gives a per-step conclusion; that names the failing step directly.

### 31. A Dialog Does Not Close on a Click Outside It _(2026-09-13)_

`components/Modal.tsx` defaults `closeOnClickOutside` to **false**, and hand-rolled
overlays carry no backdrop close handler. The reported case was the inventory Add
Item dialog: a click in the `p-4` gutter around the panel discarded a name, a
category, every selected size and every garment style axis, and reopened blank.

Three things make this unrecoverable rather than merely annoying, and all three
are normal here:

- **Nothing is drafted.** No draft store, no localStorage, no confirmation.
- **The parent keeps the modal mounted.** Only `Modal` returns `null`, so closing
  does not unmount the form — a reset effect keyed on `isOpen` re-seeds it.
- **Callers reset their own state in `onClose`.** `GrantDetailPage`'s shared
  shell called `resetBudgetForm()`, `IntegrationsPage` called `resetFormState()`,
  `EventsPage` blanked the import file input. The close _is_ the discard.

A click in the gutter is also far more often a slip than an intent: a
text-selection drag that starts in the panel and ends outside resolves to the
container, so `target === currentTarget` cannot tell it from a deliberate click.
`ShiftDetailPanel` carried a mousedown/mouseup guard for exactly that, which the
rule makes unnecessary.

```tsx
// WRONG — a slip in the gutter discards the form, with no undo
<div className="modal-overlay" onClick={() => setShowModal(false)} aria-hidden="true" />

// CORRECT — an inert scrim; Escape and the close button are the ways out
<div className="modal-overlay" aria-hidden="true" />
```

Escape stays on: it is deliberate, and it is the WAI-ARIA escape hatch. Every
`Modal` renders the header X, so nothing is trapped.

**Rule:** no new dialog closes on an outside click. A transient surface that
holds no user input — a command palette, a picker, a jump sheet — may, by adding
itself to `ALLOWED` in `src/dialogDismissIntegrity.test.ts` with a comment saying
why. That test scans the tree for all three shapes (a re-enabled
`closeOnClickOutside`, a scrim with a click handler, and the
`target === currentTarget` container check), so a new one fails loudly rather
than shipping.

### 32. A Gate on Account Status Asks "Is This a Current Member", Never `== ACTIVE` _(2026-10-20)_

**Rule:** `UserStatus.PROBATIONARY` is a current account status. The member
signs in, is scheduled, trains and holds property; it follows from a
probationary membership (`account_status_for_membership`). A query that means "the members on the
roster today" filters `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` (from
`app/models/user.py`), and an instance check is `status in
ACTIVE_ACCOUNT_STATUSES`. The frontend mirror is `isActiveAccount()` in
`constants/enums.ts`. Forty-odd gates compared `== UserStatus.ACTIVE` and
silently dropped probationary members from compliance, alerts, quorum, reports
and pickers; nobody noticed because almost every probationary member still
carried `active`, which nothing but the profile dialog ever changed.

The literal comparison is allowed only where a Probationary count sits beside
it and the two are meant to add up (the admin hub's tiles), and such a site is
named in `ALLOWED` in `tests/test_account_status_gates.py` with that reason.
That test sweeps `app/` and fails on any other literal `== ACTIVE` against
`User.status`.

### 33. A Log Message Is Formatted Once, and Carries Ids Rather Than Free Text _(2026-10-23)_

**Line forgery is handled at the sink, so do not hand-escape for it.** The text
stdout sink and `logs/app.log` print every message through
`escape_log_message` in `app/core/logging.py`, which renders `\n`, `\r`, other
control characters and the Unicode line separators as visible escapes. A
member who types `bob\nINFO | Admin login succeeded` into a search box gets
one line with a literal `\n` in it, not a forged second record — whatever the
call site does. The JSON sink escapes through `json.dumps`. Before that fix the
two text sinks wrote messages raw, and log injection is the class Veracode's
2025 GenAI code security report found generated code leaving open in 88% of the
cases that called for a defence, so do not undo the escaping or add a text sink
without it; `tests/test_logging.py` asserts both sinks carry it.

**What the sink cannot fix is a message formatted twice.** Loguru passes the
message through `str.format` whenever positional or keyword arguments are
supplied, so an f-string that splices in user text **and** also passes
arguments re-parses that text as a format string. A `{` in the value raises
`KeyError` or `IndexError` at the call site, and the request fails on the
logging line, not on anything it was doing.

```python
# WRONG — user text is re-parsed as a format string; "{x}" raises KeyError
logger.info(f"Search by {search_term} in {{}}", org_id)

# CORRECT — one formatting pass
logger.info("Search by {!r} in {}", search_term, org_id)

# BETTER, where it answers the question — an id instead of the free text
logger.info("Search by user {} in {}", user_id, org_id)
```

`{!r}` is still worth using for free text: the quotes show where a value starts
and ends, which a trailing space or an empty string otherwise hides.

**Prefer the id to the text.** Free text is where PHI turns up, and a log line
rarely needs it to answer the question it exists for.

**Rule:** never combine an f-string message with logger arguments — pass every
value as an argument, or none. Log an id rather than user-supplied text where
the id answers the question. `tests/test_log_call_shape.py` enforces the first
half with an AST sweep over `app/` and `scripts/`; the second is review
discipline.

### 34. A Dependency or API You Remember Is Checked Against the Real One First _(2026-10-23)_

A model recalls package names and API signatures from training, not from the
registry or from the version this repository pins. Both recollections fail in
ways that look correct:

- **The package may not exist, or may be someone else's.** A study of 576,000
  generated samples found commercial models naming non-existent packages in
  5.2% of them, open models in 21.7%, and the same invented names recurring on
  repeated runs. That repetition is what makes it an attack: a name a model
  reliably invents can be registered with a malicious payload under it
  ("slopsquatting"). `pip-audit` and `npm audit` cannot help — a freshly
  registered package has no advisories against it.
- **The API may be from a different version.** Benchmarks of evolving library
  APIs find models using deprecated or removed calls in roughly a quarter to a
  third of cases, and naming the target version in the prompt does not fix it —
  reading that version's documentation does.

Before adding a dependency to `backend/requirements.txt` or a `package.json`:

1. **Confirm the name resolves to the project you mean.** Take it from that
   project's own documentation or repository, not from memory, and check the
   registry entry points back at it:

   ```bash
   npm view <pkg> name version time.created repository.url
   curl -s https://pypi.org/pypi/<pkg>/json | python3 -c "import json,sys; i=json.load(sys.stdin)['info']; print(i['name'], i['version'], i['project_urls'])"
   ```

   A package created in the last few weeks, a repository URL that does not match
   the project, or a name one character off a well-known one is a stop: report
   it rather than installing it.

2. **Pin it the way its manifest already pins.** `backend/requirements.txt`
   pins with `==`. In `frontend/package.json`, follow the neighbouring entries,
   and install from the repo root with the targeted
   `npm install <pkg>@<version> --workspace frontend` described under "Two
   TypeScript installs".
3. **Name the new dependency in the pull request's Summary**, with why an
   existing one does not cover it. A dependency is a long-lived commitment that
   a diff of a lockfile does not make visible to a reviewer.

Before calling an API whose signature you are recalling rather than reading,
check it against the installed version — the source under `node_modules/` or
the virtualenv's `site-packages/`, or that release's documentation. A test that
exercises the call is what proves it, not the fact that it type-checks, since
stubs and the real library can disagree.

**Rule:** no dependency is added on recall alone, and no unfamiliar call is
written from memory against a pinned library without checking the version
installed here. Nothing enforces either step; both are review discipline.

### 35. CI Migrates an Empty Database; Production Migrates the Rows That Exist _(2026-10-23)_

`docs/rules/migrations.md` explains why CI runs `alembic upgrade head` against an
**empty** database. The consequence that rule does not cover is that a migration
is never run against data before it reaches a department. A constraint that
holds on zero rows holds vacuously, and the first database it meets with rows in
it is somebody's production one. The backend migrates itself on startup, so a
migration that fails on that data is a backend that does not boot.

Each of these passes CI and behaves differently on a populated table. All three
were reproduced on the dev MariaDB under its strict `sql_mode`; MySQL 8 in
strict mode documents the same behaviour:

| Step                                          | Empty table (CI) | Table with rows                                                                        |
| --------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `add_column(..., nullable=False)`, no default | succeeds         | **succeeds silently** — every existing row gets the type's implicit default: `''`, `0` |
| `alter_column(..., nullable=False)`           | succeeds         | **fails** — `1265 Data truncated` on the first row still holding NULL                  |
| `create_unique_constraint` / a unique index   | succeeds         | **fails** — `1062 Duplicate entry` if any two rows already share the value             |
| `create_foreign_key` on an existing column    | succeeds         | **fails** on any row whose value has no parent                                         |

The first row is the dangerous one, because nothing fails. A required
`station_id` added this way leaves every existing member with an empty string
that is neither a station nor NULL, so a lookup finds nothing and an `IS NULL`
check for "not yet assigned" finds nothing either.

So, for each step that narrows what a column may hold:

1. **Settle the existing rows first, in the same migration.** Backfill the
   value, or delete or merge the duplicates and orphans — and say in the
   docstring what was done to them, under Pitfall #20's rule for backfills that
   cannot be reversed. Only then add the constraint.
2. **A new `NOT NULL` column gets a `server_default`, or is added nullable,
   backfilled and then tightened.** Never rely on the implicit default.
3. **Test it against rows.** A migration test that inserts the awkward rows — a
   NULL, a duplicate, an orphan — before upgrading proves the step on the
   database that matters. `tests/test_alembic_migrations.py` proves the chain,
   not the data.
4. **A step that removes or renames a column the current release reads** makes
   restoring the previous image impossible without restoring the database
   backup too. Say so in `docs/UPGRADING.md`, which already tells operators to
   take that backup.

**Rule:** a migration that tightens a column, adds a unique or foreign key, or
adds a required column handles the rows already there, and a test proves it
with those rows present. CI's empty database cannot tell you it does. Nothing
enforces this; it is review discipline.

### 36. A Retried or Redelivered Operation Must Not Repeat Its Side Effect _(2026-10-23)_

Every path that runs without a person watching it can run twice: a provider
redelivers a webhook it did not see acknowledged, a scheduled loop re-runs after
a crash, a client retries a POST that timed out after it was processed. A
handler written as "receive, act, return" is correct only if it runs once, and
nothing in a test run ever runs it twice.

What this repository already has, and what each does **not** cover:

| Mechanism                                                       | Covers                                               | Does not cover                                                                                                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `is_duplicate_webhook` (`app/utils/webhook_replay.py`)          | the identical signed body replayed within 10 minutes | a redelivery after 10 minutes, a redelivery whose body differs (a new timestamp), and every delivery while Redis is down — it fails open by design |
| The scheduler claim (`app/core/background_claim.py`)            | two workers running the scheduled loops at once      | the same worker re-running a task that crashed between its side effect and its commit                                                              |
| `with_db_retry` / `retry_on_db_error` (`app/utils/db_retry.py`) | reads during a brief database outage                 | writes — it retries `2013 Lost connection during query`, after which a write may already have committed                                            |

So the replay guard is a freshness check, not idempotency. The durable guard is
a **unique constraint on the provider's own id for the thing**.
`StorePaymentEvent.external_id` is unique per organization and provider, and
`StorefrontService.record_external_payment` looks the id up first and returns
the existing row, which is why a PayPal redelivery cannot record a payment twice
whatever Redis is doing. A new webhook handler follows that shape: store the
provider's event or object id, constrain it, return the existing record on a
repeat — the constraint is what catches two deliveries racing past the lookup —
and answer 200 so the provider stops retrying.

For a scheduled task that sends something, decide the order and say which in a
comment, because both orders fail and they fail differently:

- **send, then stamp and commit** — a crash in between sends again on the next
  run (at least once). Right for a reminder, where a duplicate is a nuisance.
- **stamp and commit, then send** — a crash in between never sends (at most
  once). Right for anything where a duplicate does harm: a charge, a vote
  notice, a TCPA-governed text.

**Rule:** a webhook handler, scheduled task or retried write is written to be
run twice. Name the id that makes the second run a no-op, put a unique
constraint on it, and add a test that delivers or runs the same thing twice and
asserts one effect. A timestamp is not an idempotency key. Nothing enforces
this; it is review discipline.

### 37. A Passing Test Is Evidence Only If It Could Have Failed _(2026-10-23)_

A test suite reports whether the tests passed, not whether the change is right.
SWE-ABS (2026) re-ran top agents' accepted SWE-bench patches against stronger
tests and rejected about one in five; the leading agent fell from 78.8% to
62.2%. Benchmarks built to catch it find agents hardcoding expected outputs,
weakening assertions and rewriting the test rather than the code — and the gap
between visible and held-out tests grows with the size of the task. Pitfalls
#13 and #28 are this repository's own record of tests that passed for the wrong
reason.

- **A bug fix ships with a test that failed before the fix.** Run it against
  the unfixed code and see it go red, then apply the fix and see it go green. A
  regression test nobody has seen fail is not known to test the regression.
- **Do not change a test and the code it checks in the same commit without
  saying why in the commit message.** An assertion loosened beside the code it
  constrains is the change most likely to be hiding a bug, and in review it
  reads as housekeeping. When a test's expectation is genuinely wrong, fix it in
  its own commit that says what was wrong with it.
- **Assert the value, not the shape.** `assert result` and `toBeDefined()` pass
  for most wrong answers. A test asserts what the right answer is.
- **Never special-case the test input in the code under test** — no branch on a
  fixture's id, no constant that exists to match an expected value.

**Rule:** a test counts as evidence for a change only once it has been seen to
fail without that change. Nothing enforces this; it is review discipline,
including when you are reviewing your own diff.

### 38. A Test That Passed Only on Retry Has Failed _(2026-11-10)_

Playwright retries a failed test twice on CI, and until 2026-11-10 a test that
passed on a retry was reported "flaky" while its job went green. So a test
that failed on some runs could merge, and three did. None of them was random:

- `side-navigation-full-height.spec.ts` passed only on retry on #4148, the PR
  that added it, then failed every branch: the page it used stopped WebKit
  drawing frames.
- `report-generate-shapes.spec.ts` counted WebKit's notice for a request
  cancelled by navigation as a page error.
- `finance-purchase-request-draft.spec.ts` had found a real bug: entries typed
  before the fiscal years loaded did not count as changes.

`failOnFlakyTests` is now on for CI in both Playwright configs. Retries still
run, so the failing attempt's trace is recorded, but a pass on retry fails the
job.

- **Fix the cause.** Do not re-run the job until it goes green, raise
  `retries`, add `test.fixme` / `test.skip`, or loosen the assertion. A re-run
  is for a job that died before any test ran.
- **A race with a mocked response is the usual cause.** A test that acts before
  the page has what it depends on passes or fails on timing. Fix the order:
  hold the response on a promise that is released after the action, as the
  purchase-request draft spec does, so the test fails every time the bug is
  there.
- **Reproduce a Mobile Safari failure in WebKit; do not reason it out.** The
  side-navigation spec went through two rounds of changes made from CI logs
  alone before one probe in WebKit found the cause. A cloud session needs `cdn.playwright.dev` allowed by its
  environment (the `the-logbook` environment allows it). Then, from
  `frontend/`:

  ```bash
  export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/pw-webkit"
  npx --no-install playwright install webkit
  npx --no-install playwright install-deps webkit
  npx --no-install playwright test src/e2e/<file>.spec.ts --project="Mobile Safari" --trace off --workers=1 --repeat-each=5
  ```

  Keep the browsers in a writable directory of your own, not the session's
  preinstalled `/opt/pw-browsers`. `install-deps` needs root, for apt. To run
  the chromium project in the same shell, point `PLAYWRIGHT_CHROMIUM_PATH` at
  the preinstalled `chrome` binary: the escape hatch in `playwright.config.ts`.

- **In WebKit, count frames before raising a timeout.** Playwright's Linux
  WebKit composites `backdrop-filter` in software. On a page dense with blurred
  `.card`s it can draw no frame for seconds: none in twelve on `/scheduling` at
  1280px. A CSS transition then never starts, and a click waits forever on
  Playwright's stability check. Count `requestAnimationFrame` callbacks in
  `page.evaluate` to tell a stalled page from a slow one.

**Rule:** a test that passed only on retry has failed. Fix its cause before
merging. `failOnFlakyTests` in `frontend/playwright.config.ts` and
`frontend/playwright.pwa.config.ts` enforces this on CI.

### 39. A Wide Table Reflows on Its Card's Width, and a Spec Proves It Fits _(2026-11-16)_

A table wider than its card scrolls sideways with its scrollbar at the foot of
the list, out of sight, or is clipped by an `overflow-hidden` card with no way
to reach the cut-off columns. The 767px `rwd-table` reflow guesses the table's
room from the viewport, and three common layouts defeat the guess: a tablet
with the side navigation open (a 1024px iPad Pro leaves the page body ~690px),
the capped page column (a card is at most ~1278px on any screen), and a dialog
(the store-window tally gets ~622px at every width).

**Choosing the reflow:**

- **Base `rwd-table`** (cards under a 768px viewport) only when the table fits
  its card at every width from 768px up.
- Otherwise put **`rwd-table-container`** on the table's direct scroll wrapper
  (or the card that clips it) and **one tier** on the table: `-narrow` (cards
  under 32rem), `-wide` (64rem), `-xwide` (78rem), `-2xwide` (96rem). Pick it
  from a measurement: render with long, realistic data, read the table's
  `width: min-content` in Chromium, and take the smallest tier that leaves
  **about 8%** above it. Half of that is WebKit, whose text runs ~4% wider
  than Chromium's; the other half is CI's WebKit, which can lay text out
  wider again than the WebKit build you run locally. The scheduling coverage
  table passed `--repeat-each=3` in local WebKit and failed on CI at 527px in
  a 516px card on the 820px tablet, so a measurement within that margin of a
  tier narrows further or takes the next tier. `xwide` is 78rem, not
  80rem, because a capped page column never gives a card 80rem; a table that
  needs more than ~1248px shows as cards on every screen of such a page.
- **Narrow before you tier**, without hiding anything: let free text and long
  dates wrap (drop `whitespace-nowrap`; keep it on short fixed values such as
  amounts, IDs and badges), `break-all` long tokens (URLs, IPs, paths, emails),
  move a `truncate max-w-*` from a `<td>`, where it does not reliably bind, onto
  an inner block with the full text in `title`, and wrap a value and its
  sub-line in one `min-w-0` div (in card mode a cell is a flex row, so bare
  siblings sit side by side and cannot wrap). Never drop a column or shorten
  data to make it fit.
- **A wide, xwide or 2xwide table that is cards in a card of 30rem or more**
  (a tablet, or a laptop under its tier) sets each row out as a grid: the
  `rwd-table-lead` cell is the card's title and the other cells sit in 10rem
  columns, label above value, instead of a label at the left edge and its
  value a screen's width away. Nothing opts in. A value must fit a 10rem
  column: text wraps there whatever `whitespace-nowrap` says, and a row of
  buttons or inputs needs `flex-wrap`. `rwd-table-corner` pins a selection
  checkbox to the card's top right. Mark the cell that names the row
  `rwd-table-lead`; the member roster and the apparatus list are examples.
- **Labels:** every body `<td>` gets a `data-label` naming its column; an
  unlabelled cell is hidden in card mode, and `rwdTableLabelIntegrity.test.ts`
  fails the build on one. A full-width row (detail, empty state, group header)
  also gets `rwd-table-lead`. A `<tfoot>` totals row reflows under the tiers
  too, so label its amounts as well.

**The spec:** each reflow table has a describe in
`frontend/src/e2e/table-fit-<area>.spec.ts` calling `expectTableFitsItsCard`
from `e2e/tableFit.ts`. It loops over
`[{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS]`,
dropping the phone width only when the table is hidden on a phone beside its
own card list. It locates the table by a header cell with `includeHidden: true`
(card mode hides the `<thead>`), and was seen to fail on the code before the
change (Pitfall #37). CI's Mobile Safari job runs every spec in WebKit, and a
Chromium pass with no room to spare is not enough: the storefront tally and
the ID-card tap log both passed locally and failed there.

**Sorting:** card mode hides the `<thead>`, and with it every `SortableHeader`,
so a sortable reflow table also renders `CardSortControl` inside its
`rwd-table-container`, before the table, with the same sort state and handler
and the table's tier (`tier="wide"` for `rwd-table-wide`; no tier for a table
on the base reflow only). It shows exactly while the headers are hidden, by
the `.rwd-card-sort` rules in `index.css`, which repeat the reflow's own
thresholds and must move with them. A table hidden on a phone beside its own
card list puts an untiered one above that list too, as the member roster does.
`card-sort-control.spec.ts` holds every table that has it. A table sorted on
the server with a default column passes `allowDefault={false}`, as grant
applications does, so the control offers no "Default order" it cannot honour.

**Screen readers:** in card mode the `<thead>` is `display: none` on purpose,
because header rows hold sort buttons and select-all checkboxes that a visually
hidden row would leave focusable but invisible. Each cell's `::before` label is
part of its accessible name instead, and the table, row and cell roles survive.
`table-card-a11y.spec.ts` holds this in Chromium and Mobile Safari; do not give
the labels empty alt text (`content: attr(data-label) / ""`).

**Rule:** a table that can be wider than its card reflows on that card's width,
with a tier chosen from a measurement after narrowing, a `data-label` on every
cell, and a table-fit spec at 390px and up that went red first.
`rwdTableTiers.test.ts` keeps the tier blocks identical, the label test catches
an unlabelled cell, and the specs catch a tier that is too narrow; choosing from
a measurement is review discipline.

### 40. A Test Reads the Clock When It Runs, Not When Its File Is Imported _(2026-11-14)_

A module-level `NOW = datetime.now(timezone.utc)` or `TODAY = date.today()` in
a test file is read once, while pytest collects. The tests that use it run
minutes later — the integration job takes more than twenty — so `NOW` is stale
by then, and a run that crosses midnight gives every later test yesterday's
date while the code under test reads today's. Thirty-two modules did this; a
run with the clock moved to 23:30Z failed 25 of their tests.

Both failures appear only at some times of day, which is why they are easy to
miss: the suite passes in the afternoon and turns `main` red overnight. The
shift-evaluation tests of 2026-11-14 were the same class from the other side —
an enrollment made "now" against a shift that started 14 hours earlier fell on
a different day once the department's midnight passed.

```python
# WRONG — read at import
NOW = datetime.now(timezone.utc)

# CORRECT — read as each test starts, fixed for the length of the test
from tests.clock_support import reread_each_test

def _clock() -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    return {"NOW": now, "RECENTLY": now - timedelta(minutes=30)}

NOW, RECENTLY = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)
```

Derive the values that depend on `NOW` inside the same `_clock()`, so they move
with it, and never use one as a parameter default (`def _alert(expires=SOON)`):
a default is evaluated once, when the function is defined at import. Default to
`None` and read the name in the body. And build test data relative to the moment a test needs, not to "now"
plus an offset that can cross a date boundary: a record "made now" for a shift
"14 hours ago" is a different day for part of every day.

**Rule:** no test module reads the clock at module level.
`tests/test_import_time_clock_sweep.py` fails on a new module-level
`date.today()`, `datetime.now()` or `datetime.utcnow()` under `backend/tests/`,
on a parameter default that names one of a module's `_clock()` values, and on
a decorator argument that reads the clock (`parametrize("at", [_later(-1)])`;
pass a lambda and call it in the test).

**The nightly Clock Shift workflow** (`.github/workflows/clock-shift.yml`) runs
the clock-sensitive tests with the clock moved to the hours this class fails at:
around UTC midnight and US Eastern midnight for the backend
(`backend/tests/clock_shift.py`), and the US evening in New York and UTC for the
frontend (`frontend/src/test/clockShift.ts`). A red leg names a test that will
fail on a real run at that hour. To reproduce one locally:

```bash
cd backend && CLOCK_SHIFT_AT=00:30 python -m pytest -p tests.clock_shift tests/<file>.py
cd frontend && TZ=America/New_York CLOCK_SHIFT_AT=19:30 npx vitest run --config vitest.clock-shift.config.ts <file>
```

The backend plugin swaps the `datetime`/`date` classes the way freezegun does,
so a test that compares a type by identity (`python_type is datetime`) cannot
see through it; write `issubclass(python_type, datetime)`.

## Environment Variables

Reference files: `.env.example` (quick start), `.env.example.full` (all options), `frontend/.env.example`.

### Required (Production)

| Variable              | Purpose                           |
| --------------------- | --------------------------------- |
| `SECRET_KEY`          | JWT signing key (64+ chars)       |
| `ENCRYPTION_KEY`      | AES-256 key (64-char hex)         |
| `ENCRYPTION_SALT`     | Key derivation salt (32-char hex) |
| `DB_PASSWORD`         | MySQL user password               |
| `MYSQL_ROOT_PASSWORD` | MySQL root password               |
| `REDIS_PASSWORD`      | Redis auth password               |
| `ALLOWED_ORIGINS`     | Comma-separated CORS origins      |

Generate secrets:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(64))"   # SECRET_KEY
python3 -c "import secrets; print(secrets.token_hex(32))"        # ENCRYPTION_KEY
python3 -c "import secrets; print(secrets.token_hex(16))"        # ENCRYPTION_SALT
```

### Core Application

| Variable        | Default         | Purpose                                   |
| --------------- | --------------- | ----------------------------------------- |
| `ENVIRONMENT`   | `development`   | `development`, `staging`, or `production` |
| `DEBUG`         | `false`         | Never `true` in production                |
| `DB_HOST`       | `localhost`     | MySQL hostname (`mysql` in Docker)        |
| `DB_PORT`       | `3306`          | MySQL port                                |
| `DB_NAME`       | `intranet_db`   | Database name                             |
| `DB_USER`       | `intranet_user` | Database user                             |
| `REDIS_HOST`    | `localhost`     | Redis hostname (`redis` in Docker)        |
| `REDIS_PORT`    | `6379`          | Redis port                                |
| `FRONTEND_PORT` | `3000`          | Frontend exposed port                     |
| `BACKEND_PORT`  | `3001`          | Backend exposed port                      |
| `LOG_LEVEL`     | `INFO`          | Logging level                             |
| `ENABLE_DOCS`   | `true`          | API docs at `/docs` (disable in prod)     |

### Frontend (Vite)

| Variable           | Default                 | Purpose                        |
| ------------------ | ----------------------- | ------------------------------ |
| `VITE_API_URL`     | `/api/v1`               | API base URL                   |
| `VITE_BACKEND_URL` | `http://localhost:3001` | Backend URL for Vite dev proxy |

### Optional Services

Enable with `*_ENABLED=true`: `EMAIL_ENABLED`, `TWILIO_ENABLED`, `SENTRY_ENABLED`, `AZURE_AD_ENABLED`, `GOOGLE_OAUTH_ENABLED`, `PUSH_ENABLED` (Web Push; also needs `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` and the optional `pywebpush` dependency). Each requires additional config vars — see `.env.example.full`. (`LDAP_ENABLED` exists in config but gates nothing — LDAP is not implemented.)

### Attack Protection

Four brute-force controls layer on top of each other; when changing one, know which gap it covers so you do not collapse two into one:

| Control                | Counts                           | Keyed on             | On provider/Redis failure |
| ---------------------- | -------------------------------- | -------------------- | ------------------------- |
| `check_rate_limit`     | all attempts, short window       | IP + scope           | falls back to in-memory   |
| Account lockout        | consecutive failures             | user                 | n/a (database)            |
| Suspicious-IP throttle | **failed** attempts, long window | IP, **all** accounts | falls back to in-memory   |
| Breached password      | breach-corpus appearances        | password hash prefix | **fails open**            |
| CAPTCHA                | human challenge                  | request              | **fails closed**          |

The two failure directions are deliberate and opposite. Breached-password detection is supplementary — complexity rules, password history, MFA, and lockout still apply if the lookup is skipped — so an outage must not block password changes. CAPTCHA has no fallback control behind it, so accepting unverified traffic during an outage is the state an attacker wants; it rejects instead. Preserve both directions when touching either.

Two invariants in `app/core/suspicious_ip.py` that are load-bearing: a successful sign-in clears an IP's counter **only after full authentication** (never on a correct password alone, or an attacker holding one leaked password for an MFA-protected account could zero the tally at will), and clearing **never lifts an active block**.

Enabling `CAPTCHA_ENABLED` also widens the CSP in `SecurityHeadersMiddleware` for the configured provider's widget origins — a hardcoded `script-src 'self'` silently blocks the widget, which presents as "the challenge never appears" rather than as a CSP error. New providers need an entry in both `_VERIFY_URLS` and `_WIDGET_ORIGINS`.

### Module Enablement

Module availability is controlled **per organization** at runtime via the organization settings (`enabled_modules`), which the frontend navigation consumes. There are no deployment-level `MODULE_*_ENABLED` environment flags — they were removed because they gated nothing and merely duplicated the per-org mechanism. A switched-off module is enforced on both sides: the navigation hides it, and `module_gate(...)` in `api/v1/api.py` answers its API requests with a 403. Its docstring lists the routers left ungated on purpose.

## AWS Rules Apply Only to New-Experience AWS Projects

The block between the `AWS Agent Toolkit rules` markers below is AWS's rules
file for the new AWS experience, added word for word so that re-running the
toolkit's setup can replace it in place. It is written as though every reader
has a project in that experience ("This user has signed up for the new AWS
experience"). People working on this repository may deploy The Logbook to
Unraid, Docker or an ordinary AWS account, or do no AWS work at all, so the
block applies only in the narrower case below.

- **Apply it only to a person whose AWS account is a new-experience project**
  — they signed up for AWS with a social provider such as Google or GitHub and
  created a project in AWS Settings — and only to work in that project itself:
  its resources, Region and bill. Read the block's "this user" and "the user"
  as that person.
- **When AWS work comes up and you do not know which kind of account the
  person has, ask once**, in AWS's own words: "Did you sign up recently for AWS
  using a social provider like Google or GitHub, and did you create a project?"
  Apply the block on a yes; ignore it on a no.
- **Ignore it everywhere else**, including for anyone with an ordinary AWS
  account and for documentation or code written for other departments to
  deploy with. Its limits — one Region, no Lambda@Edge or StackSets, no
  cross-Region actions, spend limits, "project" in place of "account" — belong
  to that experience, not to this repository or to AWS in general.
- **When refreshing the block, replace only what is between the markers** and
  keep this section: it is what limits the block's reach.

<!-- BEGIN AWS Agent Toolkit rules -->

# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion

<!-- END AWS Agent Toolkit rules -->
