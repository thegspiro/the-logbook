# Security Review — Feature 33: Core Infrastructure (pass 19)

**Prefix:** `CI19` · **Iteration:** 33 · **Reviewed:** 2026-12-08 · **PR:** (recorded after open)

**0 fixed this pass, 0 new findings.** Unlike passes 15–18's zero-diff
baseline, a real diff landed in one of the three declared scope files since
pass 18's merge — `security_middleware.py` (+83/−10 lines) — plus one
adjacent file this feature has tracked for context since earlier passes,
`security.py` (+56/−1 lines). Both deltas were independently landed by other
work (not this rotation) and are already correct, verified hardening fixes;
neither needed a change this pass.

**Backend:** `app/core/security_middleware.py` (2060 lines, up from 1987 at
pass 18), `app/core/config.py` (1725 lines, byte-identical to pass 18),
`app/core/database.py` (293 lines, byte-identical to pass 18).
**Frontend:** none — no frontend file in this feature's scope changed.
**Migrations:** none added by this feature's scope files.

## Step 0 — collision check and freshness

Re-ran `gh api repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100`
fresh at the start of this pass (and again as this doc was written, as the
race-guard pattern this rotation uses): 0 open `claude/security-review-*`
PRs both times. `git fetch origin main` confirmed `origin/main` at
`fc51d56488b4` — PR #5066 (Feature 32, Locations & kiosk, pass 18) merged.
`PROGRESS.md`'s rotation table on that fetched `origin/main` reads row 32 →
`✅`, row 33 (Core infrastructure) → `⬜`, row 34 (Frontend shared) → `⬜` —
confirming row 33 as the next pending row, with the declared scope
(`core/security_middleware.py`, `core/database.py`, `core/config.py`)
matching the three files reviewed below. The local working tree's `HEAD`
already matched this fetched `origin/main` exactly, so no rebase was needed
before branching.

---

## Scope

Pass 18's merge is `0f79a3a63` (PR #4912,
`docs/security-review/CI18-33-core-infra.md`). A path-scoped diff against
this feature's three declared scope files, run against the freshly fetched
`origin/main`:

```
git diff 0f79a3a63..HEAD --stat -- \
  backend/app/core/security_middleware.py backend/app/core/database.py \
  backend/app/core/config.py
```

