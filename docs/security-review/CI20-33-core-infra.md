# Security Review — Feature 33: Core Infrastructure (pass 20)

**Prefix:** `CI20` · **Iteration:** 33 · **Reviewed:** 2026-12-18 · **PR:** (recorded after open)

**0 fixed this pass, 0 new findings.** A real diff landed in one of the three
declared scope files since pass 19's merge — `security_middleware.py`
(+26/−45 lines) — independently landed by other work (not this rotation) and
already correct; it needed no fix this pass. `database.py` and `config.py`
remain byte-identical to pass 19.

**Backend:** `app/core/security_middleware.py` (2040 lines, up from 2060 at
pass 19 — net smaller despite two additions, because a dead class was
removed), `app/core/config.py` (1725 lines, byte-identical to pass 19),
`app/core/database.py` (293 lines, byte-identical to pass 19).
**Frontend:** none — no frontend file in this feature's scope changed.
**Migrations:** none added by this feature's scope files.

## Step 0 — collision check and freshness

`gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"` at the
start of this iteration: 6 open PRs, 0 with a head branch starting
`claude/security-review-`. `git fetch origin` confirmed `origin/main` at
`49a33973e` (PR #5412, Feature 32 — Locations & kiosk, pass 19, merged).
`PROGRESS.md`'s rotation table on that fetched `origin/main` reads row 32 →
`✅ (pending this PR's merge)` (updated to plain `✅` as part of this
iteration's own commit, per the ride-along rule — the PR that needed this
note has already merged), row 33 (Core infrastructure) → `⬜`, row 34
(Frontend shared) → `⬜` — confirming row 33 as the next pending row, with the
declared scope (`core/security_middleware.py`, `core/database.py`,
`core/config.py`) matching the three files reviewed below. The worktree's
`HEAD` already matched this fetched `origin/main` exactly, so no rebase was
needed before branching.

---

## Scope

Pass 19's merge is `8ba82ff4d` (PR #5067,
`docs/security-review/CI19-33-core-infra.md`). A path-scoped diff against
this feature's three declared scope files, run against the freshly fetched
`origin/main`:

```
git diff 8ba82ff4d..HEAD --stat -- \
  backend/app/core/security_middleware.py backend/app/core/database.py \
  backend/app/core/config.py
```

— `database.py` and `config.py` are byte-identical (0 commits touching either
path since pass 19's merge, confirmed by `git diff` returning nothing for
both, and by `wc -l` matching pass 19's recorded line counts exactly: 293 and
1725). `security_middleware.py` changed by +26/−45 lines across 5 non-merge
commits (`3f8a6119e`, `26c0900de`, `88cffe2ae`, `766f4f02e`, plus a merge
commit touching only this path), read in full rather than only the diff
hunks.

Adjacent files this feature's prior passes have tracked for context even
though they sit outside the three declared scope files: `app/core/cache.py`,
`app/core/websocket_manager.py`, `app/core/security.py` (MFA/crypto),
`app/core/captcha.py`, `app/utils/s3_storage.py`. All five are byte-identical
to pass 19 (`git diff 8ba82ff4d..HEAD --stat` returns nothing for every one).

### What changed in `security_middleware.py`, read in full against each checklist mechanism

Three substantive changes since pass 19's merge, none from this rotation:

1. **`check_rate_limit` gained an `across_addresses` keyword-only parameter**
   (`security_middleware.py:993-1041`). Previously every bucket was keyed on
   the caller's address (`client_ip#account`), so a signed-in member acting
   from more than one network at once — home Wi-Fi and cellular, say — got a
   separate allowance on each. `across_addresses=True` drops the address from
   the key entirely (`identifier = f"*#{account}"`, `*` standing in for the
   address, which `get_client_ip()` can never return) so the account is
   counted once regardless of where the request comes from. Read line by
   line: the guard `if not account: raise ValueError(...)` makes the flag
   unusable without an account, and both current call sites —
   `compliance_config.py:177` (the monthly-training-email preview,
   `account=str(current_user.id)`) and `hours_board.py:99` (the hours board
   view, same) — pass the authenticated caller's own id, taken from
   `get_current_user()`, never from request input, so this cannot be used to
   target another member's bucket by claiming their id. The identifier shape
   (`*#<uuid>`) cannot collide with the address-keyed shape used elsewhere
   (`client_ip#account` or bare `client_ip`), since `*` is not a valid IPv4 or
   IPv6 literal and `get_client_ip()` never returns it. Sign-in itself (login,
   password reset, MFA) is untouched — `LOGIN_ACCOUNT_MAX_ATTEMPTS` and its
   neighbours still key on the real address, which is the right call per the
   existing comment at `security_middleware.py:1105-1119`: before
   authentication, "account" is only what the request claims, so keying
   across addresses pre-auth would let an attacker burn a victim's allowance
   from every IP by supplying the victim's username. Covered by
   `tests/test_rate_limit_across_addresses.py` (new this window, 6 tests: the
   in-memory and Redis paths each prove one shared bucket across two
   addresses, a second account staying independent, and the no-account
   `ValueError`).
