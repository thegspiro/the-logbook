# Security Review — Feature 33: Core Infrastructure (pass 18)

**Prefix:** `CI18` · **Iteration:** 33 · **Reviewed:** 2026-12-04 · **PR:** (recorded after open)

**0 fixed this pass, 0 new findings.** All three declared scope files are
byte-identical to pass 17's merge baseline. 567 commits landed on `main`
between pass 17's merge and this pass's start; none of them touched
`security_middleware.py`, `database.py` or `config.py`.

**Backend:** `app/core/security_middleware.py` (1987 lines, byte-identical to
pass 17), `app/core/config.py` (1725 lines, byte-identical to pass 17),
`app/core/database.py` (293 lines, byte-identical to pass 17).
**Frontend:** none — no frontend file in this feature's scope changed.
**Migrations:** none added by this feature's scope files.

## Step 0 — collision check and freshness

Re-ran `gh api repos/thegspiro/the-logbook/pulls?state=open` fresh at the
start of this pass: 0 open PRs. `git fetch origin main` then confirmed
`origin/main` at `18e2f793` — PR #4910 (Feature 32, Locations & kiosk, pass 17) and PR #4911 (Feature 27, Integrations, pass 17 — a separate rotation
slot, merged within the same few minutes by the repository owner) both
merged. `docs/security-review/PROGRESS.md`'s feature table on that fresh
`origin/main` reads row 32 → `✅`, row 33 (Core infrastructure) → `⬜`, row 34
(Frontend shared) → `⬜` — confirming row 33 as the next pending row with the
declared scope (`core/security_middleware.py`, `core/database.py`,
`core/config.py`) matching the three files reviewed below. The local working
tree's `HEAD` already matched this fetched `origin/main` exactly
(`18e2f793`), so no rebase was needed before branching.

---

## Scope

Pass 17's merge is `9137f8c0` (PR #4835,
`docs/security-review/CI17-33-core-infra.md`). A path-scoped diff against
this feature's three declared scope files, run fresh against the freshly
fetched `origin/main` (567 commits since pass 17):

```
git diff 9137f8c0..origin/main --stat -- \
  backend/app/core/security_middleware.py backend/app/core/database.py \
  backend/app/core/config.py
```

— all three files are byte-identical (empty diff; `git log
9137f8c0..origin/main -- <these three paths>` returns 0 commits).
`security_middleware.py` is 1987 lines, `config.py` is 1725 lines,
`database.py` is 293 lines — identical line counts to pass 17, confirmed by
`wc -l` rather than inferred from the diff alone — and each was read in
full and re-verified against the specific mechanisms below, not merely
diffed.

Adjacent files this feature's prior passes have tracked for context, checked
for drift even though they sit outside the three declared scope files:
`app/core/cache.py`, `app/core/websocket_manager.py`, `app/core/security.py`
(MFA/crypto) and `app/core/captcha.py` — all four are also byte-identical to
pass 17 (`git diff 9137f8c0..origin/main` over each, 0 lines). No
re-derivation of their already-settled findings was needed.

### Why zero diff here is not itself suspicious

567 commits is substantial churn for the repository as a whole in this
window (two other rotation PRs — #4910 and #4911 — merged in the minutes
immediately before this pass started), but none of that work has reason to
touch process-wide middleware, the DB engine/session factory, or the
settings schema — those are exactly the kind of foundational file a feature
branch should _not_ need to edit, and the absence of any edit here across
more than 550 unrelated commits (the fourth consecutive zero-diff pass: 15,
16, 17, now 18) is itself a weak positive signal that the module boundary is
holding.

## Re-verification of mechanisms this pass checked directly

Per the task's specific instruction to pay special attention to pure-ASGI
middleware, CORS/CSP, connection pooling, session lifecycle, and secret
handling, each was independently re-confirmed against the current file
content (not merely inferred from "no diff since pass 17"):