— `database.py` and `config.py` are byte-identical (0 commits touching
either path since pass 18's merge, confirmed by `git log 0f79a3a63..HEAD --
<path>` returning nothing for both, and by `wc -l` matching pass 18's
recorded line counts exactly: 293 and 1725). `security_middleware.py` grew
from 1987 to 2060 lines across 8 commits, read in full rather than only the
diff hunks.

Adjacent files this feature's prior passes have tracked for context even
though they sit outside the three declared scope files: `app/core/cache.py`,
`app/core/websocket_manager.py`, `app/core/security.py` (MFA/crypto) and
`app/core/captcha.py`. Of these, `security.py` carries a real diff this pass
(+56/−1 lines, read in full); `cache.py`, `websocket_manager.py` and
`captcha.py` are all byte-identical to pass 18.

### What changed in `security_middleware.py`, read in full against each checklist mechanism

Eight commits since pass 18's merge (`288a7476a`, `600c24f1a`, `983301291`,
`35efe949c`, `8f0438578`, `96395c8df`, plus two merge commits), none from
this rotation:

1. **`CSRFProtection.validate_token` now compares via `text_equals`
   (`security_middleware.py:605`) instead of a bare `secrets.compare_digest`.**
   `hmac.compare_digest` (what `secrets.compare_digest` wraps) raises
   `TypeError` on a `str` containing any non-ASCII byte, and a CSRF header or
   cookie is attacker-influenceable input — a request with a non-ASCII
   `X-CSRF-Token` previously turned a should-be-403 into an unhandled 500.
   `app/utils/constant_time.py`'s `text_equals` encodes both sides as UTF-8
   (`surrogatepass` to tolerate a lone surrogate without raising) before
   `hmac.compare_digest`, so a non-ASCII token now compares `False` in
   constant time instead of crashing the request. The same fix landed in
   `security.py:936` (`verify_hash_chain`'s hash comparison). Both call sites
   read correctly: the comparison is still constant-time (same underlying
   `hmac.compare_digest`), and the failure mode changed from "500" to "false",
   which is the right direction for a security comparison. Covered by
   `tests/test_compare_digest_sweep.py` and
   `tests/test_constant_time_text_equals.py` (52 passed, see completion gate).
2. **`public_rate_limit` now enforces a requested lockout on the Redis path,
   not only on the in-memory fallback** (`security_middleware.py:469-526`,
   `security.py:992-1041`'s new `redis_rate_limit_with_lockout`). Read the
   pre-change code via the diff: before this landed, the Redis-connected
   branch called only the plain sliding-window `is_rate_limited` and ignored
   `lockout_seconds` entirely — every caller passing a non-zero
   `lockout_seconds` (forms, display, screening-info, elections, minutes
   records, member badges, Google Workspace, integrations — 300–1800s each,
   enumerated via `grep -rn lockout_seconds`) got **no lockout at all** while
   Redis was up, which is the common case; the lockout only actually fired
   once Redis was unreachable and the code fell back to the in-process
   limiter. That is backwards from the intent (lockout is meant to be the
   normal-path protection, not a degraded-mode one) and is a real gap this
   change closes. The new `_SLIDING_WINDOW_WITH_LOCKOUT_LUA` script is a
   single atomic `EVAL`: it checks an existing lockout key's `PTTL` first
   (returns the remaining-ms if still locked), otherwise trims the sliding
   window by score, and on the request that tips the count over the limit it
   sets the lockout key (`SET ... EX lockout_seconds`) and clears the window
   — read line by line, the Lua is correct and atomic (one `EVAL`, no
   separate round trips that could race). `redis_client.eval` propagates a
   Redis error to the caller, which the `public_rate_limit` wrapper catches
   and logs before falling through to the in-memory limiter — fail-open on
   Redis unavailability is unchanged and still matches CLAUDE.md's documented
   table for this control. No test file is dedicated to
   `redis_rate_limit_with_lockout` by name, but `test_security_middleware.py`
   and the broader scoped suite below exercise `public_rate_limit`'s callers
   and all passed; flagged below as a minor gap, not a defect.
3. **`RequestSizeLimitMiddleware` now also wraps `send`, not only `receive`**
   (`security_middleware.py:768-881`). Previously the slow-path streamed-body
   guard signalled `http.disconnect` to the app once the cap was exceeded but
   let the app's own response through unmodified — a FastAPI body-parse error
   (400) or, for a handler that tolerated the truncated body, a 200, either of
   which hid that the real reason was an oversized upload. Read the full
   current method line by line: `limited_send` intercepts
   `http.response.start`; if the cap was exceeded it discards the app's
   intended status/headers and substitutes a `413` instead, carrying over
   only the CORS (`access-control-*`) and `Vary` response headers the app had
   already set (via `CORSMiddleware`, which sits inside this one) so a
   cross-origin browser can still see the 413 rather than having it blocked
   by the browser's own CORS check — a case the previous behaviour (plain
   `app.send` passthrough) would have gotten right only by accident, since the
   app's own CORS middleware ran either way; this version makes it
   deliberate. Once the override fires (`replaced = True`), every further
   `http.response.*` message from the app is swallowed rather than forwarded,
   so none of the original oversized-body response (headers or body) reaches
   the client after the 413 has been sent. An app that raises instead of
   responding after the synthetic disconnect (e.g. Starlette's
   `ClientDisconnect` escaping) is still answered with the 413, via the
   `except Exception` branch, provided no response had already started and no
   override had already fired (checked via `exceeded`/`response_started`/
   `replaced`); otherwise the exception re-raises unchanged, which is correct
   — nothing can retract headers already sent. The fast path (declared
   `Content-Length` exceeding the cap, before the app runs at all) is
   untouched and still answers directly via `send` with no need for the
   wrapper. Verified this reasoning against `tests/test_request_size_limit_middleware.py`
   (10 passed) rather than from the diff alone.
4. **`SecurityMonitoringMiddleware.EXPORT_ENDPOINT_TEMPLATES` gained two
   entries**: `/api/v1/events/{event_id}/rsvps/export-record` and
   `/api/v1/links/{link_id}/clicks/export` (`security_middleware.py:1897-1902`).
   Both confirmed to match real routes by direct grep —
   `backend/app/api/v1/endpoints/events.py:2753`
   (`@router.post("/{event_id}/rsvps/export-record", ...)`) and
   `backend/app/api/v1/endpoints/short_links.py:252`
   (`@router.get("/{link_id}/clicks/export")`) — so the registry entries are
   not stale or speculative. `test_security_middleware.py`'s
   `test_every_non_parameterized_export_route_is_covered` and
   `test_every_parameterized_export_route_is_matched` walk the live OpenAPI
   schema and would fail if either were wrong or if a third export route were
   missing; both passed (part of the 690 below).

None of these four changes needed a fix from this pass — each was read
against its specific security property (not inferred from "the diff looks
plausible") and found correct.

### Why these four, and not a fifth

`git log 0f79a3a63..HEAD --oneline -- backend/app/core/security_middleware.py`
lists exactly 8 commits (6 substantive + 2 merges); every substantive one maps
to one of the four changes above — none introduces a fifth, unreviewed
behavior change.

## Re-verification of mechanisms this pass checked directly

Per this feature's standing instruction to independently re-confirm
pure-ASGI middleware, CORS/CSP, connection pooling, session lifecycle, and
secret handling against current file content (not inferred from a diff
being empty or small):

- **Pure ASGI, never `BaseHTTPMiddleware`** (CLAUDE.md Pitfall #4) —
  `grep -n "async def __call__" app/core/security_middleware.py` still finds
  exactly five matches (`RequestSizeLimitMiddleware:786`,
  `SecurityHeadersMiddleware:962`, `IPBlockingMiddleware:1565`,
  `IPLoggingMiddleware:1742`, `SecurityMonitoringMiddleware:1920` — line
  numbers shifted by the size-limit middleware's growth, but the count and
  shape are unchanged). `grep -rn "BaseHTTPMiddleware" backend/app
--include="*.py"` (excluding `__pycache__`) finds only the same
  disclaiming comment/docstring mentions as pass 18, plus
  `app/mcp/transport.py`'s own unrelated docstring — no import anywhere.
- **CORS does not allow `*` with credentials, origins from config** —
  `config.py` byte-identical to pass 18; `validate_cors_config()`'s
  `"*" in origins` check re-confirmed present at the same lines (935/941).
- **`DEBUG`/`ENABLE_DOCS` default safely** — `config.py` byte-identical;
  `DEBUG: bool = False` (line 165), `ENABLE_DOCS: bool = True` (line 1687),
  same lines as pass 18.
- **Secrets never reach a log line, traceback, or `/docs` schema example** —
  `config.py` byte-identical to pass 18; masking unchanged.
- **Connection pooling is bounded, sessions rolled back and closed** —
  `database.py` byte-identical to pass 18; `create_async_engine`'s
  `pool_size`/`max_overflow`/`pool_pre_ping` and `get_session`'s
  `try`/`except`/`finally` re-read directly at the same lines, unchanged.
- **No raw SQL string interpolation** — `grep -n '\.execute(f"'` across all
  three scope files: 0 matches, same as every prior pass.
- **CAPTCHA widget-origin registries stay consistent** — `captcha.py`
  byte-identical to pass 18.
- **`RateLimiter`'s in-memory fallback stays bounded** (Pitfall #9) —
  unchanged; the four size-cap constants are in the untouched portion of
  `security_middleware.py` (confirmed by line-range diff, not touched by any
  of the 8 commits above).
- **The four brute-force controls still match CLAUDE.md's documented
  fail-open/fail-closed table** — the new Redis-backed lockout path (item 2
  above) still fails open to the in-memory fallback on a Redis error,
  consistent with the documented table; CAPTCHA (byte-identical) still fails
  closed.

## Verified good ✅

- **The four `security_middleware.py` changes since pass 18** (constant-time
  comparison via `text_equals`, Redis-backed lockout enforcement, the
  response-override logic in `RequestSizeLimitMiddleware`, and the two new
  export-route registry entries) — each read in full against its specific
  security property and verified correct; see "What changed" above for the
  mechanism behind each claim.
- **Pure ASGI confirmed repo-wide**, unchanged in shape from pass 18.
- **CORS/CSP/secret-masking/pool-bounds/session-lifecycle mechanisms** —
  `database.py` and `config.py` byte-identical; each re-confirmed at the same
  lines as pass 18.
- **The export monitoring registry is exhaustive in both directions,
  machine-checked** — same two tests as pass 18, both green, and both of this
  pass's new registry entries verified against real routes (see item 4
  above) rather than trusted from the registry alone.
- **The Alembic chain for this feature's own tracked files**: none of the
  three scope files define or touch an ORM model or migration — CHECKLIST §7
  is **n/a** for this feature's scope files, as in every prior pass.
- **The whole-repo migration chain has a single head** —
  `python3 scripts/validate_migrations.py --strict`: 872 revisions, head
  `9d800ce9510b`. Not this feature's doing, but re-confirmed rather than
  assumed; growth is purely additive (872, up from 857 at pass 18).
- **The route-permission registry is current** —
  `python3 scripts/check_route_permissions.py --strict`: 355 routes checked
  (up from 348 at pass 18, purely additive), 0 errors, 0 warnings.

## Re-verification of prior findings

Every item CI18 carried forward is re-checked below by name:

- **Redis/DB TLS `CERT_NONE` without a configured CA, and the cache's lack of
  tenant namespacing** (`cache.py`) — unchanged; `cache.py` has zero diff
  since pass 18. Remains **owner-accepted** per `docs/KNOWN_LIMITATIONS.md`'s
  "Core infra: fail-open TLS/image handling + latent cache isolation gaps"
  entry (re-read in full this pass; items (3) and (4) remain explicitly
  accepted as-is, with no new edit to that entry). No re-flag.
- **WebSocket `accept()` precedes auth** (`websocket_manager.py`) — outside
  this feature's current declared scope; zero diff since pass 18. Not
  re-reviewed in depth, consistent with every prior pass's scope-boundary
  note.
- **MFA recovery codes are 80-bit, salted via Fernet-at-rest encryption**
  (`docs/module-audit/core-infra.md` CI-10) — outside this feature's three
  declared scope files, zero diff confirmed above. Not re-flagged.
- **S3/MinIO endpoint allowlist, operator-only** (closed CI13) — unchanged.
  No re-flag.
- **Sign-in limits counted per account at an address** (closed CI13) —
  unchanged; `rate_limit_login()`'s shape is byte-identical (the function's
  line range was not touched by this pass's diff). No re-flag.
- **Migration-chain fork (CI14, flagged, resolved at CI15)** — remains
  resolved; single head re-confirmed above with a fresh revision count (872,
  purely additive growth, no new fork).

No historical finding's disposition changed this pass.

## Encountered, not fixed

- **No test exercises `redis_rate_limit_with_lockout` by name.** The function
  (`security.py:992`) is reached indirectly through `public_rate_limit`'s
  callers in the scoped suite below, all of which passed, but nothing drives
  its three distinct return branches (not limited / just locked out /
  already locked, with the remaining-time arithmetic) directly, and nothing
  exercises the Lua script's atomicity under concurrent callers the way
  `tests/test_capacity_locking.py` does for the row-lock pattern. Read and
  verified correct by inspection this pass (see item 2 above); a dedicated
  unit test is a reasonable follow-up but not a defect, and not something
  this pass's scope (re-verifying already-landed code, not authoring new
  tests for someone else's commit) should add speculatively. **FLAGGED** as a
  minor test-coverage gap, not a security finding — no entry added to
  `KNOWN_LIMITATIONS.md`, since it names no accepted risk, only a coverage
  idea for whichever PR introduced the function to pick up if desired.

## Findings

None new this pass. The one real change in this feature's scope since pass
18 — four distinct hardening changes in `security_middleware.py`, detailed
above — was independently landed by other work, already correct, and needed
no fix. `database.py` and `config.py` remain byte-identical to pass 18.

## Schema & migration notes

No schema change in any of this feature's tracked files. The whole-repo
migration chain has a single head (872 revisions, `9d800ce9510b`) — not this
feature's doing, but relevant context for CHECKLIST §7.

## Guard tests added

None — no new class of defect was found to guard against. The invariants
this pass verified are already held by existing tests
(`test_compare_digest_sweep.py`, `test_constant_time_text_equals.py`,
`test_request_size_limit_middleware.py`, `test_security_monitoring.py`'s
export-coverage tests, and the rest of the feature-scoped suite below), none
of which needed a new assertion this pass.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Result                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.5.0)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/` (black 26.10.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ clean, 3771 files unchanged                            |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ 872 revisions, single head `9d800ce9510b`              |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ 355 routes checked, 0 errors, 0 warnings               |
| Feature-scoped tests (`test_security_middleware.py`, `test_core_infra_boot_checks.py`, `test_database_manager.py`, `test_database_url_encoding.py`, `test_tls_setup.py`, `test_session_limits.py`, `test_mfa_policy.py`, `test_s3_storage.py`, `test_s3_endpoint_allowlist.py`, `test_openapi_contract.py`, `test_config_retired_settings.py`, `test_compose_settings_passthrough.py`, `test_startup_diagnostics.py`, `test_passkeys.py`, `test_rotate_email_fingerprints.py`, `test_email_fingerprint.py`, `test_encrypt_email_migration.py`, `test_encryption_registry_coverage.py`, `test_login_rate_limit_per_account.py`, `test_stepup_throttle.py`, `test_tls_required_config.py`) | ✅ 690 passed, 1 pre-existing environment-only skip       |
| Additional tests for this pass's changed code (`test_request_size_limit_middleware.py`: 10; `test_compare_digest_sweep.py` + `test_constant_time_text_equals.py` + `test_security_monitoring.py`: 52 — no overlap with the row above)                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ 62 passed                                              |
| Cross-cutting guard tests (`test_like_escaping.py`, `test_csv_writer_sweep.py`, `test_database_schema.py`, `test_org_scoping_ratchet.py`, `test_capacity_locking.py`, `test_endpoint_auth_coverage.py`, `test_api_cache_pii_exclusions.py`, `test_migration_create_all_tables.py`, `test_baseline_member_grants.py`, `test_alembic_migrations.py`, `test_account_status_gates.py`)                                                                                                                                                                                                                                                                                                       | ✅ 258 passed                                             |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅ clean (n/a to this feature — no frontend scope change) |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅ clean (n/a to this feature — no frontend scope change) |

**Gate disposition**: every check is clean. No red row to escalate.

**Environment note**: backend tool versions already matched CI's pins
(`flake8==7.5.0`, `black==26.10.1`, `isort==9.0.2`) without needing a
reinstall this pass — unlike pass 18, which found and corrected a drifted
local `black`.
