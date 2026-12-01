# Security Review — Feature 33: Core Infrastructure (pass 17)

**Prefix:** `CI17` · **Iteration:** 33 · **Reviewed:** 2026-11-30 · **PR:** (recorded after open)

**0 fixed this pass, 0 new findings.** All three declared scope files are
byte-identical to pass 16's merge baseline. 539 commits landed on `main`
between pass 16's merge and this pass's start; none of them touched
`security_middleware.py`, `database.py` or `config.py`.

**Backend:** `app/core/security_middleware.py` (1987 lines, byte-identical to
pass 16), `app/core/config.py` (1725 lines, byte-identical to pass 16),
`app/core/database.py` (293 lines, byte-identical to pass 16).
**Frontend:** none — no frontend file in this feature's scope changed.
**Migrations:** none added by this feature's scope files.

## Step 0 — collision check and freshness

Per the task briefing, Step 0 (checking for an open security-review PR) and
Step 1 (picking the next feature) were already completed by the prior turn of
this same session: a fresh GitHub check found no open security-review PR, PR
#4831 (Feature 32, Locations & kiosk, pass 16) was confirmed merged, and row 33
(Core infrastructure) — the next `⬜` row — was marked 🔄 and committed as
`15f88fc3b0` on `claude/friendly-babbage-ngodrj` before this review began. This
pass re-confirmed that state directly rather than trusting it: `origin/main`
HEAD is `fcb6839cb6` (the #4831 merge commit), `list_pull_requests`-equivalent
(`gh api repos/thegspiro/the-logbook/pulls?state=open`) was re-run and returned
0 open PRs against this repo's security-review branches, and
`docs/security-review/PROGRESS.md` row 33 reads `🔄` with the declared scope
(`core/security_middleware.py`, `core/database.py`, `core/config.py`) matching
the three files reviewed below.

---

## Scope

Pass 16's merge is `ce354045be` (PR #4710,
`docs/security-review/CI16-33-core-infra.md`). A path-scoped diff against this
feature's three declared scope files, run fresh against a freshly fetched
`origin/main` (539 commits since pass 16):

```
git diff ce354045be..origin/main --stat -- \
  backend/app/core/security_middleware.py backend/app/core/database.py \
  backend/app/core/config.py
```

— all three files are byte-identical (`git diff` over each individually, 0
lines; `git log ce354045be..origin/main -- <these three paths>` returns 0
commits). `security_middleware.py` is 1987 lines, `config.py` is 1725 lines,
`database.py` is 293 lines, all read and re-verified against the specific
mechanisms this pass checks (below), not merely diffed.

Adjacent files this feature's prior passes have tracked for context, checked
for drift even though they sit outside the three declared scope files:
`app/core/cache.py`, `app/core/websocket_manager.py`, `app/core/security.py`
(MFA/crypto) and `app/core/captcha.py` — all four are also byte-identical to
pass 16 (`git diff ce354045be..origin/main` over each, 0 lines). No
re-derivation of their already-settled findings was needed.

### Why zero diff here is not itself suspicious

539 commits is substantial churn for the repository as a whole in this window
(the rotation's own log shows roughly a dozen other features' passes landing
in that span — Feature 31 pass 16, Feature 32 pass 16, and this feature's own
pass-16 PR among them), but none of that work has reason to touch
process-wide middleware, the DB engine/session factory, or the settings
schema — those are exactly the kind of foundational file a feature branch
should _not_ need to edit, and the absence of any edit here across more than
500 unrelated commits is itself a weak positive signal that the module
boundary is holding (nothing routine is reaching into core config/middleware
to bolt on a one-off change).

## Re-verification of mechanisms this pass checked directly

Per the task's specific instruction to pay special attention to pure-ASGI
middleware, CORS/CSP, connection pooling, session lifecycle, and secret
handling, each was independently re-confirmed against the current file
content (not merely inferred from "no diff since pass 16"):