- **Pure ASGI, never `BaseHTTPMiddleware`** (CLAUDE.md Pitfall #4) —
  `grep -n "async def __call__" app/core/security_middleware.py` finds
  exactly five matches, one per middleware class
  (`RequestSizeLimitMiddleware:767`, `SecurityHeadersMiddleware:895`,
  `IPBlockingMiddleware:1498`, `IPLoggingMiddleware:1675`,
  `SecurityMonitoringMiddleware:1847`), each `async def __call__(self, scope:
Scope, receive: Receive, send: Send) -> None` — identical line numbers to
  pass 17. `grep -rn "BaseHTTPMiddleware" backend/app --include="*.py"`
  (excluding `__pycache__`) finds only the module-level disclaiming comment
  (line 19), four docstring mentions explaining _why_ it is avoided (lines
  821-822, 1461, 1668, 1773), and one additional docstring reference in
  `app/mcp/transport.py` (a file outside this feature's scope, also
  explaining its own avoidance of `BaseHTTPMiddleware` for the same reason)
  — no import, anywhere in the backend, confirmed repo-wide.
- **CORS does not allow `*` with credentials, and origins come from config,
  not a hardcoded value** — `Settings.ALLOWED_ORIGINS` (`config.py:1130`) is
  a config field, parsed from a comma-separated string or list by
  `field_validator` (line 1151); `validate_cors_config()` (line 935)
  explicitly checks `"*" in origins` and reports it `CRITICAL:
ALLOWED_ORIGINS contains wildcard '*'` — re-read directly at the current
  line numbers, not assumed unchanged.
- **`DEBUG`/`ENABLE_DOCS` default safely** — `DEBUG: bool = False`
  (line 165), `ENABLE_DOCS: bool = True` (line 1687) — both re-read at the
  same lines as pass 17 and still escalated to boot-blocking `CRITICAL`
  warnings in production/staging (unchanged logic, confirmed by the earlier
  byte-diff).
- **Secrets never reach a log line, traceback, or `/docs` schema example** —
  `Settings.__repr__`/`__str__` (lines 1694-1713) mask `DB_PASSWORD`,
  `SECRET_KEY`, `ENCRYPTION_KEY`, `REDIS_PASSWORD` as `'****'`. No `grep` hit
  for a secret field being read inside an f-string passed to `logger.*`
  anywhere in `config.py`.
- **Connection pooling is bounded** — `create_async_engine`
  (`database.py:125`) passes `pool_size=settings.DB_POOL_MAX` and
  `max_overflow=settings.DB_POOL_MAX * 2`, `pool_recycle=3600`, and
  `pool_pre_ping=True` — re-read directly at the same lines, a fixed
  ceiling, not unbounded growth.
- **Sessions are rolled back on error and always closed** —
  `DatabaseManager.get_session` (`database.py:235-255`): `yield session`
  then `await session.commit()` inside `try`; `except Exception: await
session.rollback(); raise`; `finally: await session.close()` — re-read in
  full, unchanged from pass 17.
- **No raw SQL string interpolation in session/engine setup** —
  `grep -n '\.execute(f"' app/core/database.py app/core/config.py
app/core/security_middleware.py` finds zero matches across all three
  files; the only `.execute()`-shaped calls in this scope are SQLAlchemy ORM
  query objects.
- **CAPTCHA widget origins are wired into CSP only for the configured
  provider, and the two registries are consistent** — `captcha.py:43-57`:
  `_VERIFY_URLS` and `_WIDGET_ORIGINS` declare the identical key set
  (`turnstile`, `hcaptcha`, `recaptcha`); `get_widget_origins()` (line 83)
  returns `[]` via `.get(..., [])` if that ever drifted, failing closed to
  "no CSP widening" rather than raising — re-read directly, not inferred.
- **`RateLimiter`'s in-memory fallback stays bounded under Pitfall #9** —
  unchanged from pass 17: `_MAX_KEYS = 10_000` (line 61), `_MAX_LOCKOUTS =
10_000` (line 70), `_MAX_SATURATION_SCOPES = 1_000` (line 95), re-grepped
  fresh at the same line numbers.
- **The four brute-force controls still match CLAUDE.md's documented
  fail-open/fail-closed table** — `check_rate_limit` and the suspicious-IP
  throttle both fall back to in-memory tracking when Redis is unreachable
  (fail open, as documented); CAPTCHA (unchanged) explicitly rejects the
  submission when the provider is unreachable (fail closed, as documented).
  No drift from the table.

## Verified good ✅

- **The export monitoring registry is exhaustive in both directions,
  machine-checked** —
  `test_every_non_parameterized_export_route_is_covered` and
  `test_every_parameterized_export_route_is_matched`
  (`test_security_middleware.py`) walk the real OpenAPI schema and fail on a
  route the registry misses or a stale entry naming a route that no longer
  exists. Both green (part of the 690 passed below); no new export route
  landed anywhere in the 567-commit window that this test did not already
  catch, since `security_middleware.py` has zero diff and CI on `main` has
  stayed green through that window.
- **Pure ASGI confirmed repo-wide** (Pitfall #4) — see "Re-verification of
  mechanisms" above; re-grepped fresh, not assumed from the byte-diff alone.
- **CORS/CSP/secret-masking/pool-bounds/session-lifecycle mechanisms** — all
  independently re-read and re-confirmed this pass per the "Re-verification"
  section above; each claim names the exact line and mechanism.
- **`database.py`'s credential handling is unchanged and still correct** —
  byte-identical to pass 17: percent-encoded DSN construction, `DB_PASSWORD`
  scrubbed from exception messages before logging, re-raised `from None`.
- **The Alembic chain for this feature's own tracked files**: none of the
  three scope files define or touch an ORM model or migration — CHECKLIST §7
  is **n/a** for this feature's scope files this pass, as in every prior
  pass.
- **The whole-repo migration chain has a single head** —
  `python3 scripts/validate_migrations.py --strict`: 857 revisions, head
  `f4a8c2e6b9d1`. No fork. Not this feature's doing (none of the three scope
  files define a migration), but re-confirmed rather than assumed, and growth
  is purely additive (857, up from 852 at pass 17).
- **The route-permission registry is current** —
  `python3 scripts/check_route_permissions.py --strict`: 348 routes checked
  (up from 347 at pass 17, purely additive), 0 errors, 0 warnings.

## Re-verification of prior findings

Every item CI17 carried forward is re-checked below by name, per the "report
current status rather than silently dropping it" instruction. None has
changed disposition.

- **Redis/DB TLS `CERT_NONE` without a configured CA, and the cache's lack of
  tenant namespacing** (`cache.py`) — unchanged; `cache.py` has zero diff
  since pass 17 (confirmed above). Remains **owner-accepted** per
  `docs/KNOWN_LIMITATIONS.md`'s "Core infra: fail-open TLS/image handling +
  latent cache isolation gaps" entry (re-read in full this pass; items (3)
  Redis `CERT_NONE` without a CA and (4) the cache's lack of tenant
  namespacing remain explicitly accepted as-is, with no new edit to that
  entry since pass 17). No re-flag.