2. **The dead `SecurityAuditLogger` class was removed**
   (previously at `security_middleware.py:1356-1381`). `grep -rn
"SecurityAuditLogger" backend/` confirms zero remaining references anywhere
   in the tree — it logged to `logger.warning` and nothing ever called
   `log_event`. Pure dead-code removal; no behavior change.
3. **`SecurityMonitoringMiddleware.EXPORT_ENDPOINT_TEMPLATES`'s sibling set,
   `EXPORT_ENDPOINTS`, gained four entries**:
   `/api/v1/meetings/waiver-requests/report/export`,
   `/api/v1/reports/export/google-sheets`,
   `/api/v1/security/audit-log/export/file`, and
   `/api/v1/training/waivers/requests/report/export`
   (`security_middleware.py:1858-1868`). Each confirmed to match a real route
   by direct grep against the endpoint files and `api.py`'s router
   registration: `meeting_waiver_requests.py:430` (`@router.get("/report/
export")`, mounted at prefix `/meetings/waiver-requests`),
   `reports.py:418` (`@router.post("/export/google-sheets")`, prefix
   `/reports`), `security_monitoring.py:823` (`@router.get("/audit-log/export/
file")`, prefix `/security`), `attendance_waiver_requests.py:656`
   (`@router.get("/report/export")`, prefix `/training/waivers/requests`) —
   none stale or speculative. `test_security_middleware.py`'s
   `test_every_non_parameterized_export_route_is_covered` and
   `test_every_parameterized_export_route_is_matched` walk the live OpenAPI
   schema and would fail if any entry were wrong or a fifth export route were
   missing; both passed (part of the scoped suite below).

