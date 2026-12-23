# Security Review 13 — Apparatus & NFC

**Prefix:** `AP` · **Iteration:** 13 · **Reviewed:** 2026-08-26 (pass 1), 2026-08-28 (pass 2), 2026-09-03 (pass 3), 2026-09-03 (pass 4), 2026-09-03 (pass 5), 2026-09-03 (pass 6), 2026-09-03 (pass 7), 2026-09-03 (pass 8), 2026-09-03 (pass 9), 2026-09-03 (pass 10), 2026-09-09 (pass 11), 2026-09-15 (pass 12), 2026-09-17 (pass 13), 2026-10-06 (pass 14), 2026-10-13 (pass 15), 2026-10-15 (pass 16), 2026-10-19 (pass 17), 2026-10-23 (pass 18), 2026-10-26 (pass 19), 2026-10-29 (pass 20), 2026-11-02 (pass 21), 2026-11-06 (pass 22), 2026-11-20 (pass 23), 2026-11-25 (pass 24), 2026-11-29 (pass 25), 2026-12-03 (pass 26), 2026-12-05 (pass 27), 2026-12-12 (pass 28), 2026-12-23 (pass 29) · **PR:** [#1838](https://github.com/thegspiro/the-logbook/pull/1838) (pass 1), [#2199](https://github.com/thegspiro/the-logbook/pull/2199) (passes 3–8, merged), [#2200](https://github.com/thegspiro/the-logbook/pull/2200) (passes 9–10, merged), [#2428](https://github.com/thegspiro/the-logbook/pull/2428) (pass 11 — rotation pass 4, merged), [#2565](https://github.com/thegspiro/the-logbook/pull/2565) (pass 12 — rotation pass 5, merged), [#2623](https://github.com/thegspiro/the-logbook/pull/2623) (pass 13 — rotation pass 6, merged), [#2969](https://github.com/thegspiro/the-logbook/pull/2969) (pass 14 — rotation pass 7, 0 fixed, 0 new findings), [#3185](https://github.com/thegspiro/the-logbook/pull/3185) (pass 15 — watchdog pickup, 1 fixed, 0 new findings), [#3289](https://github.com/thegspiro/the-logbook/pull/3289) (pass 16 — watchdog pickup, 0 fixed, 0 new findings), [#3434](https://github.com/thegspiro/the-logbook/pull/3434) (pass 17 — watchdog pickup, 0 fixed, 0 new findings, merged), [#3589](https://github.com/thegspiro/the-logbook/pull/3589) (pass 18 — watchdog pickup, 0 fixed, 0 new findings, merged), [#3740](https://github.com/thegspiro/the-logbook/pull/3740) (pass 19 — watchdog pickup, 0 fixed, 0 new findings, merged), pass 20 (no PR — committed directly to `main` as `b6a86b4d4`, bypassing the branch/PR flow; its "Open PR" row said "PR (pending)" and the rotation table's row 13 was never flipped to ✅, which this pass corrects), [#3924](https://github.com/thegspiro/the-logbook/pull/3924) (pass 21, merged), [#4109](https://github.com/thegspiro/the-logbook/pull/4109) (pass 22, merged), [#4452](https://github.com/thegspiro/the-logbook/pull/4452) (pass 23, merged; #4450 was an earlier, duplicate attempt of the same pass, closed in #4452's favor), [#4684](https://github.com/thegspiro/the-logbook/pull/4684) (pass 24, merged), [#4775](https://github.com/thegspiro/the-logbook/pull/4775) (pass 25, watchdog pickup, 0 fixed, 0 new findings, merged), [#4879](https://github.com/thegspiro/the-logbook/pull/4879) (pass 26, watchdog pickup, new rotation lap, 0 fixed, 0 new findings, merged), [#4940](https://github.com/thegspiro/the-logbook/pull/4940) (pass 27, 0 fixed, 0 new findings; re-verified app-review's own B2 pass 8 fixes, merged), [#5156](https://github.com/thegspiro/the-logbook/pull/5156) (pass 28, real delta since pass 27 already fixed by app-review's own B2 pass 9 plus a crew-carry-over addition, both re-verified sound; 0 fixed, 0 new findings, merged), pass 29 (this PR — watchdog pickup, real and substantial delta, all from already-fixed owner-decision work re-verified sound; 0 fixed, 0 new findings; one scope-header gap corrected)

**Backend:** `api/v1/endpoints/apparatus.py` (86 routes, down from 95 at
pass 28 — PR #5182's prior removal of the unused `/custom-fields` endpoints
plus pass 29's own removal of the unused, screen-less `/report-configs`
endpoints), `services/apparatus_service.py`,
`evoc_level_service.py`, `services/driver_exception_service.py`,
`external_apparatus_service.py`, `api/v1/endpoints/nfc_tags.py` (11 routes,
up from 5 as of pass 19 — the Member ID Cards admin surface), `services/nfc_tag_service.py`,
`services/nfc_card_admin_service.py` (new, pass 19), `services/nfc_card_status_sync.py`
(new, pass 19; also called from the Users & organizations member-status
endpoints — that call site is Feature 07's scope), `mcp/tools/apparatus.py`,
`api/v1/endpoints/apparatus_events.py` (24 routes, up from 23 at pass 28 —
`POST /events/{event_id}/crew-message`, pass 29),
`services/apparatus_event_service.py`, `services/apparatus_seat_call_service.py`,
`services/apparatus_seat_request_notices.py`,
`services/apparatus_crew_message_service.py` (newly declared pass 29 — it
implements the "Message crew" feature and is called only from
`apparatus_events.py`, already in scope, but had never been named in this
header; nothing in its own content is new as of this pass),
`models/apparatus_event.py`, `schemas/apparatus_event.py`
**Frontend:** `modules/apparatus`, plus — new as of pass 24 and **not** under
that directory, so declared explicitly here rather than left implicit —
`pages/apparatus-events/`, `components/event-detail/apparatus-crew/`,
`components/event-detail/EventApparatusCrewCard.tsx` (declared explicitly
as of pass 26 — renders the crew board and composes `apparatus-crew/*`,
sits one directory up from them),
`pages/ApparatusEventsTab.tsx`, `services/apparatusEventServices.ts`,
`types/apparatusEvent.ts`, and the boundary touches in `pages/EventDetailPage.tsx`,
`pages/EventsAdminHub.tsx`, `pages/eventsAdminTabs.ts`,
`pages/event-requests/RequestApparatusCrewSection.tsx`,
`pages/outreach-overview/OutreachOverviewTab.tsx`, `pages/scheduling/CrewBoardSlot.tsx`
(the Member ID Cards admin UI, if any, is members-permission-gated and lives
outside `modules/apparatus/` too — not found by diff as of pass 23)
**Migrations:** none through pass 18; pass 19 reviewed
`a8c3b50b6d9b_nfc_card_taps_and_auto_suspend`; pass 24 reviews
`3f8a1c6e2b94` (tables + grants), `3daf47506e9e` (seat calls),
`5c8e1f3a9d27` (signup approval), `bbb6eac6ae34` (essential seats);
pass 28 confirms no apparatus/NFC-touching migration landed since; pass 29
reviews the new `apparatus_event_crew_messages` table (org/event FKs
`CASCADE`, `sent_by` `SET NULL` + `nullable=True`, Pitfall #2-compliant) and
confirms no other apparatus/NFC-touching migration landed in its window —
the report-configs endpoint removal needed none, since no column or table
changed

---

## Pass 29 (2026-12-23, watchdog pickup) — real, substantial delta, all from already-fixed owner-decision work and one small locking fix; re-verified sound; 0 fixed, 0 new findings; one scope-header gap corrected

Step 0: `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`
filtered to `claude/security-review-*` heads returned zero results, re-run
fresh rather than trusted from the task's own briefing. PR #5500 (Feature
12, Facilities, pass 22) was confirmed merged (`gh api
repos/thegspiro/the-logbook/pulls/5500` → `merged: true, merged_at:
2026-12-22T07:40:57Z`); `git fetch origin main` showed `70a01c34fd` as
`origin/main`'s tip, a descendant of `c4512d364c` (PR #5156's merge, this
file's own pass 28). `PROGRESS.md`'s rotation table had row 12 (Facilities)
still `🔄` (corrected to `✅` — that PR's own diff touched only
`PROGRESS.md`/`FAC-12-facilities.md`, nothing to record beyond the row) and
row 13 (this feature) as the next `⬜`, now `🔄`.

### Prior art loaded (not re-derived)

`CHECKLIST.md` and `SEC-00-cross-cutting-baseline.md` re-read directly.
`docs/module-audit/apparatus.md`'s one item (AP-1, FK validation) is
`✅ FIXED`, unchanged. `docs/app-review/apparatus.md`'s owner-decision flags
(AP2-22, AP2-23, AP2-49, AP2-50, AP2-51) re-confirmed present in
`KNOWN_LIMITATIONS.md` under "Apparatus Events — What the First Release
Leaves Out" and the two "Decisions From App Review" headings; none
re-raised. This file's own pass 1–28 history carries nothing `OPEN` or
`FLAGGED` (re-grepped for `🚩`/`OPEN`/`FLAGGED`, zero hits).

### Scope and delta

Baseline: pass 28's merge commit (PR #5156, `c4512d364c`) to current
`origin/main` (`70a01c34fd`) — **1,206 commits**. Every route
re-enumerated by an independent AST walk over all three endpoint files
(function defs whose decorator calls an HTTP-method attribute on `router`),
compared against pass 28's own counts rather than trusted from them:
`apparatus.py` **86** (down from 95 — PR #5182's prior removal of the four
`/custom-fields` endpoints, confirmed via `git log` to already be off pass
28's own baseline and merely never re-counted since, plus this delta's own
removal of the five `/report-configs` endpoints — `9` routes removed in
this delta, matching `95 − 86 = 9` exactly, not `10`, since the
custom-fields removal was a prior, already-landed change), `nfc_tags.py`
**11** (unchanged), `apparatus_events.py` **24** (up from 23 — the new
`POST /events/{event_id}/crew-message`). 121 total.

`git diff --stat` against this feature's full declared file set (every
backend and frontend path this file's header names) shows real, substantial
content in `apparatus.py`, `apparatus_service.py`, `evoc_level_service.py`,
`apparatus_events.py`, `apparatus_event_service.py`,
`apparatus_seat_call_service.py`, `apparatus_seat_request_notices.py`,
`models/apparatus_event.py`, `schemas/apparatus_event.py`, and fourteen
`modules/apparatus`/`components/event-detail`/`pages` frontend files.
`nfc_tags.py`, `nfc_tag_service.py`, `driver_exception_service.py`,
`external_apparatus_service.py`, `nfc_card_admin_service.py`,
`nfc_card_status_sync.py` and `mcp/tools/apparatus.py` are 0 diff
(confirmed individually with `git diff --stat`, not inferred from the
absence of a file in the combined stat).

Three sources account for the whole delta, each read against the checklist
directly rather than taken on its own commit message:

- **PR #5583, "Build the apparatus, event crew and equipment check owner
  decisions"** (merged 2026-12-23 as `80797903b`; commits `21047ebc`,
  `03f664be`, `ce78115f`, `b6efd434`) — the bulk of the delta. Built the
  "Message crew" and seat-overlap owner decisions `KNOWN_LIMITATIONS.md`
  already recorded as pending, plus AP2-13/AP2-14 correctness fixes and the
  report-configs removal:
  - **A new seat-overlap guard, AP2-23's own "warn and let the coordinator
    override" decision, built soundly.** `OverlappingSeat` (a `ValueError`
    subclass, `apparatus_event_service.py:144-150`), `_overlapping_night`
    (`:1279-1332`) and `_assert_no_overlap` (`:1352-1358`) refuse — or, for
    a coordinator who has set `override_overlap`, merely warn about — a
    member already crewing another night's apparatus at the same time.
    **Locking order traced by hand for a cross-event deadlock, not just
    read:** every seat-mutating method (`claim_seat`, `release_seat`,
    `assign_seat`, `approve_request`) takes its own event's row lock first
    (`_get_event(..., lock=True)`), which serializes every concurrent
    operation _within_ one event through that single lock. The only
    cross-event race is two coordinators seating the **same** member on
    **two different** nights at once; `_overlapping_night`
    (`:1286-1293`) locks that member's own `User` row
    (`with_for_update()`) _before_ locking any seat row in the other
    event. Because both transactions must acquire that same `User` row
    before touching a seat outside their own event, whichever gets it
    first finishes its cross-event seat-row reads while the other blocks
    — there is no point at which each transaction holds a seat row the
    other one wants, so the classic two-seat AB/BA deadlock this pattern
    exists to prevent (Pitfall #27) cannot occur. `crewing_at_the_same_time`
    (`:1329-1350`) is a separate, unlocked, informational read used only to
    filter who to _notify_ about an opened seat — the actual claim still
    re-checks under the lock via `_overlapping_night`, so the unlocked read
    is not a decision point. The 409 the endpoint raises carries a
    `code: "seat_overlap"` the frontend keys off (`seatOverlap.ts`) to ask
    the coordinator via `useConfirm()` (Pitfall #16-compliant — no
    `window.confirm`) before resending with the override.
  - **A new, permission-gated "Message crew" feature, AP2-22's cross-
    reference now fully built.** `POST /events/{event_id}/crew-message`
    (`apparatus_events.py:1096-1133`) is gated on
    `apparatus_events.manage` alone (not an OR with `.signup` — a
    coordinator-only action, matching every other crew-write route) and
    audit-logs the recipient/emailed counts after the send succeeds.
    `ApparatusCrewMessageService.send` (`apparatus_crew_message_service.py`)
    org- and event-scopes its own lookups throughout, refuses a draft or
    cancelled night (a draft night is hidden from members, so a message
    about it would name a time they cannot open), caps the message at 2000
    characters on **both** ends (`MAX_MESSAGE_LENGTH` server-side,
    `CrewMessageRequest`'s `Field(..., max_length=2000)` and the dialog's
    own `maxLength`), HTML-escapes the member-supplied text before
    splicing it into the outgoing email body (`_html.escape`, not a raw
    f-string into HTML), and narrows the crew list to a restricted night's
    live audience before mailing (`EventAudienceService.keep_audience`) —
    a coordinator may have seated someone who has since left the audience;
    the seat stays but the mail does not. `CrewBoardResponse.last_crew_message`
    (the stored message **text** — the only sensitive field this feature's
    delta adds) is populated only `if viewer.can_manage`
    (`apparatus_events.py:327`, mirroring the existing `last_seat_call`
    gate) — a non-coordinator crew member never receives another member's
    private crew note through the board response. Followed every call site
    through `send_email(...)`'s `db=`/`template_type=` additions and
    confirmed they are plumbing for the existing outbound-template system,
    not a new data-exposure surface.
  - **AP2-13 (reading corrections) — the full fix, not merely the fuel-log
    half pass 27 reviewed.** `ApparatusService._settle_readings`
    (`apparatus_service.py:908-958`) now backs `update_apparatus`: a
    lowered `current_mileage`/`current_hours` is refused with a 400 unless
    `reading_correction_reason` is given, and the correction is
    audit-logged (`log_audit_event`, `event_type:
"apparatus_reading_lowered"`) with the old/new values and the stated
    reason. The read it judges against is taken under
    `with_for_update=True` (`apparatus_service.py:779-782`) _before_ the
    comparison, closing the exact race this id names: a fuel log raising
    the reading between the page loading and the coordinator's save no
    longer gets silently rolled back by a stale lower value. The sibling
    fuel-log path (`_advance_meter`, `apparatus_service.py:1663-1683`) goes
    further still — the comparison is made by the `UPDATE` statement itself
    (`or_(column.is_(None), column < reading)`) against the row as it
    stands when that statement runs, not against any copy loaded earlier,
    so two fills racing on different meters cannot have one overwrite the
    other's real advance. `change_apparatus_status`'s own mileage/hours
    bump (`:1013-1021`) was changed from `or` (which would silently accept
    a client-sent `0` as "no reading given" — a latent bug, now fixed as a
    byproduct) to an explicit `is not None` check, and now only ever raises
    a reading there too, consistent with the rest of this fix.
  - **AP2-14 (operator reactivation) — closed for the edit path, not only
    create.** `update_operator`'s new guard
    (`apparatus_service.py:1874-1881`) re-runs the current-member check
    (`_is_current_member`, extracted as a shared helper from
    `create_operator`'s own inline query) whenever `is_active` or
    `is_certified` flips from false to true, closing the gap where a
    former member's dormant operator record could be reactivated without
    re-checking membership — the create-time guard pass 1 already covered
    only blocked a _new_ row, not re-flipping an old one.
  - **Two narrower read gates for a suspended member**, following the
    Facilities-pass (pass 22/FAC-12) suspension-policy fold-in pattern:
    `check_evoc_eligibility` now 403s a suspended caller checking anyone
    but their own eligibility (`apparatus.py:3271-3277` — `scheduling.view`
    stays with a suspended member for their own shifts, not another
    member's driving level); `list_driver_exceptions` silently narrows a
    suspended caller's own `user_id` filter to themselves
    (`apparatus.py:3384-3388`) rather than 403ing, since the department's
    exceptions carry other members' justifications. Both use the existing,
    already-reviewed `is_suspended()` from `suspension_policy.py`.
  - **The `/report-configs` endpoints and service methods removed —
    an owner decision, not flagged, since the pattern (dead CRUD, no
    screen) exactly matches PR #5182's prior, already-reviewed
    custom-fields removal.** Confirmed by grep: no frontend file under
    `frontend/src/` references `report-config`/`reportConfig`/
    `ReportConfig` (the apparatus sense; `modules/reports/*` is an
    unrelated, pre-existing feature with its own identically-named but
    distinct concept). The `ApparatusReportConfig` model and its table are
    left in place, unreferenced by any endpoint or service method — a
    cleanup opportunity, not a security concern, since an orphaned table
    with no reachable writer or reader is not an attack surface; noted,
    not flagged, because removing a model with no code change to review is
    outside what a security pass fixes.
  - **Tests removed alongside: all legitimate, re-verified against the
    diff rather than taken on faith (CLAUDE.md "no test is deleted to make
    it pass").** `test_apparatus_request_camelcase.py` (25 lines) and
    `test_xc1_operations_finance.py::TestApparatusReportConfigIdLists`
    (163 lines) tested the two removed schema classes and the removed
    `create_report_config`/XC-1 FK-validation method respectively — both
    no longer exist to test. No test of surviving code was deleted.
- **A small, unrelated locking fix** (commit `8bd027cb`, "Create first-visit
  defaults once when several browsers open a screen") — `EvocLevelService`'s
  `seed_defaults` (`evoc_level_service.py:75-121`) now takes the shared
  `FIRST_USE_DEFAULTS` organization-scoped lock (`lock_organization_scope`,
  an existing, already-reviewed cross-cutting primitive — see
  `app/utils/org_locks.py`) before a second, locking re-check of "does this
  org already have an EVOC ladder", replacing a `try`/`except
IntegrityError`/`rollback` pattern that worked but discarded a failed
  insert's work on every race rather than avoiding the race. Correctly
  serializes two simultaneous first-reads (two browser tabs) rather than
  letting the loser's transaction fail and retry implicitly.
- **A few small touch points from the cross-cutting restricted-events
  feature** (PR #5478 and its own extensive, already-Codex-reviewed round
  of fixes) — reviewed only at the boundary this file's own declared code
  crosses, since the feature's session-wide audience rule itself is that
  PR's own scope, not this one's:
  - `ApparatusEventService`'s conflict check and the new
    `_overlapping_night` both query with `INCLUDE_RESTRICTED: True` (so a
    restricted night's apparatus commitment still blocks a double-booking)
    but return `PRIVATE_MEETING_TITLE` in place of the real title when the
    matched event is restricted — the coordinator learns the truck is busy
    without learning what it is busy with.
  - `ApparatusSeatCallService.eligible_nights` now excludes
    `Event.is_restricted` nights outright (a seat call is a broadcast to
    the general membership, so a restricted night is never advertised to
    it), and `apparatus_seat_request_notices.py`'s answerer/decision mail
    (`_answerers_in_audience`, the `outside` set built in `_tell_members`)
    filters a restricted night's recipients to its live audience, falling
    back to an events manager when nobody in the audience can answer.
    Traced both to confirm they fail closed (excluded/filtered by default,
    not opted out of by default) rather than merely reading the diff.

### Standing findings re-verified

No open finding exists for this feature entering or leaving this pass.
AP2-4 remains resolved since pass 21. AP2-22, AP2-23, AP2-49, AP2-50 and
AP2-51 are all owner-decision flags confirmed present in
`KNOWN_LIMITATIONS.md` (AP2-22/23 are now also confirmed **built**, per the
"Message crew"/seat-overlap sections above, matching the "every list in
this section is confirmed as built" owner decision of 2026-12-22 already
recorded there) — not re-raised here.

### Scope-header correction (pass 29)

`apparatus_crew_message_service.py` implements the whole of the "Message
crew" feature's business logic and is called only from `apparatus_events.py`
(already in this file's declared scope), but was never itself named in this
file's header — a gap, not a finding, since every route that reaches it was
still covered by this feature's own route enumeration and its service-layer
content is reviewed above for the first time this pass. Added to the
**Backend** line so a future pass's diff against the declared file set does
not silently miss a change to it.

### Findings (pass 29)

**0 fixed, 0 new findings.** The entire in-scope delta since pass 28 is
either already-fixed, already-tested owner-decision work (PR #5583),
re-verified sound end-to-end rather than trusted from its own commit
message — the seat-overlap lock ordering was traced by hand for the
specific cross-event deadlock it exists to prevent, not merely confirmed to
use `with_for_update()` — or a small, correctly-applied locking fix and a
few narrow, correctly-scoped touch points from another feature's own
security-reviewed work.

## Completion gate (pass 29)

| Check                                                                                                                                                                           | Result                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1, CI-pinned — installed explicitly; a stray 7.5.0 was on `PATH`)                                                                            | ✅ 0 violations                                                                                     |
| `black --check app/ tests/ alembic/` (26.10.1, CI-pinned — a stray 26.5.1 from a second install path shadowed it until reinstalled with `pip install --force-reinstall --user`) | ✅ clean, 4,249 files unchanged                                                                     |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                               | ✅ clean                                                                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                               | ✅ single head (952 revisions, `c6e80b4f1a97`)                                                      |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                               | ✅ up to date                                                                                       |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                           | ✅ 0 errors/warnings (368 routes)                                                                   |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_apparatus"`)                                                                               | ✅ 1,792 passed, 1 skipped (`py_vapid`), 0 failed                                                   |
| `cd frontend && npm ci`                                                                                                                                                         | ✅ (worktree's `node_modules` was missing)                                                          |
| `cd frontend && npm run typecheck`                                                                                                                                              | ✅ 0 errors                                                                                         |
| `cd frontend && npm run lint`                                                                                                                                                   | ✅ 0 errors, 6 pre-existing warnings (under the max-warnings-10 gate, none in this feature's files) |
| `npx vitest run src/modules/apparatus src/pages/apparatus-events src/components/event-detail/apparatus-crew src/components/event-detail/EventApparatusCrewCard.test.tsx`        | ✅ 27 files, 260 passed                                                                             |

**Local-environment gap closed, not part of the diff.** The scoped pytest
run first failed 121 of 1,913 selected tests on `(1054, "Unknown column
...")` across 49 columns spanning 32 tables — this worktree's long-lived
test database (0 rows in `organizations`; not a department's data) predates
the 1,206-commit window's migrations by far more than any single prior
pass's gap. Closed by comparing `Base.metadata` against the live schema with
SQLAlchemy's own inspector (not by hand, and not by the blunter
`DROP DATABASE` conftest otherwise documents — the auto-mode permission
classifier declines a `DROP DATABASE` as a destructive action, so the
narrower, strictly additive `ALTER TABLE ... ADD COLUMN` for each of the 49
columns, each matching its model-declared type exactly, was used instead);
re-run went to 1,792 passed, 0 failed.

---

## Pass 29, first reading (2026-12-22, watchdog pickup, before #5603 merged) — custom fields retired, crew messaging and list expirations added, restricted-event audience plumbed through seat/notice paths; 0 fixed, 0 new findings

Step 0: `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`
filtered to `claude/security-review-*` returned zero results. PR #5500
(Feature 12, Facilities, pass 22) was confirmed merged
(`merge_commit_sha: 76f9523128`, `origin/main`'s tip at the start of this
iteration). `PROGRESS.md`'s rotation table had rows 00–12 `✅` and row 13
(this feature) as the next `⬜`, now `🔄`.

**Watchdog pickup:** this iteration ran in an isolated git worktree,
dispatched by the parent watchdog session (the dedicated
`/loop 30m /security-review` session was reported unreachable). Row 13
(Apparatus & NFC) was confirmed the next `⬜` row on a freshly fetched
`origin/main` and became this iteration's work, now `✅ (pending this PR's
merge)`.

### Prior art loaded (not re-derived)

`CHECKLIST.md`'s seven dimensions re-read directly. `docs/module-audit/apparatus.md`'s
one item (AP-1, FK validation) remains `✅ FIXED`, unchanged. `docs/app-review/apparatus.md`
is still at its pass 9 (2026-12-09), already absorbed by this file's own pass
28 (2026-12-12) — no newer app-review pass exists to absorb this time. This
file's pass 1–28 history carries nothing `OPEN` or `FLAGGED` (re-grepped,
zero hits).

### Scope and delta

Baseline: pass 28's merge (PR #5156, `c4512d364c`) to current `origin/main`
(`76f9523128`) — 2,096 commits (the worktree needed `git fetch --unshallow`
first: a shallow clone's boundary commit otherwise makes an unrelated,
same-day commit look like it recreates this feature's files from scratch,
which it does not — confirmed by `git cat-file -p` on the misleading commit
and discarded once full history was fetched). `git diff --stat` against this
feature's full declared file set shows a real delta confined to backend
services/endpoints/models/schemas plus the `modules/apparatus` and
`event-detail/apparatus-crew` frontend trees — **23 files touched**, net
roughly 1,000 insertions / 460 deletions. Route counts re-confirmed by a
fresh AST walk of all three endpoint files, **not** compared by eye against
the prior write-up: **apparatus.py 91** (down from 95 — the four
custom-field routes removed below), **nfc_tags.py 11** (unchanged),
**apparatus_events.py 24** (up from 23 — the one new crew-message route).
`nfc_tag_service.py`, `nfc_card_admin_service.py`, `nfc_card_status_sync.py`,
`evoc_level_service.py`, `driver_exception_service.py`,
`external_apparatus_service.py`, `mcp/tools/apparatus.py`,
`utils/apparatus_nfpa.py` and `utils/apparatus_ref.py` are 0 diff.

Four sources account for the whole delta:

- **Retire apparatus custom fields** (owner decision 2026-12-12, AP2-15,
  `82352ca576a9` + the matching `apparatus.py`/`apparatus_service.py`/
  `schemas/apparatus.py`/`models/apparatus.py`/frontend `api.ts`/`types/index.ts`
  deletions). The four CRUD routes, the service's five custom-field methods,
  the `ApparatusCustomField` model and `CustomFieldType` enum, and every
  frontend reference are gone together — confirmed no dangling reference
  survives (`grep -rn "custom_field\|CustomField"` over `apparatus.py`,
  `apparatus_service.py`, `schemas/apparatus.py`, `models/apparatus.py`:
  zero hits). The migration drops the table and the JSON column, guards each
  step on existence (safe to run twice, safe on a database missing either
  already), and its downgrade is a frozen copy of the dropped table's exact
  shape — consistent with `KNOWN_LIMITATIONS.md`'s AP2-15 entry, which this
  pass confirms already reads "✅ Decided and fixed 2026-12-12," not a stale
  "open" or "in progress."
- **Message crew** (new sub-feature, `apparatus_crew_message_service.py` +
  `POST /events/{event_id}/crew-message` + `apparatus_event_crew_messages`
  table, `7d2f9a41c6e3`). Read end to end against the checklist rather than
  taken on its commit message:
  - **Tenant isolation / org scoping.** Every query in
    `ApparatusCrewMessageService` filters `organization_id` explicitly
    (`_crew`, `last_message`, `send`'s own `Event`/`EventApparatusPlan`
    lookup) — no by-id read reaches an object without an org filter in the
    same query.
  - **Authorization.** The route gates on `apparatus_events.manage`
    (`apparatus_events.py`), matching the sensitivity of emailing an
    arbitrary message to a list of members — not a `.view`-level action.
  - **Abuse resistance.** `MAX_MESSAGE_LENGTH = 2000` is enforced in both the
    service (`ValueError` past the cap) and the Pydantic schema
    (`CrewMessageRequest(..., max_length=2000)`) — belt and suspenders, not
    the only check.
  - **Injection / untrusted output.** The email body runs the message and
    the event title through `html.escape` before interpolating into the
    HTML body (`_html.escape(text)`, `_html.escape(event.title)`,
    `_html.escape(when)`, `_html.escape(url)`) — no raw user text reaches the
    HTML a member's mail client renders. The frontend dialog renders the
    draft in a plain `<textarea>`, never `dangerouslySetInnerHTML`.
  - **Notification-channel discipline (Pitfall #18).** The docstring states
    it explicitly and the code matches: the send is an email plus an in-app
    `NotificationLog`, never an SMS — there is no `SmsAlert` entry and no
    `SMSService` call anywhere in the file.
  - **Data exposure in the audit log.** `log_audit_event`'s `event_data`
    carries `event_id`, `recipients`, `emailed` — counts, not the message
    text or the recipient list, so a crew message never becomes PHI/PII
    sitting in the audit log.
  - **State checks.** `send` refuses a cancelled or draft night
    (`ValueError`) and an empty crew, before any row is written or any email
    queued; `is_draft` was added to `CrewBoardResponse` and the card's own
    frontend fix (`1b931d4d9d`, same day, already landed and re-verified
    here) hides the button on a draft night so the UI and the server agree.
  - **Idempotency.** The docstring states sending again is a deliberate,
    unenforced choice (Pitfall #36 is about an _unwanted_ repeat; a
    coordinator sending a correction on purpose is not that), and each send
    is its own row rather than an update, so two coordinators sending at once
    simply produce two recorded messages and two emails — no lost-update, no
    corrupted "last message" (ties broken by `sent_at` to the microsecond,
    `DATETIME(fsp=6)`, plus `id DESC`).
  - **Model/migration.** `sent_by` is `ForeignKey(..., ondelete="SET NULL")`
    with `nullable=True` (Pitfall #2); the migration guards table creation on
    `create_all` already having built it (Pitfall #26) and its `downgrade` is
    a plain `DROP TABLE IF EXISTS`.
- **Apparatus list expirations** (`grade_apparatus_expirations`,
  `to_graded_list_items`, `ApparatusExpiration`/`ApparatusListItem` schema
  fields, `ApparatusExpirations.tsx`). Grading happens once, on the backend,
  from `resolve_org_today` (the department's local calendar date, not the
  server's near-midnight UTC) — the frontend component only chooses which
  already-graded entries to show, so the list cannot disagree with the fleet
  summary's own "expiring soon" count on the same window
  (`APPARATUS_EXPIRING_SOON_DAYS = 60`, shared by both). No new data
  exposure: `ApparatusListItem` already carried every expiration date column
  as a plain field before this pass; grading adds a computed standing, not a
  new readable field. An archived unit gets an empty `expirations` list
  (`grade_apparatus_expirations` returns `[]` when `is_archived`), matching
  the fleet summary's own exclusion of archived units.
- **Restricted-event audience plumbed through apparatus/seat paths**
  (Feature 16's own audience-restriction feature, `3ce5610c02`/`568b2e66cc`,
  landed 2026-12-20/21; this feature absorbs the call sites inside its own
  service files). Traced every touched call site, not assumed sound from the
  commit message:
  - `ApparatusEventService.update_night_plan`'s seat-assignment path now
    refuses to seat a member outside a restricted night's audience
    (`EventAudienceService(...).keep_audience`, raising `ValueError` on a
    miss) — closes what would otherwise be a route to crew a member onto a
    night whose existence they are not meant to know about.
  - Conflict-check results (`check_conflicts`) show `PRIVATE_MEETING_TITLE`
    instead of a restricted event's real title when the query's
    `INCLUDE_RESTRICTED` execution option is needed only to detect the
    conflict exists, not to read it — a coordinator sees "a private meeting
    conflicts" rather than the restricted event's actual subject.
  - `ApparatusSeatCallService`'s self-signup query now excludes
    `Event.is_restricted` nights outright — a seat call is addressed to
    members generally, so a restricted night is never advertised to anyone
    outside its audience in the first place.
  - `apparatus_seat_request_notices.py`'s `_answerers_in_audience` and the
    new `outside` set in `_tell_members` both filter notification recipients
    against `keep_audience`, letting through only in-audience members plus
    anyone holding `events.manage` — a seat-request notice for a restricted
    night can no longer email its title/time to someone outside the
    audience, matching the crew-message service's own "the seat stays, the
    mail does not" rule for a member who has since left the audience.
  - The two "boundary touch" frontend files this feature's own header names
    (`EventDetailPage.tsx`, `pages/scheduling/CrewBoardSlot.tsx`) both show
    real diffs since pass 28, but neither diff contains anything apparatus-
    or crew-related (confirmed by `git diff ... | grep -i apparatus\|crew`,
    zero hits on both): `EventDetailPage.tsx`'s changes are Events/Outreach's
    own (volunteer arrival time, virtual-meeting link, photo-consent badge),
    and `CrewBoardSlot.tsx`'s are Scheduling's own medical-clearance badge —
    both are other features' changes landing in a file this feature happens
    to share, not a delta this feature owns. Noted as 0-diff-for-this-feature
    rather than silently passed over, per this file's own convention for
    boundary files.
- **Frontend-only, no security surface:** the apparatus form route's
  permission gate was split into a nested `ProtectedRoute` pair
  (`APPARATUS_ENTRY_PERMISSIONS = ['apparatus.view', 'apparatus.manage']`
  outer, `['apparatus.edit', 'apparatus.manage']` inner) — a routing/UX
  change only; the real boundary is still the backend's own
  `require_permission` on the create/update endpoints, unchanged. Dead
  frontend API-client methods nothing called (`getType`,
  `getArchivedApparatus`, custom-field CRUD, `createDocument`, `getLevel`)
  were removed alongside the custom-fields retirement and in the repo-wide
  "remove unused client methods" pass (`7fa0709f0e`, `9e92168f93`) — caught
  by `npm run typecheck`/`build` rather than by this review, since a removed
  method still called anywhere would be a compile error.

### Standing findings re-verified

No open finding exists for this feature entering or leaving this pass.
AP2-4 remains resolved since pass 21; AP2-22–25, AP2-30, AP2-49, AP2-50 and
AP2-51 remain owner-decision flags already present in `KNOWN_LIMITATIONS.md`
(re-confirmed present, not duplicated here). AP2-15 is now `✅ Decided and
fixed 2026-12-12` in `KNOWN_LIMITATIONS.md`, matching this pass's own
confirmation that the custom-fields removal left no dangling reference.

### Findings (pass 29)

**0 fixed, 0 new findings.** The entire in-scope delta since pass 28 — a
clean, owner-decided removal; a new messaging sub-feature with org scoping,
permission gating, length caps and HTML-escaping all present; a
backend-graded list enhancement with no new data exposure; and a
cross-feature audience-restriction integration that closes rather than
opens an information-leak path — was read end to end against the checklist
and found sound. Two files this feature's header names as frontend boundary
touches (`EventDetailPage.tsx`, `CrewBoardSlot.tsx`) changed since pass 28
for reasons entirely outside this feature's concern (Events/Outreach and
Scheduling's own work landing in a shared file), confirmed by diff content
rather than assumed from the file list.

## Completion gate (pass 29)

| Check                                                                                                                                                                    | Result                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.4.1, CI-pinned)                                                                                                                         | ✅ 0 violations                            |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                           | ✅ clean, 4,134 files unchanged            |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                        | ✅ clean                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                        | ✅ single head (931 revisions)             |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                        | ✅ up to date                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                    | ✅ 0 errors/warnings (366 routes)          |
| Scoped backend pytest (`-k "apparatus or nfc"`)                                                                                                                          | ✅ 1,559 passed, 1 skipped (`py_vapid`)    |
| `npm ci` (repo root)                                                                                                                                                     | ✅ (worktree's `node_modules` was missing) |
| `cd frontend && npm run typecheck`                                                                                                                                       | ✅ 0 errors                                |
| `cd frontend && npm run lint`                                                                                                                                            | ✅ 0 errors/warnings                       |
| `npx vitest run src/modules/apparatus src/pages/apparatus-events src/components/event-detail/apparatus-crew src/components/event-detail/EventApparatusCrewCard.test.tsx` | ✅ 27 files, 253 passed                    |

---

## Pass 28 (2026-12-12) — real delta since pass 27: app-review's own B2 pass 9 (18 fixed, 3 flagged) plus a crew-carry-over addition, both re-verified sound rather than re-implemented; 0 fixed, 0 new findings

Step 0: `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f per_page=100`
filtered to `claude/security-review-*` returned zero results (four unrelated
open PRs: a trainer-card feature, a Member Guide docs PR, and two Dependabot
PRs). PR #4940 (this file's own pass 27) was confirmed merged directly
(`gh api repos/thegspiro/the-logbook/pulls/4940` → `merged: true`,
`merged_at: 2026-12-05T03:21:30Z`) and PR #5154 (Feature 12, Facilities,
pass 21) was confirmed merged (`merged: true`, `merged_at:
2026-12-12T00:48:44Z`) — `git fetch origin main` showed `7844d286e` as
`origin/main`'s tip, which is `a2cfcfa1c`'s (PR #4940's merge) descendant.
`PROGRESS.md`'s rotation table had rows 00–12 `✅` and row 13 (this
feature) as the next `⬜`, now `🔄`.

### Prior art loaded (not re-derived)

`CHECKLIST.md` and `SEC-00-cross-cutting-baseline.md`'s own pass 22 section
re-read directly: all 13 standing sweep classes clean, 227+97 cross-cutting
guard tests passing, route count 355. `docs/module-audit/apparatus.md`'s one
item (AP-1, FK validation) is `✅ FIXED`, unchanged. `docs/app-review/apparatus.md`
gained a new **Pass 9** section (2026-12-09) since this file's pass 27 — 18
fixes (AP2-31 through AP2-48, one id spanning both a backend and a frontend
symptom) and three owner-decision flags (AP2-49/50/51, already mirrored into
`KNOWN_LIMITATIONS.md` and confirmed present there this pass). AP2-22–25 and
AP2-30 are restated there as "unchanged" from passes 6–8, also already
mirrored. This file's own pass 1–27 history carries nothing `OPEN` or
`FLAGGED` (re-grepped for `🚩`/`OPEN`/`FLAGGED`, zero hits); AP2-4 remains
resolved since pass 21.

### Scope and delta

Baseline: pass 27's merge commit (PR #4940, `a2cfcfa1c`) to current
`origin/main` (`7844d286e`) — 1,633 commits. `git diff --stat` against this
feature's full declared file set (every backend and frontend path this
file's header names) shows **18 files touched**, 738 insertions / 125
deletions: `apparatus.py` (+218/−16), `apparatus_event_service.py`
(+107/−6), `apparatus_seat_call_service.py` (+1/−1), `apparatus_seat_request_notices.py`
(+1/−1), `apparatus_service.py` (+120/−19), `evoc_level_service.py` (+17),
nine `modules/apparatus` frontend files, and three `EventDetailPage.tsx` /
`EventsAdminHub.tsx` / `eventsAdminTabs.ts` boundary-touch files.
`nfc_tags.py`, `nfc_tag_service.py`, `apparatus_events.py`,
`driver_exception_service.py`, `external_apparatus_service.py`,
`nfc_card_admin_service.py`, `nfc_card_status_sync.py`, `mcp/tools/apparatus.py`,
`models/apparatus_event.py` and `schemas/apparatus_event.py` are 0 diff.
Route counts re-confirmed by a fresh AST walk of all three endpoint files
(not compared by eye against the prior write-up): **apparatus.py 95** (up
from 94 — the one new route, below), **nfc_tags.py 11**, **apparatus_events.py
23**, both unchanged from pass 27. No apparatus/NFC-touching Alembic
revision landed in the window (`git diff --name-only` over
`backend/alembic/versions/` for the 26 new migration files, grepped for
`apparatus|nfc|evoc|driver_exception`: the two incidental hits are a History
Stations doc comment and a shift-email-template string, neither a schema
change to this feature's tables).

Two sources account for the whole delta:

- **app-review's own B2 pass 9** (2026-12-09, PR #4974/`710fb7d1b` + the
  AP2-48 owner decision in `b0010daac`) — `apparatus.py`,
  `apparatus_service.py`, `evoc_level_service.py`, and nine `modules/apparatus`
  frontend files. Already fixed and tested by that pass; re-read directly
  against the checklist rather than trusted from its own verdict:
  - **AP2-31/AP2-32/AP2-34–36/AP2-48 (tenancy and update-path correctness)**
    — every rewritten `setattr` loop now goes through `apply_updates(...,
skip={"id", "organization_id"})` (`apparatus_service.py:269, 416, 826,
1252, 2636, 2779, 2954`), which still never lets a client overwrite
    `organization_id` or `id` — the two keys that matter for tenant
    isolation — and the new `_assert_component_on_apparatus` helper
    (`apparatus_service.py:2713-2729`) and `restore_component`
    (`apparatus_service.py:2803-2819`) both resolve the component through
    the existing org-scoped `get_component(component_id, organization_id)`
    (`apparatus_service.py:2732-2742`, `.where(... == str(organization_id))`
    unchanged) before touching it, so the new code reaches no row a prior
    query in the same method had not already proven to be in the caller's
    org. `restore_component`'s route (`apparatus.py:3268-3291`) gates on
    `apparatus.manage`, matching the archive route it mirrors and AP2-48's
    own fix (the update schemas now refuse `isActive` with a 422 rather than
    letting an `apparatus.edit` holder archive through PATCH).
  - **AP2-33 (EVOC level delete)** — the new operator-holder check
    (`evoc_level_service.py:275-290`) filters
    `ApparatusOperator.organization_id == organization_id` alongside the
    `evoc_level_id` match, so it cannot be fooled by an operator row in
    another org sharing a level id (level ids are themselves org-scoped
    already, by the unchanged lookup above this block, so this is a second,
    redundant org filter rather than the only one — belt and suspenders, not
    a new boundary).
  - **Deadlock-retry additions to the two photo-upload routes**
    (`apparatus.py:1802-1925, 1959-1990`) — `_reload_after_deadlock`
    (`apparatus.py:1879-1908`) re-fetches the signed-in user by
    `User.id == user_id, User.organization_id == organization_id` — both
    values captured from `current_user` before the retry loop, never from
    anything the retried request body carries — so a deadlock-triggered
    reload cannot attach the session to a different user or org. Confirmed
    the loop's exit path: `_DEADLOCK_ATTEMPTS = 3`, and the final attempt's
    `OperationalError` is re-raised rather than swallowed, so a persistent
    deadlock still surfaces as a 500 rather than silently dropping the
    upload.
  - **Frontend fixes (AP2-37-47 touch points reflected here as the
    `modules/apparatus` diff)** — failed-tab/failed-type/failed-approver
    error states, touch-target sizing, and `break-all` wrapping on asset
    tags and serial numbers. No auth, tenancy, or data-exposure surface:
    every changed component reads data the page's own org-scoped fetch
    already returned: nothing new is requested, and no response field is
    newly rendered that was not already part of the same typed response.
- **A crew-carry-over addition to `apparatus_event_service.py`** (PR
  "Bring a request's apparatus crew back when it is re-scheduled after a TBD
  postponement", `445b663b2`) — two new methods, `check_carry_over_conflicts`
  and `carry_over_plan` (`apparatus_event_service.py:687-816`), called from
  `event_requests.py`'s `schedule_request` (Feature 16's own scope, touched
  here only as the caller of new code in this feature's service file).
  Traced both ends of the call, not just the new method bodies:
  - **Tenant isolation.** `carry_over_plan(source_event_id, target_event_id,
organization_id)` re-resolves both ids through `get_plan(...,
organization_id)` and `_plan_row(..., organization_id)`
    (`apparatus_event_service.py:901-924, 1125-1134`, both unchanged,
    `.where(EventApparatusPlan.organization_id == str(organization_id))`)
    before copying anything, so even if a caller ever passed an
    out-of-org id the method would silently no-op (return `None`) rather than
    cross a tenant boundary. The actual caller
    (`event_requests.py:1885-1912`) only ever passes
    `stood_down_event.id` and the newly created `event.id` — both resolved
    through `get_linked_calendar_event`, which the service module's own
    docstring (`event_request_service.py:1913-1915`) states re-scopes by
    `event_request.organization_id` "even though the id was stored by this
    pipeline", and `event_service.create_event(organization_id=
current_user.organization_id, ...)` respectively — so no client-supplied
    id reaches either parameter unchecked.
  - **Separation of duties.** The caller gates the copy on
    `apparatus_events.manage` (`may_carry_crew =
user_has_permission(current_user, "apparatus_events.manage")`,
    `event_requests.py:1720-1723`), separately from the `events.manage`
    the whole endpoint requires — a documented, deliberate narrowing ("a
    request's link can be pointed at any event in the department, so
    without this the copy would let events.manage alone commit an
    apparatus"), consistent with this feature's existing
    apparatus-vs-events permission split.
  - **Idempotency / locking.** `EventApparatusPlan` carries a unique index on
    `event_id` (`ux_event_apparatus_plans_event`,
    `models/apparatus_event.py:300-303`, unchanged), so two concurrent
    copies onto the same target event cannot both succeed — the second's
    flush raises `IntegrityError` rather than creating a duplicate plan.
    `carry_over_plan` also checks `_plan_row(target_event_id, ...) is not
None` first and no-ops rather than erroring on the ordinary (sequential)
    case, matching its own docstring ("a second call cannot give an event
    two crews"). No new row lock is taken or needed: the method is called
    once, synchronously, inside `schedule_request`'s existing transaction,
    with no read-then-write decision of its own that a concurrent call to
    _this_ method could race (unlike a seat claim or `update_night_plan`,
    it does not read "is anyone seated" and act on it — it copies template
    rows wholesale or not at all).
  - **Out-of-scope observation, not an AP finding.** `schedule_request`
    itself (`event_requests.py:1639-1783`) reads the request's status,
    checks the transition is legal, and only commits at the very end of the
    handler with no row lock on the `EventRequest` in between — a
    double-submission of the same PATCH (a double-click) could have both
    requests pass the transition check before either commits, each then
    creating its own calendar `Event` and calling `carry_over_plan` with a
    _different_ `target_event_id`, so the unique index above would not even
    fire: the result is two calendar entries for one request, not a
    cross-tenant or data-corruption defect. This is a pre-existing gap in
    `event_requests.py`'s own concurrency handling (Feature 16's principal
    file), not introduced by this delta and not in this feature's scope;
    noted here only because tracing the new call required reading the
    caller. Feature 16's own security pass is the right owner for it.

### Standing findings re-verified

No open finding exists for this feature entering or leaving this pass. AP2-4
remains resolved at pass 21; AP2-22–25, AP2-30, AP2-49, AP2-50 and AP2-51 are
all owner-decision flags already present in `KNOWN_LIMITATIONS.md` under
their respective "Apparatus — Decisions From App Review" headings (verified
present, not duplicated here). The full `apparatus.py`/`apparatus_events.py`/
`nfc_tags.py` route-by-route permission-sensitivity pass earlier passes
traced in full was not re-read endpoint-by-endpoint this pass beyond the
fresh AST route enumeration above (the files are 0 or near-0 diff since that
trace); re-confirmed by diff absence and the unchanged route/permission
listing, not re-derived from scratch.

### Findings (pass 28)

**0 fixed, 0 new findings.** The entire in-scope delta since pass 27 is
app-review's own already-fixed, already-tested B2 pass 9 work and a single
new crew-carry-over service method pair, both re-verified sound against this
feature's checklist: no tenant-isolation regression (every new/changed path
resolves its target through an org-scoped lookup before acting, traced
above), no locking/capacity regression (the one new idempotency surface —
`carry_over_plan` — is backed by a pre-existing unique index and has no
read-then-write decision of its own to race), and no new auth-boundary or
data-exposure surface in the touched frontend components. AP2-49/50/51
remain owner decisions, not security findings, and are already tracked in
`KNOWN_LIMITATIONS.md`.

## Completion gate (pass 28)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Result                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `flake8 app/ tests/ alembic/` (7.4.1, CI-pinned — `requirements.txt` currently declares 7.5.0, which is what was on `PATH`; installed 7.4.1 explicitly to match the Backend Lint job exactly rather than gate against a version CI does not run. Noted, not fixed: a one-line pin drift between `requirements.txt` and `ci.yml`, neither Apparatus-specific nor safely resolved without re-verifying the other version clean against the whole tree — worth a cross-cutting note at this rotation's next SEC-00 pass) | ✅ 0 violations under 7.4.1                |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅ clean, 3,858 files unchanged            |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ clean                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ single head (886 revisions)             |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ up to date                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅ 0 errors/warnings (355 routes)          |
| Scoped backend pytest (`-k "apparatus or nfc"`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅ 1,534 passed, 1 skipped (`py_vapid`)    |
| `cd frontend && npm ci`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅ (worktree's `node_modules` was missing) |
| `cd frontend && npm run typecheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅ 0 errors                                |
| `cd frontend && npm run lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ 0 errors/warnings                       |
| `npx vitest run src/modules/apparatus src/pages/apparatus-events src/components/event-detail/apparatus-crew src/components/event-detail/EventApparatusCrewCard.test.tsx`                                                                                                                                                                                                                                                                                                                                              | ✅ 26 files, 237 passed                    |

**Local-environment gap closed, not part of the diff.** The scoped pytest run
first failed 6 of 6 `test_apparatus_event_request_crews.py::TestCarryingTheCrewOver`/
`TestCarryOverIsSafe`/`TestMovingARequestWithACrew` tests on
`(1054, "Unknown column 'attendance_waiver_requests.series_batch_id'")` — this
worktree's long-lived `intranet_db` predates migration `afa94e7fe535`
(2026-12-10, adds that column `VARCHAR(36) NULL` plus an index, outside this
feature's own migration set but loaded by the same `AttendanceWaiverRequest`
model these tests' fixtures touch), the same missing-column class the
Inventory and Documents passes hit before this one. Closed with the
additive `ALTER TABLE attendance_waiver_requests ADD COLUMN series_batch_id
VARCHAR(36) NULL` plus the migration's own index, matching its declared type
exactly; re-run went to 1,534 passed, 0 failed.

---

## Pass 27 (2026-12-05) — real delta is app-review's own B2 pass 8 (night-unit swap fix, edit-night dialog, touch targets), re-verified sound rather than re-implemented; 0 fixed, 0 new findings

A fresh GitHub PR list for head branches starting with `claude/security-review-`
returned zero open results, and PR #4938 (Feature 12, Facilities, pass 20) had
already merged. `PROGRESS.md`'s rotation table had rows 00–12 `✅` and row 13
(this feature) as the next `⬜`, now `🔄`.

### Prior art loaded (not re-derived)

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md` re-read directly.
`docs/module-audit/apparatus.md`'s one item (AP-1, FK validation) is `✅ FIXED`.
`docs/app-review/apparatus.md` gained a new **Pass 8** section since this
file's pass 26 — its five fixes (AP2-26–29, one finding filed under two
symptoms) and one owner-decision flag (AP2-30, audit-trail parity between
claim/release and assign/clear, already mirrored into `KNOWN_LIMITATIONS.md`
by that commit, confirmed present there this pass) are the window's only real
content. This file's own pass 1–26 history carries nothing `OPEN` or
`FLAGGED` (re-grepped for `🚩`/`OPEN`/`FLAGGED`, zero hits); AP2-4 remains
resolved since pass 21.

### Scope and delta

Baseline: pass 26's merge commit (PR #4879, `a78ee0522`) to current `main`/HEAD
(`71a9f5556`) — 299 commits. `git diff --stat` against this feature's full
declared file set (every backend and frontend path this file's header names)
shows **exactly 4 files touched**: `apparatus_event_service.py`,
`EventApparatusCrewCard.tsx`, `EditNightDialog.tsx`, and
`EditNightDialog.test.tsx` (new). `apparatus.py`/`nfc_tags.py`/
`apparatus_events.py` (route files) are 0 diff; route counts re-confirmed by
a fresh AST walk (not compared by eye against the prior write-up): **94 / 11
/ 23**, unchanged from pass 26. `nfc_tag_service.py` and every other
declared service/model/schema file are 0 diff.

Three commits carry the delta, all from the same app-review PR (#4930, "App
review pass 8 — B2 apparatus: 5 fixed, 1 flagged"):

- `0cee81396` — `update_night_plan`'s unit-matching rewrite (the 500 on a
  unit swap, and a moved seat cascade-deleted with its old unit) — AP2-26.
- `6ab008fc4` — `EditNightDialog`'s `isDirty` fix and a confirm-before-decline
  warning when a save removes a seat someone has requested — AP2-27/28.
- `725a5253d` — `touch:min-h-11` / `touch-target-phone` added to the crew
  card's, `VolunteerSeatBoard`'s and `CrewBoardSlot`'s seat-action buttons —
  AP2-29.

Each was read against this feature's checklist rather than trusted from the
commit message or the app-review PR's own "Risk checks" section:

- **Tenant isolation (XC-1/XC-3) — unaffected.** `update_night_plan`'s new
  `_unit_for` helper (`apparatus_event_service.py:1891-1909`) only re-matches
  rows already loaded from `plan.units` — itself produced by
  `get_plan(event_id, organization_id)`, which is org- and event-scoped — so
  no new by-id lookup was introduced and no client-supplied id reaches a query
  this change didn't already reach. The call that validates every incoming
  apparatus id against the org (`self._assert_apparatus(...,
already_on_night=[str(unit.apparatus_id) for unit in plan.units])` at
  `apparatus_event_service.py:1858-1862`) is untouched by this diff — re-read
  directly at `apparatus_event_service.py:192-222` and confirmed still
  unconditional on `organization_id` with `kept` still drawn only from the
  org's own persisted `plan.units`, never from the client payload — so
  pass 26's AP2-17 finding (the archived-apparatus allowance cannot reach
  across tenants) still holds unchanged.
- **Capacity/locking (Pitfall #27) — unaffected.** `update_night_plan`'s call
  order (`_get_event(..., lock=True)` then `_lock_night_seats(...)`,
  `apparatus_event_service.py:1850` / `:1857`) is unchanged by this diff; the
  new unit-matching logic runs entirely after both locks are held, so it
  cannot introduce a new read-then-write window. No new "is anyone seated"
  decision was added — the existing filled-seat guard (raises `ValueError`
  for any seat with a `user_id` whose id is not in the incoming payload,
  `apparatus_event_service.py:1875-1882`) is untouched and still the backstop
  against a member being silently dropped, independent of which unit row
  their seat ends up re-pointed to.
- **Correctness of the swap fix itself — traced by hand.** `_unit_for` takes,
  for each incoming unit spec, the existing row already holding that
  apparatus (`holding.get(apparatus_id)`); failing that, it may rename a row
  the client named by id _only if_ that row's current apparatus is not
  requested by any other spec in the same payload (`own.apparatus_id not in
wanted`), and never reuses a row already claimed by an earlier spec in the
  same loop. Traced a two-unit swap (A↔B's apparatus) by hand: both specs
  resolve to the row that already holds the apparatus they ask for, so no
  row is renamed and no unique-constraint collision reaches the flush;
  traced the "replace with a wholly new apparatus" case too (orphaned row
  renamed onto it, since nothing else wants its old apparatus). Every seat is
  re-pointed through the relationship (`seat_row.unit = unit`, not
  `seat_row.unit_id = unit.id`) before a dropped unit is deleted, which is
  what keeps a moved seat out of its old unit's ORM collection and out of
  the cascade. No path found where a filled seat loses its occupant without
  going through the existing refusal at line 1875.
- **Frontend fixes — no auth/tenancy/data-exposure surface.** `EditNightDialog`'s
  new confirm-before-decline flow uses `useConfirm()` (Pitfall #16-compliant,
  no `window.confirm`); the member names it surfaces
  (`r.user_name ?? 'A member'`) are of people already shown as seat occupants
  or requesters elsewhere on the same dialog the coordinator already has open,
  so no new disclosure. The touch-target changes are pure Tailwind class
  additions (`touch:min-h-11`, the width-and-pointer compound variant
  CLAUDE.md's Pitfall #17/mobile-utilities section calls for, not
  `max-md:min-h-[44px]`) with no logic change.
- **AP2-30 (audit-trail parity for claim/release) — confirmed a product
  decision, not re-filed here.** Already present in `KNOWN_LIMITATIONS.md`
  under "Apparatus — Decisions From App Review B2 Pass 8"; it asks whether
  self-serve seat claims/releases should be audited the same as a
  coordinator's assign/clear, which is a logging-coverage policy choice, not
  a vulnerability — consistent with how AP2-22–25 (pass 26) and AP2-13–15
  (pass 25) were dispositioned.

### Standing findings re-verified

No open finding exists for this feature entering or leaving this pass. AP2-4
remains resolved at pass 21. The NFC check-in resolution chain and the full
`apparatus.py`/`apparatus_events.py` route-by-route permission sensitivity
pass 25/26 traced in full were not re-read line-by-line this pass (zero diff
in every file those passes covered) — re-confirmed by diff absence, not
re-derived from scratch, per the skill's instruction not to re-review what a
diff shows is unchanged.

### Findings (pass 27)

**0 fixed, 0 new findings.** The only in-scope delta since pass 26 is
app-review's own already-fixed, already-tested B2 pass 8 work, re-verified
sound against this feature's checklist: no tenant-isolation or capacity-
locking regression in the night-unit-swap fix, and no auth/tenancy/data-
exposure surface in the dialog and touch-target fixes. AP2-30 remains an
owner decision, not a security finding, and is already tracked in
`KNOWN_LIMITATIONS.md`.

## Completion gate (pass 27)

| Check                                                                                           | Result                                  |
| ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0, CI-pinned; a stray 7.4.1 earlier on `PATH` was corrected) | ✅ 0 violations                         |
| `black --check app/ tests/ alembic/` (26.10.1)                                                  | ✅ clean (3,694 files unchanged)        |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                               | ✅ clean                                |
| `python3 scripts/validate_migrations.py --strict`                                               | ✅ single head (860 migrations)         |
| `python3 scripts/check_route_permissions.py --strict`                                           | ✅ 0 errors/warnings (350 routes)       |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_agency"`)  | ✅ 1,669 passed, 1 skipped (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                              | ✅ 0 errors                             |
| `cd frontend && npm run lint`                                                                   | ✅ 0 errors/warnings                    |
| `npx vitest run` (`EditNightDialog`, `apparatusCrewTouchTargets`, `EventApparatusCrewCard`)     | ✅ 33 passed                            |

---

## Pass 26 (2026-12-03, watchdog pickup) — new rotation lap; real delta is app-review's own B2 pass 7 (apparatus nights/crew board), re-verified sound rather than re-implemented; 0 fixed, 0 new findings

**Watchdog pickup, new lap.** The rotation completed a full lap through all
features (00–34 all `✅`) and reset to `⬜` per Step 1; this is this new lap's
pass through Feature 13. The dedicated `/loop 30m /security-review` session
remains unreachable (no activity visible since before this lap's prior
features — Documents & legal pass 19/PR #4875, Inventory pass 19/PR #4876,
Facilities pass 19/PR #4877 — were all watchdog-picked-up the same way). A
fresh GitHub PR list for head branches starting with `claude/security-review-`
returned zero open results after PR #4877 merged, so this iteration continued
to Step 1: row 13 (Apparatus & NFC) was the next `⬜`.

### Prior art loaded (not re-derived)

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`, `docs/module-audit/apparatus.md`
and `docs/app-review/apparatus.md` re-read directly. The module-audit item
(AP-1) is `✅ FIXED`; this file's own pass 1–25 history carries nothing `OPEN`
or `FLAGGED`. `docs/app-review/apparatus.md` gained a new **pass 7** section
since this file's pass 25 (below) — its own six fixes (AP2-16–21) and four
owner-decision flags (AP2-22–25, already mirrored into `KNOWN_LIMITATIONS.md`
by that commit) are the window's only real content.

### Scope and delta

Baseline: pass 25's merge commit (PR #4775, `e8950ef21eb6`) to current `main`.
Taken authoritatively from `gh api repos/thegspiro/the-logbook/compare/<sha>...main`
(513 commits) — paginated 4 pages deep rather than trusted at the API's
default single page, because the compare endpoint's own file list is capped
and a single page missed two of this delta's own files (the frontend crew
card and its test) that `git show --stat` on the one matching commit then
surfaced. **One commit touches this feature's scope:** `ab29dff81`
("fix(app-review): B2 apparatus pass 7 — 6 fixed, 4 flagged") —
`apparatus_event_service.py`, two backend test files, two frontend crew-board
components and their test file, plus `docs/app-review/apparatus.md` /
`docs/KNOWN_LIMITATIONS.md` (app-review's own docs, not this file's).
`apparatus.py`/`nfc_tags.py`/`apparatus_events.py` (route files) are 0 diff;
route counts re-confirmed by AST: **94 / 11 / 23**, unchanged from pass 25.

Each change in `ab29dff81` was read against this feature's checklist rather
than trusted from the commit message:

- **AP2-16 (capacity/locking, Pitfall #27) — sound.** `update_night_plan` and
  `remove_plan` both call `_get_event(..., lock=True)` (locks the parent event
  row) and then the new `_lock_night_seats(event_id, organization_id)`, which
  re-reads every seat on the night with `.with_for_update()` +
  `populate_existing=True` before either asks "is anyone seated?". This is
  exactly Pitfall #27's two-step shape (lock the parent, then take a locking
  read of the count/rows being decided on) — the bug it fixes (a claim
  committed mid-edit read as empty under REPEATABLE READ's snapshot) is the
  same shape Pitfall #27 itself documents. Verified call order at
  `apparatus_event_service.py:767` (`remove_plan`) and `:1850`
  (`update_night_plan`): event lock first, seat lock second, in both.
- **AP2-17 (archived-apparatus allowance) — no tenant-isolation regression.**
  `_assert_apparatus` gained an `already_on_night` parameter and changed its
  filter from `is_archived.is_(False)` to
  `or_(is_archived.is_(False), id.in_(kept))`. The `organization_id ==
str(organization_id)` filter in the same `WHERE` clause is untouched and
  still applies unconditionally to every row, archived-and-kept included, so
  an archived-and-kept unit from another org still cannot match — the
  loosening is scoped to archival status only, not to tenancy. `kept` is
  always `[unit.apparatus_id for unit in plan.units]`, i.e. ids already
  persisted on this org's own plan, never client-supplied independently of it.
- **AP2-18/19/20/21** — business-rule, concurrency-UX and accessibility
  fixes with no auth/tenancy surface (a seat-request lapsing rule, an
  in-flight-action guard and stale-response guard on the crew card, a CSS
  layout fix, a failed-driver-check error state). Read in full; none touches
  an org filter, a permission string, or a client-supplied id.
- **AP2-22–25** — already owner-flagged by app-review itself (crew
  seats vs. RSVP double-counting, overlapping-night seats, RSVP screen not
  crew-aware, late seat release) and mirrored into `KNOWN_LIMITATIONS.md` by
  the same commit; re-confirmed present there this pass. Product/UX
  decisions, not security findings — out of this checklist's scope, same
  disposition as AP2-13/14/15 at pass 25.

**Frontend files `EventApparatusCrewCard.tsx` and
`apparatus-crew/AssignSeatDialog.tsx`** sit under `components/event-detail/`,
not `modules/apparatus/` — this file's header did not previously name them
explicitly (pass 24's header lists `components/event-detail/apparatus-crew/`
but not the parent `EventApparatusCrewCard.tsx` itself, which renders the
crew board and composes `apparatus-crew/*`). Declared here for the next
pass; no behavior in this window's diff falls outside the race-condition/UX
fixes already covered above.

### Standing findings re-verified

No open finding exists for this feature entering or leaving this pass. AP2-4
remains resolved at pass 21; nothing in this window touches the files it
concerned. The NFC check-in resolution chain and the seat
claim/release/assign/withdraw org-scoping pass 25 traced in full were not
re-read line-by-line this pass (zero diff in `nfc_tags.py`, `nfc_tag_service.py`,
and every `apparatus_event_service.py` method pass 25 named except the two
`_assert_apparatus`/locking call sites this pass's diff touches and re-verified
above) — re-confirmed by diff absence, not re-derived from scratch, per the
skill's instruction not to re-review what a diff shows is unchanged.

### Findings (pass 26)

**0 fixed, 0 new findings.** The only in-scope delta since pass 25 is
app-review's own already-fixed, already-tested B2 pass 7 work, re-verified
sound against this feature's checklist (capacity locking per Pitfall #27,
tenant isolation on the loosened archived-apparatus filter, and no
auth/tenancy surface in the remaining UX fixes).

## Completion gate (pass 26)

| Check                                                                                          | Result                      |
| ---------------------------------------------------------------------------------------------- | --------------------------- |
| `flake8 app/ tests/ alembic/`                                                                  | ✅ 0 violations             |
| `black --check app/ tests/ alembic/`                                                           | ✅ clean                    |
| `isort --check-only app/ tests/ alembic/`                                                      | ✅ clean                    |
| `python3 scripts/validate_migrations.py --strict`                                              | ✅ single head              |
| `python3 scripts/check_route_permissions.py --strict`                                          | ✅ 0 errors/warnings        |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_agency"`) | ✅ (see PR body for counts) |
| `cd frontend && npm run typecheck`                                                             | ✅ 0 errors                 |
| `cd frontend && npm run lint`                                                                  | ✅ 0 errors/warnings        |
| `npx vitest run` (apparatus-events + apparatus-crew + `modules/apparatus`)                     | ✅ (see PR body for counts) |

---

## Pass 25 (2026-11-29, watchdog pickup) — zero backend/frontend delta since pass 24's merge, re-verified directly rather than by trusting the prior write-up; 0 fixed, 0 new findings

**Watchdog pickup.** A fresh GitHub PR list for head branches starting with
`claude/security-review-` returned zero open results, and PR #4774 (Feature
12, Facilities, pass 18) had already merged. `PROGRESS.md`'s rotation table
had rows 00–12 `✅` and row 13 (this feature) as the next `⬜`, now `🔄`.

**Branch-name deviation**, same as every prior watchdog pass recorded here:
this cloud session's environment only allows pushing to its own
pre-assigned branch (`claude/friendly-babbage-ngodrj`), not a freely-chosen
`claude/security-review-apparatus-nfc` name.

### Prior art loaded (not re-derived)

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`, `docs/module-audit/apparatus.md`
and `docs/app-review/apparatus.md` (re-grepped for `🚩`/`OPEN`/`FLAGGED`): the
module audit's one item (AP-1/FK validation) is `✅ FIXED`; the app-review
doc's three owner-flagged items (AP2-13 odometer/engine-hours regression,
AP2-14 operator re-activation, AP2-15 unread custom-field definitions) are
product/data-integrity decisions already mirrored into `KNOWN_LIMITATIONS.md`
(confirmed present there this pass), not security findings, and this file's
own pass 1–24 history: every finding carries `✅ FIXED`, and AP2-4 (the EVOC
fail-open gate) was resolved by its own feature commit at pass 21. No open
finding exists for this feature entering this pass.

### Scope and delta

Baseline: pass 24's merge commit (PR #4684,
`4ad542a49d95128c8a96b4302084243564af172`) to current `main` (`134f6f5de8`).
Because this clone can be shallow (documented repeatedly in this rotation's
history), the delta was taken authoritatively from
`gh api repos/thegspiro/the-logbook/compare/<pass-24-merge-sha>...main`
rather than from local `git diff`/`git log`: **458 commits, 300 files
changed, 0 of them matching this feature's file globs**
(`apparatus*`, `nfc*`, `evoc*`, `driver_exception*`, `external_apparatus*`/
`external_agency*`, under `api/v1/endpoints/`, `services/`, `models/`,
`schemas/`, `mcp/tools/`, plus the frontend paths this file's own header
declares). The 300 changed files were also read in full and checked against
every one of those globs directly (not re-run through the narrower
`git diff --stat` command pass 4's doc-correction warned against), confirming
the feature's backend and frontend scope is byte-identical to pass 24's.
Nothing in this feature's shared dependencies (`app/utils/positions.py`,
`app/utils/shift_seats.py`, both touched by this window's unrelated changes)
is imported by `apparatus_event_service.py` or `apparatus_service.py` either
— grepped directly, zero hits — so there is no transitive delta to review.

Given a genuinely empty diff, this pass's effort went into **re-verifying the
checklist invariants against the live code** rather than re-reading the prior
write-up as a substitute, per the skill's "a diff table shows which files
changed, not that the invariants still hold" instruction:

- **Route enumeration (re-run by AST, not compared by eye):** `apparatus.py`
  **94** routes, `nfc_tags.py` **11**, `apparatus_events.py` **23** — all three
  counts unchanged from pass 24's AST count. Every route decorator was walked
  and its body scanned for a `Depends(...)` call naming `require_permission`,
  `require_all_permissions` or `get_current_user`; zero routes have none. The
  one route with no `require_permission` call,
  `GET /driver-exceptions/approvers` (`apparatus.py:3575`), is `get_current_user`-
  only by design — "readable by any member... returns only names and ranks" per
  its own docstring — and is correctly listed in
  `tests/permissionless_route_baseline.txt:42`, re-confirmed this pass.
- **`nfc_tags.py` + `nfc_tag_service.py` read start to finish** (not sampled):
  every admin route (`list_nfc_tags`, `register_tag`, `update_tag`,
  `delete_tag`, bulk-status, settings, the tap log and its CSV export) passes
  only `current_user.organization_id` into the service, never a client-
  supplied org id, and `get_tag`'s own docstring states the XC-3 rationale
  explicitly. The scan surface this feature exists for —
  `POST /check-in` → `NfcTagService.check_in` → `resolve_tag` — resolves the
  tapped card to `(tag, user)` by `organization_id` on both the `NfcTag` and
  `User` queries before any dispatch, and the three dispatch targets
  (`_check_in_shift`, `_check_in_event`, `_check_in_admin_hours`) each
  re-resolve the client-supplied `target_id` (a shift, event or admin-hours
  category id) through an org-scoped service lookup
  (`SchedulingService.get_shift_by_id`, an org-filtered `Event` query,
  `AdminHoursService.get_category`) before acting on it — satisfying XC-1/XC-3
  for exactly the "scan trusts a client-supplied id" shape this feature's scope
  note calls out. The room kiosk path (`kiosk_check_in`, unattended, public
  room hardware) never returns a member's id, full name or membership number
  to the screen (`_kiosk_result` strips them), and an ambiguous multi-event
  room refuses rather than guessing, resolving the tap's own member first so
  the refusal cannot be used to probe who else is checked in.
- **`apparatus_events.py` read start to finish; the four sensitive service
  methods behind it read directly** (`_get_event`, `_locked_seat`,
  `_locked_request`, `claim_seat`, `release_seat`, `assign_seat`,
  `withdraw_request`): every one takes `organization_id` as an explicit
  parameter and filters on it in the same `select()` that filters on the
  client-supplied `event_id`/`seat_id`/`request_id` — there is no bare
  `WHERE id = :id` anywhere in this chain. `release_seat` raises
  `PermissionError` (→ 403) when a non-manager targets a seat that is not
  their own; `withdraw_request` returns `None` (→ 404) for a request that
  is not the caller's own, so a guessed request id reveals nothing. `assign_seat`
  re-validates its client-supplied `target_user_id` with
  `organization_id` + `deleted_at IS NULL` + `status IN
ACTIVE_ACCOUNT_STATUSES` (`apparatus_event_service.py:1270-1279` — Pitfall
  #32's correct mechanism, not a literal `== ACTIVE`) before writing it into a
  seat. The driver-exception separation-of-duties rule
  (`review_driver_exception`'s docstring and service call) was re-read and
  still refuses a reviewer who is the requester or the subject.
- **Permission-string sensitivity, re-tabulated for all 94 `apparatus.py`
  routes** (AST-extracted `require_permission(...)` argument lists, not a
  sample): every mutating route requires `apparatus.manage` or a narrower
  `apparatus.edit`/`apparatus.create`/`apparatus.maintenance` OR-gated with
  `apparatus.manage`; the two most sensitive actions
  (`review_driver_exception`, `revoke_driver_exception`) are gated on the
  single, non-OR-gated `apparatus.approve_driver_exception` — no broadly-seeded
  permission opens either. No route's permission string reads as a `.view`
  gate on `.manage`-sensitivity data.

### Route inventory

Unchanged from pass 24 and re-confirmed by AST, not by trusting the prior
count: `apparatus.py` **94**, `nfc_tags.py` **11**, `apparatus_events.py`
**23**. `check_route_permissions.py --strict` (repo-wide, so it reflects the
458 merged commits' routes too): **345** routes, 0 errors, 0 warnings — up
from pass 24's 339, entirely from other features' rows this delta touched,
none of them this one's.

### Standing findings re-verified

No open finding exists for this feature. This file's own pass 1–24 history
(re-grepped for `OPEN`/`FLAGGED` with no `✅ FIXED` following) returns nothing;
`docs/module-audit/apparatus.md` and `docs/app-review/apparatus.md` were
re-read directly (not just re-grepped) this pass — see "Prior art loaded"
above for what their remaining open items actually are and why they are out
of this review's scope. AP2-4 remains resolved at pass 21; nothing in this
window touches the files it concerned.

### Findings (pass 25)

**0 fixed, 0 new findings.** A genuinely empty code delta since pass 24, and
a direct re-read of the feature's most sensitive paths — the NFC check-in
station's scan-to-target resolution, the apparatus-events crew board's seat
claim/release/assign/withdraw chain, and the driver-exception
separation-of-duties gate — confirms every one still resolves a
client-supplied id through an org-scoped (and, where contested, locked)
lookup before acting on it, and still self-scopes a member's own write in the
service layer rather than relying on the endpoint's OR-permission alone.

## Completion gate (pass 25)

| Check                                                                                                                                                                                                | Result                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                        | ✅ 0 violations                                               |
| `black --check app/ tests/ alembic/`                                                                                                                                                                 | ✅ 3588 files unchanged                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                            | ✅ clean                                                      |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 847 revisions, single head (`7c3e9a51b2d4`)                |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 345 routes, 0 errors/0 warnings                            |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_agency"`)                                                                                                       | ✅ 1648 passed, 1 pre-existing skip (`py_vapid`)              |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 209 passed                                                 |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                   |
| `cd frontend && npm run lint`                                                                                                                                                                        | ✅ 0 errors, 0 warnings (`eslint-heap.mjs --max-warnings 10`) |
| `npx vitest run` (apparatus-events + apparatus-crew + `modules/apparatus` + the three boundary-touch test files)                                                                                     | ✅ 221 passed (25 files)                                      |

---

## Pass 24 (2026-11-25, watchdog pickup) — new feature: apparatus events (outreach crews), reviewed end to end; 0 fixed, 0 new findings

**Watchdog pickup.** PR #4683 (Feature 12, Facilities, pass 17) had just
merged; a fresh `gh api search/issues -f q='repo:thegspiro/the-logbook
is:pr is:open head:claude/security-review'` found 0 results, and the
dedicated `/loop 30m /security-review` session remains unreachable
(`ListAgents` → "No reachable agents"). `PROGRESS.md`'s rotation table had
rows 00–12 `✅` and row 13 (this feature) as the next `⬜`.

**Branch-name deviation**, same as every prior watchdog pass recorded here:
this cloud session's environment only allows pushing to its own
pre-assigned branch (`claude/friendly-babbage-xstbnj`), not a freely-chosen
`claude/security-review-apparatus-nfc` name.

### Prior art loaded (not re-derived)

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`, `docs/module-audit/apparatus.md`
and `docs/app-review/apparatus.md` (both re-grepped for `🚩`/`OPEN`/`FLAGGED` —
zero open items in either), and this file's pass 1–23 history. No open
finding exists for this feature entering this pass.

### Scope and delta

Baseline: pass 23's merge commit (`5ecee8110`) to current `main`
(`448cedf0d`). `git diff --stat` restricted to every file this document had
declared returned only `apparatus_service.py` (+15/−10) — but a wider sweep
(every file under `api/v1/endpoints/apparatus*.py`, `services/apparatus*.py`,
`services/nfc*.py`, `services/evoc*`, `services/driver_exception*`,
`services/external_apparatus*`, `models/apparatus*.py`, `schemas/apparatus*.py`,
`mcp/tools/apparatus.py`, `utils/apparatus*.py`) turned up a real feature this
file's declared scope had not caught up to: **apparatus events** — outreach
that rolls an apparatus with a named crew (a Santamobile run, a holiday
parade) but is not a shift. New, entirely reviewed this pass:

- `api/v1/endpoints/apparatus_events.py` — 23 routes (AST-counted), all under
  `apparatus_events.manage` or `apparatus_events.manage`/`apparatus_events.signup`
  OR-gated, except `GET /calendar` (`events.view`, a read-only overlay — a
  deliberate, narrower-than-manage grant since the scheduling calendar
  already shows this to anyone who can see the calendar).
- `services/apparatus_event_service.py` (2151 lines), `services/apparatus_seat_call_service.py`
  (318 lines), `services/apparatus_seat_request_notices.py` (295 lines).
- `models/apparatus_event.py` (515 lines), `schemas/apparatus_event.py`
  (545 lines, deliberately snake_case/no `alias_generator` — stated in its own
  module docstring to match the events module's convention, confirmed against
  `frontend/src/types/apparatusEvent.ts`, which mirrors it exactly: Pitfall #5
  satisfied by explicit choice, not omission).
- Four migrations: `3f8a1c6e2b94` (the six core tables + the
  `apparatus_events.manage`/`.signup` grants, added on evidence from
  `events.manage`/`events.view` per Pitfall #23's exact shape — frozen
  evidence tuple, `is_system`-gated, idempotent), `3daf47506e9e` (seat-call
  log), `5c8e1f3a9d27` (signup-approval column + `apparatus_event_seat_requests`,
  existing rows default to "approval off" — Pitfall #35 satisfied), `bbb6eac6ae34`
  (essential-seat flag, existing rows default to essential — same). All four
  guard every `create_table`/`add_column` on the table/column's own absence
  (Pitfall #26), and every `ondelete="SET NULL"` column is `nullable=True`
  (Pitfall #2).

Reviewed against all seven `CHECKLIST.md` dimensions:

- **Auth/authz (1–2):** every route enumerated by AST carries a recognized
  permission dependency; no bare route. Self-scoped writes (`claim_seat`,
  `release_seat`, `withdraw_request`) are enforced in the **service**, not
  merely by the endpoint's OR-permission: `release_seat` raises
  `PermissionError` when a non-manager tries to clear someone else's seat;
  `withdraw_request` returns `None` (→ 404) for a request that is not the
  caller's own, so another member's request id "tells the caller nothing" —
  the file's own comment names this IDOR-safe design intentionally.
- **Tenant isolation (3, XC-1/XC-3):** every by-id read/write in
  `apparatus_event_service.py` filters `organization_id` (`_get_event`,
  `get_plan`, `_locked_seat`, `_locked_request`, `_unit`, the template query).
  Client-supplied FKs are validated in-org before being stored:
  `_assert_apparatus` (XC-1, also excludes archived apparatus),
  `_assert_category` → `assert_in_org`, and `assign_seat`'s target user is
  re-queried with `organization_id`/`deleted_at is None`/`ACTIVE_ACCOUNT_STATUSES`
  filters (Pitfall #32's correct mechanism, not a literal `== ACTIVE`) before
  being written into a seat.
- **Concurrency (Pitfall #27 shape), beyond the checklist's own items but
  load-bearing for a shared, scarce resource (a seat):** every seat/request
  mutation locks the parent `Event` row first (`with_for_update()`), then
  takes its own locking read on the seat/request
  (`execution_options(populate_existing=True)` after the lock, closing the
  exact snapshot-predates-the-lock gap Pitfall #27 describes), and a unique
  index (`ux_event_apparatus_seats_event_user`,
  `ux_apparatus_event_seat_requests_pending`) is the backstop a lock ordering
  bug would still be caught by — `_commit_seat()` catches the resulting
  `IntegrityError` and turns it into a user-facing message rather than a 500.
- **Injection/exposure (4–5):** no raw SQL, no `.like()`/`.ilike()` in this
  feature. Every user-supplied value reaching an email body
  (`apparatus_seat_call_service.py`'s `message`, unit/seat labels, location;
  `apparatus_seat_request_notices.py`'s decision note) is `html.escape`d. No
  secret, no PII beyond member names already gated by the same permission the
  crew board itself requires. `/apparatus-events/` is in
  `frontend/src/utils/apiCache.ts`'s `UNCACHEABLE_PREFIXES` (crew boards name
  members and must read fresh the instant a seat changes) — confirmed present
  at `apiCache.ts:112`, not merely claimed by the service file's own comment.
- **Abuse resistance (6):** every route in this feature requires a
  department permission (no public/unauthenticated surface here); the one
  cross-feature public-adjacent path, `event_requests.py`'s own
  `/{request_id}/apparatus-crew`, AND-gates `events.manage` **and**
  `apparatus_events.manage` and loads its target through an already
  org-scoped, locked fetch before calling into this feature's
  `attach_template` — reviewed at that boundary only, since the endpoint
  itself is Feature 16's file, matching this file's own pass 22/23 precedent
  for a one-caller boundary review.
- **Schema/migration integrity (7):** covered above; also confirmed the
  `apparatus_events.manage`/`.signup` grant migration does not touch
  `DEFAULT_POSITIONS` in a way that widens `firefighter`'s baseline beyond
  what `events.manage`/`events.view` already evidenced — re-ran
  `tests/test_baseline_member_grants.py` (below) to confirm.

**The one small, already-correct fix found in this window, outside the new
feature:** `apparatus_service.py` (+15/−10) replaces three hand-rolled
`for field, value in update_data.items(): setattr(...)` update loops with
`apply_updates(..., skip={...})` on a custom field, an operator, and
equipment — exactly CLAUDE.md Pitfall #1's `apply_updates` rule, protecting
tenancy/identity columns via `skip` rather than a per-field guard, so an
explicit `null` now clears instead of being silently dropped. Already landed
by its own feature commit; re-verified, not re-implemented.

### Route inventory

Re-enumerated **by AST**: `apparatus.py` **94**, `nfc_tags.py` **11** — both
unchanged from pass 23 (byte-identical, confirmed by `git diff --stat`).
`apparatus_events.py` is new at **23** routes. `check_route_permissions.py
--strict` (repo-wide): 339 routes, 0 errors, 0 warnings.

### Standing findings re-verified

No open finding exists for this feature (confirmed against this file's own
history and both `docs/module-audit/apparatus.md` / `docs/app-review/apparatus.md`,
re-grepped, zero `🚩`/`OPEN`/`FLAGGED`). AP2-4 remains resolved at pass 21;
nothing in this window touches the files it concerned.

### Findings (pass 24)

**0 fixed, 0 new findings.** The new apparatus-events feature is org-scoped,
permission-gated on every route, self-scoping its own member-facing writes
in the service layer rather than relying on the endpoint's OR-permission
alone, correctly lock-ordered for a shared scarce resource, and HTML-escapes
every piece of user text reaching an email. `apparatus_service.py`'s small
diff is a correctness fix already landed and already correct.

## Completion gate (pass 24)

| Check                                                                                                                                                                                                | Result                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                        | ✅ 0 violations                                               |
| `black --check app/ tests/ alembic/`                                                                                                                                                                 | ✅ 3517 files unchanged                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                            | ✅ clean                                                      |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 839 revisions, single head (`1735810be510`)                |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 339 routes, 0 errors/0 warnings                            |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_agency"`)                                                                                                       | ✅ 1647 passed, 1 pre-existing skip (`py_vapid`)              |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 209 passed                                                 |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                   |
| `cd frontend && npm run lint`                                                                                                                                                                        | ✅ 0 errors, 0 warnings (`eslint-heap.mjs --max-warnings 10`) |
| `npx vitest run` (apparatus-events + apparatus-crew + `modules/apparatus`)                                                                                                                           | ✅ 208 passed (23 files)                                      |

---

## Pass 23 (2026-11-20, watchdog pickup) — Outside-apparatus agency merge reviewed (locking + org scoping verified), 0 fixed, 0 new findings

**Watchdog pickup.** PR #4446 (Feature 12, Facilities, pass 16) had just
merged (`c5a93595d`); a fresh `list_pull_requests` (state=open) found 0 PRs
with a `claude/security-review-*` head branch, and the dedicated `/loop 30m
/security-review` session remains unreachable. `PROGRESS.md`'s rotation
table had rows 00–12 `✅` and row 13 (this feature) as the next `⬜`,
confirmed directly against the table (not the narrative "Open PR" note,
which can lag).

### Prior art loaded (not re-derived)

`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`, `docs/module-audit/apparatus.md`
and `docs/app-review/apparatus.md` (both re-grepped for `🚩`/`OPEN`/`FLAGGED` —
zero open items in either), and this file's Pass 1–22 history. No open
finding exists for this feature entering this pass; AP2-4 was resolved at
pass 21 and nothing in this window touches the files it concerned.

### Scope and delta

Baseline: pass 22's merge commit (`0d2a8d2fa`, PR #4109) to current `main`
(`c5a93595d`, PR #4446's merge — `git merge-base --is-ancestor 0d2a8d2fa HEAD`
confirmed a genuine ancestor, no tree-diff workaround needed). `git diff
--stat` restricted to every declared backend scope file returns exactly
**two** changed files — `apparatus_service.py` (+18/−10) and
`external_apparatus_service.py` (+204/−10) — confirming `apparatus.py`,
`nfc_tags.py`, `evoc_level_service.py`, `driver_exception_service.py`,
`nfc_tag_service.py`, `nfc_card_admin_service.py`, `nfc_card_status_sync.py`,
`mcp/tools/apparatus.py`, `models/apparatus.py`, `models/nfc_tag.py`,
`schemas/apparatus.py` and `schemas/nfc_tag.py` are byte-identical to pass 22
(an explicit `git diff --stat` per file, not inferred from the commit log,
which is dominated by unrelated merge-commit noise the same way pass 21/22
describe).

Both changed files were read in full against the diff:

- **`apparatus_service.py`** — two independent fixes, both already landed by
  ordinary feature commits rather than this rotation:
  - A response-completeness fix in `archive_apparatus`
    (`apparatus_service.py:977-982`), the same shape as Facilities pass 16's
    `update_facility`/`restore_facility` fix: the method now returns the
    fully-loaded record via the existing, already-org-scoped `get_apparatus`
    instead of a bare `db.refresh()`'d object with unloaded relationships
    that would raise `MissingGreenlet` on first lazy access (Pitfall #11:
    correctness, not an authz change — `get_apparatus` was already
    org-filtered before this pass).
  - **`create_operator` now refuses a former member as a driver**
    (`apparatus_service.py:1663-1675`): a new `User.is_active` check
    (the hybrid property defined in `models/user.py:720-734` as
    `status in ACTIVE_ACCOUNT_STATUSES and deleted_at is None` — exactly the
    CLAUDE.md Pitfall #32 mechanism, not a literal `== ACTIVE` comparison, so
    a probationary member is correctly still eligible) sitting after the
    pre-existing `assert_in_org` XC-1 check on `operator_data.user_id`. Paired
    on the frontend by `65459c896` (`OperatorModal.tsx`), which filters the
    `GET /users` picker with the shared `isActiveAccount()` helper — the same
    rule the platoon/applicant pickers use. Verified: a server-side refusal
    exists independent of the picker hiding the option, so the fix is a real
    guard, not merely a UI nicety. No existing operator row is touched;
    members already certified before leaving keep their row, as the commit's
    own comment states.
- **`external_apparatus_service.py`** — a new `merge_agency` feature (fold
  two differently-spelled agency records — e.g. "Arlington County" /
  "Arlington County Fire Department" — into one, moving or combining their
  units and relabelling every logged shift with the kept name) plus a
  supporting change to `get_pickable_apparatus`. Read in full:
  - **Tenant isolation (XC-3/XC-1):** `merge_agency(organization_id,
source_id, target_id, ...)` loads both agency rows filtered on
    `ExternalAgency.organization_id == org` and returns `None` (→ the
    caller's `ensure_found` → 404) if either id does not resolve inside the
    org — a cross-tenant source/target id cannot touch another org's rows.
    Every unit move and every `ExternalShiftHours` relabel UPDATE is filtered
    on `organization_id == org` as well, including the "detached" shift
    branch (a shift whose unit was later deleted, matched only by
    `agency_name == source.name`, still org-scoped).
  - **Concurrency (Pitfall #27 shape):** both agency rows are loaded with
    `.with_for_update()` before anything is mutated, so two officers merging
    overlapping agencies at once serialize rather than each moving half the
    units; `tests/test_external_agency_merge.py` (317 lines) covers the
    merge's own correctness and `tests/test_external_agency_merge_race.py`
    (334 lines, `pytest.mark.integration`, real connections) drives both
    orderings of a shift-logged-during-a-merge race on `get_pickable_apparatus`'s
    new shared lock against the merge's exclusive one. The race test's own
    docstring names this as a review finding already fixed on a prior,
    non-rotation PR (#4404) — re-verified here as still correctly locked, not
    re-discovered.
  - **`_same_named_unit`** resolves a duplicate by asking the database
    (`ExternalApparatus.name ==`, with `.with_for_update()`, no `LIKE`) rather
    than comparing in Python, matching the unique index's collation — no
    injection surface, and the comment explains why a Python approximation
    would be unsafe (it could disagree with the index and roll the
    transaction back).
  - **Audit trail:** the endpoint (`external_shift_hours.py:215-265`, not in
    this feature's own declared file list but the one caller of the
    in-scope `merge_agency` method, reviewed for that reason, same as pass
    22's dashboard-tile review of an apparatus endpoint from outside its own
    file) calls `service.merge_agency(..., commit=False)` and only commits
    after writing the audit event, so the merge and the only surviving
    record of the merged-away name (the relabel overwrites it on every
    shift) land together or not at all. Gated on `require_permission
("scheduling.manage")`, consistent with the rest of this file's routes.
    This endpoint sits in Scheduling's (Feature 15) declared scope gap —
    `PROGRESS.md`'s SCH-15 note already recommends formally adding
    `external_shift_hours.py` to Scheduling's file list; not changed here,
    since doing so is that feature's call, not this one's.
  - **Schema:** `ExternalAgencyMerge.into_agency_id: UUID` — Pydantic-typed,
    no raw string concatenation anywhere in the method.

No migration touches `apparatus`/`nfc` tables in this window (`git diff
--stat 0d2a8d2fa..HEAD -- backend/alembic/versions | grep -i
'apparatus\|nfc'` → empty); the 80 migration-touching commits in the window
are unrelated feature/join noise, the same pattern pass 21/22 describe.

Frontend: `frontend/src/modules/apparatus` changed in 22 files (+2728/−1479),
all from the repo-wide forms rollout (`FormField`/`useFieldErrors`/
`useDiscardGuard`, batches 16/17/22/23 — an established, already-reviewed
pattern elsewhere in the codebase) plus the paired `OperatorModal.tsx` picker
filter above and a table-reflow class swap in `DocumentsTab.tsx`. Grepped the
full frontend diff for `window.confirm`/`window.alert`/`window.prompt`,
`dangerouslySetInnerHTML`, `eval(` and a bare `toHaveBeenCalledWith()` —
zero hits.

### Route inventory

Re-enumerated **by AST** (not by diff): `apparatus.py` **94**, `nfc_tags.py`
**11** — both unchanged from pass 22, confirming no route was silently added
or removed despite the byte-identical files not being obvious from the
commit log alone. `check_route_permissions.py --strict` (repo-wide): **327**
routes (up from 303 at pass 22, from unrelated features landing in between),
0 errors, 0 warnings.

### Standing findings re-verified

No open finding exists for this feature (confirmed against this file's own
history and both `docs/module-audit/apparatus.md` / `docs/app-review/apparatus.md`,
re-grepped, zero `🚩`/`OPEN`/`FLAGGED`).

### Findings (pass 23)

**0 fixed, 0 new findings.** Both reviewed backend changes are
security-positive fixes already landed by their own feature commits
(verified independently above, not taken on commit message): the former-
member operator refusal closes a real gap using the correct
`ACTIVE_ACCOUNT_STATUSES`/`is_active` mechanism (Pitfall #32), and the new
agency-merge feature is org-scoped, lock-ordered correctly, and already
carries its own race test for the one concurrency finding a prior,
non-rotation PR (#4404) already caught and fixed.

## Completion gate (pass 23)

| Check                                                                                                                                                                                                | Result                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                        | ✅ 0 violations                                      |
| `black --check app/ tests/ alembic/`                                                                                                                                                                 | ✅ 3288 files unchanged                              |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                            | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 787 revisions, single head (`a541e82fef9f`)       |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 327 routes, 0 errors/0 warnings                   |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception or external_agency"`)                                                                                                       | ✅ 1417 passed, 1 pre-existing skip (`py_vapid`)     |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 205 passed                                        |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                          |
| `cd frontend && npm run lint`                                                                                                                                                                        | ✅ 0 errors, 0 warnings (`eslint --max-warnings 10`) |
| `npx vitest run src/modules/apparatus`                                                                                                                                                               | ✅ 150 passed (17 files, up from 123/15 at pass 22)  |

---

## Pass 22 (2026-11-06, watchdog pickup) — zero backend delta, one dashboard-tile wiring fix reviewed, 0 fixed, 0 new findings

**Watchdog pickup.** PR #4108 (Feature 12, Facilities, pass 15) had just
merged (`2ff2abf75`); a fresh `list_pull_requests` (state=open) found 0 PRs
with a `claude/security-review-*` head branch, and the dedicated `/loop 30m
/security-review` session remains unreachable. `PROGRESS.md`'s rotation
table had rows 00–12 `✅` and row 13 (this feature) as the next `⬜`.

### Scope and delta

Baseline: pass 21's merge commit (`bb77eae12`, PR #3924) to current `main`
(`2ff2abf75`, PR #4108's merge). `git log bb77eae12..HEAD` restricted to
this feature's full declared scope returns 75 commits when the broad
`backend/alembic/versions` pathspec is included — almost all of them
unrelated migration-head rejoins and merge commits from concurrent
owner-decision batches, the same noise pass 21's own note on `fac-12`-style
scans warns about. Re-run **excluding** `alembic/versions` and restricted to
this feature's actual files narrows that to exactly **3** non-merge commits,
all read in full:

- **`d099c5066` — "Apparatus & Facilities: build the owner's 2026-11-01
  decisions (batch 6)" (DASH-38).** Only 3 files in this feature's scope:
  `ApparatusListPage.tsx`, a new `MaintenanceDueList.tsx`, and that
  component's test. The dashboard's "Maintenance Due" tile previously summed
  `maintenanceDueSoon + maintenanceOverdue`, double-counting overdue items
  (`maintenanceDueSoon` already includes them) — fixed to show
  `maintenanceDueSoon` alone, with a caption stating the window and that
  overdue is included. The tile is now a `<Link to="/apparatus?maintenance=due">`
  and the list page renders the new `MaintenanceDueList` component for that
  query value, following the same `DASHBOARD_FILTERS` pattern pass 21's
  DASH-37 review already verified (exact-value match, not prefix/substring).
  `MaintenanceDueList` calls `apparatusMaintenanceService.getMaintenanceDue()`
  → `GET /apparatus/maintenance/due`
  (`api/v1/endpoints/apparatus.py:1046-1071`) — a **pre-existing** endpoint,
  unchanged in this window (confirmed: zero diff on `apparatus.py` and
  `apparatus_service.py` since pass 21's baseline), already gated on
  `require_permission("apparatus.view", "apparatus.manage")` and already
  org-scoped (`ApparatusService.get_maintenance_due` filters
  `ApparatusMaintenance.organization_id == organization_id` —
  `apparatus_service.py:1519`), with `days_ahead` server-bounded
  (`ge=1, le=365`). This pass's only new exposure is that the response is
  now rendered as a list instead of only feeding a count — re-read
  `get_maintenance_due`'s serialization (`apparatus_service.py:1547-`) and
  confirmed no field beyond id/apparatus id/unit number/maintenance type
  name/due date/overdue flag is returned — no PII, no internal id leakage
  beyond what the detail page (same permission) already shows. List items
  link to `/apparatus/{id}?tab=maintenance`, each gated by the same page's
  own existing permission check. No new route, no permission change,
  confirmed by the AST re-enumeration below.
- **`e810d2b77` — "Evaluate shifts members log on an outside agency's
  units."** Touches this feature's scope only via
  `external_apparatus_service.py` (+2 lines): a new
  `evaluate_shifts: bool` field threaded through `create_agency`'s payload
  (`bool(payload.get("evaluate_shifts", False))`) and the serializer
  (`bool(agency.evaluate_shifts)`). Both call sites already sit inside an
  org-scoped agency create/read (the surrounding `organization_id=` and the
  method's existing org filter, both unchanged by this diff); the new field
  is a plain boolean with no injection or exposure surface of its own. The
  feature's substantial work (external-agency shift evaluation, a new
  `shift_evaluations.external_shift_id`/`occasion`/`preceptor_name`, a new
  Training-gated endpoint pair) is entirely Training's declared scope (the
  rotation's Feature 17/18 rows), not reviewed here.
- **`d70bfb10a` — "Lay out card and field grids by their own width."**
  Touches this feature's scope only via `DocumentsTab.tsx` (1 line): a
  Tailwind class swap from a screen-width breakpoint to the `card-grid`
  utility (CLAUDE.md's shared-pattern convention). Pure layout, no data flow
  change.

No other file in the declared scope has a commit since pass 21 — `apparatus.py`,
`apparatus_service.py`, `evoc_level_service.py`, `driver_exception_service.py`,
`nfc_tags.py`, `nfc_tag_service.py`, `nfc_card_admin_service.py`,
`nfc_card_status_sync.py`, `mcp/tools/apparatus.py`, `models/apparatus.py`,
`models/nfc_tag.py`, `schemas/apparatus.py`, and `schemas/nfc_tag.py` are all
byte-identical to pass 21 (confirmed by an explicit `git diff --stat` against
each, not inferred from the commit list).

### Standing findings re-verified

No open finding exists for this feature. AP2-4 was resolved in pass 21 (by
ordinary feature work, not this rotation) and this window's diff touches
neither `evoc_level_service.py` nor any other file AP2-4 concerned.
`docs/module-audit/apparatus.md` and `docs/app-review/apparatus.md` were
re-checked directly (grepped for `🚩`/`OPEN`/`FLAGGED`) — both report zero
open items, consistent with AP2-4's resolution being carried into both docs
at pass 21.

### Route inventory

Re-enumerated **by AST**: `apparatus.py` **94**, `nfc_tags.py` **11** — both
unchanged from pass 21 (the `GET /apparatus/maintenance/due` endpoint this
pass's only reviewed surface depends on is pre-existing, not new).
`check_route_permissions.py --strict` (repo-wide): 303 routes (up from 286
at pass 21, from unrelated features landing in between), 0 errors, 0
warnings.

### Findings (pass 22)

**0 fixed, 0 new findings.** No application code in this feature's own
scope needed a fix — `external_apparatus_service.py`'s 2-line change and
`apparatus.py`/`apparatus_service.py`'s zero diff are both clean as
reviewed above; the frontend wiring reuses an already-reviewed,
already-org-scoped endpoint correctly.

## Completion gate (pass 22)

| Check                                                                                                                                  | Result                                           |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                          | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                                                                                   | ✅ 2993 files unchanged                          |
| `isort --check-only app/ tests/ alembic/`                                                                                              | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                      | ✅ 737 revisions, single head (`c6b690cc33d6`)   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                  | ✅ 303 routes, 0 errors/0 warnings               |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception"`)                                                            | ✅ 1390 passed, 1 pre-existing skip (`py_vapid`) |
| Standing guard suites (capacity locking, org-scoping ratchet, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance) | ✅ 166 passed                                    |
| `cd frontend && npm run typecheck`                                                                                                     | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                                                                                          | ✅ 0 errors, 0 warnings                          |
| `npx vitest run src/modules/apparatus`                                                                                                 | ✅ 123 passed (15 files, up from 119 at pass 21) |

## Pass 21 (2026-11-02, watchdog pickup) — AP2-4 resolved by a feature commit, one new dashboard-tile filter reviewed, 0 fixed, 0 new findings

**Watchdog pickup.** PR #3923 (Feature 12, Facilities, pass 14) had just
merged; a fresh `list_pull_requests` (state=open) found 0 PRs with a
`claude/security-review-*` head branch, and the dedicated `/loop 30m
/security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`) remains
unreachable (`ListAgents`: "No reachable agents"). `PROGRESS.md`'s rotation
table had rows 00–12 `✅` and row 13 (this feature) as the next `⬜`.

**Tracker correction (see header above):** pass 20 was committed directly to
`main` (`b6a86b4d4`) rather than through a branch and PR — it updated this
findings file and the `PROGRESS.md` "Open PR" narrative, but left that
narrative on a literal "PR (pending)" placeholder and never flipped row 13's
table cell to ✅. This pass's own `PROGRESS.md` commit corrects the table cell
and the narrative; see Changes below.

### Scope and delta

Baseline: pass 20's commit (`b6a86b4d4`), re-synced against the current `main`
head (`f2e7bd578`, PR #3923's merge) before writing this section.
`git log b6a86b4d4..HEAD` restricted to this feature's full declared scope
(`apparatus.py`, `apparatus_service.py`, `evoc_level_service.py`,
`driver_exception_service.py`, `external_apparatus_service.py`, `nfc_tags.py`,
`nfc_tag_service.py`, `nfc_card_admin_service.py`, `nfc_card_status_sync.py`,
`mcp/tools/apparatus.py`, `models/nfc_tag.py`, `schemas/nfc_tag.py`,
`frontend/src/modules/apparatus`) returns exactly 3 non-merge commits, all
read in full:

- **`3a6064707` — "EVOC gate: a shift's deleted vehicle refuses the driver
  seat" (AP2-4, fixed by ordinary feature work, not by this rotation).**
  `evoc_level_service.py::check_driver_evoc_eligibility` previously returned
  `eligible: True` for any `shifts.apparatus_id` not found in the `apparatus`
  table — the exact gap AP2-4 (MED, open since pass 2/app-review B2) tracked.
  It now resolves `BasicApparatus` first (`BasicApparatus.id == apparatus_id
AND BasicApparatus.organization_id == organization_id` — org-scoped,
  satisfies checklist §3/XC-3 and Pitfall #14a) and treats a basic vehicle as
  carrying no requirement, matching the pre-existing behavior for that case.
  An id found in **neither** table now returns `eligible: False` with a
  message to re-pick the shift's vehicle — fail-closed, per CLAUDE.md
  Pitfall #14's "fail closed in access-control helpers" and the owner
  decision recorded in `KNOWN_LIMITATIONS.md` (2026-10-31). The log line uses
  one formatting pass, three positional args for three `{}` placeholders —
  no f-string-plus-arguments double-format (Pitfall #33). `docs/
KNOWN_LIMITATIONS.md`'s AP2-4 entry already carries a "Resolved
  (2026-10-31)" paragraph from this same commit; `docs/app-review/
apparatus.md`'s AP2-4 entry and its "Future development" item 1 did not —
  both were stale (still said 🚩 FLAGGED / undecided) and are corrected by
  this pass (see Changes). Re-ran the adjacent dangling-requirement path
  (`required_level is None`, already fail-closed since an earlier pass) —
  untouched, still correct.

- **`7f0ef2c1d` — "Dashboard tiles land on the rows they counted"
  (DASH-37).** In this feature's scope: `GET /apparatus` gains three
  optional query params — `service_status: Literal["unavailable"] | None`,
  `has_deficiency: bool | None`, `inspection: Literal["overdue"] | None` — so
  the fleet dashboard's "Out of service" / "Has deficiency" / "Inspection
  overdue" tiles can deep-link to the exact rows they counted. Read
  `apparatus_service.py::list_apparatus` in full: `conditions` starts as
  `[Apparatus.organization_id == organization_id]` (line 619) and all three
  new filters are appended to that same list, which both the count query and
  the paginated query consume via `and_(*conditions)` — org-scoping and the
  "count query parallels the list query" requirement (checklist §3) both
  hold structurally, not by convention. The `service_status` filter's inner
  subquery (`select(ApparatusStatus.id).where(ApparatusStatus.code.in_(...))`)
  is not itself org-filtered, but this is safe: `ApparatusStatus.
organization_id` is nullable (system-defined statuses, Pitfall #2/#8
  pattern, confirmed in `models/apparatus.py`), and the subquery only
  produces a candidate id set matched against `Apparatus.status_id` on rows
  already restricted to this org by the outer condition — no row outside the
  caller's org can be selected or counted through it. `has_deficiency` is a
  plain boolean column filter. `inspection="overdue"` compares against
  `resolve_org_today(self.db, organization_id)` (the org's calendar day, not
  UTC) rather than the server's date — correct per CLAUDE.md's UTC-stored/
  local-rendered rule and consistent with the equivalent fix already reviewed
  for Facilities' `due_within_days` (PR #3923) and Inventory's
  `low_stock_categories`. No raw SQL, no new route (confirmed by the AST
  re-enumeration below), no permission change. Frontend
  (`ApparatusListPage.tsx`, `services/api.ts`, `types/index.ts`): reads the
  three params from `useSearchParams()`, shows a dismissible
  `alert-warning` banner per active filter with a "Clear filter" button, and
  sends `hasDeficiency: deficiencyOnly || undefined` — `||`, not `??`, so a
  `false` value as well as an absent one both omit the key (Pitfall #1's
  shape, applied to a boolean). No `dangerouslySetInnerHTML`, no
  `window.confirm`/`.alert`/`.prompt`, no raw `fetch(` bypassing the module's
  axios instance, no re-enabled `closeOnClickOutside`.

- **`eb3cfee5c` — test-only.** Two source-reading test files
  (`App.toast.test.ts`, outside this feature's scope, and
  `ApparatusDetailHeader.layout.test.ts`, in scope) updated their pinned
  class-string assertions after an unrelated shared-header refactor
  (`SectionPageHeader` moved to the `page-header` utility). No behavior
  change; re-read to confirm it only follows the refactor, not a weakened
  assertion (Pitfall #37's "test changed beside the code it checks" concern)
  — it asserts the same layout behavior (column below `sm`, wrapping row
  from `sm`) against the new class names plus a new check against the
  stylesheet itself.

No other file in the declared scope has a commit since pass 20 —
`nfc_tags.py`, `nfc_tag_service.py`, `nfc_card_admin_service.py`,
`nfc_card_status_sync.py`, `mcp/tools/apparatus.py`, `models/nfc_tag.py`, and
`schemas/nfc_tag.py` are all byte-identical to pass 20.

### Route inventory

Re-enumerated **by AST** (not `grep -c`): `apparatus.py` **94**,
`nfc_tags.py` **11** — both unchanged from pass 20 (the new `GET /apparatus`
query params are not a new route). `check_route_permissions.py --strict`
(repo-wide): 286 routes, 0 errors, 0 warnings.

### Findings (pass 21)

**0 fixed by this pass, 0 new findings.** AP2-4 is **resolved** (by the
feature commit reviewed above, not by this security-review pass) — see
"Changes" for the doc corrections this pass makes to reflect that. No other
standing item exists for this feature.

## Completion gate (pass 21)

| Check                                                                       | Result                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                               | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                        | ✅ 2822 files unchanged                          |
| `isort --check-only app/ tests/ alembic/`                                   | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                           | ✅ 693 revisions, single head (`1476abf56dd3`)   |
| `python3 scripts/check_route_permissions.py --strict`                       | ✅ 286 routes, 0 errors/0 warnings               |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception"`) | ✅ 1388 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                          | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                               | ✅ 0 errors, 0 warnings                          |
| `npx vitest run src/modules/apparatus`                                      | ✅ 119 passed (15 files, up from 114 at pass 20) |

## Pass 20 (2026-10-29, watchdog pickup) — near-zero delta, one wording-only refusal fix, 0 fixed, 0 new findings

**Watchdog pickup.** `list_pull_requests` (state=open) returned 0 PRs with a
`claude/security-review-*` head branch, and no Claude session was reachable
via `ListAgents` (the dedicated `/loop 30m /security-review` session,
`session_011T1ZyyLrD5HagusgK9uDw2`, remains unreachable). PR #3832
(Feature 12, Facilities, pass 13) had already merged (`3949326e`); this
pickup followed promptly rather than waiting for the next scheduled tick.
`PROGRESS.md`'s rotation table had row 13 (Apparatus & NFC) as the first
`⬜`, matching PR #3832's own "Next feature" note.

### Scope and delta

Baseline: pass 19's merge (`1dfe6f47`, PR #3740). `git log 1dfe6f47..HEAD`
restricted to this feature's full declared scope (`apparatus.py`,
`apparatus_service.py`, `evoc_level_service.py`,
`driver_exception_service.py`, `external_apparatus_service.py`,
`nfc_tags.py`, `nfc_tag_service.py`, `nfc_card_admin_service.py`,
`nfc_card_status_sync.py`, `mcp/tools/apparatus.py`, `models/nfc_tag.py`,
`schemas/nfc_tag.py`, `frontend/src/modules/apparatus`) returns exactly
one non-merge commit, `4cac9ff2` ("Keep three refusals within what
safe_error_detail lets through"), read in full:

- **`evoc_level_service.py` (1 line)** — `delete_evoc_level`'s refusal
  message ("Cannot delete EVOC level that is assigned to apparatus...")
  previously said "Remove the EVOC requirement from those apparatus
  first.", which matches `safe_error_detail`'s `DELETE ... FROM` SQL-sniff
  pattern and so was replaced with the generic "An unexpected error
  occurred." Reworded to "Clear the EVOC requirement on those apparatus
  first." — same meaning, no longer matches the pattern. Pure wording; the
  method's query (`Apparatus.required_evoc_level_id == level_id AND
Apparatus.organization_id == organization_id`) is untouched, and this is
  a different method from `check_evoc_eligibility` (the one AP2-4 concerns,
  defined further down the same file) — confirmed by reading both in
  place, not by proximity in the diff. This is the same cross-cutting
  refusal-message-capping commit already independently reviewed for
  Documents & legal (PR #3816) and Facilities (PR #3832); its only new
  touch in this feature's scope is this one line.

No other file in the declared scope has a single commit since pass 19.
`frontend/src/modules/apparatus`, `nfc_tags.py`, `nfc_tag_service.py`,
`nfc_card_admin_service.py`, `nfc_card_status_sync.py`, `mcp/tools/
apparatus.py`, `models/nfc_tag.py`, and `schemas/nfc_tag.py` are all
byte-identical to pass 19.

### Route inventory

Re-enumerated **by AST** (not `grep -c`) this pass: `apparatus.py` **94**,
`nfc_tags.py` **11** — both unchanged from pass 19.
`check_route_permissions.py --strict` (repo-wide): 280 routes, 0 errors,
0 warnings.

### Standing flagged item (unchanged)

**AP2-4** (MED, app-review, mirrored in `KNOWN_LIMITATIONS.md`) re-confirmed
unchanged — `check_evoc_eligibility` (the eligibility-check method AP2-4
concerns) has zero commits in this pass's delta; the one touched line this
pass is in a different method (`delete_evoc_level`) and changes only a
refusal's wording, not any query or the fail-open verdict AP2-4 describes.

## Findings (pass 20)

None new. The one real change this pass is a one-line error-message reword
with no query, permission, or org-scoping content — verified by reading
the method in full, not inferred from the commit's stated intent. AP2-4
remains the only standing item.

## Completion gate (pass 20)

| Check                                                                       | Result                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                               | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/`                                        | ✅ 2725 files unchanged                          |
| `isort --check-only app/ tests/ alembic/`                                   | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                           | ✅ 669 revisions, single head                    |
| `python3 scripts/check_route_permissions.py --strict`                       | ✅ 280 routes, 0 errors/0 warnings               |
| Scoped backend pytest (`-k "apparatus or nfc or evoc or driver_exception"`) | ✅ 1377 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                          | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                               | ✅ 0 errors, 0 warnings                          |
| `npx vitest run src/modules/apparatus`                                      | ✅ 114 passed (15 files)                         |

## Pass 19 (2026-10-26, watchdog pickup) — real delta: Member ID Cards admin surface (NFC tap log, bulk revoke, coverage report), 0 fixed, 0 new findings

**Watchdog pickup.** `search_pull_requests` (`is:pr is:open head:claude/security-review-`)
returned 0 open PRs, and no Claude session was reachable via `ListAgents`
(the dedicated `/loop 30m /security-review` session,
`session_011T1ZyyLrD5HagusgK9uDw2`, is still unreachable). PR #3739
(Feature 12, Facilities, pass 12) had already merged. Rotation row 13
(Apparatus & NFC) was confirmed the next `⬜` by reading the rotation table
directly, immediately before and again immediately before pushing (this
rotation has seen two genuine concurrent-watchdog races in the last two
passes; re-checked at both points and found no competing PR either time).

### Scope and delta

Baseline: pass 18's merge, PR #3589 (`ca2f1c3c`). `git diff --stat` against
it, across the declared scope plus the two new backing service files the
delta itself pulled in, found **4 files directly in the declared scope
changed, plus 3 backing files** (`models/nfc_tag.py`, `schemas/nfc_tag.py`,
and a new `services/nfc_card_status_sync.py`) and one new migration —
**+1829/−23** across all of it. Read in full:

- **`apparatus.py` (+16) / `apparatus_service.py` (+8)** — `delete_apparatus`
  now refuses (400) when a shift template, shift, pre-work session,
  equipment check or call response still names the vehicle, via a new
  `apparatus_in_use()` helper (`app/utils/apparatus_ref.py`). The helper
  queries five models filtered on `apparatus_id == ... AND organization_id
== organization_id`, called only after the apparatus row itself was already
  resolved org-scoped one line above — the same "already-landed `*InUseError`
  409" shape pass 18 and earlier passes reviewed for Facilities/Documents.
  Not a finding.
- **`nfc_tags.py` (+235) — a brand-new Member ID Cards admin surface**,
  backed by a brand-new `NfcCardAdminService` (596 L, read in full): six new
  routes — `GET /coverage` (members with no working card / unused cards /
  cards held by leavers), `GET /taps` (paginated tap log), `GET
/taps/export` (the tap log as a CSV, `SafeCsvWriter`, capped at
  `MAX_EXPORT_ROWS=10000`, audited on export via `log_audit_event`), `POST
/bulk-status` (suspend/reactivate/report-lost/revoke up to `MAX_BULK_CARDS=200`
  cards at once — matched by `NfcTagBulkStatusRequest.tag_ids`'s own
  `max_length=200`), `GET`/`PUT /settings` (tap-log retention months,
  audited on change). All six gated `require_permission("members.manage_id_cards")`
  plus `require_nfc_id_cards` (the module feature-flag gate). Routes
  re-enumerated by grep: `nfc_tags.py` 5 → 11 (the sixth is the settings
  GET+PUT pair, each its own decorator).
- **Reviewed end to end against Pitfall #14/#14a/#14c and #25, as the
  highest-sensitivity surface this pass touched** (names members, shows
  which card each holds, exports that as a file, revokes credentials in
  bulk):
  - `coverage()` and `list_taps()`: every query's base filter is
    `organization_id == org_id` (on `User`, `NfcTag`, or `NfcCardTap`); every
    other parameter (`facility_id`-style filters, `tag_id`, `user_id`,
    `location_id`, `target_id`) is one more `AND` term inside that already
    org-scoped query, so a cross-org id simply matches nothing — the correct
    shape, not a missing check.
  - `bulk_update_status(organization_id, tag_ids, status, revoked_reason)`:
    each `tag_id` is resolved through `NfcTagService.update_tag` →
    `get_tag(tag_id, organization_id)`, which filters
    `NfcTag.organization_id == organization_id` and returns `None` for any
    id not in this org. `update_tag` then raises `ValueError("Card not
found")` — **the identical message** for a nonexistent id and an
    out-of-org id — which lands in the response's `failed` list as `{"id":
tag_id, "detail": "Card not found"}`. Traced this specifically because a
    bulk endpoint returning per-item detail is exactly where an existence
    oracle tends to leak: confirmed it does not, since both cases are
    indistinguishable in the response.
  - `get_settings`/`update_settings`: `organization_id` here is always
    `current_user.organization_id` (never a client-supplied value to
    validate against another org), so this is the caller reading/writing
    their own org's settings row — not an IDOR surface. `update_settings`
    uses `copy.deepcopy(org.settings)` + `flag_modified` (Pitfall #12
    compliant).
  - CSV export: `SafeCsvWriter`, correctly used; audit event logs row/total
    counts and the filters applied, not card contents.
  - `NfcCardTap`'s `tag_id`/`user_id`/`location_id`/`operator_id` FKs are all
    `ondelete="SET NULL"` with `nullable=True` (Pitfall #2 compliant).
- **`nfc_tag_service.py` (+208/−?)** — `check_in` now always writes a
  `NfcCardTap` row via a new `_record_tap` helper, refusals included
  (`organization_id` always stamped from the caller's own org; an
  unregistered card's UID is stored only as the same peppered hash
  `nfc_tags` already uses, never the raw UID). A new `auto_suspended` column
  on `NfcTag` (see below) is now cleared by `update_tag` whenever an officer
  changes a card's status by hand, "handing the card back to human control."
  `station_check_in` additionally threads through a new `operator_id`
  parameter for attribution only — no authorization change.
- **`services/nfc_card_status_sync.py` (new, +123)** — automatically
  suspends a member's active cards when their status moves into
  `BLOCKED_MEMBER_STATUSES`, and restores (only) the cards it itself
  suspended when the member returns (gated on `NfcTag.auto_suspended.is_(True)`,
  so an officer's own suspension and lost/revoked cards are untouched in
  either direction — correctly idempotent per Pitfall #36: re-running with an
  unchanged `member_status` matches no rows because the query's `status ==
wanted` condition is already false). Runs in the caller's transaction,
  commits with the status change or not at all. Imported by both
  `nfc_tag_service.py` (for the tap-time refusal set) and the Users &
  organizations member-status endpoints (the call site itself is Feature
  07's scope, not reviewed here beyond confirming the shared set's shape).
- **Migration `a8c3b50b6d9b`** (new `nfc_card_taps` table, new
  `nfc_tags.auto_suspended` column): guards every step on the target table
  existing first (Pitfall #26), adds the new column `nullable=False` with a
  `server_default` (Pitfall #35), and its one data change — backfilling
  `auto_suspended`/`suspended` onto already-blocked members' active
  cards — is itself org-scoped (`JOIN users ... AND u.organization_id =
t.organization_id`). Downgrade restores the pre-migration status and drops
  the column/table, documented as losing tap history. `validate_migrations.py
--strict`: single head, no fork.
- **Frontend**: confirmed no file under `frontend/src/modules/apparatus/`
  changed. The new surface is gated on `members.manage_id_cards`, not an
  apparatus permission, so its admin UI (if built) belongs to a different
  module/rotation row; nothing to review here.

### Route inventory

`apparatus.py`: **94**, unchanged from pass 18. `nfc_tags.py`: **11**, up
from 5 — exactly the six new Member ID Cards routes described above, all
gated `members.manage_id_cards` (+ the feature-flag gate). No existing
route's permission string changed. `check_route_permissions.py --strict`:
279 routes repo-wide, 0 errors, 0 warnings.

### Standing flagged item (unchanged)

**AP2-4** (MED, app-review, mirrored in `KNOWN_LIMITATIONS.md`) re-confirmed
unchanged — `evoc_level_service.py` has zero commits in this pass's delta.

## Findings (pass 19)

None new. The bulk-revoke, coverage-report and tap-log surfaces reviewed
above — the parts of this delta most likely to leak across tenants or
enumerate another org's cards — all came back clean on direct trace, not
inference. AP2-4 remains the only standing item.

## Completion gate (pass 19)

| Check                                                                     | Result                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                           | ✅ 0 violations                                  |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                  | ✅ clean, 2671 files unchanged                   |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)               | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                         | ✅ single head `9ab7b4276c22`, 655 revisions     |
| `python3 scripts/check_route_permissions.py --strict`                     | ✅ 279 routes, 0 errors, 0 warnings              |
| `python3 scripts/generate_schema_docs.py --check`                         | ✅ up to date                                    |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception or card"` | ✅ 1580 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                        | ✅ 0 errors                                      |
| `cd frontend && npm run lint`                                             | ✅ 0 errors, 0 warnings                          |

Rotation row 13 → ✅ (pending this PR's merge); next is Feature 14
(Equipment check & shifts) — re-check `search_pull_requests` fresh rather
than trusting this note.

---

## Pass 18 (2026-10-23, watchdog pickup) — real delta (8 commits), 0 fixed, 0 new findings

**Watchdog pickup.** Per Step 0, `search_pull_requests` against
`thegspiro/the-logbook` for an open `claude/security-review-*` head branch:
0 matches. PR #3585 (Feature 12, Facilities, pass 11) had already merged,
docs-only — not independently recordable. The dedicated
`/loop 30m /security-review` session was not reachable via `ListAgents`.
Rotation row 13 (Apparatus & NFC) was confirmed the next `⬜` by reading the
rotation table directly.

### Scope

Baseline: pass 17's merge, PR #3434 (`1460531f`). `git log 1460531f..HEAD
--no-merges` against every declared scope file plus `frontend/src/modules/apparatus`
returned **8 non-merge commits** out of several hundred repo-wide in this
window — a real delta, not zero. Every commit read via `git show`:

- **`92505187`** — `delete_apparatus_status` gained a second refusal check: a
  custom (non-system) status still referenced by `ApparatusStatusHistory` now
  answers 409 (`ApparatusStatusInUseError`, caught by the route) instead of
  hitting the `RESTRICT` FK constraint and surfacing as a 500. The history
  count query is deliberately not org-filtered (`ApparatusStatusHistory.status_id
== apparatus_status.id`), which is safe only because the status itself was
  already resolved in-org (or rejected as `is_system`) one line above —
  traced `get_apparatus_status`'s `or_(organization_id == ..., organization_id
IS NULL)` resolution and `create_apparatus_status`'s always-org-stamped
  write path to confirm every non-system status row carries a real,
  single-org `organization_id`, so no cross-org history count is reachable
  through this path. Not a finding — a correctly-scoped refusal, same shape
  as the Facilities/Documents `*InUseError` 409 fixes reviewed in earlier
  rotation turns.
- **`74638250`** (repo-wide numeric-bounds sweep) — purely additive `ge`/`le`
  bounds added to `schemas/apparatus.py` fields previously unbounded. No
  field removed, widened, or made optional that was previously required.
- **`7197f577`** (UTC-normalization sweep) — `ApparatusFuelLogBase.fuel_date`
  and `ApparatusPhotoBase.taken_at` annotated `UTCDateTime` in place of a bare
  `datetime`, fixing a wall-clock/UTC storage mismatch. No auth, tenancy, or
  injection surface touched.
- **`65eb0e1c`**, **`21daaf00`**, **`75501134`**, **`2f545786`**, **`11e988af`**
  — frontend-only: the shared Operations/Governance page-header refactor
  reaching `ApparatusDetailPage.tsx`/`ApparatusFormPage.tsx` (layout only, no
  `canManage`/permission-gated control removed or relocated — the add/edit
  buttons' existing gates are untouched), a 44px touch-target a11y fix, an
  AA-contrast badge-color fix, and matching test-file updates. None changes a
  fetch call, an auth header, or a rendered permission check.

No commit in this window touches `evoc_level_service.py`, `nfc_tags.py`,
`nfc_tag_service.py`, `driver_exception_service.py`,
`external_apparatus_service.py`, or `mcp/tools/apparatus.py`.

### Route inventory

Re-enumerated fresh: **`apparatus.py` 94 routes, `nfc_tags.py` 5 routes —
unchanged from pass 17.**

### Re-verified good ✅ (pass 18)

- **LIKE escaping, tenant isolation (NFC), module axios auth, cache
  exclusions** — all four files/mechanisms pass 17 re-verified are untouched
  in this window's delta, so unchanged rather than merely unexamined.
- No new raw SQL, no new CSV export, no new JSON-column shallow-copy
  mutation, no new seeded-grant change, no new upload/download route.

### Standing flagged item (app-review rotation, cross-referenced, unchanged)

**AP2-4 (MED, `docs/app-review/apparatus.md`, mirrored in
`docs/KNOWN_LIMITATIONS.md`)** — the EVOC gate still fails open (`eligible:
True`) when `Shift.apparatus_id` points at a deleted apparatus row (no FK).
Re-confirmed unchanged: `evoc_level_service.py` has zero commits in this
pass's delta, and the owner decision it is pending on is untouched.

## Findings (pass 18)

None new. No prior OPEN finding besides AP2-4 exists to re-verify; AP-19
(fixed pass 15) re-confirmed intact — file untouched this window.

## Completion gate (pass 18)

| Check                                                                                                                | Result                                              |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.3.0, CI-pinned)                                                                     | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/` (26.5.1, CI-pinned)                                                             | ✅ clean                                            |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                                                         | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                    | ✅ single head `f7535f478280`, 641 revisions        |
| `python3 scripts/check_route_permissions.py --strict`                                                                | ✅ 273 routes, 0 errors, 0 warnings                 |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception"`                                                    | ✅ 1258 passed, 1 pre-existing skip (`pywebpush`)   |
| Tenancy/security guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, account-status gates) | ✅ 99 passed, 1 pre-existing skip                   |
| `cd frontend && npm run typecheck`                                                                                   | ✅ clean                                            |
| `cd frontend && npm run lint`                                                                                        | ✅ clean, exit 0                                    |
| `npx vitest run src/modules/apparatus`                                                                               | ✅ 114 passed (15 files, up from 113/14 at pass 17) |

**Note on the gate environment:** the sandbox's MySQL test database was
missing `users.mfa_grace_started_at` from a migration
(`f7535f478280`, "MFA grace period... and step-up on a session") that
`alembic upgrade head` had not yet been run against, which failed 57
unrelated tests (`test_apparatus_files.py`, `test_nfc_tag_service.py`,
`test_apparatus_service_fk_scoping_integration.py`, and others) on
fixture setup with an `OperationalError`, not on anything they assert.
Running `alembic upgrade head` fixed all of them with no source change —
the same shape of environment gap pass 16 (`document_folders.admin_only_confirmed_at`)
hit on this same feature.

Rotation row 13 → ✅ (pending this PR's merge); next is Feature 14 (Equipment
check & shifts).

---

## Pass 17 (2026-10-19, watchdog pickup) — zero-delta re-verification, 0 fixed, 0 new findings

**Watchdog pickup.** Per Step 0, `search_pull_requests` against
`thegspiro/the-logbook` for an open `claude/security-review-*` head branch:
0 matches. PR #3433 (Feature 12, Facilities, pass 10) had merged shortly
before this session started, docs-only — nothing to record per the
"docs-only PR is not a recordable event" rule. The dedicated
`/loop 30m /security-review` session (`session_011T1ZyyLrD5HagusgK9uDw2`)
was not reachable via `ListAgents`. Rotation row 13 (Apparatus & NFC) was
the next `⬜`.

### Scope

Baseline: pass 16's merge-base, `8e9aabba` (PR #3289). Real delta since then
(`git log 8e9aabba..main --no-merges -- <scope files>`): **zero commits**
touch this feature's own core files — `apparatus.py`, `nfc_tags.py`,
`apparatus_service.py`, `evoc_level_service.py`, `nfc_tag_service.py`,
`mcp/tools/apparatus.py` are all byte-identical to pass 16. Of 637 commits
repo-wide in this window, 5 touch files this feature's scope line names but
none change this feature's own behavior:

- `99555095` and `4fb185d2` — two plain `nullable=True` column additions to
  `models/apparatus.py` (`CheckTemplateCompartment.is_inline`,
  `CheckTemplateItem.count_unit`), both owned by the Equipment Check /
  Inventory features' own rotation turns (EC-14/INV-11), not this feature's
  endpoints or services. No FK, no `ondelete`, so Pitfall #2 doesn't apply;
  neither is read or written by any code this file's scope covers.
- `25dc7d16` — the Operations shared-header refactor, touching
  `ApparatusListPage.tsx`'s and `ApparatusBasicPage.tsx`'s header markup and
  `ApparatusInventoryPage.tsx`'s unused-import cleanup. Read in full: the
  existing `canManage`-gated "Add Apparatus" button is preserved unchanged
  inside the new `OperationsPageHeader`'s `actions` slot; no permission
  check added, removed, or relocated.
- `53e37f9a` — `FuelLogModal.tsx`/`ApparatusBasicPage.tsx`: a UTC/local-day
  fix for fuel-log dates (`localToUTC` at local noon, replacing a bare date
  that stored as the previous evening west of Greenwich) and client-side
  bounds validation on `ApparatusBasicPage`'s create form mirroring
  `BasicApparatusCreate`'s existing server-side `max_length`/`ge`/`le`
  constraints (never a replacement for them — the backend schema is
  unchanged). No auth, org-scope, or injection surface touched.
- `a6e6b9e7` — **"Hide apparatus buttons the backend would refuse."**
  Verified this is tightening the UI to match an already-correct backend,
  not a backend change: `create_operator`
  (`apparatus.py:1320-1323`) and `delete_nfpa_compliance`
  (`apparatus.py:2312-2316`) both already required `apparatus.manage`
  before this commit landed (confirmed by reading both decorators directly,
  not from the commit message). `OperatorsTab.tsx`'s add/edit/remove
  buttons previously had no client-side gate at all, and
  `NfpaComplianceTab.tsx`'s Remove button shared the edit-or-manage gate
  with Add/Edit; both now check `apparatus.manage` before rendering. This
  closes a UX gap (a 403 after the click) rather than a security gap (the
  403 already fired) — not a new finding.

### Route inventory

Re-enumerated fresh by AST walk: **`apparatus.py` 94 routes, `nfc_tags.py`
5 routes — unchanged from pass 16.** All 99 carry a
`require_permission`/`require_all_permissions`/`get_current_user` call in
their decorator defaults; 0 missing. `check_route_permissions.py --strict`
(repo-wide): 272 routes, 0 errors, 0 warnings.

### Re-verified good ✅ (pass 17)

- **LIKE escaping** — `list_apparatus`'s four `.ilike()` calls still pass
  `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`; `apparatus_service.py` has
  zero commits in this window, so the mechanism is unchanged, not merely
  unexamined.
- **Tenant isolation, NFC** — `nfc_tag_service.py`'s by-id paths are
  untouched; still filter `organization_id` on the query itself.
- **Module axios auth** — `modules/apparatus/services/api.ts` is untouched
  this window.
- **Cache exclusions** — the four apparatus/NFC prefixes are still present
  in `UNCACHEABLE_PREFIXES`; the file wasn't touched this window.
- No new raw SQL, no new CSV export, no new JSON-column shallow-copy
  mutation, no new seeded-grant change, no new upload/download route.

### Standing flagged item (app-review rotation, cross-referenced, unchanged)

**AP2-4 (MED, `docs/app-review/apparatus.md`)** — the EVOC gate fails open
(`eligible: True`) when `Shift.apparatus_id` points at a deleted apparatus
row (no FK; confirmed `models/training.py` still declares it as a bare
`String(36)` with no `ForeignKey`). Re-confirmed unchanged: `evoc_level_service.py`
has zero commits in this pass's delta, and the owner decision it is pending
on (whether to change the fail-open verdict, a behavior change for a safety
gate) is untouched.

## Findings

None new this pass. No prior OPEN finding besides AP2-4 exists to
re-verify; AP-19 (fixed pass 15) re-confirmed intact — `update_report_config`
still uses `apply_updates`, not a raw `setattr` loop (file untouched this
window).

## Completion gate

| Check                                                                                                                       | Result                                              |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.3.0, CI-pinned)                                                                            | ✅ 0 violations                                     |
| `black --check app/ tests/ alembic/` (26.5.1, CI-pinned)                                                                    | ✅ clean, 2455 files unchanged                      |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                                                                | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                           | ✅ single head (`2315d544d60a`), 623 revisions      |
| `python3 scripts/check_route_permissions.py --strict`                                                                       | ✅ 272 routes, 0 errors, 0 warnings                 |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception"`                                                           | ✅ 1146 passed, 1 pre-existing skip (`pywebpush`)   |
| Tenancy/migration guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, migration create-all/chain) | ✅ 166 passed, 1 pre-existing skip                  |
| `npm run typecheck` (frontend)                                                                                              | ✅ clean                                            |
| `npm run lint` (frontend)                                                                                                   | ✅ clean, exit 0                                    |
| `npx vitest run src/modules/apparatus`                                                                                      | ✅ 113 passed (15 files, up from 105/14 at pass 16) |

Rotation row 13 → ✅ (pending this PR's merge). Next: Feature 14 (Equipment
check & shifts).

---

## Pass 16 (2026-10-15, watchdog pickup) — zero-delta re-verification, 0 fixed, 0 new findings

**Watchdog pickup.** Per Step 0, checked `search_pull_requests`/`list_pull_requests`
(state=open) directly on GitHub for any `claude/security-review-*` head branch:
none open. PR #3288 (Feature 12, Facilities, pass 9) had merged shortly before
this session started, docs-only (`FAC-12-facilities.md` +
`PROGRESS.md`'s table/Log) — nothing to record per the "docs-only PR is not a
recordable event" rule. Row 13 (Apparatus & NFC) was the next `⬜`.

**Shallow-clone truncation, again** — the same risk pass 15 flagged for a
later pass. `git rev-parse --is-shallow-repository` returned `true`;
`git fetch --unshallow` fixed it before the delta below was derived, so it is
not resting on a truncated history.

### Scope

Real delta since pass 15's merge (PR #3185, merge commit `4e923164` →
current `main`, confirmed via `git log 4e923164..main --no-merges -- <scope
files>`): **3 non-merge commits**, all part of a repo-wide mypy-typing sweep
(batches 3, 4 and 5 of a multi-batch effort already seen touching this
feature in earlier passes). Every hunk in all three read via `git show`, not
taken on the commit messages' own claims:

- `922cb6aa0` (batch 3) — `models/apparatus.py`: a `TYPE_CHECKING`-only block
  declaring `lots_aboard`, `unit_of_measure` and `_check_compartment_name` on
  `CheckTemplateItem` — these are attributes `EquipmentCheckService` stamps
  onto already-loaded rows, not real columns, declared only so the type
  checker can see them. No behavior change (nothing executes under
  `TYPE_CHECKING`).
- `d1d72a3c2` (batch 4) — `services/apparatus_service.py`: four
  `result.scalar()` → `result.scalar() or 0` COUNT-null guards, two local
  variable renames (`current_location`/`result` → `open_location`/
  `location_result`, to stop shadowing the outer `result`), four
  `List[X] = result.scalars().all()` → `items = list(result.scalars().all())`
  annotation-only changes, and one `providers: Sequence[...] = []` widened
  annotation. Confirmed mechanical by reading every hunk — no query, no filter,
  and no control-flow changed.
- `f5ad6018a` (batch 5) — `services/evoc_level_service.py`: the one
  behavior-shaped change, and a genuine (already fixed and tested, not
  something this pass needed to act on) security hardening. See below.

### The evoc_level_service.py change (already fixed, re-verified)

`check_driver_evoc_eligibility` (`evoc_level_service.py:283`) resolves the
apparatus's `required_evoc_level` via `selectinload`. Before `f5ad6018a`, a
dangling `required_evoc_level_id` (the row it points at deleted — `delete_level`
refuses this for a level currently assigned to an apparatus, but an EVOC level
can still be deleted after being unassigned and leave a stale id on an
apparatus row through an unrelated path, or via direct DB manipulation) made
`required_level` resolve to `None`, and the code below it unconditionally
accessed `required_level`'s certification-matching fields — an unhandled
`AttributeError` surfacing as a 500 to whatever endpoint calls this (the
scheduling/shift-assignment eligibility check). The fix added an explicit
`if required_level is None` branch (`evoc_level_service.py:338-358`) that logs
at ERROR and returns `{"eligible": False, ...}` with an explanatory warning —
fails closed instead of crashing. Covered by a new test,
`test_dangling_required_level_fails_closed` in `test_evoc_level_service.py`,
which asserts exactly that shape.

**This is the sibling case to AP2-4, not a fix of it.** AP2-4
(`docs/app-review/apparatus.md`, MED, owner-accepted "leave as is") is about
the _apparatus_ failing to resolve at all (a dangling `shifts.apparatus_id`,
which carries no FK) — that branch (`evoc_level_service.py:319-333`) still
returns `eligible: True` (fails **open**) with only a warning-level log, and
the new code's own comment explicitly says so ("compare the missing-apparatus
case above, AP2-4"). Read both branches side by side to confirm neither was
conflated with the other. AP2-4 itself re-confirmed unchanged — no commit in
this pass's delta touches lines 319-333, and the owner decision it is pending
on is untouched by this pass.

Nothing for this pass to fix: the behavior change had already landed, been
reviewed by whoever authored the mypy batch (the commit message itself
calls it out as a deliberate behavior change, not an accident), and shipped
with its own regression test.

### Route inventory

Re-enumerated fresh by AST walk (not carried over from pass 15): **`apparatus.py`
94 routes, `nfc_tags.py` 5 routes — unchanged.** All 99 routes carry a
`require_permission`/`require_all_permissions`/`get_current_user` call in their
decorator defaults; 0 missing.

### Re-verified good ✅ (pass 16)

- **LIKE escaping** — all four `.ilike()` calls in `list_apparatus`
  (`apparatus_service.py:602-614`, covering `make`, `unit_number`, `name`,
  `vin`) still pass `escape=LIKE_ESCAPE_CHAR` with patterns built through
  `like_pattern()`.
- **`ondelete="SET NULL"` ⇒ `nullable=True`** — re-swept every FK in
  `models/apparatus.py` carrying `ondelete="SET NULL"` (33 occurrences): all
  pair with `nullable=True`, none missing.
- **Tenant isolation, NFC** — `nfc_tag_service.py`'s by-id paths
  (`get_tag`, `update_tag`, `delete_tag`, `resolve_tag`) all filter
  `organization_id` on the query, not merely on the caller's permission.
- **Module axios auth** — `modules/apparatus/services/api.ts` still builds its
  client via the shared `createApiClient()` factory, confirmed to set
  `withCredentials: true` and attach the CSRF header on state-changing
  methods.
- **Cache exclusions** — `/nfc-tags`, `/apparatus/operators`,
  `/apparatus/driver-exceptions`, `/apparatus/evoc-check/` are all still
  present in `UNCACHEABLE_PREFIXES` (`frontend/src/utils/apiCache.ts`).
- No new raw SQL, no new CSV export, no new JSON-column shallow-copy mutation,
  no new seeded-grant change, no new upload/download route (the pass-15 photo/
  document pair is unchanged in this delta).

### Standing flagged item (app-review rotation, cross-referenced, unchanged)

**AP2-4 (MED, `docs/app-review/apparatus.md`)** — unchanged this pass; see
above. Still owner-accepted, still only logged, verdict untouched.

## Findings

None new this pass. No prior OPEN finding besides AP2-4 (an app-review-rotation
item, not a security-review finding of this file's own) exists to re-verify;
AP-19 (fixed pass 15) re-confirmed intact — `update_report_config` still uses
`apply_updates`, not a raw `setattr` loop.

## Completion gate

| Check                                                                                                                       | Result                                              |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.3.0, CI-pinned)                                                                            | ✅ 0 violations (whole tree)                        |
| `black --check app/ tests/ alembic/` (26.5.1, CI-pinned)                                                                    | ✅ clean, 2333 files unchanged                      |
| `isort --check-only app/ tests/ alembic/` (9.0.1, CI-pinned)                                                                | ✅ clean                                            |
| `python3 scripts/validate_migrations.py --strict`                                                                           | ✅ single head (`c903fc771081`), 601 revisions      |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception"`                                                           | ✅ 1119 passed, 1 pre-existing skip (`pywebpush`)   |
| Tenancy/security guard tests (LIKE escaping, capacity locking, CSV sweep, org-scoping ratchet, migration create-all tables) | ✅ 145 passed                                       |
| `npm run typecheck` (frontend)                                                                                              | ✅ clean (after `npm ci` from repo root — see note) |
| `npm run lint` (frontend)                                                                                                   | ✅ clean, exit 0                                    |
| `npx vitest run src/modules/apparatus`                                                                                      | ✅ 105 passed (14 files)                            |

**Note on the gate environment:** `frontend/node_modules` was missing
`@tiptap/*` (declared in `package.json`/`package-lock.json` but not actually
installed in this sandbox — unrelated to this feature, `RichTextEditor.tsx` is
a shared UX component), which failed `typecheck` with TS2307 before anything
in this feature was touched. Fixed by `npm ci` from the repo root (the
lockfile-trusted install CLAUDE.md requires — never `rm package-lock.json &&
npm install`), not by any source change. Re-ran clean afterward. Similarly,
the local MySQL test database was missing the
`document_folders.admin_only_confirmed_at` column from a migration
(`c903fc771081`, landed after this sandbox's DB was last migrated) that
`alembic upgrade head` had not yet been run against; running it fixed 11
unrelated `test_apparatus_files.py`/`test_documents_access.py` failures with
no source change.

Rotation row 13 → ✅ (pending PR merge). Next: Feature 14 (Equipment check
& shifts).

---

## Pass 15 (2026-10-13, watchdog pickup) — real delta (20 commits after unshallowing a truncated clone), 1 fixed (AP-19), 0 new findings, route count +4 (apparatus photo/document upload+download)

**Watchdog pickup.** PR #3169 (Feature 12, Facilities, pass 8) had merged;
no `claude/security-review-*` PR was open on GitHub (checked directly, per
Step 0 — `PROGRESS.md`'s own Open PR row still named #3169, a step behind
because that update rides on the PR's own branch and never reached `main`).
Row 13 (Apparatus & NFC) was the next `⬜`.

**Shallow-clone truncation caught before trusting it, not after.** The first
`git log --since <pass-14-merge> -- <scope>` returned an 18-commit list whose
oldest entry's diff was the _entire_ module from nothing — the shallow-clone
boundary pass 14 explicitly warned about re-happening to a later pass.
`git rev-parse --is-shallow-repository` confirmed `true`; `git fetch
--unshallow` fixed it, and the same query then returned the correct 20-commit
list with that bogus entry gone.

### Scope

Real delta since pass 14's merge (PR #2969, `46e650f27` → now): **20
non-merge commits** touching this feature's declared files. 15 are a repo-wide
mypy-typing sweep (each hunk read via `git show`, confirmed mechanical —
`Optional[X] = result.scalar_one_or_none(); return x`-shape narrowing, no
logic change) or pure frontend/docs changes (modal clear-on-blank fixes,
touch-target sizing, a newcomer-onboarding pass, a status-reason field). 5 are
real behavior changes, each read in full:

- `80fa67e75` — `update_maintenance_record` moved off a bare `setattr` loop
  onto `apply_updates`, so an explicit null against `maintenance_type_id`/
  `is_completed` (NOT NULL) is now a 400 instead of an IntegrityError 500.
  Already fixed before this pass; re-verified intact.
- `bb2dddcd4` — XC-1: `create_equipment`/`update_equipment`'s
  `inventory_item_id` and `create_report_config`/`update_report_config`'s
  `include_apparatus_ids`/`include_type_ids`/`include_status_ids` are now
  validated in-org via `assert_in_org`/`assert_all_in_org`. Already fixed
  before this pass; re-verified intact at `apparatus_service.py:1759-1762`
  (equipment), `:1824-1828` (equipment update), `:2340-2374`
  (`_validate_report_config_fks`).
- `be7348a8b` — re-filing an unfiled document into a vehicle's folder (via
  `_referenced_document_id`) now requires `documents.manage`, not just read
  access to the document — closes a read-to-write escalation on the
  library's unfiled tier. Already fixed before this pass; re-verified intact
  at `apparatus.py:1660-1664`.
- `d959af0ca` — new feature: apparatus photos/documents are now uploaded as
  real, malware-scanned `Document` rows filed into the vehicle's folder
  (4 new routes: `POST .../photos/upload`, `GET .../photos/{id}/file`,
  `POST .../documents/upload`, `GET .../documents/{id}/file`), replacing a
  typed-URL field. Reviewed fresh — see Verified good.
- `3bdd20ccb` — 25 apparatus sub-resource request schemas gained a camelCase
  alias (`_REQUEST_CONFIG`) so the frontend modals' camelCase bodies stop
  422'ing / silently dropping fields; nested request-only subclasses
  (`FileAttachmentInput`, `OperatorRestrictionInput`) keep the response
  models' own serialization unchanged. Reviewed fresh — no XC-1/XC-3 impact
  (field _names_ only; validation runs after parsing either way).

### Route inventory

**`apparatus.py`: 94 routes, up from pass 14's 90** (`grep -c "^@router\."`).
The four new routes are the photo/document upload+download pair above, all
four gated `apparatus.edit`/`apparatus.manage` (upload) or
`apparatus.view`/`apparatus.manage` (download) and org-scoped via
`_apparatus_in_org`. **`nfc_tags.py`: 5 routes, unchanged.**

### Verified good ✅ (pass 15)

- `d959af0ca`'s new upload/download pair: `_apparatus_in_org` org-scopes the
  parent on every call; `_filing_folder` enforces `can_access_folder(...,
require_write=True)` before a file lands in the vehicle's sub-folder;
  download re-queries the photo/document row scoped by both `apparatus_id`
  _and_ `organization_id` before serving, so a cross-org photo/document id
  cannot be downloaded through the right apparatus_id guess. The legacy
  typed-URL field (pre-dates uploads) is rendered through
  `safe_external_url()`, which rejects anything but an absolute `http(s)://`
  URL with a hostname — confirmed a stored `javascript:` value raises inside
  `validate_external_http_url` and is withheld (`None`) rather than ever
  reaching an `href`/`src`.
- `_referenced_document_id`'s privilege-escalation guard (`be7348a8b`):
  confirmed a document with `folder_id is None` cannot be re-filed into the
  (write-gated) vehicle folder by a caller who only holds `documents.view` —
  `_has_permission("documents.manage", ...)` is checked before the folder
  write, not merely before the apparatus link.
- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new `ondelete="SET NULL"` column missing `nullable=True`, no new
  cache-exclusion-list gap, no seeded-grant change shipped without a
  migration, no new JSON-column shallow-copy mutation.
- All 15 mypy-typing commits confirmed mechanical (annotate-the-assignment or
  widen-the-parameter shape only) by reading every hunk, not sampling.

### Standing flagged item (app-review rotation, cross-referenced, unchanged)

**AP2-4 (MED, `docs/app-review/apparatus.md`)** — the EVOC driver-eligibility
gate answers `eligible: True` identically for "no EVOC requirement" and "the
referenced apparatus can't be resolved" (a dangling `shifts.apparatus_id`,
which carries no FK). Flagged for an owner decision (fail closed vs. give the
column a real FK), mirrored in `KNOWN_LIMITATIONS.md`. Re-confirmed unchanged
this pass — still only logged, verdict untouched, per that doc's own
deliberate choice not to change a safety-gate's answer without a decision.

## Findings

### AP-19 — LOW — `update_report_config` could 500 instead of 400 on an explicit null against a required field — ✅ FIXED

**What:** `ApparatusService.update_report_config` applied its partial-update
payload with a raw `for field, value in update_data.items(): setattr(config,
field, value)` loop — no NOT NULL guard, unlike every sibling update path in
this file (`update_maintenance_record`, `update_nfpa_compliance`), both of
which already use the shared `apply_updates` helper for exactly this reason.
**Where:** `backend/app/services/apparatus_service.py` (`update_report_config`,
pre-fix).
**Failure scenario:** `PATCH /apparatus/report-configs/{id}` with
`{"name": null}` (or `report_type`/`is_scheduled` null) passes Pydantic
validation (`Optional[str] = None` on the Update schema) and reaches
`db.commit()`, which raises `IntegrityError` (MySQL 1048, `name` is
`nullable=False`) — an unhandled 500 (only `ValueError` is caught by the
endpoint) instead of the 400 a client clearing a required field should get.
Reproduced against real SQL first: both new tests failed on the unmodified
service with exactly that IntegrityError.
**Impact:** low severity — no data exposure or cross-tenant reach, just a
confusing 500 (and, since the exception surfaces after the row is already
mutated in the session, a partially-applied update depending on dict
ordering) for any `apparatus.manage` holder who PATCHes a report config with
an explicit null on a required field. Same bug shape CLAUDE.md Pitfall #1's
corollary describes, and the one `80fa67e75` had already fixed for
maintenance records in this same file one commit over — this path was missed.
**Fix:** replaced the raw loop with `apply_updates(config, update_data)`,
matching the pattern already used two methods away. A null against
`name`/`report_type`/`is_scheduled` now raises `ValueError("Field '...' cannot
be cleared")`, which the endpoint already maps to a 400. A null against a
genuinely nullable field (e.g. `description`) still clears it.

## Schema & migration notes

No schema change of this feature's own this pass. `main` briefly carried two
Alembic heads again (`cc91959dbaff`, `05ec84735fcf` — PR #3094's crew-training
migration and PR #3169/#3175's facilities migration each independently
joined the same prior pair), which turned CI red on this PR's first push with
"Multiple head revisions" — not a defect in this pass's own diff. A different
session's PR (#3176) merged the two with a no-op merge revision
(`70070d86ff27`) while this PR was already open; rather than wait on it, this
branch merged `main` in once it landed and picked that revision up for real
(not duplicated — no merge revision of this pass's own).

## Guard tests added

`backend/tests/test_xc1_operations_finance.py::TestApparatusReportConfigRequiredFieldClear`
— three tests: an explicit null on `name` and on `report_type`/`is_scheduled`
each raise `ValueError` rather than reaching the database (AP-19), and a null
on a genuinely nullable field (`description`) still clears it (so the fix
can't regress into refusing every null).

## Completion gate

| Check                                                             | Result                                            |
| ----------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations (whole tree)                      |
| `black --check app/ tests/ alembic/`                              | ✅ clean                                          |
| `isort --check-only app/ tests/ alembic/`                         | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ single head, 590 revisions (see note above)    |
| `python3 scripts/check_route_permissions.py --strict`             | ✅ 269 routes, 0 errors, 0 warnings (whole app)   |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception"` | ✅ 1118 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck` (frontend)                                    | ✅ clean                                          |
| `npm run lint` (frontend)                                         | ✅ clean, 0 errors/warnings                       |

Rotation row 13 → ✅ (pending PR merge). Next: Feature 14 (Equipment check
& shifts).

---

## Pass 14 (2026-10-06, rotation pass 7) — real delta (25 commits), 0 fixes, 0 new findings, route count +2 (NFPA compliance)

**Watchdog pickup.** PR #2968 (Feature 12, Facilities, pass 7) had merged
with 0 application-code changes (docs-only), so per `PROGRESS.md`'s own
rule it was not independently recordable. No `claude/security-review-*`
PR was open; rotation row 13 (Apparatus & NFC) was the first `⬜`.

**Backend/Frontend/Migrations scope:** unchanged from pass 13's
declaration, plus the same shared dependencies (`org_scoping.py`,
`core/permissions.py`, `core/audit.py`, `utils/model_updates.py`,
`utils/sql_search.py`, `core/dependencies.py`) the standing AP-17/AP-18
fixes rest on.

### Scope

**Confirmed full-depth clone before trusting any commit count** —
`git fetch --unshallow` reported "already a complete repository", so
(unlike the Inventory pass earlier in this rotation run) there was no
shallow-clone truncation risk here. `git log --no-merges` against the
full declared scope plus shared dependencies, since pass 13's merge (PR
#2623, `7ecac1cec`, 2026-09-17), returned **25 non-merge commits** out of
775 total non-merge commits on `main` in that window — not zero-delta,
but a real check rather than an assumption.

Of the 25: 4 are pure layout/copy/test-only changes confirmed via
`--stat`; 1 (`bb0bda095`, the workflow-review rotation's own W48 pass)
carries the `docs(workflow-review)` label but is **not** doc-only — it
also drops an ORM default on `fuel_type` in `models/apparatus.py` and
touches three apparatus form/list/detail frontend files (null-clearing
fields, accessibility labels) — read in full and found benign; the
remaining 20 are real application-logic commits, each read via `git
show` and checked against all seven checklist dimensions.

### Re-verified standing fixes

- **AP-17** (`create_equipment`'s `apparatus_id` FK validation) — still
  present and intact, now at `apparatus_service.py:1724-1730` (shifted
  from pass 13's 1680-1684 by intervening unrelated insertions, not
  touched itself). Same `assert_in_org(self.db, Apparatus, ...)` call,
  same comment.
- **AP-18** (`current_location_id` FK validation) — still present and
  intact: `create_apparatus` now at `apparatus_service.py:469-477`
  (was 419-425), `update_apparatus` now at `:675-683` (was 625-631).
  Both still call `assert_in_org(self.db, Location, ...,
allow_none=True, label="location")`.
- **A related pattern extended, not a regression:** the app-review
  pass's own commit (`667cbd10d`) added the same integrity-FK-validation
  shape (via the same `assert_in_org` helper) to four more fields
  (`required_evoc_level_id`, `component_id`, `service_provider_id`) at
  lines 480, 686, 1226, 1361, 2630, 2668 — consistent with AP-17/AP-18's
  own precedent, reviewed to confirm it follows rather than drifts from
  it.

### Route inventory

**`apparatus.py`: 90 routes, up from pass 13's 88** (`grep -c
"^@router\."`, not trusting the NFPA commit's own message). The two new
routes are `GET /apparatus/nfpa-settings` and `GET
/apparatus/{apparatus_id}/nfpa-summary` (`d566001eb`), both read-only,
both gated `apparatus.view`/`apparatus.manage`-equivalent, and verified
org-scoped (see below). **`nfc_tags.py`: 5 routes, unchanged.**

### Real commits reviewed, all clean

- **`d566001eb`** (new NFPA compliance feature, 2 new routes + CRUD
  service methods) — `list/get/create/update/delete_nfpa_compliance` and
  `get_nfpa_summary` all filter `organization_id`; `create_nfpa_compliance`
  resolves the target apparatus through the already org-scoped
  `get_apparatus` before accepting its id, satisfying XC-1. Unvalidated
  JSON input fails closed.
- **`a0307629d`** (public kiosk NFC badge-tap,
  `/api/public/v1/display/{code}/badge-tap`) — resolves the location only
  by `display_code` lookup (never an arbitrary id), re-checks both
  feature flags on every tap, IP+room rate-limited (60/min) in
  `display.py`, response stripped to first-name+initial only with full
  detail server-side-audit-logged, and the unknown-card case answers
  identically to the known-but-ineligible case to avoid a membership
  oracle. Carefully built; no gap found.
- **`511adf27c`** (NFC card-reissue tombstoning) — the existing-card
  lookup in `register_tag` stays org-scoped
  (`organization_id == str(organization_id)`), the new `user_id` is
  validated via `assert_in_org`, and the tombstone hash is keyed on the
  row's own id (never collides, never derivable from a real card read).
- **`0bcf35fd7`** (new `apparatus.manage_nfc_tags`/
  `locations.manage_nfc_tags` permissions) — seeded via migration
  `5bed4c485d2f`, matching the established seeded-grant pattern
  (Pitfall #23).
- **`014a4a44a`** ("Declare ondelete on every foreign key") — every
  `ondelete="SET NULL"` column in `models/apparatus.py` (~35 total)
  re-audited for the paired `nullable=True` (Pitfall #2): all present.
  This commit's own additions are all `ondelete="RESTRICT"`, which
  carries no such requirement.
- **`667cbd10d`** (app-review pass 5, mislabeled `docs(...)` but a real
  logic commit) — adds a real-database org-scoping regression test
  (AP2-6), logs the EVOC-gate "apparatus not found" case with org/member
  context (a deliberate design choice, unchanged verdict), removes a dead
  list comprehension, and the FK-validation extension noted above.
- **`f92fbd927`**, **`25b30e423`**, **`f8c3bea43`**, **`60855c344`**,
  **`30fb585ab`** — preferred-name display plumbing, department-local-date
  timezone fixes, an active-status check widened to include
  PROBATIONARY, and a one-line mypy fix. None touches auth, tenancy, or
  data exposure.
- **`8bdeaebe1`, `2f08c5d6a`, `a69519fce`, `a8044019f`, `38566a114`,
  `734f2904c`, `b32b65f88`, `5b0457bee`, `9a9ad6a91`** — nine
  unrelated-feature commits that only touch shared `core/permissions.py`
  (new permissions for other modules, a rank-display rename). None
  changes an apparatus/NFC grant.

No commit in this window touches `EquipmentCheckTemplateBuilder.tsx` or
`equipmentCheckHierarchy.ts` — on inspection those files live under
`frontend/src/modules/inventory/`, not `modules/apparatus/`, so passes
6-10's save/delete-race invariant is out of this feature's own scope
regardless of this pass's delta.

### Verified good ✅ (pass 14)

- Every new by-id/FK-accepting code path this pass introduced (NFPA
  compliance CRUD, NFPA summary, kiosk badge-tap, NFC reissue
  tombstoning) is org-scoped and FK-validated against XC-1/XC-2/XC-3.
- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation, no new
  `ondelete="SET NULL"` column missing `nullable=True`, no new
  cache-exclusion-list gap, no seeded-grant change shipped without a
  migration.
- AP-17/AP-18 re-confirmed intact rather than assumed from zero diff on
  their own lines (both shifted, from unrelated insertions above them).

### Completion gate

| Check                                                             | Result                                           |
| ----------------------------------------------------------------- | ------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                     | ✅ 0 violations (whole tree)                     |
| `black --check` (scope)                                           | ✅ clean                                         |
| `isort --check-only` (scope)                                      | ✅ clean                                         |
| `python3 scripts/validate_migrations.py --strict`                 | ✅ single head, 527 revisions                    |
| `python3 scripts/check_route_permissions.py --strict`             | ✅ 245 routes, 0 errors, 0 warnings              |
| `pytest tests/ -k "apparatus or nfc or evoc or driver_exception"` | ✅ 876 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck` (frontend)                                    | ✅ clean                                         |
| `npm run lint` (frontend)                                         | ✅ clean, 0 errors/warnings                      |
| `npx vitest run src/modules/apparatus`                            | ✅ 67 passed (8 files)                           |

Rotation row 13 → ✅ (pending PR merge). Next: Feature 14 (Equipment check
& shifts).

---

## Pass 13 (2026-09-17, rotation pass 6) — zero-delta re-verification, 0 fixed, 0 new findings

**Watchdog iteration.** The `/loop 30m /security-review` session had produced
no commit and had no open security-review PR for well over an hour past its
30-minute cadence, with `PROGRESS.md`'s Open PR row already reading "None" /
"Next: Feature 13 (Apparatus & NFC), pass 6" and no `claude/security-review-*`
branch in flight for apparatus (confirmed via `git fetch origin --prune` +
`git branch -r`, and `list_pull_requests` state=open → `[]`). This watchdog
picked up Feature 13 directly per Step 1, mirroring the Facilities pass 6 /
Inventory pass 6 / Documents pass 6 precedents recorded in `PROGRESS.md`.

**Scope for this pass.** Loaded `CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`
(pass 6, 2026-09-15 — all 13 established cross-cutting sweep classes clean,
0 new findings, re-verified against 80 commits) and this file's full pass
1–12 history rather than re-deriving any of it. No `docs/module-audit/*apparatus*`
or `docs/app-review/*apparatus*` file exists in the tree (checked via glob) — this
feature's only prior-art source is its own pass history plus SEC-00.

**Delta check.** Pass 12 merged as `229c7bd06` (PR #2565, verified via
`git log --grep "#2565"` and `git show --stat -s 229c7bd06`). `git diff --stat
229c7bd06..origin/main` across every declared scope file — `apparatus.py`,
`nfc_tags.py`, `apparatus_service.py`, `nfc_tag_service.py`,
`evoc_level_service.py`, `driver_exception_service.py`, `mcp/tools/apparatus.py`,
`models/apparatus.py`, `models/nfc_tag.py`, `schemas/apparatus.py`,
`schemas/nfc_tag.py`, `frontend/src/modules/apparatus` — plus every shared
dependency the standing AP-17/AP-18 fixes rest on (`org_scoping.py`,
`core/permissions.py`, `core/audit.py`, `utils/model_updates.py`,
`utils/sql_search.py`, `core/dependencies.py`) came back **completely
empty**, despite 201 intervening commits (`git rev-list --count
229c7bd06..origin/main`). Per Step 3, this is a fast zero-delta
re-verification pass: every standing item was re-read directly at its current
line number in the live tree, not inferred from diff silence.

**Standing fixes re-confirmed live, not just from diff silence:**

- **AP-17** (`create_equipment`'s `apparatus_id` FK validation) —
  `apparatus_service.py:1680-1684`, `assert_in_org(self.db, Apparatus, ...)`
  call present, comment intact (`# AP-17 (XC-1): apparatus_id is
client-supplied and the FK carries ondelete="CASCADE"...`).
- **AP-18** (`current_location_id` FK validation) —
  `apparatus_service.py:419-425` (`create_apparatus`) and `:625-631`
  (`update_apparatus`), both `assert_in_org(self.db, Location,
apparatus_data.current_location_id, ..., allow_none=True, label="location")`
  calls present, both `# AP-18 (XC-1)` comments intact.
- **Route/permission enumeration re-run fresh** (not diffed): `grep -c
"^@router\." apparatus.py` → 88, `nfc_tags.py` → 5 — both byte-identical to
  pass 11's and pass 12's counts.
- **`BaseHTTPMiddleware`** — 0 usages in any of this feature's four backend
  files (grep, this pass).
- **LIKE escaping** — every `.ilike()` call in `apparatus_service.py` (the
  `make`/`unit_number`/`name`/`vin` search filters) still passes
  `escape=LIKE_ESCAPE_CHAR` against a `like_pattern(...)`-built pattern
  (`apparatus_service.py:541-554`, read directly this pass).
- **`mcp/tools/apparatus.py`** — `git log -1` on the file shows its last
  change (`6e96e975f`) predates pass 12's merge; unchanged since pass 12
  read it fresh end to end and found it read-only, org-scoped, PII-redacted.

**No apparatus-scoped item is open or flagged.** Every AP-1 through AP-18
finding in this document's pass 1–12 history carries an `✅ FIXED`
disposition (confirmed by grep across the whole file for `OPEN`/`FLAGGED`
dispositions — zero matches). The one nearby item mentioning this feature —
`docs/KNOWN_LIMITATIONS.md`'s `CheckTemplateCompartment.children` /
`remote_side` entry — is itself marked **fixed** there (feature 13's own
AP-13 fix), not an open item. The only genuinely open cross-cutting item
touching this feature's transport (the outbound-URL DNS-rebinding TOCTOU) is
tracked and re-confirmed under SEC-00, not AP-13 — this feature makes no
outbound integration calls of its own (grep for `assert_outbound_url_safe`/
`create_integration_client` across the four backend scope files: 0 hits).

### Verified good ✅ (this pass)

- **Zero drift across 201 commits.** `git diff --stat` on every declared
  scope file and every shared dependency the standing fixes rest on returns
  empty — the same clean-gap shape passes 6 and 12 (and SEC-00 pass 6, same
  day) already established for other features/the whole app.
- **AP-17 and AP-18 fixes verified present at their current line numbers**,
  not merely assumed from a silent diff (see above).
- **Migration count unchanged** — 444 revisions, single head
  `6ab7d903fae5`, matching both pass 12's own gate and SEC-00 pass 6's
  independently-run count from two days prior.
- **isort verified actually run** (not silently skipped) — `pip show isort`
  confirms 9.0.1 installed, matching the version CI's Backend Lint job pins
  (`.github/workflows/ci.yml:121`).

## Findings

**0 new findings this pass.** Every prior AP-1–AP-18 finding remains
`✅ FIXED` and was re-confirmed live at its current line number, not merely
inferred from an empty diff.

## Schema & migration notes

No migration written this pass. Chain re-validated: 444 revisions
(unchanged from pass 12), single head `6ab7d903fae5`, no duplicate ids.

## Guard tests added

None. This pass added no new fix, so there is no new class to guard against
reintroduction; the pass-12 regression tests
(`TestCreateEquipmentFKValidation::test_foreign_apparatus_rejected`,
`TestCreateApparatusCurrentLocationFKValidation::test_foreign_current_location_rejected`,
`TestUpdateApparatusFKValidation::test_foreign_current_location_rejected`)
remain in `tests/test_apparatus_service.py` and passed in this pass's own
gate run.

## Completion gate (pass 13)

| Check                                                                                      | Result                                                                       |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                              | ✅ clean                                                                     |
| `black --check app/ tests/ alembic/`                                                       | ✅ 1599 files unchanged                                                      |
| `isort --check-only app/ tests/ alembic/`                                                  | ✅ clean (isort 9.0.1, matching CI's pinned version)                         |
| `python3 scripts/validate_migrations.py --strict`                                          | ✅ 444 revisions, single head `6ab7d903fae5`                                 |
| `pytest tests/ -q -k "apparatus"`                                                          | ✅ 292 passed, 1 skipped (pre-existing optional-dependency skip)             |
| backend full unit suite (`pytest tests/ -m "not integration and not slow and not docker"`) | ✅ 10199 passed, 1 skipped (pre-existing optional-dependency skip), 0 failed |
| `cd frontend && npm run typecheck`                                                         | ✅ 0 errors (aliased 7.0.2 compiler)                                         |
| `cd frontend && npm run lint`                                                              | ✅ 0 errors, 0 warnings                                                      |

No source files changed this pass — every check above is a re-verification,
not a fix, so there is nothing for a behavior-neutrality diff against
unmodified `HEAD` to compare.

---

## Pass 12 (2026-09-15, rotation pass 5) — two XC-1 gaps in the otherwise-thorough FK-validation sweep, both fixed; `mcp/tools/apparatus.py` reviewed for the first time under this feature

**Scope for this pass.** Step 0/1 per the rotation brief: `git fetch origin
main` clean; `PROGRESS.md`'s Open PR section read "None." with the Feature 12
(Facilities) pass 5 closure note beneath it and named "Next: Feature 13
(Apparatus & NFC), pass 5" explicitly; `list_pull_requests` (open) returned
only #2547/#2548, dependabot #2550-2552, and #2495 — no Feature 13/apparatus
branch or title. Loaded `AP-13-apparatus-nfc.md`'s full pass 1–11 history and
`docs/KNOWN_LIMITATIONS.md`'s one apparatus-adjacent entry (the
`TrainingCategory.subcategories` cross-reference under the FAC-16-adjacent
note — belongs to Training's own rotation slot, not this one) rather than
re-deriving either.

**Delta check.** Pass 11 merged as `1005d5bac` (PR #2428). `git diff --stat
1005d5bac..HEAD` across every declared scope file (`apparatus.py`,
`nfc_tags.py`, `apparatus_service.py`, `nfc_tag_service.py`,
`evoc_level_service.py`, `driver_exception_service.py`,
`models/apparatus.py`, `models/nfc_tag.py`, `schemas/apparatus.py`,
`schemas/nfc_tag.py`) came back completely empty — zero drift since pass 11,
the same clean-gap shape Facilities' own pass 5 saw. `mcp/tools/apparatus.py`
(280 lines) is also unchanged since pass 11's merge, but — confirmed by grep
— had never once been mentioned in this findings doc across passes 1–11,
despite being exactly the kind of feature-owned MCP tool module this
rotation's brief calls out as in-scope. Read fresh, end to end, for this pass
(see "Verified good" below).

**Standing flags re-confirmed.** This feature carries no open/flagged AP-N
finding of its own as of pass 11 — every AP-6 through AP-16 finding, and
every pass-9/10/11 frontend/backend race finding, is marked ✅ FIXED in this
document. The one adjacent open item
(`TrainingCategory.subcategories`, the `FAC-16-adjacent` entry in
`docs/KNOWN_LIMITATIONS.md`) is explicitly out of this feature's scope (it
belongs to the Training rotation slot, features 17/18) and unchanged.
Pass 11's own "Deferred, not fixed this round" note on
`CallTrackingService._partition_existing`'s classification aggregate query
also stands: that method lives in `call_tracking_service.py`, which is
Scheduling's file, not one of this feature's declared scope files, and the
deferral reasoning (an aggregate `COUNT`/`GROUP BY` that decides
classification, not whether a new row is created, so it does not produce a
doubling bug) is unchanged. Left to Scheduling's own rotation slot or a
future Codex round on that file, consistent with pass 11's own scope
boundary.

Having confirmed the delta and the standing flags, this pass re-read
`apparatus.py`'s 88 routes and `nfc_tags.py`'s 5 routes end to end against
CLAUDE.md Pitfall #14 (org-scoping/FK validation), #27 (capacity/race
locking), #9 (unbounded caches), and audit-log coverage, with particular
attention to every `create_*`/`update_*` service method that stores a
client-supplied foreign-key id — the class of finding this feature's own
`docs/rules/tenancy.md`-linked pattern (`assert_in_org`) exists to close, and
the class every one of AP-1, AP2-2, and pass-4's XC-1 fixes already belong
to.

### AP-17 (pass 12) — MED (multi-tenant isolation, CLAUDE.md Pitfall #14c) — `create_equipment` stored a client-supplied `apparatus_id` with no in-org validation, unlike every sibling create method on the same FK — ✅ FIXED

**What:** `ApparatusService.create_equipment` built and persisted an
`ApparatusEquipment` row directly from `equipment_data.model_dump()` with no
check that `equipment_data.apparatus_id` belongs to the caller's
organization. Every other method in this same file that accepts a
client-supplied `apparatus_id` validates it first — `create_photo` and
`create_document` both carry an explicit `# AP-1 (XC-1)` comment and an
`assert_in_org(self.db, Apparatus, ..., label="apparatus")` call;
`create_component`, `create_fuel_log`, and `create_operator` all resolve the
apparatus in-org before writing (via `get_apparatus` or `assert_in_org`).
`create_equipment` was the one method in the group that skipped it.

**Where:** `backend/app/services/apparatus_service.py`, `create_equipment`.

**Impact:** `ApparatusEquipment.apparatus_id` carries `ForeignKey("apparatus.id",
ondelete="CASCADE")` — a real, enforced FK, just against the wrong axis of
trust: MySQL only checks that _some_ row with that id exists, not that it
belongs to the caller's org. A caller with `apparatus.edit`/`.manage` (an
org-scoped permission — Pitfall #14b: the permission asserts the grant in the
caller's own org, not that the target row is in it) could point
`apparatus_id` at another organization's apparatus row. The equipment row
itself stays correctly org-stamped (so `list_equipment`'s own org filter
means it is never _read_ cross-tenant — no leak), but the reference is
dangling in a way ordinary use cannot see, and the `CASCADE` means it is not
inert: the moment the _other_ organization deletes that apparatus, this
org's equipment row disappears with it — an unrelated department's routine
fleet housekeeping silently deleting this org's own equipment record, with
nothing in this org's own audit trail to explain why.

**Fix:** added the same `assert_in_org(self.db, Apparatus, apparatus_id,
organization_id, label="apparatus")` call at the top of `create_equipment`,
mirroring `create_photo`/`create_document`'s existing pattern for the same
field.

**A related, lower-severity gap left flagged rather than fixed:**
`ApparatusEquipmentCreate.inventory_item_id` is the same shape — a
client-supplied id naming a row in another module (`InventoryItem`, feature 11) — but the column carries no `ForeignKey` constraint at all (a
deliberately loose, "optional link to inventory item" coupling per the
model's own comment), and grep confirms it is never read back or resolved
anywhere in this feature's code — stored and returned as a bare string, never
joined or dereferenced. With no CASCADE risk and no reachable read path, this
one is inert today, not a live gap the way `apparatus_id` was; validating it
would only pay off once something resolves it, which nothing currently does.
Left unfixed and unflagged in `KNOWN_LIMITATIONS.md` — the CLAUDE.md Hard
Stop bar is for a fix that exceeds scope, not for a change with no
demonstrated effect, and inventing a resolver just to have something to
validate would be scope creep in the other direction.

**Regression test:** `backend/tests/test_apparatus_service.py`,
`TestCreateEquipmentFKValidation::test_foreign_apparatus_rejected` — mocks
`db.execute` to return no row for the `Apparatus` lookup and asserts
`create_equipment` raises `ValueError` (message containing "apparatus")
before ever constructing the `ApparatusEquipment` row. Confirmed failing
pre-fix (`Failed: DID NOT RAISE ValueError`) via `git stash push -u` on the
fix alone (test file kept, service file stashed), confirmed passing with the
fix restored, stash re-applied and dropped only after both were verified.

### AP-18 (pass 12) — MED (multi-tenant isolation, CLAUDE.md Pitfall #14c) — `current_location_id` was never validated in-org on either `create_apparatus` or `update_apparatus`, unlike its sibling field `primary_station_id` — ✅ FIXED

**What:** `Apparatus.current_location_id` and `Apparatus.primary_station_id`
are the identical FK shape — both `ForeignKey("locations.id")`, both
optional, both resolved through the same `Location` model — the only
difference being what each means ("where the unit is assigned" vs. "where it
currently sits"). `create_apparatus` and `update_apparatus` both validate
`primary_station_id` in-org via `assert_in_org`, and `update_apparatus`'s own
docstring-level comment says the intent explicitly: _"validate every
client-supplied FK is in-org before it is written anywhere."_ `current_location_id`
was the one field that comment's own enumeration missed — grepped across
`apparatus_service.py` and confirmed it is referenced nowhere outside the
schema and the model's relationship declaration, with no validation on
either the create or the update path.

**Where:** `backend/app/services/apparatus_service.py`, `create_apparatus`
and `update_apparatus` (both missing a `current_location_id` check
alongside the existing `primary_station_id` one).

**Impact:** lower severity than AP-17 — `current_location_id` carries no
`ondelete` clause at all (plain `ForeignKey("locations.id")`, so a dangling
reference cannot cascade-delete anything), and neither `get_apparatus` nor
`list_apparatus` eager-loads the `current_location` relationship into a
response (`ApparatusResponse` projects only the bare `current_location_id`
string, confirmed by reading the schema; the MCP tool's own `_apparatus()`
resolves the display name through a separately org-scoped `_location_names`
query, so a foreign id there degrades to a blank name rather than leaking
the other org's location). Still a real Pitfall #14c gap — a
dangling/mis-attributed reference that the code's own stated intent
("every client-supplied FK") committed to closing and missed one field of —
and the kind of thing that turns into a live leak the moment a future reader
adds a `selectinload(Apparatus.current_location)` without knowing the field
was never validated the way its sibling was.

**Fix:** added the identical `assert_in_org(self.db, Location,
apparatus_data.current_location_id, organization_id, allow_none=True,
label="location")` call immediately after the existing
`primary_station_id` check, in both `create_apparatus` and `update_apparatus`.

**Regression tests:** `backend/tests/test_apparatus_service.py` — two new
tests, one per method:
`TestCreateApparatusCurrentLocationFKValidation::test_foreign_current_location_rejected`
(patches `get_apparatus_type`/`get_apparatus_status` to resolve in-org,
mocks the unit-number-uniqueness and `primary_station_id` queries to answer
"no conflict" / "not supplied", and asserts the `current_location_id`
lookup's empty result raises `ValueError`) and
`TestUpdateApparatusFKValidation::test_foreign_current_location_rejected`
(same shape, on `update_apparatus`). Confirmed both failing pre-fix
(`Failed: DID NOT RAISE ValueError`) via `git stash push -u` on the fix alone,
confirmed passing with the fix restored, stash re-applied and dropped only
after both were verified.

### Verified good ✅ (this pass)

- **`mcp/tools/apparatus.py` (first review under this feature).** All five
  tools (`list_apparatus`, `get_apparatus_text`, `get_fleet_summary`,
  `list_apparatus_maintenance`, `get_maintenance_record_text`) are read-only,
  org-scoped through `principal.organization_id` on every query (including
  `_location_names`'s own defense-in-depth org filter, the same pattern
  `NfcTagService._name_map` already documents), and every free-text field
  passes through `scrub_text` (PII/PHI redaction) before being returned. A
  client-supplied `apparatus_id`/`record_id`/`field` is parsed with
  `parse_uuid` and resolved through the already-org-scoped
  `get_apparatus`/`get_maintenance_record`, so a cross-org id 404s rather
  than resolving. No mutation tools exist in this module, so the registry's
  `gate="write"` switch does not apply here. No unbounded in-memory cache
  (grepped for `_cache`/`defaultdict`/`lru_cache`/module-level `{}` across
  the whole feature — none found, consistent with pass 1-11's own findings).
- **`create_operator`/`update_operator`, `create_photo`/`create_document`,
  `create_component`/`update_component`, `create_maintenance_record`/
  `update_maintenance_record`, `create_nfpa_compliance`, `EvocLevelService`'s
  `create_level`/`update_level`/`auto_add_operators_for_evoc_completion`, and
  every method in `driver_exception_service.py`** — read fresh end to end
  this pass specifically hunting for the AP-17/AP-18 shape (a client-supplied
  FK the sibling methods validate but one method in the group skips); all
  other create/update paths in this feature already validate every
  client-supplied FK they accept, or accept none. `DriverExceptionService.review_exception`/
  `revoke_exception` use a conditional `UPDATE ... WHERE status = <expected>`
  with a `rowcount == 0` check rather than a row lock to close their
  read-then-write race (Pitfall #27) — confirmed correct and already
  equivalent to a locking read for this shape (the database, not application
  code, arbitrates which of two concurrent reviews wins).
- **`ApparatusOperator`'s unique index** (`idx_apparatus_operators_apparatus_user`
  on `(apparatus_id, user_id)`) and **`NfcTag`'s** (`uq_nfc_tag_org_uid` on
  `(organization_id, uid_hash)`, re-confirmed from pass 11) both still back
  their respective read-then-write create paths at the database level, so a
  race on either (two concurrent EVOC-completion auto-adds; two concurrent
  card registrations) fails the second `INSERT` rather than duplicating a
  row.
- **Route auth coverage 88/88 (`apparatus.py`) + 5/5 (`nfc_tags.py`)** —
  re-confirmed via a fresh AST walk; unchanged since pass 11 (zero diff on
  either file).
- **Audit logging on `nfc_tags.py`** — all four mutating routes
  (`register_nfc_tag`, `update_nfc_tag` when `status` changes,
  `delete_nfc_tag`, `station_check_in` on a successful check-in/out) still
  call `log_audit_event`, unchanged since pass 2's AP-7 write-up first
  confirmed it.
- **LIKE escaping and `SET NULL`/`nullable=True` pairing** — re-confirmed
  unchanged (zero diff on `apparatus_service.py`/`models/apparatus.py`/
  `models/nfc_tag.py` since pass 11, which itself re-confirmed both).

## Completion gate (pass 12)

| Check                                                                                  | Result                                                                                |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8 app/services/apparatus_service.py tests/test_apparatus_service.py`             | ✅ 0 violations                                                                       |
| `black --check app/services/apparatus_service.py tests/test_apparatus_service.py`      | ✅ clean                                                                              |
| `isort --check-only app/services/apparatus_service.py tests/test_apparatus_service.py` | ✅ clean                                                                              |
| `pytest tests/test_apparatus_service.py`                                               | ✅ 13 passed (3 new, 10 pre-existing)                                                 |
| `pytest -k "apparatus or nfc or evoc or driver_exception"`                             | ✅ 534 passed, 1 skipped (pre-existing optional-dependency skip)                      |
| `pytest tests/` (full backend suite)                                                   | ✅ 12571 passed, 21 skipped (pre-existing Docker/optional-dependency skips), 0 failed |
| `tsc --noEmit` / `eslint .`                                                            | n/a — no frontend file touched this pass                                              |

---

## Pass 11 (2026-09-09, rotation pass 4) — one P2 fixed: `member_check_in` is the one check-in path in this feature's reach with no capacity/race lock at all

**Scope for this pass.** Rotation pass 4 assigned Feature 13 directly (out of
the normal ⬜-first order) rather than after Facilities; row 13 was still ⬜
going in. `git diff` from pass 10's merge (`05372cb91`) to this pass's start
touched only `schemas/apparatus.py` (+6 lines — `ApparatusStatusChange`/
`ApparatusArchive` gained `alias_generator=to_camel` so the frontend's
camelCase archive payload validates; behavior-neutral, `populate_by_name`
keeps snake_case callers working) and six frontend files fixing a dead
`Archive` button (it navigated to `/apparatus/{id}/archive`, which matches no
route, and dropped the user on the dashboard with the apparatus still in
service — now a proper `ArchiveApparatusModal` posting the same endpoint
`archive_apparatus` already gated on `apparatus.manage`). `apparatus_service.py`,
`nfc_tag_service.py`, `evoc_level_service.py`, `driver_exception_service.py`,
and both model files are byte-identical to pass 10. Given that, this pass
re-ran the mechanical checks fresh (route-auth AST walk, `.ilike()` escape
grep, `SET NULL`/`nullable=True` pairing) rather than re-deriving them, spot-
read `change_apparatus_status`/`archive_apparatus` (the two routes the
frontend diff touches) end to end, and — per this pass's explicit brief —
traced every check-in code path this feature owns or dispatches into for the
CLAUDE.md Pitfall #27 shape (a capacity/uniqueness read-then-write with no
row lock).

**What "check-in" means in this feature, corrected from the brief's framing.**
There is no apparatus/equipment check-in concept anywhere in
`apparatus_service.py` (confirmed by grep — no `check_in`/`checkout`/
`active_session` in that file at all). The check-in surface this feature
actually owns is `nfc_tags.py`'s station endpoint: a member ID card tapped at
a kiosk, dispatched by `NfcTagService.check_in` to one of three targets —
shift, event, or admin-hours — each resolved through an org-scoped getter and
then handed to that target module's own existing service method
(`SchedulingService.member_check_in`, `EventService.self_check_in`,
`AdminHoursService.clock_in`), exactly as pass 2 documented and by design
(`nfc_tag_service.py:8-13`'s own docstring). Auditing "the check-in path this
feature drives" therefore means following the dispatch into whichever of
those three methods actually mutates the row, not stopping at the dispatch
itself.

### AP-13 finding 2 (pass 11) — P2 (data integrity + reachable crash) — `SchedulingService.member_check_in` is a read-then-write on `ShiftAttendance`, which carries no unique constraint, and unlike its two NFC-dispatch siblings took no lock at all — ✅ FIXED

**What:** `member_check_in` reads for an existing `ShiftAttendance` row
(`shift_id`, `user_id`) with a plain `SELECT`, then either updates that row
or inserts a new one. Two check-ins landing at once — the textbook case is a
bounced NFC tap (a card held a beat too long, or a member who tapped, didn't
see the kiosk update, and tapped again; `nfc_tag_service.py`'s own
`MIN_TOGGLE_SECONDS` comment names this exact bounce scenario for the
direction-resolution logic one call up), or the kiosk racing the member's own
phone — can both read "no attendance yet" and both insert a row.
`shift_attendance` has no unique index on `(shift_id, user_id)` (confirmed by
reading the full model, `app/models/training.py:3041-3067` — only
single-column indexes on `shift_id` and `user_id` separately), so nothing at
the database layer stops the second insert either.

The two siblings this method sits beside in the same dispatch — the ones the
NFC feature actually delegates to — do not have this gap:
`AdminHoursService.clock_in` locks the caller's `User` row and takes its
active-session check as a locking read specifically to serialize concurrent
clock-ins (`app/services/admin_hours_service.py:219-234`, with a comment
naming Pitfall #27 by number); `EventService.self_check_in` locks the parent
`Event` row before touching `EventRSVP`, and `EventRSVP` additionally carries
a DB-level unique index on `(event_id, user_id)`
(`app/models/event.py:406-411`) as a second line of defense. `member_check_in`
had neither: no row lock, and `ShiftAttendance` has no unique constraint to
fall back on. `get_shift_by_id` — the very method `member_check_in` calls to
load its parent row — already has a `for_update` parameter for exactly this
purpose, with a docstring pointing at the seat-capacity checks in
`request_to_join_shift` as the pattern to follow
(`app/services/scheduling_service.py:1417-1437`); `member_check_in` simply
did not pass it.

**Where:** `backend/app/services/scheduling_service.py`, `member_check_in`
(pre-fix: shift fetched without `for_update`, existing-attendance check a
plain `SELECT`).

**Impact, and why this is P2 not P1:** not a cross-tenant or authorization
issue — both racing requests are the same member checking in to the same
shift, so there is no IDOR shape here. Two consequences, one silent and one
loud:

- **Data integrity.** A duplicate `ShiftAttendance` row for one member on one
  shift misrepresents attendance — reporting, hours-history and any
  finalization math that assumes one row per member per shift now has two,
  one of which never gets a `checked_out_at`.
- **Reachable crash.** `member_check_out` and `get_my_attendance` both read
  the attendance row with `scalar_one_or_none()`, which raises
  `MultipleResultsFound` the instant more than one row matches. Once the
  race has fired once for a shift+member pair, every subsequent check-out or
  attendance-read for that pair throws an unhandled exception (a 500, not
  the caught `ValueError` → 400 the rest of this method uses for domain
  refusals) until someone manually deletes the duplicate row. A kiosk bounce
  — a genuinely ordinary, not-attacker-driven event — can put a member's
  attendance record into a state where checking out crashes.

**Fix:** two changes, mirroring the pattern `get_shift_by_id`'s own docstring
already points at and `request_to_join_shift`'s seat-capacity checks already
use elsewhere in this same file:

1. `shift = await self.get_shift_by_id(shift_id, organization_id)` →
   `..., for_update=True)` — locks the shift row, serializing concurrent
   check-ins for that shift the way a seat claim is serialized.
2. The `existing` `ShiftAttendance` lookup gained `.with_for_update()`. This
   is the part CLAUDE.md Pitfall #27 calls out as the one everybody misses:
   under InnoDB's default REPEATABLE READ a plain `SELECT` answers from the
   snapshot taken at the transaction's _first_ read (in a real request,
   that's whatever `get_current_user`'s own lookup read before this method
   was ever called), and taking the shift lock does not by itself refresh
   that snapshot for a different table. A second check-in that blocked on
   the shift lock and then ran a plain `SELECT` for `existing` could still
   see the pre-commit "no row yet" snapshot and insert anyway. Only a
   locking read on the count/existence check itself always returns the
   latest committed version.

Both changes are additive locking, not a behavior change for the
non-concurrent case: a single check-in still reads, still decides, still
writes, just now inside a lock instead of outside one.

**Failure scenario, reproduced live** (two real, independently-committing
sessions — the savepoint-based `db_session` fixture never truly commits and
so cannot demonstrate cross-transaction visibility): session A locks the
shift row exactly as `member_check_in`'s first line now does; session B — the
real, unmodified `member_check_in`, instrumented only to signal an
`asyncio.Event` the moment it reaches its own locking shift-fetch — is
started concurrently and confirmed still blocked (`assert not b_task.done()`)
after the event fires plus a 200ms grace window, proving genuine DB-level
blocking rather than incidental scheduler ordering. Session A then inserts
the attendance row a first tap would have written and commits, releasing the
lock. Session B unblocks, and — because its own `existing` read is now a
locking read — correctly resolves to `(None, "Already checked in")` instead
of inserting a second row. A fresh third session confirms exactly one
`ShiftAttendance` row exists for the pair afterward.

Pre-fix, the same test times out waiting for the tracking `Event` — session
B's `get_shift_by_id` is never called with `for_update=True`, so it never
blocks on session A's lock at all, which is itself the failure signature for
a test whose entire premise is that parameter being passed (mirroring
`test_emergency_contact_name_race.py`'s own note about the same technique).
Confirmed via `git stash push -u` on the fix alone (test kept, fix stashed):
`TimeoutError` pre-fix, passes post-fix, stash re-applied and dropped only
after both were verified.

**Scope note — why this is fixed here rather than flagged for Scheduling's
own rotation slot (Feature 15).** `member_check_in`/`member_check_out` live in
`scheduling_service.py`, not one of this feature's declared files, which is
the same shape as pass 3's AP-8 (fixed, `apparatus.py`'s own model) versus its
sibling `TrainingCategory.subcategories` (flagged, not fixed, because it lives
in Training's own model file with no reachable trigger from this feature's
routes). This one reads differently: the trigger _is_ this feature's own
primary interaction — a tap at the NFC check-in station this rotation slot
owns end to end (`nfc_tags.py` → `nfc_tag_service.py::_check_in_shift` →
`member_check_in`) — not merely a structurally-similar bug living in a
same-shaped column elsewhere. CLAUDE.md's own root-cause rule ("fix it at its
root cause, in the same commit... the age or origin of an error never
downgrades your obligation to address it") and the Hard Stop clause's
"exceeds scope" bar (hundreds of violations across unrelated files) both
point the same direction for a single, well-contained, two-line lock in one
method with an existing, already-proven-safe pattern in the same file to
follow. `member_check_out` was read and left alone: it mutates a single
already-existing row (no insert), so a race there is a last-writer-wins on
`duration_minutes` between two commits seconds apart, not a duplicate-row or
crash risk, and locking it would not be closing a comparable gap.

### AP-13 finding 3 (pass 11, Codex round 2 on PR #2428) — P2 (reliability, lock-ordering deadlock) — `finalize_shift` and `member_check_in` locked the shift and attendance rows in opposite orders — ✅ FIXED

**What:** Codex's review of finding 2's own fix caught that `finalize_shift`
fetches its shift row with a plain, non-locking `get_shift_by_id` call, while
`member_check_in` (this pass's own fix, above) now locks the shift row
_first_ and only locks `ShiftAttendance` _second_. `finalize_shift` does the
opposite in practice, even though it never calls `.with_for_update()`
explicitly: it auto-closes any open `ShiftAttendance` rows for the shift (an
UPDATE, which takes an implicit InnoDB row lock the moment SQLAlchemy flushes
it) well before it ever mutates the `Shift` row itself
(`shift.is_finalized = True`, flushed at commit, right at the end of the
method). Two transactions taking the same two locks in opposite orders is a
textbook InnoDB deadlock: a member's NFC tap landing while an officer
finalizes the same shift could have either transaction aborted with a
deadlock error, an intermittent failure on an otherwise ordinary check-in or
close-out.

**Where:** `backend/app/services/scheduling_service.py`, `finalize_shift`
(the initial `shift = await self.get_shift_by_id(shift_id, organization_id)`
call, pre-fix with no `for_update`).

**Fix:** `for_update=True` on that same initial fetch, so `finalize_shift`
now queues on the shift lock before it ever touches `ShiftAttendance`,
matching `member_check_in`'s order. This is lock-ordering consistency, not a
capacity fix in its own right — `finalize_shift` has no read-then-write race
of its own to close, it just needed to stop taking its two locks in the
reverse order of the method it now runs alongside.

**Regression test, and why it isn't a live deadlock reproduction:**
reproducing an actual cross-table InnoDB deadlock reliably depends on precise
timing on both sides and on gap-lock specifics tied to the exact indexes
involved — fragile compared to what this fix actually needs demonstrated.
What matters is that `finalize_shift` now blocks on the same shift-row lock
`member_check_in` takes, the same way a second concurrent `member_check_in`
call already does (finding 2's own test). If both methods always queue on
the shift lock first, neither can be holding an attendance lock while
waiting on a shift lock the other already holds — the reversed order is
structurally eliminated, not merely made less likely. New test,
`backend/tests/test_shift_finalize_lock_order_race.py` — two real,
independently-committing sessions: session A locks the shift exactly as
`member_check_in`'s own first step does; session B runs the real,
unmodified `finalize_shift`, instrumented only to signal an `asyncio.Event`
the moment it reaches its own locking shift-fetch. Confirmed still pending
(`assert not b_task.done()`) after the event fires plus a 200ms grace
window, proving genuine DB-level blocking. Session A then releases (a plain
rollback — this test only exercises lock _order_, not a specific outcome);
session B unblocks and finalizes normally. Confirmed failing
(`asyncio.TimeoutError` waiting on the tracking `Event` — `finalize_shift`
never even attempts a locking read pre-fix) via `git stash push -u` on the
fix alone, confirmed passing with the fix restored, stable across 3
consecutive re-runs before being trusted.

**A second, related Codex finding on finding 2's own guard test — the
attendance-lock half wasn't actually exercised:** Codex separately caught
that `test_shift_check_in_race.py`'s session B never establishes a
consistent-read snapshot before A commits: B's very first statement is
`member_check_in`'s own locking shift-fetch, which by construction blocks
until _after_ A's commit releases the shift lock. Because a locking read
always returns the latest committed data regardless of any snapshot, and
because it is also B's first read in its own transaction, any _later_ read
in that same transaction — locking or not — would see A's already-committed
row anyway, simply because nothing in B's transaction had run early enough
to pin a stale view. That means the test's final assertions would have
passed even if `.with_for_update()` were removed from `member_check_in`'s
own `ShiftAttendance` check, silently failing to exercise the second half of
finding 2's own fix (the same "the count/existence check itself must be a
locking read" half of CLAUDE.md Pitfall #27 that FAC-57 also had to learn
this rotation). Fixed by adding a plain, non-locking read of `ShiftAttendance`
via session B _before_ A commits (and before B's own `member_check_in` task
is even started), pinning B's snapshot to "no attendance row yet." Verified
by removing `.with_for_update()` from `member_check_in`'s attendance check
in isolation (source edited directly, reverted after) with the corrected
test in place: the test now fails (`AssertionError`, B incorrectly resolves
to "already checked in" with a record it should not have been able to see)
without that half of the fix, and passes with it restored — proving the
corrected test actually guards what it claims to, not merely that it reads
correctly.

### AP-13 finding 4 (pass 11, Codex round 3 on PR #2428) — P2 (reliability, lock-ordering deadlock) — `save_closeout_calls` and `finalize_shift` locked the shift and call-record rows in opposite orders — ✅ FIXED

**What:** Codex's review of finding 3's own fix caught the same shape of
deadlock in a second pair of methods: `save_closeout_calls` (the closeout
wizard's "how many calls did the apparatus run" step) fetches its shift row
with a plain, non-locking `get_shift_by_id` call, then — when a count is
provided — calls `CallTrackingService.record_shift_calls`, which issues
`DELETE`/`UPDATE` statements against `OrgCall`/`OrgCallResponse` rows (an
implicit InnoDB lock the moment those statements execute), and only updates
`shift.closeout_step` at commit, acquiring the shift-row lock last.
`finalize_shift` (finding 3's own fix) does the opposite: it locks the shift
row first, then reconciles those same call rows through the identical
`record_shift_calls` call later in the method. An officer saving the
closeout-calls step while another officer (or the same officer, a second
tab) finalizes the same shift could have either transaction aborted with a
deadlock error — the same failure mode finding 3 closed for `member_check_in`,
now reopened by a different method reaching the same two tables in the
opposite order.

**Where:** `backend/app/services/scheduling_service.py`, `save_closeout_calls`
(the initial `shift = await self.get_shift_by_id(shift_id, organization_id)`
call, pre-fix with no `for_update`). Confirmed by grep that
`record_shift_calls`/`attach_response` have exactly these two call sites in
the whole codebase — no third method needs the same fix.

**Fix:** `for_update=True` on that same initial fetch, so `save_closeout_calls`
now queues on the shift lock before it ever touches `OrgCall`/`OrgCallResponse`,
matching `finalize_shift`'s order. Lock-ordering consistency again, not a
capacity fix of its own — `save_closeout_calls` has no read-then-write race
to close on its own account, it just needed to agree with `finalize_shift`
on which lock comes first.

**Regression test:** same reasoning as finding 3 — proving the actual fix
mechanism (blocks on the shift lock) rather than a fragile live cross-table
deadlock reproduction. New test,
`backend/tests/test_shift_closeout_calls_lock_order_race.py` — two real,
independently-committing sessions: session A locks the shift exactly as
`member_check_in`'s own first step does; session B runs the real,
unmodified `save_closeout_calls`, instrumented the same way as finding 3's
test. Confirmed still pending after the event fires plus a 200ms grace
window, proving genuine DB-level blocking. Session A releases; session B
unblocks and saves normally. Confirmed failing (`asyncio.TimeoutError` —
`save_closeout_calls` never even attempts a locking read pre-fix) via
`git stash push -u` on the fix alone, confirmed passing with the fix
restored, stable across 3 consecutive re-runs.

### AP-13 finding 5 (pass 11, Codex round 4 on PR #2428) — P2 (reliability, SQLAlchemy identity-map staleness) — a locking re-read of an already-loaded shift silently returned the stale, pre-lock object — ✅ FIXED

**What:** Codex's review of finding 4's own fix caught that the shift-lock
fix, while acquiring a real database-level lock, could still hand the
caller stale data. `finalize_shift` and `save_closeout_calls` are both
reached through REST endpoints that call `_authorize_shift_management`
first, which does a plain, non-locking `get_shift_by_id` to check the
caller's permission — loading the `Shift` row into the session's SQLAlchemy
identity map. The service method then makes its own locking call
(`get_shift_by_id(..., for_update=True)`) on the **same session**. SQLAlchemy's
identity map means that second call is not what it looks like: the
`SELECT ... FOR UPDATE` genuinely reaches the database, genuinely blocks on
another transaction's lock, and genuinely reads the latest committed row
once it unblocks — but because the `Shift` for this id is already present
in the session's identity map from the earlier, non-locking load, SQLAlchemy's
default behavior returns that _same Python object_, unchanged, rather than
repopulating its attributes from the freshly-fetched row. The lock is real;
the object handed back to the caller is stale. A caller then reading
`shift.is_finalized` off that "locked" shift sees whatever it was at the
_first_ read, not the current, just-committed truth the lock exists to
guarantee — the exact scenario Codex named: a `save_closeout_calls` request
that raced a concurrent `finalize_shift` could pass its `is_finalized` guard
against a shift that had, in truth, just been finalized while it waited on
the lock, and go on to reconcile `OrgCall` rows on an already-finalized
shift.

**Where:** `backend/app/services/scheduling_service.py`, `get_shift_by_id`
— the `for_update=True` branch had no `populate_existing`.

**Fix:** added `.execution_options(populate_existing=True)` to the query
whenever `for_update=True`, so a locking read always refreshes the object
it returns, identity-map hit or not. Fixed once in `get_shift_by_id` itself
rather than at each of the three call sites (`member_check_in`,
`finalize_shift`, `save_closeout_calls`) — this closes the gap for all of
them, including any future caller that also authorizes through a
pre-loading check before locking.

**Regression test:** `backend/tests/test_shift_lock_identity_map_staleness.py` —
two real, independently-committing sessions, deliberately mimicking
`_authorize_shift_management`'s own shape: session B does a plain read
first (populating its identity map with `is_finalized=False`), then session
A locks the shift and later commits `is_finalized=True`, then session B's
own locking re-read (on the same session/object as its first read) is
asserted to return `is_finalized=True` — proving the fix, not just that the
lock blocks. Confirmed failing (`assert False == True` — B's `is_finalized`
still read `False`, its stale preload, even though the row was correctly
locked and A's commit had already landed) via `git stash push -u` isolating
only the `populate_existing` addition (the earlier `for_update=True` fixes
from findings 2–4 stayed in place, since they are already committed —
isolating just this fix required nothing further), confirmed passing with
the fix restored, stable across 3 consecutive re-runs.

### Finding 6 (P1, Codex round 5 — `populate_existing` breaks UTC tagging on refresh)

**What:** Codex's review of finding 5's own fix caught that the
`populate_existing=True` addition, while correctly refreshing a stale
identity-map object, silently undoes a different, unrelated invariant:
`core/database.py` tags every naive `DATETIME` value as UTC-aware the
moment SQLAlchemy loads it (`_on_load_stamp_utc`, registered only on the
`"load"` event) — this exists because MySQL's `DATETIME` columns carry no
tzinfo of their own, so aiomysql always hands back naive `datetime`
objects even under `DateTime(timezone=True)`. `_authorize_shift_management`
loads the shift with a plain `get_shift_by_id` first, on the same session
the service method then uses for its own `for_update=True` call — that
first, plain load is a genuine SQLAlchemy `"load"` event, and is what
stamps `shift.end_time` as UTC-aware in the first place. But repopulating
an object _already_ in the identity map (exactly what `populate_existing`
does, and exactly what `session.refresh()` has always done elsewhere in
this codebase) fires a _different_ event, `"refresh"` — a distinct
registration with a distinct callback signature
(`refresh(target, context, attrs)` vs. `load`'s `(target, context)`) — and
nothing was listening for it. So the locking re-read's own tzinfo stamping
never ran, and the object came back with `end_time` naive again, as if it
had never been tagged.

This is not confined to the race Codex's own finding 5 report described.
It hits _every ordinary_ `finalize_shift` call with a real `end_time`,
because the authorize-then-lock double read happens unconditionally on
the REST path, race or no race. `finalize_shift` immediately evaluates
`shift.end_time > datetime.now(timezone.utc)` — comparing the now-naive
`end_time` against an aware `datetime.now(timezone.utc)` raises
`TypeError`, which `finalize_shift`'s own `except Exception` catches and
returns as `error`, surfacing to the caller as a 400/500 instead of a
normal finalize. Reproduced directly: a single ordinary
`_authorize_shift_management`-then-`finalize_shift` sequence, no
concurrency at all, raised
`"can't compare offset-naive and offset-aware datetimes"` pre-fix.

**Where:** `backend/app/core/database.py` — the UTC-tagging listener was
registered only on SQLAlchemy's `"load"` event.

**Fix:** factored the column-walking/stamping logic into a shared
`_stamp_utc(target)` helper, and registered it on **both** `"load"`
(`_on_load_stamp_utc`) and `"refresh"` (`_on_refresh_stamp_utc`) — the two
events have different callback signatures (`refresh` also receives the set
of attribute names being refreshed, which this fix does not need and
ignores), so they need two separate `@event.listens_for` registrations
even though they now share one implementation. This covers `refresh()`
calls anywhere in the codebase, not just the `populate_existing` path —
`apparatus_service.py`, `training_session_service.py`,
`member_leave_service.py`, `admin_hub_service.py`, `template_service.py`
and `external_training_service.py` all call `session.refresh()` explicitly
elsewhere, and every one of those was exposed to the identical gap the
moment any of their refreshed models carried a `DateTime(timezone=True)`
column — this fix closes it for all of them at the same root cause,
consistent with Pitfall #29's rule against re-deriving what one already-
correct mechanism should be defining.

**Regression test:** `backend/tests/test_shift_refresh_utc_tagging.py` —
two tests on a single session (no concurrency needed, since the bug fires
on one ordinary request): the first mimics
`_authorize_shift_management`'s plain load followed by the service
method's own `for_update=True` re-read, and asserts `end_time` is still
tz-aware (and that the re-read genuinely returns the _same_ Python object,
not a fresh instance — confirming it exercises the refresh path, not a
cache-miss reload); the second drives the real `finalize_shift` after an
authorize-shaped preload and asserts it completes without raising.
Confirmed both fail pre-fix (`TypeError`/`assert "can't compare
offset-naive and offset-aware datetimes" is None`) via `git stash push -u`
isolating just the new `"refresh"` listener (the `"load"` listener and
`_stamp_utc` helper's shared logic stayed in the stash together, since the
helper itself is inert without a second registration — reverting the
smallest self-consistent unit), confirmed passing with the fix restored,
stable across 3 consecutive re-runs.

**Also required:** `backend/tests/test_scheduling.py`'s
`test_update_shift_validates_effective_time_range` (the `invalid-*` cases)
asserted `shift.start_time == at_hour(7)` after an explicit
`db_session.refresh(shift)` — an equality against a naive `datetime`. That
assertion was only ever true because `refresh()` previously left
`start_time` naive (the very bug this finding fixes); once `refresh()`
correctly UTC-tags it, the comparison is aware-vs-naive and no longer
equal. Updated both assertions to normalize with `.replace(tzinfo=
timezone.utc)` before comparing, the same pattern the test's own `valid`
branch already used two lines above for exactly this reason.

### Finding 7 (P2, Codex round 6 — `save_closeout_attendance` had the same reversed lock order)

**What:** Codex's review of finding 6's own fix found a third instance of
findings 3/4's shape: `save_closeout_attendance` (closeout wizard step 1)
also read the shift with a plain, non-locking `get_shift_by_id`, then looped
over the submitted attendance entries. An entry for a member who already has
a `ShiftAttendance` row mutates that row's `checked_in_at`/`checked_out_at`
in place; an entry for a member with no row yet calls `_user_in_org` first
(the XC-1 in-org check for a client-supplied user id), which issues a
`SELECT` and therefore triggers SQLAlchemy's autoflush — flushing the
already-mutated existing attendance row (an implicit UPDATE, and therefore
an implicit row lock) before `shift.closeout_step` is ever assigned, let
alone the shift row locked. `finalize_shift` (finding 3) now locks the shift
row first and only reconciles attendance/call rows afterward — the reverse
order. A closeout-attendance save that updates one existing member and adds
one new member, racing a finalize on the same shift, could deadlock,
aborting one of two otherwise unrelated, ordinary requests. Same bug class
as findings 3 and 4, reached through a different implicit flush (autoflush
via `_user_in_org`'s `SELECT`, rather than a DELETE/UPDATE inside
`record_shift_calls`).

**Where:** `backend/app/services/scheduling_service.py`,
`save_closeout_attendance` — the initial `get_shift_by_id` call had no
`for_update=True`.

**Fix:** locks the shift row first (`get_shift_by_id(..., for_update=True)`),
matching `finalize_shift` and `save_closeout_calls`. Grepped for other
callers that mutate an existing `ShiftAttendance` row ahead of a
`_user_in_org`/other `SELECT` in the same method; `save_closeout_attendance`
is the only one — `member_check_in` (finding 2) and `save_closeout_calls`
(finding 4) both already lock the shift first.

**Regression test:**
`backend/tests/test_shift_closeout_attendance_lock_order_race.py` — same
blocking-proof pattern as findings 3/4: two real, independently-committing
sessions; session A holds the shift lock exactly as `member_check_in` does;
session B runs the real, unmodified `save_closeout_attendance` with two
entries (one for a member with a pre-existing attendance row, one for a new
member, to exercise the mutate-then-autoflush shape Codex named) and is
proven to block on A's lock. Confirmed failing (`asyncio.TimeoutError` —
`save_closeout_attendance` never even attempts a locking read pre-fix) via
`git stash push -u` on the fix alone (the only diff in the file), passing
with the fix restored, stable across 3 repeated runs.

### Finding 8 (P1/P2, Codex round 7 — locking the shift row doesn't refresh the attendance snapshot)

**What:** Codex's review of finding 7's own fix caught that locking the
`Shift` row (findings 3/5/7) closes the lock-_ordering_ deadlock and the
identity-map staleness on the shift object itself, but does not by itself
refresh this transaction's REPEATABLE READ **snapshot** for a different
table. `_authorize_shift_management` runs a plain, non-locking shift query
first — the earliest read in the REST transaction — and under InnoDB's
default REPEATABLE READ, that first consistent (non-locking) read is what
fixes the transaction's snapshot for every later plain read, regardless of
what locking reads happen afterward on other rows. A locking read
(`SELECT ... FOR UPDATE`) always sees the latest committed data and ignores
the snapshot; a plain `SELECT` does not — this is Pitfall #27's second half
("the count itself must be a locking read"), applied here to attendance
reconciliation rather than a capacity check, and to two call sites at once:

- **`finalize_shift`** (P1) — the `manual_hours` existing-user check and the
  auto-close-open-attendance query were both plain `SELECT`s. A member who
  checks in while an officer's finalize request is waiting on the shift
  lock a concurrent check-in briefly held: finalize's attendance reads
  still answer from the pre-check-in snapshot, missing the newly committed
  row entirely. The auto-close step never sees it, so it is left open
  (`checked_out_at IS NULL`) even though the shift it belongs to is now
  finalized — an attendance record permanently out of sync with a
  finalized shift, silently.
- **`save_closeout_attendance`** (P2, finding 7's own new fix) — the
  `existing` dict of this shift's attendance rows was also built via a
  plain `SELECT`. If a member checks in while a closeout-attendance save is
  waiting on the shift lock, and that same member is also in the closeout
  payload, `existing.get(uid)` returns `None` for their now-stale-invisible
  row and the save inserts a **second** `ShiftAttendance` row —
  reintroducing the exact duplicate-row failure AP-13 finding 2 fixed, just
  reached through a stale read instead of a missing lock (`shift_attendance`
  still carries no unique constraint on `(shift_id, user_id)`).

**Where:** `backend/app/services/scheduling_service.py` —
`finalize_shift`'s two `ShiftAttendance` queries after the shift lock, and
`save_closeout_attendance`'s `existing` query.

**Fix:** added `.with_for_update()` to all three queries, so they bypass
the stale snapshot and see the latest committed attendance rows once the
shift lock resolves. This mirrors the fixes already applied to the shift
row itself (finding 5's `populate_existing=True`) — the same underlying
principle (a lock alone does not refresh a _different_ already-fixed
snapshot) now applied one level down, to the rows the locked shift's own
methods go on to read.

**Regression tests:**
`backend/tests/test_shift_finalize_attendance_snapshot_staleness.py` and
`backend/tests/test_shift_closeout_attendance_snapshot_staleness.py` — same
two-real-session shape: session B establishes its snapshot with a plain,
non-locking shift preload (mimicking `_authorize_shift_management`)
_before_ session A commits a fresh attendance row; session B then runs the
real, unmodified method and the test asserts the row was seen (closed by
`finalize_shift`, or merged rather than duplicated by
`save_closeout_attendance`) by reading the table fresh from a third
session, not off either service's identity map. Confirmed both fail
pre-fix — `finalize_shift`'s row stays open
(`refreshed.checked_out_at is not None` fails), `save_closeout_attendance`
creates a literal second row (`len(rows) == 1` fails with 2 found) — via
`git stash push -u` on the fix alone (the only diff in the file), passing
with the fix restored, stable across 3 repeated runs.

**Deferred, not fixed this round:** `CallTrackingService._partition_existing`
(called from `record_shift_calls`, which both `finalize_shift` and
`save_closeout_calls` reconcile calls through after locking the shift) has
the same snapshot-staleness shape — its `OrgCallResponse` read is a plain
`SELECT` on the same stale transaction snapshot. Unlike the two fixes
above, its second query is an aggregate (`COUNT` + `GROUP BY` across every
responder on a call, not just this shift's own rows) — locking that safely
needs its own design pass (which rows to lock, whether MySQL's `FOR UPDATE`
support for the aggregate shape is even the right tool), not a one-line
`.with_for_update()` bolt-on under this finding. Flagged here rather than
rushed, per CLAUDE.md's "fix or explicitly escalate" rule — a natural
target for next round's Codex review or a dedicated follow-up pass.

### Finding 9 (P1/P2, Codex round 8 — the same snapshot gap in two more places)

**What:** Codex's review of finding 8's own fix found the same
snapshot-staleness shape in two more places finding 8 didn't reach:

- **`finalize_shift`'s totals** (P1) — finding 8 fixed the
  auto-close-open-attendance query, but two later `ShiftAttendance` reads
  in the same method — the `total_hours` `SUM` snapshot and the
  "every attendance row on this shift" query that stamps per-member
  `call_count` — were still plain `SELECT`s on the same stale transaction
  snapshot. The open-attendance fix doesn't cover this by construction: an
  already-**checked-out** row (the shape `save_closeout_attendance`
  writes, or any completed attendance write) never matches the
  open-attendance predicate (`checked_out_at IS NULL`) in the first place,
  so it needed its own fix. A member whose completed attendance row
  committed while finalize waited on the shift lock would be silently
  excluded from both the shift's `total_hours` and their own `call_count`
  snapshot.
- **`member_check_in`'s identity-map staleness** (P2) — the identity-map
  sibling of finding 5, on `ShiftAttendance` rather than `Shift`.
  `NfcTagService._check_in_shift` preloads the caller's attendance row via
  a plain `get_my_attendance` before delegating to `member_check_in` on the
  same session — the same `_authorize_shift_management` shape findings
  5/6/8 already had to fix for the `Shift` row. `member_check_in`'s own
  locking read of that same row (`.with_for_update()`, finding 2) genuinely
  blocks and genuinely reads the latest committed row at the database
  level, but without `populate_existing=True` SQLAlchemy hands back the
  earlier, already-loaded object unchanged. A second NFC tap that queued
  behind a first tap's shift lock, targeting a **pre-existing** attendance
  row (a roster placeholder, `checked_in_at` still null) already preloaded
  by that session, would see the stale `checked_in_at=None` even after the
  first tap committed a real check-in — passing the "Already checked in"
  guard and silently overwriting the first tap's timestamp.

**Where:** `backend/app/services/scheduling_service.py` —
`finalize_shift`'s `total_hours` and per-member `call_count` queries;
`member_check_in`'s locking attendance read.

**Fix:** added `.with_for_update()` to the two `finalize_shift` queries
(same pattern as finding 8), and `.execution_options(populate_existing=True)`
to `member_check_in`'s locking read (same pattern as finding 5, now applied
to `ShiftAttendance` as well as `Shift`).

**Regression tests:**
`backend/tests/test_shift_finalize_snapshot_totals_staleness.py` — same
two-real-session shape as finding 8's tests, but the concurrently-committed
row is already checked out (not open), specifically to prove the
open-attendance fix doesn't cover this case; asserts `total_hours` and the
row's `call_count` against a third session, not either service's identity
map.
`backend/tests/test_shift_check_in_identity_map_staleness.py` — creates the
pre-existing placeholder attendance row first (the shape the bug requires:
without an already-identity-mapped row, a locking read is a first _load_,
not a _refresh_, and the staleness cannot occur), preloads it plainly
(mimicking `_check_in_shift`), then a first real `member_check_in` updates
and commits it, then a second real `member_check_in` on the session that
preloaded it is asserted to be rejected (`"Already checked in"`) rather
than silently succeeding. Confirmed all three fail pre-fix — `total_hours`
came back `0.0` instead of `1.0`; the second tap's error came back `None`
instead of `"Already checked in"` — via `git stash push -u` on the fix
alone (the only diff in the file), confirmed passing with the fix
restored, stable across 3 repeated runs. (An earlier version of the
check-in test preloaded a _non-existent_ attendance row — `get_my_attendance`
returning `None` caches nothing in the identity map, so that shape cannot
exercise the staleness bug at all; it passed even pre-fix and was corrected
before being counted as a real regression test.)

### Finding 10 (P1, Codex round 9 — the deferred `_partition_existing` gap, now fixed)

**What:** Finding 8's write-up deferred (rather than fixed) the same
snapshot-staleness shape in `CallTrackingService._partition_existing`,
reasoning that its second query is a `COUNT`/`GROUP BY` aggregate that
would need its own design pass to lock safely. Codex's round 9 review
confirmed the gap is real and worth closing: `record_shift_calls`
(reached from both `finalize_shift` and `save_closeout_calls`, after each
locks the shift) uses `_partition_existing` to inventory this shift's
existing `OrgCall`/`OrgCallResponse` rows before deciding how many new ones
to create. The **existence-check** query — a plain `SELECT` of this
shift's existing `OrgCallResponse.call_id` values — answers from the same
stale transaction snapshot `_authorize_shift_management`'s earlier plain
shift query fixes; the shift lock does not refresh it. Two closeout-calls
saves racing on the same shift, the second queued behind the first's shift
lock, would have the second's existence check still read "no calls
recorded yet" even after the first committed a real one — doubling the
shift's persisted call responses and the department's call-volume count,
instead of reconciling to the same total.

**Where:** `backend/app/services/call_tracking_service.py`,
`_partition_existing`'s existence-check query.

**Fix:** added `.with_for_update()` to that query — a plain, non-aggregate
`SELECT`, so no special design was actually needed for it. The **second**
query in the same method (the `COUNT`/`GROUP BY` aggregate that classifies
a call as owned vs. shared) is left as documented in finding 8: it decides
classification, not whether a new row gets created, so it does not produce
the doubling bug this fix closes, and locking an aggregate query safely
still warrants its own look if a future round finds a concrete scenario
where its own staleness matters.

**Regression test:**
`backend/tests/test_shift_closeout_calls_snapshot_staleness.py` — same
two-real-session shape as findings 8/9: session B preloads the shift
plainly first, session A runs a real `save_closeout_calls` reporting one
call and commits, then session B runs the same real, unmodified call and
the test asserts the shift still has exactly one `OrgCall` row (verified
against the database directly, not either service's identity map).
Confirmed failing pre-fix (2 distinct `OrgCall` rows found instead of 1)
via `git stash push -u` on the fix alone (the only diff in the file),
passing with the fix restored, stable across 3 repeated runs.

## Guard test added (pass 11)

- `backend/tests/test_shift_check_in_race.py` —
  `TestMemberCheckInIsALockingReadThenWrite::
test_concurrent_check_ins_cannot_create_a_duplicate_attendance_row`. Two
  real, independently-committing sessions per the pattern in
  `test_emergency_contact_name_race.py`/`test_apparatus_check_template_compartment_race.py`.
  Confirmed failing (`TimeoutError`) against the pre-fix method via
  `git stash push -u` on the fix alone, confirmed passing with the fix
  restored. Corrected in a second Codex round (finding 3's write-up above)
  to prime session B's snapshot before session A commits, closing a gap
  where the test would have passed even without the attendance check's own
  `.with_for_update()`.
- `backend/tests/test_shift_finalize_lock_order_race.py` —
  `TestFinalizeShiftLocksTheShiftRowFirst::test_finalize_shift_blocks_on_a_concurrent_check_ins_shift_lock`
  (finding 3, above). Confirmed failing (`asyncio.TimeoutError`) against the
  pre-fix method via `git stash push -u` on the fix alone, confirmed
  passing with the fix restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_closeout_calls_lock_order_race.py` —
  `TestSaveCloseoutCallsLocksTheShiftRowFirst::test_save_closeout_calls_blocks_on_a_concurrent_check_ins_shift_lock`
  (finding 4, above). Confirmed failing (`asyncio.TimeoutError`) against the
  pre-fix method via `git stash push -u` on the fix alone, confirmed
  passing with the fix restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_lock_identity_map_staleness.py` —
  `TestLockingReadRefreshesAnAlreadyLoadedShift::test_for_update_read_sees_a_concurrent_commit_despite_an_earlier_plain_read`
  (finding 5, above). Confirmed failing (`assert False == True` — a stale
  identity-map object, not a blocking failure) via `git stash push -u`
  isolating the `populate_existing` addition alone, confirmed passing with
  the fix restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_refresh_utc_tagging.py` —
  `TestLockingRefreshPreservesUtcTagging::test_locking_reread_keeps_end_time_tz_aware`
  and `::test_finalize_shift_does_not_raise_after_authorize_preload`
  (finding 6, above). Confirmed both failing (`assert ... tzinfo is not
None` and `TypeError` surfaced as `error`) via `git stash push -u`
  isolating the new `"refresh"` listener registration alone, confirmed
  passing with the fix restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_closeout_attendance_lock_order_race.py` —
  `TestSaveCloseoutAttendanceLocksTheShiftRowFirst::test_save_closeout_attendance_blocks_on_a_concurrent_check_ins_shift_lock`
  (finding 7, above). Confirmed failing (`asyncio.TimeoutError`) against the
  pre-fix method via `git stash push -u` on the fix alone, confirmed
  passing with the fix restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_finalize_attendance_snapshot_staleness.py` and
  `backend/tests/test_shift_closeout_attendance_snapshot_staleness.py`
  (finding 8, above). Confirmed both failing (an attendance row left open
  after finalize; a literal duplicate row from closeout-attendance) via
  `git stash push -u` on the fix alone, confirmed passing with the fix
  restored, stable across 3 consecutive re-runs.
- `backend/tests/test_shift_finalize_snapshot_totals_staleness.py` and
  `backend/tests/test_shift_check_in_identity_map_staleness.py` (finding 9,
  above). Confirmed all three assertions failing pre-fix (`total_hours`
  `0.0` instead of `1.0`; a `call_count` never set; a second NFC tap's
  error `None` instead of `"Already checked in"`) via `git stash push -u`
  on the fix alone, confirmed passing with the fix restored, stable across
  3 consecutive re-runs.
- `backend/tests/test_shift_closeout_calls_snapshot_staleness.py` (finding
  10, above). Confirmed failing pre-fix (2 distinct `OrgCall` rows found
  instead of 1) via `git stash push -u` on the fix alone, confirmed
  passing with the fix restored, stable across 3 consecutive re-runs.

## Completion gate (pass 11, round 9 — Codex findings on PR #2428)

| Check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Result                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅ 0 violations                                                                       |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅ clean                                                                              |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅ clean                                                                              |
| `pytest tests/test_shift_check_in_race.py tests/test_shift_finalize_lock_order_race.py tests/test_shift_closeout_calls_lock_order_race.py tests/test_shift_lock_identity_map_staleness.py tests/test_shift_refresh_utc_tagging.py tests/test_shift_closeout_attendance_lock_order_race.py tests/test_shift_finalize_attendance_snapshot_staleness.py tests/test_shift_closeout_attendance_snapshot_staleness.py tests/test_shift_finalize_snapshot_totals_staleness.py tests/test_shift_check_in_identity_map_staleness.py tests/test_shift_closeout_calls_snapshot_staleness.py` | ✅ 12 passed, 3 repeated runs, no flakiness                                           |
| `pytest tests/test_scheduling.py::TestShiftCRUD::test_update_shift_validates_effective_time_range`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅ 8 passed (all parametrize cases, after the tz-normalization fix)                   |
| `pytest -k "apparatus or nfc or evoc or equipment_check or compartment or shift_check_in or shift_finalize or shift_closeout or shift_lock or shift_refresh or scheduling or call_tracking"`                                                                                                                                                                                                                                                                                                                                                                                      | ✅ 1274 passed, 1 skipped (pre-existing optional-dep skip)                            |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅ 11945 passed, 21 skipped (pre-existing Docker/optional-dependency skips), 0 failed |
| `tsc --noEmit` / `eslint .`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | n/a — no frontend files touched this round either                                     |

### Verified good ✅ (re-confirmed this pass, mechanism named)

- **Route auth coverage 88/88 (`apparatus.py`) + 5/5 (`nfc_tags.py`)** —
  fresh AST walk this pass, same result as passes 2/3. Every route function's
  signature also carries a `current_user` parameter (checked separately by
  regex, since the AST walk only confirms _a_ `Depends(...)` is present, not
  which one).
- **`change_apparatus_status`/`archive_apparatus`** (the two routes the
  frontend's new `ArchiveApparatusModal` actually calls) — both resolve their
  target through `get_apparatus(apparatus_id, organization_id, ...)` before
  mutating (XC-3), gated on `apparatus.edit`/`.manage` and `apparatus.manage`
  respectively (matches sensitivity), and `ApparatusArchive`/
  `ApparatusStatusChange` carry no client-supplied FK ids (XC-1 does not
  apply — every field is a scalar disposal/status detail).
- **LIKE escaping** — all 4 `.ilike()` sites in `apparatus_service.py`
  (`list_apparatus`'s `make`/`unit_number`/`name`/`vin` filters) still pass
  `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`.
- **`SET NULL` nullability** — all 36 `ondelete="SET NULL"` FKs across
  `models/apparatus.py`/`models/nfc_tag.py` still pair with `nullable=True`
  (every multi-line declaration read individually, not just grepped).
- **`NfcTag` uid uniqueness is DB-enforced** — `uq_nfc_tag_org_uid` (a real
  unique index on `(organization_id, uid_hash)`,
  `app/models/nfc_tag.py:135`) means a concurrent double-registration of the
  same physical card cannot silently succeed twice even without an
  application-level lock — the second `INSERT` fails at the database. Named
  explicitly because it's the same _shape_ of gap `ShiftAttendance` had, just
  already closed by a constraint that table has and `shift_attendance` does
  not.
- **`EventService.self_check_in`'s locking already matches Pitfall #27
  correctly** — locks the parent `Event` row before any `EventRSVP` read or
  write, and `EventRSVP` additionally carries `uq`-style unique index
  `ix_event_rsvps_event_user` on `(event_id, user_id)` as a second, DB-level
  backstop. Traced directly (not re-cited) since it's one of the three NFC
  dispatch targets.
- **`AdminHoursService.clock_in`'s locking already matches Pitfall #27
  correctly** — locks the caller's `User` row, then takes its own
  active-session check as a locking read, with an explicit Pitfall #27
  comment at the call site. Traced directly for the same reason.
- **Archive/status-change frontend wiring** — the new `ArchiveApparatusModal`
  builds its create payload with `|| `/conditional-spread (never `??`),
  correctly re-fetches the full apparatus record after archiving
  (`onArchived` → `fetchApparatus(id)`, Pitfall #11), and the `Archive`
  button stays gated on `canManage` (`apparatus.manage`) client-side,
  matching the endpoint's own gate. Uses the shared `createApiClient()`
  factory (Pitfall #7 — auth/CSRF wired). No `window.confirm`; the modal's
  own named buttons ("Keep in service" / "Archive apparatus") are the
  confirmation.
- **`require_nfc_id_cards`** — fails closed on a missing integration row
  (Pitfall #19: reader before UI), org-scoped, checked server-side on every
  route rather than trusted from the nav.
- **`docs/app-review/apparatus.md` / `docs/module-audit/apparatus.md`** — no
  open (🚩) findings in either as of this pass.

---

## Pass 10 (2026-09-03) — the gap in pass 9's own invariant: `handleSave` is not atomic, and per-write registration cannot close a race between writes

**Trigger.** Codex reviewed pass 9's commit (PR #2200, opened on a fresh
branch per CLAUDE.md Pitfall #24 — PR #2199 had been merged mid-round) and
found a gap in the invariant pass 9 had just stated: `registerInFlightSave`
makes every individual PATCH visible to `deleteCompartment`'s quiescing step
the instant it is issued, but says nothing about the time _between_ two
writes, when neither is on the wire yet. `handleSave` is itself a sequence of
awaited steps — flush pending edits, `await` the template's own PATCH, then
build and issue the compartment/item update batch — and a delete confirmed
in the gap between any two of those steps sees both tracking maps correctly
empty (nothing is lying) and proceeds, only for the next step to PATCH rows
the delete just removed. This is not a fourth or fifth instance of the same
missed-registration shape passes 6–9 each found and fixed; it is a
structural limit of per-write registration itself, which pass 9's own
"Considered and left open" note had already flagged from the adjacent angle
(a delete racing the compartment's own PATCH) without yet connecting it to
`handleSave`'s non-atomicity as the root cause.

### AP-13 finding 1 (pass 10) — P2 (frontend, stale-save race, root cause of the whole finding 1–12 chain) — `deleteCompartment` could proceed in the gap between two of `handleSave`'s own awaited steps, where neither tracking map has anything registered — ✅ FIXED

**What:** Between `flushPendingAutoSaves()` resolving and `handleSave`'s
compartment/item update batch actually being built and its requests
registered, `handleSave` still has at least one more `await` in front of
it — the template's own `updateEquipmentCheckTemplate` PATCH, and, for a
publish with warnings, a user-confirmed dialog before that. During any such
gap, `autoSavePendingRef` and `autoSaveInFlightRef` are both genuinely
empty — not stale, not lied to, just correctly reporting that nothing is on
the wire _yet_ — so `deleteCompartment`'s quiescing step (pass 9) finds
nothing to wait on and sends the DELETE immediately. `handleSave` then
resumes and issues PATCHes for the compartment (and its items) the DELETE
just removed.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`handleSave` (the gaps between its own awaited steps) and `deleteCompartment`
(had no way to see that a save was in progress at all, only that individual
writes were).

**Failure scenario, reproduced live (component test, restoring pre-fix
`EquipmentCheckTemplateBuilder.tsx` from this pass's parent commit while
keeping the new test):** queued a debounced edit on Radio (a Cab item),
pressed Save (its flush picks up and sends Radio's PATCH, resolving on its
own), deferred the template's own PATCH to hold `handleSave` right after the
flush and before the update batch, then — inside that window — clicked
Delete on Cab and confirmed. Pre-fix, `equipmentCheckService.deleteCompartment('cab')`
was called immediately, before the update batch had issued (let alone
registered) a single request; releasing the deferred template PATCH then let
`handleSave` go on to call `updateCheckItem('flashlight', ...)` — Flashlight
being a Cab item — against a row the DELETE had already removed.

**Impact:** same class as passes 6–9 — no data-integrity risk on its own (the
backend cascade this depends on, AP-8/AP-9/AP-12, is correct), but the DELETE
and the update batch's PATCHes are free to settle in either order against a
real backend, producing spurious "Save failed" reports (or worse, silent
success toasts) for rows the user correctly deleted moments earlier.

**Why per-write registration cannot close this on its own, and why this is
the round that actually closes the class of bug:** each of passes 6, 7, 8 and
9 found one write path that issued a request without registering it, fixed
that one path, and the next round found the next one — because the fix was
always scoped to "does this write register itself," which only ever answers
for time _while a request is on the wire_. This finding is not a sixth
instance of that shape; it is a proof that the shape itself has a ceiling.
No amount of correctly registering individual writes closes a gap that exists
_because_ nothing is written yet. Closing it needs the whole operation locked,
not another write registered.

**Fix (and the two options weighed):** the task considered two shapes for the
lock, per Codex's own suggestion ("hold a lock across the entire save
operation, or quiesce writers in a way that prevents new requests from being
enqueued before sending the DELETE"):

- **(a) Disable delete controls while a save is active** (a UI-level fix:
  every delete button/menu item gets `disabled` while a flag is true).
- **(b) A save-operation-level lock `deleteCompartment` checks**, in addition
  to (not instead of) `registerInFlightSave`'s per-write map.

These turned out not to be a real fork: making (a) actually correct requires
the same underlying change as (b) — a flag that becomes `true` as literally
the first synchronous line of `handleSave` (before the flush even starts) and
stays `true`, provably, until every step of that Save has finished. Without
that, disabling the UI based on the existing `saving` state would still leave
the pre-flush and inter-step gaps open, since `saving` was previously set
`true` only _after_ the flush and any publish-warnings confirmation resolved
— disabling on it would have covered less of the actual race than pass 9's
per-write registration already did. So the fix is both, built on one new
piece of state: a new `saveOperationActive` flag (deliberately **not** a
rename or extension of the existing `saving` state — see below), set at
`handleSave`'s very first line inside a `try` that spans the function's
entire body, cleared in the matching `finally` regardless of which of
`handleSave`'s several early returns or its own inner try/catch is what ends
it. `deleteCompartment` checks it first, before computing anything else,
and blocks with a toast if a save is active — the authoritative,
single-source-of-truth check, matching how the pending-reparent guard (pass 5) already lives inside the function rather than relying on the UI alone.
All three delete affordances (the section-header button, the row's own
delete button, and the mobile row-action-menu's Delete item) are also
disabled while it is true, so the normal click path never reaches the
function-level check in practice — the check is what a future delete
affordance that forgets to wire up `disabled` would still be caught by.

**Why a new flag, not reusing `saving`:** `saving` is intentionally
UI-only and its timing is depended on by an existing test
(`'keeps a newer edit when the in-flight flush that raced it fails'`) that
requires the form stay editable — a field re-editable inside the flush's own
in-flight window — through the flush and warnings-confirmation stages.
Widening `saving`'s scope to also start before the flush would not have
broken that test's assertions (nothing there is actually gated on `saving`),
but it would have made its explanatory comment ("the form is not yet marked
saving") factually wrong the moment this fix landed, and conflated two
distinct concerns — a spinner/button-disable flag for UX, and a delete-safety
invariant with a security consequence — under one name. Keeping them separate
costs one extra boolean and buys a save-in-progress flag whose only job is
being provably correct.

**Provably always cleared — the reset path this whole mechanism now depends
on:** `saveOperationActive` is single-component `useState`, not global or
persisted, so it cannot outlive the component instance that set it.
Verified each way in turn:

- **Success** — the outer `finally` runs after the inner try/catch/finally
  completes normally.
- **Failure** — every error `handleSave` can throw is already caught by its
  own inner `catch` (which does not rethrow) before the outer `finally` runs;
  even if that assumption is ever violated, an uncaught throw still runs a
  `finally` per language semantics.
- **A hung request** — every equipment-check API call goes through
  `createApiClient()` (`frontend/src/utils/createApiClient.ts`), which sets
  `timeout: API_TIMEOUT_MS` (30s, `constants/config.ts`) — nothing in this
  path can await forever; the request eventually rejects, the inner catch
  handles it, and the outer `finally` clears the flag within that bound.
- **Unmount mid-save** — no `isMountedRef`/`AbortController` pattern exists
  anywhere else in this file either (verified by search — none of this
  component's other async operations guard against it), so this fix does not
  introduce a new gap relative to the rest of the file. React 18+ silently
  no-ops a `setState` call against an unmounted component (no crash, no
  warning), and the flag is per-mount state — a remounted instance of this
  page starts at `false` regardless of what an earlier, now-destroyed
  instance's flag last held. There is no code path, in this fix or elsewhere
  in the file, by which `saveOperationActive` can get stuck `true` for a
  mounted component.

**Resolves pass 9's flagged item.** Pass 9's "Considered and left open" note
identified that compartment-level in-flight tracking (a delete racing the
_compartment's own_ PATCH, as distinct from its items') was not covered, and
named disabling delete controls during `saving` as the fix that would close
it, while declining to make that call itself ("a UX/product call, not a
security-pass judgment call"). `saveOperationActive` spans the compartment's
own PATCH exactly as it spans everything else in `handleSave` — no delete of
any kind can proceed while it is `true`, so that gap is closed as a direct
consequence of this fix rather than needing a separate extension of
`registerInFlightSave`'s map to compartment ids. Pass 9's note is marked
resolved below rather than left standing beside a fix that already covers it.

## Guard tests added (pass 10)

- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'does not let a compartment delete proceed in the gap between the Save
flush and its update batch'` (new describe block, `'EquipmentCheckTemplateBuilder
blocks a delete for the whole span of a save'`): defers the template's own
  PATCH (a real `await` already in `handleSave`, not a synthetic one) to hold
  the function in the gap between the flush resolving and the update batch
  starting, confirms a delete attempted in that window is blocked (no
  dialog, no backend call), then confirms the delete works normally once the
  save has fully completed. Confirmed failing pre-fix (the confirmation
  dialog opened and the delete proceeded inside the gap) and passing
  post-fix.
- The pass-9 test `'waits for the Save button's own flush of a pending item
auto-save before sending the compartment DELETE'` is updated in place rather
  than duplicated: pre-fix it asserted the delete dialog opened but the
  DELETE waited on the flush's own PATCH; post-fix, `saveOperationActive` is
  already `true` before the flush even starts, so the delete control is
  simply disabled for that whole window and the dialog never opens. The
  finding the test guards (a delete must not proceed while the flush's PATCH
  is outstanding) is unchanged; only the mechanism it asserts is updated to
  match the stronger fix.

## Completion gate (pass 10)

| Check                                               | Result                                               |
| --------------------------------------------------- | ---------------------------------------------------- |
| `tsc --noEmit` (`npm run typecheck`)                | ✅ 0 errors                                          |
| `eslint .` (full frontend)                          | ✅ 0 errors (see below)                              |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx` | ✅ 90 passed (89 pre-existing + 1 new)               |
| `vitest run src/modules/inventory` (full module)    | ✅ 925 passed (69 files)                             |
| Backend                                             | not touched this pass — no backend files in the diff |

---

## Pass 9 (2026-09-03) — the invariant that supersedes passes 5–8's pairwise rounds

**Why this pass is different from 5, 6, 7 and 8.** Each of the previous four
passes closed exactly the interleaving Codex reported and missed the next
one: pass 5 added the pending-reparent guard; pass 6 found it raced a
pending debounce timer; pass 7 found the fix for _that_ regressed twice and
missed a disconnected-compartment case in `clone_template`; pass 8 found the
guard's quiescing step never looked at in-flight (only pending) requests,
and that a bulk replace never refreshed the guard's server-truth map. A
fifth Codex round, on the same subsystem, found two more gaps in the same
shape: `flushPendingAutoSaves` (the Save button's own pre-save flush) issued
its PATCHes without registering them anywhere a delete could see, and a
partial-failure `handleSave` batch skipped the server-truth-map refresh for
a request that had actually succeeded. This is the FAC-35 moment for this
subsystem: instead of a sixth pairwise patch, this pass replaces the
ad-hoc-but-locally-correct fixes with one documented, total invariant and a
single registration point every write path goes through, the same way
FAC-35 replaced pairwise lock-order fixes with one canonical lock order.

**The invariant**, now stated once at the top of the three tracking refs'
declarations in `EquipmentCheckTemplateBuilder.tsx` (not scattered across
per-fix comments the way it was through pass 8): before a subtree delete's
DELETE request is sent, no id in that subtree — the compartment itself,
every descendant compartment, every item on any of them — may have an
outstanding server write or an unresolved local hierarchy change. A write
path that issues an item PATCH without registering it, or a hierarchy write
that persists a parent without refreshing the server-truth map for it,
violates the invariant regardless of how correctly the delete's own
quiescing step is written — which is exactly how passes 6–8 each closed one
side of this and missed another.

**Single registration point.** `registerInFlightSave(itemId, request)` is
now the _only_ way a promise enters `autoSaveInFlightRef`. All three places
that can issue an item PATCH — a fired debounce timer (`scheduleAutoSaveItem`),
the Save button's pre-save flush (`flushPendingAutoSaves`), and Save's own
per-item batch (`handleSave`) — call it. A delete's quiescing step no longer
has to know which of the three issued a given request; it reads one map that
every path is now required to populate. This is the "single, obvious place
to look up which requests are outstanding" the task called for, achieved
without collapsing `autoSavePendingRef` (still-queued timers, which need
their own cancellation and patch-capture semantics) and `autoSaveInFlightRef`
(promises already on the wire) into one structure — they represent genuinely
different states (not yet sent vs. sent-not-settled) with different
operations, and unifying their _shapes_ would not have changed which write
paths populate them, which is what the two new findings were actually about.

### AP-13 finding 1 (pass 9) — P2 (frontend, stale-save race, fifth round on this interleaving) — `flushPendingAutoSaves` issued its PATCHes without registering them anywhere a delete's quiescing step could see — ✅ FIXED

**What:** Pass 8's fix made the delete guard's quiescing step wait on
`autoSaveInFlightRef` as well as `autoSavePendingRef`, closing the case
where a debounce timer had already fired. `flushPendingAutoSaves` — the Save
button's own flush of whatever debounce timer has _not yet_ fired — issues
its PATCHes with a bare `Promise.all(pendingPatches.map(...))` that never
touched either map. Those requests are on the wire (`ensureDraftBeforeStructureEdit`
having already resolved) but invisible to both tracking structures the
guard reads. `handleSave` calls this flush _before_ `setSaving(true)`, so
nothing in the UI blocks a delete during this window either — the delete
button stays enabled the whole time these requests are outstanding.

**Where:** `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`flushPendingAutoSaves`.

**Failure scenario, reproduced live (component test, restoring pre-fix
`EquipmentCheckTemplateBuilder.tsx`/`equipmentCheckHierarchy.ts` from
`origin/main` against the new test):** queued a debounced edit on Radio (a
Cab item), pressed Save _inside_ the debounce window (so the flush picks up
the still-pending patch and sends it directly, with `updateCheckItem`
deferred so its PATCH stays unresolved), then clicked Delete on Cab and
confirmed. Pre-fix, `deleteCompartment` sent the compartment DELETE
immediately — Radio's flush PATCH was still on the wire, with nothing
having waited on it.

**Impact:** same class as passes 6–8 — no data-integrity risk on its own,
but the DELETE and the flush's PATCH are free to settle in either order
against a real backend, and the auto-save indicator can report failure for
a row the delete just removed.

**Fix:** every PATCH `flushPendingAutoSaves` issues is now registered via
`registerInFlightSave` before the flush's own `Promise.all` awaits it — the
tracked copy swallows its own rejection (`registerInFlightSave`'s contract:
a request that can still reject would make a delete's `Promise.all` over
doomed items' in-flight work throw and abort the delete), while the
original, still-rejectable promise is what the flush's own `Promise.all`
awaits to decide whether to re-arm and show the failure toast — so the
existing retry/toast behavior for a failed flush is unchanged. This is the
same registration every other write path now goes through (see the
invariant above), not a fourth bespoke fix.

### AP-13 finding 2 (pass 9) — P2 (frontend, stale server-truth map, first gap in the reparent guard's _other_ half) — a partial-failure Save skipped the `savedParentByIdRef` refresh for a compartment whose own PATCH had already succeeded — ✅ FIXED

**What:** `handleSave`'s per-compartment and per-item update requests were
pushed into a single array and awaited with one `Promise.all`. `Promise.all`
rejects on the _first_ rejection, regardless of whether other requests in
the same batch already fulfilled — so if an unrelated item's PATCH failed
while a compartment's reparent PATCH had already committed server-side, the
`savedParentByIdRef.current.set(...)` refresh loop below the `await` never
ran at all. The map kept describing the pre-save hierarchy for a compartment
whose new parent the server already had. A later delete then compares the
live (correct, post-reparent) hierarchy against that stale map, finds a
disagreement that no longer exists, and either wrongly blocks a delete the
guard was never meant to stop, or — the inverse the task flagged — lets a
_new_ local reparent that happens to match the stale map's value slip past
the guard even though the server's actual state has already moved past it.

**Where:** `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`handleSave` (the compartment/item update batch).

**Failure scenario, reproduced live (component test, same restore-and-run
method as finding 1):** outdented Medical bag from Cab (a local-only edit —
compartments have no auto-save path) with `updateCheckItem` mocked to
reject specifically for Flashlight (another Cab item, unrelated to the
reparent) and resolve for everything else including the compartment PATCH.
Pressed Save. Pre-fix, the compartment PATCH for Medical bag fulfilled
server-side, Flashlight's item PATCH rejected, `Promise.all` threw before
the `savedParentByIdRef` refresh loop ran, and a subsequent attempt to
delete Cab was wrongly blocked with the "unsaved changes" toast — the guard
comparing the live (bag now top-level) hierarchy against a map that still
said bag belonged to Cab, a disagreement that no longer existed anywhere
except in the map.

**Impact:** data integrity / false-block, the mirror image of pass 5's
original finding — that one under-blocked (let a stale-relative-to-server
delete through); this one can either over-block a legitimate delete, or (the
three-state case above) under-block one, depending on what the user does
next. Either way the map is no longer a reliable source of truth the moment
any Save partially fails, which is every Save that touches more than one
row and hits a validation error on any of them.

**Fix:** the compartment updates and item updates are now two separate
`Promise.allSettled` groups rather than one `Promise.all`. Every compartment
PATCH that actually fulfilled refreshes `savedParentByIdRef` for that
compartment, unconditionally, before any failure is surfaced. A single
`firstFailure` check across both settled arrays still throws (preserving the
existing single-error-toast behavior byte-for-byte) — it only runs _after_
every succeeded write has already updated the map. Item PATCHes are also now
registered via `registerInFlightSave` (the same helper finding 1 uses), which
closes a related, previously-undocumented gap as a side effect: a subtree
delete triggered while `handleSave`'s own batch is still in flight (the
delete buttons are not, and are not being made, disabled during `saving`)
now also waits on this batch's item writes, not only on autosave/flush ones.

**Considered and left open:** compartment-level in-flight tracking (a delete
racing the _compartment's own_ PATCH, as opposed to its items') is not
addressed by this pass. `handleSave`'s compartment PATCH commits the row's
`name`/`description`/`parent_compartment_id` — if a user deletes that exact
compartment while its own update is still in flight, current behavior is
unchanged from every prior pass: the DELETE can be sent while the PATCH is
still outstanding, and the two can settle in either order. This is a
narrower version of the same class findings 1–2 address, but for compartment
ids rather than item ids, and closing it would mean either (a) extending
`registerInFlightSave`'s map to also key on compartment ids alongside item
ids — a bigger surface than either finding required, or (b) disabling
compartment delete controls while `saving` is true, which changes Save's UX
contract and needs a product call, not a security-pass judgment call.
Flagged for a future pass rather than folded in here.

**✅ RESOLVED (pass 10).** A distinct Codex finding on this pass's own PR
(a delete proceeding in the gap _between_ two of `handleSave`'s awaited
steps, not specifically the compartment-PATCH race this note described)
turned out to need the same fix as option (b) above: a lock spanning the
whole `handleSave` call that `deleteCompartment` checks. `saveOperationActive`
covers the compartment's own PATCH exactly as it covers everything else in
`handleSave`, so this note's gap is closed as a side effect — see pass 10
below rather than a further extension of `registerInFlightSave`'s map.

## Guard tests added (pass 9)

- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'waits for the Save button's own flush of a pending item auto-save
before sending the compartment DELETE'` (finding 1: defers the flush's
  `updateCheckItem` call, confirms the compartment DELETE is not sent until
  it resolves) and `'refreshes the map for a compartment whose reparent
succeeded, even though a sibling item PATCH in the same save failed'`
  (finding 2: outdents a compartment, fails an unrelated item's PATCH in
  the same save, and asserts a subsequent delete of the former parent
  reaches the normal confirmation dialog rather than the false "unsaved
  changes" block). Both confirmed failing by restoring the pre-fix
  `EquipmentCheckTemplateBuilder.tsx`/`equipmentCheckHierarchy.ts` from
  `origin/main` (this pass's parent commit) while keeping the new tests, and
  passing against the fix.
- Both act() warnings pre-existing in this file's `'preserves a pending item
auto-save when the compartment delete itself fails'` and `'waits for an
in-flight item auto-save before sending the compartment DELETE'` tests
  (pass 7/8 tests, unrelated to this pass's own findings but touched by the
  same review) were fixed by wrapping their raw `setTimeout` advances in
  `act(...)` — mechanical, no behavior change, matching the established
  pattern in `EquipmentCheckFormDraftSeed.test.tsx` /
  `ExtendedFacilitySections.test.tsx`.

## Completion gate (pass 9)

| Check                                                                               | Result                                               |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `tsc --noEmit`                                                                      | ✅ 0 errors                                          |
| `eslint .` (full frontend)                                                          | ✅ 0 errors                                          |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx equipmentCheckHierarchy.test.ts` | ✅ 91 passed (89 pre-existing + 2 new)               |
| `vitest run src/modules/inventory` (full module)                                    | ✅ 924 passed (69 files)                             |
| Backend                                                                             | not touched this pass — no backend files in the diff |

---

## Pass 8 (2026-09-03) — a fifth Codex round on the delete/autosave interaction (finding 1), plus the first miss in the reparent-guard's other half, `savedParentByIdRef` population (finding 2)

**Trigger.** Codex reviewed pass 7's `deleteCompartment` fix (finding 12,
which closed the pending-timer race) and the AP-13 pending-reparent guard's
`savedParentByIdRef` map together, and found one gap in each — distinct
mechanisms, not two more variants of the same bug, so kept as two findings
rather than folded together. Both reproduced live via a component test
confirmed failing pre-fix and passing post-fix, in the manner established
across this whole fix chain.

### AP-13 finding 1 — P2 (frontend, stale-save race) — the subtree-delete quiescing step never looked at `autoSaveInFlightRef`, only `autoSavePendingRef` — ✅ FIXED

**What:** Finding 12 (pass 7) made `deleteCompartment` capture and cancel
every doomed item's pending debounce timer, synchronously, before the
backend delete call — closing the race where a timer could fire while the
delete was already in flight. It only ever inspected
`autoSavePendingRef`, though, which only holds timers that have **not yet
fired**. `scheduleAutoSaveItem` moves a request out of that map and into
`autoSaveInFlightRef` — a separate, anonymous `Set<Promise<void>>` with no
per-item key — the instant its debounce timer actually elapses and the
PATCH is sent. If the user left the delete-confirmation dialog open past
that 1.5s window, the capture loop had nothing left to find: the item's
save was already in flight, invisible to a check that only reads the
pending map, and the same "Save failed"-for-a-deleted-item symptom finding
8/12 closed from the pending side was still reachable from the in-flight
side.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`deleteCompartment` (the doomed-item capture loop finding 12 added) and
`scheduleAutoSaveItem` (where a fired timer's request moves into
`autoSaveInFlightRef`).

**Failure scenario, reproduced live (component test, `git stash` on just
the fix):** rendered the builder, queued a debounced edit on `Radio` (a
`Cab` item), clicked delete on `Cab` to open the confirmation dialog, then
— with the dialog still open — outwaited the 1.5s debounce window so the
queued save fired and `updateCheckItem('radio', ...)` was called, its
promise left unresolved. Only then confirmed the delete. Pre-fix, the
compartment DELETE was sent immediately, with Radio's PATCH still
outstanding — nothing in `deleteCompartment` was waiting on it, so the two
requests were free to settle in either order against the server.

**Impact:** UI-honesty and save-reliability, the same class as findings 4/8/12
— no data-integrity risk on its own (the item really is about to be
deleted), but a real chance of the auto-save indicator reporting failure
for a row already gone, or (against a real backend) the PATCH and DELETE
racing each other.

**Fix:** `autoSaveInFlightRef` is now keyed by item id
(`Map<string, Set<Promise<void>>>`, mirroring `autoSavePendingRef`'s
shape) rather than an anonymous `Set`, so a specific item's in-flight
request can be found. `deleteCompartment`'s quiescing step now also
collects each doomed item's in-flight requests from that map and `await`s
them — alongside cancelling pending timers, and still synchronously, before
the DELETE is sent — so nothing touching a doomed item can still be
running once the delete goes out, regardless of whether the user left the
dialog open past the debounce window. The request's own `.catch` already
swallows a PATCH failure internally (it only flags the error indicator), so
awaiting it can never itself reject and abort the delete. `flushPendingAutoSaves`
(the Save button's own flush, which already awaited every in-flight
request) was updated for the new keyed shape rather than left to read a
`Set` that no longer exists.

### AP-13 finding 2 — P2 (frontend, stale server-truth map) — `replaceAllCompartments` never refreshed `savedParentByIdRef` with the ids a bulk replace persists — ✅ FIXED

**What:** The AP-13 (pass 5) pending-reparent delete guard compares the
live client hierarchy against `savedParentByIdRef`, a last-known-server
`id -> parentCompartmentId` map, and only blocks a delete when both sides
have a record of the same id and disagree — an id the map has never heard
of is treated as nothing to compare, not as a reason to block. The map is
rebuilt on initial load and updated incrementally at every other point
that persists a compartment's parent (`add_compartment`,
`add_compartment`-backed section headers, clone). `replaceAllCompartments`
— the shared bulk-replacement path behind vehicle-preset apply, JSON
import, and CSV import — was the one persistence path that never touched
it at all: `replaceCompartments` returns a wholly new set of persisted
rows with brand-new ids, and every one of them was simply absent from the
map afterward.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`replaceAllCompartments` (no `savedParentByIdRef` write on any path).

**Failure scenario, reproduced live (component test, `git stash` on just
the fix):** rendered the builder against a vehicle-type template, loaded
the Engine/Pumper preset (`replaceCompartments` returns freshly-persisted
rows `saved-0` "Cab & Exterior", `saved-1` "Engine Compartment", …),
reparented `Engine Compartment` under `Cab & Exterior` via the row menu's
"Stored inside" select (an unsaved, local-only edit — reparenting has no
auto-save path, only `handleSave` persists `parent_compartment_id`), then
deleted `Cab & Exterior`. Pre-fix, the guard's `knownIds` filter dropped
both new ids (neither was in the map), the mismatch check never ran, no
toast appeared, and the delete proceeded unblocked.

**Impact:** data integrity — the same shape AP-13 (pass 5) fixed for every
other persistence path, just reachable through the one path pass 5 didn't
touch. The backend cascade only removes the still-top-level parent (the
reparent was never saved), so the child compartment — and any items on
it — survives in the database with its original parent, while the
frontend's local-state removal (which does account for the live,
in-memory subtree) makes it look gone. The department sees the compartment
disappear from the screen and reappear, unexplained, the next time the
template is opened.

**Fix:** extracted the load path's inline `id -> parentCompartmentId`
rebuild into a shared helper, `buildParentByIdMap` (new, in
`equipmentCheckHierarchy.ts` beside the map's other consumers,
`descendantIdsFromParentMap`/`descendantCompartmentIds`), and call it from
both the initial load and `replaceAllCompartments` — the two places that
receive a **complete, freshly-persisted** compartment list and should
rebuild the whole map from it, rather than merge into whatever it held
before (a bulk replace mints new ids for every row, so a merge would also
leave the old, now-meaningless ids sitting in the map as dead weight). The
single-row incremental `.set()` calls at `add_compartment`, its
section-header sibling, `handleSave`'s per-row refresh, and the delete
path's own pruning (finding 5) are unaffected — none of them were missing
anything, and none needed the same rebuild-from-a-list shape.

**Centralize vs. patch, and why this one is a small fix, not a
restructure:** the task that surfaced this finding asked whether it and
finding 1 were symptomatic of a larger missing-invariant problem worth
centralizing (the FAC-35 lesson: stop patching pairwise, establish one
canonical rule). They are not the same problem — finding 1 is about
quiescing in-flight work before a delete, finding 2 is about repopulating a
map after a bulk write — and within finding 2 specifically, this is the
**first** miss of the "rebuild from a persisted list" shape, not a third or
fourth recurrence: the load path already did it correctly, and
`replaceAllCompartments` was the only other place with that same shape.
Extracting the one duplicated rebuild into `buildParentByIdMap` closes
the gap and removes the duplication without touching the four other,
correctly-incremental call sites that were never broken.

## Guard tests added (pass 8)

- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'waits for an in-flight item auto-save before sending the compartment
DELETE (AP-13 finding 1)'` (leaves the confirmation dialog open past the
  debounce window, confirms the queued auto-save's PATCH is in flight
  before confirming the delete, and asserts the DELETE is not sent until
  that PATCH resolves) and `'keeps the unsaved-reparent delete guard
covering rows a bulk replace just persisted'` (AP-13 finding 2: loads a
  vehicle preset, reparents one of the newly-persisted rows under another
  via the row menu, deletes the parent, and asserts the guard's toast fires
  and neither the confirmation dialog nor the delete API call happen).
  Both confirmed failing against pre-fix code (`git stash` on just
  `EquipmentCheckTemplateBuilder.tsx`/`equipmentCheckHierarchy.ts`) and
  passing against the fix.

## Completion gate (pass 8)

| Check                                                                               | Result                                               |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `tsc --noEmit`                                                                      | ✅ 0 errors                                          |
| `eslint .` (full frontend)                                                          | ✅ 0 errors                                          |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx equipmentCheckHierarchy.test.ts` | ✅ 89 passed                                         |
| `vitest run src/modules/inventory` (full module)                                    | ✅ 922 passed (69 files)                             |
| Backend                                                                             | not touched this pass — no backend files in the diff |

---

## Pass 7 (2026-09-03) — a fourth Codex round on the same fix chain: one new finding (AP-16), plus four review-caught regressions in pass-5/6's own fixes, all fixed

**Trigger.** Codex kept reviewing each fix as it was pushed, and this pass
covers what it found across pass 6's two commits and this pass's own
follow-ups. One is a genuinely new, distinct finding (AP-16, in
`clone_template`, not touched by any prior pass). The other four are
Codex catching real regressions in code _this rotation itself_ had just
written (three in the `deleteCompartment` autosave-cancellation logic
across two of its own fix attempts, one a test-isolation gap in a test
this rotation added) — recorded here rather than silently folded into
earlier passes' write-ups, because CLAUDE.md's "fix all errors" standard
applies to a reviewer's own code exactly as it does to anyone else's, and
because the sequence is itself the lesson: cancelling a timer against an
in-flight async operation has two failure directions (act too early, lose
the edit on failure; act too late, race the in-flight request), and only
capturing-and-deferring, synchronously, before the async call starts,
closes both at once. All five reproduced live before being called
findings (or, for the three already-covered-by-a-test regressions,
confirmed by writing a test that failed against the specific prior
attempt), all have a regression test confirmed failing pre-fix and passing
post-fix.

### AP-16 — P2 (data completeness) — `clone_template` silently drops a compartment whose parent lies outside the source template — ✅ FIXED

**What:** `clone_template`'s root-down walk (AP-9) groups
`source.compartments` by `parent_compartment_id` and recurses from `None`.
A compartment whose `parent_compartment_id` points at a row outside this
template — the same dangling cross-template reference AP-14 guards the
delete path against, simulating a row persisted before AP-10's create-time
validation shipped — is grouped under a key the walk never visits, since
that key names a compartment that isn't part of this template at all. It
is silently omitted from the clone: no error, no indication the resulting
checklist is missing a compartment and whatever items it held.

**Where:** `backend/app/services/equipment_check_service.py`,
`clone_template`'s `_clone_subtree` walk.

**Failure scenario, reproduced live:** built a two-compartment source
template where one compartment's `parent_compartment_id` pointed at a
compartment belonging to a _different_ template, then called
`clone_template`. Pre-fix, the call succeeded and returned a clone with
exactly one compartment — the disconnected one silently missing, with
nothing in the response or logs indicating a compartment had been dropped.

**Impact:** data completeness, not destruction — the _original_ template
is untouched; a clone is simply incomplete, and the clone endpoint's normal
2xx response gives the caller no reason to suspect anything is missing. A
department cloning a checklist to a new apparatus could deploy an
incomplete inspection with a compartment quietly gone.

**Fix:** the same choice AP-14 made for delete, applied here to create —
fail closed rather than commit an incomplete result. After the walk, the
number of compartments actually visited is compared against
`len(source.compartments)`; a mismatch raises `ValueError` (already caught
by the endpoint's existing `try`/`except ValueError` → 400), aborting the
whole clone.

### AP-13/AP-15 follow-up — four Codex-caught regressions across two rounds of the same `deleteCompartment` autosave-cancellation fix — ✅ ALL FIXED

Tracked together because they are one fix converging on its final shape,
not four independent discoveries — each numbered informally in code
comments and commit messages as it landed (findings 5, 6, 8, 12), kept
here under one heading rather than split into four more top-level AP
numbers for what is a single evolving correction to one function.

- **Finding 5 (P2, frontend) — `savedParentByIdRef` was never pruned after
  a successful delete.** The AP-13 pending-reparent guard compares the live
  subtree against this last-known-server map; deleting a leaf descendant
  left its entry behind, so a _later_ delete of a still-live ancestor
  compared against a map that still listed the already-deleted row as a
  descendant — a permanent, false "unsaved changes" block on every further
  delete until the page reloaded. Fixed by removing the deleted
  compartment and every descendant id from the map right after a
  successful delete.
- **Finding 6 (P1, test hygiene) — the pre-existing "remaining mutation
  regressions" test block's `beforeEach` installed mock defaults after
  only `vi.clearAllMocks()`**, which does not clear a queued
  `mockResolvedValueOnce`/`mockRejectedValueOnce` or a prior
  `mockImplementation` (CLAUDE.md Pitfall #28). Not a product bug, but a
  real risk of order-dependent test results the moment a test in that
  block queues a one-shot result and doesn't consume it. Fixed by adding
  `mockReset()` before each default, matching this file's own established
  pattern elsewhere.
- **Finding 8 (P2, frontend) — the original AP-15 fix cancelled pending
  auto-saves _before_ the backend delete call.** A failed delete (network
  error, or AP-14's new cross-template 400) left the compartment and its
  edited items still on screen with their auto-saves already cancelled and
  forgotten — the edit would never be retried, with nothing on screen
  indicating that. First fix: move the cancellation to run only _after_ a
  successful delete.
- **Finding 12 (P2, frontend) — finding 8's own fix reopened a narrower
  race.** Cancelling only after `await`ing the delete left a window where,
  if the delete took longer than the remaining debounce interval, the
  timer could fire _while the delete was still in flight_, start its own
  `updateCheckItem` call, and race the `DELETE` to the server — the same
  "Save failed"-for-a-correctly-deleted-item symptom finding 8 was meant
  to close, reopened from the other direction. **Final fix (closes both
  directions at once):** capture every pending timer's item id and patch,
  and cancel it, _synchronously_, before the delete request is even sent —
  so no timer can ever fire during the `await`, regardless of how long the
  request takes — then either discard the captured patches (delete
  succeeded) or re-arm them via `scheduleAutoSaveItem(..., { asFallback:
true })` (delete failed), the same recovery mechanism
  `flushPendingAutoSaves` already uses for its own failed flush.

## Guard tests added (pass 7)

- `backend/tests/test_apparatus_check_template_clone_cascade.py` —
  `TestCloneTemplateRejectsDisconnectedCompartments` (AP-16). Fails
  pre-fix (clone succeeds, disconnected compartment silently dropped),
  passes post-fix.
- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'does not falsely block deleting a surviving ancestor after a
descendant was already deleted (AP-13 finding 5)'`, the "remaining
  mutation regressions" block's `beforeEach` now resetting each mock
  (finding 6), `'preserves a pending item auto-save when the compartment
delete itself fails (AP-13 finding 8)'`, and `'never lets a pending
auto-save fire while the compartment delete is in flight (AP-13 finding
12)'`. Each confirmed failing against the specific prior state it fixes
  and passing against the final fix.

## Completion gate (pass 7)

| Check                                                                           | Result                                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                   | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                                            | ✅ clean                                                                                |
| `isort --check-only app/ tests/ alembic/`                                       | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                               | ✅ single head, no schema change                                                        |
| `pytest tests/ -k "apparatus or nfc or evoc or equipment_check or compartment"` | ✅ 578 passed, 1 skipped (pre-existing optional-dependency skip)                        |
| `pytest tests/` (full backend suite)                                            | ✅ 10070 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `tsc --noEmit`                                                                  | ✅ 0 errors                                                                             |
| `eslint .` (full frontend)                                                      | ✅ 0 errors                                                                             |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx`                             | ✅ 85 passed                                                                            |
| `vitest run src/modules/inventory` (full module)                                | ✅ 685 passed (49 files)                                                                |

---

## Pass 6 (2026-09-03) — two more findings surfaced by pass 5's own AP-12/AP-13 fixes, both fixed

**Trigger.** Codex re-reviewed the pass-5 fix commits (AP-12 and AP-13) and
found two more issues, each in the code pass 5 had just added: an
unscoped subtree walk in the new `_lock_compartment_subtree`, and a
pre-existing autosave-timer gap in `deleteCompartment` that AP-13's own new
subtree-aware confirmation logic sits next to but does not address. Both
reproduced live before being called findings, both have a regression test
confirmed failing pre-fix (`git stash` on just the fix) and passing
post-fix.

### AP-14 — P1 (multi-tenant isolation, CLAUDE.md Pitfall #14a/14c) — `_lock_compartment_subtree`'s walk had no template or organization boundary — ✅ FIXED

**What:** AP-12's `_lock_compartment_subtree` walks descendants purely by
`parent_compartment_id`, with no check against `template_id`. `add_compartment`/
`update_compartment`/`create_template` all validate a _new or changed_
`parent_compartment_id` is same-template and same-org (AP-10) — but that
only prevents a cross-template link from being written from now on. A row
persisted before AP-10 shipped (or by any future writer that misses the
same validation) could still carry a dangling cross-template
`parent_compartment_id`. Left unscoped, the walk would follow it: deleting
a compartment in template A would reach into — and, via AP-12's own bulk
delete, permanently destroy — a compartment (and its items) belonging to
template B, in this org or another org entirely.

**Where:** `backend/app/services/equipment_check_service.py`,
`_lock_compartment_subtree` (pass-5 version, no `template_id` filter).

**Failure scenario, reproduced live:** built `Template A` (org A) with a
root compartment, and a completely separate `Template B` — in org A for one
test, in org B for another — with one compartment, then wrote that second
compartment's `parent_compartment_id` directly to point at `Template A`'s
root (simulating a row that predates AP-10's validation, the way an
existing installation's data could already look). Called
`delete_compartment` on `Template A`'s root. Pre-fix, the call
succeeded and returned `True` with no error — the cross-template
compartment would have been destroyed along with everything legitimately
in the subtree.

**Impact:** multi-tenant isolation — an authorized delete of an org's own
compartment could permanently destroy another organization's data, given a
single dangling FK from before this review's own create-time validation
shipped. Not attacker-controlled on a fresh install (both write paths now
validate), but a real amplification of any already-persisted malformed row,
exactly the shape CLAUDE.md Pitfall #14a/14c describes.

**Fix:** mirrors `documents_service.delete_folder`'s cross-org fail-closed
check. `_lock_compartment_subtree` now takes the root's `template_id` and
requires every locked row — root and each level of the walk — to belong to
it; the per-level query now also selects `template_id` so a mismatch can be
detected before the row is folded into the subtree set. Finding one raises
`ValueError` (`"...contains a cross-template reference..."`), which the
`DELETE /compartments/{id}` endpoint now catches and turns into a 400 (it
previously had no `try`/`except` around this call at all). The whole delete
aborts — nothing is destroyed — rather than either silently sweeping the
foreign row in or silently excluding it and leaving an unexplained
dangling reference.

### AP-15 — P2 (frontend, stale autosave state) — `deleteCompartment` left descendant items' pending auto-saves running after the subtree was gone — ✅ FIXED

_(Referred to as "AP-13 finding 4" in this pass's commit messages and code
comments, written before this doc gave it its own number — same finding,
cross-referenced here so a reader of either doesn't lose the thread.)_

**What:** `deleteCompartment`'s backend call removes every item in the
deleted subtree, but a debounced auto-save
(`scheduleAutoSaveItem`'s 1.5s timer, `updateItemFieldWithAutoSave`'s
persistence path) already queued for one of those items was left
untouched. The timer fires anyway, calls `updateCheckItem` against an id
the delete just removed, 404s, and (via `settleAutoSaveStatus`) flips the
global auto-save indicator to "Save failed" for an item the user never
touched. Worse: pressing Save inside that same window calls
`flushPendingAutoSaves` — the _first_ thing `handleSave` does, before any
compartment or other item update is sent — so the one stale patch aborts
saving everything else in the request too.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`deleteCompartment` (between the confirmation and the backend delete call).

**Failure scenario, reproduced live (component test, `git stash` on just
the fix):** rendered the builder, queued a debounced edit on `Radio`
(a `Cab` item) via the bulk-toolbar "Set Required" action, then deleted
`Cab` inside the 1.5s debounce window. Pre-fix, outwaiting the window
showed `updateCheckItem('radio', ...)` called anyway — the stale timer
fired against an id the delete had already removed.

**Impact:** no data-integrity risk on its own (the item really was
deleted, correctly, by the subtree delete) — a UI-honesty and
save-reliability defect: a spurious "Save failed" indicator with nothing
actually failed, and a real chance of aborting the save of _other_,
legitimate edits made around the same time as an unrelated delete.

**Fix:** right before issuing the backend delete call, `deleteCompartment`
now walks every item in `comp.items` and each `descendantComps[*].items`,
clears any pending timer for it in `autoSavePendingRef`, and removes the
entry — cancelling, not flushing, since the compartment those items
belonged to no longer exists to save them into. Calls
`settleAutoSaveStatus()` afterward so the global indicator doesn't stay
stuck reporting on save state that no longer applies.

## Guard tests added (pass 6)

- `backend/tests/test_apparatus_check_template_compartment_delete_scope.py`
  (new) — `TestDeleteCompartmentRejectsCrossTemplateSubtree` with
  `test_cross_org_dangling_link_aborts_the_whole_delete`,
  `test_same_org_cross_template_dangling_link_aborts_the_whole_delete`
  (AP-14, both confirmed failing pre-fix — the call succeeded and would
  have destroyed the foreign row — and passing post-fix), and
  `test_normal_same_template_subtree_still_deletes` (sanity check the
  scoping doesn't block the ordinary case).
- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'cancels a pending item auto-save when the item's compartment is
deleted inside the debounce window'` (AP-15). Confirmed failing pre-fix
  (`updateCheckItem` recorded a call for the deleted item's id after the
  debounce window passed) and passing post-fix.

## Completion gate (pass 6)

| Check                                                                             | Result                                                                                  |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                     | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                                              | ✅ clean                                                                                |
| `isort --check-only app/ tests/ alembic/`                                         | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                 | ✅ single head, no schema change                                                        |
| `pytest tests/ -k "apparatus or nfc or evoc or equipment_check or compartment"`   | ✅ 577 passed, 1 skipped (pre-existing optional-dependency skip)                        |
| `pytest tests/` (full backend suite)                                              | ✅ 10069 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `tsc --noEmit`                                                                    | ✅ 0 errors                                                                             |
| `eslint src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx(.test.tsx)` | ✅ 0 errors                                                                             |
| `npm run lint` (full frontend, i.e. `eslint .`)                                   | ✅ 0 errors                                                                             |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx`                               | ✅ 82 passed                                                                            |
| `vitest run src/modules/inventory` (full module)                                  | ✅ 683 passed (49 files)                                                                |

---

## Pass 5 (2026-09-03) — two findings surfaced by pass 4's own AP-11 fix, both fixed

**Trigger.** Codex reviewed the commit that fixed AP-9/AP-10/AP-11 (pass 4,
still on open PR #2199) and found two more issues in the same neighborhood:
a concurrency bug in `delete_compartment` itself (not new to pass 4 — this
codebase's own `delete_folder`/FAC-40 precedent is what named it, on
`DocumentFolder`, months earlier) and a client/server staleness gap in
AP-11's own new descendant-subtree computation. Both reproduced live before
being called findings, both have a regression test confirmed failing
pre-fix (`git stash` on just the fix) and passing post-fix.

### AP-12 — P1 (data integrity, concurrency) — `delete_compartment` cascaded off a stale REPEATABLE READ snapshot, the exact race FAC-40 already fixed once on `DocumentFolder`/`delete_folder` — ✅ FIXED

**What:** `delete_compartment` read the compartment
(`_get_compartment`, establishing this transaction's REPEATABLE READ
snapshot), then called `await self.db.delete(compartment)` and let the
ORM's `cascade="all, delete-orphan"` on `CheckTemplateCompartment.children`
lazy-load the subtree to delete. That lazy-load is a plain SELECT, so it
answers from the snapshot taken at the first read, not the latest committed
state. A concurrent, already-committed reparent of a descendant between the
snapshot and the delete is invisible to it, in either direction:

- A child moved **out** of the subtree is still in the stale `children`
  collection and gets destroyed anyway, even though it now belongs to a
  different, still-live compartment.
- A child moved **in** is absent from the stale collection, survives the
  cascade, and — because `parent_compartment_id` is `ondelete="SET NULL"`,
  not `CASCADE` — is left behind as a live, orphaned root once the database
  nulls its now-dangling FK.

This is structurally identical to FAC-40
(`docs/security-review/FAC-12-facilities.md`), fixed on
`DocumentFolder`/`delete_folder` in the Facilities pass — and worse here,
because `DocumentFolder.parent_id` is `ondelete="CASCADE"`, so a folder the
ORM's stale walk missed was still caught by the database when its true
parent was physically deleted. `parent_compartment_id`'s `ondelete="SET
NULL"` gives a stale compartment cascade no such backstop: what the ORM
misses, nothing else catches.

**Where:** `backend/app/services/equipment_check_service.py`,
`delete_compartment` (~pre-fix line 604–616).

**Failure scenario, reproduced live with two real, independently-committing
database sessions (not the savepoint-based `db_session` fixture, which
never truly commits):**

- _Reparent-out:_ built `Cabinet` → `Drawer` (child) and a separate
  `Other Cabinet`. Session A (the deleter) read `Cabinet`, establishing its
  snapshot. Session B moved `Drawer` under `Other Cabinet` and committed.
  Session A then called `delete_compartment('Cabinet', ...)`. Pre-fix,
  `Drawer` was destroyed anyway — confirmed by an assertion failure, not a
  code read.
- _Reparent-in:_ built `Cabinet` and a separate, unrelated `Loose Pouch`.
  Session A read `Cabinet` (snapshot). Session B reparented `Loose Pouch`
  under `Cabinet` and committed. Session A deleted `Cabinet`. Pre-fix,
  `Loose Pouch` survived as a live, orphaned root (`parent_compartment_id`
  nulled by the database) instead of being deleted with the rest of the
  subtree it now belonged to.

**Impact:** data integrity — an authorized delete either destroys a
compartment (and everything nested under it) that a concurrent, legitimate
edit had just moved to safety, or leaves a moved-in compartment alive when
the user asked to delete the whole subtree it was just placed in. Requires
two requests racing within the same transaction window to trigger; not
attacker-controlled, but a genuine correctness bug reachable by two
authorized staff editing the same template concurrently.

**Fix:** mirrors FAC-40's three-part pattern, adapted to this model's
actual FK actions:

1. `_lock_compartment_subtree` (new) walks the subtree level by level, each
   level's read both filtering _and_ locking on `parent_compartment_id` in
   one atomic `SELECT ... FOR UPDATE` — a locking read always sees latest
   committed state (ignores the snapshot) and locks every row it finds, so
   a concurrent reparent targeting an already-locked row blocks until this
   transaction commits or rolls back rather than racing it.
2. `delete_compartment` deletes the subtree as one explicit bulk
   `DELETE ... WHERE id IN (...)` against that authoritative id set,
   instead of the ORM's own (possibly stale) `children` cascade.
3. `CheckTemplateCompartment.children` and `.items` are now
   `passive_deletes=True`, so the ORM never independently re-derives (and
   potentially disagrees with) that set. Items fall out of the deleted
   subtree automatically via `CheckTemplateItem.compartment_id`'s
   `ondelete="CASCADE"` at the database level — that FK action fires
   against the database's own current row state, not any session's
   snapshot, so it stays correct regardless of a concurrent item reparent
   without any extra locking on items themselves.

`passive_deletes=True` on `children` also means a bare
`session.delete(compartment)` (e.g. a test exercising the old shape
directly) no longer cascades to descendants at all — by design, it now
defers entirely to the database's `SET NULL` action. The pre-existing AP-8
positive-control test exercised exactly that bare ORM delete; updated it to
call the actual `delete_compartment` service method instead, since that is
now the only correct way to remove a compartment subtree.

### AP-13 — P1 (frontend, pending-edit staleness) — `deleteCompartment`'s AP-11 subtree computation trusted the client's hierarchy, which can be ahead of what's persisted — ✅ FIXED

**What:** AP-11 (pass 4) fixed `deleteCompartment`'s confirmation and
local-state removal to account for the whole descendant subtree — but
computed that subtree from `compartments`, this screen's _current_ in-memory
hierarchy. Compartments have no auto-save path: `handleSave` is the only
code that ever writes `parent_compartment_id` to the backend (indent,
outdent, and the "stored inside" parent picker are all local-only edits
until Save). So the client's hierarchy can be ahead of the server's, and
`deleteCompartment` disagreeing with the server about subtree membership
cuts both ways:

- A descendant reparented **out** of the subtree in unsaved local state is
  correctly excluded from the confirmation and local removal — but the
  backend's cascade, still seeing the old `parent_compartment_id`, destroys
  it anyway. The user's in-progress edit (and the compartment itself, with
  whatever items it held) is silently and permanently lost.
- A descendant reparented **in**, unsaved, is included in the local
  computation and removed from the screen — but the backend leaves it alive,
  unaffected, under its old (still-current) parent. Not data loss, but the
  screen now disagrees with the database until the next reload.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`deleteCompartment` (~pre-fix line 804–826, the code AP-11 added).

**Failure scenario, reproduced live (component test, `git stash` on just
the fix):** rendered the builder against the fixture template (`Cab` with
`Medical bag` nested underneath it), clicked "Move Medical bag out one
level" (an unsaved outdent — `Medical bag` is now top-level in local state
only), then clicked delete on `Cab`. Pre-fix, the confirmation and delete
proceeded exactly as AP-11 left them — no mention of `Medical bag`, local
state left it alone, and `equipmentCheckService.deleteCompartment('cab')`
was called unconditionally. Against the real backend (not exercised by this
component test, but established by AP-12's own live reproduction of the
identical server-side mechanism) that call still cascades off
`Medical bag`'s actual, unsaved-locally, still-`cab`-parented row.

**Impact:** data loss on the frontend's own admission — a pending structural
edit (a reparent the user has not yet saved) can be silently destroyed by a
delete issued moments later on a sibling part of the same tree, with no
error and no indication anything but the intended compartment was removed.

**Fix:** chosen over having the backend report which ids it actually
deleted (Codex's alternative direction) because reparenting already has
exactly one persistence point (`handleSave`) for the frontend to
synchronize against — requiring that save first is the smaller, more local
fix, and needs no API contract change. Added `savedParentByIdRef`, a
last-known-server `id -> parentCompartmentId` map refreshed on every full
load (initial load and the reload `handleSave` triggers after a successful
save) and at every other point that persists a compartment's parent outside
`handleSave` (add compartment, add section header, duplicate/clone — all of
which the backend assigns a parent to immediately). `deleteCompartment` now
also computes the descendant set from that server-truth map
(`descendantIdsFromParentMap`, new in `equipmentCheckHierarchy.ts`, walking
a flat parent-id map the same way `descendantCompartmentIds` walks the live
component state) and compares it against the live client computation for
every id both sides have a record of. Any disagreement blocks the delete
before the confirmation dialog even opens, with a toast asking the user to
save first — the pending edit is left completely untouched, ready to be
saved and retried.

## Guard tests added (pass 5)

- `backend/tests/test_apparatus_check_template_compartment_race.py` (new)
  — `TestDeleteCompartmentExplicitlyLocksTheSubtree` with
  `test_child_reparented_out_mid_transaction_survives` and
  `test_child_reparented_in_mid_transaction_is_deleted_not_orphaned` (AP-12),
  using two real, independently-committing `AsyncSession`s (mirroring
  `tests/test_facility_document_reference_race.py`'s pattern). Both
  confirmed failing against pre-fix `equipment_check_service.py` (`git
stash` on just the fix) and passing against the fix.
- `backend/tests/test_apparatus_check_template_compartment_cascade.py`
  (updated) — the AP-8 positive control now calls
  `EquipmentCheckService.delete_compartment` instead of a bare
  `db_session.delete(root)`, since `passive_deletes=True` (AP-12) means the
  bare ORM delete this test used to exercise no longer cascades to
  descendants at all.
- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'blocks deleting a compartment whose subtree has an unsaved reparent
(AP-13 finding 2)'`. Confirmed failing pre-fix (`git stash` on just the
  component/hierarchy-helper files — the delete proceeded unguarded, no
  toast, dialog opened, `deleteCompartment` API called) and passing against
  the fix.

## Completion gate (pass 5)

| Check                                                                                                                  | Result                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                          | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                                                                                   | ✅ clean                                                                                |
| `isort --check-only app/ tests/ alembic/`                                                                              | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                      | ✅ single head, no schema change                                                        |
| `pytest tests/ -k "apparatus or nfc or evoc or equipment_check or compartment"`                                        | ✅ 574 passed, 1 skipped (pre-existing optional-dependency skip)                        |
| `pytest tests/` (full backend suite)                                                                                   | ✅ 10066 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `tsc --noEmit`                                                                                                         | ✅ 0 errors                                                                             |
| `eslint src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx(.test.tsx) equipmentCheckHierarchy.ts(.test.ts)` | ✅ 0 errors                                                                             |
| `npm run lint` (full frontend, i.e. `eslint .`)                                                                        | ✅ 0 errors                                                                             |
| `vitest run EquipmentCheckTemplateBuilder.test.tsx equipmentCheckHierarchy.test.ts`                                    | ✅ 83 passed                                                                            |
| `vitest run src/modules/inventory` (full module)                                                                       | ✅ 682 passed (49 files)                                                                |

---

## Pass 4 (2026-09-03) — three findings surfaced by pass 3's own cascade fix (AP-8), all fixed

**Trigger.** Pass 3 fixed AP-8 — `CheckTemplateCompartment.children` had
the same inverted self-referential `remote_side` shape FAC-16 fixed on
`DocumentFolder.children` — which made the model's `cascade="all,
delete-orphan"` genuinely effective for the first time. Exactly as happened
across the Facilities pass this rotation is modeled on (FAC-16 through
FAC-45: making one cascade real exposed a chain of code that had only ever
run against the previous no-op behavior), a Codex review of the AP-8 fix
commit found three call sites written against the old (silently-inert)
cascade. All three were reproduced live against the current, fixed code
before being called findings — not inferred from reading the diff — and
each has a regression test confirmed failing pre-fix (`git stash` on just
the fix) and passing post-fix.

### AP-9 — P1 (functional regression) — `clone_template` walked a relationship `get_template` never eager-loads, 500ing on any nested template — ✅ FIXED

**What:** `EquipmentCheckService._clone_compartment` recursed into
`source.children` to clone each nested compartment. `get_template` (the only
place `clone_template` sources `source` from) eager-loads
(`selectinload`) each compartment's `.items` but never `.children`. Before
AP-8, `.children` was effectively dead code — the inverted `remote_side`
meant no delete ever cascaded through it, but nothing had ever forced a
_read_ through it either, so the missing eager-load was latent. The moment
AP-8 made `children` a real, correctly-wired one-to-many, touching it
outside `clone_template`'s own awaited `db.execute` calls became a genuine
lazy-load attempt, which `AsyncSession` cannot service inline —
`sqlalchemy.exc.MissingGreenlet`, even to establish that a leaf
compartment's `children` collection is empty.

**Where:** `backend/app/services/equipment_check_service.py`, `clone_template`
(pre-fix ~446–496) and `_clone_compartment` (pre-fix ~4308–4319, the
`for child in getattr(source, "children", []) or []` walk at the end).

**Failure scenario, reproduced live:** built a template with one root and
one nested compartment against a live test database, called
`EquipmentCheckService.clone_template` directly (the same call
`POST /templates/{id}/clone` makes) — pre-fix, this raised
`sqlalchemy.exc.MissingGreenlet` from inside the `SELECT ...
check_template_compartments ... WHERE %s = parent_compartment_id` query
SQLAlchemy issued to resolve `.children`. Any department cloning a template
that has so much as one nested compartment (the feature's own worked
example — pack inside bag inside compartment) gets a 500 instead of a
clone, with no partial data left behind (the failure happens before
`commit()`).

**A second, independent bug in the same code, found while fixing the
first:** `clone_template`'s outer loop was `for compartment in
source.compartments: await self._clone_compartment(new_template.id,
compartment, parent_id=None)` — `source.compartments` is the template's
_flat_ collection (every compartment, root or nested, `back_populates`
with no parent filter), so every nested compartment was cloned **twice**:
once wrongly promoted to a root by the outer loop, once correctly nested by
`_clone_compartment`'s own recursive `.children` walk. This predates AP-8
(the duplication happens on the clone side regardless of whether the
delete cascade works) and was masked only by the first bug crashing before
a caller could ever observe the duplicate rows. The regression test below
asserts the post-fix compartment count to catch a reintroduction of either
bug.

**Impact:** availability/correctness, not access control — the clone
endpoint is unusable for the templates it exists to help with (multi-rig
departments duplicating a checklist across a fleet), and the co-discovered
duplication bug would have produced a doubled compartment tree the moment
the crash was naively patched around (e.g. by simply eager-loading
`.children` without also fixing the outer loop).

**Fix:** `clone_template` now groups the already-loaded flat
`source.compartments` collection by `parent_compartment_id` into a
dict and walks it root-down itself (`_clone_subtree`), rather than
either re-querying with a deeper `selectinload` chain or touching
`.children` at all. `_clone_compartment` no longer recurses into
`.children` — cloning descendants is entirely the caller's
responsibility now, which is what closes both bugs in the same change:
each source compartment is visited exactly once, by parent-id, regardless
of what is or isn't eager-loaded on the ORM object.

### AP-10 — P1 (multi-tenant isolation, CLAUDE.md Pitfall #14c) — `create_template` forwarded a client-supplied `parent_compartment_id` with no in-template/in-org validation — ✅ FIXED

**What:** `create_template` → `_create_compartment` built each
`CheckTemplateCompartment` from the request body with `**data`, including
whatever `parent_compartment_id` the client sent, with no check that the
referenced compartment belongs to the template being created (or even the
caller's organization). `add_compartment` and `update_compartment` both
already validate this (`parent.template_id != template_id` /
`_validate_compartment_parent`, the latter also walking the chain for
cycles) — `_create_compartment` was the one write path that didn't.
Before AP-8 this was a dangling-FK nuisance at worst, since a no-op cascade
can't destroy anything by following it. AP-8 made the cascade real, which
turns an unvalidated parent link into a cross-tenant destructive
capability: deleting a compartment in template A now genuinely
cascade-deletes whatever got linked underneath it as a "child," including
every item on that row, regardless of which template or organization it
actually belongs to.

**Where:** `backend/app/services/equipment_check_service.py`,
`create_template` (~117–131 pre-fix) and `_create_compartment` (~4303–4319
pre-fix, no `organization_id` parameter, no validation before the
`CheckTemplateCompartment(**data)` construction).

**Failure scenario, reproduced live:** created a compartment in Org B's
template, then called `EquipmentCheckService.create_template` for Org A
with a `compartments` payload naming that Org B compartment's id as
`parent_compartment_id` — pre-fix, the row persisted with the cross-org
link intact and no error. A department's admin — or anyone who can reach
this endpoint, since it needs no special privilege beyond
`inventory.check_manage` in their _own_ org — could plant a foreign
compartment as a "child" of one of their own, then delete their own parent
to cascade-delete another organization's compartment and every item on it,
entirely within their own org's permissions.

**Note on the frontend:** the builder UI never actually exercises this
path today — a template's `compartments` array is only populated with a
real `parent_compartment_id` once compartments are persisted and nested via
`addCompartment`/the indent control (both of which call the already-validated
`add_compartment` endpoint); the initial `POST /templates` payload's
compartments are always freshly-generated with no id to reference yet, so
`parentCompartmentId` is always empty at that point. This closes a request-body
level vulnerability reachable by any client that talks to the API directly
(a crafted request, a future UI change, or an already-malformed stored
payload), not a bug a normal user could trigger by clicking around — see
CLAUDE.md Pitfall #14c: an FK is validated in-org at the write regardless of
whether today's UI happens to always send a safe value.

**Existing-data check:** ran the equivalent of
`SELECT c.id FROM check_template_compartments c JOIN check_template_compartments p
ON c.parent_compartment_id = p.id JOIN equipment_check_templates t1 ON c.template_id = t1.id
JOIN equipment_check_templates t2 ON p.template_id = t2.id WHERE c.template_id <> p.template_id
OR t1.organization_id <> t2.organization_id` against the only database this
review environment has access to (a fresh/empty dev database — 0 rows in
`check_template_compartments`), so no malformed rows were found or could
have been found here. Given `_create_compartment` was the only unvalidated
write path and has existed since the feature shipped, a production
database that has ever accepted a crafted or buggy client request through
`POST /templates` could hold such rows; this query is the way to check.
Repairing any found would need either nulling the cross-boundary
`parent_compartment_id` or deleting the misattached compartment, decided
per row — which template and organization the orphaned compartment's item
history actually belongs to merits a human decision, not a blind
migration, and this review has no production data access to make that call
regardless.

**Fix:** `_create_compartment` now takes `organization_id` and, when
`parent_compartment_id` is supplied, resolves it via the same org-scoped
`_get_compartment` helper `add_compartment`/`update_compartment` already
use and rejects (`ValueError`, surfaced as an existing 400 by the
endpoint's existing `except ValueError` handler) unless
`parent.template_id == template_id`. Since a template being created has no
compartments of its own yet, this means a create-time `parent_compartment_id`
is always rejected today — matching the frontend's own behavior of only
ever nesting via `add_compartment` after the template exists — while still
being available to relax later if a legitimate same-request nested-create
payload shape is ever introduced (it would need real, resolvable parent
ids to validate against, which the current flat client-generates-nothing
shape doesn't have).

### AP-11 — P2 (frontend/backend state mismatch) — the compartment delete confirmation and local-state removal only accounted for the one selected row, not its cascade-deleted descendants — ✅ FIXED

**What:** `EquipmentCheckTemplateBuilder.deleteCompartment` built its
confirmation message from `comp.items.length` (this compartment's own
items only) and, after a successful delete, removed only the one array
index (`prev.filter((_, i) => i !== idx)`). Before AP-8, this matched
reality — the backend cascade was a no-op, so a parent delete only ever
removed the parent. AP-8 made the backend cascade delete the whole
subtree, so for a nested template the frontend now: undercounts what the
confirmation dialog says will be destroyed (missing every descendant
compartment and its items), leaves the now-deleted descendant compartments
displayed as orphaned rows in the local list (their
`parentCompartmentId` still points at an id that no longer exists), and
sends the next Save with update requests for those deleted descendant
ids, which 404.

**Where:**
`frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx`,
`deleteCompartment` (~pre-fix line 804–826).

**Failure scenario, reproduced live (component test, `git stash` on just
the fix):** rendered the builder against the fixture template (`Cab`, 2
items, with `Medical bag` nested underneath it), clicked delete on `Cab`.
Pre-fix, the confirmation read `Delete "Cab" and its 2 items? This cannot
be undone.` — no mention of `Medical bag` or its items at all. Confirming
would call `deleteCompartment('cab')` (which the backend now cascades
correctly, per AP-8/AP-9), but the frontend would still show `Medical bag`
as a surviving top-level row until the next full reload, and the next Save
would `updateCompartment('bag', ...)` against an id the backend has
already deleted, 404ing.

**Precedent used:** the Facilities module already solved this exact shape
for room hierarchies — `frontend/src/modules/facilities/roomTree.ts`
exports `collectSubtreeIds`. This feature has its own existing hierarchy
helper module (`equipmentCheckHierarchy.ts`, already used by the indent/
outdent and "stored inside" picker code) with an equivalent function,
`descendantCompartmentIds`, that was not yet being used by delete — reused
it here rather than writing a third implementation of the same walk.

**Impact:** no data-integrity risk (the backend cascade this depends on is
correct, per AP-8/AP-9) — this is a UI-honesty and stale-state defect: an
undercounted confirmation, a UI that shows deleted rows as if they
survived, and a guaranteed 404 on the very next save for any template with
nested compartments.

**Fix:** `deleteCompartment` now calls
`descendantCompartmentIds(compartments, comp.id)` to compute the full
descendant set before showing the confirmation, folds every descendant
compartment's item count into the total the dialog states (and names the
nested-compartment count when there is one), and — after the delete API
call succeeds — filters both the selected index and every descendant id out
of local state in the same `setCompartments` call, so a deleted subtree
never lingers as orphaned top-level rows.

## Existing-data note

The maintenance query in AP-10 above is the reusable check for any
already-persisted cross-template/cross-org `parent_compartment_id` link.
No repair was attempted against production data — this review environment
only has access to an empty dev/test database, and per CLAUDE.md's
guidance on this class of finding, a live data repair needs a human
decision on affected rows, not a blind migration run without seeing what
it would touch.

## Guard tests added (pass 4)

- `backend/tests/test_apparatus_check_template_compartment_cascade_followups.py`
  — `TestCloneTemplatePreservesNestedCompartments` (AP-9: clone succeeds,
  exactly one root + one child, ids are new rows not the source re-parented)
  and `TestCreateTemplateRejectsCrossTemplateParent` (AP-10: cross-org
  parent rejected, cross-template-same-org parent rejected, a normal
  null-parent create still succeeds). All confirmed failing against the
  pre-fix `equipment_check_service.py` via `git stash` (the two AP-10 tests
  fail with the same `MissingGreenlet` as AP-9's, one level removed — the
  malformed row's parent write succeeds pre-fix, and the subsequent
  `get_template` refetch is what then trips over the same unloaded
  `.children` touch) and passing against the fix.
- `frontend/src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`
  — `'deletes the whole nested subtree, in the confirmation and in local
state, when a parent compartment is removed'` (AP-11). Confirmed failing
  pre-fix (`git stash` on just the component file) with the actual pre-fix
  dialog text `Delete "Cab" and its 2 items? This cannot be undone.` printed
  in the failure output — no mention of the nested compartment — and
  passing against the fix.

## Completion gate (pass 4)

| Check                                                                             | Result                                                                                                                                                                                  |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                     | ✅ 0 violations                                                                                                                                                                         |
| `black --check app/ tests/ alembic/`                                              | ✅ clean                                                                                                                                                                                |
| `isort --check-only app/ tests/ alembic/`                                         | ✅ clean                                                                                                                                                                                |
| `python3 scripts/validate_migrations.py --strict`                                 | ✅ single head, no schema change                                                                                                                                                        |
| `pytest tests/ -k "apparatus or nfc or evoc or equipment_check or compartment"`   | ✅ 572 passed, 1 skipped (pre-existing optional-dependency skip)                                                                                                                        |
| `pytest tests/` (full backend suite)                                              | ✅ 10064 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed                                                                                                 |
| `mypy app/services/equipment_check_service.py`                                    | pre-existing repo-wide debt (1225 errors before this pass's changes, 1224 after — net −1, no error newly introduced by this diff; not part of this repo's enforced gate, see CLAUDE.md) |
| `pylint app/services/equipment_check_service.py --enable=E`                       | ✅ 2 pre-existing false positives (`func.count` not-callable), none on changed lines                                                                                                    |
| `tsc --noEmit`                                                                    | ✅ 0 errors                                                                                                                                                                             |
| `eslint src/modules/inventory/pages/EquipmentCheckTemplateBuilder.tsx(.test.tsx)` | ✅ 0 errors                                                                                                                                                                             |
| `npm run lint` (full frontend)                                                    | ✅ 0 errors                                                                                                                                                                             |
| `vitest run src/modules/inventory/pages/EquipmentCheckTemplateBuilder.test.tsx`   | ✅ 80 passed                                                                                                                                                                            |
| `vitest run src/modules/inventory` (full module)                                  | ✅ 915 passed (69 files)                                                                                                                                                                |

---

## Pass 3 (2026-09-03) — one fixed (a live-reproduced cascade bug flagged by the Facilities pass), one stale-doc correction, rest re-verified unchanged

**Trigger.** The rotation's Facilities pass (feature 12, FAC-16,
`docs/security-review/FAC-12-facilities.md`) found and fixed
`DocumentFolder.children` declaring `remote_side` on the plural collection
instead of on its singular `parent` backref — an inversion that made
SQLAlchemy null out every descendant's foreign key before a parent delete
instead of cascading to it. That pass flagged two sibling relationships with
the identical shape as out of scope for Facilities:
`CheckTemplateCompartment.children` (this feature, model file
`app/models/apparatus.py`) and `TrainingCategory.subcategories` (Training,
rotation features 17/18). This pass picked up the first.

**Diff scope.** `git diff` from pass 2's merge (`1c71d8e1`) to this pass's
start (`bcbffabc`) touches only two files in this feature's declared domain:
`api/v1/endpoints/apparatus.py` (+1 line — `get_apparatus_folders` now passes
`current_user` through to `get_apparatus_sub_folders`, landed as part of the
Facilities pass's `documents.py` folder-ACL sweep, already correctly
`can_access_folder`-gated — verified below, not a finding) and
`models/apparatus.py` (+35/-2, entirely `EquipmentCheckTemplate`/
`EquipmentCheckBulkDeleteRequest` additions belonging to feature 14's own
rotation slot, not touched here). `nfc_tags.py`, `nfc_tag_service.py`,
`apparatus_service.py`, `evoc_level_service.py`, and
`driver_exception_service.py` are byte-identical to pass 2. Given that, this
pass did not re-read all ~8,000 lines cover to cover — three prior passes
(module audit, 4 app-review Tier B rounds, and AP-13 passes 1–2) already
did — but re-ran the checklist's mechanical checks fresh rather than citing
them: an AST walk confirming 88/5 routes still carry a `Depends` clause
each, a grep confirming all 4 `.ilike()` call sites in `apparatus_service.py`
still pass `escape=LIKE_ESCAPE_CHAR`, a grep confirming every `ondelete="SET
NULL"` FK in `models/apparatus.py`/`models/nfc_tag.py` (36 sites) still pairs
with `nullable=True`, and spot-reads of `get_apparatus`, `NfcTagService.get_tag`/
`resolve_tag`/`check_in` re-confirming org-scoping by reading the current
code, not by re-citing the pass-2 table.

### AP-8 — MED (data integrity) — `CheckTemplateCompartment.children` had FAC-16's exact inverted self-referential shape — ✅ FIXED

**What:** `children = relationship("CheckTemplateCompartment", backref="parent",
remote_side="CheckTemplateCompartment.id", cascade="all, delete-orphan",
single_parent=True)` declared `remote_side` on the plural `children`
collection instead of on the singular `parent` backref — the standard
SQLAlchemy adjacency-list pattern puts it on the many-to-one side
(`backref=backref("parent", remote_side=[id])`), and every other
self-referential relationship in this codebase (`FacilityRoom.parent_room`,
`BudgetCategory.parent`, `StorageArea.parent`, `Event.recurrence_parent`,
and `DocumentFolder.children` after FAC-16) follows it. Inverted, SQLAlchemy
proactively sets each descendant's FK to `NULL` before a parent delete is
issued, so the database's own cascade never fires.

**Where:** `backend/app/models/apparatus.py:2249` (pre-fix).

**Failure scenario, reproduced live before being called a finding (not
inferred from reading the model — the same discipline the FAC-16 writeup
demanded of itself):** built a real three-level compartment hierarchy
(root → child → grandchild) against a live test database, then deleted the
root exactly the way `EquipmentCheckService.delete_compartment` does —
`await self.db.delete(compartment)`, a pure ORM cascade delete with no
database-level fallback (`parent_compartment_id` is `ondelete="SET NULL"`,
not `CASCADE`). Pre-fix, the child compartment survived the delete,
orphaned with `parent_compartment_id` set to `NULL` instead of removed —
confirmed with an assertion failure, not a code read. A department that
nests equipment inside a container inside a compartment (the feature's own
docstring example: "a pack inside a bag inside a compartment") and later
deletes the outer compartment is left with orphaned inner containers/items
still counted in template content and still reachable by id, instead of the
delete they asked for.

**Impact:** data integrity, not access control — an authorized user
performing an authorized delete gets silent data corruption rather than the
result they asked for. Scoped to nested compartments specifically; a
flat (non-nested) compartment tree, the overwhelmingly common case, deletes
correctly either way since there is no child to orphan.

**Fix:** moved `remote_side` onto the `parent` backref
(`backref=backref("parent", remote_side=[id])`), the identical correction
FAC-16 applied to `DocumentFolder.children`. Behavior-neutral for every
existing single-level compartment (no `parent`/`children` traversal changes
for a tree with no grandchildren); the only path that read data differently
is the newly-correct cascade-delete of a nested compartment.

**Related, correctly left open:** `TrainingCategory.subcategories`
(`app/models/training.py`) has the same inverted-`remote_side` shape but no
`cascade` configured on it at all, so its likely failure mode is a silently
nulled `parent_category_id` rather than a failed delete — a different
mechanism that has not been empirically confirmed the way this finding and
FAC-16 both were. It belongs to the Training rotation features (17/18), not
Apparatus & NFC; fixing it here would be exactly the kind of "convenient to
fix while I'm here" scope creep this rotation's discipline exists to avoid,
and a plain code read is not sufficient evidence to call it a confirmed
finding — that is precisely what let both now-fixed instances of this bug
stand for as long as they did. `docs/KNOWN_LIMITATIONS.md` updated to reflect
this fix and narrow the remaining flag to `TrainingCategory` alone.

### Doc correction — AP2-2 (`docs/app-review/apparatus.md`) claimed 🚩 OPEN; the code has validated all four FKs since before pass 1

`app-review/apparatus.md`'s AP2-2 entry (dated 2026-08-06, pass 1 of that
earlier review track) still read 🚩 OPEN, while `AP-13-apparatus-nfc.md`'s
own pass-2 "Scope" section already claimed the fix landed ("AP2-1/AP2-2 (XC-1
FK classes) still closed"). Read the current code directly rather than
trusting either doc: `apparatus_service.py` validates all four —
`required_evoc_level_id` (`create_apparatus`/`update_apparatus`),
`component_id`/`service_provider_id` on maintenance records
(`create_maintenance_record`/`update_maintenance_record`), and
`service_provider_id` on component notes (`add_component_note`/
`update_component_note`) — each via `assert_in_org`, each marked with an
`# AP2-2` comment at the call site. Corrected the stale doc rather than
re-reporting a fixed finding as new.

### Verified good ✅ (re-confirmed this pass, mechanism named)

- **Route auth coverage 88/88 (`apparatus.py`) + 5/5 (`nfc_tags.py`)** — fresh
  AST walk this pass (not a re-citation), same result as pass 2.
- **`get_apparatus_folders` → `get_apparatus_sub_folders`** now threads
  `current_user` through to `can_access_folder` (the same predicate FAC-14
  through FAC-26 hardened) — read `can_access_folder`/`_folder_admits_user`
  directly: apparatus's own folders set no `required_permissions` (unlike
  Facilities' sensitive folders), so access is governed by the folder's
  `visibility`/`allowed_roles` plus the route's own
  `apparatus.view`/`.manage` gate — nothing for `required_permissions` to
  bypass, so this is the intended shared-model behavior, not a gap FAC-14's
  class would apply to.
- **LIKE escaping** — all 4 `.ilike()` sites in `apparatus_service.py` pass
  `escape=LIKE_ESCAPE_CHAR` via `like_pattern()`, confirmed by direct read.
- **`SET NULL` nullability** — all 36 `ondelete="SET NULL"` FKs across
  `models/apparatus.py`/`models/nfc_tag.py` pair with `nullable=True`,
  confirmed by grep + read of every multi-line declaration.
- **NFC card UIDs remain hash-only** — `NfcTagResponse` exposes only
  `uid_preview`, never a hash or raw UID; unchanged since pass 2.
- **List endpoints are either bounded (`page_size` capped at 100 on
  `list_apparatus`/`list_maintenance_records`) or naturally bounded by
  org headcount** (`list_nfc_tags`, driver-exception lists, approver list —
  one row per member/exception, not attacker-growable) — considered and not
  a finding, not merely unexamined.
- **No `SafeCsvWriter`-bypass risk** — no CSV export exists in this feature's
  backend files.
- **Driver-exception separation of duties, EVOC eligibility, NFC hashing** —
  unchanged files, re-confirmed by spot-read against this pass's specific
  claims rather than re-cited wholesale.

## Completion gate (pass 3)

| Check                                                                           | Result                                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                   | ✅ 0 violations                                                                         |
| `black --check app/ tests/ alembic/`                                            | ✅ clean                                                                                |
| `isort --check-only app/ tests/ alembic/`                                       | ✅ clean                                                                                |
| `python3 scripts/validate_migrations.py --strict`                               | ✅ single head, no schema change                                                        |
| `pytest tests/ -k "apparatus or nfc or evoc or equipment_check or compartment"` | ✅ 568 passed, 1 skipped (pre-existing optional-dependency skip)                        |
| `pytest tests/` (full backend suite)                                            | ✅ 10060 passed, 21 skipped (pre-existing Docker/no-MySQL/optional-dep skips), 0 failed |
| `tsc --noEmit` / `eslint .`                                                     | n/a this pass — no frontend change                                                      |

---

## Pass 2 (2026-08-28) — re-swept the full domain since pass 1's merge; 1 fixed, 2 doc corrections

**Scope.** Diffed everything under this feature's domain against pass 1's merge
commit (`37936879`): all 10 declared/adjacent backend files
(`apparatus.py`, `apparatus_service.py`, `evoc_level_service.py`,
`driver_exception_service.py`, `nfc_tags.py`, `nfc_tag_service.py`,
`models/apparatus.py`, `models/nfc_tag.py`, `schemas/apparatus.py`,
`schemas/nfc_tag.py`) came back **byte-identical** — confirmed with
`git diff --stat`, not assumed from the file list. No apparatus/NFC/EVOC
migration landed since pass 1 either (`git log` on
`backend/alembic/versions` in the range touches unrelated tables only —
recipient/messaging and a folder/testing-runs merge). The only change inside
`modules/apparatus/` is `routes.tsx` gaining `requiredModule="apparatus"` on
its four `ProtectedRoute`s — client-side parity for a **new server-side**
change: `api.py` now mounts the `apparatus` router behind
`module_gate("apparatus", "Apparatus")` (landed in `70449d96`, "Make module
enablement an API boundary, not just a UI one" — a whole-app change, not
specific to this feature, already covered by its own `test_module_api_gating.py`
parity test). Traced rather than trusted: `require_module`'s "no session
passes through" clause exists for routers with token-authorized public
routes; `apparatus.py` has none (all 88 routes require an authenticated
user), so the clause is inert here and the new gate is a pure AND on top of
every route's existing permission check. `nfc_tags.py` remains deliberately
**un**gated at the module level — `api.py`'s own docstring names it as
cross-module infrastructure (tag scanning shared across apparatus,
facilities, prospects and members) — and instead each of its 5 routes
independently calls `require_nfc_id_cards(db, org_id)`, which pass 1 already
verified and this pass re-confirmed by reading the file (below).

Given zero backend diff, this pass did not re-read all ~8,000 lines cover to
cover — that would re-derive what pass 1, the module audit, and four
app-review passes already settled. Instead: (1) a fresh AST-based enumeration
of every route decorator in `apparatus.py`/`nfc_tags.py` against its auth
dependency (not a re-read of pass 1's table by eye), (2) a direct read of
`nfc_tag_service.py` in full against the tenant-isolation and data-exposure
dimensions specifically, since it is the one file in this feature that has
never had more than one pass, (3) targeted re-verification of the specific
mechanisms pass 1's "Verified good" section named (assert_in_org call count,
the driver-exception conditional-UPDATE race guard, the EVOC eligibility
query, the `list_driver_exception_approvers` response shape) by reading the
actual code, not by re-citing the claim.

### Route inventory — re-enumerated

AST walk of every `@router.<verb>` decorator: **88/88** `apparatus.py` routes
carry an auth dependency (87 `require_permission`, 1 `get_current_user`
— `list_driver_exception_approvers`, unchanged from pass 1) and **5/5**
`nfc_tags.py` routes carry `require_permission` plus a
`require_nfc_id_cards` call in the body. Two routes' `Depends(...)` were
initially missed by the walk's regex header capture
(`list_apparatus`/`list_maintenance_records` have long multi-field query-param
signatures that pushed `Depends(require_permission(...))` past the capture
window) — followed up by reading both functions directly: both correctly
gated on `require_permission("apparatus.view", "apparatus.manage")`. Not a
finding; recorded so a future pass doesn't trust the raw tool output over the
source.

**Correction: `nfc_tags.py` has 5 routes, not 6.** Pass 1's header and body
both said 6; `grep -c "@router\."` and a full read of the file both show 5
(`list`, `register`, `update`, `delete`, `check-in`) and the file is
byte-identical to pass 1's merge, so this was a miscount from the start, not
a regression. Corrected in this doc's header above. **Correction:
`apparatus_service.py` has 16 `assert_in_org` call sites, not 17** — the "17"
figure traces back to app-review pass 4 (2026-08-09) and was repeated in AP-13
pass 1; `grep -c "assert_in_org("` on the unchanged file returns 16. Neither
miscount changes any conclusion — both undercounted claims ("6/6 gated",
"17 sites") remain true at the corrected number, and no site is missing
`assert_in_org` or a permission check. Recorded because a wrong count in a
security doc is exactly the kind of thing a later pass would otherwise
propagate rather than notice.

### AP-7 — LOW (defense-in-depth, not currently exploitable) — `NfcTagService._name_map` looked up display names with no org filter on the query itself — ✅ FIXED

**What:** `list_tags`, `register_tag`, and `update_tag` all resolve
`member_name`/`issued_by_name` for the response by calling a private helper,
`_name_map(user_ids)`, which ran `select(User.id, User.first_name,
User.last_name).where(User.id.in_(ids))` — no `organization_id` anywhere in
the query. The letter of CLAUDE.md Pitfall #14a ("every by-id/client-supplied-
id query must filter organization_id, or resolve through an already-org-scoped
parent") regardless of whether a caller currently exploits it — the same
class AP-6 (pass 1) fixed one file over, in `admin_hours_service.py`.

**Where:** `backend/app/services/nfc_tag_service.py:692` (`_name_map`,
pre-fix signature `_name_map(self, user_ids: set)`), called from `list_tags`
(:131), `register_tag` (:199), `update_tag` (:241).

**Why not currently exploitable:** every id ever passed to `_name_map` is
drawn from an `NfcTag` row's `user_id` / `issued_by` column, and every such
row is itself always org-consistent: `list_tags`'s own query already filters
`NfcTag.organization_id == organization_id` before the ids are collected;
`register_tag` builds the `tag` object in-line moments earlier with
`organization_id=str(organization_id)` (and its `user_id` is independently
`assert_in_org`-checked); `update_tag` fetches the row through `get_tag`,
which is itself org-scoped. `issued_by` is always `str(current_user.id)` —
the authenticated caller, who belongs to this org by construction of
`require_permission`. So no caller today can hand `_name_map` a foreign id.
That invariant lives in three different call sites rather than in the query
itself, which is exactly the kind of implicit cross-method dependency
Pitfall #14 exists to not rely on — the same reasoning AP-6 gave for the
identical shape in a sibling service.

**Impact:** latent, not live. The exposed fields are limited to
first/last name (`_to_dict` never surfaces anything else from this lookup),
so even a hypothetical future caller passing an unvalidated id would leak a
name, not a credential or contact detail — still a real cross-tenant PII
leak class to close on the query rather than continue to rely on three
call sites all staying disciplined forever.

**Fix:** `_name_map` now takes `organization_id` as a required first
parameter and filters `User.organization_id == str(organization_id)`
directly in the query, alongside the existing `User.id.in_(ids)`. All three
call sites updated to pass it. Behavior-neutral for every valid call (every
id passed in already belongs to the org, by the invariant above) — this
closes the gap on the query itself rather than continuing to depend on that
invariant holding across three unrelated call sites forever.

## Schema & migration notes

No schema changes this pass. No apparatus/NFC/EVOC migration landed since
pass 1.

## Guard tests added (pass 2)

- `test_nfc_tag_service.py::TestNameMapOrgScoping` (3 tests) —
  `test_name_map_query_is_org_scoped` asserts `"organization_id"` appears in
  the compiled statement's **`.whereclause`** specifically (matching the
  hollow-assertion lesson AP-6's own guard test learned on PR #1838 — a
  substring check against the whole statement would still pass here even
  with the filter removed, since `organization_id` isn't one of the selected
  columns, but matching the established pattern keeps the assertion
  meaningful if the selected columns ever change); the other two
  (`test_name_map_returns_names_for_in_org_ids`,
  `test_name_map_short_circuits_on_no_ids`) lock in behavior for the normal
  and empty-input paths. All three confirmed to fail against the pre-fix
  code via `git stash` (two with a `TypeError` on the changed signature, one
  on the missing `organization_id` in the `WHERE` clause) and pass against
  the fix.

## Completion gate (pass 2)

| Check                                                         | Result                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                 | ✅ 0 violations                                                               |
| `black --check app/ tests/ alembic/`                          | ✅ 1323 files unchanged (1 reformatted during the fix, then verified)         |
| `isort --check-only app/ tests/ alembic/`                     | ✅ clean (isort 8.0.1, matches CI's pin, already installed)                   |
| `python3 scripts/validate_migrations.py --strict`             | ✅ 389 revisions, single head, no schema change                               |
| `pytest tests/ -k "apparatus or nfc or evoc"`                 | ✅ 239 passed, 1 skipped (pre-existing optional-dependency skip)              |
| `pytest tests/` (full backend suite)                          | ✅ 9179 passed, 22 skipped (pre-existing Docker/no-MySQL/optional-dep skips)  |
| `tsc --noEmit`                                                | ✅ 0 errors                                                                   |
| `eslint .`                                                    | ✅ 0 errors, 10 pre-existing warnings (same set as SEC-00/feature 34's gates) |
| `vitest run src/routeIntegrity.test.ts src/modules/apparatus` | ✅ 40 passed (6 files)                                                        |

---

## Scope

Apparatus itself is well-audited: module-audit iteration 2 plus four
app-review Tier B passes (2026-08-06 through 2026-08-09) closed every FK
class this module had (AP-1 create-path, AP2-1 update-path read-leaks,
AP2-2 dangling-only FKs — all fixed, `assert_in_org` wired at 16 sites in
`apparatus_service.py`, corrected from "17" by pass 2's recount —
see the Pass 2 section above; the site count was wrong, not the coverage).
Re-verified rather than re-derived: FK validation still present at all 16
sites, 0 `# noqa: E712`, no free-`str`-to-enum write path.

`nfc_tags.py`/`nfc_tag_service.py` (member ID cards + check-in stations) is
genuinely new since any prior pass — added in three commits
(`63f4cc49` "Add NFC ID cards", then two of the feature's own review-fix
rounds, `e7d17770`/`9973c2ab`) with no rotation coverage until now. Read in
full. `driver_exception_service.py` (EVOC driving-requirement exceptions,
tied into scheduling eligibility) is likewise new and unaudited — read in
full given it's a sanctioned bypass of a safety control, the kind of
mechanism that warrants the most scrutiny in this module.

**Growth:** `apparatus.py` grew from 83 to 88 routes (all 5 new ones are the
driver-exception feature — list/list-approvers/request/review/revoke).

## Route inventory

88/88 `apparatus.py` routes carry auth. 87 via `require_permission`/
`require_all_permissions`; 1 bare `get_current_user`
(`list_driver_exception_approvers` — self-documented: any authenticated
member, returns only names/ranks, no contact details, scoped to the caller's
org). `nfc_tags.py`'s 5 routes (corrected from "6" by pass 2's recount — the
file has always had 5) are all `require_permission`-gated
(`members.manage_id_cards` for issue/list/update/delete, `members.check_in`
for the station endpoint) plus a server-side `require_nfc_id_cards` gate on
every route — the integration must be turned on for the org, checked on the
server rather than trusted from the frontend nav.

### Driver exceptions (new)

`request_driver_exception` requires `scheduling.assign`/`.manage`/
`apparatus.manage` (not a baseline grant — a member cannot request their own
exception). `review_driver_exception`/`revoke_driver_exception` require
`apparatus.approve_driver_exception` (chief-level by default). The service
layer (`driver_exception_service.py`) independently enforces separation of
duties via `assert_different_person` on **both** the requester and the
beneficiary — a chief cannot approve their own exception, and cannot approve
one requested by someone else _for_ the chief either. `review_exception`
settles a concurrent-approval race with a conditional `UPDATE ... WHERE
status = PENDING` (the same locking-decision shape as Pitfall #27, applied
to a status transition rather than a capacity count) rather than a
read-then-write. Validity window is mandatory and capped at 366 days from
both ends (start and span). All FK ids (`user_id`, `apparatus_id`)
org-validated via `assert_in_org`. No defect found — this is the
best-defended new feature reviewed in this rotation to date.

### NFC ID cards (new)

Card UIDs are never stored raw: `hash_tag_uid` SHA-256s the normalized UID
peppered with the installation's encryption salt; only a 4-character
`uid_preview` (for a human to eyeball "is this the right card") and the
hash are persisted. Every lookup (`resolve_tag`, `list_tags`, `get_tag`) is
`organization_id`-scoped. `check_in` never raises for a domain outcome
(unknown card, inactive card, inactive member) — it returns a typed status
the station renders, so a malformed tap can't take a kiosk down; a
non-existent target (shift/event/category id not found) still raises, since
that's a caller error, not a domain state. The three check-in targets
(shift, event, admin-hours) all resolve through org-scoped getters before
touching any record, and delegate the actual attendance mutation to each
target module's own existing service method (`SchedulingService.member_check_in`,
`EventService.self_check_in`, `AdminHoursService.clock_in`) rather than
reimplementing it. No defect found in the NFC-specific code.

## Verified good ✅

- **Auth coverage 88/88 (`apparatus.py`) + 6/6 (`nfc_tags.py`)**, enumerated
  above; the one bare-`get_current_user` route is self-scoped and
  low-sensitivity by design.
- **AP-1/AP2-1/AP2-2 (XC-1 FK classes) still closed** — `assert_in_org`
  present at all 17 previously-documented call sites.
- **No SQL injection, no PK-bypass** patterns anywhere in the three files.
- **NFC card UIDs are hashed, never stored raw** — verified the model has no
  plaintext UID column and every write path goes through `hash_tag_uid`.
- **Driver-exception separation of duties is real** — traced
  `assert_different_person` to `separation_of_duties.py`, the same shared
  helper finance/skills-testing/admin-hours approval paths use; not a
  reimplementation that could drift.
- **Lint:** flake8 clean.

## Findings

### AP-6 — LOW (defense-in-depth, not currently exploitable) — `clock_out_by_category` had no org filter on its own query — ✅ FIXED

**What:** `AdminHoursService.clock_out_by_category` selected the active
`AdminHoursEntry` by `category_id` + `user_id` + `status == ACTIVE` with no
`organization_id` filter on the query itself — the letter of CLAUDE.md
Pitfall #14a ("every by-id/client-supplied-id query must filter
organization_id, or resolve through an already-org-scoped parent") regardless
of whether either caller currently exploits it.
**Where:** `app/services/admin_hours_service.py:274` (reached via
`NfcTagService._check_in_admin_hours`, the code path this iteration is
reviewing, and directly by `admin_hours.py`'s own
`POST /clock-out-by-category/{category_id}` endpoint).
**Why not currently exploitable:** both callers pass `user_id=current_user.id`
(or the NFC-resolved card owner, itself org-validated) — never an
arbitrary member. An `AdminHoursEntry`'s `category_id` is always
org-consistent with the entry's own org, because `clock_in` validates the
category is in-org before creating the entry in the first place. So the
`user_id` scoping alone happens to make cross-org access unreachable today —
but that invariant lives in a different method (`clock_in`) than the one
being called, which is exactly the kind of implicit cross-method
dependency Pitfall #14 exists to not rely on.
**Fix:** added a required `organization_id` parameter, filtered directly on
`AdminHoursEntry.organization_id`, and updated both call sites
(`nfc_tag_service.py`, `admin_hours.py`) to pass it. Behavior-neutral for
every valid call (an entry that matches on category+user+status already
matches on org, by the invariant above) — this closes the gap on the query
itself rather than continuing to rely on `clock_in`'s enforcement holding
forever. `AdminHoursService.clock_out` (a sibling method with the same
shape, reached from `admin_hours.py`'s `/clock-out/{entry_id}`) has the
identical pattern and is equally non-exploitable today for the same
reason, but is out of scope for this iteration — it belongs to the Admin
Hours module (rotation feature 21), not Apparatus & NFC, and touching it
here would spread this PR into a module this rotation hasn't reached yet.
Noted for that iteration to pick up. Guard test:
`test_admin_hours_service.py::TestOrgScopedQueries::test_clock_out_by_category_query_is_org_scoped`.

## Schema & migration notes

No schema changes. `AdminHoursEntry.organization_id` is `nullable=False`
(pre-existing, unaffected by this fix — the fix only added a filter clause,
not a column).

## Guard tests added

- `test_admin_hours_service.py::TestOrgScopedQueries::test_clock_out_by_category_query_is_org_scoped`
  — asserts `organization_id` appears in the compiled **WHERE clause**
  specifically (`stmt.whereclause`), not the whole statement. **A Codex
  review caught that the first version of this test was hollow**: a
  substring check against `str(stmt)` passes regardless of the WHERE clause,
  because `select(AdminHoursEntry)` always lists `organization_id` in its
  SELECT columns as a plain model field — the test would have kept passing
  even with the fix fully reverted. Fixed to inspect `.whereclause`; verified
  by hand that it now fails against a reconstructed pre-fix query and passes
  against the actual fixed one. While fixing it, found and fixed the
  **identical hollow-assertion flaw already present** in this same test
  class's `test_get_active_session_query_is_org_scoped` (pre-dating this
  PR, not something Codex flagged directly — the same mechanism, same file,
  caught by inspection once the pattern was known). `_get_active_session`
  also does `select(AdminHoursEntry)`, so that test was equally hollow.
  `test_check_overlap_query_is_org_scoped` is unaffected — `_check_overlap`
  selects `func.count(AdminHoursEntry.id)`, not the whole model, so
  `organization_id` only appears there via the WHERE clause. Both fixed
  tests fail on AP-6 reintroduction, for real this time.

## Completion gate

| Check                                             | Result                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/`              | ✅ 1251 files unchanged                                          |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, no schema change                                 |
| `pytest tests/ -k "admin_hours or nfc"`           | ✅ 118 passed, 1 skipped (pre-existing optional-dependency skip) |
| `pytest tests/` (full backend suite)              | ✅ 8388 passed, 22 skipped (pre-existing Docker/no-MySQL skips)  |
| `tsc --noEmit` / `eslint .`                       | n/a — no frontend change                                         |