- **`optimize_image` fail-open on a decompression bomb / processing error** —
  outside this feature's three declared scope files; same
  `KNOWN_LIMITATIONS` entry already marks item (2) as resolved. Not
  re-opened as a new finding of this pass.
- **WebSocket `accept()` precedes auth** (`websocket_manager.py`) — outside
  this feature's current declared scope; zero diff since pass 17 (confirmed
  above). Not re-reviewed in depth, consistent with every prior pass's
  scope-boundary note.
- **MFA recovery codes are 80-bit, salted via Fernet-at-rest encryption**
  (`docs/module-audit/core-infra.md` CI-10) — outside this feature's three
  declared scope files, zero diff since pass 17 confirmed above. Not
  re-flagged.
- **S3/MinIO endpoint allowlist, operator-only** (closed CI13) — unchanged.
  No re-flag.
- **Sign-in limits counted per account at an address** (closed CI13) —
  unchanged; `rate_limit_login()`'s shape is byte-identical. No re-flag.
- **Migration-chain fork (CI14, flagged, resolved at CI15)** — remains
  resolved; single head re-confirmed above with a fresh revision count (857,
  up from 852 at pass 17 — purely additive growth, no new fork).

No historical finding's disposition changed this pass.

## Encountered, not fixed

None this pass.