- **Pure ASGI, never `BaseHTTPMiddleware`** (CLAUDE.md Pitfall #4) —
  `grep -n "async def __call__" app/core/security_middleware.py` finds exactly
  five matches, one per middleware class
  (`RequestSizeLimitMiddleware:767`, `SecurityHeadersMiddleware:895`,
  `IPBlockingMiddleware:1498`, `IPLoggingMiddleware:1675`,
  `SecurityMonitoringMiddleware:1847`), each `async def __call__(self, scope:
Scope, receive: Receive, send: Send) -> None`. `grep -rn
"BaseHTTPMiddleware" backend/app/` (excluding `__pycache__`) finds only the
  module-level disclaiming comment (line 19) and three docstring mentions
  explaining _why_ it is avoided (lines 821-822, 1461, 1668, 1773) — no
  import, anywhere in the backend, confirmed repo-wide and not just in this
  file.
- **CSP/security headers are applied on every response, not bypassed on some
  path** — `SecurityHeadersMiddleware.__call__` (line 895) wraps `send` with
  `send_wrapper` for every `scope["type"] == "http"` request before calling
  `self.app(scope, receive, send_wrapper)`; there is no early-return branch
  that calls the inner app with the unwrapped `send`, so headers are attached
  to every HTTP response the app emits, including error responses, not only
  the success path.
- **CAPTCHA widget origins are wired into CSP only for the configured
  provider, and the two registries are consistent** —
  `security_middleware.py:859` imports `get_widget_origins` from
  `app.core.captcha` (lazily, "because app.core.captcha imports
  get_client_ip from this module" per its own comment, avoiding a circular
  import) and widens `script-src`/`frame-src`/`connect-src` only for that
  provider's origins; `frame-src` is omitted entirely when CAPTCHA is off. In
  `captcha.py`, `_VERIFY_URLS` and `_WIDGET_ORIGINS` (lines 43-57) declare the
  identical key set — `turnstile`, `hcaptcha`, `recaptcha` — so a provider
  reachable through `is_captcha_configured()` always has a widget-origin
  entry; `get_widget_origins()` (line 83) returns `[]` via `.get(..., [])` if
  that ever drifted, failing closed to "no CSP widening" rather than raising.
  A new provider would need an entry in both dicts to do anything — confirmed
  by reading the dict literals directly, not inferred from the comment.
- **CORS does not allow `*` with credentials, and origins come from config,
  not a hardcoded value** — `Settings.ALLOWED_ORIGINS` (`config.py:1130`) is a
  config field (env-overridable, parsed from a comma-separated string or list
  by `field_validator` at line 1151); `validate_cors_config()` (line 928)
  explicitly checks `"*" in origins` and reports it as `CRITICAL: ... insecure
when credentials are enabled` — re-read directly, not assumed unchanged.
  No call site in these three files hardcodes an origin list.
- **`DEBUG`/`ENABLE_DOCS` default safely and a production/staging boot refuses
  an unsafe value** — `DEBUG: bool = False` (line 165), `ENABLE_DOCS: bool =
True` (line 1687, with a comment that production must override it — true by
  default locally, where exposing `/docs` is not a production risk). Both are
  escalated to `CRITICAL` boot-blocking warnings (lines 822-826, 834-839) when
  true and the environment is production/staging — read directly in the same
  method as the TLS `CERT_NONE` checks the CLAUDE.md "Attack Protection" table
  references, confirming the same fail-closed posture applies to both.
- **Secrets never reach a log line, traceback, or `/docs` schema example** —
  `Settings.__repr__`/`__str__` (lines 1694-1713) mask `DB_PASSWORD`,
  `SECRET_KEY`, `ENCRYPTION_KEY`, `REDIS_PASSWORD` as `'****'` and show only
  non-sensitive fields; these are the methods anything that logs or prints the
  settings object (an uncaught exception's traceback included) would call. No
  `grep` hit for a secret field being read inside an f-string passed to
  `logger.*` anywhere in `config.py`.
- **Connection pooling is bounded** — `create_async_engine` (`database.py:125`)
  passes `pool_size=settings.DB_POOL_MAX` (default `10`, `config.py:184`) and
  `max_overflow=settings.DB_POOL_MAX * 2` (so 30 total connections at the
  default), `pool_recycle=3600` (an hour) and `pool_pre_ping=True` — a fixed
  ceiling, not unbounded growth (Pitfall #9's concern, applied to the
  connection pool rather than an in-memory dict).
- **Sessions are rolled back on error and always closed** —
  `DatabaseManager.get_session` (`database.py:235-255`): `yield session` then
  `await session.commit()` inside `try`; `except Exception: await
session.rollback(); raise`; `finally: await session.close()` — a failure
  mid-request rolls back rather than leaving an open transaction, and the
  session is closed on every path including the exception path.
- **No raw SQL string interpolation in session/engine setup** —
  `grep -n '\.execute(f"' app/core/database.py app/core/config.py
app/core/security_middleware.py` (and a broader `\.execute(f'` / string
  `% `-formatted check) finds zero matches across all three files; the only
  `.execute()`-shaped calls in this scope are SQLAlchemy ORM query objects.
- **`RateLimiter`'s in-memory fallback stays bounded under Pitfall #9** —
  unchanged from pass 16: `_MAX_KEYS = 10_000` (line 61), `_MAX_LOCKOUTS =
10_000` (line 70), `_MAX_SATURATION_SCOPES = 1_000` (line 95), enforced at
  `_sweep()` and at insertion (same line numbers as pass 16's own citation,
  re-grepped fresh rather than assumed).
- **`get_client_ip()` is still not spoofable** — `TRUSTED_PROXY_IPS` empty by
  default, forwarded headers trusted only from a configured peer,
  byte-identical to pass 16.
- **The four brute-force controls still match CLAUDE.md's documented
  fail-open/fail-closed table** — re-cross-checked against the current
  `security_middleware.py`/`config.py` rather than assumed: `check_rate_limit`
  and the suspicious-IP throttle both fall back to in-memory tracking (not a
  hard failure) when Redis is unreachable — fail open, as documented;
  CAPTCHA (`captcha.py`, unchanged — see Scope) explicitly rejects the
  submission when the provider is unreachable — fail closed, as documented and
  as that module's own docstring states ("This control fails closed... the
  opposite of the breached-password check"). No drift from the table.

## Verified good ✅

- **The export monitoring registry is exhaustive in both directions,
  machine-checked** —
  `test_every_non_parameterized_export_route_is_covered` and
  `test_every_parameterized_export_route_is_matched`
  (`test_security_middleware.py`) walk the real OpenAPI schema and fail on a
  route the registry misses or a stale entry naming a route that no longer
  exists. Both green (3 passed, 109 deselected — see Completion gate); no new
  export route landed anywhere in the 539-commit window that this test did not
  already catch, since `security_middleware.py` (which holds the registry)
  has zero diff and CI on `main` has stayed green through that window (a gap
  here would have failed CI the same day it landed, as pass 16's own two
  examples demonstrated).
- **Pure ASGI confirmed repo-wide** (Pitfall #4) — see "Re-verification of
  mechanisms" above; re-grepped fresh, not assumed from the byte-diff alone.
- **CORS/CSP/secret-masking/pool-bounds/session-lifecycle mechanisms** — all
  independently re-read and re-confirmed this pass (not only diffed) per the
  "Re-verification" section above; each claim names the exact line and
  mechanism.
- **`database.py`'s credential handling is unchanged and still correct** —
  byte-identical to pass 16: percent-encoded DSN construction, `DB_PASSWORD`
  scrubbed from exception messages before logging, re-raised `from None`.
- **The Alembic chain for this feature's own tracked files**: none of the
  three scope files define or touch an ORM model or migration — CHECKLIST §7
  is **n/a** for this feature's scope files this pass, as in every prior pass.
- **The whole-repo migration chain has a single head** —
  `python3 scripts/validate_migrations.py --strict`: 852 revisions, head
  `d2f6a8c4e1b7`. No fork. Not this feature's doing (none of the three scope
  files define a migration), but re-confirmed rather than assumed, and growth
  is purely additive (852, up from 844 at pass 16).
- **The route-permission registry is current** —
  `python3 scripts/check_route_permissions.py --strict`: 347 routes checked
  (up from 344 at pass 16, purely additive), 0 errors, 0 warnings.

## Re-verification of prior findings

Every item CI16 carried forward is re-checked below by name, per the "report
current status rather than silently dropping it" instruction. None has
changed disposition.

- **Redis/DB TLS `CERT_NONE` without a configured CA, and the cache's lack of
  tenant namespacing** (`cache.py`) — unchanged; `cache.py` has zero diff
  since pass 16 (confirmed above). Remains **owner-accepted** per
  `docs/KNOWN_LIMITATIONS.md`'s "Core infra: fail-open TLS/image handling +
  latent cache isolation gaps" entry (re-read in full this pass; items (3)
  Redis `CERT_NONE` without a CA and (4) the cache's lack of tenant
  namespacing remain explicitly accepted as-is, with no new edit to that entry
  since pass 16). No re-flag.
- **`optimize_image` fail-open on a decompression bomb / processing error** —
  outside this feature's three declared scope files; same `KNOWN_LIMITATIONS`
  entry already marks item (2) as resolved. Not re-opened as a new finding of
  this pass.
- **WebSocket `accept()` precedes auth** (`websocket_manager.py`) — outside
  this feature's current declared scope; zero diff since pass 16 (confirmed
  above, `git diff ce354045be..origin/main` over the file is empty). Not
  re-reviewed in depth, consistent with every prior pass's scope-boundary
  note.