None of these three changes needed a fix from this pass — each was read
against its specific security property (not inferred from "the diff looks
plausible") and found correct.

### Why these three, and not a fourth

`git log 8ba82ff4d..HEAD --oneline -- backend/app/core/security_middleware.py`
lists exactly 5 commits (4 substantive + 1 merge); the 4 substantive commits
map to the 3 changes above (two of the four — the `EXPORT_ENDPOINTS` growth
and the dead-class removal — landed in separate commits but as part of the
same broader audit-log-export and waiver-report-export features). None
introduces a fourth, unreviewed behavior change.

## Re-verification of mechanisms this pass checked directly

Per this feature's standing instruction to independently re-confirm
pure-ASGI middleware, CORS/CSP, connection pooling, session lifecycle, and
secret handling against current file content (not inferred from a diff being
empty or small):

- **Pure ASGI, never `BaseHTTPMiddleware`** (CLAUDE.md Pitfall #4) —
  `grep -n "async def __call__" app/core/security_middleware.py` finds exactly
  five matches (`RequestSizeLimitMiddleware:785`,
  `SecurityHeadersMiddleware:961`, `IPBlockingMiddleware:1542`,
  `IPLoggingMiddleware:1718`, `SecurityMonitoringMiddleware:1900` — same count
  and shape as pass 19, line numbers shifted by the net size change).
  `grep -rn "BaseHTTPMiddleware" backend/app --include="*.py"` finds only the
  same disclaiming comment/docstring mentions as pass 19, plus
  `app/mcp/transport.py`'s own unrelated docstring — no import anywhere.
- **CORS does not allow `*` with credentials, origins from config** —
  `config.py` byte-identical to pass 19; `"*" in origins` re-confirmed present
  at the same three sites (928/939, 1160, 1373).
- **`DEBUG`/`ENABLE_DOCS` default safely** — `config.py` byte-identical;
  `DEBUG: bool = False` (line 165), `ENABLE_DOCS: bool = True` (line 1687),
  same lines as pass 19.
- **Secrets never reach a log line, traceback, or `/docs` schema example** —
  `config.py` byte-identical to pass 19; masking unchanged.
- **Connection pooling is bounded, sessions rolled back and closed** —
  `database.py` byte-identical to pass 19; `create_async_engine`'s
  `pool_size`/`max_overflow`/`pool_pre_ping` and `get_session`'s
  `try`/`except`/`finally` re-read directly, unchanged.
- **No raw SQL string interpolation** — `grep -n '\.execute(f"'` across all
  three scope files: 0 matches, same as every prior pass.
- **CAPTCHA widget-origin registries stay consistent** — `captcha.py`
  byte-identical to pass 19.
- **`RateLimiter`'s in-memory fallback stays bounded** (Pitfall #9) —
  unchanged; the size-cap constants sit in the untouched portion of
  `security_middleware.py`.
- **The four brute-force controls still match CLAUDE.md's documented
  fail-open/fail-closed table** — `check_rate_limit`'s `across_addresses`
  addition changes only which bucket is counted, not the fail-open-to-memory
  behavior on a Redis error (unchanged `except Exception: pass` fallthrough at
  line ~1074); CAPTCHA (byte-identical) still fails closed.

## Verified good ✅

- **The three `security_middleware.py` changes since pass 19** (the
  `across_addresses` rate-limit keying, the dead-class removal, and the four
  new export-route registry entries) — each read in full against its specific
  security property and verified correct; see "What changed" above for the
  mechanism behind each claim.
- **Pure ASGI confirmed repo-wide**, unchanged in shape from pass 19.
- **CORS/CSP/secret-masking/pool-bounds/session-lifecycle mechanisms** —
  `database.py` and `config.py` byte-identical; each re-confirmed at the same
  lines as pass 19.
- **The export monitoring registry is exhaustive in both directions,
  machine-checked** — same two tests as pass 19, both green, and all four of
  this pass's new registry entries verified against real routes (see item 3
  above) rather than trusted from the registry alone.
- **`across_addresses` cannot be abused to target another account's bucket**
  — both call sites source `account` from the authenticated
  `get_current_user()` dependency, never from client-supplied input, and the
  flag is unreachable pre-auth (neither sign-in nor any other public route
  uses it).
- **The Alembic chain for this feature's own tracked files**: none of the
  three scope files define or touch an ORM model or migration — CHECKLIST §7
  is **n/a** for this feature's scope files, as in every prior pass.
- **The whole-repo migration chain has a single head** —
  `python3 scripts/validate_migrations.py --strict`: 919 revisions, head
  `7ae174f4c2a9`. Not this feature's doing, but re-confirmed rather than
  assumed; growth is purely additive (919, up from 872 at pass 19).
- **The route-permission registry is current** —
  `python3 scripts/check_route_permissions.py --strict`: 365 routes checked
  (up from 355 at pass 19, purely additive), 0 errors, 0 warnings.

## Re-verification of prior findings

Every item CI19 carried forward is re-checked below by name:

- **Redis/DB TLS `CERT_NONE` without a configured CA, and the cache's lack of
  tenant namespacing** (`cache.py`) — unchanged; `cache.py` has zero diff
  since pass 19. Remains **owner-accepted** per `docs/KNOWN_LIMITATIONS.md`'s
  "Core infra: fail-open TLS/image handling + latent cache isolation gaps"
  entry (re-read in full this pass; items (3) and (4) remain explicitly
  accepted as-is, with no new edit to that entry). No re-flag.
- **WebSocket `accept()` precedes auth** (`websocket_manager.py`) — outside
  this feature's current declared scope; zero diff since pass 19. Not
  re-reviewed in depth, consistent with every prior pass's scope-boundary
  note.
- **MFA recovery codes are 80-bit, salted via Fernet-at-rest encryption**
  (`docs/module-audit/core-infra.md` CI-10) — outside this feature's three
  declared scope files; `security.py` zero diff confirmed above. Not
  re-flagged.
- **S3/MinIO endpoint allowlist, operator-only** (closed CI13) — unchanged
  (`s3_storage.py` zero diff confirmed above). No re-flag.
- **Sign-in limits counted per account at an address** (closed CI13) —
  unchanged; `LOGIN_ACCOUNT_MAX_ATTEMPTS`'s surrounding code (lines
  ~1105-1130) was not touched by this pass's diff, re-read directly above. No
  re-flag.
- **Migration-chain fork (CI14, flagged, resolved at CI15)** — remains
  resolved; single head re-confirmed above with a fresh revision count (919,
  purely additive growth, no new fork).
- **No test exercises `redis_rate_limit_with_lockout` by name** (CI19,
  flagged as a minor test-coverage gap) — unchanged; `security.py` has zero
  diff since pass 19, and `grep -rln "redis_rate_limit_with_lockout"
backend/tests/` still finds no hits. Remains **FLAGGED**, not fixed, for
  the same reason as pass 19: it is reached indirectly through
  `check_rate_limit`'s callers (all of which pass in the scoped suite below),
  it was read and verified correct by inspection, and authoring a dedicated
  unit test for someone else's prior commit is outside this pass's scope of
  re-verifying already-landed code.