## Findings

None new this pass. All three declared scope files are byte-identical to
pass 17's merge, and every mechanism this task briefing specifically asked
to be re-checked (pure-ASGI middleware, CORS/CSP including CAPTCHA widget
origins, secret handling, connection-pool bounds, session rollback/close,
the documented fail-open/fail-closed table) was independently re-verified
against the current file content and found consistent with both the
CLAUDE.md documentation and every prior pass's conclusion.

## Schema & migration notes

No schema change in any of this feature's tracked files. The whole-repo
migration chain has a single head (857 revisions, `f4a8c2e6b9d1`) — not this
feature's doing, but relevant context for CHECKLIST §7.

## Guard tests added

None — no new class of defect was found to guard against. The invariants
this pass re-verified are already held by existing, previously-added tests
(`test_security_middleware.py`'s export-coverage tests, `test_tls_setup.py`,
`test_login_rate_limit_per_account.py`, and the rest of the feature-scoped
suite below), none of which needed a new assertion this pass.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Result                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`/usr/bin/python3`, flake8 7.4.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/` (black 26.10.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ clean, 3678 files unchanged                            |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ 857 revisions, single head `f4a8c2e6b9d1`              |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ 348 routes checked, 0 errors, 0 warnings               |
| Feature-scoped tests (`test_security_middleware.py`, `test_core_infra_boot_checks.py`, `test_database_manager.py`, `test_database_url_encoding.py`, `test_tls_setup.py`, `test_session_limits.py`, `test_mfa_policy.py`, `test_s3_storage.py`, `test_s3_endpoint_allowlist.py`, `test_openapi_contract.py`, `test_config_retired_settings.py`, `test_compose_settings_passthrough.py`, `test_startup_diagnostics.py`, `test_passkeys.py`, `test_rotate_email_fingerprints.py`, `test_email_fingerprint.py`, `test_encrypt_email_migration.py`, `test_encryption_registry_coverage.py`, `test_login_rate_limit_per_account.py`, `test_stepup_throttle.py`, `test_tls_required_config.py`) | ✅ 690 passed, 1 pre-existing environment-only skip       |
| Cross-cutting guard tests (`test_like_escaping.py`, `test_csv_writer_sweep.py`, `test_database_schema.py`, `test_org_scoping_ratchet.py`, `test_capacity_locking.py`, `test_endpoint_auth_coverage.py`, `test_api_cache_pii_exclusions.py`, `test_migration_create_all_tables.py`, `test_baseline_member_grants.py`, `test_alembic_migrations.py`, `test_account_status_gates.py`)                                                                                                                                                                                                                                                                                                       | ✅ 258 passed                                             |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅ clean (n/a to this feature — no frontend scope change) |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅ clean (n/a to this feature — no frontend scope change) |

**Gate disposition**: every check is clean. No red row to escalate.

**Environment note**: `/usr/bin/python3` (3.13.18) is the interpreter with
`pytest` installed and was used for all backend test runs. `flake8`/`black`/
`isort` were explicitly reinstalled this pass at the exact CI-pinned
versions (`flake8==7.4.1`, `black==26.10.1`, `isort==9.0.2`,
`flake8-pytest-style==2.2.0`, per `.github/workflows/ci.yml`'s Backend Lint
job) rather than trusting whatever was already on `PATH` — the session's
pre-existing `black` resolved to `26.5.1` (a different, older build than the
one `requirements.txt`/CI actually pin), which CLAUDE.md's own documented
history (the 2026-10-25 `black` drift incident, noted in `ci.yml`'s
comments) flags as exactly the kind of silent version mismatch that can make
a local "clean" result disagree with CI's. Re-pinning to `26.10.1` and
re-running confirmed the same clean result, so no formatting drift was
actually masked here, but the correction is recorded since it is the kind of
thing a future pass should not have to rediscover.