- **MFA recovery codes are 80-bit, salted via Fernet-at-rest encryption**
  (`docs/module-audit/core-infra.md` CI-10) — outside this feature's three
  declared scope files (lives in `core/security.py` / MFA service code), zero
  diff since pass 16 confirmed above. Not re-flagged; left as the design-track
  item the audit already tracks and the `KNOWN_LIMITATIONS.md` entry already
  marks as upgraded/resolved for new codes.
- **S3/MinIO endpoint allowlist, operator-only** (closed CI13) — unchanged.
  No re-flag.
- **Sign-in limits counted per account at an address** (closed CI13) —
  unchanged; `rate_limit_login()`'s shape is byte-identical. No re-flag.
- **Migration-chain fork (CI14, flagged, resolved at CI15)** — remains
  resolved; single head re-confirmed above with a fresh revision count (852,
  up from 844 at pass 16 — purely additive growth, no new fork).

No historical finding's disposition changed this pass.

## Encountered, not fixed

None this pass.

## Findings

None new this pass. All three declared scope files are byte-identical to
pass 16's merge, and every mechanism this task briefing specifically asked to
be re-checked (pure-ASGI middleware, CORS/CSP including CAPTCHA widget
origins, secret handling, connection-pool bounds, session rollback/close, the
documented fail-open/fail-closed table) was independently re-verified against
the current file content and found consistent with both the CLAUDE.md
documentation and every prior pass's conclusion.