No historical finding's disposition changed this pass.

## Findings

None new this pass. The three real changes in this feature's scope since pass
19 — the `across_addresses` rate-limit keying addition, a dead-class removal,
and four new export-monitoring registry entries, all detailed above — were
independently landed by other work, already correct, and needed no fix.
`database.py` and `config.py` remain byte-identical to pass 19.

## Schema & migration notes

No schema change in any of this feature's tracked files. The whole-repo
migration chain has a single head (919 revisions, `7ae174f4c2a9`) — not this
feature's doing, but relevant context for CHECKLIST §7.

## Guard tests added

None — no new class of defect was found to guard against. The invariants this
pass verified are already held by existing tests
(`test_rate_limit_across_addresses.py`, `test_security_middleware.py`'s
export-coverage tests, and the rest of the feature-scoped suite below), none
of which needed a new assertion this pass.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Result                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (flake8 7.4.1, CI's pin — the sandbox had 7.5.0 installed, reinstalled to match)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ 0 violations                                                                                     |
| `black --check app/ tests/ alembic/` (black 26.10.1, CI's pin — the sandbox had 26.12.0 installed, reinstalled to match)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ clean, 4066 files unchanged                                                                      |
| `isort --check-only app/ tests/ alembic/` (isort 9.0.2, already matched CI's pin)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ clean                                                                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 919 revisions, single head `7ae174f4c2a9`                                                        |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ 365 routes checked, 0 errors, 0 warnings                                                         |
| Feature-scoped tests (`test_security_middleware.py`, `test_core_infra_boot_checks.py`, `test_database_manager.py`, `test_database_url_encoding.py`, `test_tls_setup.py`, `test_session_limits.py`, `test_mfa_policy.py`, `test_s3_storage.py`, `test_s3_endpoint_allowlist.py`, `test_openapi_contract.py`, `test_config_retired_settings.py`, `test_compose_settings_passthrough.py`, `test_startup_diagnostics.py`, `test_passkeys.py`, `test_rotate_email_fingerprints.py`, `test_email_fingerprint.py`, `test_encrypt_email_migration.py`, `test_encryption_registry_coverage.py`, `test_login_rate_limit_per_account.py`, `test_stepup_throttle.py`, `test_tls_required_config.py`, `test_rate_limit_across_addresses.py`) | ✅ 697 passed, 1 pre-existing environment-only skip (root reads any file, `test_tls_setup.py:362`)  |
| Additional tests for this pass's changed code (`test_compare_digest_sweep.py` + `test_constant_time_text_equals.py` + `test_request_size_limit_middleware.py` + `test_security_monitoring.py` — no overlap with the row above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅ 63 passed                                                                                        |
| Cross-cutting guard tests (`test_like_escaping.py`, `test_csv_writer_sweep.py`, `test_database_schema.py`, `test_org_scoping_ratchet.py`, `test_capacity_locking.py`, `test_endpoint_auth_coverage.py`, `test_api_cache_pii_exclusions.py`, `test_migration_create_all_tables.py`, `test_baseline_member_grants.py`, `test_alembic_migrations.py`, `test_account_status_gates.py`)                                                                                                                                                                                                                                                                                                                                              | ✅ 267 passed                                                                                       |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅ clean (n/a to this feature — no frontend scope change; fixed an environment gap, see note below) |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅ clean (n/a to this feature — no frontend scope change)                                           |

**Gate disposition**: every check is clean. No red row to escalate.

**Environment notes:**

- Backend tool versions had drifted from CI's pins in this fresh worktree
  (`flake8==7.5.0` vs CI's `7.4.1`; `black==26.12.0` vs CI's `26.10.1`) —
  reinstalled both at the pinned versions before running the gate, per this
  rotation's standing instruction to install a missing/mismatched linter
  rather than note it as unavailable.
- This worktree had no `node_modules` at all (a fresh worktree checkout, not
  a prior pass's drift) — `npm run typecheck` initially failed with 23
  `TS2307: Cannot find module 'react-hot-toast'` errors across unrelated
  training/scheduling/youth-firesetter files, which was an environment gap
  (no dependencies installed), not a code defect: the package is declared in
  `frontend/package.json` and `package-lock.json` correctly. Ran `npm ci`
  from the repo root (never `rm package-lock.json && npm install`, per
  CLAUDE.md) — installed cleanly with no lockfile drift (`git status
package-lock.json` empty afterward), and both `typecheck` and `lint` then
  passed clean.