## Schema & migration notes

No schema change in any of this feature's tracked files. The whole-repo
migration chain has a single head (852 revisions, `d2f6a8c4e1b7`) — not this
feature's doing, but relevant context for CHECKLIST §7.

## Guard tests added

None — no new class of defect was found to guard against. The invariants this
pass re-verified are already held by existing, previously-added tests
(`test_security_middleware.py`'s export-coverage tests, `test_tls_setup.py`,
`test_login_rate_limit_per_account.py`, and the rest of the feature-scoped
suite below), none of which needed a new assertion this pass.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Result                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`/usr/bin/python3`, 3.13.18)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 0 violations                                            |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅ clean, 3620 files unchanged                             |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ clean                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ 852 revisions, single head `d2f6a8c4e1b7`               |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ 347 routes checked, 0 errors, 0 warnings                |
| Feature-scoped tests (`test_security_middleware.py`, `test_core_infra_boot_checks.py`, `test_database_manager.py`, `test_database_url_encoding.py`, `test_tls_setup.py`, `test_session_limits.py`, `test_mfa_policy.py`, `test_s3_storage.py`, `test_s3_endpoint_allowlist.py`, `test_openapi_contract.py`, `test_config_retired_settings.py`, `test_compose_settings_passthrough.py`, `test_startup_diagnostics.py`, `test_passkeys.py`, `test_rotate_email_fingerprints.py`, `test_email_fingerprint.py`, `test_encrypt_email_migration.py`, `test_encryption_registry_coverage.py`, `test_login_rate_limit_per_account.py`, `test_stepup_throttle.py`) | ✅ 681 passed, 1 pre-existing skip ("root reads any file") |
| Cross-cutting guard tests (`test_like_escaping.py`, `test_csv_writer_sweep.py`, `test_database_schema.py`, `test_org_scoping_ratchet.py`, `test_capacity_locking.py`, `test_endpoint_auth_coverage.py`, `test_api_cache_pii_exclusions.py`, `test_migration_create_all_tables.py`, `test_baseline_member_grants.py`, `test_alembic_migrations.py`, `test_account_status_gates.py`)                                                                                                                                                                                                                                                                        | ✅ 258 passed                                              |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ clean (n/a to this feature — no frontend scope change)  |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ clean (n/a to this feature — no frontend scope change)  |

**Gate disposition**: every check is clean. No red row to escalate.

**Environment note**, re-confirmed same as CI9/CI11–CI16: `/usr/bin/python3`
(3.13.18, matching `requirements.txt`'s pins) is the interpreter with
`flake8`/`black`/`isort` installed at CI's pinned versions; used explicitly for
every invocation.
