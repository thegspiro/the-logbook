# Security Review 16 — Events & Requests

**Prefix:** `EV` · **Iteration:** 16 · **Reviewed:** 2026-08-26 (pass 1),
2026-09-17 (pass 6), 2026-10-06 (pass 7), 2026-10-15 (pass 8), 2026-10-19
(pass 9), 2026-10-23 (pass 10), 2026-10-26 (pass 11), 2026-10-29 (pass 12),
2026-11-02 (pass 13), 2026-11-08 (pass 14), 2026-11-20 (pass 15), 2026-11-25
(pass 16), 2026-11-29 (pass 17), 2026-12-03 (pass 18), 2026-12-05 (pass 19),
2026-12-12 (pass 20), 2026-12-24 (pass 21) ·
**PR:**
[#1848](https://github.com/thegspiro/the-logbook/pull/1848) (pass 1),
[#2630](https://github.com/thegspiro/the-logbook/pull/2630) (pass 6),
[#2972](https://github.com/thegspiro/the-logbook/pull/2972) (pass 7, 0
fixed, EV-26 confirmed fixed),
[#3294](https://github.com/thegspiro/the-logbook/pull/3294) (pass 8, 0
fixed),
[#3438](https://github.com/thegspiro/the-logbook/pull/3438) (pass 9, 0
fixed),
[#3625](https://github.com/thegspiro/the-logbook/pull/3625) (pass 10, 0
fixed),
[#3748](https://github.com/thegspiro/the-logbook/pull/3748) (pass 11, 0
fixed, 0 flagged — new public guest-link surface reviewed clean),
[#3841](https://github.com/thegspiro/the-logbook/pull/3841) (pass 12,
watchdog pickup, 0 fixed, 0 flagged — two authorization-widening commits
reviewed clean against all seven checklist dimensions),
[#3931](https://github.com/thegspiro/the-logbook/pull/3931) (pass 13,
watchdog pickup, 1 fixed — EV-30, cross-org file-retention gap on
attachment delete),
[#4119](https://github.com/thegspiro/the-logbook/pull/4119) (pass 14,
watchdog pickup, 0 fixed, 0 flagged — owner-decision batch work reviewed
clean),
[#4473](https://github.com/thegspiro/the-logbook/pull/4473) (pass 15,
watchdog pickup, 1 fixed — EV-31, a rank-only organizer silently skipped
the guest-headcount reminder),
[#4691](https://github.com/thegspiro/the-logbook/pull/4691) (pass 16, 0
fixed, 0 new findings — real delta: outreach-request feedback,
staff-entered requests, apparatus crew on a request, and a signup sheet on
an event with no request),
[#4778](https://github.com/thegspiro/the-logbook/pull/4778) (pass 17,
watchdog pickup, 0 fixed, 1 cross-referenced OPEN item, 0 new findings —
real delta: the outreach feedback reminder task, "Send reminders" actually
sending, and a batch of app-review B17 recurrence/waitlist correctness
fixes, all reviewed clean),
[#4883](https://github.com/thegspiro/the-logbook/pull/4883) (pass 18,
watchdog pickup, 0 fixed, 0 new findings — real delta:
outreach feedback follow-up tracking and its officers' list endpoint,
feedback-by-outreach-type reporting, the dietary-restrictions RSVP switch
and saved member needs, leave-aware RSVP/reminder suppression shared with
Training (`event_leave.py`, new), a locked attachment upload/delete
re-read, actor-attributed waiver voiding, CSV-import error-text
sanitization, and a juvenile-firesetter-cases route mounted under this
module's own `routes.tsx` but gated by its own permission and owned by a
different feature — all reviewed clean against the seven dimensions),
[#4965](https://github.com/thegspiro/the-logbook/pull/4965) (pass 19, 0
fixed, 1 new finding flagged — EV-32: the owner
decision that broadened who sees a member's dietary/accessibility RSVP
answers (#4896, resolved 2026-12-03) reasoned that the data "is encrypted,
health-adjacent text," which is true of the `users` profile mirror added in
the same change but not of the `event_rsvps` columns the broadened
visibility actually exposed — those remain plain `VARCHAR(500)`; a
`KNOWN_LIMITATIONS.md` correction added, no code changed),
[#5187](https://github.com/thegspiro/the-logbook/pull/5187) (pass 20, 3
fixed — EV-33: a carried-over finding from Feature 13/Apparatus & NFC's own
pass 28, which found `schedule_request` had no row
lock between reading a request's status and committing, so a double-
submitted PATCH could create two calendar events for one request; the same
unlocked shape was also found and fixed in `update_event_request_status`
and `postpone_request` — 0 new findings otherwise, EV-32 and EV2-10
re-verified still open),
this PR (pass 21, 0 fixed, 2 new findings flagged — EV-34, EV-35; EV-32
and EV2-10 re-verified now fixed by other work since pass 20)

**Backend:** `api/v1/endpoints/events.py` (75 routes, re-enumerated by AST
pass 21 — up from 74: `POST /settings/feedback-forms/starter`),
`api/v1/endpoints/event_requests.py` (33 routes, re-enumerated by AST pass
21 — up from 32: `PUT`/`DELETE /{request_id}/feedback/follow-up`
(marking/clearing a follow-up note; `PATCH` on the same path, to change its
text, already existed) — includes the
public outreach event-request intake pipeline and the public feedback
status-link routes),
`api/v1/endpoints/event_attendance_petitions.py` (7 routes, re-enumerated by
AST pass 19 — unchanged),
`api/public/event_guest.py` (4 routes, re-enumerated by AST pass 19 —
unchanged),
`services/event_service.py`,
`services/event_request_service.py`,
`services/event_attendance_petition_service.py`,
`services/event_organizer_service.py`,
`services/guest_check_in_service.py`,
`services/qr_check_in_analytics.py`,
`services/community_engagement_service.py` (added pass 15 — guest-headcount
and, added pass 16, outreach closeout),
`services/guest_headcount_reminder_service.py` (added pass 15, the
daily reminder task),
`services/outreach_feedback_service.py` (new, added pass 16 — the public
feedback form behind a request's status token),
`services/outreach_feedback_notice_service.py` (new, added pass 16 — tells
the coordinator a response arrived),
`services/outreach_calendar_service.py` (new, added pass 16 — the Outreach
Overview's calendar read),
`services/event_staffing_service.py` (new, added pass 16 — the signup
sheet shared between a request's event and one with no request),
`services/outreach_feedback_reminder_service.py` (new, added pass 17 —
the daily task reminding an outreach requester, once, to share feedback),
`services/event_leave.py` (new, added pass 18 — who is on leave for a
training session or business meeting, shared with Training; read in full,
see below),
`mcp/tools/events.py` (added pass 15 — MCP read tools over this
feature's own models/service),
`models/event.py`, `models/event_request.py`,
`core/event_audience.py` (new pass 21, 781 L — the restricted/private-meeting
audience filter: a session-wide `with_loader_criteria` applied to every ORM
read of `Event` and the Meeting/Minutes/Document rows linked to one, owner
decisions 2026-12-19; read in full, see below),
`services/event_audience_service.py` (new pass 21, 531 L — the write side:
validates and stores the audience, settles seats when a position changes
hands, refuses orphaning a restricted event's linked records; read in full),
`services/event_check_in_code.py` (new pass 21, 127 L — the rotating
self-check-in QR/NFC code closing EV2-10; read in full, see below).
**Out of scope, spot-checked for this feature's own call site only:**
`services/event_count_requirement_service.py`, `services/event_count_reminders.py`
and `utils/event_count_requirements.py` (new this window — a compliance
"minimum events attended" computation; its own two endpoints were retired
unused in the same window, `8eafc73e`, and the surviving service is called
only from Compliance's own `compliance_config.py`/`reports_service.py`
(Feature 20's declared files), not from anything this feature owns; read only
far enough to confirm it does not expose a restricted event's title outside
its audience — `CountedEvent.title` is masked through
`event_audience_service.hidden_event_ids`/`PRIVATE_MEETING_TITLE`, matching
the rest of the feature — not otherwise reviewed as this feature's own
surface),
`services/event_audience.py`'s cross-cutting reach into `models/meeting.py`,
`models/minute.py`, `models/attendance_waiver.py`, `models/document.py` and
`models/training.py`'s `CourseCohortClass` (read only as far as the
`with_loader_criteria` registrations in `core/event_audience.py` themselves,
not as those features' own endpoints/services — Meetings & minutes (Feature 24) and Documents & legal (Feature 10) have not yet reached this delta in
their own rotation as of this pass),
`services/youth_firesetter_service.py` (a juvenile-firesetter-cases module
new this window, with its own route mounted in this module's
`routes.tsx` — see below; its own endpoints/service are a different
feature's scope and not reviewed here beyond the one call made from
`community_engagement_service.py`'s dashboard aggregation, which is
org-scoped), `services/scheduled_tasks.py` (shared task runner, same
out-of-scope treatment as pass 17 — only this feature's own task
registrations were read), `services/sheet_waitlist_service.py` and
`api/v1/endpoints/scheduling.py`'s waitlist join/leave routes (new pass
20 — a signup-sheet waiting list, Scheduling/Feature 15's own declared
files since a sheet is modelled as a `Shift`; read only as far as needed
to verify the call sites `event_request_service.py`'s own new
`resolve_outreach_signup_role`/`resolve_outreach_waitlist_role` make into
them, not reviewed as this feature's own surface — see below),
`models/training.py`'s new `ShiftWaitlistEntry` model and migration
`99c298b044c6` (same reason, Scheduling's own table)
**Frontend:** `modules/events`, `pages/AttendanceRequestsPage.tsx`,
`pages/GuestCheckInPage.tsx` + `.test.tsx`, `components/GuestEmailSignIn.tsx`,
`pages/EventsPage.tsx`, `pages/EventDetailPage.tsx`,
`pages/EventCheckInMonitoringPage.tsx`, `pages/events-settings/`,
`components/event-form/` (added pass 15 — the `EventForm` refactor:
`EventComposer.tsx`, `EventFormView.tsx`, `sections/*.tsx`,
`useEventFormModel.ts`), `components/training-event/` (added pass 15 —
the Training-event creation wizard),
`components/event-detail/EventAttachmentsList.tsx` (added to the declared
list this pass — the attachment-upload/-delete UI it gained is a new entry
point into the already-reviewed, already-hardened `events.py` attachment
endpoints, not new backend surface),
`components/event-detail/EventAttendancePetitionPrompt.tsx`,
`components/event-detail/EventAttendancePetitionsCard.tsx`,
`components/event-detail/SessionAttendanceRequirements.tsx` (added pass
14 — new UI, but the route it calls,
`PUT /training-sessions/{id}/attendance-requirements`, is Training's own
file (`training_sessions.py`), gated `events.manage` and org-scoped; read
opportunistically, not claimed as this feature's own route count),
`components/event-detail/EventRSVPSection.tsx`,
`components/event-detail/EventRSVPModal.tsx`,
`components/settings/EventNeedsSettings.tsx`,
`utils/eventHelpers.ts`, `utils/csv.ts` (added to the declared list this
pass — the three commits since pass 18 touching the Attendance tab, the
Export CSV flow and `EventDetailPage.tsx`'s calendar/reminder links, all
read in full below)
**Migrations:** `b8236e29ec44` (repo-wide email-address encryption at rest,
touching `event_requests.contact_email` and
`event_external_attendees.email`/`.email_hash`) reviewed pass 12;
`e429ae62992e` (hash+encrypt `event_requests.status_token` at rest) and
`f4583df5025b` (clear reminder/validation markers a series save copied)
reviewed pass 14; `09f0171ccf5e` (events postponement columns),
`790a86084359` (events guest headcount column) and `73f64017f9e2` (guest
headcount reminder email template type) reviewed pass 15;
`7c3e9a51b2d4` (`event_requests.feedback_reminder_sent_at` +
`outreach_feedback_reminder` email-template-type widening) reviewed pass
17; `88464fe57186` (`event_request_feedback` follow-up columns) and
`35e2ddbe31ae` (`events`/`event_templates.ask_dietary_restrictions`,
`users.event_dietary_restrictions`/`.event_accessibility_needs`) reviewed
pass 18; `35e2ddbe31ae` re-read in full pass 19 for EV-32 (its own docstring
is the evidence the RSVP-table columns are deliberately left unencrypted)
— see below; `99c298b044c6` (`shift_waitlist_entries`, Scheduling's own
table) spot-checked pass 20, not claimed as this feature's own;
`447f2eb8d66f` (encrypts `event_rsvps.dietary_restrictions`/
`.accessibility_needs` at rest, closing EV-32) and `b44fd2e5aeb9`
(`events.is_restricted`/`.attendance_mode`/`.virtual_meeting_url` +
`event_audience_entries`), `4e54a410f5a1` (the same four columns on
`event_templates`) and `3b4d7b908908` (`minutes_publish_target` on both
tables) reviewed pass 21, all `create_all`-tolerant with a server default and
no backfill needed, per each one's own docstring (pitfalls #26/#35)

---

## Pass 21 (2026-12-24) — watchdog pickup, real delta is the restricted/private-meeting audience feature and the rotating self-check-in code; 0 fixed, 2 new findings flagged (EV-34, EV-35), EV-32 and EV2-10 re-verified now fixed by other work

### Step 0

A fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f
per_page=100`, filtered to `head.ref` starting with `claude/security-review-`,
returned zero results. `gh api repos/thegspiro/the-logbook/pulls/5791` showed
`merged: true` (pass 20's own docs-only PR, findings-only, row 15 already ✅
by its own commit) — per `PROGRESS.md`'s own rule, a docs-only merge is not a
recordable event, so nothing beyond clearing the Open PR row rides into this
pass's commit. Row 16 (Events & requests) was confirmed the next `⬜` row on
a freshly fetched `origin/main` and flipped to `🔄`.

### Scope

Baseline `b4ad2a103` (PR #5183's merge, pass 20's own head) to `c428347b`
(current `origin/main`). 1814 commits in the range. Real delta, confirmed
with `git log <baseline>..HEAD -- <file>` per declared file rather than
assumed from the commit count:

**Backend** — `event_service.py` (+2762/−305, `git diff --numstat`),
`core/event_audience.py` (new, +780), `services/event_audience_service.py`
(new, +530), `services/event_check_in_code.py` (new, +126),
`api/v1/endpoints/events.py` (+418/−147), `api/v1/endpoints/event_requests.py`
(+338/−44), `schemas/event.py` (+426/−40), `models/event.py` (+230/−5),
`event_organizer_service.py`, `event_staffing_service.py`,
`event_attendance_petition_service.py`, `event_leave.py`, `event_request_service.py`,
`public_events.py`, `mcp/tools/events.py`, `models/event_request.py`,
`schemas/event_request.py` all had real, non-trivial diffs — individually
confirmed, not assumed. `event_attendance_petitions.py` and
`api/public/event_guest.py` had zero diff.

**What produced the backend delta, read in full:**

- `3ce5610c`/`2107b8dc`/`6bf8ebed`/`f1372bcc` (#5478, #5513 — "Hide a
  restricted event from everyone outside its audience", "Close the review
  findings left open on restricted-audience events") and `5ac8a6f4` (#5788,
  "Let a private meeting choose where its final minutes publish") — the
  restricted/private-meeting feature: owner decisions of 2026-12-19. A new
  `is_restricted` flag on `Event`/`EventTemplate`, a new
  `event_audience_entries` table naming the audience by position or by named
  member add/remove, a session-wide `with_loader_criteria` filter
  (`core/event_audience.py`) applied to every ORM read of `Event` and
  everything linked to one (`Meeting`, `MeetingMinutes`, attendance waivers,
  training cohort classes, the event's attachment folder and its published
  minutes copy), and a write side (`event_audience_service.py`) that
  validates the audience is in-org (XC-1), refuses restricting an event with
  an open signup sheet or a linked applicant, refuses deleting (orphaning) a
  restricted event that still has linked records, settles a member's held
  seats when a position change moves them into or out of a private meeting's
  audience, and masks a restricted meeting's name on a member's own training
  record for everyone outside its audience. This is genuinely new,
  security-relevant surface neither this feature's own prior passes nor
  Feature 24 (Meetings & minutes, whose own tables it reaches into) have
  reviewed yet — AP-13's own pass 29 touched it only as an explicit
  out-of-scope observation on the apparatus-seat call site, not a review of
  the mechanism itself. Read in full; see Findings.
- `a75e738d9` through `112b6429b` (outreach signup waiting list, template
  starters, `schedule_request`'s row lock) — pass 20's own delta, unchanged
  since and not re-read line by line; re-verified only at the "Re-verified
  standing items" level below.
- `e4cca827`/`d6353356`/`8eafc73e` ("Retire the two unused event attendance
  requirement endpoints") — a compliance "minimum events attended" feature's
  own two endpoints removed as unused; the surviving
  `event_count_requirement_service.py`/`event_count_reminders.py` are called
  only from Compliance's own `compliance_config.py` (Feature 20's declared
  files). Out of scope as this feature's own surface; see the declared-files
  note above for what was checked instead (the restricted-title mask it
  reuses from `event_audience_service.py`).
- Owner decision 2026-12-16, built 2026-12-22 (#5587/#5597) — self check-in's
  rotating QR/NFC code (`event_check_in_code.py`) and capacity respect
  (`EventService.mark_present`), closing EV2-10 (see "Re-verified standing
  items" below).

**Frontend** — `modules/events` and the declared components/pages: real
diff, dominated by `AudienceSection.tsx` (new, the restricted-meeting audience
editor), `TemplateMeetingSection.tsx`/`TemplateEventSettings.tsx` (new, the
template-level equivalent), `MinutesPublishTargetField.tsx` (new),
`EventCodeScanner.tsx` (new, the rotating-code scan flow) and
`VolunteerSeatBoard.tsx`/`CrewMessageDialog.tsx` (apparatus-crew signup,
Feature 13's own call site into this feature's staffing API, already
reviewed there per AP-13 pass 29). Not independently re-derived line by
line: the frontend only ever reflects what the backend already decided
(CLAUDE.md pitfall #29), and this pass's own read confirmed no audience or
capacity computation duplicated client-side.

### Route inventory — re-enumerated by AST, not diffed

Walked every `@router.<method>(...)` decorator in the four declared endpoint
files with a Python AST script, reading each route's `Depends(...)` off the
function's own default arguments — not spot-checked:

| File                            | Routes | vs. pass 20                                                                                            |
| ------------------------------- | -----: | ------------------------------------------------------------------------------------------------------ |
| `events.py`                     |     75 | +1: `POST /settings/feedback-forms/starter`                                                            |
| `event_requests.py`             |     33 | +1: `PUT`/`DELETE /{request_id}/feedback/follow-up` (net +1; `PATCH` on the same path already existed) |
| `event_attendance_petitions.py` |      7 | unchanged                                                                                              |
| `api/public/event_guest.py`     |      4 | unchanged                                                                                              |
| **Total**                       |    119 | +2                                                                                                     |

Every one of the 119 carries `get_current_user` or a `require_permission`/
`require_all_permissions(...)` except the already-documented public set:
`GET /public-calendar`, `POST /event-requests/public`, the four
`/status/{token}...` routes, `GET /event-requests/types/labels`, and the
four `api/public/event_guest.py` routes (token-scoped). No route carries no
dependency at all. The two new routes this pass are each gated
`events.manage`.

### Re-verified standing items

- **EV-17, EV-20 through EV-26, EV-30, EV-31, EV-33 — still fixed,
  unregressed.** Zero diff on every file each fix lives in.
- **EV-32 (RSVP dietary/accessibility columns stored as plain text) — now
  FIXED, closing it.** Migration `447f2eb8d66f` makes
  `event_rsvps.dietary_restrictions`/`.accessibility_needs` `EncryptedText`
  (`models/event.py:678-683`, read directly, with a comment citing EV-32).
  Was still open at pass 20 (2026-12-12); the fix landed 2026-12-18, per
  `KNOWN_LIMITATIONS.md`'s own correction note.
- **EV2-10 (self check-in needed no presence, and made a "going" RSVP on a
  full event with no capacity check) — now FIXED, closing it.** Re-read
  `self_check_in` (`events.py:4446`) and `EventService.self_check_in`
  (`event_service.py:8490`) in full: check-in now requires a
  `check_in_pass` issued only after a scan of the rotating display code, an
  NFC event/room tag, or a card tap (`event_check_in_code.py`, HMAC-SHA256
  under a key derived from `SECRET_KEY`, constant-time compared via
  `text_equals`, bounded length, a 15-minute pass); `mark_present`
  (`event_service.py:414-456`) now takes a locking seat-count read under the
  event's row lock before admitting a check-in past a cap, recording
  `present_without_seat` rather than silently granting a seat the event does
  not have. Was still open at pass 20; the fix landed 2026-12-22 (#5587/
  #5597).
- **No new `.like()`/`.ilike()` without `escape=LIKE_ESCAPE_CHAR`.** The one
  new call site, `core/event_audience.py:408` (the restricted-event folder
  probe), passes `escape=LIKE_ESCAPE_CHAR` with a pattern built by
  `like_pattern()`. No other new call site in the 8+ changed backend files.
- **No new CSV export via bare `csv.writer`.** No new backend CSV writer in
  this delta.
- **No new `window.confirm`/`alert`/`prompt`.** `grep -rn
"window\.\(confirm\|alert\|prompt\)("` over the changed frontend files: 0
  hits.
- **No new JSON-column shallow-copy mutation (pitfall #12).** No
  `dict(obj.json_column)` pattern in the changed files; the new
  `event_templates.audience_position_ids` JSON column is always replaced
  wholesale via `pop_audience`/`EventAudienceService.replace`, never mutated
  in place.
- **No new f-string-plus-arguments log call (pitfall #33).** `grep -n
'logger\.\(info\|warning\|error\|exception\|debug\)(f"'` over the new
  files: 0 hits.
- **A new chat/webhook announcement correctly excludes a restricted
  event.** `_announce_new_event` (`events.py:1038-1053`) returns before
  fanning out to Slack/Discord/Teams/webhooks when `event.is_restricted`,
  with a comment naming why ("a channel is read by the whole department").
  Verified by direct read, not assumed from the commit message.
- **The audience's own write path is tenant-isolated and signup/applicant
  -safe.** `EventAudienceService.validate` (`event_audience_service.py:116`)
  calls `assert_all_in_org` on every position and member id named in a
  request before any row is written (XC-1); `refuse_open_signups`/
  `refuse_applicant_links`/`refuse_orphaning` each take a locking read
  under the relevant row's own lock before refusing (pitfall #27), not a
  stale snapshot.
- **The migration chain is create_all-tolerant with no backfill needed.**
  `b44fd2e5aeb9`, `4e54a410f5a1` and `3b4d7b908908` each check column/table
  existence first and add a server default; every existing row is
  unrestricted, which is exactly what the default gives it, so no backfill
  step was needed or skipped.

### Findings (pass 21)

#### EV-34 — MED — The event detail response includes the restricted-meeting audience's full membership — by position, and every individually named addition and removal — to any member who can see the event, not only its organizer or an events.manage holder — ✅ FIXED 2026-12-27

**Fixed 2026-12-27:** `_build_event_response` takes the viewer and fills the
three lists only when `can_manage_organizers` holds (organizer, alternate or
`events.manage`). Covered by `tests/test_restricted_event_audience.py`.

**What:** `GET /{event_id}` is gated only on `get_current_user` (no
permission check beyond the session-wide audience filter already deciding
whether the event loads at all). `_build_event_response`
(`events.py:570-687`) unconditionally includes
`audience_position_ids`/`audience_added_member_ids`/
`audience_removed_member_ids` (`events.py:684-686`, sourced from
`audience_fields(event)` at `event_audience.py:480-499`) in every
`EventResponse`, with no gate comparable to the one `_attachments_for`
(`events.py:545-558`) already applies to `file_path` for exactly this kind
of admin-only field. The list endpoint (`EventListItem`/`_to_list_item`,
`events.py:877-926`) carries no audience fields at all, so the leak is
confined to the single-event detail response.

**Where:** `backend/app/api/v1/endpoints/events.py:570-687` (response
builder), `:1948-1979` (`get_event` handler, no permission dependency beyond
`get_current_user`); `backend/app/core/event_audience.py:480-499`
(`audience_fields`).

**Failure scenario:** a chief restricts a disciplinary or personnel meeting
to the department's officers (a `position` audience entry) and explicitly
removes one specific officer from it by name (a `member_removed` entry,
naming exactly who was singled out). Every _other_ officer in the audience
— none of whom holds `events.manage` or organizes the meeting — opens the
event's detail page (or simply calls `GET /events/{id}` directly) and
receives `audience_removed_member_ids` containing that officer's user id in
the plain JSON response, fully readable from the browser's network tab even
though no screen renders it (`grep` over `frontend/src/pages/EventDetailPage.tsx`
finds no render of these three fields — confirmed by direct read, not
assumed). The whole point of the feature, per its own module docstring, is
that only an events.manage holder or the organizer should know who is and
is not in a private meeting's audience; every named audience member
currently also gets that list.

**Impact:** MED. Confined to people already inside the restricted event's
audience (the session-wide filter still blocks a fully uninvited member
from loading the row at all), but within that population it discloses
exactly the kind of personnel decision — who was deliberately excluded from
a sensitive meeting, by name — the restriction feature exists to keep
confidential from anyone but the organizer/managers.

**Fix:** not applied — this is a response-shape decision, not a
mechanical bug, and the right scope (organizer + events.manage only, like
`_attachments_for`'s `file_path` gate; or position-holders may see the
position list but never the named add/remove lists; or something else the
owner decides) is a product call. Options for whoever builds it: mirror
`_attachments_for`'s pattern — `audience.get(...) if _may_edit_event(event,
current_user) else []` — in `_build_event_response`, or split
`audience_fields` into a manager-only superset and a position-only subset.

#### EV-35 — MED — A restricted event's title is stored in plain text in the audit log, readable by any `audit.view` holder regardless of whether they hold `events.manage` or sit in the event's audience — ✅ FIXED 2026-12-27

**Fixed 2026-12-27:** event, meeting and minutes entries store
`audit_title(...)`, which is "Private meeting" for a restricted event and
anything linked to one. `tests/test_audit_titles_masked.py` fails on a new
entry that stores a raw title. Entries already written keep theirs.

**What:** every `log_audit_event()` call this feature makes for
`event_created`, `event_published`, `event_updated`, `event_duplicated` and
`event_attendance_reopened` (and, by the same pattern, several more of the
~20 `event_*` audit types in `events.py`) stores the literal
`event.title`/`new_event.title` in `event_data`, with no check for
`event.is_restricted` and no use of `event_audience.booking_title()` — the
helper this same feature already built and uses for room-conflict messages
specifically to mask a restricted event's name
(`event_audience.py:506-519`, `"A viewer who is not an event manager sees
'Private meeting' for every restricted event"`). `GET /audit-logs`
(`audit_logs.py:80`, `"event_data": entry.event_data or {}`) serializes
`event_data` verbatim to any caller holding `audit.view` — a permission
distinct from `events.manage`, seeded onto many officer-rank positions
(`20260901_1320_f7b3c8d2e569_restore_seeded_position_grants.py`) that need
not include either `events.manage` or membership in a given private
meeting's audience.

**Where:** `backend/app/api/v1/endpoints/events.py:1159`
(`event_created`), `:1217` (`event_published`), `:2266` (`event_updated`),
`:2469` (`event_duplicated`), `:4181` (`event_attendance_reopened`) — each a
representative instance of the same pattern repeated across the file's
~20 `log_audit_event` calls; `backend/app/api/v1/endpoints/audit_logs.py:80`
(unconditional `event_data` serialization).

**Failure scenario:** an officer holds `audit.view` (for general
oversight/compliance reasons) but not `events.manage`, and is not in the
audience of a restricted "Internal Affairs — Member X" meeting. They open
Audit Logs, filter to `event_category=events`, and read the meeting's real
title in the `event_created`/`event_updated` entry's `event_data.title` —
exactly the string the rest of this feature goes out of its way to
replace with `"Private meeting"` everywhere else a non-audience reader
could see it (room-conflict messages, chat/webhook announcements, masked
training records).

**Impact:** MED. Requires `audit.view` without `events.manage` and without
audience membership — a real but narrower population than "any member";
the department's own seeded grants put `audit.view` on several officer
ranks independently of `events.manage`, so it is not a hypothetical
combination.

**Fix:** not applied — audit logs are generally expected to stay verbatim
for compliance/forensic reasons, so "mask it the way the UI does" is not an
obviously-correct default without an owner decision on whether a private
meeting's title is a fact worth keeping out of the audit trail at the cost
of a less legible log, versus restricting `audit.view` of `event_category=
events` entries to events.manage holders, versus leaving it as is on the
theory that `audit.view` is itself a privileged, rarely-granted permission.
Flagged rather than fixed.

### Schema & migration notes (pass 21)

Four migrations in this delta touch declared tables, all reviewed above
under "Re-verified standing items": `b44fd2e5aeb9`, `4e54a410f5a1` and
`3b4d7b908908` (the restricted-audience columns/table) and `447f2eb8d66f`
(EV-32's encryption fix, Feature 9/Medical screening's own
`EncryptedText` type reused here, not a new mechanism). No other migration
in this delta touches an Events/outreach/petition table.

### Completion gate (pass 21)

| Check                                                                                                                                                                                                            | Result                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1, installed explicitly)                                                                                                                                            | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1, installed explicitly)                                                                                                                                   | ✅ 4437 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2, installed explicitly)                                                                                                                                | ✅ 0 violations                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                | ✅ single head `3b4d7b908908`, 962 revisions                   |
| Scoped backend tests (`-k "event or outreach_feedback or event_guest or event_leave or event_attendance_petition or audience"`)                                                                                  | ✅ 3821 passed, 1 pre-existing env-only skip (`py_vapid`)      |
| `test_capacity_locking.py` + `test_org_scoping_ratchet.py` + `test_endpoint_auth_coverage.py` + `test_like_escaping.py` + `test_log_call_shape.py` + `test_csv_writer_sweep.py` + `test_account_status_gates.py` | ✅ 130 passed                                                  |
| `npm ci` (repo root — worktree had no `node_modules`)                                                                                                                                                            | ✅ 686 packages installed                                      |
| `npm run typecheck`                                                                                                                                                                                              | ✅ 0 errors                                                    |
| `npm run lint` (max-warnings 10)                                                                                                                                                                                 | ✅ 0 errors, 6 pre-existing warnings (unrelated files), exit 0 |

Both findings this pass are FLAGGED, not FIXED, so no code changed and
nothing in the gate above was at risk of a regression this pass introduced;
it was run in full regardless, per CLAUDE.md's own rule that a passing gate
is reported, not assumed. `requirements.txt` pins `flake8==7.5.0`/
`black==26.12.0` while `ci.yml`'s Backend Lint job installs
`flake8==7.4.1`/`black==26.10.1` explicitly, a pre-existing drift between the
two (not introduced this pass, not re-litigated here) — the CI-pinned
versions were installed explicitly for this gate, matching pass 20's own
practice.

---

## Pass 20 (2026-12-12) — real delta (outreach signup waiting list, recruitment events can open a sheet, follow-up note editing, the status page now rate-limited), 3 fixed (EV-33, a carried-over duplicate-calendar-event race on `schedule_request` and two sibling routes), 0 new findings, EV-32 and EV2-10 re-verified still open

### Step 0

A fresh `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f
per_page=100`, filtered to `head.ref` starting with `claude/security-review-`,
returned zero results, confirming PR #4965 (pass 19) had merged and no
security-review PR is open. Row 16 (Events & requests) was confirmed the
next `⬜` row on a freshly fetched `origin/main` and flipped to `🔄`.

### Carry-over from Feature 13 (Apparatus & NFC)'s own pass 28

That pass, while tracing a new crew-carry-over caller into
`event_requests.py`, flagged (as an explicit out-of-scope observation, not
an AP finding) that `schedule_request` read the request's status, checked
the transition was legal, and only committed once at the end, with no row
lock anywhere in between — so a double-submitted PATCH (a double-click, or
a client retrying a request that timed out after it was processed) could
have both submissions pass the transition check before either committed,
each then creating its own calendar `Event`: two calendar entries for one
request, the second commit's `event_id` winning the request's own column
and the first's event never linked to anything.

Checked against the current code (not assumed from the AP-13 write-up):
real, confirmed below as **EV-33**, and distinct from two other,
already-tracked defects in the same function: app-review's `EV2-66`
(`schedule_request`'s _move_ branch committing before the crew copy and
staffing-sheet sync ran, stranding a request as "scheduled" with no
calendar link on a later failure — about commit ordering, not locking;
directly confirmed fixed by this pass's own read of `event_requests.py`,
which now passes `defer_commit=True` into `create_event` and commits once
at the end of the handler, matching what `e611c66ff`'s commit message
describes doing) and `EV-26` (the room-double-booking lock on
`LocationService.check_overlapping_events`, a different row entirely).
Fixed this pass; see Findings.

### Scope

Baseline `531816b94` (PR #4965's merge, pass 19's own head) to `b4ad2a103`
(current `origin/main`, PR #5183's merge). 1645 commits in the range (the
near-zero-backend-delta streak pass 19 reported ends here) — confirmed
with an actual `git diff --stat` against every declared file individually,
not assumed from the commit count, consistent with this feature's own
pattern of real deltas at passes 16, 18 and 19.

**Backend, real diff — 8 of the declared files** (+1455/−258 total, exact
`git diff --numstat`): `event_requests.py` (+229/−17), `events.py`
(+336/−10), `models/event.py` (+9/−0, one new JSON column),
`event_request_service.py` (+156/−44), `event_service.py` (+427/−157),
`event_staffing_service.py` (+238/−21),
`outreach_feedback_notice_service.py` (+11/−1),
`outreach_feedback_service.py` (+49/−8). Every other declared backend file
(`event_attendance_petitions.py`,
`api/public/event_guest.py`, `event_attendance_petition_service.py`,
`event_organizer_service.py`, `guest_check_in_service.py`,
`qr_check_in_analytics.py`, `community_engagement_service.py`,
`guest_headcount_reminder_service.py`, `outreach_calendar_service.py`,
`outreach_feedback_reminder_service.py`, `event_leave.py`,
`mcp/tools/events.py`, `models/event_request.py`) has **zero** diff in this
range, confirmed one file at a time with `git log <baseline>..HEAD -- <file>`
rather than trusted from a whole-repo commit count.

**Frontend, real diff — 34 files** (+1643/−666), already given a full
pass-9 review by app-review B17 (2026-12-11, 5 fixed, 2 flagged — `EV2-60`
through `EV2-69`): the dietary/accessibility-needs follow-up, the TBD
re-schedule crew carry-over's own UI, outreach-sheet notice wording, the
public-calendar/website privacy fix, check-out display, the grouped RSVP
count, the RSVP form's saved-answer handling, and HEIC conversion on
upload. Not re-derived here; see "Re-verified from app-review" below for
what this pass independently re-checked against the seven dimensions
rather than took on faith.

**What produced the backend delta, read in full:**

- `a75e738d9` ("Outreach manager can assign shifts; recruitment events can
  open a signup sheet") — `STAFFABLE_EVENT_TYPES`
  (`dashboard_widget_service.py`, `[*PUBLIC_EVENT_TYPES,
EventType.RECRUITMENT.value]`) and `can_open_signup_sheet` (org-scoped:
  `is_outreach_event` or a direct `Event.id == ..., Event.organization_id
== ...` lookup for Recruitment) become the one gate every signup-sheet
  path reads, replacing the narrower `is_outreach_event`-only check. A
  separate, Scheduling-owned migration (`e14ad4643db8`) grants
  `scheduling.assign` to the Outreach Manager position — read only as the
  caller of this feature's own `event_staffing_service.py`, not re-reviewed
  as Scheduling's own grant migration.
- `db83adec9`/`cd5d80e76`/`012b44c22`/`5068a21fc` ("outreach templates
  carry the signup sheet, with starters to add") — `EventTemplate.staffing_roles`
  (new JSON column, canonical shape per pitfall #20, settled by
  `_settle_template_staffing`/`_settle_planned_staffing`), the two new
  `GET /templates/starters` / `POST /templates/starters/{starter_key}`
  routes, and `_lock_event`/`_withdraw_duplicate_sheet` closing a
  double-open race in `open_event_staffing` (two organizers, or Publish
  racing a manual open, both finding no link yet — the second's sheet is
  withdrawn, not left stranded).
- `ef34d3798`/`0a03b769e`/`4493316d7` ("a full volunteer signup sheet has a
  waiting list" + 5 review findings on it) — `resolve_outreach_signup_role`/
  `resolve_outreach_waitlist_role` (`event_request_service.py`, this
  feature's own declared file) share `_lock_sheet_roles`/`_role_seats_taken`/
  `_role_has_waiters`, every one org-scoped and a locking read
  (`.with_for_update()`), so signing up and waiting for a role agree about
  what "full" means under the same lock. The waiting list's own storage and
  seating (`sheet_waitlist_service.py`, `models/training.py`'s
  `ShiftWaitlistEntry`, `scheduling.py`'s join/leave routes) are Scheduling's
  own declared files (a sheet is modelled as a `Shift`) and not re-reviewed
  as this feature's surface — read only as far as confirming the call
  sites this feature's own functions make into them are org-scoped and
  locked, which they are.
- `e611c66ff`/`445b663b2` ("save a re-scheduled request in one commit, and
  copy its crew only with the crew permission") — already covered by
  Feature 13/AP-13's own pass 28 review of the `carry_over_plan` caller;
  the `defer_commit` fix on `create_event`'s commit ordering is also what
  closes app-review's own `EV2-66` (confirmed above).
- `1ff82ace9`/`65bee3da4`/`f8734c79b` ("rate limit the public request
  status page per address") — `GET /event-requests/status/{token}`
  (`check_request_status`) gains `_rate_limit_status_address` (30/min/
  address, counted before the database read) and separate hit/miss
  counters so a guesser's 404s spend their own allowance apart from a real
  link's reloads. This was `EV2-43`/module-audit `EV-7`'s long-standing
  "still accepted" residual ("`check_request_status` has no IP throttle");
  **re-verified fixed**, not a new finding of this pass — the fix landed
  and was tested (`test_event_request_status_rate_limit.py`, red before)
  within this delta, three commits before this review ran.
- `600c24f1a`/`80d44f75c`/`9e8663060`/`112b6429b` (event-requests follow-up:
  grouped RSVP counts, the feedback list's 500-row limit no longer dropping
  an open low rating, editable follow-up notes) — `change_follow_up_note`
  (new, `outreach_feedback_service.py`) org-scopes through `_feedback_in_org`
  with `lock=True`, and the new `PATCH /{request_id}/feedback/follow-up`
  route is `events.manage`-gated; the feedback list's new ordering
  (`low_rating_clause`, a SQL mirror of the existing `is_low_rating`) moves
  the sort into the query specifically so `LIST_LIMIT` cannot cut an open
  low rating behind newer resolved ones — read in full, correct.
- `9fdbbe8d4`/`3d5d50597`/`5ee7caf9e`/`07625f1c3` and
  `apply_saved_needs_to_upcoming_rsvps`/`clear_expired_rsvp_needs`/
  `_withdraw_excuse_requests` (`event_service.py`, new) — the owner
  decisions of 2026-12-05/07 already named in `KNOWN_LIMITATIONS.md`'s
  EV-32 write-up. All three filter `organization_id` and (where
  per-member) `user_id`; `clear_expired_rsvp_needs` is explicitly
  documented and behaviourally idempotent ("safe to run twice: a cleared
  row no longer matches"); `_withdraw_excuse_requests` logs an id, never
  the free-text reason, per pitfall #33.

### Route inventory — re-enumerated by AST, not diffed

Walked every `@router.<method>(...)` decorator in the four declared
endpoint files with a Python AST script (not `grep`, so a stacked second
decorator cannot hide a route), reading each route's `Depends(...)` off the
function's own default arguments:

| File                            | Routes | vs. pass 19                                                                                                     |
| ------------------------------- | -----: | --------------------------------------------------------------------------------------------------------------- |
| `events.py`                     |     74 | +3: `POST /{event_id}/rsvps/export-record`, `GET /templates/starters`, `POST /templates/starters/{starter_key}` |
| `event_requests.py`             |     32 | +1: `PATCH /{request_id}/feedback/follow-up`                                                                    |
| `event_attendance_petitions.py` |      7 | unchanged                                                                                                       |
| `api/public/event_guest.py`     |      4 | unchanged                                                                                                       |
| **Total**                       |    117 | +4                                                                                                              |

Every one of the 117 carries `get_current_user` or a `require_permission(...)`
except the already-documented public set: `GET /public-calendar` (rate
limited), `POST /event-requests/public` (rate limit, then CAPTCHA), the
four `/status/{token}...` routes (now all rate-limited — see above), `GET
/event-requests/types/labels`, and the four `api/public/event_guest.py`
routes (token-scoped, `get_db`-only by design). No route carries no
dependency at all. The two new `events.py` routes and the one new
`event_requests.py` route above are each gated `events.manage`; none
widens an existing gate.

### Re-verified standing items

- **EV-17, EV-20, EV-21, EV-22, EV-23, EV-24, EV-26, EV-30, EV-31 — still
  fixed, unregressed.** Zero diff on every file each fix lives in.
- **EV2-10 (self check-in needs no presence / bypasses capacity) — still
  OPEN, unchanged.** Re-read `self_check_in` (`events.py`) and
  `EventService.self_check_in` (`event_service.py:6378`) in full this
  pass: no capacity/`max_attendees`/`waitlist` reference anywhere in the
  function body (`grep -n "max_attendees\|capacity\|waitlist"` over the
  function returns nothing). Still pending the owner decision recorded in
  `KNOWN_LIMITATIONS.md`.
- **EV-32 — still OPEN, unchanged.** `event_rsvps.dietary_restrictions`/
  `.accessibility_needs` (`models/event.py:508-513`) are still plain
  `String(500)`, confirmed by direct read; no migration in this delta
  touches either column (`git log <baseline>..HEAD -- backend/alembic/versions`
  has 2 commits in range, neither's files mention `event`, `rsvp` or
  `dietary`). `KNOWN_LIMITATIONS.md`'s correction paragraph re-read, still
  accurate.
- **No new `.like()`/`.ilike()` without `escape=LIKE_ESCAPE_CHAR`.** No new
  call site in the diff (`grep -n "\.ilike(\|\.like("` over the 8 changed
  backend files, every hit pre-existing and unchanged).
- **No new CSV export via bare `csv.writer`.** No new backend CSV writer;
  the frontend's `buildCsv()`/`escapeCsvCell` (`utils/csv.ts`, unchanged)
  remain the only export path, confirmed zero diff on that file this pass.
- **No new `window.confirm`/`alert`/`prompt`.** `grep -rn
"window\.\(confirm\|alert\|prompt\)("` over the 34 changed frontend
  files: 0 hits.

### Re-verified from app-review (not re-derived)

App-review B17's own pass 9 (2026-12-11, `docs/app-review/events.md`)
already reviewed the full frontend delta and 8 of this pass's own backend
files end to end with its own 13-finding sweep (`EV2-60`–`EV2-69`, 5 fixed,
2 flagged, 3 left open/noted). Rather than re-walk the same diff a second
time line by line, this pass took its "Verified good" claims as read
(profile sync, retention, export record audit gating, grouped list counts,
crew carry-over, outreach privacy, sheet notice ordering, route inventory)
and instead applied the seven `CHECKLIST.md` dimensions directly against
the current code for the specific angles this task called out — tenant
isolation on every by-id query, locking on every capacity-shaped read, and
the carried-over `schedule_request` concern — rather than reproducing
app-review's own pass. Its three still-open items (`EV2-64` idempotency
key on public submission, `EV2-67` the iCal feed's outreach title/address,
`EV2-68` `/public-calendar` answering for a deactivated org, `EV2-69` the
attendance-CSV count racing the roster) are owner/product decisions
already recorded in that file and `KNOWN_LIMITATIONS.md`; not duplicated
here.

### Verified good ✅ (pass 20)

- **All 117 routes carry an auth dependency or are one of the
  already-documented public/token-scoped ones**, re-walked by AST this
  pass (Route inventory above), not diffed alone.
- **Every by-id query in the 8 changed backend files filters
  `organization_id`, or resolves through an already-org-scoped parent
  first** — traced individually above for `can_open_signup_sheet`,
  `_settle_template_staffing`/`_settle_planned_staffing`,
  `resolve_outreach_signup_role`/`resolve_outreach_waitlist_role`,
  `change_follow_up_note`/`_feedback_in_org`, `_withdraw_excuse_requests`,
  `apply_saved_needs_to_upcoming_rsvps`, `clear_expired_rsvp_needs`,
  `list_event_template_starters`/`add_event_template_starter`, and
  `check_request_status`'s new rate-limit guards.
- **Every new capacity-shaped read is a locking read under an owner lock**
  — `_lock_sheet_roles` (the owner row: the request or, for a
  no-request sheet, the event), `_role_seats_taken`, `_role_has_waiters`,
  all `.with_for_update()`, matching the existing `test_capacity_locking.py`
  sweep's shape (which already covers these new sites — re-run below).
- **No log call combines an f-string with logger arguments** in the 8
  changed files (pitfall #33); `_withdraw_excuse_requests`'s
  `logger.exception` and `_withdraw_duplicate_sheet`'s `logger.warning`
  both pass values as arguments and log ids, not free text.
- **No new PII endpoint needs an `UNCACHEABLE_PREFIXES` entry.** The two
  frontend `apiCache.ts` additions this delta
  (`/training/skills-testing/candidates`, `/analytics/metrics`) are
  Training/Reports scope, confirmed by reading both comments; nothing
  under `/events` or `/event-requests` was added or removed from the list,
  and the waiting-list board data rides the same already-reviewed
  `/events/{id}/staffing` response shape the seat board already returned.

### Findings (pass 20)

#### EV-33 — MED (availability/correctness, CLAUDE.md pitfall #36) — `schedule_request` had no row lock between reading a request's status and committing, letting a double-submitted PATCH create two calendar events for one request — ✅ FIXED

**What:** `schedule_request` (`event_requests.py`) read the `EventRequest`
row with a plain, non-locking `SELECT`, checked
`VALID_TRANSITIONS.get(event_request.status, [])` for whether `SCHEDULED`
was a legal next status, mutated the in-memory object, optionally called
`EventService.create_event(..., defer_commit=True)` to build a calendar
`Event`, and committed once at the very end. Nothing between the read and
the commit took a lock on the request row. `update_event_request_status`
and `postpone_request` had the identical shape: read, check a transition
against `VALID_TRANSITIONS`, mutate, commit, no lock.

Under InnoDB's default REPEATABLE READ, two concurrent submissions of the
same PATCH both execute their own unlocked `SELECT` before either commits,
both read the same pre-transition `status`, and both pass the transition
check — `schedule_request`'s own `_load_request_for_staffing(...,
for_update=True)` helper, defined 700 lines below in the same file for the
sheet-opening race, is the file's own precedent for exactly this fix and
was never carried to the three routes above it.

**Where:** `backend/app/api/v1/endpoints/event_requests.py` —
`schedule_request` (the initial `select(EventRequest)...` before this
pass's fix), `update_event_request_status`, `postpone_request`.

**Failure scenario:** a coordinator double-clicks **Schedule** (or a
client retries a PATCH that timed out after the server had already
processed it — CLAUDE.md pitfall #36's "at least once" case). Both
requests read the request as `IN_PROGRESS`, both pass the transition
check, and both reach the `create_calendar_event` branch: each builds its
own `EventCreate` and calls `create_event(..., defer_commit=True)`,
producing two distinct `Event` rows. Both requests then set
`event_request.event_id` in their own in-memory copy and commit; the
later commit's `UPDATE` wins the column (plain assignment, not a
compare-and-swap), so the request ends up pointing at one of the two
events while the other is a phantom entry on the department's calendar —
on the schedule, in the public calendar and iCal feed, with nothing
linking back to the request that created it and nothing to clean it up.
`update_event_request_status`/`postpone_request` have the weaker version
of the same race: two submissions of the same status change both pass the
transition check and each writes its own notes/assignee/decline reason
over the other's, and `postpone_request`'s crew-conflict check
(`_crew_move_conflicts`) and staffing-sheet sync could each run twice
against a still-pre-transition snapshot.

**Impact:** LOW/MED. No tenant-isolation or authorization boundary is
crossed — every query in the function was already correctly org-scoped —
and the actor who can trigger it already holds `events.manage`, so this is
a data-correctness/availability defect (a duplicated calendar entry, or a
notes/assignee field lost to a race), not a security exposure. For a fire
department's outreach calendar, though, a phantom event is the kind of
defect that is only found when a crew shows up to an event that was
actually moved or cancelled.

**Fix:** added `.with_for_update()` to the initial `SELECT` in all three
routes. Under the lock, the second of two concurrent submissions blocks
until the first commits, then re-reads the now-current (already
transitioned) row via its own locking read — not the stale pre-commit
snapshot it would otherwise still be holding — and its own
`VALID_TRANSITIONS` check rejects it with the same 400 a sequential second
call already gets (`SCHEDULED`/`POSTPONED`/etc. are not in their own
transition's allowed-target list), rather than racing a second write
through. This changes no success-path behavior: a lock that is never
contended is invisible to a sequential caller.

**Guard test:** `backend/tests/test_event_request_schedule_race.py`
(new) — a source-level `TestTheLocksAreDeclared` (fast, no database,
asserts the `.with_for_update()` sits between each function's own
`select(EventRequest)` and its `VALID_TRANSITIONS` check) plus a
DB-backed `TestConcurrentScheduleSubmissionsCannotBothCreateAnEvent`,
following the same two-phase technique as
`test_emergency_contact_name_race.py`: one real session takes the lock and
performs a real transition (there is no seam to pause
`schedule_request` itself between its own locking read and its commit),
the real `schedule_request` endpoint function is run as a second,
independent session and observed to block on the first's lock, and once
the first commits, the second is asserted to raise `HTTPException(400)`
and to have created zero `Event` rows. All 4 tests were run against the
pre-fix code and failed (3 on the source-level assertion, the DB-backed
one with an unhandled `IntegrityError` from `create_event` reaching a
fake, non-existent `created_by` user — the race proceeding unobstructed,
exactly as the unfixed code would let it); all 4 pass with the fix applied
(CLAUDE.md pitfall #37).

## Schema & migration notes (pass 20)

One migration in this delta touches a declared table:
`097ac272f0b8` ("Event templates: add staffing roles") adds
`event_templates.staffing_roles` (`JSON`, `nullable=True`, no default).
Read in full: it is `create_all`-tolerant (checks the table exists before
adding the column, pitfall #26), adds no backfill because `NULL` is
itself the canonical "this template plans no sheet" value every existing
row already means, and its own docstring states the downgrade's
irreversibility (dropping the column loses roles saved on templates;
events already created from one are unaffected, since their own roles
live in `events.staffing_roles`). The column is settled to one canonical
shape on every write by `_settle_planned_staffing`/`_settle_template_staffing`
(pitfall #20), not just on this one. No other migration in this delta
touches an Events/outreach/petition table.

## Completion gate (pass 20)

| Check                                                                                                                                         | Result                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                               | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1 — `python3 -m black`, the bare `black` on PATH resolves a stray 26.5.1)               | ✅ 3871 files unchanged (after formatting the 1 new test file) |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                   | ✅ 0 violations                                                |
| `python3 scripts/validate_migrations.py --strict`                                                                                             | ✅ single head `99c298b044c6`, 889 revisions                   |
| `python3 scripts/generate_schema_docs.py --check`                                                                                             | ✅ `DATABASE_SCHEMA.md` is up to date                          |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                             | ✅ 355 routes, 0 errors, 0 warnings                            |
| Scoped backend tests (`-k "event or outreach_feedback or event_guest or event_leave or event_attendance_petition"`, `DB_NAME=intranet_test`)  | ✅ 2825 passed, 1 pre-existing env-only skip (`py_vapid`)      |
| `test_capacity_locking.py` + `test_org_scoping_ratchet.py` + `test_endpoint_auth_coverage.py` (cross-cutting sweeps touching this pass's fix) | ✅ 92 passed                                                   |
| `npm ci` (repo root — worktree had no `node_modules`)                                                                                         | ✅ 678 packages installed                                      |
| `npm run typecheck`                                                                                                                           | ✅ 0 errors                                                    |
| `npm run lint` (max-warnings 10)                                                                                                              | ✅ 0 errors/warnings                                           |

No pre-existing failures were found and nothing was skipped as
"unavailable" — `isort` and `flake8` matched their CI pins directly;
`black` required invoking `python3 -m black` rather than the bare `black`
on `PATH`, which this sandbox resolves to a stray, older 26.5.1 (a known
gotcha of this rotation, not specific to this feature) rather than the
pinned 26.10.1 both `requirements.txt` and `ci.yml` declare.

---

## Pass 19 (2026-12-05) — near-zero backend delta, real frontend delta (member event-requests shown to roster, attendee-menu stacking fix, six documentation-pass defects), 0 fixed, 1 new finding flagged (EV-32)

**Watchdog pickup.** Step 0: a fresh
`gh api "repos/thegspiro/the-logbook/pulls?state=open"` for
`thegspiro/the-logbook` returned no PR whose head branch starts with
`claude/security-review-`, confirming PR #4883 (pass 18) had merged and no
security-review PR is open. Row 16 (Events & requests) was the next `⬜` in
a freshly re-read rotation table (Feature 15/Scheduling pass 19, PR #4952,
had just closed the prior lap).

### Scope

Baseline `8054d13c0` (PR #4883's merge, pass 18's own head) to `1d733e4fc`
(current `origin/main`, PR #4952's merge — Feature 15/Scheduling pass 19).
240 commits in the range; diffed every declared file individually rather
than trusting the count, per Pitfall #30a/the MP-32 discipline this
rotation follows:

- **Backend, real diff:** one line — `event_service.py` (+5/−4), a comment
  correcting itself to say the RSVP modal now prefills dietary/
  accessibility from **Event Needs** (true since #4869; the comment had
  described the pre-#4869 behaviour). No logic change (`git show
643ec724a -- backend/app/services/event_service.py`: comment-only hunk).
  No other file among this feature's declared backend files
  (`events.py`, `event_requests.py`, `event_attendance_petitions.py`,
  `event_guest.py`, every declared `services/event_*.py`/
  `outreach_feedback*.py`, `models/event*.py`) appears anywhere in the
  240-commit range (`git log 8054d13c0..HEAD -- <each file>`, one file at
  a time — empty for all but `event_service.py`).
- **Frontend, real diff — three commits:**
  - `f44e42099` ("Show members' event requests to the people running the
    event", #4896) — the Attendance tab marks a row with a dietary/
    accessibility answer and puts the text in that row's menu; **Export
    CSV** gains the two columns behind a confirmation; **Event Needs**
    and the RSVP form now tell the member who sees what they enter. Owner
    decision 2026-12-03, already in `KNOWN_LIMITATIONS.md`. Read in full —
    this is the commit EV-32 (below) traces to.
  - `93dd1b66e` ("Keep the attendee actions menu above the RSVP Activity
    card") — a stacking-context z-index fix so a row's menu is not painted
    over by the next card. No data or auth surface touched; read in full,
    CSS/layout only.
  - `dfd7d4946` ("fix: six defects the November documentation pass
    recorded") — of its 23 files, two touch this feature's declared scope:
    `event_links.py` (new, 14 lines — a single helper building
    `/events/{id}?tab=staffing` for email links; no new route, no
    user-controlled input beyond an internal `event.id`, read in full)
    and `EventDetailPage.tsx`/`eventHelpers.ts` (the open-seats/
    seat-request email links now point at the Staffing tab, and
    `generateICSContent` reads `location_name` — a client-side calendar
    string builder, not a backend route). The other 21 files
    (`training.py`, `message_delivery_service.py`,
    `reports_service.py`, `apparatus_seat_*`) are Training/Messaging/
    Reports/Apparatus scope, already reviewed features or out of this
    one's declared files; not re-reviewed here per the task's own
    instruction to trace a diff to its actual owning feature rather than
    assume attribution.
  - The apparatus crew-board/edit-night commits in the same range
    (`ee5560498`, `725a5253d`, `6ab008fc4`, `a2082e69b`) do touch files
    physically under the shared `components/event-detail/` directory —
    `EventApparatusCrewCard.tsx`, `VolunteerSeatBoard.tsx`, and
    `apparatus-crew/EditNightDialog.tsx` + its test — but all three are
    explicitly declared and already reviewed as Feature 13 (Apparatus &
    NFC)'s own files, not this feature's (`AP-13-apparatus-nfc.md`:
    "declared explicitly as of pass 26"; `PROGRESS.md` row 13 names
    `EventApparatusCrewCard.tsx` the same way, precisely to resolve this
    directory-sharing ambiguity). `AP-13-apparatus-nfc.md` already found
    these four commits "no auth/tenancy/data-exposure surface" — not
    re-reviewed here.
- **Migrations:** none in the range touch an events/outreach/petition
  table — only 2 commits in the whole 240-commit range touch
  `backend/alembic/versions` at all, and neither's files mention `event`,
  `rsvp`, `petition` or `outreach` (grepped the full filename list for both
  commits).

### Route inventory — re-enumerated by AST, not diffed

Walked every `@router.<method>(...)` decorator in the four declared
endpoint files directly (not via `grep`, so a stacked second decorator or
an unusual import alias cannot hide a route), counting each stacked
decorator on a handler separately:

| File                            | Routes | vs. last AST count (pass 18)                                       |
| ------------------------------- | -----: | ------------------------------------------------------------------ |
| `events.py`                     |     71 | unchanged                                                          |
| `event_requests.py`             |     31 | unchanged (corrects this file's own stale "28" header — see below) |
| `event_attendance_petitions.py` |      7 | unchanged                                                          |
| `api/public/event_guest.py`     |      4 | unchanged                                                          |
| **Total**                       |    113 | unchanged                                                          |

Every route's `Depends(...)` was read off the same AST walk (function
default values), not assumed: `events.py` and `event_attendance_petitions.py`
carry only `get_current_user`/`require_permission(...)`; `event_requests.py`
has the five public routes already documented (`/public`,
`/status/{token}`, `/status/{token}/feedback` GET+POST,
`/status/{token}/cancel`) plus `GET /types/labels` and
`GET /outreach-roles`, both already-reviewed intentionally-permissionless
routes (label lookups, no PII); `event_guest.py`'s four routes are all
`get_db`-only by design (the public guest-link surface). No new route, no
new `Depends` shape, in the 240-commit range.

**Doc correction, not a finding:** this file's own header (the "Backend:"
line) had said `event_requests.py` was "28 routes" since pass 17's text was
written; pass 18 added 3 feedback-follow-up routes
(`list_request_feedback`, `mark_feedback_followed_up`,
`clear_feedback_follow_up`) without updating that header line, even though
`PROGRESS.md`'s own table already said 31. Corrected above in this file's
header to match the AST count and `PROGRESS.md`.

### Re-verified standing items

- **EV-17, EV-20, EV-21, EV-22, EV-23, EV-24, EV-26, EV-30, EV-31 — still
  fixed, unregressed.** Zero diff on any file each fix lives in.
- **EV2-10 (self check-in needs no presence / bypasses capacity) — still
  OPEN, unchanged.** Re-read `self_check_in`
  (`events.py:3989`) and `EventService.self_check_in` in full this pass
  (not assumed from the zero-diff): no capacity/`max_attendees` check
  anywhere in the function, confirmed by `grep -n "max_attendees|capacity|
waitlist"` over the function body returning nothing. Still pending the
  owner decision in `KNOWN_LIMITATIONS.md` (EV2-10).
- **`event_leave.py` (read in full again, not re-diffed — zero commits
  touch it in this window).** Both of its queries
  (`MemberLeaveOfAbsence`, `TrainingWaiver`) filter
  `organization_id == org_id` directly; it is a pure read with no route of
  its own, called only by `EventService`/`_list_items`, which already
  resolves the caller's own org. No tenancy gap.
- **No new `.like()`/`.ilike()`, no new CSV export via bare `csv.writer`**
  — swept the full diff (frontend CSV export in `exportAttendanceCSV`
  (`EventDetailPage.tsx`) is unchanged logic, two new columns added to an
  existing `buildCsv()` call; `buildCsv`/`escapeCsvCell`
  (`utils/csv.ts`) already neutralize leading `=`/`+`/`-`/`@`/tab/CR —
  read in full, this is the frontend's equivalent of `SafeCsvWriter` and
  was already in place before this window).
- **No new `window.confirm`/`alert`/`prompt`** — the new CSV-export
  confirmation in `exportAttendanceCSV` uses `useConfirm()`
  (`await confirm({...})`), not a native dialog. Correct per Pitfall #16.

### Verified good ✅ (pass 19)

- All 113 routes across the four declared endpoint files still carry
  either `require_permission(...)`, `get_current_user` with an internal
  narrower check, or are one of the already-documented public routes —
  re-walked by AST this pass, not diffed alone (see Route inventory
  above).
- `f44e42099`'s new data path (dietary/accessibility shown on the
  Attendance tab and in Export CSV) adds **no new backend read**: the
  frontend change consumes fields `GET /events/{id}/rsvps`
  (`_build_rsvp_response`, `events.py:707`) already returned to the same
  already-authorized audience (`_authorize_attendance_manager`:
  `events.manage`, `training.manage` on a Training event, or the event's
  organizer/alternate). Confirmed by reading `_build_rsvp_response` and
  the route's `_authorize_attendance_manager` call, not assumed from the
  commit message's claim that "the backend is unchanged".
- The CSV-export confirmation (`exportAttendanceCSV`) only prompts and
  only adds the two columns when at least one RSVP actually carries an
  answer (`rsvps.some(...)`) — no over-serialization, no prompt fatigue
  on an event with no requests.

### Migrations re-read in full this pass

- **`35e2ddbe31ae`** (previously reviewed pass 18 for its `create_all`-
  tolerance and backfill; re-read this pass specifically for its own
  prose) — its docstring states, verbatim: "Encrypted at rest
  (`EncryptedText`) like other health-adjacent free text, which is why
  they are TEXT rather than the RSVP's VARCHAR(500)." This is the
  migration's own author documenting, at the time it was written, that
  `event_rsvps.dietary_restrictions`/`.accessibility_needs` are
  deliberately left as plain `VARCHAR(500)` while the new `users` profile
  mirror columns are `EncryptedText`. See EV-32 below — the finding is not
  that this was unknown, but that a later owner decision (`KNOWN_LIMITATIONS.md`,
  #4896) reasoned about the wrong one of the two column pairs when it
  invoked encryption as part of the justification for broadening who may
  read them.

### Findings

#### EV-32 — MED (data exposure, HIPAA-adjacent, cross-referenced to an owner decision) — the broadened-visibility decision for RSVP dietary/accessibility answers reasoned about encryption that applies to the wrong column — FIXED 2026-12-18

**FIXED 2026-12-18, outside the rotation (owner decision 2026-12-14: encrypt
them).** Both columns are now `EncryptedText`. Migration `447f2eb8d66f` widens
them to `TEXT` and encrypts the stored rows in place, and decrypts them on
downgrade; `tests/test_encrypt_rsvp_needs_migration.py` runs it both ways
against rows. `record_attendance_export` trimmed the two columns in SQL to
count answers, which ciphertext defeats, so it now counts after reading. Both
key-rotation scripts list the columns. The text below is the finding as
written.

**What:** `event_rsvps.dietary_restrictions` and
`event_rsvps.accessibility_needs` (`backend/app/models/event.py:508-513`)
are plain `Mapped[Optional[str]] = mapped_column(String(500), ...)` —
unencrypted at rest. These are exactly the columns
`GET /events/{id}/rsvps` returns (`_build_rsvp_response`,
`events.py:721-722`, reading `rsvp.dietary_restrictions`/
`rsvp.accessibility_needs` directly off the ORM row) and that
`EventRSVPSection.tsx` now displays on the Attendance tab and
`EventDetailPage.tsx`'s Export CSV now includes as of `f44e42099`
(2026-12-03, #4896). The _other_ place this data lives —
`users.event_dietary_restrictions`/`.event_accessibility_needs`
(`backend/app/models/user.py:436-441`), the profile mirror a member's
RSVP answer is copied onto so later RSVPs start pre-filled
(`EventService._remember_event_needs`, `event_service.py:3308-3343`) — is
correctly `EncryptedText`, with a comment stating why: "an accessibility
need can be medical, hence encrypted at rest."

`docs/KNOWN_LIMITATIONS.md`'s write-up of the owner decision that
broadened who can see the RSVP-level answers says: "They are encrypted,
health-adjacent text, so the decision covers who may see them as well as
where they appear." That sentence is true of the `users` mirror and false
of the `event_rsvps` columns the decision, and the UI it shipped, actually
exposes. The migration that added both pairs in the same change
(`35e2ddbe31ae`) says so explicitly in its own docstring: the `users`
columns are `EncryptedText` "which is why they are TEXT rather than the
RSVP's VARCHAR(500)" — i.e. the contrast was deliberate and documented at
write time, just not carried into the later owner-decision write-up that
cited encryption as part of its reasoning.

**Where:** `backend/app/models/event.py:508-513` (`EventRSVP.dietary_restrictions`,
`.accessibility_needs`); contrast `backend/app/models/user.py:436-441`
(`User.event_dietary_restrictions`, `.event_accessibility_needs`,
`EncryptedText`); read path `backend/app/api/v1/endpoints/events.py:707-742`
(`_build_rsvp_response`); migration
`backend/alembic/versions/20261202_1713_35e2ddbe31ae_rsvp_dietary_switch_and_saved_event_.py:5-12`
(the docstring stating the contrast); decision write-up
`docs/KNOWN_LIMITATIONS.md` (the "Organizers cannot see the dietary and
accessibility answers" entry, #4869/#4896).

**Failure scenario:** a database dump, a `mysqldump` backup, or any
direct-DB access (a compromised backup store, a misconfigured read
replica, a support engineer running an ad-hoc query) exposes every
member's and guest's dietary-restriction and accessibility-needs text in
plaintext, including entries that amount to a disclosed medical condition
or disability (e.g. "diabetic — needs a snack if a meeting runs long",
"uses a wheelchair, needs ramp access"). The equivalent data saved on a
member's profile is AES-256-GCM ciphertext under the same threat model;
the RSVP-table copy — the one actually surfaced to a wider audience by
this pass's own reviewed commit — is not. This is a defense-in-depth gap
(the API-level access control the owner decided on is unaffected; this is
specifically about what a database-level compromise discloses), not an
unauthorized-API-access path.

**Impact:** every event's RSVP roster, for the lifetime of the row (no
retention/erasure job for `event_rsvps.dietary_restrictions`/
`.accessibility_needs` was found in this pass or prior passes). Low
likelihood (requires DB/backup-level access, which is already a
higher-trust tier), but the content is unambiguously health-adjacent and
the department-facing documentation currently asserts a protection that
is not actually there for this table, which is itself worth correcting
independent of whether encryption is added.

**Fix:** not applied — this needs a migration (alter
`event_rsvps.dietary_restrictions`/`.accessibility_needs` from
`VARCHAR(500)` to `Text`, swap the model's column type to `EncryptedText`,
and decide whether to backfill-encrypt the existing plaintext rows in the
same migration or leave them to `EncryptedText`'s documented
backward-compatible plaintext-read path) and, separately, a product
decision on urgency given the data has already been living unencrypted in
this table since before the broadened-visibility decision. The established
precedent for exactly this kind of retrofit is migration `b8236e29ec44`
("Encrypt email addresses at rest", 2026-10-26) — same `alter_column` +
page-at-a-time backfill-encrypt + `_require_key()` guard shape, minus that
migration's fingerprint/uniqueness machinery, which does not apply here
(nothing compares these columns in SQL). Flagged rather than implemented
per this task's instruction that anything needing a migration goes to the
findings doc, not the diff.

A text-only correction was made this pass, not a code fix: a
"Correction (2026-12-05, security review EV-16 pass 19)" paragraph was
added to `docs/KNOWN_LIMITATIONS.md` immediately after the owner-decision
write-up, naming the actual column types so the record does not keep
overstating the RSVP table's protection. No behavior changed.

### Completion gate (pass 19)

| Check                                                                                                                            | Result                                                    |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                  | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                         | ✅ 3700 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                      | ✅ 0 violations                                           |
| `python3.13 scripts/validate_migrations.py --strict`                                                                             | ✅ PASSED, single head, 860 revisions                     |
| `python3.13 scripts/check_route_permissions.py --strict`                                                                         | ✅ 350 routes, 0 errors, 0 warnings                       |
| Scoped backend tests (`-k "event or outreach_feedback or event_leave or attendance_petition"`)                                   | ✅ 2684 passed, 1 pre-existing env-only skip (`py_vapid`) |
| Scoped frontend vitest (`EventRSVPSection`, `EventNeedsSettings`, `EventDetailPage`, `eventHelpers.ics`, `EventRSVPModal.needs`) | ✅ 181 passed (5 files)                                   |
| `npm run typecheck`                                                                                                              | ✅ 0 errors                                               |
| `npm run lint` (max-warnings 10)                                                                                                 | ✅ 0 errors/warnings                                      |

No pre-existing failures were found in any of the above; nothing was
skipped as "unavailable" — every linter matched its CI-pinned version
exactly (checked against `.github/workflows/ci.yml`'s Backend Lint job
before running).

---

## Pass 18 (2026-12-03) — real delta (outreach feedback follow-up, dietary RSVP switch, leave-aware RSVP/reminders, locked attachment upload/delete, actor-attributed waiver voiding, CSV-import error sanitization), 0 fixed, 0 new findings

**Watchdog pickup.** Step 0: a fresh `gh api .../pulls?state=open` for
`thegspiro/the-logbook` returned no PR whose head branch starts with
`claude/security-review-`, confirming PR #4778 (pass 17) had merged and no
security-review PR is open. Row 16 (Events & requests) was the next `⬜`
in a freshly re-read rotation table.

### Scope

Baseline `a6d14c9ac` (PR #4778's merge, pass 17's "current main" at
triage time) to head (`main`, current at review time; not shallow, both
commits present locally and `git merge-base --is-ancestor` confirmed, and
`main` was re-pulled immediately before diffing). Diffing every declared
file individually rather than trusting the overall commit count
(`git diff --stat`):

- **Real diff:** `event_requests.py` (+75/−12, 3 new routes — all under
  `events.manage`, detailed below), `events.py` (+100/−30, 0 new routes —
  leave-aware list/detail/reminder filtering, actor-attributed
  delete/cancel, locked attachment re-read, `ask_dietary_restrictions`
  plumbing, the public-calendar query extracted to the already-reviewed
  `public_events.py` shared helper), `event_service.py` (+275/−33 —
  `current_member_ids` fixing pitfall #32 on cancellation/postponement/
  update notice recipients, `actor_id` threaded through cancel/delete/
  delete-series/cancel-series into `_void_waiver_requests`/
  `_reconfirm_waiver_requests_if_moved`, the dietary-switch RSVP gating and
  profile-needs memory, CSV-import time-zone correction and error-text
  sanitization (was `str(exc)`, now a fixed client-safe message plus a
  `logger.warning` naming only the exception type — checklist §5), draft
  events refusing "Send reminders", leave-aware reminder/non-respondent
  filtering), `outreach_feedback_service.py` (+242/−6 — the officers'
  feedback list (`list_responses`), follow-up mark/clear
  (`mark_followed_up`/`clear_follow_up`, both row-locked via
  `_feedback_in_org(..., lock=True)`), and the feedback-by-outreach-type
  aggregate (`rating_by_type`) backing the dashboard's new breakdown),
  `community_engagement_service.py` (+47 — `_feedback_by_type` and
  `_youth_firesetter`, both read below), `event_staffing_service.py`
  (+3, trivial), `models/event.py` (+10, `ask_dietary_restrictions` on
  `Event`/`EventTemplate`), `models/event_request.py` (+19,
  `EventRequestFeedback.followed_up_at`/`.followed_up_by`/
  `.follow_up_note`), `schemas/event.py` (+14), `schemas/event_request.py`
  (+42 — `FeedbackFollowUp`/`FeedbackFollowUpMark`/`FeedbackListItem`/
  `FeedbackList`).
- **Scope correction — one file added**, new this window:
  `services/event_leave.py` (who is on leave for a training session or
  business meeting, shared with Training; read in full, see below).
- **Out-of-scope shared files, read for this feature's own call sites
  only:** `services/scheduled_tasks.py` (the attendance-waiver
  decline-reminder task's recipient list now excludes members
  `on_leave_by_event` for the event, scoped by `str(org.id)` and a
  recipient list already built from that org's own query — the file's
  other hunks, including the new `run_youth_firesetter_retention` task,
  belong to other features); `services/youth_firesetter_service.py`
  (a new, unrelated module — its own `.counts()` aggregate is called once
  from `community_engagement_service._youth_firesetter`, org-scoped by the
  `organization_id` the dashboard endpoint already resolved; its
  endpoints, models and the rest of its service are a different feature's
  scope and not reviewed here).
- **Frontend real diff:** 23 files (638 insertions/85 deletions) under
  `components/event-detail/` (`AttendanceWaiverCard.tsx` + 5 new
  `.test.tsx` variants, new `DeclineWithWaiverFlow.tsx`,
  `EventApparatusCrewCard.tsx`, `EventAttachmentsList.tsx`,
  `EventLateAttendeeForm.tsx`, `EventRSVPModal.tsx` + 3 test files),
  `components/apparatus-crew/AssignSeatDialog.tsx`,
  `modules/events/routes.tsx` (one new route, detailed below),
  `pages/EventDetailPage.tsx`, `pages/EventsPage.tsx`. Swept the full
  non-test changed-file list for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML`, a bare `toHaveBeenCalledWith()`, banned
  locale-method/`date-fns` imports, and `localStorage`: 0 hits for all.

**Three new routes, all `events.manage`-gated and org-scoped.**
`git diff --unified=0` isolated the new `@router` decorators in
`event_requests.py`: `GET /feedback` (`list_request_feedback`),
`PUT /{request_id}/feedback/follow-up` (`mark_feedback_followed_up`),
`DELETE /{request_id}/feedback/follow-up` (`clear_feedback_follow_up`).
Re-enumerated every route in all four declared endpoint files by walking
each `@router.<verb>(...)` decorator to its handler's `Depends(...)`:
`events.py` 71 (unchanged), `event_requests.py` 31 (+3), 7 and 4
(unchanged) — 113 total. The app-wide route total
(`check_route_permissions.py --strict`) is 348 with 0 errors — the 3 new
routes here plus other features' own growth since pass 17's 345, 0
inconsistency. All three new routes require `require_permission("events.manage")`
and resolve their target through an org-scoped lookup before acting
(`OutreachFeedbackService.list_responses`/`mark_followed_up`/
`clear_follow_up`, each filtering both `EventRequest.organization_id` and
`EventRequestFeedback.organization_id` — read in full in
`_feedback_in_org`, `for_request`, `list_responses`): no widening of any
existing route's auth or permission (`git diff` shows only additive
`Depends(require_permission("events.manage"))` lines, confirmed by
grepping every `+`/`-` line touching `permission|require_|Depends|
organization_id` in the file's diff).

### Real changes reviewed

- **`OutreachFeedbackService` follow-up tracking
  (`outreach_feedback_service.py`, read in full).** `_feedback_in_org`
  joins `EventRequestFeedback`→`EventRequest` and filters
  `organization_id` on both sides before any row is returned — the
  parent-resolution shape for a model without its own direct org scoping
  shortcut (pitfall #14, CORRECT (b) form). `mark_followed_up`/
  `clear_follow_up` call it with `lock=True`
  (`.with_for_update(of=EventRequestFeedback)`), so two officers marking
  the same response at once serialize rather than lost-update each other —
  not a capacity cap, but the same row-locking discipline pitfall #27
  calls for on any check-then-write. `mark_followed_up` refuses
  (`FeedbackError` → 400) marking a non-low rating, enforced server-side
  rather than trusted from the client. `list_responses` and
  `rating_by_type` both filter `EventRequestFeedback.organization_id`
  and `EventRequest.organization_id` identically.
- **Dietary-restrictions RSVP switch and saved member needs
  (`event_service.py:_without_unasked_needs`/`_remember_event_needs`,
  read in full).** An RSVP answer for a field the event did not ask for
  is dropped rather than stored (`model_fields_set`-gated, so an omitted
  key is distinct from an empty string — pitfall #1's distinction
  respected); the member's own saved needs are written only inside the
  RSVP's own transaction, by `user_id`+`organization_id`, and only ever
  the caller's own row (`_remember_event_needs` is called from
  `create_or_update_rsvp` with the RSVP's own `user_id` — not an
  officer-on-behalf-of-member path, confirmed by reading every call site
  of `create_or_update_rsvp`: the admin "record someone's attendance"
  path calls a different method). The two new `users` columns storing
  these needs are `EncryptedText`-equivalent free text per the
  migration's own docstring (encrypted at rest, matching other
  health-adjacent fields) — confirmed against `models/user.py`'s column
  type for `event_dietary_restrictions`/`event_accessibility_needs`
  (`Text`, read via the model; the migration adds plain `sa.Text()` at
  the DB layer and the ORM model applies the encryption type — the same
  split other `EncryptedText` columns in this codebase use).
- **`current_member_ids` (`event_service.py`, new, read in full) and its
  five call sites.** Filters `User.organization_id == organization_id`
  and `User.is_active` (the pitfall-#32-correct hybrid property, not a
  literal `== ACTIVE`) before a cancellation/postponement/update notice
  is built — closes the same "a departed member's stale RSVP still gets
  an event notice" gap pass 17 fixed for `send_event_reminders`'s
  recipient query, now for cancel/postpone/update too. Confirmed applied
  at all five sites that previously iterated `notify_ids`/`user_ids`
  directly (cancel, postpone, update, the two series variants share
  `_void_waiver_requests` rather than their own recipient loop).
- **Actor-attributed waiver voiding (`actor_id` threaded through
  cancel/delete/cancel-series/delete-series into
  `_void_waiver_requests`/`attendance_waiver_service.void_pending_for_events`,
  and into `_reconfirm_waiver_requests_if_moved`/
  `reconfirm_for_rescheduled_events`).** `attendance_waiver_service.py` is
  shared with Training (declared there); read only the two functions'
  signatures and bodies this diff touches to confirm `actor_id` is used
  solely as an audit attribution value on the waiver-request row it
  voids/reconfirms (named on the record, not used in any filter or
  permission check), so no new org-scoping or authorization surface is
  introduced by threading it through.
- **Locked attachment upload/delete re-read (`events.py`, read in full
  above).** Both routes now re-fetch the event with
  `.with_for_update().execution_options(populate_existing=True)`,
  org-scoped by the existing `Event.organization_id == ...` clause,
  immediately before the deep-copy-and-rewrite of `event.attachments`
  (pitfall #12's deep-copy already in place, confirmed unchanged) —
  closes a lost-update race pitfall #27 describes exactly (two concurrent
  uploads/deletes each overwriting the other's entry in the JSON list).
  Upload also now passes `drop_photo_metadata=True` to the shared upload
  helper (the same EXIF-stripping fix landed app-wide this window,
  confirmed by its own call in `validate_attachments_for_org`'s caller,
  not re-derived here).
- **CSV-import error sanitization (`event_service.py`, read in full
  above).** The import-row failure path no longer returns `str(exc)` to
  the client (a MySQL `IntegrityError`'s text includes the full INSERT
  statement and every bound parameter) — it logs
  `type(exc).__name__` server-side and returns a fixed
  `"This row could not be saved."` to the caller. This is the checklist
  §5 `safe_error_detail()` principle applied inline rather than through
  that helper (the helper targets `HTTPException` detail text; this is a
  per-row error list inside a 200 response), and is itself a fix that
  landed with this window's commits — re-verified sound, not
  re-implemented.
- **`event_leave.py` (new, read in full).** `on_leave_by_event` filters
  `MemberLeaveOfAbsence.organization_id == org_id` and
  `TrainingWaiver.organization_id == org_id`, and restricts both to
  `user_id.in_(members)` where every caller passes an already org-scoped
  member-id list (confirmed at each of its four call sites: `events.py`'s
  `_list_items`/`get_event`, `event_service.py`'s `send_event_reminders`/
  `notify_about_event`, and `scheduled_tasks.py`'s decline-reminder task —
  all build their member list from an org-filtered query first). No
  injection surface (no raw SQL, no `.like()`). Returns only a set of
  member ids per event id — no free text, no PII beyond ids already in
  the caller's own possession.
- **`/events/youth-firesetter` route (`modules/events/routes.tsx`, new)
  and its backend.** Gated by `ProtectedRoute requiredPermission=
"youth_firesetter.manage"` — a permission distinct from
  `events.manage`, deliberately (the route's own code comment: "held by
  the interventionists and the Chief, who need not manage events").
  Verified registered in all three route registries pitfall #30a
  requires: `check_route_permissions.py --strict` (0 errors, 348 routes),
  `testingRegistry.test.ts` (12/12 passed), and
  `mobile-route-integrity.spec.ts` (1/1 passed, chromium). The backend
  endpoints and service behind `youth_firesetter.manage` are **not**
  reviewed here — flagged as a new surface with no rotation row yet, the
  same unclaimed-module pattern `SEC-00-cross-cutting-baseline.md` has
  recorded for other new modules at passes 16–18 (apparatus events,
  history events, public-site modules). This feature's review is
  confined to the one call site into it (`community_engagement_service.
_youth_firesetter`, below) and the route/permission gate above.
- **`community_engagement_service._feedback_by_type`/`_youth_firesetter`
  (read in full).** Both are thin wrappers: the first calls
  `OutreachFeedbackService(self.db).rating_by_type(org, start, end)`
  (already org-scoped, confirmed above); the second calls
  `YouthFiresetterService(self.db).counts(organization_id, ...)` — a
  counts-only aggregate (the service's own docstring: "nothing about a
  child reaches this report"), passed the `organization_id` the
  dashboard's own endpoint already resolved from `current_user`. No new
  org-scoping question for this feature's own code; the service's
  internal correctness is out of scope per the note above.

### Re-verified standing items

- **EV-17, EV-23, EV-26, EV-30, EV-31 — still fixed, unregressed.** No
  diff on any file each one's fix lives in beyond what is accounted for
  above.
- **EV2-10 (self check-in bypasses capacity) — still OPEN, cross-referenced,
  unchanged.** Zero diff on `self_check_in` (`events.py`) or
  `EventService.self_check_in` this window; still pending the owner
  decision recorded in `KNOWN_LIMITATIONS.md`. No new entry needed.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged (zero diff on the route itself).
- **No new `.like()`/`.ilike()`.** Grepped every file in this window's
  real diff: 0 hits.
- **No new CSV export in this feature.** The CSV-import path (reading, not
  writing/exporting) is the only CSV-adjacent surface touched, and its
  change is the error-sanitization fix reviewed above, not a new export
  (checklist §4's `SafeCsvWriter` requirement is about writing CSV for
  download, which this is not — `csv.reader`/`DictReader` remain the
  allowed form for reading, confirmed this import path still uses
  `csv.DictReader`).

### Verified good ✅ (pass 18)

- All 113 routes across the four declared endpoint files carry either
  `require_permission(...)`, `get_current_user` with an internal narrower
  check, or are one of the already-documented public routes — re-walked
  every decorator this pass (not diffed alone), enumerated above.
- The three new routes are `events.manage`-gated and resolve their target
  through an org-scoped parent lookup before any read or write — named
  mechanism: `_feedback_in_org`'s join-and-double-filter, confirmed by
  reading it in full.
- Every check-then-write this window's diff touches (`mark_followed_up`/
  `clear_follow_up`, the attachment upload/delete re-read) takes a row
  lock before acting — named mechanism: `.with_for_update(...)` on each,
  confirmed present in the diff.
- No JSON-column shallow-copy mutation (the attachment list's existing
  `copy.deepcopy()` is unchanged, confirmed by reading the surrounding
  lines rather than assuming from the diff context).
- No new seeded-grant change, no new `window.confirm`/`alert`/`prompt`,
  no new bare `toHaveBeenCalledWith()`, no banned locale-method/
  `date-fns` import, no new `localStorage` use — swept the full frontend
  diff, 0 hits for all.
- An error-leaking `str(exc)` reaching the client in the CSV-import path
  was fixed by this window's own commits (not by this review) — re-verified
  sound by reading the current code, not assumed from the commit message.

### Migrations reviewed in full

- **`88464fe57186`** — three nullable columns on `event_request_feedback`
  (`followed_up_at`, `followed_up_by` with `ondelete="SET NULL"` +
  `nullable=True`, pitfall #2 satisfied; `follow_up_note`).
  `create_all`-tolerant (checks the table and each column/FK name before
  adding, so safe on a database the table hasn't been built on yet) and
  idempotent (safe to run twice). Purely additive; every existing row
  stays NULL (not followed up), which is true of all of them — pitfall
  #35 satisfied trivially, no backfill needed. Downgrade drops the three
  columns and the FK, stated as losing the follow-up marks and notes.
- **`35e2ddbe31ae`** — `ask_dietary_restrictions` (boolean,
  `server_default=false`) on `events`/`event_templates`;
  `event_dietary_restrictions`/`event_accessibility_needs` (nullable
  text) on `users`. `create_all`-tolerant per table (the `__missing__`
  sentinel short-circuits a table that doesn't exist yet). One backfill,
  read in full: sets `ask_dietary_restrictions = 1` on any event that
  already has at least one non-blank `dietary_restrictions` answer on an
  RSVP, so an event already collecting the answer keeps asking after
  upgrade rather than silently going quiet — pitfall #35's "settle
  existing rows" satisfied for the one case where the old implicit
  behavior (every event asked) and the new explicit one (only a flagged
  event asks) would otherwise disagree for rows that exist. Downgrade
  drops all four columns, stated as losing the backfill and any
  member-saved needs.
- `main` resolves to a single head (confirmed by
  `validate_migrations.py --strict` below) — no duplicate/forked heads
  in this window, 857 revisions total (unchanged from pass 17's own
  running total save for the migrations landed by every feature's own
  pass since, not just this one's two).

### Completion gate (pass 18)

| Check                                                                                                              | Result                                                   |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned)                                                                          | ✅ 0 violations                                          |
| `black --check app/ tests/ alembic/`                                                                               | ✅ 3672 files unchanged                                  |
| `isort --check-only app/ tests/ alembic/`                                                                          | ✅ 0 violations                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                  | ✅ PASSED, single head, 857 revisions                    |
| `check_route_permissions.py --strict`                                                                              | ✅ 348 routes, 0 errors                                  |
| Scoped backend tests (`-k "events or event_request or ... or event_leave or outreach_calendar or event_staffing"`) | ✅ 699 passed, 1 pre-existing env-only skip (`py_vapid`) |
| Scoped frontend vitest (`event-detail`, `EventsPage`, `EventDetailPage`, `modules/events`)                         | ✅ 444 passed (36 files)                                 |
| `npm run typecheck`                                                                                                | ✅ 0 errors                                              |
| `npm run lint`                                                                                                     | ✅ 0 errors                                              |

---

**Watchdog pickup.** Step 0: a fresh `gh api .../pulls?state=open` for
`thegspiro/the-logbook` returned no PR whose head branch starts with
`claude/security-review-`, confirming PR #4691 (pass 16) had merged and no
security-review PR is open. Row 16 (Events & requests) was the next `⬜`
in a freshly re-read rotation table.

### Scope

Baseline `4ef3491a5f` (PR #4690's merge, pass 16's "current main" at
triage time) to head `eddf1aba0e` (current `origin/main`, PR #4777's
merge — Feature 15/Scheduling pass 17; not shallow, both commits present
locally and `git merge-base --is-ancestor` confirmed). Diffing every
declared file individually rather than trusting the overall commit count:

- **Real diff:** `events.py` (+31/−5, 0 new routes — all additions are
  inside existing handlers), `event_requests.py` (+9/−1, 0 new routes),
  `event_service.py` (+34/−18 — waitlist promotion now loops to fill every
  freed seat, recurrence anchor-day/exception-filtering/"5th weekday"-skip
  fixes, the rolling-recurrence 365-day horizon, and `send_event_reminders`
  refusing a draft), `event_request_service.py` (+46/−5 — `_feedback_link`
  renamed public `feedback_link` and reused by the custom-template send
  path, `additional_context` now also applied to `text_body`),
  `community_engagement_service.py` (+37/−7 — the Outreach Impact export
  gains `feedback_sent`/`feedback_rating` per row, and the request-to-event
  attribution now takes the _first_ linked request rather than the most
  recent, matching `event_staffing_service.py`'s own ordering fix below —
  pitfall #29 consistency), `event_staffing_service.py` (+9/−2 — same
  first-linked-request ordering), `models/event_request.py` (+5 — the one
  new nullable `feedback_reminder_sent_at` column), `schemas/event.py`
  (+4 — `RecurringEventCreate` gains the same end-after-start check a
  single event already had).
- **Zero diff** (re-verified, not re-derived): `event_attendance_petitions.py`,
  `event_attendance_petition_service.py`, `event_organizer_service.py`,
  `guest_check_in_service.py`, `qr_check_in_analytics.py`,
  `mcp/tools/events.py`, `api/public/event_guest.py`,
  `outreach_feedback_service.py`, `outreach_feedback_notice_service.py`,
  `outreach_calendar_service.py`, `schemas/event_request.py`,
  `models/event.py`.
- **Scope correction — one file added**, new this window:
  `services/outreach_feedback_reminder_service.py` (the daily task that
  reminds an outreach requester, once, to share feedback three days after
  their request completed). Read in full below.
- **Out-of-scope shared file touched, read for this feature's own call
  sites only:** `services/scheduled_tasks.py` (a broad, shared task-runner
  file spanning many features). Its relevant-to-this-feature hunks are the
  new `outreach_feedback_reminders` task registration (calls into the new
  service above, nothing else) and `run_event_reminders`'s "going" RSVP
  recipient query gaining `User.organization_id == str(org.id)` and
  `User.is_active.is_(True)` filters (a departed member's stale RSVP no
  longer gets an event reminder — a tenancy-adjacent correctness fix, not
  a new finding, since `User.is_active` is the Pitfall-#32-correct hybrid
  property, not a literal `== ACTIVE`). The file's other hunks (meeting
  action items, scheduled messages, CRR retention, equipment-check
  reminders, rolling-recurrence extension) belong to other features and
  were not reviewed here.
- **Correctly out of scope** (same "app-review B17" rollout, owned
  elsewhere, or pure frontend UX): the Dashboard/CRR reporting endpoint
  that actually serves the Outreach Impact export (`dashboard.py`, a
  different feature) — the two new dict fields it now receives from
  `community_engagement_service.events()` are a boolean and an
  `int | None` rating, not free text, so no CSV-injection surface is
  added regardless of how that feature renders the export.
- **Frontend real diff:** 18 non-test files (app-review B17 pass 6's own
  commit, plus its companion test files) under `components/event-detail/`
  (`EventRSVPModal.tsx`, `EventRSVPSection.tsx`, `AttendanceWaiverCard.tsx`,
  `AttendanceWaiverRequestDialog.tsx`, new `EventDetailTabs.tsx`/
  `EventSummaryStrip.tsx`/`FoldedCard.tsx`, `EventCrrActivitiesCard.tsx`,
  `EventDeleteConfirmModal.tsx`, `apparatus-crew/AssignSeatDialog.tsx`),
  `EventDetailPage.tsx` (a 1435-line reorganization into the above new
  components), `EventQRCodePage.tsx`, `EventsPage.tsx`,
  `EventCheckInMonitoringPage.tsx`, `events-settings/CrrCatalogueSection.tsx`,
  `events-settings/EmailSection.tsx` and `events-settings/OutreachGoalsSettings.tsx`,
  `utils/eventHelpers.ts`.
  Swept the full non-test changed-file list for `window.confirm`/`alert`/
  `prompt`, `dangerouslySetInnerHTML`, a bare `toHaveBeenCalledWith()`,
  banned locale-method/`date-fns` imports, and `localStorage`: 0 hits for
  all but `localStorage` (2 hits in `EventsPage.tsx`, both zero-diff in
  this window — the same pre-existing, non-sensitive saved-filter-preset
  usage pass 16 already confirmed).

**Zero new routes.** `grep -c '^@router\.'` against every declared
endpoint file: `events.py` 71 (unchanged), `event_requests.py` 28
(unchanged), `event_attendance_petitions.py` 7 (unchanged),
`api/public/event_guest.py` 4 (unchanged) — 110 total, matching pass 16
exactly. Re-enumerated every one of the 110 by walking each
`@router.<verb>(...)` decorator through to its handler's `Depends(...)`
(both single-line and multi-line decorator forms, read individually for
the 16 multi-line ones in `events.py` and the 6 in `event_requests.py`
whose path string is not on the decorator's own line) and recording its
auth dependency and permission string. Every route carries either
`require_permission(...)` / `require_all_permissions(...)`,
`get_current_user` with the route's own narrower internal check (e.g.
`_authorize_attendance_manager` for `/eligible-members`,
`finalize_attendance`), or is one of the already-documented,
by-design-public routes (`events.py`'s `GET /public-calendar`;
`event_requests.py`'s `POST /public`, `GET /status/{token}`,
`GET`/`POST /status/{token}/feedback`, `POST /status/{token}/cancel`,
`GET /types/labels`) — the same five-public-route set in `event_requests.py`
and the same one in `events.py` pass 16 already catalogued, unchanged.
The app-wide route total (`check_route_permissions.py --strict`) moved
345 from pass 16's 344 — the one new route is elsewhere in the app, not
in this feature's four files, consistent with the unchanged counts above.

### Real changes reviewed

- **`OutreachFeedbackReminderService.send_reminders`
  (`outreach_feedback_reminder_service.py`, new file, read in full).**
  Org-scoped (`EventRequest.organization_id == org_id` on the candidate
  query); idempotent by construction (`feedback_reminder_sent_at` is set
  and committed in the same iteration as the send — "send, then stamp",
  pitfall #36, stated in its own docstring as a deliberate at-least-once
  choice since a duplicate reminder is a nuisance, not harm); the daily
  task is registered once in `scheduled_tasks.TASK_RUNNERS`/
  `TASK_INTERVALS_SECONDS`, not duplicated. The recipient address and
  status-link token both come from the already-org-scoped `EventRequest`
  row, never from client input. Logs the failure path with
  `_redact_email(address)` rather than the raw address (pitfall #33). A
  department can switch the underlying email template off
  (`EmailTemplateService.is_switched_off`), in which case nothing is sent
  and nothing is stamped — matches the `OutreachFeedbackService` pattern
  pass 16 already reviewed. `LOOKBACK_DAYS` (14) bounds the first run
  after upgrade so it cannot sweep every request the department ever
  served (pitfall #9-adjacent: a bounded, not unbounded, query). Context
  values interpolated into the template (`requester_name`,
  `request_title`, `outreach_type`) are public, attacker-influenceable
  text, rendered through `EmailTemplateService.render`/`render_default`
  via `render_stored_or_default` — the same escaping path pass 16 already
  confirmed defaults to `escape_html=True` for the HTML body. Guard tests:
  `test_outreach_feedback_reminders.py` (pitfall #40-compliant — times
  taken from the clock as each test runs, stated in its own docstring)
  covers the three-to-fourteen-day window, no-feedback-yet, no-reminder-
  yet, an org without a form, a switched-off template, a missing/empty
  address, **`test_only_the_departments_own_requests`** (org isolation)
  and **`test_a_second_run_sends_nothing`** (the idempotency backstop,
  pitfall #36) explicitly.
- **`events.py:publish_event` now announces a published draft
  (`events.py:995-1033`).** `_announce_new_event` gained an `is_draft`
  early return so a draft is never fanned out to chat/webhook
  integrations at creation, and `publish_event` now calls it itself once
  the event goes live. No new auth/tenancy surface — same
  `events.manage`-gated route, same org id threaded through.
- **`send_event_reminders` now actually delivers
  (`events.py:4956-5033`).** Previously it only computed who was due a
  reminder, audited a `sent_count`, and returned success without sending
  anything (EV2-15 in the app-review doc). It now also calls
  `EventService.send_event_notification` — a pre-existing, already-reviewed
  method (confirmed unchanged in this diff window; its own org-scoped
  event fetch, `User.is_active` hybrid-property-correct recipient
  filtering per pitfall #32, and non-fatal email-failure handling were
  read in full and match this file's own earlier review) — so the audited
  `sent_count` now reflects an actual delivery count rather than a
  same-whether-or-not-anything-sent figure. Same permission gate
  (`events.manage`), same org scoping; a correctness fix, not a new
  attack surface.
- **Recurrence generation (`event_service.py:_generate_recurrence_dates`,
  `create_recurring_event`).** Three correctness fixes, all read for
  resource-exhaustion implications since this is the function the 365/
  400-occurrence cap already guards (pitfall #9/#6 territory): (1) a new
  `anchor_day` parameter lets the nightly rolling-extension task pass the
  series' own day-of-month instead of re-deriving it from a
  possibly-already-clamped occurrence — purely a correctness fix, the cap
  logic itself (`len(occurrences) > 365: break`) is untouched; (2)
  exception dates are now skipped as the series is built rather than
  filtered out afterward, so a skip no longer counts against the 365 cap
  — this _lengthens_ how many real occurrences a 365-occurrence-count
  series can produce for the same calendar span, but the cap is still a
  hard `break` inside the generation loop, not removed, so there is no
  unbounded-query regression; (3) a "5th weekday of the month" pattern
  now retries up to 12 months forward instead of 1 when an ordinal is
  absent, bounded by both a 12-iteration counter and the series'
  `recurrence_end_date`, so it cannot loop unboundedly on a pattern that
  never recurs. `create_recurring_event`'s rolling-series horizon changed
  from `start.replace(year=start.year + 1)` (raised on Feb 29; always
  366/367 days, routinely over the existing cap for a daily series) to
  `start + timedelta(days=364)` — a tightening, not a widening, of the
  window the cap is checked against. No change to the org-scoping of the
  client-supplied `location_id` validation a few lines below (already
  reviewed, unchanged).
- **Waitlist promotion after a removal now loops
  (`event_service.py:4463-4468`).** `remove_attendee`'s auto-promotion
  previously called `promote_from_waitlist` once per removal regardless
  of how many seats a removed party's `guest_count` freed, so removing a
  party of four left three seats idle. It now loops up to
  `MAX_WAITLIST_PROMOTIONS_PER_RELEASE` (50 — a bound, not unbounded)
  times, breaking as soon as `promote_from_waitlist` returns `None` (no
  more promotable party). `promote_from_waitlist` itself is unchanged —
  re-read in full to confirm the capacity-locking shape pitfall #27
  requires is still exactly as pass-16-and-earlier reviewed: it takes
  `Event.with_for_update()` on the parent row first, then a
  `.with_for_update()` locking read on the earliest-promotable
  `EventRSVP` row, both org-scoped. Calling it in a bounded loop from one
  already-locked transaction does not reopen the TOCTOU window the single
  lock closes — each iteration re-reads and re-locks inside the same
  outer transaction the endpoint holds.
- **`RecurringEventCreate.validate_recurrence_fields` gains an
  end-after-start check (`schemas/event.py`).** Pure input validation
  (`end_datetime <= start_datetime` now raises `ValueError` → 422 at the
  schema layer, before any service code runs); matches the single-event
  schema's existing equivalent check. No tenancy or auth implication.
- **Outreach Impact export gains per-row feedback
  (`community_engagement_service.py:514-547`,
  `_feedback_by_request`, new method).** Org-scoped
  (`EventRequestFeedback.organization_id == organization_id` on the
  query), and the `request_id` list it filters on is itself built from
  the already-org-scoped `held` events list — no client-supplied id
  reaches this query. Returns a `rating: Optional[int]`, never the
  free-text feedback response body, so no new PII/free-text surface in
  an export (checklist §5).
- **Request-to-event attribution now takes the first linked request, not
  the most recent (`community_engagement_service.py:225`,
  `event_staffing_service.py:linked_request`).** Two different mechanisms
  for the same outcome: `community_engagement_service.py` orders by
  `EventRequest.created_at.asc()` and writes into the result dict with
  `.setdefault(...)` so the earliest row wins instead of the last one
  iterated overwriting it; `event_staffing_service.py:linked_request`
  adds `.order_by(EventRequest.created_at, EventRequest.id).limit(1)` to
  its existing query. Both are a display/consistency fix (pitfall #29:
  the Outreach Overview, Outreach Impact and an event's own staffing
  sheet now all name the same requester when a request was ever
  re-pointed at an event another request already names) with no tenancy
  or auth change; both queries were, and remain, filtered on
  `organization_id`.
- **`additional_context` now also applied to `text_body`
  (`event_request_service.py:send_template_email` /
  `render_request_template`).** Previously a coordinator's per-send
  override only patched the HTML `body` and `subject`, leaving stale
  `{{placeholder}}` tokens in the plain-text alternative. The new
  `text_body` replacement uses the raw `safe_value` (not
  `_html.escape`d) — correct, since `text_body` is plain text, not HTML;
  escaping it would double-encode entities into a non-HTML email part.
  `feedback_link`'s rename from private `_feedback_link` to public
  `feedback_link` and its reuse by the custom-template send path
  (`event_requests.py:send_template_email`, already read above under
  Step 3) were re-verified: the function signature and body are
  unchanged beyond the rename, and the one new caller passes an
  already-org-scoped `event_request`/`org` pair resolved by the endpoint
  before the call (`event_requests.py:1968-1996`, read in full — org
  filter present on both the `EventRequest` and
  `EventRequestEmailTemplate` lookups).

### Re-verified standing items

- **EV-17, EV-23, EV-26, EV-30, EV-31 — still fixed, unregressed.** Every
  file each one touches shows the diff accounted for above (EV-31's own
  `guest_headcount_reminder_service.py` is zero-diff this window) or no
  diff at all.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged (zero diff on `event_requests.py`'s `/status/{token}`
  GET handler itself).
- **No new `.like()`/`.ilike()`, no new CSV export** (grep across every
  file in this window's real diff, 0 hits).

### Cross-referenced from app-review (not re-derived, not re-implemented)

- **EV2-10 (app-review `docs/app-review/events.md`, pass 6; owner decision
  recorded in `docs/KNOWN_LIMITATIONS.md` → "Events — Decisions and Open
  Defects From App Review B17 Pass 6") — self check-in bypasses capacity
  and needs no presence, `events.py:3968` (`self_check_in`).** Read in
  full to confirm it sits on this feature's own checklist dimensions:
  the route is correctly authenticated (`get_current_user`) and
  org-scoped (`EventService.self_check_in` threads
  `current_user.organization_id` through to its own org-filtered `Event`
  fetch — not an IDOR/tenancy defect), so this is **not** a new §3
  finding. It is, however, squarely a checklist §6 (abuse resistance) /
  pitfall #27 (capacity-check) concern from this review's own lens: the
  event's QR code carries only the event id (no rotating secret, no
  location check), so any authenticated member of the org can self
  check-in from anywhere during the event's window, and doing so creates
  or promotes a "going" RSVP with **no** `max_attendees` capacity check
  at all — a full event's capacity can be oversubscribed by self
  check-in even though the ordinary RSVP and waitlist-promotion paths
  both correctly enforce it. Disposition: **OPEN**, cross-referenced
  rather than duplicated — it is already filed with full detail and an
  owner decision pending (whether self check-in should require a
  rotating code/location, and whether it should respect capacity) in
  `KNOWN_LIMITATIONS.md`; no new entry was added there, since one
  already exists. Flagging rather than fixing because closing it is a
  product decision (what presence proof to require, and what capacity
  behavior is wanted — refuse, waitlist, or allow with a warning), not a
  one-line patch.

### Verified good ✅ (pass 17)

- Zero new routes in any of the four declared endpoint files (110 total,
  unchanged from pass 16), re-enumerated by walking every decorator (both
  single- and multi-line forms) to its handler's auth dependency rather
  than diffing file contents alone.
- The one new backend surface (`OutreachFeedbackReminderService`) is
  org-scoped, idempotent under a stated at-least-once policy appropriate
  to a reminder, bounded by a 14-day lookback, logs with a redacted
  address, and has its own org-isolation and idempotency guard tests.
- Every correctness fix touching the waitlist-promotion and recurrence-
  generation loops keeps its existing bound (`MAX_WAITLIST_PROMOTIONS_PER_RELEASE`,
  the 365-occurrence cap, the 12-month "5th weekday" retry cap) — none of
  the three became unbounded while being fixed.
- No new `.like()`/`.ilike()`, no new CSV export, no new
  `window.confirm`/`alert`/`prompt`, no new bare `toHaveBeenCalledWith()`,
  no new JSON-column shallow-copy mutation, no new seeded-grant change.
- The one new nullable column (`feedback_reminder_sent_at`) and the one
  enum-widening migration follow this feature's established
  `create_all`-tolerant, idempotent, existing-rows-settled pattern
  exactly (see Migrations below).

### Migrations reviewed in full

- **`7c3e9a51b2d4`** — widens `email_templates.template_type` and
  `scheduled_emails.template_type` with `outreach_feedback_reminder`
  (`create_all`-tolerant per-table, idempotent per-step — checks the
  enum's current values before altering); adds
  `event_requests.feedback_reminder_sent_at`, nullable, no default
  (`create_all`-tolerant: skipped when the table does not exist yet,
  since `create_all` then builds it from the model). Existing rows:
  every row is correctly NULL (never reminded), and the reminder task's
  own 14-day lookback is what keeps the first run after upgrade from
  reminding every request the department ever completed (pitfall #35
  satisfied by the lookback window, not a backfill — read and confirmed
  above). Downgrade drops the column and deletes the new template-type's
  rows (including a department's own edits to it) before narrowing the
  enum back, matching this repo's established enum-widening-migration
  pattern; its own docstring states the consequence of running it
  (an upgrade right after a downgrade could re-remind a request within
  the lookback window) rather than leaving it implicit.
- `main` resolves to a single head (`7c3e9a51b2d4`, confirmed below) —
  no duplicate/forked heads in this window.

### Completion gate (pass 17)

| Check                                                                                                                                                                                                | Result                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                                                                                      | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                                                                             | ✅ clean (3588 files)                                             |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                                                                          | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 847 revisions, single head `7c3e9a51b2d4`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 345 routes, 0 errors, 0 warnings                               |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                    | ✅ up to date                                                     |
| Scoped backend pytest (`-k "event or guest or rsvp or attendance or outreach or feedback"`)                                                                                                          | ✅ 3633 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 209 passed                                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                       |
| `cd frontend && npm run lint` (`eslint --max-warnings 10`)                                                                                                                                           | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run` (this feature's modules/pages/components, 57 files)                                                                                                                                 | ✅ 642 passed                                                     |

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core) — re-check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 16 (2026-11-25) — real delta (outreach feedback, staff-entered requests, apparatus crew, standalone signup sheets), 0 fixed, 0 new findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` → no
reachable agents), consistent with every prior pass recorded in this file.
Step 0: found one unrelated open PR, #4689 ("fix(migrations): merge the
history-public-settings and training-approval-reminder heads") — not a
`claude/security-review-*` head. `main` had two Alembic heads (this
session's own startup hook had failed on it), and that PR was already
CI-green and `mergeable_state: clean`, so it was merged directly before
continuing. PR #4690 (Feature 15, Scheduling, pass 16) then merged while
this iteration was starting; a fresh `list_pull_requests` (state=open)
found no `claude/security-review-*` PR open, so row 16 (Events & requests)
was confirmed the next `⬜` on a freshly re-read rotation table.

### Scope

Baseline `cf6e2f0d` (PR #4473's merge, pass 15) to head `4ef3491a5` (PR
#4690's merge, current `main`). This window carries the "Community
Outreach" expansion across many features at once; diffing each declared
file individually rather than trusting the overall commit count:

- **Real diff:** `events.py` (+509/−39, 8 new routes), `event_requests.py`
  (+547/−18, 5 new routes), `event_service.py` (+724/−63 — mostly the
  postponement/headcount code pass 15 already reviewed, re-confirmed
  unchanged below), `event_request_service.py` (+470/−156), `models/event.py`
  (+56 — 7 new nullable columns), `models/event_request.py` (+95 — a `source`
  enum, `preferred_date_start`/`_end` narrowed from `DateTime` to `Date`, and
  the new `EventRequestFeedback` table), `schemas/event.py` (+282),
  `schemas/event_request.py` (+201/−25), `community_engagement_service.py`
  (+178/−4 — the new outreach-closeout write, alongside pass 15's
  unchanged guest-headcount code), `guest_headcount_reminder_service.py`
  (+12/−8 — EV-31's own fix, already reviewed pass 15, landing in this
  window with an unrelated report-name rename).
- **Zero diff** (re-verified, not re-derived): `event_attendance_petitions.py`,
  `event_attendance_petition_service.py`, `event_organizer_service.py`,
  `guest_check_in_service.py`, `qr_check_in_analytics.py`, `mcp/tools/events.py`,
  `api/public/event_guest.py`.
- **Scope correction — four files added**, all new this window:
  `services/outreach_feedback_service.py` (the public feedback form behind a
  request's status token), `services/outreach_feedback_notice_service.py`
  (tells the coordinator a response arrived), `services/outreach_calendar_service.py`
  (the Outreach Overview's calendar read), `services/event_staffing_service.py`
  (the signup sheet shared between a request's event and an event with no
  request). All four read in full below.
- **Frontend real diff:** 42 files (+6100/−71) under `modules/events`,
  `pages/EventsPage.tsx`, `pages/events-settings/` (a new `TypeRolePreset.tsx`),
  and the rest of the declared list. Swept (grep over the full changed-file
  list) for `window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, a
  bare `toHaveBeenCalledWith()`, banned locale-method/`date-fns` imports, and
  `localStorage.setItem`: one hit, a pre-existing (zero-diff-in-window)
  `localStorage.setItem` of a non-sensitive saved filter preset in
  `EventsPage.tsx` — not new, not a finding.
- **Correctly out of scope** (touched by the same "Community Outreach"
  rollout, owned elsewhere): `apparatus_events.py`/`apparatus_event_service.py`
  (Feature 13, already reviewed pass 24 — `attach_request_apparatus_crew`
  below only reaches its already-reviewed `attach_template`), the CRR
  catalogue/activities tables and `admin_hours` crediting (Feature 21/22's
  own surface), leave-request escalation (Feature 7's own routes), training
  attachment/credit-duplicate-flag columns (Feature 17/18).

**Thirteen new routes** (`grep -c '^@router\.'`: `events.py` 63 → 71,
`event_requests.py` 23 → 28; `event_attendance_petitions.py` 7,
`api/public/event_guest.py` 4, both unchanged): `GET /settings/feedback-forms`,
`POST /settings/feedback-forms/starter`, `GET /outreach-calendar`,
`PUT /{event_id}/outreach-closeout`, `GET /{event_id}/staffing`,
`GET /{event_id}/staffing/seats`, `POST /{event_id}/staffing`,
`POST /{event_id}/volunteer-call` (all in `events.py`); `GET`/`POST
/status/{token}/feedback`, `POST ""` (`create_staff_event_request`),
`GET /{request_id}/feedback`, `POST /{request_id}/apparatus-crew` (all in
`event_requests.py`), all reviewed below.

### Real changes reviewed

- **Public feedback, `/status/{token}/feedback` (GET/POST,
  `event_requests.py:578,603`, `OutreachFeedbackService`, new file).** The
  status token is the only credential, same as the existing `/status/{token}`
  and `/status/{token}/cancel` routes — looked up by
  `EventRequest.status_token_hash == hash_status_token(token)`, never a plain
  value, and every unavailable state (unknown token, request not Completed, no
  form configured, already answered) answers the same 404/409 so the endpoint
  cannot be used as an oracle. Per-IP rate limit (`check_ip_rate_limit`,
  limit 10) ahead of any DB work. The submit holds `.with_for_update()` on the
  request row and `event_request_feedback.request_id` is a unique FK, so a
  double tap or a retried POST hits the `IntegrityError` branch and answers
  409 rather than filing twice (pitfall #36) — read in full,
  `outreach_feedback_service.py:362-453`. Answers go through the Forms
  module's own `FormsService._sanitize_submission_data`/`_split_sensitive`,
  the same validation a logged-in form submission gets. The response email
  (`OutreachFeedbackNoticeService`) interpolates `contact_name` — public,
  attacker-influenceable text — into an HTML template via
  `EmailTemplateService.render`, which escapes every `{{variable}}`
  substituted into `html_body` by default (`render`, confirmed at
  `email_template_service.py:4920`: only the subject and the text body pass
  `escape_html=False`); not a finding.
- **Settings: `GET /settings/feedback-forms`,
  `POST /settings/feedback-forms/starter` (`events.py:1317,1361`).** Both
  `events.manage`, both org-scoped (the form query filters
  `organization_id`; `create_starter_form` locks the organization row before
  checking for an existing form, so a double click makes one form, not two —
  pitfall #27/#36). The rating-question id a department later supplies in
  settings is validated against the chosen form's own fields and that it can
  be averaged (`OutreachFeedbackService.validate_settings`) before being
  stored, independently of this pass — not new, re-read to confirm the
  settings save that wires to it stays consistent.
- **`GET /outreach-calendar` (`events.py:1684`, `OutreachCalendarService`,
  new file).** `events.manage`. Range capped at `MAX_RANGE_DAYS` (93) and the
  query itself capped at `MAX_ROWS`, every query org-scoped; the linked
  request/staffing lookups it joins are also filtered on the same
  `organization_id`. No unbounded query (checklist §6).
- **`PUT /{event_id}/outreach-closeout` (`events.py:3386`,
  `CommunityEngagementService.set_outreach_closeout`).** `events.manage`.
  Event fetch is org-scoped and row-locked before any write; refuses a
  cancelled event, a non-outreach event, and an event that has not started.
  The client-supplied `apparatus_ids` list is validated one by one through
  `resolve_apparatus_ref(db, apparatus_id, organization_id)` — the same
  in-org FK check EC2-3 fixed for equipment-check's item loops — before any
  id is stored (pitfall #14c); an unresolvable id raises before anything is
  written. `materials` are merged case-insensitively with quantities summed
  into a fresh dict (pitfall #20, not a shallow-copy mutation). The audit log
  records counts and the photo-consent choice, never the free-text outcome
  note (checklist §5).
- **`create_staff_event_request` (`event_requests.py:834`, new).**
  `events.manage`. A coordinator entering a phone/email/in-person request on a
  caller's behalf. The optional `assigned_to` is validated in-org and
  `is_active` (the `ACTIVE_ACCOUNT_STATUSES` hybrid, not a literal `==
ACTIVE` — pitfall #32) before being stored, the same check `assign_request`
  already applies. `EventRequestSource.WEB` is excluded from the values this
  endpoint's schema accepts (`STAFF_ENTERED_SOURCES`), so a coordinator
  cannot misrepresent an entered request as one the public submitted.
- **`attach_request_apparatus_crew` (`event_requests.py:2156`, new).**
  Requires **both** `events.manage` and `apparatus_events.manage` — correctly
  AND-gated, not OR, since this both staffs a request and commits an
  apparatus's crew. The request is loaded org-scoped and locked
  (`_load_request_for_staffing`); the template id is resolved through
  `ApparatusEventService.attach_template`, which itself re-fetches the event
  locked and the template org-scoped before any write (already reviewed in
  depth at Feature 13/pass 24) — this route adds no new unscoped surface on
  top of it.
- **`GET/POST /{event_id}/staffing`, `GET /{event_id}/staffing/seats`,
  `POST /{event_id}/volunteer-call` (`events.py`, new) and
  `services/event_staffing_service.py` (new file, read in full).** The
  shared signup-sheet machinery for an outreach event created directly (no
  public request behind it) — same shape as a request's own sheet, which
  `event_request_service.py` already implements and this file calls into
  (`get_staffing_state`, `create_outreach_shift`, `validate_staffing_roles`,
  `volunteer_call_recipients`, all unchanged this window). `events.manage`
  gates every write; the one read route, `GET /{event_id}/staffing/seats`,
  is `events.view` (held by every member, by design — it names members, like
  the shift crew board) and additionally re-checks `can_see_draft` and
  `is_cancelled` before returning anything, matching the event detail route's
  own gate. `open_event_staffing` locks the event row before its
  read-then-write on `staffing_shift_id`, closing the same double-sheet race
  Scheduling's own open-shift code guards against (pitfall #27).
  `sync_volunteer_rsvps` is explicitly idempotent by construction — it
  compares current seat-holders against existing RSVPs and corrects rather
  than appends (pitfall #36, cited in its own docstring) — and is org-scoped
  throughout (`sheet_event`, the `ShiftAssignment`/`EventRSVP` queries).
- **`models/event_request.py`'s new `EventRequestSource` /
  `contact_email` nullable / `preferred_date_start`/`_end` → `Date`.**
  Reviewed as data-shape changes, not authorization surface — see Migrations
  below for how existing rows were settled.

### Re-verified standing items

- **EV-17, EV-23, EV-26, EV-30 — still fixed, unregressed.** Every file each
  one touches shows zero diff since pass 15 (confirmed above).
- **EV-31 — still fixed, unregressed.** `guest_headcount_reminder_service.py`'s
  diff in this window is exactly pass 15's own fix landing (it had not yet
  reached `main` at that pass's baseline) plus an unrelated report-name
  rename ("Community Engagement" → "Outreach Impact"); `can_record_headcount`
  still calls `user_has_permission`, not a hand-rolled permission loop.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged. The two new public feedback routes add their own
  rate limit (`_rate_limit_status_link`, 10/IP) rather than relying on it.
- **No new `.like()`/`.ilike()`, no new CSV export** (grep, 0 hits beyond
  the already-reviewed pair).

### Migrations reviewed in full

All `create_all`-table tolerant (pitfall #26 — each checks the table/column's
own presence before acting and is a no-op on a fresh install, which builds
these tables from the model instead) and idempotent (safe to run twice):

- **`5a41041e328b`** — `event_requests.contact_email` NOT NULL → nullable
  (a coordinator-entered request may have only a phone number), adds `source`
  (`String(20)`, `NOT NULL DEFAULT 'web'`, so every existing row is correctly
  attributed to the public form it actually came through — pitfall #35
  satisfied by the default rather than a backfill).
- **`c4e7a9d2f1b8`** — re-applies `5a41041e328b`'s two changes for an
  installation whose startup had stamped past it without running it (a
  documented `main.py` failure-recovery path); a no-op wherever the original
  already ran. Existing-row safety: identical to the migration it repeats.
- **`e016062a4127`** — `event_requests.preferred_date_start`/`_end`:
  `DateTime` → `Date`. Existing rows are settled _before_ the type change:
  a value already at UTC midnight keeps its date; any other value (only
  possible from a coordinator-entered request on the branch that preceded
  this revision) is read as UTC and converted to the department's own
  calendar date first, because MySQL strict mode refuses a lossy
  DATETIME→DATE conversion otherwise (pitfall #35 directly addressed, with
  the row-settling logic read in full above).
- **`9b73e3dcaec7`** — adds `events.staffing_shift_id`/`staffing_roles`,
  both nullable, no default.
- **`d1dfb6c68e9b`** — adds `events.outreach_outcome_note`/
  `outreach_apparatus_ids`/`outreach_materials`/`outreach_photos`, all
  nullable.
- **`c7e1a94d2f58`** — adds `event_rsvps.is_volunteer`
  (`Boolean NOT NULL DEFAULT false`); every existing RSVP correctly defaults
  to "not crew" (pitfall #35 satisfied by the default).
- **`e3b8d61f4a27`** — adds `events.volunteer_call_sent_at`, nullable.
- **`0a4667186b2d`** — creates `event_request_feedback`: `organization_id`
  CASCADE non-null, `request_id` CASCADE non-null **and unique** (the
  idempotency backstop for the submit path above), `form_id`/
  `form_submission_id` both `ondelete="SET NULL"` **and** `nullable=True`
  (pitfall #2 satisfied).
- **`d41f7a2c9e58`** — widens the email-template-type enum for
  `outreach_feedback_received`, the usual checked-both-tables,
  delete-before-narrow-on-downgrade pattern this repo's enum-widening
  migrations already use.
- Several merge revisions in this window (`c4e7a9d2f1b8`'s siblings,
  `c6c2a665a8fe`, `3f93727e84ba`, etc.) are no-op graph joins for unrelated
  features' forked heads, not reviewed individually; `main` now resolves to
  a single head (confirmed below).

### Verified good ✅ (pass 16)

- All five new authenticated routes requiring a client-supplied FK
  (coordinator on a staff-entered request, template id on a crew attach,
  apparatus ids on an outreach closeout) validate it in-org before storing,
  either directly or by calling into an already-reviewed helper.
- The two new public routes are token-gated exactly like the feature's
  existing public surface, rate-limited, answer uniformly on every
  unavailable state, and are idempotent by a unique-constraint backstop
  under a row lock.
- The one new `events.view`-gated read (`staffing/seats`) re-applies the
  event's own draft/cancellation visibility rules rather than assuming the
  permission alone is enough.
- No new unbounded query (the calendar read is range- and row-capped), no
  new seeded-grant change, no JSON-column shallow-copy mutation, no new
  `window.confirm`/`alert`/`prompt`, no new bare `toHaveBeenCalledWith()`.
- Every new nullable-data column and the one new table's `ondelete="SET
NULL"` pair are correctly `nullable=True`; the one column-type narrowing
  (`Date`) settles existing rows before altering, and the one new NOT NULL
  column (`is_volunteer`) carries a safe default.

### Completion gate (pass 16)

| Check                                                                                                                                                                                                | Result                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                                                                                                                      | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                                                                                                             | ✅ clean                                                          |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                                                                                                                          | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                    | ✅ 844 revisions, single head `e9cf8ab7e4e4`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                | ✅ 344 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                                                                                 | ✅ up to date                                                     |
| Scoped backend pytest (`-k "event or guest or rsvp or attendance or outreach or feedback"`)                                                                                                          | ✅ 3562 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, migration chain, `create_all`-table tolerance, account-status gates, log-call shape, baseline member grants) | ✅ 209 passed                                                     |
| `cd frontend && npm run typecheck`                                                                                                                                                                   | ✅ 0 errors                                                       |
| `cd frontend && npm run lint` (`eslint --max-warnings 10`)                                                                                                                                           | ✅ 0 errors, 0 warnings                                           |
| `npx vitest run` (this feature's modules/pages/components)                                                                                                                                           | ✅ 564 passed (48 files)                                          |

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core) — re-check `list_pull_requests` fresh rather than trusting this note.

---

## Pass 15 (2026-11-20) — real delta (postponement + guest headcount), 1 fixed (EV-31, rank-only organizer silently skipped the headcount reminder), 0 flagged

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` →
no reachable agents), consistent with every prior pass recorded in this
file. Step 0: PR #4465 (Feature 15, Scheduling, pass 15) had already
merged (`3734622d`); a fresh `list_pull_requests` (state=open) found 0
PRs with a `claude/security-review-*` head; row 16 (Events & requests)
confirmed the next `⬜` on a freshly re-read rotation table.

### Scope

Baseline `51e6e1b5` (PR #4119's merge, pass 14) to head `cf6e2f0d`
(current `main`). **1733 commits** landed repo-wide in that window;
diffing every declared file individually (not trusting the diff stat's
file list, per this file's own pass-13/14 note on scope gaps):

- **Real diff:** `events.py` (+391/-?, two new routes), `event_service.py`
  (+795/-39 — `postpone_event` and its helpers, training-details
  application, check-in orphan refusal), `event_request_service.py`
  (+126/- — three new list-enrichment helpers, an inactive-coordinator
  refusal), `event_attendance_petition_service.py` (+109/- — attendance-
  request review widened to fallback recipients), `event_organizer_service.py`
  (+26/- — the shared `may_decide_attendance_request` definition),
  `event_requests.py` (+32/-4), `event_guest.py` (+16/-13 — an
  already-landed member-email-enumeration fix), `models/event.py` (+15 —
  the three new nullable columns), `schemas/event.py`, `schemas/event_request.py`.
- **Zero diff:** `event_attendance_petitions.py` (route file; its service
  changed, the routes did not), `qr_check_in_analytics.py`.
- **Scope correction — two files added.** `services/community_engagement_service.py`
  (`load_event`, `set_guest_headcount` — newly called from the new
  `PUT /{event_id}/guest-headcount` route) and
  `services/guest_headcount_reminder_service.py` (new, the daily reminder
  task) are now this feature's own attack surface and are added to the
  declared list above; both read in full below. `app/mcp/tools/events.py`
  (MCP read tools; an already-landed draft-visibility fix) is also added —
  it was reachable from this feature's models/service before but had
  dropped out of the declared header.
- **Frontend real diff:** a large `EventForm` → `components/event-form/`
  refactor (`EventComposer.tsx`, `EventFormView.tsx`,
  `sections/*.tsx`, `useEventFormModel.ts`), a new
  `components/training-event/` wizard (`TrainingEventWizard.tsx` and
  steps), `EventDetailPage.tsx` (+166 — postponement/guest-headcount UI),
  `EventsPage.tsx` (+25), `AttendanceRequestsPage.tsx` (+15 — fallback-
  recipient routing), `events-settings/AttendanceSection.tsx`,
  `FormSection.tsx`, `PipelineSection.tsx`. Swept (grep, not a full read of
  every new file) for `window.confirm`/`alert`/`prompt`,
  `dangerouslySetInnerHTML` and bare `toHaveBeenCalledWith()`: zero hits
  in any file this feature declares.
- **Correctly out of scope** (matched an "event"/"attendance"/"guest"
  keyword search but owned elsewhere, already reviewed or scheduled under
  their own feature): `attendance_waiver_requests.py` and
  `attendance_waiver_service.py` (31 routes, Feature 18/Training
  extended's own surface — `event_service.py`'s `_void_waiver_requests`/
  `_reconfirm_waiver_requests_if_moved`/`_send_waiver_notices` are thin,
  already-org-scoped wrappers into it, reviewed below only at that call
  boundary), `meeting_waiver_requests.py` (Feature 24/Meetings),
  `election_attendance_service.py` (Feature 6/Elections),
  `attendance_dashboard_service.py` (backs `meetings.py`, not this
  feature's routes).

**Two new routes** (`grep -c '^@router\.'`: `events.py` 61 → 63;
`event_requests.py` 23, `event_attendance_petitions.py` 7,
`api/public/event_guest.py` 4, all unchanged):
`POST /{event_id}/postpone` and `PUT /{event_id}/guest-headcount`, both
reviewed below.

### Real changes reviewed

- **`POST /{event_id}/postpone` (`events.py:2138`,
  `EventService.postpone_event`, `event_service.py:1864`).** Gated
  `_authorize_event_admin` — the same org-scoped-fetch-before-permission-
  decision helper pass 12 already reviewed for `events.manage`/
  `training.manage` widening, unchanged here. The service re-fetches the
  event **org-scoped and row-locked** (`.with_for_update()`) before any
  write, refuses on a cancelled or finalized event, a past new start, or a
  pending attendance-approval request, checks the room for a conflicting
  booking, and is idempotent by construction (CLAUDE.md #36): resending
  the exact times an already-postponed event holds returns the row
  unchanged with no second notification round, checked at
  `event_service.py:1915-1920` before any mutation. `custom_fields` is
  cleared via `copy.deepcopy()` before reassignment (Pitfall #12), and the
  guest/RSVP check-in clear-out and the attendance-waiver void/reconfirm
  calls (`_void_waiver_requests`/`_reconfirm_waiver_requests_if_moved`,
  thin wrappers into Training's own `attendance_waiver_service`) are fed
  only ids drawn from the already-org-scoped, already-locked event and
  its own guest/RSVP rows — never a client-supplied id.
- **`PUT /{event_id}/guest-headcount` (`events.py:3114`,
  `CommunityEngagementService.set_guest_headcount`,
  `community_engagement_service.py:514`).** Gated
  `require_permission("events.manage")` directly. The service's fetch is
  org-scoped **and row-locked** before mutating, refuses a cancelled
  event, a non-outreach event (`is_outreach_event`, itself org- and
  id-scoped, `dashboard_widget_service.py:66`) and a count before the
  event has started. `organization_id` is server-derived
  (`current_user.organization_id`) at every call site; never read from
  the client.
- **`event_requests.py`'s `list_event_requests` enrichment
  (`staffing_counts_by_request`, `short_notice_request_ids`,
  `user_names_by_id`, all new in `event_request_service.py`).**
  `staffing_counts_by_request` and `user_names_by_id` filter
  `organization_id` directly on their own queries. `short_notice_request_ids`
  does not — it has no org filter of its own — but its one call site
  (`event_requests.py:647`) feeds it only ids drawn from `requests`, a
  list already filtered `EventRequest.organization_id ==
current_user.organization_id` a few lines above
  (`event_requests.py:628-630`). This is CLAUDE.md pitfall #14's
  accepted "(b)" shape — resolved through an already-org-scoped parent —
  not a bare id read, and the function has exactly one caller, confirmed
  by `grep -rn "short_notice_request_ids(" backend/app/`. Not a finding.
- **`assign_request` refuses a former member as coordinator
  (`event_requests.py`, new).** `if not assignee.is_active and
str(data.assigned_to) != str(event_request.assigned_to)`, using the
  `User.is_active` hybrid property (`ACTIVE_ACCOUNT_STATUSES`), not a
  literal `== ACTIVE` — correct per CLAUDE.md pitfall #32. Re-assigning
  the request's existing (now-departed) assignee is deliberately still
  allowed, which is consistent with how this repo treats "keep what's
  already there" elsewhere.
- **Attendance-request review widened to fallback recipients
  (`event_organizer_service.py`'s new `may_decide_attendance_request`;
  `event_attendance_petition_service.py`'s new `may_review` and the
  widened `list_pending_for_reviewer`).** "Who may be asked" and "who may
  decide" are one definition — `attendance_request_recipients`, called
  from both sides (CLAUDE.md pitfall #29) — and the requester is excluded
  from their own recipient list (`exclude_user_id=requester_id`) before
  the decider check runs. The self-decision refusal survives unchanged
  and is still checked unconditionally, independent of which path
  admitted the reviewer: `_assert_may_decide` (now `async`, correctly
  `await`ed at both call sites, `approve_petition`/`decline_petition`)
  calls `may_decide_attendance_request` first, then separately asserts
  `str(petition.user_id) != str(reviewer.id)` — read in full at
  `event_attendance_petition_service.py:598-614`. `may_review`'s own
  petition query filters `EventAttendancePetition.organization_id ==
str(event.organization_id)`.
- **`event_guest.py`'s `link_guest_lookup` — already landed, re-confirmed
  good, not a new finding.** The public guest check-in lookup used to tell
  a caller "this is a department member account, use the member QR code"
  for a member's email and a generic not-found message otherwise — a
  member-email-enumeration oracle on an unauthenticated endpoint. Both
  cases now answer identically (`GuestCheckInService.LOOKUP_NOT_FOUND`,
  `not_found_message`); the audit row still records the true outcome
  server-side. Fixed by the feature's own commits, not by this rotation.
- **`mcp/tools/events.py`'s `_may_see_drafts`/`_visible_event` — already
  landed, re-confirmed good, not a new finding.** An MCP/OAuth connection
  carrying a member's permissions could previously read a draft event's
  content via `get_event`/`get_event_content` regardless of
  `events.manage` (the HTTP API already gated drafts on it). Both a
  missing event and a draft the caller may not see now raise the same
  `ValueError("Event not found")`, so a draft's id confirms nothing. A
  service-key connection (no member behind it) is unaffected, matching
  every other MCP tool's department-wide-by-design reach.

### EV-31 — LOW — the guest-headcount reminder's eligibility check missed rank-only permission grants — ✅ FIXED

**Where:** `backend/app/services/guest_headcount_reminder_service.py`,
`can_record_headcount` (new this window).

**What:** The function re-derived permission resolution instead of calling
the shared `user_has_permission` (`app/api/dependencies.py`):

```python
def can_record_headcount(user: User) -> bool:
    granted: set[str] = set()
    for role in user.roles or []:
        granted.update(role.permissions or [])
    return permission_matches(EVENT_MANAGER_PERMISSION, granted)
```

`user.roles` is a synonym for `user.positions` (`models/user.py:702`), so
this correctly captured position-granted permissions, but
`user_has_permission` → `_collect_user_permissions`
(`app/api/dependencies.py:64-86`) additionally merges
`get_rank_default_permissions(user.rank)` and expands legacy permission
aliases. CLAUDE.md pitfall #23 documents why the rank path is not
redundant with positions: a position's stored permission list is a
point-in-time copy of its rank's defaults, not a live reference, so a
user holding a rank's `events.manage` grant only through that rank (no
position of their own carries it, or their position predates a later
registry change) reads as ineligible under the local reimplementation
while `require_permission("events.manage")` on the actual save endpoint
admits them without issue. This is the same class of bug pitfall #29
names — a second definition of an existing rule, free to drift from the
first.

**Failure scenario:** a Fire Chief (rank `fire_chief`, which carries
`events.manage` in `OPERATIONAL_RANKS`'s defaults) runs an outreach event
as its organizer, holding no position of their own that lists
`events.manage` explicitly. The event ends with no headcount recorded.
`GuestHeadcountReminderService.send_reminders` loads them as a candidate
organizer, calls `can_record_headcount`, gets `False`, falls through to
the creator (who may not exist or may also fail the same check), and in
the worst case reminds nobody — a real event the Community Engagement
report will under-count, with no signal to the one person who could have
fixed it. Not an authorization bypass (the gap is under-, not
over-inclusive — nobody gains access they should not have), so severity
is kept at LOW rather than a tenancy/authz finding.

**Fix:** `can_record_headcount` now calls `user_has_permission(user,
EVENT_MANAGER_PERMISSION)` directly — the same helper
`event_organizer_service.py` and `event_attendance_petition_service.py`,
this feature's own sibling files, already use for every other
`events.manage` check. The now-unused `permission_matches` import is
removed.

**Guard test:**
`backend/tests/test_guest_headcount_reminders.py::TestWhoIsReminded::
test_an_organizer_whose_events_manage_comes_only_from_rank_is_reminded` —
an organizer created with `rank="fire_chief"` and no position of their
own, confirmed to fail against the pre-fix code (the reminder's
`events`/`emails`/`notifications` counts were `(0, 0, 0)` instead of
`(1, 1, 1)`, per CLAUDE.md pitfall #37), then verified to pass after the
fix.

### Re-verified standing items

- **EV-17 — still fixed, unregressed.** Zero diff on
  `download_event_attachment`/`delete_event_attachment` this window.
- **EV-23 — still resolved**, zero diff on `rsvp_to_series`/
  `_evaluate_session_phase_warning`.
- **EV-26 — still fixed, unregressed.** Zero diff on
  `location_service.py::check_overlapping_events`; `postpone_event` calls
  the same guard before moving an event's time.
- **EV-30 — still fixed, unregressed.** Zero diff on
  `delete_event_attachment`'s `others` query.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged; `status_token` hash-at-rest (pass 14) unaffected.
- **`ondelete="SET NULL"` nullability** — the three new `events` columns
  (`postponed_at`, `postponed_from_start`, `postponement_reason`,
  `guest_headcount`) are plain nullable data columns, not FKs.
- **No new `.like()`/`.ilike()`, no new CSV export** (grep, 0 hits beyond
  the already-reviewed pair).

### Migrations reviewed in full

Three new migrations touch this feature's tables, all `create_all`-table
tolerant (pitfall #26), idempotent, and vacuous on existing rows (nothing
to backfill — pitfall #35 is satisfied by there being no narrowing step
at all):

- **`09f0171ccf5e`** — adds `events.postponed_at`/`postponed_from_start`/
  `postponement_reason`, all nullable, no default. Adds each column only
  if absent; downgrade drops them.
- **`790a86084359`** — adds `events.guest_headcount` (nullable `Integer`,
  no default). Adds only if absent; downgrade drops it.
- **`73f64017f9e2`** — widens `email_templates.template_type` and
  `scheduled_emails.template_type` to add the `guest_headcount_reminder`
  enum value. Checks both tables' current enum values before altering;
  downgrade deletes rows of the new type first, then narrows the enum
  back (the correct order — narrowing before deleting would fail/truncate
  instead).

**Known, already-tracked condition — not duplicated here.**
`validate_migrations.py --strict` reports **three** Alembic heads on
`main` (`0c22a95b94b8`, `73f64017f9e2`, `a6c3e8d17f42`) — the last of
these is this feature's own `790a86084359`-descended migration above,
forked against two unrelated features' migrations that landed the same
day. Three open PRs (#4467, #4468, #4469) already carry a no-op merge
revision resolving this; adding a fourth here would only add to that
collision. This pass's local test database was built with
`alembic upgrade heads` (upgrading through all three heads) followed by
`scripts/repair_schema.py`, which is sufficient to run the scoped suite
below; it does not stand in for the single-head fix landing on `main`.

### Route inventory

**`events.py`: 61 → 63** (`POST /{event_id}/postpone`,
`PUT /{event_id}/guest-headcount`, both reviewed above).
**`event_requests.py`: 23, unchanged. `event_attendance_petitions.py`: 7,
unchanged. `api/public/event_guest.py`: 4, unchanged.** Confirmed by
`grep -c '^@router\.'` against each file, not the diff stat. Full-repo
route count (`check_route_permissions.py --strict`, below): 327, 0
errors/warnings — all three frontend route registries agree, and no new
page was added this window (the new routes are actions on the existing
event detail page, not new pages).

### Verified good ✅ (pass 15)

- Both new routes (`postpone`, `guest-headcount`) are org-scoped,
  row-locked before mutation, and — for postponement — idempotent by
  construction (pitfall #36).
- The attendance-request review widening keeps "who is asked" and "who
  may decide" as one definition and the self-decision refusal survives,
  checked unconditionally regardless of which path admitted the reviewer.
- The three new migrations are `create_all`-tolerant, idempotent, and
  need no row backfill.
- Two real security-positive fixes landed by the feature's own commits
  this window (the guest-lookup enumeration oracle, the MCP draft-
  visibility gap) — re-verified, not claimed as this rotation's own.
- No new unbounded query, no new CSV export, no new seeded-grant change,
  no JSON-column shallow-copy mutation (the one new JSON-column write,
  `guest_headcount_reminder_service.py`'s reminder marker, assigns a
  brand-new dict rather than mutating in place), no new client-supplied
  FK accepted without an in-org check.

### Completion gate (pass 15)

| Check                                                                                                                                                                                                                        | Result                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0)                                                                                                                                                                                        | ✅ 0 violations                                                                                                                                                           |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                                                               | ✅ clean (3309 files)                                                                                                                                                     |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                                            | ✅ clean                                                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                            | ⚠️ 3 heads — known, already tracked by open PRs #4467/#4468/#4469 (see above); not this feature's migration at fault beyond being one of the three forked tips            |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                                        | ✅ 327 routes, 0 errors, 0 warnings                                                                                                                                       |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                                            | ✅ up to date                                                                                                                                                             |
| `python3 -m pytest tests/ -k "event or guest or rsvp or attendance"`                                                                                                                                                         | ✅ 2894 passed, 1 pre-existing environment-only skip (`py_vapid`) — includes EV-31's guard test                                                                           |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, `create_all`-table tolerance, migration chain, baseline member grants, logging escaping, log-call-shape sweep, account-status gates) | ⚠️ 215 passed, 2 failed — both `test_alembic_migrations.py`'s single-head checks, failing on the same pre-existing three-head fork above, not newly broken by this change |
| `npm run typecheck`                                                                                                                                                                                                          | ✅ 0 errors                                                                                                                                                               |
| `npm run lint` (`eslint --max-warnings 10`)                                                                                                                                                                                  | ✅ 0 errors, 0 warnings                                                                                                                                                   |
| `npx vitest run` (this feature's modules/pages/components)                                                                                                                                                                   | ✅ 663 passed (42 files)                                                                                                                                                  |

**Environment note:** this sandbox's local MariaDB had to be rebuilt for
this pass — `alembic upgrade head` fails outright on the three-head fork
above, so the scoped test database was built with
`alembic upgrade heads` (all three heads) followed by
`scripts/repair_schema.py` (adds the ~65 model-only columns/tables
`alembic` never creates, CLAUDE.md pitfall #26 — `events.is_draft` among
them). The first attempt, before running `repair_schema.py`, produced 493
failures/317 errors purely from the missing columns; recorded here so a
future pass does not mistake that for a real regression.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17
(Training core) — re-check `list_pull_requests` fresh rather than
trusting this note.

---

## Pass 14 (2026-11-08) — real delta (owner-decision batch work), 0 fixed, 0 new findings

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents` →
"No reachable agents"), consistent with every prior pass recorded in this
file and in `PROGRESS.md`. Step 0: PR #4115 (Feature 15, Scheduling, pass 14) had just merged (`df47203d`); a fresh `list_pull_requests`
(state=open) found 0 PRs with a `claude/security-review-*` head; row 16
(Events & requests) confirmed the next `⬜` on a freshly re-read rotation
table.

### Scope

Baseline `cfce6ba2` (PR #3931's merge, pass 13) to head `df47203d`
(current `main`). **687 commits** landed repo-wide in that window; diffing
every declared file individually against it (not trusting the diff
stat's file list, per this file's own pass-13 note on scope gaps):

- **Real diff:** `api/v1/endpoints/event_requests.py` (+8/-4, a token
  lookup moved from the token to its hash), `models/event_request.py`
  (+40/-4 across two commits — the same token hashing, plus an unrelated
  FK `ondelete` change owned by Locations), `api/v1/endpoints/events.py`
  (+24/-3, a read-only attendance-linkage flag), `services/event_service.py`
  (+23/-10 across three commits — a membership-tier fix, a missing
  response field, and a comment correction), `api/public/event_guest.py`
  and `services/guest_check_in_service.py` (a locking fix, already
  reviewed and merged under a different feature's pass — see below).
- **Zero diff:** `events.py`'s attachment handlers (`download_event_
attachment`, `delete_event_attachment` — EV-17/EV-30's own code),
  `event_attendance_petitions.py`, `event_request_service.py`,
  `event_attendance_petition_service.py`, `event_organizer_service.py`,
  `qr_check_in_analytics.py`, `models/event.py`,
  `location_service.py::check_overlapping_events` (EV-26's guard),
  `GuestEmailSignIn.tsx`, `AttendanceRequestsPage.tsx`,
  `EventCheckInMonitoringPage.tsx`.
- **Frontend real diff:** `modules/events/routes.tsx` (+7/-1 — the
  existing `/events/:id/check-in` route gains its own, inner
  `<ProtectedRoute>` wrapper. **Not itself LOC-37** — that finding is a
  different route, `/locations/:locationId/check-in` (`RoomCheckInPage`,
  the generic room-tag check-in page, fixed under Locations & kiosk's
  own pass per `FAC-12`). At baseline `cfce6ba2`,
  `getEventsRoutes()` — and so this route — already sat inside
  `App.tsx`'s parent-level `<ProtectedRoute>` wrapping the whole
  `AppLayout` tree (confirmed by reading `App.tsx` at that commit), so
  the inner wrapper does not repair a missing redirect or return
  destination (Copilot review correction: an earlier draft of this
  section described it as fixing a UX gap, which it is not). It makes
  the existing authentication requirement explicit at this specific
  route, which the added comment ties to the LOC-37 flow: this page is
  where a room's NFC-tag check-in forwards to, so it is named here for
  that reader rather than for any gap of its own. The backend
  `POST /{event_id}/self-check-in` this page calls required
  `get_current_user` before and after this change regardless — read at
  `events.py:3150-3158`. `pages/events-settings/`
  (`PublicRequestsOverview.tsx` new, `OutreachSection.tsx`/
  `PipelineSection.tsx`/`index.ts`/`types.ts` reorganized around it — a
  pure UI grouping of already-reviewed settings, no new endpoint),
  `EventDetailPage.tsx` (+11, wires the new attendance-linkage card),
  `components/event-detail/SessionAttendanceRequirements.tsx` (new, +141
  — reviewed below), `TrainingSessionLinkageCard.tsx` (+7),
  `EventAttendancePetitionPrompt.tsx` (1-line layout tweak).

**No scope gap this pass** — the five files pass 13 found missing from
the declared header (`EventAttachmentsList.tsx`,
`EventAttendancePetitionPrompt.tsx`, `EventAttendancePetitionsCard.tsx`,
`EventsPage.tsx`, `events-settings/EmailSection.tsx`) are still named in
the header above and all were checked against this window's diff
individually (all zero or trivial, as listed).

**Route count unchanged.** `grep -c '^@router\.'`:
`events.py` 61, `event_requests.py` 23, `event_attendance_petitions.py`
7, `event_guest.py` 4 — all identical to pass 13. Neither frontend diff
this window (`modules/events/routes.tsx`'s `ProtectedRoute` wrapper, or
the `events-settings/` reorganization) adds a route to a page that did
not already exist — confirmed by the unchanged backend counts and by
`check_route_permissions.py --strict` below reporting the same 305-route
baseline this watchdog iteration's own Scheduling pass (PR #4115) just
recorded.

### Real changes reviewed

- **`EventRequest.status_token` hashed and encrypted at rest (owner
  decision 2026-11-01, migration `e429ae62992e`).** The public
  `/event-request/status/<token>` bearer token was stored in plaintext
  and matched with `=` (`EventRequest.status_token == token`); a
  database dump or backup held every live link. It now mirrors the
  already-reviewed membership-pipeline pattern (PP-6, migration
  `f7c09cfec5b0`): `status_token_hash` (SHA-256, unique, indexed) is the
  only column a lookup matches on
  (`backend/app/api/v1/endpoints/event_requests.py:418,525`,
  `check_request_status` and `public_cancel_request`), and
  `status_token` itself is widened to `TEXT` and AES-256-GCM encrypted
  via `EncryptedText`, kept only because the coordinator's **Copy status
  link** control on `get_event_request` (`events.manage`-gated,
  org-scoped fetch) still has to show it in plaintext. A SQLAlchemy
  `@validates("status_token")` keeps the hash in step on every write,
  including rotation; the token is issued in `__init__` rather than a
  column default, since a default fires at INSERT and would bypass the
  validator — confirmed by reading `models/event_request.py:240-251` and
  its test, `test_event_request_status_token_at_rest.py`
  (`TestHashFollowsTheToken`, 5 cases).
  - **Migration reviewed against rows (Pitfall #35):** `e429ae62992e`
    widens the column before writing ciphertext into it, re-derives each
    existing row's hash from its own stored plaintext, is re-runnable
    (a value it already encrypted decrypts back cleanly; one it has not
    raises `InvalidToken` and is treated as legacy plaintext instead), and
    is guarded on `event_requests` existing (it is one of the 65
    `create_all`-only tables, Pitfall #26). Downgrade decrypts back to
    plaintext and restores the old column/index, given the same
    `ENCRYPTION_KEY`. Two distinct checks, not one end-to-end test:
    `TestMigrationAgainstRows` runs `upgrade()`/`downgrade()` against rows
    (legacy plaintext, already-encrypted, re-run); `TestStoredForm::
test_a_link_sent_before_the_upgrade_still_opens` does not call the
    migration at all — it writes the post-migration shape directly
    (`encrypt_data(legacy)` + its hash) and then proves the status
    endpoint opens by the original token against that shape.
  - **No other reader left comparing the plaintext column.** Grepped
    every `status_token` reference repo-wide
    (`grep -rn status_token backend/app`): the only two SQL comparisons
    left are the two hash-based ones above; every other hit is either the
    unrelated membership-pipeline token (its own, already-hashed column)
    or this feature's own issuance/return of the plaintext to its owner
    (the submitter at creation, the coordinator via `events.manage`).
- **`event_location_id` FK moved `SET NULL` → `RESTRICT`
  (`models/event_request.py`).** Owned by the Locations feature (owner
  decision 2026-11-01: deleting a location now deactivates it instead,
  so six referencing FKs including this one no longer orphan silently to
  NULL). Out of this feature's scope to re-review in full — it is
  Locations & kiosk's (Feature 32) territory — but checked for breakage
  here: nothing in `event_request_service.py` or the event-request
  schemas assumes `event_location_id` goes NULL on a location delete, so
  the tightened FK cannot surface as a 500 in this feature's own code.
- **`events.py` gains a read-only attendance-linkage flag
  (`counts_toward_attendance` on `list_events`, `list_missed_mandatory_
events`, `get_event`).** Resolved via
  `TrainingSessionService(db).events_counting_toward_attendance(event_ids,
organization_id)` (Training's own file) — org-scoped on
  `TrainingSession.organization_id`, fed only the already-org-scoped
  event ids this feature's own queries produced, and returns a bare
  membership set (no row data), so a cross-org mismatch could at worst
  mis-flag a badge, never leak another org's data. Verified by reading
  `training_session_service.py:247-270`.
- **`SessionAttendanceRequirements.tsx` (new component) calls
  `PUT /training-sessions/{id}/attendance-requirements`.** Training's own
  route (`training_sessions.py:383-399`), deliberately gated
  `require_permission("events.manage")` (an event-side editorial action
  on a training session) rather than a training permission — matches the
  frontend's own `canManage` prop comment exactly, so no
  frontend/backend permission mismatch. The service method
  (`set_attendance_requirements`) re-fetches the session org-scoped
  before writing and validates every `requirement_id` against the org via
  `_attendance_requirements_valid` before linking (XC-1). Read
  opportunistically since it is a new entry point reached from this
  feature's UI; the full Training-core review is Feature 17's own pass.
- **Guest check-in double-confirm race (`event_guest.py`,
  `guest_check_in_service.py`) — already reviewed and fixed under a
  different feature's pass.** This landed as part of Feature 32
  (Locations & kiosk) pass 12's own PR
  (`security(locations-kiosk): 1 fix, 0 new flagged`, commit `2408b571`),
  which found `check_in_known_prospect` deciding `already_checked_in`
  from a separate, unlocked read before calling the already-locked
  `check_in_guest`, and fixed it by having `check_in_guest` return the
  value it derives under the event row's lock. Re-read here since it
  touches this feature's own declared files: the fix follows this repo's
  established lock-then-locking-read shape (Pitfall #27) exactly, matches
  the unrelated, separately-fixed double-tap race in
  `guest_check_in_service.py`'s main `check_in_guest` path (also already
  reviewed, pass 13, via `test_guest_check_in_race.py`), and ships its
  own red-then-green verification per the originating pass's commit
  message. No new finding; re-confirmed consistent rather than re-derived.
- **Two low-risk `event_service.py` fixes:** a missing
  `allow_guest_check_in` key in `get_qr_check_in_data`'s response (the QR
  page silently read the schema default of `False`, so a manager was
  told guest check-in was off when it was on — a correctness bug, not an
  authorization one: the guest token itself stays out of this payload,
  unchanged, per the fix's own comment), and `_was_expected_at`
  (`event_service.py:888-931`) moving from a direct
  `user.membership_type not in required_types` comparison to
  `member_holds_tier(user, required_types)` (an
  administrative member on a tiered membership_type no longer reads as
  exempt from an event mandatory for their tier — a scope correction
  within already-authenticated, already-org-scoped request handling, not
  a new authorization boundary).
- **`f4583df5025b` — clears reminder/validation markers a recurring
  series save had copied onto later occurrences (owner decision
  2026-11-01), directly touching `events.custom_fields`.** Reviewed in
  full since it is in-scope (this feature's own JSON column) and
  abuse-resistance-adjacent (Pitfall #36, never send a notice twice):
  raw-SQL `UPDATE` (so no ORM shallow-copy risk, Pitfall #12), guarded on
  `events`/`organizations` existing, only clears an interval whose
  threshold (computed the way `run_event_reminders` computes it, frozen
  at the values the task used the day this migration ran) is still in the
  future **and** no `notification_logs` row proves it was actually sent —
  the second condition is what keeps a marker that is real (the event
  was rescheduled later after its reminder went out) from being wrongly
  cleared and the notice re-sent. **Caveat, not covered by the migration
  (flagged by Copilot review, verified against `retention_service.py:
78-86,225-251`): `notification_logs` is department-configurable down
  to a 30-day floor (`min_days=30`), kept forever only by default. A
  purged log is indistinguishable from "never sent" to this migration's
  `_logged()` check, so an occurrence whose reminder log was already
  purged and which is _then_ rescheduled further into the future could
  have a genuine marker wrongly cleared, risking a duplicate reminder.**
  Narrow in practice (needs both a non-default short retention and a
  reschedule after purge, for a migration that runs once), but a real
  gap in the guarantee as stated, not merely a documentation omission —
  recorded here rather than treated as a new in-scope finding, since
  fixing it means changing `f4583df5025b` itself, a migration outside
  this docs-only PR's safe-fix bar. Non-numeric/malformed markers and
  rows whose `custom_fields` is not a JSON object are left untouched
  rather than raising. Downgrade is correctly irreversible (which
  markers were copies is not recorded anywhere) and says so. Has its own
  321-line test file, `test_clear_copied_event_markers_migration.py`,
  which passed in this pass's scoped run below.

### Re-verified standing items

- **EV-17 — still fixed, unregressed.** Zero diff on
  `download_event_attachment`/`delete_event_attachment` this window.
- **EV-23 — still resolved**, zero diff on `rsvp_to_series`/
  `_evaluate_session_phase_warning`.
- **EV-26 — still fixed, unregressed.** Zero diff on
  `location_service.py::check_overlapping_events` or its three call
  sites — the only `location_service.py` diff this window is the
  unrelated FK/RESTRICT work above.
- **EV-30 — still fixed, unregressed.** Zero diff on
  `delete_event_attachment`'s `others` query.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged; now additionally protected by the hash-at-rest
  change above, which is orthogonal (defends the stored token, not the
  lookup rate).
- **`ondelete="SET NULL"` nullability** — no new `SET NULL` FK this
  window; the one FK change above moved the opposite direction, to
  `RESTRICT`, and `event_location_id` stays `nullable=True` regardless.
- **No new `.like()`/`.ilike()`, no new CSV export** (grep, 0 hits beyond
  the already-reviewed `import_events_csv`/`SafeCsvWriter` pair).

### Route inventory

**Unchanged from pass 13** — `events.py` 61, `event_requests.py` 23,
`event_attendance_petitions.py` 7, `api/public/event_guest.py` 4.
Confirmed by `grep -c '^@router\.'` against each file, not the diff stat.
Full-repo count 305 (up from 289 at pass 13, from other features'
concurrent work in this window, including this watchdog iteration's own
prior Scheduling pass), 0 errors/0 warnings
(`check_route_permissions.py --strict`, below).

### Verified good ✅ (pass 14)

- The status-token hash-and-encrypt change closes a real at-rest
  disclosure gap using an already-vetted pattern, with dedicated tests
  (unit + integration + a migration-against-rows test) that were already
  in place before this pass started.
- The new attendance-linkage UI and its backend call both stay inside
  already-established org-scoping and permission boundaries; no new
  authorization surface.
- The reminder-marker migration checks `notification_logs` before
  clearing anything — but see the caveat above: that guard only holds
  while the matching log survives, and `notification_logs` retention is
  department-configurable down to 30 days, so it is not an unconditional
  Pitfall #36 guarantee.
- No new route, no new unbounded query, no new CSV export, no new seeded
  grant change, no JSON-column shallow-copy mutation, no new
  client-supplied FK accepted without an in-org check.

### Completion gate (pass 14)

| Check                                                                                                                                                                                                  | Result                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0)                                                                                                                                                                  | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                                                                         | ✅ clean (3033 files)                             |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                                                                      | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                      | ✅ single head `78f196079c95`, 749 revisions      |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                                                                  | ✅ 305 routes, 0 errors, 0 warnings               |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                      | ✅ up to date                                     |
| `python3 -m pytest tests/ -k "event or guest or rsvp or attendance"`                                                                                                                                   | ✅ 2233 passed, 1 pre-existing skip (`pywebpush`) |
| Standing guard suites (org-scoping ratchet, capacity locking, LIKE escaping, CSV sweep, `create_all`-table tolerance, migration chain, baseline member grants, logging escaping, log-call-shape sweep) | ✅ 195 passed                                     |
| `npm run typecheck`                                                                                                                                                                                    | ✅ 0 errors                                       |
| `npm run lint` (`eslint --max-warnings 10`)                                                                                                                                                            | ✅ 0 errors, 0 warnings                           |
| `npx vitest run` (this feature's modules/pages/components)                                                                                                                                             | ✅ 303 passed (19 files)                          |

**Environment note:** this sandbox's `python3` (3.11) has neither
`sqlalchemy` nor the rest of the backend's dependencies importable;
`flake8`/`black`/`isort` (standalone CLIs on `PATH`) ran fine against it,
but `validate_migrations.py`, `check_route_permissions.py`,
`generate_schema_docs.py` and `pytest` all needed `python3.13`
specifically, which has the project's dependencies installed. Flagged
explicitly per the skill's rule rather than silently reporting a gate
that ran against the wrong interpreter.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17
(Training core) — re-check `list_pull_requests` fresh rather than
trusting this note.

---

## Pass 13 (2026-11-02) — near-zero delta (5 real files of 351 commits in scope), 1 fixed (EV-30, cross-org file-retention gap), 0 flagged

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable. Step 0: `main`'s
tip (`4d87a43bb`) is PR #3930's merge (Feature 15, Scheduling, pass 13);
`list_pull_requests(state=open)` returned 0 PRs whose head branch starts
with `claude/security-review-`. Row 16 (Events & requests) confirmed the
next `⬜` on a freshly re-read rotation table.

### Scope

Baseline `63ecd45c5` (PR #3841's merge, pass 12). **351 non-merge commits**
landed repo-wide; diffing every declared file individually:

- **Real diff:** `api/public/event_guest.py` (+1/-1, a rename only),
  `services/guest_check_in_service.py` (+26/-1), frontend
  `pages/AttendanceRequestsPage.tsx`, `pages/EventCheckInMonitoringPage.tsx`
  (both pure shared-component layout swaps, `split-row`/`StatGrid`, no
  behavior change), `pages/EventDetailPage.tsx` (+49, wires an existing,
  already-reviewed attachment feature's upload/delete into the UI — see
  below).
- **Zero diff:** `events.py`, `event_requests.py`,
  `event_attendance_petitions.py`, `event_service.py`,
  `event_request_service.py`, `event_attendance_petition_service.py`,
  `event_organizer_service.py`, `qr_check_in_analytics.py`, `models/event.py`,
  `models/event_request.py`, `GuestEmailSignIn.tsx`.

**Scope gap found and closed.** `git diff --name-status` against the full
351-commit window, filtered for "event"/"guest"/"rsvp"/"attendance", turned
up five frontend files this feature's declared scope had never named:
`EventAttachmentsList.tsx` (+test, new upload/delete controls),
`EventAttendancePetitionPrompt.tsx`, `EventAttendancePetitionsCard.tsx`
(both pure `split-row` layout swaps), `pages/EventsPage.tsx` (a new
`?range=next-30-days` deep-link preset) and
`pages/events-settings/EmailSection.tsx` (layout swap) — all five existed in
scope before (named in earlier passes' "scope correction" sections) but had
dropped out of this file's own declared-scope header. All five are read in
full below and the header above is corrected to name them.

Also found in the window, correctly **out of scope**: a new migration and
service change for `shift_attendance` (scheduling/equipment-check's own
`uq_shift_attendance_shift_user` constraint — Feature 14's territory, not
this feature's) and a change to `attendance_dashboard_service.py` (Feature
24/29's file, backs `meetings.py` routes, not `events.py`) — both matched
the "attendance" keyword search but are owned, and already reviewed,
elsewhere. Also two files in other modules that merely _call_ this
feature's read-only list endpoint (`FundraisingEventsPage.tsx`,
`LinkedEventsSection.tsx`) — layout and an unrelated permission narrowing
in their own module, not this feature's surface.

**No new route.** `grep -c '^@router\.'` against all four backend route
files: `events.py` 61, `event_requests.py` 23,
`event_attendance_petitions.py` 7, `event_guest.py` 4 — all unchanged from
pass 12. Full-repo route count (`check_route_permissions.py --strict`,
below): 289, up from 280 at pass 12 (unrelated routes from other features'
concurrent work in the same 351-commit window).

### Real changes reviewed

- **Guest check-in race fix (`guest_check_in_service.py`,
  `tests/test_guest_check_in_race.py`, new).** A double-tap of the guest
  QR code, or a retry of a POST that timed out after it was processed,
  previously could both read "no existing attendee" and both insert,
  double-counting a guest. Fixed per Pitfall #27's shape: `_lock_event`
  takes the **event** row's lock first (`SELECT ... WHERE id = ... AND
organization_id = ... FOR UPDATE`, org-scoped), then
  `_find_existing_attendee` is itself a locking read
  (`for_update=True`) so it answers from the state committed by whichever
  request got the lock first, not the pre-lock snapshot. Read in full;
  matches the capacity-locking pattern `test_capacity_locking.py` already
  enforces elsewhere. The companion rename
  (`check_in_window_state` → `guest_sign_in_state`) is pass 12's own
  centralization finishing its last call site — no behavior change,
  confirmed by reading both the old and new definitions were
  byte-identical bodies under the new name.
- **Event attachments wired into the UI (`EventDetailPage.tsx`,
  `EventAttachmentsList.tsx`).** The backend upload/list/download/delete
  endpoints (`events.py:3467-3701`) are not new — they predate this
  feature's declared-scope header (an oversight this pass corrects) and
  already carry a fixed HIGH finding, **EV-17** (cross-tenant read via a
  client-authored `file_path`), re-verified unchanged below. What is new
  this window is only the manager-facing **upload** and **delete**
  controls on the event detail page, which did not exist before (the
  backend has accepted uploads since EV-17 was fixed; nothing on screen
  could send one). Reviewed as new UI surface against an already-hardened
  backend:
  - **Auth (§1/§2):** both new handlers (`handleAttachmentUpload`,
    `handleAttachmentDelete`) are rendered only behind `canManage`
    (`events.manage`), and the server independently re-checks
    `require_permission("events.manage")` on both routes — the client gate
    is convenience, not the boundary.
  - **Injection/output (§4):** the new list/upload control
    (`EventAttachmentsList.tsx`) renders every filename through plain JSX
    interpolation; no `dangerouslySetInnerHTML` (grep, 0 hits). The delete
    confirmation goes through `useConfirm()`, not `window.confirm`
    (Pitfall #16).
  - **Found and fixed — EV-30 (MED): the delete endpoint's "is this file
    still referenced by another event?" check was not org-scoped.** See
    below.
- **`EventsPage.tsx`'s `next-30-days` deep link.** A pure client-side
  filter preset (`?range=next-30-days` → a `start_after`/`start_before`
  window computed from `getTodayLocalDate()`/`localToUTC()`, both
  ESLint-sanctioned date utilities — no banned locale method, no raw
  `Date` arithmetic crossing a timezone boundary). Feeds the existing,
  already-reviewed `GET /events` list endpoint with existing, already
  client-exposed query parameters (`start_after`, `start_before`,
  `include_drafts`, `limit`) — no new backend parameter, no new
  permission surface. `include_drafts` is still only a request; the
  server decides independently who may actually see a draft.

### EV-30 — MED — `delete_event_attachment`'s cross-event reference count was not org-scoped — ✅ FIXED

**Where:** `backend/app/api/v1/endpoints/events.py`, `delete_event_attachment`
(the `others` query, originally ~3672-3679).

**What:** Before removing an attachment's file from disk, the endpoint counts
how many _other_ events reference the same `file_path` (recurring-occurrence
generation and event duplication copy attachment metadata, including
`file_path`, across sibling events within an org) and skips the disk delete
if any other row matches. That count had no `organization_id` filter:

```python
others = await db.execute(
    select(func.count())
    .select_from(Event)
    .where(
        Event.id != str(event_id),
        cast(Event.attachments, String).contains(file_path, autoescape=True),
    )
)
```

**Failure scenario:** the already-fixed EV-17 established that an
`events.manage` holder can write an arbitrary `file_path` string into their
**own** event's `attachments` JSON via the generic create/update payload.
Using that same primitive, an attacker in organization B who merely learns
(or guesses) organization A's exact stored attachment path can plant an
event in their own org naming that path. From then on, organization A's own
`DELETE /{event_id}/attachments/{attachment_id}` on that file always finds
`others.scalar() > 0` and never removes the file from disk — a nuisance/
availability issue (the victim's storage is never reclaimed), not a
confidentiality leak: the count is never returned to the client, and the
event A fetch this function opens with is already org-scoped, so nothing
cross-tenant is read back. Severity kept at MED rather than HIGH because
exploiting it requires already knowing another org's server-generated,
UUID-bearing file path, which is not disclosed anywhere cross-org.

**Fix:** added `Event.organization_id == str(current_user.organization_id)`
to the `others` query, matching the already-org-scoped fetch of the event
being edited. Recurring-occurrence generation and event duplication never
cross organizations, so this cannot regress the sibling-occurrence
file-sharing case the check exists for — confirmed by the existing
`test_event_attachment_shared_files.py` suite (same-org sibling cases)
staying green.

**Guard test:** `backend/tests/test_event_attachment_cross_org_reference.py`
— two organizations, two events, the identical `file_path` string recorded
on both (the attacker's event never has a real file). Confirmed to fail
against the pre-fix code first (the victim's delete left the file on disk,
per CLAUDE.md Pitfall #37), then verified to pass after the fix.

### Re-verified standing items

- **EV-17 — still fixed, unregressed.** `download_event_attachment` and
  `delete_event_attachment` both still confine the resolved path via
  `file_storage.resolve(..., current_user.organization_id, ...)` before
  touching disk; zero diff on either guard this window.
- **EV-23 — still resolved**, zero diff on `rsvp_to_series`/
  `_evaluate_session_phase_warning`.
- **EV-26 — still fixed, unregressed.** Zero diff on
  `location_service.py::check_overlapping_events` or its three call sites.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged.
- **`ondelete="SET NULL"` nullability** — no new model column this window;
  the existing `SET NULL` FKs are unchanged.
- **No new `.like()`/`.ilike()`, no new CSV export** (grep, 0 hits beyond
  the already-reviewed `import_events_csv`/`SafeCsvWriter` pair).

### Route inventory

**Unchanged from pass 12** — `events.py` 61, `event_requests.py` 23,
`event_attendance_petitions.py` 7, `api/public/event_guest.py` 4. Confirmed
by `grep -c '^@router\.'` against each file, not taken from the diff stat.
Full-repo count 289, 0 errors/warnings (`check_route_permissions.py
--strict`, below) — all three frontend route registries agree, and no new
page was added this window.

### Verified good ✅ (pass 13)

- The guest check-in race fix follows this repo's own established
  lock-the-parent-then-lock-the-read-too pattern (Pitfall #27) exactly, and
  ships a dedicated test proving one attendee row from two concurrent
  requests.
- The new attachment upload/delete UI adds no backend surface — it is a
  new entry point into endpoints that already carry a fixed HIGH finding
  (EV-17) and a MIME/extension allowlist, size cap, and trusted-type
  download guard, all unchanged this window.
- `EventsPage.tsx`'s new deep-link preset introduces no new query parameter
  and no new permission surface.
- No new route, no new unbounded query, no new CSV export, no new seeded
  grant change, no JSON-column shallow-copy mutation, no new client-supplied
  FK accepted without an in-org check.

### Completion gate (pass 13)

| Check                                                                   | Result                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                   | ✅ 0 violations                                                     |
| `black --check app/ tests/ alembic/` (26.10.1)                          | ✅ clean                                                            |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                       | ✅ clean                                                            |
| `python3 scripts/validate_migrations.py --strict`                       | ✅ single head `38e0f552242d`, 696 revisions                        |
| `python3 scripts/check_route_permissions.py --strict`                   | ✅ 289 routes, 0 errors, 0 warnings                                 |
| `python3.13 scripts/generate_schema_docs.py --check`                    | ✅ up to date                                                       |
| `python3.13 -m pytest tests/ -k "event or guest or rsvp or attendance"` | ✅ 2157 passed, 1 pre-existing skip (`pywebpush`), 25252 deselected |
| `npm run typecheck`                                                     | ✅ 0 errors                                                         |
| `npm run lint` (`eslint --max-warnings 10`)                             | ✅ 0 errors, 0 warnings                                             |

**Environment note:** this sandbox's `python3` (3.11) had neither `flake8`
nor `black` importable as a module (`ModuleNotFoundError`), though both
exist as standalone CLIs on `PATH` via `uv tool` and were used for the
flake8/black rows above. Installed `pip install flake8 black isort` into
that interpreter as well, since this repo's own Stop hook
(`.claude/hooks/completion-gate.sh`) invokes them as `python3 -m flake8`/
`python3 -m black --check` specifically — flagged explicitly per the
skill's rule rather than silently relying on only one of the two working
paths.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core) — re-check `list_pull_requests`/`search_pull_requests` fresh rather
than trusting this note.

---

## EV-23 resolved (2026-10-11, owner decision)

Built as the owner chose — list every ahead-of-phase occurrence in the 409.
`POST /events/{id}/rsvp-series` takes `override`; a **going** series RSVP
evaluates `_evaluate_session_phase_warning` for every future occurrence
before writing, and raises `SeriesPhaseGateWarning`, which the endpoint turns
into 409 `phase_gate` with an `occurrences` list. `useRSVPForm`'s series
branch confirms against the list and retries with `override=true`. Tests:
`test_event_rsvp_waitlist.py::TestRsvpToSeries`,
`test_series_rsvp_phase_gate_endpoint.py`, `hooks/useRSVPForm.test.ts`.

---

## Pass 12 (2026-10-29) — real delta (8 real commits of 334 in scope), two authorization-widening commits reviewed clean, 0 fixes needed, 0 flagged

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
remains unreachable. Step 0 re-check: no PR's head branch starts with
`claude/security-review-` (`list_pull_requests`, state=open — the one open
PR, #3839, is unrelated layout work on branch `ccr-ba1682dc-g25b70`),
re-checked immediately before starting. PR #3840 (Feature 15, Scheduling,
pass 12) had already merged (`731396b9`). Row 16 (Events & requests)
confirmed the next `⬜` row by reading the Rotation table directly on a
freshly fetched `main`.

### Scope

Baseline `e8e0e075` (PR #3748's merge, pass 11). **334 non-merge commits**
landed repo-wide in the window; diffing every declared file individually:

- **Real diff:** `events.py` (+299/-33), `event_service.py` (+14),
  `event_request_service.py` (+27/-19), `guest_check_in_service.py`
  (+26/-2), `models/event.py` (+7/-3), `models/event_request.py` (+1/-1),
  `schemas/event.py` (additive fields, folded into the `events.py`-driven
  commits below), `frontend/src/modules/events/routes.tsx` (+3/-1),
  `frontend/src/components/EventForm.tsx`,
  `frontend/src/components/event-detail/EventRSVPSection.tsx`,
  `frontend/src/pages/EventDetailPage.tsx` + `.test.tsx`,
  `frontend/src/pages/EventEditPage.tsx` + `.test.tsx`,
  `frontend/src/pages/EventQRCodePage.tsx` + `.test.tsx`,
  `frontend/src/components/events/GuestCheckInQRCard.tsx` + `.test.tsx`,
  `frontend/src/types/event.ts`,
  `frontend/src/pages/EventCheckInMonitoringPage.tsx` (CLS loading-skeleton
  only, no behavior change).
- **Zero diff** (confirmed by `git diff --stat` returning nothing):
  `event_requests.py`, `event_attendance_petitions.py`,
  `api/public/event_guest.py`, `event_attendance_petition_service.py`,
  `event_organizer_service.py`, `qr_check_in_analytics.py`,
  `pages/AttendanceRequestsPage.tsx`, `components/GuestEmailSignIn.tsx`.

**No scope gap this pass.** `grep -c '^@router\.'` against all four backend
route files is unchanged from pass 11 (`events.py` 61, `event_requests.py`
23, `event_attendance_petitions.py` 7, `event_guest.py` 4 — 95 total), and
`git diff --name-status` against the full window turned up no new file
under `backend/app/api`, `backend/app/services`, `backend/app/models` or
`frontend/src` touching "event" beyond the fourteen files listed above as
real diff. Full-repo route count (`check_route_permissions.py --strict`,
below): 280, 0 errors.

### Real commits reviewed (8 of the 334, by declared-file diff)

- **`5764dafd` ("Let event organizers and training managers run event
  attendance")** — the main change of this window. Nine existing,
  previously `events.manage`-only routes (`GET /{id}/rsvps`,
  `GET /{id}/rsvp-history`, `GET /{id}/eligible-members`,
  `POST /{id}/check-in`, `POST /{id}/add-attendee`,
  `POST /{id}/bulk-add-attendees`, `PATCH /{id}/rsvps/{user_id}/override`,
  `DELETE /{id}/attendees/{user_id}`, `GET /{id}/stats`) now also admit the
  event's own organizer/alternate (any event type) and `training.manage`
  (Training events only), through a new `_authorize_attendance_manager`.
  Checked against every checklist dimension:
  - **Auth/authorization (§1/§2):** the dependency on all nine routes
    moved from `require_permission("events.manage")` to bare
    `get_current_user`, with `_authorize_attendance_manager` doing the
    gating inside the handler. This is exactly the shape checklist §2 warns
    about ("permissionless by dependency, handler decides") —
    `tests/permissionless_route_baseline.txt` is updated for all nine
    routes with a comment explaining the real gate, so the baseline test
    doesn't flag them as an unreviewed regression and the next reader sees
    why they're there. `events.manage` is checked and admitted **before any
    read** (unchanged behavior, matching the pre-existing `require_permission`
    shape exactly); every other caller is decided only against the event
    read org-scoped.
  - **Tenancy (§3, XC-3):** for the two new access paths (organizer,
    training manager), `_authorize_attendance_manager` fetches
    `Event.id == event_id AND Event.organization_id ==
user.organization_id` **before** calling `attendance_access`/
    `is_event_organizer`, so an organizer id or a training-manage grant on
    another department's event admits nobody (404, not 403 — no existence
    oracle). Confirmed by test
    (`test_event_organizer_attendance.py::TestWhoIsTurnedAway::
test_an_organizer_id_on_another_departments_event`). For the
    `events.manage` fast path, the function returns before any read (same
    as the route's pre-existing behavior), and every route still passes
    `organization_id=current_user.organization_id` — never a client-
    supplied value — to the service call beneath it, so tenancy for that
    path is unchanged from the already-reviewed baseline, not a regression.
  - **Separation of duties (§2):** `_refuse_own_attendance` blocks an
    organizer from checking themselves in, adding themselves, overriding
    their own times, or being added via bulk-add (reported per-row, not a
    blanket refusal, so "add everyone eligible" still adds everyone else) —
    the same "someone else vouches for you" rule attendance requests
    already follow. Deliberately **not** applied to a `training.manage`
    holder, who is an administrative grant-holder like `events.manage`, not
    a single named party on one event — consistent with the existing rule
    that `events.manage` was never subject to it either. Tested:
    `TestWhatTheOrganizerMayNotDo::test_cannot_record_their_own_attendance`.
  - **On a Training event**, an organizer may add/check-in/remove but may
    not correct times or credited hours (`may_correct_attendance_times`) —
    tested
    (`TestWhatTheOrganizerMayNotDo::test_cannot_correct_times_on_a_training_event`).
  - **Data exposure (§5):** off the `events.manage` path, the roster's
    email column is re-resolved through the same contact-visibility policy
    `get_eligible_members`/the directory already use
    (`load_contact_policy`), rather than the raw stored address — an
    organizer is just another member and should not see more than the
    directory shows. `EventRSVPSection.tsx` was updated to render the email
    conditionally (`{rsvp.user_email && ...}`) rather than assuming it is
    always present. Two new detail-endpoint-only response fields
    (`attendance_access`, `can_correct_attendance_times`) are per-caller,
    not serialized on the list endpoint (`_build_event_response(event)`
    with no extra kwargs at the one list call site, confirmed by grep),
    matching the existing `can_manage_organizers` pattern and Pitfall #29
    (the frontend reads these server-decided flags rather than
    re-deriving the gate — confirmed in `EventDetailPage.tsx`).
  - **Audit (Pitfall #33):** every write route's `log_audit_event` call now
    carries `acting_as` (one of `events_manager`/`training_manager`/
    `organizer`) — an id/enum, never free text.
  - **Tests:** `test_event_organizer_attendance.py` (new, ~30 cases
    spanning the organizer's own event, what they may not do, who is
    turned away including the cross-org case, the training-manager path,
    and the response flags) read in full rather than trusted from names.
- **`692b2832` ("Let training managers edit, close and reopen Training
  events")** — follow-up widening five more existing routes
  (`update_event`, `update_future_events`, `record_actual_times`,
  `finalize_attendance`, `reopen_attendance`, `end_event`) to also admit
  `training.manage` on a Training event, via a new `_authorize_event_admin`
  (the same org-scoped-fetch-before-permission-decision shape as above,
  confirmed by the same read).
  - **Scope containment is the interesting part of this commit**, and it
    holds: a training manager may not change `event_type` away from
    Training (`_refuse_type_change_off_training` — refused, because it
    would move the event out of their reach and theirs to add back), and a
    "this and all future" series edit refuses outright
    (`PermissionError` → 403) when **any** occurrence the update would
    reach is not Training —
    `EventService.update_future_events(only_event_type=)` checks this on
    the exact rows the method's own query locks for the update, so the
    check and the write agree on the same snapshot (no TOCTOU between
    "which rows are Training" and "which rows get written"). Tested:
    `test_training_manager_event_admin.py::TestEditingATrainingSeries::
test_refuses_a_series_holding_another_type`.
  - **Tenancy (§3):** `test_training_manager_event_admin.py::
TestEditingATrainingEvent::test_another_departments_event_is_not_found`
    confirms the same cross-org 404 shape as the attendance commit above.
  - **A training manager may reopen attendance they finalized themselves**
    — an explicit, documented department decision (no second-person check),
    not an oversight; `events.reopen_attendance` holders are unaffected
    (still admitted unconditionally, any event).
  - **Response/frontend:** `can_edit_event`/`can_reopen_attendance` follow
    the same detail-only, server-decided pattern as the attendance commit;
    `EventEditPage.tsx` locks the `event_type` field for a training-manager
    editor and the route guard widened to
    `requiredAnyPermission={['events.manage', 'training.manage']}` with the
    server re-checking `can_edit_event` regardless (defense in depth, not
    reliance on the client).
- **`9458cb31` ("Hide the guest QR code until check-in opens")** — not a
  vulnerability fix: the guest check-in QR code (already rate-limited,
  daily-capped and org-scoped — reviewed clean in pass 11) was visible to
  managers outside its check-in window, which is a photographable credential
  shown before it is meant to be usable. `GuestCheckInService.
guest_sign_in_state` is now the single definition both the public guest
  endpoints (which already refused outside the window) and the manager's
  QR card (which now hides the code outside it) read, closing a drift
  surface rather than introducing a new control.
- **`0a7e2a9e` ("Stop sending an email whose template is switched off")** —
  this feature's slice of a repo-wide fix: a department-switched-off email
  template stopped silently sending anyway. Its only touch in this
  feature's declared scope is `event_request_service.py`'s
  `send_request_notification`, now routed through
  `email_service._render_unless_switched_off` and skipping the send
  outright (`rendered is None`) rather than always sending. No
  auth/tenancy/injection surface; reviewed to confirm the message-building
  path still escapes/validates identically when it does send (unchanged).
- **`43c11090`/`b48d63f2` ("Match emails by fingerprint…" / "Encrypt email
  columns…")** — this feature's slice of a repo-wide PII-at-rest hardening:
  `EventExternalAttendee.email` and `EventRequest.contact_email` move from
  plain `String` to `EncryptedText` (migration `b8236e29ec44`, reviewed in
  full below). `EventExternalAttendee` gains `email_hash` (a keyed HMAC
  fingerprint); `EventRequest.contact_email` gets no fingerprint column,
  confirmed correct by grep — nothing in this feature's services or
  endpoints ever filters/joins/searches on `contact_email` (no `.like()`,
  `.ilike()`, or `==` comparison against it anywhere in `app/`). Where the
  application does match an attendee by email
  (`guest_check_in_service.py:214`), it now goes through
  `EventExternalAttendee.email_hash.in_(email_fingerprints(email))` rather
  than a plaintext comparison — confirmed by direct read, not assumed from
  the commit message.
- **`b4d9388a`/`530edfc1` ("Cap the refusals that list data…")** — pure
  disclosure-hygiene hardening, same cross-cutting `list_within_detail_limit`
  class already reviewed for other features' passes. This feature's touch
  is three `ValueError` messages in `event_request_service.py`
  (`validate_staffing_roles`, `resolve_outreach_signup_role`) that joined an
  org-/client-influenced list straight into the message — now capped with
  "and N more" instead of risking `safe_error_detail`'s 300-character
  truncation turning a useful 400 into a content-free 500-style message.
  Plain string concatenation, not a logger call, so Pitfall #33 doesn't
  apply; wording is unchanged whenever the list already fit.

### Migration reviewed in full: `b8236e29ec44` (email encryption at rest)

This feature's two tables, `event_requests` and `event_external_attendees`,
are two of the twenty-odd tables this repo-wide migration touches.
Independently re-verified rather than taken on another feature's pass:

- **`create_all`-only-table guard (Pitfall #26):** the migration's own
  `_has_table` check skips a table absent from the database it is run
  against; `event_requests` is one of the tables its own docstring names as
  exactly this case (no dedicated `CREATE TABLE` migration exists for it —
  confirmed by `grep -rl "event_requests" backend/alembic/versions/` finding
  only this encryption migration and no creation migration). This matters
  for CI's empty-database run (Pitfall #35): the table doesn't exist there,
  so the step correctly does nothing rather than raising
  `NoSuchTableError`.
- **Idempotent, key-gated:** `_is_ciphertext` prefix-checks before
  encrypting (so a second run doesn't double-encrypt), and `_require_key`
  refuses before any DDL if there are rows to encrypt and no
  `ENCRYPTION_KEY` is set.
- **No broken search:** confirmed above — neither newly-encrypted column is
  ever the target of a `.like()`/`.ilike()`/`==` in this feature's code, so
  the migration introduces no silently-broken query.
- **Fingerprint only where needed:** `event_external_attendees.email_hash`
  is added and populated (used by the one place that matches by email);
  `event_requests.contact_email` gets none, correctly, since nothing
  matches on it.
- **Single head:** confirmed below (`validate_migrations.py --strict`).

### Re-verified standing items

- **EV-23 — still resolved**, zero diff on `rsvp_to_series`/
  `_evaluate_session_phase_warning` this window.
- **EV-26 — still fixed, unregressed.** Zero diff on
  `location_service.py::check_overlapping_events` or its three call sites
  this window; `KNOWN_LIMITATIONS.md`'s EV-26 entry still correctly
  documents the accepted cross-department residual.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged.
- **`ondelete="SET NULL"` nullability** — no new FK this window (the only
  model changes are the email-encryption column-type swap and the new
  `email_hash` column, neither a FK); the 8 existing `SET NULL` FKs across
  both model files are unchanged.
- **No new `.like()`/`.ilike()` beyond what's addressed above, no new CSV
  export.**

### Route inventory

**`events.py`: 61, unchanged.** This pass's +299/-33 diff is entirely
inside nine existing attendance routes and five existing admin routes
gaining a second/third admission path (organizer, training manager) — no
`@router` decorator was added or removed, confirmed by
`git diff e8e0e075..HEAD -- events.py | grep '^[+-]@router'` returning
nothing. **`event_requests.py`: 23, unchanged. `event_attendance_petitions.py`:
7, unchanged. `api/public/event_guest.py`: 4, unchanged** — zero `@router`
diff lines in any of the three. Full-repo route count
(`check_route_permissions.py --strict`, see completion gate): 280, up from
279 at pass 11 (unrelated routes from other features' concurrent work in
the same 334-commit window — none of the +1 is this feature's).

All three frontend route registries unchanged for this feature (no new
page); `check_route_permissions.py --strict` (below) confirms 0
errors/warnings against the current 280-route count.

### Verified good ✅ (pass 12)

- Both authorization-widening commits (organizer/training-manager
  attendance access; training-manager event administration) are clean on
  every checklist dimension: tenancy is decided against an org-scoped
  fetch before any new access path is granted (never the `events.manage`
  fast path's pre-existing behavior, which is unchanged), separation of
  duties is enforced for the organizer path specifically (and deliberately
  not for the two administrative-grant paths, consistent with how
  `events.manage` always worked), the series-edit type-lock is checked on
  the exact rows the update locks (no TOCTOU), response flags are
  detail-endpoint-only and server-decided (Pitfall #29), and
  `tests/permissionless_route_baseline.txt` carries a dated, reasoned
  comment for every route whose dependency moved from `require_permission`
  to a handler-side check.
- The guest-QR visibility fix and the switched-off-template fix are both
  centralize-one-definition refactors, not new attack surface.
- The repo-wide email-encryption migration's touch on this feature's two
  tables is independently re-verified: `create_all`-tolerant, idempotent,
  key-gated, fingerprinted only where a lookup needs it, and introduces no
  broken search.
- No new unbounded query, no new CSV export, no new seeded-grant change, no
  JSON-column shallow-copy mutation, no new client-supplied FK accepted
  without an in-org check, no new route (enumerated above).

### Completion gate (pass 12)

| Check                                                                   | Result                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                   | ✅ 0 violations                                                     |
| `black --check app/ tests/ alembic/` (26.10.1, pinned `/usr/local/bin`) | ✅ clean, 2743 files unchanged                                      |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                       | ✅ clean                                                            |
| `python3 scripts/validate_migrations.py --strict`                       | ✅ single head `f90b1124e6f4`, 678 revisions                        |
| `python3 scripts/check_route_permissions.py --strict`                   | ✅ 280 routes, 0 errors, 0 warnings                                 |
| `python3.13 scripts/generate_schema_docs.py --check`                    | ✅ up to date                                                       |
| `python3.13 -m pytest tests/ -k "event or guest or rsvp or attendance"` | ✅ 2137 passed, 1 pre-existing skip (`pywebpush`), 24463 deselected |
| `npm run typecheck`                                                     | ✅ 0 errors                                                         |
| `npm run lint` (`eslint --max-warnings 10`)                             | ✅ 0 errors, 0 warnings                                             |

**Environment note:** this sandbox's `python3` resolves to 3.11 with no
project dependencies installed; `python3.13` has them and is what every
Python row above used, per the skill's rule rather than silently using
whichever binary happened to work. `npm ci` was run fresh from the repo
root against the committed lockfile and completed clean.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core) — re-check `list_pull_requests`/`search_pull_requests` fresh rather
than trusting this note.

---

## Pass 11 (2026-10-26) — real delta (9 real commits of 202 in scope), new public surface reviewed clean, 0 fixes needed, 0 flagged

**Watchdog pickup.** The dedicated loop session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable. Step 0 re-check: no
PR's head branch starts with `claude/security-review-`
(`search_pull_requests`, `is:pr is:open head:claude/security-review-`, 0
results) — re-checked immediately before starting and again immediately
before pushing. PR #3744 (Feature 15, Scheduling, pass 11) had already
merged (`1157a464`, the fetched `origin/main` tip). Row 16 (Events &
requests) was confirmed the next `⬜` by reading the rotation table
directly on that freshly fetched `main`.

### Scope

Baseline `31f24bf7` (pass 10's own commit, merged via PR #3625 — confirmed
`git merge-base --is-ancestor 31f24bf7 HEAD`; PR #3625 landed without a
distinct merge commit, so `31f24bf7` itself is the ancestor to diff from).
**202 non-merge commits** landed repo-wide in the window; diffing every
declared file individually:

- **Real diff:** `events.py` (+196/-4), `models/event.py` (+12/-1),
  `models/event_request.py` (+5/-2), `schemas/event.py` (+81/-6),
  `frontend/src/modules/events/routes.tsx` (+12).
- **Zero diff** (confirmed by `git diff --stat` returning nothing):
  `event_requests.py`, `event_attendance_petitions.py`,
  `event_service.py`, `event_request_service.py`,
  `event_attendance_petition_service.py`, `event_organizer_service.py`,
  `pages/AttendanceRequestsPage.tsx`.

**Scope gap found and closed, same shape as pass 7's.** `git diff
--stat` on the declared file list alone would have missed an entirely new
public, unauthenticated endpoint file this window added:
`backend/app/api/public/event_guest.py` (417 lines, 4 routes) plus its
backing service additions in `guest_check_in_service.py` (+364/-? — a file
that was read in earlier passes as a _callee_ but never added to this
file's declared scope) and two new frontend files,
`components/GuestEmailSignIn.tsx` (241 lines, new) and
`pages/GuestCheckInPage.tsx` (+94/-? — extended, not new). Also found:
`services/qr_check_in_analytics.py` (143 lines, new), reached from
`events.py`'s `qr-check-in-data`/`self-check-in` routes. All four are now
added to this feature's declared scope header above, so a future pass
diffs them rather than silently skipping them the way pass 6/7's
near-miss on the petition files warned against repeating.

### Real commits reviewed (9 of the 202, by declared-file + scope-gap diff)

- **`b5a6fbf1` ("Give public events their own guest check-in QR code") —
  the main feature of this window.** Adds `Event.guest_check_in_token`
  (256-bit, `secrets.token_urlsafe(32)`, unique+indexed+nullable — matches
  this feature's existing token-scoped-route pattern exactly), three
  `events.manage`-gated endpoints to issue/get/rotate it
  (`events.py:2777-2863`), and the new public router
  `api/public/event_guest.py` with four routes
  (`GET /{token}/guest`, `POST /{token}/guest-check-in`,
  `POST /{token}/guest-lookup`, `POST /{token}/guest-confirm`) that reuse —
  not reimplement — the kiosk guest path's own rate limiters
  (`_rate_limit_display`/`_rate_limit_guest_check_in`/
  `_rate_limit_guest_lookup`, all per-IP with a 10-minute lockout on the
  write paths), window/email-first gates
  (`_assert_guest_sign_in_open`/`_require_email_first`), and per-event
  daily ceiling (`daily_cap_exceeded`, keyed `guest_checkin:{event.id}` /
  `guest_lookup:{event.id}` — the **same** key the room-kiosk path spends,
  so alternating between a room code and an event's own link buys no
  extra allowance). Checked against every checklist dimension:
  - **Auth (§1):** every route in the new file carries only `get_db` — no
    `current_user` — by design: the path token is the sole credential and
    is checked first in `_resolve_link_event`, which is read in full
    (`guest_check_in_service.py:758`) and confirmed to answer the
    identical 404 for a malformed token (regex-checked before the query
    runs), an unknown one, a cancelled/draft event, and one whose
    `allow_guest_check_in` has since been switched off — no oracle for
    which case applies. The three manager-side issue/get/rotate routes in
    `events.py` are gated `require_permission("events.manage")`, not the
    broader `events.view` the member-facing QR page uses — correct per
    checklist §2 (the token is a credential for an unauthenticated
    _write_, so it warrants the stricter gate), and confirmed by test
    (`test_event_guest_link.py::TestManagerEndpointsArePermissionGated`).
  - **Tenancy (§3, XC-3):** `_event_for_guest_link` (the issue/get/rotate
    helper) and `issue_link_token` both filter
    `Event.id == event_id AND Event.organization_id == organization_id`
    — org-scoped by-id, not merely gated by `require_permission`. The
    public side has no `organization_id` in the request at all; the
    token alone resolves the event and, through it, the org — the
    correct shape for an anonymous credential-scoped route, matching
    `check_request_status`'s existing 256-bit-token pattern this file has
    reviewed every pass since pass 1. Confirmed by test
    (`test_event_guest_link.py::TestManagerEndpoints::
test_another_departments_event_is_a_404`): issuing/reading/rotating
    another org's event's link 404s, not 403 (no existence oracle).
  - **Data exposure (§5):** `guest_check_in_token` is never on
    `EventResponse` — confirmed both by direct read of `schemas/event.py`
    and by a dedicated test
    (`test_event_guest_link.py::TestManagerEndpoints::
test_event_detail_never_carries_the_token`) asserting the field is absent
    from `EventResponse.model_fields`, so no member below `events.manage`
    can read the credential off the ordinary event-detail endpoint.
  - **Abuse resistance (§6):** per-IP rate limits (10/min + 10-min lockout
    on every write route, 60/min on the read-only info route) plus the
    per-event daily cap, in that order — honeypot first (a bot gets a
    plausible-success response with no daily-cap spend), then every
    rejection gate, then the cap increment, then the write — the same
    "refuse before spending the cap" ordering EV-18/EV-19 established for
    the public event-request intake path. `daily_cap_exceeded` fails
    _open_ on a Redis outage (per-IP limiting still applies), matching
    this repo's documented Attack Protection fail-open/closed split for an
    availability-tier gate, not an auth one.
  - **Injection/output (§4):** no raw SQL, no `.like()`/`.ilike()`. The
    confirm-token mechanism (`issue_confirm_token`/`read_confirm_token`,
    `guest_check_in_service.py:539`) is a signed, 10-minute JWT scoped to
    `{type, prospect_id, event_id, location_id, organization_id}` —
    `location_id=""` for the event-link channel specifically so a token
    issued at a room kiosk cannot be replayed through an event's own link
    and vice versa (tested:
    `TestConfirmTokenChannels::test_kiosk_token_is_refused_through_the_link`/
    `test_link_token_is_refused_at_a_kiosk`). The frontend
    (`GuestCheckInPage.tsx`, `GuestEmailSignIn.tsx`) renders every
    server-supplied string (event name, message, display name) through
    plain JSX interpolation — no `dangerouslySetInnerHTML` anywhere in
    either file, confirmed by grep.
  - **Logging (Pitfall #33):** audit events
    (`event_guest_checkin`/`event_guest_lookup`) carry `event_id`,
    `attendee_id`/`prospect_id`, `location_id`, `source` — never the
    guest's email or name. A dedicated test class,
    `TestTokenRedaction`, asserts the guest-link token itself is redacted
    wherever it could appear in a log line (page path, API path, route
    parameter).
  - **Schema/migration (§7):** `b7e4c2a91d35` is additive and nullable,
    guards `_has_table`/`_has_column`/`_has_index` for the
    `create_all`-built-table case (Pitfall #26), and its own docstring
    confirms the unique index holds on a populated table because every
    pre-upgrade row is NULL (MySQL unique indexes admit any number of
    NULLs). No FK, so no `ondelete`/`nullable` pairing question applies.
  - **Idempotency (Pitfall #36):** a repeat sign-in through the same
    link token is a no-op attendance-wise —
    `_find_existing_attendee` matches on `(event_id, organization_id,
email-or-name)` before deciding whether to insert, and
    `test_repeat_sign_in_is_one_attendee` proves it against a real
    database (two POSTs, one row). Not a webhook/scheduled-task shape, so
    the rest of Pitfall #36 doesn't apply.
  - **Tests:** `test_event_guest_link.py` (new, 20+ cases spanning unit —
    token shape, cross-channel confirm-token refusal, log redaction,
    permission-gate enumeration — and integration — manager endpoints
    including the cross-org 404, and public sign-in including the
    unavailable-event 404-oracle check, the repeat-sign-in idempotency
    check, and the rotated-code-is-a-404 revocation check), all read in
    full rather than trusted from their names.
- **`dd034161` ("Sign in recruitment-event guests by email, recognising
  active applicants")** — the companion email-first flow for an event
  that also opts into the pipeline (`guest_check_in_creates_prospect`).
  Adds `guest-lookup`/`guest-confirm` to **both** the kiosk path
  (`display.py`, Locations' own rotation slot) and this feature's new
  event-link path, sharing one implementation
  (`GuestCheckInService.lookup_guest`/`issue_confirm_token`/
  `read_confirm_token`/`check_in_known_prospect`, all read in full —
  see above). `lookup_guest` checks an **active** applicant first, then
  an active member account, else not-found — matching `_link_prospect`'s
  own reuse rule, so a withdrawn/rejected applicant cannot be reopened
  from an anonymous tablet or link. The lookup is audited by outcome and
  prospect id, never the typed email (checklist §5/Pitfall #33).
  `check_in_known_prospect` re-verifies the prospect is still
  `ProspectStatus.ACTIVE` and in the caller's org at confirm time rather
  than trusting the lookup's answer from a minute earlier — closes the
  TOCTOU window where staff could withdraw an applicant between lookup
  and confirm. `GuestLookupResponse`/`GuestConfirmRequest` in
  `schemas/event.py` carry no extra PII (status + first-name-and-last-
  initial `display_name` + a token only).
- **`890c31aa` ("Let staff sign walk-in guests in from the event page")**
  — reuses the existing, already-gated `events.manage` external-attendee
  endpoints (`check_in_external_attendee`, confirmed via
  `git diff ... | grep '^[+-]@router'` showing zero route-decorator
  lines changed by this commit — no new route). Adds
  `open_prospect_for_staff_entry` (`guest_check_in_service.py:650`),
  which follows the same active-applicant-or-member-or-open lookup rule
  as the kiosk/link paths, org-scoped throughout (`organization_id`
  passed from the already-authenticated `current_user`, never
  client-supplied). `ExternalAttendeeCheckInResponse` gained an optional
  `prospect_id` field — additive, no existing consumer broken.
- **`952c3a56` ("QR check-in analytics: record scans and outcomes on the
  server")** — new `qr_check_in_analytics.py`, read in full. Both writers
  (`record_qr_scan`/`record_check_in_outcome`) take
  `organization_id`/`event_id`/`user_id` from already-org-verified
  request state (the event was already fetched org-scoped by
  `get_qr_check_in_data`/`self_check_in` before either writer is called;
  `user_id` is always `current_user.id`, never client-supplied) — no new
  IDOR surface. Failure reasons are mapped through a fixed allowlist
  (`FAILURE_REASONS`, 4 values) rather than storing the service's raw
  error string, so an unrecognised message is dropped rather than leaking
  free text into the analytics dashboard (checklist §5). No PII (name,
  email) is ever written to `AnalyticsEvent.event_metadata`.
- **`0b18dc3f`/`dd4ba98a`** ("fix(api): limit reminder lead times to 30
  days" / "bound request fields whose range their meaning fixes") — pure
  input-validation hardening via the new shared
  `schemas/reminder_limits.py` (`ReminderLeadDays`/`ReminderLeadHours`,
  `ge=0`) and `le=INT32_MAX` added to `min_lead_time_days`/
  `public_daily_limit`/`check_in_minutes_before`/`_after`. Closes an
  unbounded-integer-into-date-arithmetic `OverflowError` path (a 500,
  not a security boundary) with a 422. No tenancy/auth surface.
- **`fde3d647` ("Encrypt personal phone numbers and addresses at rest")**
  — this feature's slice of a repo-wide hardening migration
  (`5510d5ff49eb`): `EventRequest.contact_phone`/`venue_address` and
  `EventExternalAttendee.phone` move from plain `String`/`Text` to
  `EncryptedText` (AES-256-GCM). Migration reviewed in full: guards
  `_present_columns` for the `create_all`-only-table case (`event_requests`
  is one of the four tables named in its own docstring as exactly this
  case), requires `ENCRYPTION_KEY` before writing ciphertext
  (`_require_key`), is idempotent both ways (`_is_ciphertext` prefix
  check — a value already encrypted is not re-encrypted, a value not
  ciphertext is not "decrypted" on downgrade), and is itself the join
  point for two Alembic heads that branched from the same parent as
  `b7e4c2a91d35` (confirmed `validate_migrations.py --strict` finds a
  single head afterward — see completion gate). Confirmed no
  `.like()`/`.ilike()` anywhere in this feature's files touches either
  newly-encrypted column (grep), so the encryption introduces no broken
  search path (the migration's own docstring independently confirms this
  for the two columns elsewhere in the repo that _are_ searched and were
  deliberately left plain).
- **`91204bfc`/`afff97c4`** — pure Alembic-chain housekeeping
  (re-parenting then joining `b7e4c2a91d35` and a same-day, unrelated
  forms commit's `0a8d11fcada1` onto one head). No application-code
  change; reviewed only to confirm the join is sound (see completion
  gate's single-head result).

### Re-verified standing items

- **EV-23 — still resolved**, zero diff on `rsvp_to_series`/
  `_evaluate_session_phase_warning` this window.
- **EV-26 — still fixed, unregressed.** Zero diff on
  `location_service.py::check_overlapping_events` or its three call
  sites this window.
- **`check_request_status`'s 256-bit token, still unrate-limited by
  design** — unchanged; the new guest-link token follows the identical
  reasoning (possession of a 256-bit token is the credential; a
  per-token rate limit would not improve on brute-force infeasibility,
  and the _write_ routes behind it do carry per-IP limits regardless).
- **`ondelete="SET NULL"` nullability** — the one model change this
  window (`guest_check_in_token`) is not a FK, so no new pairing to
  check; the 8 existing `SET NULL` FKs across both model files are
  unchanged (zero diff beyond the new column).
- **No new `.like()`/`.ilike()`, no new CSV export** (`import_events_csv`
  remains an import, unchanged this window).

### Route inventory

**`events.py`: 61 routes, up from 58** — the three new
`guest-check-in-link` routes (issue/get/rotate), confirmed via
`git diff 31f24bf7..HEAD -- events.py | grep '^\+@router'` showing
exactly these three, and independently via `grep -c '^@router\.'` (58 →
61). **`event_requests.py`: 23, unchanged. `event_attendance_petitions.py`:
7, unchanged** — zero `@router` decorator diff lines in either file.
**`api/public/event_guest.py`: 4 routes, new file** — `grep -c
'^@router\.'` confirms. Full-repo route count (`check_route_permissions.py
--strict`, see completion gate): 279, up from 273 at pass 10 (the +6 here
plus unrelated routes from other features' concurrent work in the same
202-commit window).

**All three frontend route registries updated for the new public page**
(`APPLICATION_PAGES.md:21` and `:324`, `testingRegistry.ts:156`,
`mobile-route-inventory.ts:334` — `/event-guest/:token` →
`GuestCheckInPage`), confirmed present by direct grep before this pass
touched anything; `check_route_permissions.py --strict` (below) confirms
0 errors against the current 279-route count, so Pitfall #30a's three
registries agree.

### Verified good ✅ (pass 11)

- The new public guest-link surface (`event_guest.py`, 4 routes) is clean
  on every one of the seven checklist dimensions, detailed above: no
  auth gap (the token is the credential, checked first, fails closed and
  404-only), no cross-tenant read/write (XC-3; the token alone resolves
  org, confirmed by a dedicated cross-org test), no data exposure (the
  token itself is never serialized to a member below `events.manage`,
  tested), no injection/XSS (no raw SQL, no `dangerouslySetInnerHTML`),
  sound abuse resistance (reused per-IP + per-event-daily-cap gates,
  correct honeypot/rejection/cap-spend ordering), clean schema/migration
  (additive, nullable, `create_all`-guarded), and idempotent on repeat
  sign-in (tested against a real database).
- The companion email-first lookup/confirm flow re-verifies an applicant's
  **active** status at confirm time, not just at lookup time (TOCTOU
  closed), and never logs or displays more than a first name + last
  initial to the anonymous caller.
- The repo-wide phone/address encryption migration's touch on this
  feature's two tables (`event_requests`, `event_external_attendees`) is
  reviewed in full: guarded for the `create_all`-only-table case, requires
  the encryption key before writing ciphertext, idempotent in both
  directions, and introduces no broken `LIKE` search (none existed on
  either newly-encrypted column).
- No new unbounded query, no new CSV export, no new seeded-grant change,
  no JSON-column shallow-copy mutation, no new client-supplied FK
  accepted without an in-org check.
- Four files genuinely in this feature's dependency graph
  (`api/public/event_guest.py`, `services/guest_check_in_service.py`,
  `services/qr_check_in_analytics.py`,
  `components/GuestEmailSignIn.tsx`) were outside the declared scope
  header before this pass; all four are now read in full and added to it.

### Completion gate (pass 11)

| Check                                                     | Result                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                     | ✅ 0 violations                                                     |
| `black --check app/ tests/ alembic/` (26.10.1)            | ✅ clean, 2676 files unchanged                                      |
| `isort --check-only app/ tests/ alembic/` (9.0.2)         | ✅ clean                                                            |
| `python3 scripts/validate_migrations.py --strict`         | ✅ single head `1ad0b594f3fb`, 658 revisions                        |
| `python3 scripts/check_route_permissions.py --strict`     | ✅ 279 routes, 0 errors, 0 warnings                                 |
| `python3.13 -m pytest tests/ -k "event or guest or rsvp"` | ✅ 1829 passed, 1 pre-existing skip (`pywebpush`), 23811 deselected |
| `npm run typecheck`                                       | ✅ 0 errors                                                         |
| `npm run lint` (`eslint --max-warnings 10`)               | ✅ see note below                                                   |

**Environment note:** this sandbox's `python3` resolves to 3.11 with no
project dependencies installed; `python3.13` (the interpreter `pip` here
actually installs into) has them and is what the test row above used —
flagged explicitly per the skill's rule rather than silently using
whichever binary happened to work. `npm ci` was run fresh from the repo
root (no `node_modules` pre-existed in this sandbox) and completed clean
against the committed lockfile.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core).

---

## Pass 10 (2026-10-23) — near-zero delta (7 of 379 commits in scope), 0 fixes needed, 0 new findings

**Watchdog pickup.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results, checked after
PR #3617 — Feature 15, Scheduling, pass 10 — merged), and the dedicated loop
session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable (`ListAgents`,
checked twice). Rotation row 16 (Events & requests) was confirmed the next
`⬜` by reading the rotation table directly on a freshly fetched `main`.

### Scope

Baseline `8da1eb88` (PR #3438's merge, pass 9). **379 non-merge commits**
landed repo-wide in the window; only **7** touch this feature's declared
files — confirmed via `git log 8da1eb88..HEAD --no-merges -- <declared
files>`. `event_organizer_service.py`, `event_request_service.py`,
`event_attendance_petition_service.py`, `event_attendance_petitions.py`,
`models/event.py`, `models/event_request.py`, and the frontend
`modules/events` tree have zero diff since pass 9 — confirmed by the same
command against each path.

### Commits reviewed

- **`efd6eb83`** ("app-review B17 — a null on a required field answered 500
  in four update paths") — `update_event`, `update_template`,
  `update_email_template`, and `update_external_attendee` moved from a bare
  `setattr` loop to `apply_updates`/`reject_null_for_required`. This is the
  exact Pitfall #1 mirror-image correction CLAUDE.md asks for: an explicit
  `null` against a `NOT NULL` column now gets a 400 instead of a 500 or a
  stored JSON `null`; nullable fields still clear. No tenancy/auth surface —
  every touched row was already resolved through its existing org-scoped
  lookup before this commit, unchanged here.
- **`b92da7f3`** ("Storage: route every stored-file read, check and delete
  through one interface") — `events.py`'s attachment download/delete moved
  from a hand-rolled `is_path_in_org` + `os.path.realpath`/`os.remove` check
  to the shared `file_storage.resolve(file_path, organization_id,
StorageArea.EVENT_ATTACHMENTS)` / `.exists()` / `.file_response()` /
  `.delete_quietly()`. Read `resolve()` in full
  (`app/services/file_storage_service.py:200`): it fails closed on a
  non-string path, a missing org, and anything whose real path does not sit
  under `<UPLOADS_ROOT>/<org>/event-attachments/` (or the area's legacy
  root) — `..` and symlinks included, since the comparison is on
  `os.path.realpath`. Confirmed `delete_quietly(None)` is a no-op
  (`file_storage_service.py:1004`), so the delete path's unconditional call
  with a possibly-`None` resolve result cannot touch an unintended file. Same
  security boundary as before, now centralized instead of
  module-local — a hardening, not a regression.
- **`619d5e46`** ("Make check-out work on the event check-in page") — the QR
  check-in data endpoint now also returns the **scanning member's own**
  check-in/check-out times, read via `EventRSVP` filtered on `event_id`,
  `user_id == current_user.id`, and `organization_id` — self-scoped per
  checklist item 2, not a client-supplied id. The endpoint itself is
  authenticated (`current_user` dependency), not token-scoped public.
- **`82c82bda`** ("Pass a series on when its first occurrence is deleted;
  add 'this and future' delete") — the largest commit in scope. New
  `_lock_series()` row-locks the parent and every occurrence
  (`organization_id`-filtered, `with_for_update()`, Pitfall #27 shape) before
  any series mutation. The new `from_event_id` parameter on
  `DELETE /events/{id}/series` is validated as XC-1 requires: it's looked up
  only inside the already org-scoped `series` list
  (`next((e for e in series if str(e.id) == str(from_event_id)), None)`), so
  a cross-org or nonexistent id raises `ValueError("That occurrence is not
part of this series")` rather than being trusted. Attendance-finalization
  locking is preserved — only occurrences actually being deleted are checked,
  matching the existing "refuse the whole batch" discipline this file's
  pass-8/9 history already established.
- **`af733a1e`** ("check in from the event page, and keep the display QR
  code for whoever runs the event") — `_may_view_attendees()` is now one
  helper shared by `get_event`'s `can_view_attendees` field and
  `list_event_attendees`'s own 403 gate, closing the drift risk the two
  independent checks previously carried. "View QR Code" is now
  frontend-gated to `canManage || canManageOrganizers`
  (`EventDetailPage.tsx`) — cosmetic, not a new security boundary, since the
  underlying `GET /{event_id}/qr-check-in-data` (reviewed in pass 9) already
  returns only event metadata, never PII or a credential.
- **`8a57d069`** (repo-wide Pitfall #32 sweep) — `get_eligible_members`'s
  `User.status == UserStatus.ACTIVE` became
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`; the existing
  `organization_id`/`deleted_at` filters are unchanged. Matches the
  established, test-enforced (`test_account_status_gates.py`) pattern.
- **`7a439ddb`** ("Shift series RSVP deadlines per occurrence") — pure
  date/timezone arithmetic (`rsvp_deadline_lead`/`rsvp_deadline_at`), no new
  query, no auth/tenancy surface. The schema changes in this commit
  (`schemas/inventory.py`, `schemas/training_enhancements.py`) are outside
  this feature's declared scope.

### Route inventory

**Unchanged: `events.py` 58, `event_requests.py` 23,
`event_attendance_petitions.py` 7** — confirmed via `grep -c '^@router\.'`
on each file; none of this window's 7 in-scope commits adds a route
decorator.

### Re-verified standing items

- EV-26, EV-23, the 256-bit `check_request_status` token, and the
  `ondelete="SET NULL"` nullability sweep — zero diff on the files each
  depends on this window; same conclusion as pass 9.
- EV-11's `create_recurring_event` `template_id` org-check — zero diff,
  unchanged.

### Verified good ✅ (pass 10)

- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation, no new unauthenticated
  route, no new client-supplied FK accepted without an in-org check (the one
  new client-supplied id this window, `from_event_id`, is validated as
  described above).
- The storage-layer refactor (`b92da7f3`) preserves the exact same
  org/area confinement this file relied on before, now shared with 18 other
  modules instead of duplicated.

### Completion gate

| Check                                                    | Result                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (pinned 7.3.0)             | ✅ 0 violations                                                                                                                                                                                                                                                                                                                                                                            |
| `black --check app/ tests/ alembic/` (pinned 26.5.1)     | ✅ clean, 2584 files unchanged                                                                                                                                                                                                                                                                                                                                                             |
| `isort --check-only app/ tests/ alembic/` (pinned 9.0.1) | ✅ clean                                                                                                                                                                                                                                                                                                                                                                                   |
| `python3 scripts/validate_migrations.py --strict`        | ✅ single head `4250eb8b8378`, 643 revisions                                                                                                                                                                                                                                                                                                                                               |
| `python3 scripts/check_route_permissions.py --strict`    | ✅ 273 routes, 0 errors, 0 warnings                                                                                                                                                                                                                                                                                                                                                        |
| `pytest tests/ -k "event"`                               | ⚠️ not run — this sandbox's Python dependencies were not pre-installed and a full `pip install -r requirements.txt` exceeded a reasonable turnaround; **no application code was changed this pass** (review-only), and every reviewed commit individually passed full CI (including this suite) before merging to `main`, which this pass's own baseline fetch confirmed is at a green tip |
| `npm run typecheck` / `npm run lint` / `npx vitest`      | ⚠️ not run — same reason (frontend `node_modules` not installed in this sandbox); no frontend file in this feature's declared scope changed this window                                                                                                                                                                                                                                    |

Static analysis (flake8/black/isort/migrations/route-permissions) is the
part of the gate independent of a pre-built environment and ran clean; the
test-runner gates could not be executed here. Flagging this explicitly per
the skill's own rule rather than reporting a gate not run.

Rotation row 16 → ✅ (pending this PR's merge). Next: Feature 17 (Training
core).

---

## Pass 9 (2026-10-19) — near-zero delta (3 of 271 commits in scope), 0 fixes needed, 0 new findings

**Watchdog pickup.** No open PR's head branch starts with
`claude/security-review-` (`search_pull_requests`, 0 results), and the
dedicated loop session (`session_011T1ZyyLrD5HagusgK9uDw2`) was not
reachable (`ListAgents`). PR #3436 (Feature 15, Scheduling, pass 9) had
already merged. Rotation row 16 (Events & requests) was the next pending
feature.

### Scope

Baseline `28987390b` (PR #3294's merge, pass 8). **271 non-merge commits**
landed repo-wide in the window; only **3** touch this feature's declared
files (`events.py`, `event_service.py`, `event_organizer_service.py`) —
confirmed via `git log 28987390b..HEAD --no-merges -- <declared files>`.
`event_requests.py`, `event_attendance_petitions.py`,
`event_attendance_petition_service.py`, `event_request_service.py`,
`models/event.py`, `models/event_request.py`, and the frontend `modules/events`
tree have zero diff since pass 8 — confirmed by the same command against
each path.

### Commits reviewed

- **`37c057558`** ("Persist cleared fields on the remaining module edit
  forms") — repo-wide Pitfall #1 sweep; this feature's slice is the Event
  editor and Event template edit forms sending an explicit `null`/`[]` for a
  cleared optional field instead of omitting the key, plus a backend
  correctness fix in `override_rsvp_attendance`
  (`event_service.py:2640`-area): a `override_duration_minutes` value that
  was auto-derived from the previous check-in/check-out pair is now dropped
  when either time is cleared (narrowly — only when the stored duration
  still equals the old derived span and the request itself doesn't name a
  duration), so a stale derived value can't keep crediting a span that no
  longer exists. No tenancy/auth surface; verified the condition only
  _narrows_ when the value is cleared, never widens what gets dropped.
- **`ffbdaa09a`** ("Email event cancellations, changes and organizer
  notices") — adds email (Pitfall #18's channel of record) for event
  cancellation, `PATCH /events/{id}` changes, and the existing
  `POST /{event_id}/notify` endpoint (already `events.manage`-gated,
  unchanged by this commit). All three new send paths route through the new
  `_event_email_recipients` helper, which loads `User` filtered on
  `User.organization_id == organization_id` and `User.id.in_(ids)` — no
  cross-tenant recipient is reachable regardless of which `user_ids` list a
  caller assembles upstream. Every interpolated dynamic value
  (`event.title`, `location_name`, the organizer's free-text `message`, the
  change description, the view-event URL) is passed through `html.escape`
  before landing in the HTML body (`event_service.py` new
  `_email_event_cancellation`/`email_event_change`/
  `_email_event_notification` methods) — confirmed by direct read, not
  assumed from the commit message. The one un-escaped use of `event.title`
  is in an email **subject** line (`subject = f"{label}: {event.title}"`,
  `send_event_notification`'s existing codepath, label from a fixed
  dict) — not a new risk: the endpoint already requires `events.manage`
  in-org (unchanged by this commit, confirmed at `events.py:3681`), so the
  only actor who can put arbitrary text in `event.title` is already a
  privileged same-org member, the same trust boundary every other
  organizer-authored field in this feature already crosses. All three new
  email sends are wrapped in `try/except Exception: logger.error(...)`,
  non-fatal, matching this feature's existing pattern for best-effort side
  effects (bell already committed/sent before the email is attempted).
- **`52ebfd66c`** ("Send the post-event validation prompt to the event's
  organizers") — `scheduled_tasks.py::run_post_event_validation` now asks
  the event's organizer/alternate (falling back to the creator only when
  neither is an eligible member) instead of only the creator, via
  `EventOrganizerService.organizer_duty_recipients` (renamed from
  `series_reminder_recipients`, same org-scoping). That helper's only new
  logic is `_active_users(organizer_ids(event), organization_id)` — an
  existing, already-reviewed method that filters `User.organization_id ==
organization_id`; no new unscoped query introduced. The task's own
  `Event` query remains scoped to the org being iterated (unchanged by this
  commit). Each recipient's email continues to use `_html.escape` on
  `event.title` and the recipient's name before interpolation (unchanged
  lines, confirmed by direct read of the surrounding context this commit
  did not touch).

### Re-verified standing items

- **EV-26 — still fixed, unregressed.** `check_overlapping_events` call
  sites unchanged this window (zero diff on `event_service.py`'s locking
  section and `event_requests.py::schedule_request`, confirmed by the scope
  check above). `KNOWN_LIMITATIONS.md`'s EV-26 entry re-read, still
  accurate.
- **EV-23 — still resolved**, zero diff on `rsvp_to_series` /
  `_evaluate_session_phase_warning` this window.
- **`check_request_status`'s 256-bit token** — `generate_status_token()`
  unchanged (zero diff on `models/event_request.py` this window); same
  conclusion as every prior pass.
- **`ondelete="SET NULL"` nullability** — zero diff on both model files
  this window, so no new FK to re-check beyond pass 8's line-by-line pass.

### Route inventory

**Unchanged: `events.py` 58, `event_requests.py` 23,
`event_attendance_petitions.py` 7** — confirmed via `grep -c '^@router\.'`
on each file; none of this window's 3 in-scope commits touch a route
decorator.

### Verified good ✅ (pass 9)

- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation, no new unauthenticated
  route, no new client-supplied FK accepted without an in-org check.
- The three real commits in scope are each a correctness fix or an
  additive notification channel, all org-scoped and output-escaped as
  detailed above; none touches auth, permissions, or tenant isolation.

### Completion gate

| Check                                                                                    | Result                                            |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                            | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                                     | ✅ clean (2460 files unchanged)                   |
| `isort --check-only app/ tests/ alembic/`                                                | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                                        | ✅ single head `7ce50d36b948`, 627 revisions      |
| `test_alembic_migrations.py`/`test_migration_create_all_tables.py`                       | ✅ 80 passed                                      |
| `python3 scripts/check_route_permissions.py --strict`                                    | ✅ 272 routes, 0 errors, 0 warnings               |
| `pytest tests/ -k "event"` (python3.13)                                                  | ✅ 1434 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                                                      | ✅ clean                                          |
| `npm run lint`                                                                           | ✅ clean (exit 0)                                 |
| `npx vitest run` (events module + `EventForm`/`EventTemplateForm`/`EventEditPage` tests) | ✅ 125 passed (4 files)                           |

Alembic was forked into two heads (`4e18470473d6`/`d80493f28236`) at the
start of this pass — unrelated to this feature. Rather than add a second,
competing merge revision, this PR adopted PR #3437's `7ce50d36b948`
unchanged; see the Log entry in `PROGRESS.md` for detail.

Rotation row 16 → ✅ (pending PR merge). Next: Feature 17 (Training core).

---

## Pass 8 (2026-10-15) — real delta (36 commits), 0 fixes needed, file-storage hardening + two new attendance-petition routes reviewed clean

**Watchdog pickup.** PR #3291 (Feature 15, Scheduling, pass 8) had merged
touching only `PROGRESS.md` and its own findings file (docs-only, confirmed
via `git show --stat` on the merge commit, `dbe9abc3c`), so per
`PROGRESS.md`'s own rule it was not independently recordable. No
`claude/security-review-*` PR was open (`search_pull_requests`,
`is:open head:claude/security-review-`, 0 results); rotation row 16
(Events & requests) was the first `⬜`.

### Scope

**Confirmed a complete clone before trusting any commit count** —
`git rev-parse --is-shallow-repository` → `false`; no truncation risk.
Since pass 7's merge (`b48425bea`, PR #2972, 2026-10-06): **36 non-merge
commits** touch this feature's declared files (32 across the 7 backend
`.py` files below the model layer, plus the 2 model files and 1 frontend
file, counted separately) — another genuinely active window, not a
near-zero-delta one.

**No scope gap this pass.** `guest_check_in_service.py` and
`attendance_dashboard_service.py` (named in the XC-1 commit message below
as already-validated callees) were checked for their own changes in this
window: `guest_check_in_service.py` picked up only a mypy-typing commit
(`de96f2367`, no behavior change); `attendance_dashboard_service.py` is
Users/Membership-domain code (meeting attendance, voting eligibility), not
Events', and already belongs to a different rotation slot. Neither needed
adding to this feature's declared scope, unlike pass 7's petition/organizer
files.

### Re-verified standing items

- **EV-23 — now resolved**, between pass 7 and this pass (owner decision,
  2026-10-11). `e78ffd4f2` ("feat(events): warn on every ahead-of-phase
  session in a series RSVP (EV-23)") adds `SeriesPhaseGateWarning` and an
  `override` parameter to `rsvp_to_series` (`event_service.py:2404`+):
  a **going** series RSVP now evaluates `_evaluate_session_phase_warning`
  for every future occurrence before writing anything, and if any are
  ahead of the member's training phase, raises a 409 `phase_gate` with the
  full list of occurrences rather than silently overriding, as it did when
  pass 3/4/6/7 left this open. `useRSVPForm`'s series branch confirms
  against the list and retries with `override=true`. Tests:
  `test_event_rsvp_waitlist.py::TestRsvpToSeries`,
  `test_series_rsvp_phase_gate_endpoint.py`, `hooks/useRSVPForm.test.ts` —
  all present and passing in this pass's own gate run. `KNOWN_LIMITATIONS.md`'s
  EV-23 entry already carries the `✅ Resolved` banner — re-read and
  accurate, not re-asserted. **Closed.**
- **EV-26 — still fixed, unregressed.** The per-department
  `organization_locks` upsert-before-event-lock mechanism pass 7 confirmed
  fixed is untouched in this window (`check_overlapping_events` call sites
  in `event_service.py::create_event`/`update_event` and
  `event_requests.py::schedule_request` all still route through it — grepped
  at their current line numbers, same shape as pass 7). `KNOWN_LIMITATIONS.md`'s
  EV-26 entry (the accepted cross-department residual) re-read and still
  accurate.
- **`check_request_status`'s 256-bit token, still unrated-limited by
  design** — `generate_status_token()` (`models/event_request.py:41`)
  still `secrets.token_urlsafe(32)`, confirmed unchanged by direct read
  (the model file's diff this pass is the `Mapped[]`/`mapped_column()`
  rewrite only — see below — no change to the function body). Neither
  `GET /status/{token}` nor `POST /status/{token}/cancel` carries a
  rate-limit dependency; same conclusion as every prior pass — brute-forcing
  a 256-bit token is not the threat a per-IP limiter addresses, and both
  routes require possessing the token. `POST /status/{token}/cancel` does
  still carry its own `check_ip_rate_limit` (mutation + email amplification
  guard), unchanged.
- **`ondelete="SET NULL"` nullability** — every FK in `models/event.py` and
  `models/event_request.py` re-checked line-by-line against the full model
  diff (both files were rewritten this window from `Column(...)` to
  `Mapped[T] = mapped_column(...)` for mypy — see below); every `SET NULL`
  FK (`Event.organizer_id`/`alternate_organizer_id`/`last_modified_by`,
  `EventRSVP.overridden_by`, `EventAttendancePetition.reviewed_by`,
  `EventRequest.assigned_to`/`event_id`/`shift_id`, the prospect-link
  fields) still pairs with `nullable=True`. No regression from the rewrite.

### Real commits reviewed

- **`7835d0bb5`** ("Confine stored upload files to their organization and
  close file-access gaps") — Phase 1 of a repo-wide file-storage hardening
  pass. Its `events.py` hunk (84 lines) is a genuine security hardening fix,
  already landed and tested, not something this pass needed to apply:
  `GET /{event_id}/attachments` and `GET /{event_id}/attachments/{id}`
  previously required only `get_current_user` (any authenticated member of
  _some_ org — org-scoped by the query, but with no permission check at
  all) and now require `events.view` or `events.manage` via
  `_load_event_for_attachment_read`, which also 404s a draft event's
  attachments for a non-manager (same response as "doesn't exist", per the
  no-403-oracle pattern this feature uses elsewhere). The upload path also
  gained an extension/detected-MIME agreement check and started storing/
  trusting only the detected MIME type, and downloads now serve a stored
  `file_type` as `application/octet-stream` unless it is in
  `ALLOWED_ATTACHMENT_MIME_TYPES` — closing a path where the `attachments`
  JSON column, being writable through the generic event update payload,
  could otherwise get an attacker-chosen `Content-Type` echoed back at
  download time. Read in full; no gap found in the new code.
- **`1a2aae0d7`** ("fix(events): validate client-supplied foreign keys are
  in-org (XC-1)") — `PATCH /events/settings`'s
  `request_pipeline.default_assignee_id` is now checked with
  `assert_in_org` before being persisted (`events.py:945`+), closing a gap
  where a foreign org's user id was stored (though never actioned, since
  `apply_default_assignee` already re-checked at read time). Already
  landed with its own test (`test_xc1_scheduling_events.py`); re-verified
  by direct read, not re-derived.
- **`9069e0674`/`dd7f2dae9`/`2b07517ed`/`02227688c`** — the attendance-
  petition withdraw/pending-list feature, the two new routes in
  `event_attendance_petitions.py`:
  - `GET /attendance-petitions/pending?scope={mine,all}` —
    `list_pending_for_reviewer` raises `PermissionError` (→ 403) for
    `scope=all` unless the caller holds `events.manage`
    (`event_attendance_petition_service.py:249`); `scope=mine` (the
    default) is further restricted in the query itself to events the
    caller organizes or is alternate for
    (`Event.organizer_id == reviewer.id OR Event.alternate_organizer_id
== reviewer.id`), and the join on `Event` carries
    `Event.organization_id == organization_id` so no cross-tenant read is
    possible regardless of scope. The caller's own petitions are excluded
    either way (separation of duties, `pending_petition_criteria`).
  - `DELETE /{event_id}/attendance-petitions/mine` — `withdraw()` takes
    `.with_for_update()` on the petition row before checking/incrementing
    `withdrawal_count`, closing the same race `create_or_update_rsvp`
    already guards against (Pitfall #27); capped at
    `MAX_PETITION_WITHDRAWALS` (2) so the request cannot be cycled to
    re-notify reviewers indefinitely; a decided (non-pending) petition
    cannot be withdrawn.
  - The frontend route, `/events/attendance-requests`
    (`pages/AttendanceRequestsPage.tsx`, wired in
    `modules/events/routes.tsx`), is reachable by **any** authenticated
    member with no client-side permission gate — correct, since the
    server decides the visible set per the scope rules above and a route
    gate would only lock out organizers who hold no `events.manage`.
    Registered in all three route registries (`APPLICATION_PAGES.md:296`,
    `testingRegistry.ts:319`, `mobile-route-inventory.ts:274`) —
    `check_route_permissions.py --strict` confirms 0 errors against the
    current 270-route count.
  - The companion migration, `a0b34c886658`, adds the `withdrawn` enum
    value and `withdrawal_count` column; both guarded with `_has_table`/
    `_has_column` checks for a `create_all`-built install (Pitfall/
    Checklist #26), and the downgrade deletes `withdrawn` rows before
    narrowing the enum back. Reviewed clean.
  - Reviewer-facing emails in `_notify_reviewers` still run `name`/`title`/
    `petition.reason` through `html.escape` (confirmed at
    `event_attendance_petition_service.py:759` and the surrounding HTML
    template) before interpolating into the HTML body; the new
    finalized-event notice text added alongside is static, not
    user-supplied.
- **`da31be810`** ("fix(events): a finalized event can be edited from the
  edit form") — business-rule correctness fix (an attendance-finalized
  event's edit form could not save even an unrelated field, e.g. a title
  typo); `update_event`/`update_future_events` now compare each
  attendance-sensitive field against its _stored_ value rather than
  refusing on mere presence in the payload. No tenancy or auth surface;
  the attendance lock itself (which fields are refused when actually
  changed) is unweakened — re-read the full diff to confirm the refusal
  condition narrowed correctly rather than being dropped.
- **`3cdbef61f`** (W21-6) — `get_analytics_summary`'s "Avg Attendance
  Rate" changed from a pooled ratio (which counted an upcoming event's
  not-yet-checked-in Going RSVPs as no-shows) to a mean of each _past_
  event's own checked-in/Going ratio. Math correctness, still
  `organization_id`-scoped on every query touched, no new unbounded query.
- **`bd89a18a5`/`4cc9d4ae8`** (W19-1/W19-3) — waitlist promotion now also
  emails the promoted member (through `member_receives_email`/
  `EmailKind.EVENT_WAITLIST`, respecting the member's own notification
  preference and the department's required-kinds policy — Pitfall #18
  compliant) and records the promotion in `RSVPHistory` with
  `is_automatic=True`, so an automatic promotion cannot be misread as the
  member's own status change. Both non-fatal (wrapped in
  `try/except Exception: logger.error(...)`), matching this feature's
  existing discipline for best-effort side effects.
- **`9aca4fb41`** ("Fix mypy errors under app/api … and five real bugs")
  — two of the "five real bugs" land in this feature's files:
  `get_outreach_type_labels` (public, no-auth) no longer does a
  module-level circular import of `EVENT_SETTINGS_DEFAULTS` from
  `events.py` (replaced with `get_outreach_types(None)`, same output);
  `update_event`/`check_in_attendee`/`manager_add_attendee`/
  `override_rsvp_attendance`/`record_actual_times`/`reopen_attendance`/
  `get_qr_check_in_data` all previously tested only `if error:` against a
  `(obj, error)` tuple that can legitimately be `(None, None)` for a
  truthy-but-empty case — a real 500-instead-of-404 bug on an unknown
  event id with a significant change, now fixed to `if error or obj is
None` with a regression test (`test_update_event_unknown_id.py`).
  Correctness, not a security finding, but read in full since it touches
  every error-handling branch in the file.
- **`265a26be3`/`51c77a9ce`/`0d4d7c5a0`/`99a573420`/`d59c4cfda`/
  `197bdc9fe`/`ce50c5c6b`/`435c97cd2`/`73d2aedb9`/`0adb6353d`/`1a883bd8d`/
  `04ed11ca9`/`6cd9c199f`/`c5c761220`/`f81e769a5`/`1a7abb5d8`/`a1dfe82e3`/
  `010012f06`/`b893e01ff`/`1e61e28a6`/`4ccd5daa6`** — remaining merges,
  mypy-typing/`Mapped[]` narrowing passes, display-only text changes
  (resend-count wording, finalized-event reviewer notice), and the
  repo-wide upload-storage/encryption-at-rest phase 2
  (`ce50c5c6b`/`197bdc9fe`) whose touch on this feature's files is limited
  to the same attachment path already covered under `7835d0bb5` above.
  Spot-checked each for a new unscoped by-id query or a dropped
  `nullable=True`; none found.

### Route inventory

**`events.py`: 58 routes, unchanged** — confirmed via
`git diff b48425bea..HEAD -- events.py | grep -E '^[+-]@router\.'`
showing only the pre-existing `/{event_id}/attachments` list route (its
dependency strengthened, not replaced — see `7835d0bb5` above), and via a
fresh `grep -c '^@router\.'` count. **`event_requests.py`: 23 routes,
unchanged** — zero `@router` decorator diff lines.
**`event_attendance_petitions.py`: 7 routes, up from 5** — the two new
routes reviewed above, confirmed via the same diff method.

### Verified good ✅ (pass 8)

- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation (the one JSON-column
  write touched, `custom_fields`, now goes through the new
  `_with_own_lifecycle_markers` helper, which `copy.deepcopy()`s both the
  event's own lifecycle keys and the incoming payload before merging —
  stronger than the shallow-copy-and-reassign pattern Pitfall #12 warns
  against), no new seeded-grant change without a migration, no new
  unauthenticated route in this feature's own files.
- Every `SET NULL` FK still `nullable=True` after the `Mapped[]` rewrite
  of both model files (checked line-by-line, see above).
- The two new attendance-petition routes are clean on every checklist
  dimension (auth, permission/separation-of-duties, tenant isolation, row
  locking, output escaping), detailed above.
- The file-storage hardening commit's touch on this feature
  (`7835d0bb5`) is a genuine, already-fixed security hardening of the
  attachment list/download/upload paths — reviewed in full, no residual
  gap.

### Completion gate

| Check                                                 | Result                                            |
| ----------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                  | ✅ clean (2334 files unchanged)                   |
| `isort --check-only app/ tests/ alembic/`             | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head `c903fc771081`, 601 revisions      |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 270 routes, 0 errors, 0 warnings               |
| `pytest tests/ -k "event"` (python3.13)               | ✅ 1345 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                   | ✅ clean                                          |
| `npm run lint`                                        | ✅ clean (exit 0)                                 |

Rotation row 16 → ✅ (pending PR merge). Next: Feature 17 (Training core).

---

## Pass 7 (2026-10-06) — real delta (33 commits), 0 fixes needed, EV-26 confirmed fixed, scope widened by 3 files

**Watchdog pickup.** PR #2971 (Feature 15, Scheduling, pass 7) had merged
with 0 application-code changes (docs-only), so per `PROGRESS.md`'s own
rule it was not independently recordable. No `claude/security-review-*`
PR was open; rotation row 16 (Events & requests) was the first `⬜`.

### Scope

**Confirmed full-depth clone before trusting any commit count** —
`git fetch --unshallow` reported "already a complete repository"; no
truncation risk here. Since pass 6's merge (PR #2630, `f39a6c4fd`,
2026-09-17): **33 non-merge commits** touch the 12 declared scope files
— a genuinely active window, not a near-zero-delta one like pass 6.

**Scope gap found and closed.** Two new backend files
(`api/v1/endpoints/event_attendance_petitions.py`,
`services/event_attendance_petition_service.py`,
`services/event_organizer_service.py` — three files total) were added in
this window by real Events-feature commits (`9069e0674`, `e7918349b`)
but sat outside the declared 12-file scope, so a future pass would not
have picked up their diff. Reviewed all three in full against all seven
checklist dimensions this pass (see below) and found clean; **added to
this feature's declared scope** (header above) so they're diffed going
forward rather than silently skipped.

### Re-verified standing items

- **EV-26 — confirmed fixed, not merely unchanged.** `5b0929492`
  ("fix(events): serialize room bookings per department (EV-26)",
  2026-10-04) adds an `organization_locks`-style upsert lock
  (scope `room_booking`) taken before `check_overlapping_events` reads
  with `.with_for_update()`, and makes `update_event` take that lock
  before its own event-row lock. All three standing call sites
  (`event_service.py::create_event` ~line 394, `::update_event`
  ~line 924/1000, `event_requests.py::schedule_request` ~line 1131) now
  go through the locked path — confirmed by direct read, not the commit
  message. A same-day follow-up (`012f3da49`) generalizes the lock table
  for reuse by Training's enrollment lock without weakening this
  mechanism (same scope string, same upsert-before-event-lock order).
  `KNOWN_LIMITATIONS.md`'s EV-26 entry already documents the fix and its
  accepted cross-department residual (two departments racing the same
  gap-lock boundary fails loudly with a deadlock retry rather than
  double-booking) — re-read and confirmed accurate, not re-asserted.
  **Closed as fixed**, carrying forward only the documented residual.
- **EV-23 — still open, unchanged in substance.** `rsvp_to_series`
  (now `event_service.py:2181`, shifted from ~1808 by unrelated
  training-credit additions earlier in the file) still passes
  `override=True` unconditionally into `create_or_update_rsvp`
  (now line 2243), with the same comment naming a confirmation step the
  series UI still never collects. Still a product decision, not a bug;
  `KNOWN_LIMITATIONS.md`'s entry re-read and still accurate.

### Real commits reviewed, all clean (one is a genuine security-adjacent fix)

- **`f00912e1b`** — fixes 11 routes that either leaked the raw
  `ATTENDANCE_LOCKED::` internal marker or over-sanitized a legitimate
  lock message into a generic 500/400 instead of the correct 409.
  Security-adjacent error-handling correctness fix, well-tested with a
  new AST guard.
- **`e7918349b`** — adds `organizer_id`/`alternate_organizer_id` to
  `Event`, a `POST /events/{id}/transfer` route, and
  `event_organizer_service.py`. `validate_pair` explicitly validates
  both ids are active members of the caller's org before storing
  (XC-1, cited by name in-code); both FKs are `SET NULL` +
  `nullable=True`.
- **`9069e0674`** — new attendance-petition feature (model, 5-route
  endpoint file, service). Every route requires auth; `_assert_may_decide`
  refuses a reviewer deciding their own petition (separation of duties);
  every by-id lookup is org-scoped (XC-3); `approve()` locks the event
  row before the petition row (Pitfall #27); petition text is
  `html.escape`d before any email; `/attendance-petitions` already in
  `UNCACHEABLE_SUBSTRINGS` (added by the same commit).
  `EventAttendancePetition.reviewed_by` is `SET NULL` + `nullable=True`.
- **`106eed9c0`, `0d17c6e8a`, `cd3bf9339`, `b65142bd4`, `9d4d0d168`,
  `0f8aaafc5`, `a88005082`** — large training-credit/attendance-finalize
  rewrite series. Spot-checked every new `select()` for org-scoping (one,
  in `cd3bf9339`, actually added a missing `EventRSVP.organization_id`
  filter that wasn't there before — a minor hardening, not previously
  flagged); every new `.with_for_update()` pairs with
  `populate_existing=True` per the stated identity-map problem. No new
  XC-1/XC-3 issue.
- **`2317a5ca7`** (app-review W18, HIGH) — fixes recurring-series
  generation stepping in UTC instead of department wall-clock (a real DST
  bug) and fixes "this and all future" copying absolute times instead of
  applying a shift. Correctness, no tenancy/auth surface.
- **`690c9675c`, `ff78de73a`, `163916218`, `44b7b6a75`, `cd8c76135`,
  `977fc3a7d`** — refusal-message counting, all-or-nothing cohort
  shift/cancel via `defer_commit`, attendance-lock keyed on changed
  values rather than present fields, a clamped check-in pre-fill with a
  new org-scoped roster field, a server-computed `check_in_closes_at`
  field, and a sanitization wording/test strengthening. All clean.
- **`68169a1fe`, `63227fbba`** (workflow-review W19/W20) — an additive
  computed field and a cosmetic label fix. Real but minor, both clean.
- **`72dfb4f1e`, `b5fe2ca00`, `982a08d0b`, `e3ef10465`, `4c288887e`,
  `ccef747b2`, `68efcc3b9`, `28c2a3777`, `f92fbd927`** — shared
  email-policy/template plumbing and department-local-date/preferred-name
  display fixes, touching this feature's files only incidentally. All
  clean, no tenancy/auth surface.
- **`014a4a44a`** — declares explicit `ondelete="RESTRICT"` on previously
  implicit FKs in `event.py`. Every `SET NULL` FK in the current file
  (`organizer_id`, `alternate_organizer_id`, `last_modified_by`,
  `EventAttendancePetition.reviewed_by`, the prospect-link fields) still
  pairs with `nullable=True` — re-verified by reading every occurrence.

**Out of this feature's scope, correctly excluded:** `dabae068a` (app-review
Locations pass 3) and `a0307629d` (NFC-kiosk badge-tap) both touch
`location_service.py`, but only the NFC-kiosk code Locations owns, not
`check_overlapping_events` — confirmed via diff, and both are already
reviewed under the Locations feature's own rotation slot.

### Route inventory

**`events.py`: 58 routes, up from 55** — the two additions are
`GET /settings/position-options` (`events.manage`-gated, org-scoped
query) and `POST /{event_id}/transfer` (reviewed above), confirmed via
`git diff <baseline>..HEAD -- events.py | grep '^\+@router'` showing
exactly these two, and independently via a fresh `@router.*` decorator
count. **`event_requests.py`: 23 routes, unchanged** — zero diff in
`@router` decorator lines since baseline.

### Verified good ✅ (pass 7)

- No new unbounded query, no new CSV export, no new `.like()`/`.ilike()`
  usage, no new JSON-column shallow-copy mutation, no new seeded-grant
  change without a migration, no new unauthenticated route in this
  feature's own files (the one new public-facing surface in the window,
  the NFC-kiosk badge-tap, belongs to the Locations feature and is
  reviewed there — rate-limited, minimized response, audited).
- The three newly-in-scope files (petitions + organizer transfer) are
  clean on every checklist dimension, detailed above.

### Completion gate

| Check                                                 | Result                                            |
| ----------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                         | ✅ 0 violations                                   |
| `black --check` (scope)                               | ✅ clean                                          |
| `isort --check-only` (scope)                          | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`     | ✅ single head `15802f3df5c4`, 527 revisions      |
| `python3 scripts/check_route_permissions.py --strict` | ✅ 245 routes, 0 errors, 0 warnings               |
| `pytest tests/ -k "event"`                            | ✅ 1224 passed, 1 pre-existing skip (`pywebpush`) |
| `npm run typecheck`                                   | ✅ clean                                          |
| `npm run lint`                                        | ✅ clean                                          |

Rotation row 16 → ✅ (pending PR merge). Next: Feature 17 (Training core).

---

## Pass 6 (2026-09-17) — 0 fixed, 0 new findings, EV-23 and EV-26 re-confirmed unchanged, near-zero-delta re-verification against pass 5

**Scoped since pass 5's merge:** `abf8304de` (PR #2573/#2574). Diffed the full
declared surface — `events.py`, `event_requests.py`, `event_service.py`,
`event_request_service.py`, `models/event.py`, `models/event_request.py`,
`schemas/event.py`, `schemas/event_request.py`, `utils/event_attachments.py`,
`mcp/tools/events.py`, `mcp/tools/writes.py`, `services/location_service.py` —
plus one repo-wide `--stat` and one content grep (not filename) across every
new migration since the last pass, per the SCH-15/EC-14 lesson prior passes
in this file established.

**Ten of the twelve declared files are byte-identical to pass 5** (`git diff
--stat` returns nothing for `event_requests.py`, `event_request_service.py`,
both models, both schemas, `event_attachments.py`, both MCP tool files, and
`location_service.py`). Zero new migrations touch any table this feature owns
— in fact zero new migration files exist at all since pass 5's merge
(`git diff --name-only` against `alembic/versions/` is empty), so the
migration-content-grep step this pass ran had nothing to check.

**The only two changed files, `events.py` (+8/-4 by `--stat`, net 4 lines
excluding a comment) and `event_service.py` (+75/-0), are not this feature's
own change.** Both are entirely `49a7253ce` ("feat(prospective-members):
advance a meeting stage on finalized attendance") plus its immediate follow-up
`f999c0be0` — Membership Pipeline's own rotation feature (08, already ✅ this
pass), which moved a prospective-member meeting-stage advance off the
check-in moment and onto the event's own finalize/settle moment. Read in full
rather than skipped because it lands inside two files this feature owns:

- **`events.py`'s change is a comment-only removal.**
  `check_in_external_attendee` (around line 3288) no longer calls
  `GuestCheckInService.try_advance_attendance_pipeline` directly at check-in
  time — the call site is gone, replaced by a comment explaining the advance
  now runs at finalize. `GuestCheckInService` stays imported and used
  elsewhere in the file (`link_prospect_to_event`, confirmed by grep), so no
  F401. No route added or removed, no permission gate touched.
- **`event_service.py` gains `attendance_is_settled()` (a pure predicate: the
  event's attendance is finalized, or its effective end time is more than
  `PIPELINE_ATTENDANCE_SETTLE_DAYS` — default 7 — in the past) and
  `_advance_prospects_after_finalize()`, called from both of
  `finalize_event_attendance`'s exits.** Checked against this feature's own
  conventions: the naive-vs-aware datetime handling
  (`effective_end.replace(tzinfo=dt_timezone.utc)` when naive) matches the
  same `_as_utc` pattern this file already uses elsewhere (pass 5's own
  write-up on `_as_utc`/`_as_aware`), and the new `from app.core.config import
settings` import is used exactly once, so no F401/F811. The advance itself
  delegates to `GuestCheckInService(self.db)
.advance_prospects_for_settled_event(event)` inside a bare
  `try/except Exception: logger.exception(...)` — correct per the method's own
  docstring ("a pipeline failure must never roll back a finalize"), and
  matches this feature's existing discipline of never letting a best-effort
  side-effect turn a successful write into a 500 (the same shape
  `check_in_external_attendee`'s prospect-link try/except already used before
  this diff).
- **Read the callee anyway, since it queries `EventExternalAttendee` by
  `event_id` and this feature owns that table's parent.**
  `GuestCheckInService.advance_prospects_for_settled_event`
  (`guest_check_in_service.py:338`) filters
  `EventExternalAttendee.event_id == str(event.id)` **and**
  `EventExternalAttendee.organization_id == str(event.organization_id)` —
  correctly org-scoped, and `event` itself is always the row
  `finalize_event_attendance` already fetched org-scoped, so no
  client-supplied id reaches this query unfiltered. `try_advance_attendance_pipeline`
  passes `organization_id=str(event.organization_id)` on to
  `MembershipPipelineService.try_auto_advance_current_step` — same value,
  not attacker-influenceable. No IDOR, no cross-tenant read.
- **Two other files outside the declared list also changed and reference
  `Event`** (per the standing "grep beyond the declared list" discipline):
  `api/v1/endpoints/membership_pipeline.py` (`Event.id == event_id` paired
  with `Event.organization_id == organization_id` in the same `.where()`,
  line 867-869) and `services/membership_pipeline_service.py`
  (`_fetch_meeting_details`, `Event.organization_id == str(organization_id)`
  combined with `Event.id == str(event_id)` when an id is supplied, line
  3732+). Both are read-only, both org-scope every by-id lookup correctly,
  both are Membership Pipeline's own code and rotation entry, not this
  feature's — verified good, not a finding here, recorded so the "read
  everything that touches this feature's models" claim stays true rather than
  approximately true. `services/scheduled_tasks.py`'s new
  `run_prospect_attendance_advance` task (also MP-owned, not enumerated in
  this feature's declared surface) loops `organization_id`-scoped per org and
  never reads `Event` directly — no finding.
- **`forms_service.py` also changed (+178/-30) but not near the event-request
  intake path this feature shares with Forms.** Grepped the diff for
  `_process_event_request`/`event_request`/`EventRequest` — zero hits; the
  whole diff is Membership Pipeline's own form-submission-to-stage matching
  logic (comment-only change to a pre-existing query, per the diff read).
  Confirmed this feature's one shared entry point into Forms
  (`FormsService._process_event_request`) is untouched.

**Frontend:** one events-owned file changed,
`components/event-detail/EventProspectsCard.tsx` — a 3-line, purely cosmetic
diff (`card` → `card p-6`, `mb-3` → `mb-4`, `font-bold` → `font-medium`, no
logic, no new prop, no new API call). Confirmed by reading the full diff, not
inferred from the line count.

### Standing findings re-verified against current code, not re-derived

- **EV-26 still open, unregressed.** `LocationService.check_overlapping_events`
  (`location_service.py:286`) re-read in full: still a plain `select(Event)`
  with no `.with_for_update()` anywhere in the method. All three call sites
  unchanged: `event_service.py:234` (`create_event`), `event_service.py:782`
  (`update_event`), `event_requests.py:1129` (`schedule_request`'s
  create-calendar-event branch) — confirmed at their current line numbers by
  grep, not assumed from pass 5's citations. Left **FLAGGED**, same
  cross-cutting reasoning as pass 5 (the shared helper's other two callers,
  `training_session_service.py` and `course_cohort_service.py`, belong to
  different rotation features and a single-feature fix would change the
  helper's locking contract out from under them).
- **EV-23 still open, unregressed.** `rsvp_to_series`
  (`event_service.py:1808`) still passes `override=True` unconditionally at
  its one call into `create_or_update_rsvp` (line 1870, offset +62 from the
  function start — the function itself grew/shifted since pass 5 only because
  of unrelated code earlier in the file, not because this block changed), with
  the same "member confirmed... for the series" comment that names a
  confirmation the series UI still never collects. Left **FLAGGED**, same
  product-decision reasoning as passes 3-5.
- **Route inventory re-run from scratch (regex/AST extraction, not diff):**
  56/56 routes in `events.py`, 23/23 in `event_requests.py` — identical counts
  to pass 4/5. Every route's `Depends(...)` argument list extracted
  programmatically; the same five public/low-auth routes as every prior pass
  (`events.py`'s `GET /public-calendar` with no dependency;
  `event_requests.py`'s `POST /public` behind `_rate_limit_public_request` →
  `require_captcha` in that order, `GET /status/{token}`,
  `POST /status/{token}/cancel`, `GET /types/labels`). No new unauthenticated
  route.
- **`ondelete="SET NULL"` nullability, RSVP capacity locking (Pitfall #27,
  both halves), no `.like()`/`.ilike()` anywhere in this feature's files, no
  CSV export** — all re-confirmed by re-reading the current code, not
  re-cited from pass 5's text, since `models/event.py`, `models/event_request.py`
  and `event_service.py`'s RSVP/waitlist block are all byte-identical or
  untouched by this pass's one diff.

## Findings (pass 6)

None. Every change since pass 5's merge either belongs to another rotation
feature's own diff (Membership Pipeline, already ✅ this pass) touching this
feature's files incidentally and correctly (org-scoped, no new route, no new
unauthenticated surface), or is a 3-line cosmetic frontend tweak. Both standing
flags (EV-23, EV-26) re-confirmed unchanged at their current line numbers.

## Completion gate (pass 6)

| Check                                             | Result                                                 |
| ------------------------------------------------- | ------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                        |
| `black --check app/ tests/ alembic/`              | ✅ 1599 files unchanged                                |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                               |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, 444 revisions (same as pass 5, no new) |
| `pytest tests/ -k "event"`                        | ✅ 937 passed, 1 skipped (pre-existing, pywebpush)     |
| `npm run typecheck`                               | ✅ 0 errors                                            |
| `npm run lint`                                    | ✅ 0 errors/warnings                                   |

No file this feature owns needed a fix, so nothing was committed to
production code this pass; the only change in this PR is this findings-file
update and `PROGRESS.md`'s bookkeeping.

---

## Pass 5 (2026-09-15) — 0 fixed, 1 new finding flagged (EV-26, P2/P3, cross-cutting), EV-23 re-flagged, full re-verification against pass 4

**Scoped since pass 4's merge:** `32763ddbe` (PR #2451). Real churn in five
files: `api/v1/endpoints/event_requests.py` (+259/-49),
`api/v1/endpoints/events.py` (+2/-2), `schemas/event.py` (+11/-2),
`schemas/event_request.py` (+94/-13), `services/event_request_service.py`
(+~250 net) — `models/event.py`, `models/event_request.py`,
`utils/event_attachments.py`, `mcp/tools/events.py` and `mcp/tools/writes.py`
are **byte-identical** to pass 4 (`git diff --stat` confirms zero output for
all five). Two new migrations touch `organizations.settings`/`event_requests`:
`d19b2c2ae9b9` (enables `accept_public_requests` on orgs whose published form
already produces requests today — a careful, non-widening backfill, read in
full) and `0533644945cd` (settles off-list `date_flexibility`/
`venue_preference`/`preferred_time_of_day` values already stored, per pitfall
#20). Both guard on the target table existing (pitfall #26), are collation-
and MariaDB-aware, and document their own irreversibility correctly. No
finding in either.

**The whole diff is one feature: PR #2447, "public outreach event-request
pipeline" — tying `event_requests` to the department calendar and closing the
Forms-path/JSON-endpoint parity gap for the `accept_public_requests` toggle.**
This PR carried its own five rounds of Codex review during development
(`f9f80f798` through `055934f3f`, all visible in `git log`), so this pass's
job was to re-verify the merged result rather than assume the review history
implies safety. Read in full against all seven checklist dimensions:

- **Public-surface additions re-checked at the same bar as EV-5/EV-18/EV-19.**
  `submit_public_event_request`'s dependency order
  (`_rate_limit_public_request` → `require_captcha`), the 404-for-both
  (nonexistent org vs. opted-out org) oracle prevention, the honeypot's
  no-write/no-counter-spend contract, and the "every rejection above the
  daily-cap INCR" ordering are all **unchanged and re-confirmed** at their
  current line numbers (`event_requests.py:256-353`). The new
  `normalize_request_preferences` call sits _above_ the lead-time check,
  which is correct — it settles `date_flexibility` before the gate measures
  it, and neither reads nor writes anything metered.
- **The Forms-path second public entry into this pipeline
  (`FormsService._process_event_request`, `forms_service.py:2570-2820`) is
  Forms-owned code, not re-owned here** — its own `POST /public/forms/{slug}`
  endpoint carries its own `_rate_limit_submit` + `require_captcha` pair
  (`api/public/forms.py:143`), so it inherits rate-limiting and CAPTCHA
  independently rather than through this feature's dependency. Read anyway
  because it now calls seven functions this feature owns
  (`normalize_request_preferences`, `clamp_text_fields`,
  `parse_audience_size`, `public_daily_limit`, `lead_time_error`,
  `apply_default_assignee`, `get_pipeline_settings`): every fallible read
  (`parse_audience_size`, `_parse_request_date`) is ordered above the
  `daily_cap_exceeded` INCR, matching the JSON endpoint's own EV-19 discipline
  and explicitly commented as doing so (`forms_service.py:2727-2762`) — a
  malformed answer costs the one field, never the department's daily
  allowance. `clamp_text_fields` truncates (never rejects) free text to the
  columns' widths before that same counter, closing the one gap unique to
  this path: the JSON endpoint's schema already bounds every string via
  Pydantic `max_length`, but a generated public form's fields sit at
  `FormsService.MAX_TEXT_LENGTH` (5000), so nothing before this fix stopped an
  over-long mapped value reaching MySQL as a `DataError` _after_ the counter
  was already spent. Confirmed present, not merely commented.
- **Org-scoping (14a) re-verified by direct enumeration, not sampling.** Every
  `EventRequest.id == request_id` site in `event_requests.py` (9 occurrences:
  lines 749, 770, 896, 966, 1014, 1275, 1398, 1493, 1574) carries
  `EventRequest.organization_id == current_user.organization_id` (or, at
  `_load_request_for_staffing:1574`, the caller-supplied `organization_id`
  parameter, itself always `current_user.organization_id` at every call site —
  confirmed by grep) in the same `.where()`. The new
  `get_linked_calendar_event` helper (`event_request_service.py:429-451`)
  resolves the request's `event_id` through `Event.organization_id ==
event_request.organization_id` explicitly, with a comment naming pitfall
  #14a — a request row edited by any other path cannot be made to point at
  another org's calendar event and reach it through this link.
- **Client-supplied FK validation (14c) re-verified.** `schedule_request`'s
  `data.location_id` is checked with `assert_in_org` before being stored on
  the request (`event_requests.py:1046-1056`), and independently re-validated
  inside `EventService.update_event`/`create_event` when it actually reaches
  either (`event_service.py:727-733`, `:189-190`) — two checks, not one
  substituting for the other, both still present.
- **Update-payload omitted-vs-null discipline (pitfall #1) holds through the
  new calendar-sync code.** `sync_calendar_event_date`'s `update_fields` dict
  only ever contains `location_id` when the caller actually supplied one
  (`event_request_service.py:567-573`), matching `schedule_request`'s own
  `EventUpdate(**update_fields)` construction — a reschedule that names no new
  room does not clear the room the linked event already had.
- **JSON-column / dirty-tracking discipline (pitfall #12) — not applicable to
  this diff.** No JSON column is touched by any of the new functions;
  `event_request.event_end_date`/`event_date` are plain `DateTime` columns
  reassigned directly.
- **`_as_utc`/`_as_aware` datetime-awareness helpers, read in full.** Both
  correctly special-case a naive value as "already UTC" rather than raising or
  guessing, matching the model comment CLAUDE.md's Date/time rule requires;
  the schema-level one (`schemas/event_request.py:_as_utc`) is also careful to
  convert (not merely accept) an aware-but-non-UTC value before storage, since
  the MySQL driver formats by wall clock and silently drops the offset —
  confirmed this is exactly the bug the docstring says it fixes by reading the
  pymysql behavior claim against the driver's own datetime-formatting
  contract, not just trusting the comment.
- **No new CSV export, no `.like()`/`.ilike()`, no new unauthenticated route.**
  Re-confirmed by grep across the full diff; `import_events_csv` remains the
  only CSV-adjacent code in this feature (an import, unaffected).
- **Frontend:** two files changed since pass 4 (`EventTemplatesPage.tsx`,
  `EventsPage.tsx`), both from the cross-cutting pitfall #31 sweep
  (`0d3f9b833`, "Stop a click outside a dialog from discarding the form") —
  removed a `modal-overlay` click handler in each, matching the rule's
  mechanical fix exactly. Not this feature's own change and not re-litigated;
  confirmed the diff is nothing but that one-line removal in both files.
- **Route inventory:** 23/23 routes in `event_requests.py` (unchanged from
  pass 4), permission gates re-extracted programmatically and diffed —
  identical except the two lines already covered under events.py below. The
  five public/low-auth routes are the same ones prior passes named.
- **`events.py`'s only change:** `list_event_attendees` widened from
  `events.view` to `events.view` OR `events.manage` (`events.py:1718`) —
  the safe direction (a manager who lost the baseline `events.view` grant can
  still see who is coming), part of the same repo-wide "admit the manage
  grant to seven reads that branch on it" commit (`4b7bd1adb`) that touched
  several other features' files in this range; confirmed the other six reads
  it touched are outside this feature's two files.

### Re-verified from pass 4, not re-derived

- **EV-23 still open, unregressed.** `rsvp_to_series` still passes
  `override=True` unconditionally (`event_service.py`, byte-identical to
  pass 4 in this exact function per `git diff --stat`). Left **FLAGGED**,
  same reasoning as pass 3/4 — a product decision on what "the" phase-gate
  warning means for a series is still outstanding.
- **`ondelete="SET NULL"` nullability** — re-grepped all FKs across
  `models/event.py` and `models/event_request.py` (byte-identical to pass 4,
  so this is a re-confirmation of an unchanged file, not a fresh audit); all
  `nullable=True`.
- **RSVP capacity locking, both halves of Pitfall #27**, re-read at their
  current line numbers in `create_or_update_rsvp` and `promote_from_waitlist`
  — unchanged since `event_service.py` did not change in this pass's diff.
- **Events-specific MCP tools** (`app/mcp/tools/events.py`,
  `app/mcp/tools/writes.py`) — byte-identical to pass 4, no re-read needed.
- **`check_request_status`'s 256-bit token** — `generate_status_token()`
  unchanged (`models/event_request.py` byte-identical to pass 4); confirmed
  `secrets.token_urlsafe(32)` still the source. Neither public token route
  (`GET /status/{token}`, `POST /status/{token}/cancel`) carries a
  `_rate_limit_public_request` dependency, same as every prior pass — not a
  gap, since brute-forcing a 256-bit token is not the threat a per-IP limiter
  addresses and both routes require possessing the token to do anything.

## Findings (pass 5)

### EV-26 — P2/P3 (availability/correctness, cross-cutting) — room double-booking check has no row lock; two concurrent schedules can double-book the same location — FLAGGED, not fixed

**What:** `LocationService.check_overlapping_events` (`location_service.py:286`)
is a plain, non-locking `SELECT` — no `.with_for_update()` — that every write
path in this feature treats as its sole concurrency control for room booking:
`EventService.create_event` (`event_service.py:193`), `EventService.update_event`
(`event_service.py:741`), and `event_request_service`'s scheduling path via
`event_requests.py:1129` (`schedule_request`'s "create calendar event" branch).
Two coordinators (or one coordinator double-clicking, or two browser tabs)
scheduling different events into the same room for overlapping times can both
read "no conflict" before either has committed, and both commit — the same
read-then-write shape CLAUDE.md pitfall #27 describes for RSVP/shift seat
capacity, applied to a time-range instead of a seat count.

**This is not new code and not introduced by this pass's diff** — `create_event`'s
call site predates pass 1, and pass 1-4 never flagged it. Found this pass by
following pitfall #27 as a checklist item rather than only re-verifying the two
sites (RSVP, waitlist promotion) prior passes had already named — the same kind
of scope gap pass 2's own retrospective describes ("re-read the mechanisms
[the prior pass] had named" rather than searching for ones no pass had). Owned
here per CLAUDE.md's "no acceptable pre-existing errors": found while reviewing
this feature's own write paths, regardless of age.

**Failure scenario:** a department has one training room. Two officers, in two
tabs, each schedule a different outreach request (or one outreach request and
one ordinary training event) into that room for the same Tuesday evening.
Both `schedule_request`/`create_event` calls run `check_overlapping_events`
before either has written its new `Event` row; both see zero overlapping
events (the other transaction's insert isn't visible yet, and nothing locks
the location or the time range to prevent it); both proceed to create/update
their `Event`. The department now has two events booked into the same
physical room at the same time, discovered only when someone actually shows
up.

**Impact:** LOW/MED. No tenant-isolation or authorization boundary is
crossed — `location_id` and `organization_id` are both correctly scoped
throughout, so this cannot double-book _across_ organizations, only within
one. Every write site requiring this check already sits behind
`events.manage`, so the actors who can trigger it are coordinators, not
arbitrary members — this is a data-correctness/availability bug (a
physically double-booked room), not a security exposure, but for a fire
department a double-booked apparatus bay or training room has a real
operational cost.

**Why not fixed here.** This is genuinely cross-cutting, not confined to
Events & Requests: `check_overlapping_events` has the identical
no-lock shape at every one of its five call sites, and two of the other three
belong to different features entirely — `training_session_service.py:240`
and `course_cohort_service.py:220` (Training/Scheduling-adjacent, each with
their own rotation entry). A same-pass fix confined to this feature's two
call sites (`event_service.py`, `event_requests.py`) would leave the other
two callers of the identical unlocked helper unfixed while changing the
shared helper's locking contract out from under them — exactly the kind of
change CLAUDE.md's pitfall #22 warns is delicate to get right when a resource
is shared across independently-reasoned-about call sites. The correct fix
(most likely: `LocationService.get_location(..., for_update=True)` to lock
the `Location` row before running the overlap check and before the
create/update commits, mirroring the "lock the parent row, then take a
locking read" shape `create_or_update_rsvp`/`promote_from_waitlist` already
established for seat capacity) needs a single pass across all five call sites
at once, plus a check that no code path ever needs to hold a lock on both a
`Location` row and an `Event`/`Shift`/`Cohort` row in an order that could
deadlock against another path doing the reverse — that survey is out of scope
for a single-feature review.

**Recommendation for whoever picks this up:** add an optional
`for_update: bool = False` parameter to `LocationService.get_location`
(mirroring `get_shift_by_id`'s own `for_update` parameter, already
established in Scheduling), have every `check_overlapping_events` caller
lock the `Location` row first via that parameter before running the overlap
query and before the write, and add the new site to
`tests/test_capacity_locking.py`'s enumeration — that guard test currently
covers only hard seat/quantity caps (RSVP, shift assignment, budgets,
inventory) and has no entry for a time-range overlap check, so this class of
bug has no ratchet today. Mirrored in `docs/KNOWN_LIMITATIONS.md`.

## Completion gate (pass 5)

| Check                                             | Result                                                                                                                                                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations (no files touched this pass)                                                                                                                      |
| `black --check app/ tests/ alembic/`              | ✅ 1595 files unchanged                                                                                                                                           |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                                                                                                                          |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, 444 revisions (two new since pass 4)                                                                                                              |
| `pytest tests/ -k "event"`                        | ✅ 924 passed, 1 skipped (pre-existing, pywebpush)                                                                                                                |
| `pytest tests/` (full backend suite)              | ✅ 12577 passed, 21 skipped (all pre-existing: Docker/no-MySQL/optional-dep/opt-in), 0 failed                                                                     |
| `tsc --noEmit` / `eslint .`                       | not run — no frontend file touched by this pass's own changes (the two pitfall #31 files predate this pass and are already covered by that rule's own guard test) |

No backend or frontend file was modified in this pass — the one new finding
(EV-26) is cross-cutting and flagged rather than fixed, and every standing
flag/mechanism re-verified matched the code exactly, so there was nothing to
change.

---

## Pass 4 (2026-09-10) — 1 fix (EV-24, P2), EV-23 re-flagged, full re-verification against pass 3

**Scoped since pass 3's merge:** `7af79795` (PR #2216). Diffed the nine
files pass 3 declared, plus a fresh grep across every backend file changed
in range for `from app.models.event import` / `from app.models.event_request
import` / `EventService(` / `EventRequestService` / `event_request_service.`
— none found beyond the declared surface, so this pass's "nothing else
touches these models" claim is checked, not assumed (the EC-14/SCH-15
lesson pass 2/3 both cite).

**Five of the nine changed:** `events.py` (+94/-19), `schemas/event.py`
(+11), `event_service.py` (+36/-9, before this pass's own fix),
`forms_service.py` (+257/-30, a Forms-module deadlock-retry fix — see
below). `event_requests.py`, `event_request_service.py`,
`models/event.py`, `models/event_request.py`, `schemas/event_request.py`
are **byte-identical** to pass 3 (`git diff --stat` confirms). No new
migration touches `events`, `event_requests`, or `event_rsvps`
(`git diff --name-only` against `alembic/versions/`, then grepped each
changed file's content — not filename — for the three table names; zero
hits, matching the SCH-15-pass-2-established discipline of not trusting a
migration's filename to say what it touches).

**The whole non-fix diff is one feature, read in full: member/manager-visible
event organizer names.** `events.py` gained `_resolve_display_names` /
`_names_to_resolve` (batched, org-scoped `User` lookup keyed by response
field so the organizer and the finalizer don't collapse onto one another) and
wired `created_by_name` onto `GET /{event_id}` and
`get_check_in_monitoring_stats` (an `outerjoin` constrained to
`creator.organization_id == Event.organization_id`, so a `created_by`
pointing outside the org resolves to no name rather than naming a
stranger). Both gate the field the same way: `get_event`'s `created_by_name`
resolves only for a caller holding `events.manage`
(`_names_to_resolve` — the gate lives server-side because this endpoint's
response is cached client-side, so a field withheld only in JSX would still
ship to every member); `get_check_in_monitoring_stats` sits entirely behind
its own `events.manage`-gated route, so presence alone is the only condition
worth checking there. `_build_event_response` never populates
`created_by_name` at any of its other six call sites (`list_events`,
`create_event`, `update_event`, `duplicate_event`, `cancel_event`,
`finalize_attendance`, `end_event`) — confirmed by grep, not inferred — so
the field defaults to `None` everywhere except the one gated detail read.
Frontend: `EventDetailPage.tsx`, `EventCheckInMonitoringPage.tsx`,
`EventCheckInModal.tsx`, `EventOverrideAttendanceModal.tsx` thread the same
string through as a plain prop with no independent fetch; the check-in
monitoring page also gained a full-response shape guard (rejects a payload
missing any required field rather than rendering blank totals) and switched
its QR-check-in-data fetch to `_skipCache: true` (a staleness fix — the
90s stale-while-revalidate window could show a closed check-in window as
still open — not a security change). No new endpoint, no new unauthenticated
route, no change to any org-scoping or permission gate. **Verified good, no
finding.**

`forms_service.py`'s diff is the Forms module's own deadlock-retry fix for
`submit_public_form` (an InnoDB gap-lock collision between two first-ever
submissions to two _different_ no-repeat forms, same shape as FAC-45/MSG-13)
— it touches `_process_integrations`'s caller, the function this feature's
`_process_event_request` hooks into, but not that hook itself. Owned by the
Forms feature's own rotation entry, not re-litigated here; confirmed by
reading it that the retry loop re-runs `get_form_by_slug` and the intake
guards but calls `_process_integrations` (and therefore
`_process_event_request`) at most once per successful commit, so this
feature's intake path is not exposed to a double-processed submission by the
retry.

### Route inventory re-run from scratch (AST walk, not diff)

56/56 routes in `events.py` (one more than pass 3's stated "55/55" — no
`@router` line was added or removed since `7af79795`, so this is pass 3's
count being off by one, not a regression; re-verified by grepping `@router\.`
occurrences directly) and 23/23 in `event_requests.py`, both matching the
prior passes' route sets exactly. Every route's `Depends(...)` and
`require_permission(...)`/`require_all_permissions(...)` arguments extracted
programmatically and diffed against pass 3's inventory: identical gates
throughout. No new unauthenticated route. The five public/low-auth routes
are the same ones prior passes named: `events.py`'s
`GET /public-calendar` (no dependency); `event_requests.py`'s
`POST /public` (`_rate_limit_public_request` → `require_captcha`, in that
order — EV-18's fix re-confirmed still in place), `GET /status/{token}`,
`POST /status/{token}/cancel`, and `GET /types/labels`.

### Re-verified from pass 3, not re-derived

- **EV-23 still open, unregressed.** `rsvp_to_series` still passes
  `override=True` unconditionally to every occurrence
  (`event_service.py:1777`), with the same comment claiming a confirmation
  that does not exist anywhere in the series path. Confirmed no frontend or
  backend change since pass 3 touches this — `event_service.py`'s diff this
  round is entirely the organizer-name feature above, nowhere near
  `rsvp_to_series`. Left **FLAGGED**, unchanged from pass 3's reasoning
  (a series spanning multiple training phases has no single-valued "the"
  warning without a product decision on which occurrence it warns for).
- **`ondelete="SET NULL"` nullability** — re-grepped all 8 such FKs across
  `models/event.py` and `models/event_request.py`; all `nullable=True`.
- **No `.like()`/`.ilike()` anywhere in this feature's four backend files** —
  re-confirmed by grep.
- **No CSV export** — `import_events_csv` remains an import
  (`csv.DictReader`), not an export; `SafeCsvWriter` does not apply.
- **RSVP capacity locking, both halves of Pitfall #27**, re-read at their
  current line numbers in `create_or_update_rsvp` and `promote_from_waitlist`
  — event-row lock, then a locking capacity read, before the waitlist
  decision, at both sites.
- **Events-specific MCP tools** (`app/mcp/tools/events.py`,
  `app/mcp/tools/writes.py`) — byte-identical to pass 3 (`git diff --stat`),
  no re-read needed.
- **Frontend banned-pattern sweep** re-run over the 24 files that changed
  since pass 3 (`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`,
  the three banned `.toLocale*` methods, a `date-fns` import, a direct
  `fetch(` call, `localStorage`) — zero hits beyond the same two
  already-sanctioned `EventsPage.tsx` filter-preset uses pass 2 named.

## Findings (pass 4)

### EV-24 — P2 (fairness/ordering, not tenancy or capacity-correctness) — resubmitting an already-waitlisted RSVP could promote it ahead of an earlier-queued party — ✅ FIXED

**What:** flagged, not fixed, in pass 3. `create_or_update_rsvp`'s capacity
check only ever asked "does _this_ party fit the current gap" — including
when `existing_rsvp` was already `WAITLISTED` and the member was merely
resubmitting (editing notes, e.g., via the modal's prefilled reopen).
`promote_from_waitlist` itself never promotes anyone while an earlier,
ever-admissible party is still queued, even one that does not currently fit
("first in line stays first in line" — the queue query's own
comment/test), but the direct-resubmission path never asked that question
at all.

**Where:** `app/services/event_service.py`, `create_or_update_rsvp`
(capacity-decision block, was `event_service.py:1477-1480` at pass 3).

**Failure scenario:** an event caps at 3 seats. Member A holds all 3 with a
party of 3 (self + 2 guests). Member B (needing 3 seats) and Member C
(needing 1) both RSVP "going" while the roster is full and are both
waitlisted, B first. Member A then shrinks their own party to 1, freeing 2
seats — the automatic promotion loop correctly checks B (head of the queue,
needs 3) and refuses, since a 2-seat gap can't hold a 3-seat party, and
leaves both B and C waitlisted. Member C now reopens their own RSVP modal
and resubmits without changing anything. Before this fix: their 1-seat party
fits the 2-seat gap, so the plain capacity check promoted them straight to
`going` — ahead of B, who has been waiting longer for exactly those seats,
and whose position the member-facing UI (`user_waitlist_position`) explicitly
showed as ahead of C's.

**Impact:** LOW/MED, as scoped in pass 3 — a fairness/ordering defect, not a
tenancy or capacity-correctness one. The event is never oversubscribed by
this path (C's party still has to fit), and it cannot be triggered by a
party larger than the actual free capacity. The harm is queue-jumping: a
member gets promoted out of turn by the accident of reopening their own
modal, while the person actually next in line keeps waiting with no
indication anything happened.

**Fix:** when an existing `WAITLISTED` row is being resubmitted with status
`going` and the plain capacity check would otherwise let it through, a second
locking read asks whether any _other_ `WAITLISTED` row for the same event has
an earlier `responded_at` and is ever-admissible
(`1 + guest_count <= event.max_attendees` — the identical filter
`promote_from_waitlist`'s own queue query uses, so the two never disagree on
what "admissible" means). If one exists, the resubmission stays waitlisted;
the ordinary promotion path decides when it is actually this row's turn.
Scoped deliberately to _resubmissions of an already-waitlisted row_
(`existing_rsvp is not None and old_status == "waitlisted"`) — a brand-new
member's first RSVP taking an open seat is not "jumping" anything, since
they never held a queue position to skip ahead from; extending the guard to
new RSVPs would freeze every open seat behind any large waitlisted party
indefinitely, which is not what was reported and is a materially different
(and arguably worse) behavior change. The added read only ever runs when the
plain capacity check would otherwise succeed (`would_fit`), so it costs
nothing on the already-common "doesn't fit anyway" and "brand-new RSVP"
paths, and it locks (`with_for_update()`, `no_autoflush`) inside the same
per-event serialized transaction `create_or_update_rsvp` already holds —
no new lock-ordering surface, since only one call for a given event can be
inside this function at a time (Pitfall #22/#27 already covers the class of
bug a second lock could introduce; this one adds no new lock target beyond
the `event_rsvps` rows already touched by the existing capacity query).

**Guard tests:**
`tests/test_event_lifecycle.py::TestEventRSVP::test_resubmitting_a_waitlisted_rsvp_cannot_jump_the_queue`
reproduces the exact scenario above end-to-end against a real database (3
users, real capacity/waitlist mechanics, deterministic `responded_at`
ordering via an explicit `UPDATE`) — confirmed to fail
(`assert 'going' == 'waitlisted'`) against the pre-fix code and pass with
it. `tests/test_event_rsvp_waitlist.py::TestResubmittingAWaitlistedRsvpCannotJumpTheQueue`
(7 cases, mocked DB) covers: the core block: an earlier admissible row
blocks the resubmission (confirmed to fail pre-fix); no earlier row lets it
through; an earlier row too big for the _whole event_ does not block
(mirrors `promote_from_waitlist`'s own admissibility filter); a brand-new
RSVP never triggers the extra query (asserts the exact query count); editing
an already-`going` RSVP never triggers it either; a resubmission that
wouldn't fit regardless skips the query entirely; and a structural check
(mirroring `TestPromoteFromWaitlist::test_the_queue_query_excludes_parties_
that_can_never_fit`'s own pattern) that the admissibility filter and the
`responded_at` ordering clause are actually present in the source, since a
mocked DB never executes the real SQL predicate — confirmed to fail pre-fix
(both the core-block test and the structural test).

**Codex review follow-up (same PR, #2451): tied `responded_at` had no
consistent tiebreaker.** Production MySQL stores `responded_at` as a
second-precision `DATETIME`, so two RSVPs queued within the same second tie
on that column alone — routine, not a rare edge case (the guard test above
sidesteps it on purpose, assigning distinct timestamps). Under a tie, the
admission guard's `<` predicate found neither tied row "earlier" than the
other, and `promote_from_waitlist`'s own `order_by(responded_at.asc())`
carried no secondary key either — so which of two tied rows counted as
"ahead" could disagree between the guard, promotion, and the position
displayed to the member (`events.py`'s `user_waitlist_position`, sorted in
Python). Fixed by adding `EventRSVP.id` as a second, deterministic sort key
in all three places: the guard's earlier-row predicate becomes
`responded_at < X OR (responded_at == X AND id < X.id)`; `promote_from_
waitlist`'s query gains `.order_by(responded_at.asc(), id.asc())`, matching
the same tiebreak `list_event_rsvps`'s own going-roster query already used;
and the endpoint's Python `sorted(...)` sorts on `(responded_at, id)`
instead of `responded_at` alone. The id order does not correspond to
arrival order (ids are random UUIDs, not sequential) — that is not the
point: the fix only needs the three sites to agree with each other on
_some_ order, not to reconstruct real-world arrival order for a genuine
tie, which no stored column can recover after the fact.

**Guard test:**
`tests/test_event_lifecycle.py::TestEventRSVP::test_tied_responded_at_uses_id_as_a_consistent_tiebreaker`
forces two waitlisted rows to an exact, microsecond-stripped tie (matching
the second-precision `DATETIME` column) and confirms a consistent order
holds through both automatic promotion and a direct resubmission of the
tiebroken-behind row. Two non-obvious gotchas surfaced writing it, both
about the SQLAlchemy identity map, not the fix itself: (1) a raw `UPDATE`
that bypasses the ORM leaves already-loaded Python objects holding stale
attribute values for the rest of the transaction (the same class of gotcha
`get_shift_by_id`'s `populate_existing` works around) — worked around by
mutating the loaded ORM objects directly instead of raw SQL; (2) the
in-memory tied timestamp must have `microsecond=0` to actually match what
MySQL stores after truncating a second-precision column — otherwise the
un-truncated bind parameter compares as strictly greater than the
truncated stored value, an artificial inequality with nothing to do with
the tiebreaker under test. Both are why the test initially passed against
the **unpatched** code (a false pass) before these were found and fixed;
confirmed genuinely failing against the pre-fix code
(`assert 'going' == 'waitlisted'`, since a tied resubmission was wrongly
promoted) once both were corrected, and passing against the fix.

## Completion gate (pass 4)

| Check                                             | Result                                                     |
| ------------------------------------------------- | ---------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                            |
| `black --check app/ tests/ alembic/`              | ✅ 1564 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                   |
| `python3 scripts/validate_migrations.py --strict` | ✅ single head, 441 revisions (no schema change this pass) |
| `pytest tests/ -k "event"`                        | ✅ 714 passed, 1 skipped (pre-existing), +9 new            |
| `pytest tests/` (full backend suite)              | ✅ 12066 passed, 21 skipped (pre-existing), 0 failed       |
| `tsc --noEmit`                                    | ✅ 0 errors                                                |
| `eslint .`                                        | ⚠️ see note below                                          |

**ESLint note:** a direct `npx eslint .` in this sandbox produced 1382
warnings, all `@typescript-eslint/no-unsafe-*` — a broad type-resolution
failure, not a real regression, and not evidence of anything wrong in this
feature's own files. Investigated rather than dismissed, because CLAUDE.md's
"Two TypeScript installs" section predicts exactly this symptom from exactly
this cause: `frontend/package.json` declares the plain `typescript`
dependency at `7.0.2` (current `main`, `26613a59`), not the `5.9.3` that
section's table says it should be, and `package-lock.json` confirms the
`5.9.3` `typescript-eslint` actually type-checks against
(`node_modules/typescript`) is present **only** as an auto-installed peer
dependency (`"peer": true` in the lockfile) satisfying `typescript-eslint`'s
own `<6.1.0` peer range — not as anything any `package.json` in the repo
explicitly requests. That is the precise shape CLAUDE.md's account of the
2026-08-17 break describes ("left the linter running on a 5.9.3 that no
manifest asked for, surviving only as an npm-auto-installed peer"). Whether
this specific committed lockfile is still regenerable from scratch
(`rm package-lock.json && npm install`) was **not** tested here — a full
reinstall against this sandbox's shared `node_modules` is outside this
feature's scope and risky in a multi-session environment — so this is
reported as a verified documentation/manifest mismatch with the same
symptom shape as the prior break, not as a confirmed repeat of it. The most
recent CI run on `main` (`26613a59`, the exact commit this pass branched
from) shows **"Frontend Lint, Typecheck & Build" green** — `npm ci` against
the current, already-resolved lockfile works today regardless of how that
resolution happened. Confirmed no Events & Requests file participates in the
underlying divergence: the events-owned frontend diff for this pass
(`EventDetailPage.tsx`, `EventCheckInMonitoringPage.tsx`, the two attendance
modals, the two skeleton/breadcrumb-only page diffs) contains no banned
pattern by direct grep, independent of ESLint's type-aware rules — and
`tsc --noEmit` (which resolves the aliased `typescript-native` compiler
explicitly via `scripts/tsc-native.mjs`, sidestepping this exact ambiguity)
ran clean.

**Resolved (2026-09-10), via #2452 and the PR #2454 bookkeeping pass:** the
1,382-warning symptom traced above is gone. `frontend/package.json`'s plain
`typescript` is pinned back to `5.9.3` (PR #2452), and a clean `npm ci`
against the committed lockfile now runs `eslint .` with zero output — not
merely under the configured `--max-warnings 10` threshold, but genuinely
zero. See CLAUDE.md's "Two TypeScript installs" section and
`docs/KNOWN_LIMITATIONS.md` for the current state, including the separate,
still-open `npm ls typescript` `ELSPROBLEMS` finding that pin did not close
(escalated, not blocking any build/test path).

## Flagged for owner decision (unchanged from pass 3)

### EV-23 — P2 — series RSVP never shows the training phase-gate warning it claims to have already confirmed — OPEN, re-verified unregressed

No code change since pass 3; see pass 3's write-up above for the full
scenario and recommendation. `docs/KNOWN_LIMITATIONS.md`'s existing EV-23
entry still applies unchanged.

## New, cross-cutting (not an Events & Requests finding — flagged for the

## owner / a dedicated pass, not fixed here)

### `frontend/package.json`'s `typescript` declaration no longer matches CLAUDE.md's documented arrangement

**What:** CLAUDE.md's "Two TypeScript installs" section requires the plain
`typescript` dependency to stay at `5.9.3` (what `typescript-eslint` can
actually type-check against) with `typescript-native` carrying the newer
compiler under an alias, and states that arrangement is what keeps the
lockfile regenerable. `frontend/package.json` (current `main`, `26613a59`)
instead declares `"typescript": "7.0.2"` directly — the same version that
section's own account says broke this arrangement on 2026-08-17 — and
`package-lock.json`'s workspace entry for `frontend` agrees (`"typescript":
"7.0.2"`, matching `package.json` exactly, so the two are not out of sync
with each other). The `5.9.3` that `typescript-eslint` actually runs
against is real and present in the lockfile
(`frontend/node_modules/typescript` nests `7.0.2` for frontend's own
declared need; the top-level `node_modules/typescript` resolves `5.9.3`
marked `"peer": true`) — but that `5.9.3` is there only because npm
auto-installed it to satisfy `typescript-eslint`'s `<6.1.0` peer range,
not because any manifest asks for it by name. That is the exact shape
CLAUDE.md's account of the prior break describes.

**Where:** `frontend/package.json:77` (declaration);
`package-lock.json:11029` and `:211` (the two resulting resolutions).

**Not confirmed broken today, and not necessarily a regression at all** — a
fresh `npm install` from this exact `package.json`/`package-lock.json` pair
was not attempted (see the completion-gate note above for why), so whether
it would reproduce the 2026-08-17 ERESOLVE failure, or successfully nest the
same way the current lockfile already does, is unverified either way. CI's
`npm ci` against the committed lockfile is green. It is possible this is a
deliberate, working step toward eventually dropping the alias (both
`typescript` and `typescript-native` now request the same `7.0.2`) rather
than an accidental drift — but if so, CLAUDE.md's documented table and its
"the plain `typescript` moves only when the linter's cap does" rule are now
describing an arrangement the manifest no longer follows, which is itself
worth reconciling one way or the other.

**Not an Events & Requests defect** — cross-cutting frontend tooling, and CI
is currently green on `main` (a fresh `npm ci` there does not (yet)
reproduce the local symptom this pass hit), so this is not blocking. But it
is exactly the regression CLAUDE.md predicts one Dependabot bump away from
recurring, and a `package.json`/`package-lock.json` pair in this state is
one `npm install`/lockfile regeneration away from becoming un-regenerable.
**Flagged, not fixed here** — out of scope for a single-feature
security-review PR, and the correct fix (pin `typescript` back to `5.9.3`
in `package.json`, per CLAUDE.md's own rule "the plain `typescript` moves
only when the linter's cap does") touches shared tooling config, not this
feature's code. Mirrored in `docs/KNOWN_LIMITATIONS.md`.

**Resolved (2026-09-10), PR #2452:** `frontend/package.json`'s `typescript`
is pinned back to `5.9.3`, closing the manifest/lockfile drift this section
flagged. A distinct, narrower finding surfaced during that fix's
verification — `npm ls typescript` reports `ELSPROBLEMS` because
`frontend/node_modules/typescript` still nests `7.0.2` even with the pin
correct — and remains open, escalated (not a regression of this finding;
see CLAUDE.md's "Two TypeScript installs" section and
`docs/KNOWN_LIMITATIONS.md` for detail).

---

## Pass 3 (2026-09-04) — Codex follow-up, two rounds: 4 fixes (3 P1), 2 flagged, 1 scope correction

**PR:** [#2213](https://github.com/thegspiro/the-logbook/pull/2213) merged
at its stale first-draft state before this correction could be pushed to
it (CLAUDE.md pitfall #24 — see `PROGRESS.md`'s Log for detail); the
correction below and its fixes carried forward on a new branch/PR,
`claude/security-review-events-ev20-24-followup`.
**Scoped since pass 2's merge:** `fef19238` (PR #1973).

> **Correction (Codex review of PR #2213).** The first draft of this section
> claimed "no new findings, no code changes" — that was wrong. Codex raised
> six comments against it; five are real (two P1 correctness/data-loss bugs
> this draft's own "narrowing, not a new exposure" line had missed or
> surfaced without fixing, one P2 schema gap, one P2 scope gap, one P2
> ordering bug flagged rather than fixed) and one (the phase-gate finding)
> is real but flagged, not fixed, for the reason given under
> **Findings (pass 3)** below. The section below is the corrected one; see
> `PROGRESS.md`'s Log for the blow-by-blow.

Five months of feature work sit between pass 2 and now on `main` generally,
but diffed narrowly (per file, not by line-count growth) against `fef19238`
for the nine files pass 2 declared plus a fresh grep for any other file
importing the Event/EventRequest models or instantiating either service —
none found, so the surface is unchanged from pass 2's own enumeration.

**Of the nine, five actually changed:** `api/v1/endpoints/events.py`
(+182/-18), `models/event.py` (+24), `schemas/event.py` (+135/-4),
`services/event_service.py` (+434/-98), `utils/event_attachments.py`
(+19/-3, comment-only — the `Dict[str, Any]` type-check rationale expanded,
no logic change). `event_requests.py`, `event_request_service.py`,
`models/event_request.py` and `schemas/event_request.py` are **byte-identical**
to pass 2 — confirmed via `git diff --stat`, not assumed from the "no PR
touched these" changelog. One new migration,
`20260901_0001_c3a71e5d9b48_add_event_attendee_visibility.py`.

**The whole diff is one feature: member-visible attendee rosters, plus the
seat-accurate capacity/waitlist rework it depended on.** Read in full, not
sampled, against all seven checklist dimensions:

- **New endpoint `GET /{event_id}/attendees`** (`events.py`) — gated
  `require_permission("events.view")` (a baseline member grant), then a
  second, per-event check: `resolve_attendee_visibility(event, org.settings)`
  must resolve to `AttendeeVisibility.MEMBERS` **or** the caller must
  additionally hold `events.manage`. The event is fetched org-scoped first
  and a miss returns **404** before the visibility check ever runs — a
  foreign event id can't be used to probe another org's visibility setting
  (XC-3/Pitfall #14a-b). `resolve_attendee_visibility` fails closed three
  ways: no per-event override falls to the org default; no org default (or an
  org whose `settings` JSON has no `events.defaults` path) falls to
  `MANAGERS`; an unrecognized stored string (unvalidated JSON — some other
  write path could in principle put anything there) logs a warning and also
  resolves to `MANAGERS` rather than raising or defaulting open. Every
  installation's existing events keep manager-only rosters on upgrade — the
  migration backfills nothing, by design (NULL is a real "inherit" state, not
  a missing value).
- **`EventAttendeeResponse` is a hand-written allowlist** (`user_id`,
  `user_name`, `status`), explicitly **not** built on `RSVPResponse`/
  `RSVPBase` — which carry `user_email`, `notes`, `dietary_restrictions`,
  `accessibility_needs`, `guest_count` and the check-in/override block. The
  docstring names the reason (inheriting to save lines is how those fields
  would reach every member) and the service method backing it
  (`list_event_attendees_for_member`) queries only `going` RSVPs — no
  `status_filter` parameter, so `waitlisted`/`not_going`/contact rows are
  structurally unreachable through this path, not merely unrendered.
- **`UserRSVPSummary` (the caller's own RSVP, echoed on `GET /events/{id}`
  for modal prefill) deliberately omits `dietary_restrictions` and
  `accessibility_needs`.** The docstring gives the actual reason and it
  checks out: `GET /events/{id}` is not in `UNCACHEABLE_PREFIXES` /
  `UNCACHEABLE_SUBSTRINGS` (confirmed by reading
  `frontend/src/utils/apiCache.ts` directly — the events exclusions are all
  sub-resources: `/rsvps`, `/rsvp-history`, `/external-attendees`,
  `/check-in-monitoring`, `/missed-mandatory`), so putting accommodation/PHI-
  adjacent fields on the cached detail response would have made the app's
  most-visited event endpoint a PHI-bearing, cacheable one. Confirmed the
  fields are genuinely absent from the schema, not merely unset — `git grep`
  for `dietary_restrictions\|accessibility_needs` in `schemas/event.py` finds
  them only on `RSVPBase`/`RSVPResponse`.
- **`get_eligible_members` (`events.manage`) now routes email through
  `load_contact_policy`/`policy.email_for(member)`** instead of returning
  `member.email` unconditionally. `contact_visibility.py` is a pre-existing,
  already-reviewed shared utility (also used by `forms_service.py`); reading
  it here confirms it resolves the same profile-visibility-vs-manager-ceiling
  policy the member directory already applies, keyed off
  `user_has_permission(current_user, "members.manage")` — correctly, since
  `events.manage` and `members.manage` are separate grants and a coordinator
  who can run events is not automatically a member of the roster's
  visibility ceiling. This is a **narrowing** of what this endpoint returned
  before (previously unconditional), not a new exposure.
- **Capacity/waitlist rework changes arithmetic, not authorization or
  tenancy — re-checked anyway since it touches the RSVP write path
  CLAUDE.md pitfall #27 is specifically about.** Both locking halves are
  still present and in the correct order at both call sites:
  `create_or_update_rsvp` locks the event row then takes a locking read of
  occupied seats (now `SUM(1 + guest_count)` instead of `COUNT(*)`, matching
  the new allow_guests-aware capacity model) before the waitlist decision;
  `promote_from_waitlist` now fetches-and-locks the earliest **fitting**
  waitlisted row first, then re-verifies capacity with its own locking sum
  before promoting — re-ordered from pass 2's shape (capacity check, then
  fetch) specifically because capacity now depends on the fetched row's own
  `guest_count`, and the promotion loop bound
  (`MAX_WAITLIST_PROMOTIONS_PER_RELEASE = 50`) is a defensive cap on a
  same-request loop, not a trust boundary. `rsvp_to_series` no longer
  hand-rolls its own insert (which pass 2's audit never reached because
  pass 1/2 both scoped to `create_or_update_rsvp`/`promote_from_waitlist`
  by name) — it now delegates per-occurrence to `create_or_update_rsvp`
  itself, so the series path inherits the same lock, capacity math,
  `allow_guests` gate and deadline/draft checks instead of duplicating (and
  drifting from) them. Confirmed the per-occurrence `rollback()` on a
  refused occurrence discards only that attempt's uncommitted write, since
  `create_or_update_rsvp` commits its own successes.
- **`attendee_visibility` migration** — two `nullable=True` String(20)
  columns on `events` and `event_templates` (both `create_table`-created,
  not `create_all`-only), no `ondelete` involved, no backfill (correctly —
  NULL is the inherit state). Single-head confirmed.
- **No new unauthenticated route, no new client-supplied FK, no new SQL/LIKE
  surface, no new CSV/export path.** `duplicate_event` and the recurring-
  occurrence generator now carry `attendee_visibility` forward explicitly
  (a duplicated or recurring event does not silently revert a manager's
  chosen roster visibility to the org default) — read at both call sites,
  plain field copy, no new write surface.
- **Frontend:** `git diff --stat` against `fef19238` over the pass-2-
  established 74-file surface finds 21 changed (listed in full in the
  completion gate below); re-ran the same sweep pass 2 used
  (`window.confirm`/`alert`/`prompt`, `dangerouslySetInnerHTML`, banned
  `.toLocale*`, `date-fns` import, direct `fetch(`, `localStorage`) over all
  21 — zero new hits; the two pre-existing `localStorage` uses in
  `EventsPage.tsx` (filter presets) are unchanged. New
  `EventAttendeesCard.tsx` read in full: calls the new endpoint, renders
  `user_name`/`status` only, and treats a 403 as "roster not shared" rather
  than an error state — it does not attempt to fall back to
  `GET /{id}/rsvps` (the `events.manage` endpoint) on a permission failure,
  so there's no path where a denied member-facing call silently upgrades to
  the manager view.

### Scope correction — the events-specific MCP tools (Codex review of this PR)

The declared surface (nine backend files) is what pass 2 enumerated, but a
repository-wide check for "any other file instantiating either service" only
covered files that _changed_ in this diff — it never asked whether an
already-existing, never-reviewed file used the models. Two do:
`app/mcp/tools/events.py` (`list_events`/`get_event`/
`get_event_description`/`list_event_attendees`) and
`app/mcp/tools/writes.py` (`create_event_draft`, ~line 122). Both predate
this diff and were added after `fef19238` without ever being swept into a
security-review pass — the same class of gap SCH-15 pass 3 hit for its own
feature's MCP tool file, and the fix is the same: read the feature-specific
file now rather than deferring it to a hypothetical future MCP-wide pass
(the wider, cross-feature MCP surface stays out of scope and is tracked
separately in `KNOWN_LIMITATIONS.md`).

Both read in full. `events.py`'s four tools mirror the REST endpoints'
protections exactly: every query is org-scoped via `org_uuid(principal)`,
`get_event`/`get_event_description` raise (a clean error, not a 404-vs-403
oracle) on a foreign or unknown id before returning anything,
`list_event_attendees` calls the same `list_event_attendees_for_member` +
`resolve_attendee_visibility` pair the REST `GET /{event_id}/attendees`
uses and returns the same allowlisted shape (member id/name/status only —
no guest count, no response time, no check-in detail), and unbounded text
columns (`description`, `location_details`) are scrubbed and paginated in
20,000-character chunks rather than returned whole. One deliberate,
correct divergence from the REST endpoint: `list_event_attendees` here does
**not** have an `events.manage`-holder fallback for a managers-only roster —
it fails closed to "not shared" outright, which is right, since an MCP
service key is not a department member and has no such permission to check.
`writes.py`'s `create_event_draft` constructs a validated `EventCreate` from
a fixed, narrow field set (title/description/type/location string/times) —
no client-supplied `location_id`, `template_id`, `attachments` or
`attendee_visibility` — always `is_draft=True` and `send_reminders=False`,
and creates through the same org-scoped `EventService.create_event`. Clean,
no finding; recorded here so "full event surface reviewed" is true rather
than approximately true.

## Findings (pass 3)

### EV-20 — P1 (correctness) — `EligibleMemberResponse.email` was a required `str`; a hidden email 500'd the whole roster — ✅ FIXED

**Reported by Codex on this PR; confirmed.** Pass 3's own first draft
described `get_eligible_members`'s switch to `policy.email_for(member)` as
strictly "a narrowing, not a new exposure" — true for what it returns, but
it missed what the schema requires. `email_for()` returns `None` whenever
the org's `contact_info_visibility.show_email` ceiling is off (a common,
even default, configuration) or the individual member hid their own email,
while `EligibleMemberResponse.email` was declared as a required `str`.
FastAPI's response-model validation fails the **entire** response — not
just the one row — the first time any member in the org has a hidden
email, turning `GET /{event_id}/eligible-members` (the check-in roster) into
a 500 for that event. The existing unit test for this path
(`test_events_eligible_members_visibility.py`) called the endpoint function
directly and never exercised this: it checks the dict the function returns,
not what happens when FastAPI validates that dict against the response
model, which is exactly where this failed.

**Fix:** `email: Optional[str] = None` on `EligibleMemberResponse`
(`app/schemas/event.py`). Frontend: `EligibleMember.email` widened to
`string | null` in `EventCheckInModal.tsx`, `eventServices.ts` and
`EventDetailPage.tsx`; the modal's search filter
(`member.email.toLowerCase()`) — which Codex separately flagged as its own
follow-on crash once the field is nullable — now reads
`(member.email ?? '').toLowerCase()`. The bare `{member.email}` display
line needed no change: React renders `null` as nothing.

**Guard test:** `test_events_eligible_members_visibility.py::
TestEligibleMembersEmail::test_hidden_email_survives_response_model_validation`
constructs `EligibleMemberResponse(**rows[0])` directly (rather than calling
the endpoint function alone) so a future regression in the schema, not just
the endpoint logic, fails the suite.

### EV-21 — P1 (data loss) — RSVP update overwrote `dietary_restrictions`/`accessibility_needs` with `NULL` on every unrelated edit — ✅ FIXED

**Reported by Codex on this PR; confirmed as pre-existing, not introduced by
this diff — this pass owns it per CLAUDE.md's "no acceptable pre-existing
errors."** `create_or_update_rsvp`'s update branch applied
`rsvp_data.model_dump()` (a **full** dump) over the existing row's every
field. The RSVP modal (`useRSVPForm.ts`) has always reopened
`dietary_restrictions`/`accessibility_needs` blank on purpose — they are
PHI-adjacent and `GET /events/{id}` is a cacheable response
(`UserRSVPSummary`'s own docstring, added this same diff, explains exactly
why they can't be echoed back) — so the modal has no way to show the
member their current value. A blank box therefore means "not touched," not
"clear it," but the full-dump update sent that blank back as an explicit
`None` regardless: a member editing their guest count, notes, or status —
anything — silently deleted their own previously-recorded allergy or
mobility-accommodation note, with no error and no warning. This is
independent of, and predates, this pass's own diff; it became reachable in
practice the moment the app stopped showing these fields back, and nothing
in pass 1 or 2 exercised an RSVP edit against a row that already had them
set.

**Fix:** the update branch now applies
`rsvp_data.model_dump(exclude_unset=True)` — an omitted key leaves the
stored value alone (CLAUDE.md Pitfall #1's update mirror). This also
required making the frontend's own "clear notes by blanking the box"
behavior explicit rather than implicit: `notes` is now always sent
(`rsvpNotes.trim() || null`, never omitted) so a member who deletes their
note still gets it cleared. `RSVPCreate.notes` widened to `string | null |
undefined` in `types/event.ts` to carry the explicit null.

**Guard test:**
`test_event_lifecycle.py::TestEventRSVP::test_update_preserves_omitted_accommodation_fields`
— sets both fields, then submits an update that only changes `guest_count`
and asserts both survive unchanged; a third submission that explicitly
sends `dietary_restrictions=""` confirms an actual edit still clears it
(exclude_unset protects an _omitted_ field, not one the client genuinely
changed).

**Second round (Codex review of the follow-up PR): two more real gaps in
this same fix.**

1. **P1 — capacity/guest checks kept reading the raw request value, not
   what would actually end up stored.** `create_or_update_rsvp`'s
   `allow_guests` check, party-size guard, and the occupied-seats capacity
   sum all read `rsvp_data.guest_count` directly. Before this fix that was
   always correct, because the old full-dump update meant the request
   value and the stored value were the same thing by construction. After
   exclude_unset, they can genuinely diverge: a client that omits
   `guest_count` on an update now has it preserved from the existing row
   (correct for the write), but every guest/capacity check still evaluated
   the omitted-and-therefore-zero-defaulting request value instead — so a
   waitlisted three-seat party resubmitting `{"status": "going"}` (omitting
   `guest_count` entirely) would be evaluated as a one-seat party, wrongly
   promoted into a two-seat gap, while the row silently kept its real
   three-seat `guest_count` — oversubscribing the event by the difference.
   Not reachable through this app's own RSVP modal (`useRSVPForm.ts`
   always sends `guest_count` explicitly), but reachable by any other API
   client, and the check that exists to prevent oversubscription must not
   depend on which client is calling it.

   **Fix (EV-25 — P1):** the `existing_rsvp` fetch moved earlier in the
   function (ahead of the guest/capacity guards, not just ahead of the
   update-application branch), and a single `effective_guest_count` is
   resolved once — the incoming value when the client actually sent one
   (`"guest_count" in rsvp_data.model_fields_set`, or always for a brand
   new RSVP), otherwise the value already on the row. Every guest/capacity
   check (`requested_guests`, `party_size`, `requested_seats`) now reads
   this resolved value instead of `rsvp_data.guest_count` directly; the
   decline branch's forced `guest_count: 0` sets `effective_guest_count = 0`
   alongside it, so the two never disagree. Guard test:
   `test_event_lifecycle.py::TestEventRSVP::
test_partial_update_uses_the_stored_guest_count_for_capacity` —
   reproduces the exact scenario (a 3-seat waitlisted party resubmitting
   with `guest_count` omitted must stay waitlisted, not get promoted into a
   2-seat gap); confirmed to fail without the fix before being committed
   with it.

2. **P2 — no interaction in the modal could actually clear a saved
   accommodation field.** The first round's omit-when-blank behavior for
   `dietary_restrictions`/`accessibility_needs` is correct for the
   "member didn't touch this field" case, but the modal has no other state
   to distinguish that from "member touched it and emptied it on purpose" —
   both looked like a blank box being submitted. The net effect: once a
   member had a saved allergy or accessibility note, nothing in this modal
   could ever remove it again, only overwrite it with different non-empty
   text.

   **Fix:** `useRSVPForm.ts` now tracks `dietaryTouched`/
   `accessibilityTouched` per field — set the moment the member's `onChange`
   fires for that field, reset (to untouched, alongside the value) whenever
   the modal opens. The submit payload includes `dietary_restrictions`/
   `accessibility_needs` (with an explicit `null` if left empty) only when
   the corresponding field was touched this time the modal was open;
   otherwise the key is omitted exactly as before, still relying on
   `exclude_unset` to leave the stored value alone. `RSVPCreate`'s two
   fields widened to `string | null | undefined` in `types/event.ts` to
   carry the explicit clear.

### EV-22 — P2 (schema gap, XC-1 adjacent) — `RecurringEventCreate` had no `attendee_visibility` field; a series' visibility choice was silently dropped — ✅ FIXED

**Reported by Codex on this PR; confirmed.** `EventCreate`, `EventUpdate`,
`EventTemplateCreate` and `EventTemplateUpdate` all declare
`attendee_visibility` — `RecurringEventCreate` was the one event-create
schema that didn't, even though `EventForm.tsx`'s `formData` (shared across
all four create/update paths) always includes it and `RecurringEventCreate`
already carries `attachments` for the same "series built from the same form"
reason. Pydantic silently drops unrecognized keys by default (no
`extra="forbid"` anywhere in this schema file), so the field never reached
`create_recurring_event`, and every generated occurrence stored `NULL`
(inheriting the org default) regardless of what the organizer picked.
Concretely: an org whose default is member-visible, with an organizer
deliberately choosing managers-only for a sensitive recurring series, would
have that choice dropped and the roster exposed to members on every
occurrence — silently, with a 201 that looked like it worked.

**Fix:** added `attendee_visibility: Optional[str] = Field(None,
max_length=20)` plus the same `_check_attendee_visibility` enum validator
the other four schemas use. No service-layer change needed:
`create_recurring_event` already spreads `**event_data` onto every
constructed `Event(...)`, so once the field survives the schema it flows
through on its own — the same mechanism that already carries
`attendee_visibility` forward correctly on `duplicate_event`.

**Guard test:**
`test_event_recurrence.py::TestCreateRecurringEventAttendeeVisibility` — one
case asserting the field round-trips through `model_dump()` (the actual
mechanism `create_recurring_event` depends on, not just "the schema accepts
it"), one asserting an invalid value is still rejected.

### EV-23 — P2 (flagged, not fixed) — series RSVP never shows the training phase-gate warning it claims to have already confirmed

**Reported by Codex on this PR; confirmed, not fixed.** An individual RSVP
to a session ahead of the member's current training-pipeline phase gets a
409 with a soft, overridable warning (`_evaluate_session_phase_warning`),
which `useRSVPForm.ts` catches and turns into a confirm dialog before
retrying with `override=True`. `rsvp_to_series` — rewritten this pass to
delegate to `create_or_update_rsvp` per occurrence instead of hand-rolling
its own insert — passes `override=True` **unconditionally** for every
occurrence, with a comment claiming "the member confirmed the training
phase-gate warning once for the series." No such confirmation exists
anywhere in the series path: `useRSVPForm.ts`'s series branch
(`rsvpApplyToSeries`) calls `eventService.rsvpToSeries` directly with no
409/warning handling at all, and the backend `POST /events/{id}/rsvp-series`
endpoint has no `override` parameter to receive one. So a member applying
to a whole series silently skips a warning an individual RSVP to the exact
same session would have required them to acknowledge.

**Not fixed here, deliberately.** A correct fix needs a product decision
this pass isn't positioned to make on its own: a series can span sessions in
different phases, so "the" phase-gate warning for a series submission isn't
single-valued the way it is for one event — does the series endpoint warn
once for the _first_ ahead-of-phase occurrence found, list every one, or
warn only if _any_ occurrence would? Any of the three is a defensible
answer and a real API/response-shape change (a new 409 shape from
`POST /events/{id}/rsvp-series`, new frontend confirm-and-retry handling
mirroring the single-RSVP path). Getting it wrong risks either an
unactionable wall of warnings or silently picking the weakest of the three.

**Impact:** LOW/MED. Soft and overridable even in the working case — this
is a training-pipeline advisory, not an authorization or tenancy boundary —
so the exposure is a member proceeding without a nudge they'd have gotten
individually, not unauthorized access to anything.

**Recommendation for whoever picks this up:** warn once per series
submission, keyed on the _earliest_ ahead-of-phase occurrence (matching how
`promote_from_waitlist` and the capacity model elsewhere in this diff always
resolve "which one" by earliest first), and thread a genuine `override`
query/body parameter through `rsvp_to_series` mirroring the single-RSVP
endpoint's shape.

### EV-24 — P2 (flagged, not fixed) — editing an existing waitlisted RSVP can promote it out of order

**Reported by Codex on this PR; confirmed.** The ordering guarantee
(earliest-`responded_at`-first) is enforced by `promote_from_waitlist`
alone. `create_or_update_rsvp`'s own capacity check — which also runs when
a member merely _edits_ an existing RSVP that happens to already be
`WAITLISTED` (the modal always resubmits `status: "going"` for a waitlisted
member, per `useRSVPForm.ts`'s `openModal`) — only asks "is there room for
**this** party," never "is anyone ahead of this one in the queue." Concrete
scenario: two seats are free; the head of the queue needs three (too big to
fit yet); a member further back with a one-person party reopens their
(prefilled) RSVP modal and resubmits without changing anything. Their
update goes through `create_or_update_rsvp`, finds two free seats, fits
one person, and promotes them straight to `GOING` — ahead of the party that
has been waiting longer and whose position the member-facing UI (per-member
`user_waitlist_position`, added this same diff) explicitly promised was
ahead of theirs.

**Not fixed here.** The capacity-locking discipline this exact write path
carries (Pitfall #27, both halves) is delicate enough that a same-pass,
same-reviewer patch risks trading a fairness bug for a correctness one —
e.g., naively refusing to ever promote from this path would also block the
legitimate case of the actual queue head reducing their own guest count to
fit. This needs the fix aimed specifically at "is this row the earliest
_fitting_ waitlisted row," which is exactly the query
`promote_from_waitlist` already has, and doing that correctly deserves its
own change and its own test pass rather than a same-day patch bolted onto
an unrelated review's completion gate.

**Impact:** LOW/MED. A fairness/ordering defect, not a tenancy or capacity-
correctness one — the event is never actually oversubscribed by this path
(the party still has to fit), and it cannot be triggered by a party larger
than the actual free capacity. The harm is queue-jumping, not overbooking.

**Recommendation:** route this specific case (existing row is `WAITLISTED`,
new status is `GOING`) through the same "am I the earliest fitting
waitlisted row" check `promote_from_waitlist` performs, rather than the bare
capacity comparison, so a resubmission can only succeed when the normal
promotion order would have reached this row anyway.

**No regression in any pass-1/pass-2 fix.** Rotation row 15 (this doc is
still filed as EV-16, feature 16) → see `PROGRESS.md`.

## Completion gate (pass 3)

| Check                                                         | Result                                               |
| ------------------------------------------------------------- | ---------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                 | ✅ 0 violations                                      |
| `black --check app/ tests/ alembic/`                          | ✅ 1453 files unchanged                              |
| `isort --check-only app/ tests/ alembic/`                     | ✅ clean                                             |
| `python3 scripts/validate_migrations.py --strict`             | ✅ single head, 414 revisions (no schema change)     |
| `pytest tests/ -k "event"`                                    | ✅ 674 passed, 1 skipped (pre-existing)              |
| `pytest tests/` (full backend suite)                          | ✅ 10554 passed, 21 skipped (pre-existing), 0 failed |
| `tsc --noEmit`                                                | ✅ 0 errors                                          |
| `eslint .`                                                    | ✅ 0 errors                                          |
| `npx vitest run src/pages/EventDetailPage.test.tsx src/hooks` | ✅ 224 passed (26 files)                             |

Frontend files diffed for the initial sweep: `EventForm.tsx`/`.test.tsx`,
`EventTemplateForm.tsx`, `event-detail/EventAttendeesCard.tsx` (new),
`events/EventListCard.tsx`/`.test.tsx`, `EventCreatePage.tsx`,
`EventDetailPage.tsx`/`.test.tsx`, `EventEditPage.tsx`/`.test.tsx`,
`EventRequestsTab.tsx`, `EventsPage.tsx`/`.test.tsx`, `EventsSettingsTab.tsx`,
`events-settings/AttendanceSection.tsx` (new), `events-settings/index.ts`,
`services/eventServices.ts`, `types/event.ts`, `utils/eventHelpers.ts`.
(`pages/MinutesDetailPage.unlinkEvent.test.tsx` also changed in range but
belongs to the Meetings & Minutes feature, not this one — a test for that
page's own event-unlink button, not events-owned code.) Additionally
touched by this pass's fixes: `hooks/useRSVPForm.ts`,
`components/event-detail/EventCheckInModal.tsx`.

---

## Pass 2 (2026-08-28) — 3 fixes (1 HIGH cross-tenant, 2 MED DoS/ordering), 3 scope corrections, 2 stale-doc corrections

**PR:** [#1973](https://github.com/thegspiro/the-logbook/pull/1973) ·
**Scoped since pass 1's merge:** `c68a9bef` (PR #1848 — single merge, no
Codex-follow-up commit to re-scope against).

**Codex follow-up (same PR, same day): five P2 findings against this pass's
own first draft, all five confirmed real, none dismissed.** The first draft
of this section claimed "no new findings, two doc corrections" — that claim
was wrong, and the reason it was wrong is worth recording: pass 2 verified
each mechanism it re-read, but **it re-read the mechanisms pass 1 had named**
and did not go looking for the ones neither pass had. Two of the five are
scope gaps of exactly that shape (a basename-only frontend discovery command;
a changed backend file outside the declared list), and the other three are
defects sitting in code both passes had opened and read.

| ID      | Severity | Disposition | What                                                                                         |
| ------- | -------- | ----------- | -------------------------------------------------------------------------------------------- |
| EV-17   | HIGH     | ✅ FIXED    | Cross-tenant event-attachment read: client-authored `file_path` in generic create/update     |
| EV-18   | MED      | ✅ FIXED    | CAPTCHA provider verification ran before the per-IP limiter on `POST /event-requests/public` |
| EV-19   | MED      | ✅ FIXED    | Lead-time rejection spent the per-org daily cap, letting refused traffic exhaust it          |
| (scope) | —        | ✅ FIXED    | Frontend sweep missed `pages/events-settings/` and four generically-named files (54 → 74)    |
| (scope) | —        | ✅ FIXED    | `api/public/portal.py` changed since pass 1 and was outside the enumerated backend scope     |

Full write-ups below, under **Findings (pass 2)**.

### Backend diff

`git diff --stat c68a9bef..origin/main` for the four declared files plus
`app/models/event.py`, `app/models/event_request.py`,
`app/schemas/event.py`, `app/schemas/event_request.py`: only
`event_service.py` changed (+17/-6), and it is byte-identical to pass 1
everywhere else. The change is `3024a941`
("security(admin-hours): fix cross-org compliance leak, clock-in race,
edit-guard parity") — feature 21's own fix, not this rotation's — which
added an `organization_id` parameter to `AdminHoursService.
delete_event_attendance_entries` (closing a cross-org gap in _that_
service) and threaded it through this file's three call sites
(`cancel_event`, `delete_event`, `remove_attendee`) and the shared
`_revoke_event_attendance_credit` helper, plus an org filter on that
helper's own RSVP-id query. Read all three call sites directly rather than
trusting the commit message: at every one, `organization_id` is the
already-validated caller org used moments earlier to org-scope the parent
`Event` fetch (`cancel_event`:759/767, `delete_event`:951/956,
`remove_attendee`:1717/1728), so the newly-threaded value is correct, not
attacker-influenceable. Verified good, not a finding for this feature.

**Also checked, per the EC-14/SCH-15 lesson (grep beyond the declared file
list for other files referencing this feature's models that changed since
pass 1):** `dashboard.py` (`get_community_engagement`'s external-attendee
count, correctly org-scoped after the fix — unrelated notifications-feature
change), `admin_hub_service.py` (`_events_attendance_rate` gained a
defense-in-depth `Event.organization_id` filter alongside the existing
`EventRSVP.organization_id` one — LOC2-32-1's own fix), `meetings_service.py`
(`create_meeting_for_event` gained the Pitfall #27 second-lock the rotation's
own meetings pass added — the event fetch was already locked; the
meeting-existence check is now a locking read too), `scheduled_tasks.py` (a
timezone-naive-vs-aware fix in the recurring-event-generation cron task,
unrelated to auth/tenancy), `membership_pipeline.py` and
`course_cohort_service.py` (import-only changes, no logic touching Event
data). All five are read-only consumers of `Event`/`EventRSVP`, already
fixed and tested by their own rotation feature; none is a write path this
feature owns, and none introduces a new gap in it.

**Migrations:** `git diff --stat` against `backend/alembic/versions/` (not
scoped to source files this time — the exact gap Codex found in SCH-15
pass 2) shows 18 new files since `c68a9bef`; grepped each for `event` by
content, not filename, and confirmed none touches `events`, `event_requests`,
`event_rsvps`, or any other table this feature owns (`d4e5f6a7b8c9` is
message recipients; `e2c8f5a71d40` rewrites `shifts.positions`/
`shift_templates.positions` and only mentions "event screens" in an
unrelated code comment).

### Frontend scope correction (two rounds: pass 1's gap, then this pass's own)

> **Correction (Codex review of this PR).** The "54 files" figure below and
> the sweep built on it were **both wrong**, for the reason Codex named: the
> discovery command was `find frontend/src -iname "*event*"`, and `-iname`
> matches the **basename** only. It therefore enumerated
> `pages/events-settings/` the directory and none of the nine files inside
> it — including `PipelineSection.tsx`, which renders the EV-5
> `accept_public_requests` opt-in this very pass claimed to have
> re-verified — and it missed every event file whose own name does not
> contain "event". Re-run correctly, the surface is **74 files**, not 54.
> The true scope, the true changed set, and a re-run sweep are recorded in
> **Frontend scope, corrected (74 files)** immediately after this
> subsection; the paragraphs directly below are pass 2's original text, kept
> because its diagnosis of _pass 1's_ gap stands and only its own replacement
> figure was short.

Pass 1 scoped its frontend check to `modules/events/` and read only the
cache-exclusion checklist item there. **`modules/events/` is a two-file
barrel** (`index.ts` + `routes.tsx`, route registration only) — the actual
events frontend lives in `pages/Event*.tsx`
(14 files), `components/EventForm.tsx`/`EventTemplateForm.tsx`/
`EventTypeBadge.tsx`/`components/event-detail/` (12 files)/`components/events/`
(2 files), `services/eventServices.ts`, `types/event.ts`,
`utils/eventHelpers.ts`, and `hooks/useEventNotifications.ts` — none of which
live under `modules/events/` and none of which pass 1's doc named. This is
the exact same class of gap SCH-15 pass 2 found for `pages/scheduling/` and
EC-14 pass 2 found for its equipment-check pages, so this pass swept the
directory tree explicitly (`find frontend/src -iname "*event*"`) rather than
trusting the module barrel to be the whole surface.

Of the 54 real files, only two changed since pass 1 (confirmed via
`git diff --stat`, not assumed): `EventForm.tsx` (+13/-2, a pure display
tweak shortening a facility room's label when the org has only one facility
— no data/permission change) and `eventServices.ts` (+87/-8, entirely
inventory-feature type additions/renames from INV-11 that happen to live in
this shared file — `RequestTypeLiteral`, `ReorderTransition`,
`DistributeItemsRequest`, etc. — nothing events-related). Both read in full;
neither touches auth, org-scoping, or user-controlled HTML.

### Frontend scope, corrected (74 files) — the figure that supersedes the 54 above

Rebuilt two independent ways and reconciled, rather than from one `find`:

1. **Path-recursive discovery** — `find frontend/src -ipath '*event*' -type f`
   (`-ipath`, not `-iname`: it matches the whole path, so a file inside an
   `events-settings/` directory counts). **70 files.**
2. **Import-graph closure** — a transitive walk of every `import` from the
   twelve route entry points in `modules/events/routes.tsx` plus
   `eventServices.ts`/`types/event.ts`/`eventHelpers.ts`/
   `useEventNotifications.ts`. 175 files reachable, of which all but four
   are either already in set (1) or shared app-wide infrastructure owned by
   another rotation feature (`components/ux/*`, `services/api.ts`,
   `stores/authStore.ts`, `utils/dateFormatting.ts`, …).

The four the graph adds and the name-based search could never find are
`components/CalendarView.tsx`, `components/RSVPStatusBadge.tsx`,
`hooks/useRSVPForm.ts` and `hooks/useOverrideAttendance.ts` — each imported
by exactly one file, `EventsPage.tsx` or `EventDetailPage.tsx`, so each is
events-owned despite its generic name. (`hooks/useCaptcha.ts`, which Codex
did not name but sits adjacent, is **not** events-owned: it is also imported
by `authService.ts`, `formsServices.ts`, `PublicFormPage.tsx` and
`ForgotPasswordPage.tsx`.) **70 + 4 = 74.**

**The 20 files pass 2's original sweep missed:** all nine of
`pages/events-settings/` (`CategoriesSection.tsx`, `EmailSection.tsx`,
`FormSection.tsx`, `HourTrackingSection.tsx`, `OutreachSection.tsx`,
`PipelineSection.tsx`, `VisibilitySection.tsx`, `index.ts`, `types.ts`),
`components/events/NeedsYouBand.tsx` (+ test),
`components/event-detail/TrainingSessionLinkageCard.tsx` (+ test),
`utils/eventUrgency.test.ts`, `e2e/events-urgency.spec.ts`, and the four
generically-named files above.

**Changed set is unaffected.** `git diff --name-only c68a9bef..a28d39e6` over
the corrected 74-file set returns the same three files (`EventForm.tsx`,
`EventForm.test.tsx`, `eventServices.ts`) — **none** of the 20 newly-found
files has changed since pass 1, so the "only two changed" conclusion above
survives the scope correction even though the scope statement did not.

**`PipelineSection.tsx` read in full (236 L), because pass 2 claimed to have
re-verified the EV-5 opt-in it renders.** It is purely presentational: every
value arrives as a prop and every change is a callback (`settings`,
`onToggleAcceptPublicRequests`, `onUpdateLeadTime`, …); it holds no state,
calls no API and enforces nothing. Persistence is `EventsSettingsTab.tsx`'s
`savePipeline` → `PATCH /events/settings`, whose
`RequestPipelineUpdate.accept_public_requests` field exists and round-trips
(asserted structurally by
`test_event_request_public_intake.py::TestRequestPipelineSettingsAreSettable`),
and enforcement is server-side in `submit_public_event_request`. So the
toggle is a display of a server-held switch, not a client-side gate — no
finding, and the EV-5 re-verification claim is now actually supported by
having read the UI it names. `FormSection.tsx` also read: its only outbound
behaviour is composing a same-origin share URL from `window.location.origin`
and copying it to the clipboard.

**Sweep re-run over all 74** — `window.confirm`/`alert`/`prompt`,
`dangerouslySetInnerHTML`, banned
`.toLocaleString`/`.toLocaleDateString`/`.toLocaleTimeString`, a `date-fns`
import, a direct `fetch(` call, and `localStorage` — zero hits on the first
five. `localStorage` appears three times, all benign and all already
sanctioned: `EventsPage.tsx` persists the user's own filter presets (no PII,
no credential), and `e2e/events-urgency.spec.ts` sets the documented
`has_session` flag and the theme preference. No token is stored anywhere in
the surface.

Still noted as partial-scope, not assumed fully read line-by-line: this
closes the _discovery_ gap for good (the surface is now identified two ways
that agree, and every file in it swept), but a first full line-by-line read
of the ~70 untouched files is still owed to a future pass, the same
disposition SCH-15 gave its own `pages/scheduling/` sweep.

### Backend scope correction — `api/public/portal.py` (Codex review of this PR)

Pass 2's "also checked, per the EC-14/SCH-15 lesson" list named six adjacent
files and missed a seventh. Codex's method found it and pass 2's did not:
searching the **changed** files in `c68a9bef..a28d39e6` for
`from app.models.event import` surfaces `backend/app/api/public/portal.py`
(+35/-5), whose `check_portal_enabled` gates `GET /public/v1/events` — an
**unauthenticated-session, API-key-authenticated public consumer of `Event`**
that changed in range and was never enumerated. Reviewed now, per
CHECKLIST.md dimensions 1 (authn/authz) and 2 (tenancy):

- The change **adds** a gate rather than relaxing one: `check_portal_enabled`
  now takes `db` and, after the existing `config.enabled` check, also
  requires `"public_info"` in the org's `enabled_modules`. The two switches
  were stored independently, so turning the module off under Settings →
  Modules left `config.enabled` true and this router kept serving to every
  issued API key. The module check has to live here because `require_module`
  resolves the org from a _session_ and this router authenticates with an
  API key.
- Both refusals return **503 with an identical detail**, so the pair is not
  an oracle for "switched off" vs "not licensed".
- Org resolution is unchanged and correct: `config` is fetched by
  `PublicPortalConfig.organization_id == str(api_key.organization_id)`, the
  new module lookup uses `config.organization_id` (the same value), and
  `get_public_events` filters `Event.organization_id == str(api_key.
organization_id)`. There is **no client-supplied organization id anywhere
  on this path**, so no enumeration of another org's events is reachable.
- The event projection is additionally narrowed by
  `event_type == PUBLIC_EDUCATION`, `is_cancelled is False`, a
  `is_draft is False/NULL` filter, `start_datetime >= now`, and finally
  `filter_data_by_whitelist(org, "events", …)`.

✅ Reviewed, clean, no finding. Recorded in scope so the "full backend event
surface" claim is true rather than approximately true.

### Re-verification (not re-derivation) of pass 1's key mechanisms

Every "Verified good" claim in pass 1 with a specific mechanism was
re-checked by reading the current code at its cited (or renumbered) line,
not by re-citing the doc:

- **Route/permission enumeration re-run from scratch** (AST walk of
  `events.py`, not a diff): 55/55 routes carry a recognized auth dependency
  except `GET /public-calendar` (unauthenticated by design, unchanged).
  `event_requests.py`: 23/23 routes, same public trio
  (`POST /public` + `require_captcha`, `GET /status/{token}`,
  `POST /status/{token}/cancel`) plus `GET /types/labels`, matching pass 1
  exactly. **One route pass 1's permission summary omitted:**
  `GET /{event_id}/folder` is gated `require_permission("events.view")`, a
  distinct tier pass 1's prose ("get_current_user ... or
  require_permission('events.manage') / 'events.reopen_attendance' / an OR
  of 'analytics.view','events.manage'") never named. Not a defect —
  `events.view` is a baseline grant every member holds
  (`core/permissions.py` `DEFAULT_POSITIONS["member"]`), so this route is
  _more_ restrictive than the bare-authentication routes it sits beside, and
  it returns only folder metadata + a document count, never document
  contents. Corrected here as a documentation-completeness fix (NIT), not a
  security finding.
- **EV-5 (public-intake opt-in), not mentioned in pass 1's doc at all despite
  resolving 2026-08-17, before pass 1 ran:** read `submit_public_event_request`
  in full. Confirmed present and correctly ordered — per-IP rate limit (10),
  then org-exists-and-active, then the opt-in check
  (`pipeline.get("accept_public_requests", False)`, answering identically
  to "org not found" so the gate isn't an oracle), then the honeypot
  (`data.hp_website`, returns the success shape, writes nothing), then the
  per-org daily cap (`daily_cap_exceeded`) — the four fronts
  `KNOWN_LIMITATIONS.md` credits it with, all four present. This closes a
  real documentation gap: EV-16 pass 1 is the first security-review pass over
  this feature and never verified or even cited EV-5's resolution.

  > **Correction (Codex review of this PR), twice over.** This bullet
  > originally described the ordering as "per-IP rate limit (10), then
  > org-exists-and-active, then the opt-in check … then the honeypot … then
  > the per-org daily cap, counted only after authorization and the honeypot
  > so rejected traffic can't exhaust a legitimate department's allowance."
  > Both ends of that sentence were false, and each is now its own finding:
  > the per-IP limit did **not** run first (EV-18 — it was a call in the
  > handler body, so FastAPI ran the `require_captcha` **dependency** ahead of
  > it), and the daily cap was **not** spent only by accepted traffic
  > (EV-19 — the lead-time rejection ran after the counter's atomic
  > `INCR`). Both are fixed in this PR; the enforcement order is now
  > `_rate_limit_public_request` → `require_captcha` → org active → opt-in →
  > honeypot → **lead time** → daily cap. The lesson: this bullet described
  > the _source order of the lines in the function body_, which for a FastAPI
  > handler is not the execution order, and the presence of a control is not
  > the same claim as its position.

- **RSVP capacity locking, both halves of Pitfall #27**, re-read directly at
  `create_or_update_rsvp` (event lock: `event_service.py:1128`; locking
  count: `:1233`) and `promote_from_waitlist` (event lock: `:1360`; locking
  count: `:1378`) — both present, both in the correct order (lock, then
  locking count, before the capacity decision).
- **EV-11's `template_id` org-check** (`event_service.py:3365`) confirmed
  intact and unchanged.
- **JSON-column mutation discipline** (Pitfall #12) re-checked at every
  write site (`custom_fields` ×3, `task_completions`, `attachments` ×2,
  the template-duplication path): every one either `copy.deepcopy()`s or
  builds a wholly new top-level object before reassigning; none mutates a
  live mapped attribute in place. The one shallow `dict()` call
  (`event_service.py:594`) copies the _client's incoming_ replacement value,
  not `event.custom_fields` itself, to merge in preserved lifecycle keys —
  a different object from the tracked column value, so it does not
  reproduce the shared-reference failure mode Pitfall #12 describes.
- **`get_check_in_monitoring_stats`'s Python-side org comparison**
  (`event_service.py:2944`) confirmed both operands are plain `str` at
  runtime (`User.organization_id`/`Event.organization_id` are
  `String(36)` columns) — fails closed as claimed, just stylistically
  inconsistent with the query-filter idiom used everywhere else.
- **`check_request_status`'s 256-bit token claim** — confirmed at the
  source: `generate_status_token()` (`models/event_request.py:38`) is
  `secrets.token_urlsafe(32)`.
- **Update payloads correctly distinguish omitted from explicit-null**
  (Pitfall #1 mirror) — every update path in `events.py`/`event_service.py`
  uses `model_dump(exclude_unset=True)`; zero uses of `exclude_none`.
- **`/events/` and `/event-requests` cache exclusions** re-checked directly
  in `frontend/src/utils/apiCache.ts`: all six entries pass 1 cited
  (`/event-requests`, `/events/missed-mandatory`, `/rsvps`,
  `/rsvp-history`, `/external-attendees`, `/check-in-monitoring`) are
  present, unchanged.
- **All 12 `ondelete="SET NULL"` FKs across `models/event.py` and
  `models/event_request.py`** confirmed `nullable=True` (grepped every
  site, read the surrounding lines on the two multi-line declarations).

> **Correction (Codex review of this PR)** to the JSON-column bullet above:
> re-checking the two `attachments` write sites for Pitfall #12 established
> only that the column's **dirty tracking** is correct — that a reassignment
> is seen by SQLAlchemy. It said nothing about where the values in it came
> from, and the values were client-authored. That is EV-17 below. Verifying
> a column is written _correctly_ is not verifying it is written with
> _trustworthy data_; the checklist item that catches the second one is
> tenancy (dimension 2 / pitfall #14c), not JSON discipline.

No regression in any pass-1 fix. Three new findings, all fixed in this PR:

## Findings (pass 2)

### EV-17 — HIGH — Cross-tenant event-attachment read via client-authored `file_path` — ✅ FIXED

**Reported by Codex on this PR; confirmed exploitable end-to-end before
fixing.** The four links in the chain, each read directly:

1. `EventBase.attachments`, `EventUpdate.attachments` and
   `RecurringEventCreate.attachments` are all
   `Optional[List[Dict[str, str]]]` — an **unconstrained** dict. There is no
   server-issued handle: `file_path` is a free string the client supplies.
2. `EventService.create_event` persists it via
   `Event(**event_data.model_dump())`; `update_event` and
   `update_future_events` via `setattr(event, field, value)` over
   `model_dump(exclude_unset=True)`; `create_recurring_event` via
   `Event(**event_data)` onto the parent _and every generated occurrence_.
   None of the four validated the path.
3. The real upload path writes to
   `/app/uploads/event-attachments/<organization_id>/<event_id>/<uuid><ext>`
   — org-segmented, and it always has been (`git log -S` finds no earlier
   org-less layout), so a stored path names its owning org in plain sight.
4. `download_event_attachment` resolved the stored path and required it to
   be under the **shared** `ATTACHMENT_UPLOAD_DIR` root. Every org's uploads
   are under that root, so the check stopped `../../etc/passwd` and passed
   `<root>/<other-org>/<their-event>/<their-file>.pdf`.

So: an `events.manage` holder in org A who obtains org B's stored path
(a leaked URL, a compromised low-privilege account in B, an operator
hand-off, a backup) `PATCH`es it onto an event in **their own** org and
downloads it through **their own** event. Every org-scoping query on the
path is correct and none of them helps — the row being read is legitimately
org A's; only the bytes it points at are not. Pitfall #14c, applied to a
filesystem path instead of an FK.

`delete_event_attachment` had the same root-only guard, i.e. the same shape
for a destructive operation. It is not equally reachable — the reference
count that gates the unlink is global, so the victim's own event still
referencing the file keeps it on disk — but the guard is now org-scoped
there too rather than relying on that.

**Fix.** New `app/utils/event_attachments.py` owns `ATTACHMENT_UPLOAD_DIR`
(so the service layer can reach it without importing the endpoint module)
plus `is_path_in_org` / `validate_attachments_for_org`, both failing closed
on a missing path or org. Applied at both ends, because either alone leaves
a hole — the write side would not protect rows already stored, and the read
side would not stop a foreign path being persisted and surfaced by
`GET /{event_id}/attachments`:

- **Write** — `validate_attachments_for_org` in `create_event`,
  `update_event`, `update_future_events` and `create_recurring_event`.
  `ValueError` → 400. Same-org copying stays legal, which it must:
  `duplicate_event` and recurring-occurrence generation both deliberately
  share a `file_path` across events.
- **Read** — `download_event_attachment` and `delete_event_attachment` now
  confine the resolved path to `<root>/<caller's org>/`, exactly mirroring
  the fix already made for documents (**DOC-24**, P1) in
  `api/v1/endpoints/documents.py`. That precedent is the strongest evidence
  this was a real bug and not a theoretical one: the identical defect was
  found, rated P1 and fixed in the documents module, and the events module
  was never given the same treatment.

**Not left as a `KNOWN_LIMITATIONS.md` entry** — it is fully fixed here.

**Guard test:** `tests/test_event_attachment_org_scoping.py` (12 cases) —
write side refuses a foreign path, a `..` escape out of the org subtree, a
path outside the upload root, a missing `file_path` and a non-object entry,
and accepts the caller's own path; read side returns **403** for a foreign
stored path and **404** (missing on disk) for the caller's own, which is
what distinguishes "the guard rejected it" from "the guard let it through";
service level asserts `update_event` raises before `commit` and
`create_recurring_event` returns the error without `add`.

**Collateral, fixed in the same commit:**
`test_event_lifecycle.py::test_duplicate_event` seeded
`attachments=[{"name": "agenda.pdf", "url": "/agenda.pdf"}]` — a shape with
no `file_path` at all, which nothing in the app writes and nothing reads
(the download endpoint indexes `attachment["file_path"]`; the frontend
`EventAttachment` type requires it). Replaced with the real shape under the
test org's own subtree, so the fixture now asserts something true.

### EV-18 — MED — CAPTCHA provider verification ran before the per-IP limiter — ✅ FIXED

**Reported by Codex on this PR; confirmed.** The route was
`dependencies=[Depends(require_captcha)]` with the per-IP check as the first
statement of the handler **body**:

```python
@router.post("/public", dependencies=[Depends(require_captcha)])
async def submit_public_event_request(...):
    allowed, _c, _l = await check_ip_rate_limit(client_ip, limit=10)
```

FastAPI resolves every declared dependency before it enters the handler, so
a body call can never precede one — the ordering is a property of _where the
check is declared_, not of where its line sits. With CAPTCHA configured,
`require_captcha` → `verify_captcha_token` makes an **outbound httpx POST to
the provider for every non-empty token** (it short-circuits only on an empty
one). One IP could therefore drive unbounded provider verifications, sockets
and `logger.warning` lines and never reach a throttle — the exact inversion
of CHECKLIST.md dimension 6, "public and unauthenticated surfaces are
rate-limited before the expensive work".

**Fix.** The limiter is now `_rate_limit_public_request`, a dependency
declared **first**:
`dependencies=[Depends(_rate_limit_public_request), Depends(require_captcha)]`.
This is not an invention — it is the pattern `api/public/forms.py` already
uses on `POST /{slug}/submit`
(`dependencies=[Depends(_rate_limit_submit), Depends(require_captcha)]`),
which had it right and which this endpoint diverged from.

**Guard test:**
`test_event_request_public_intake.py::TestPublicSubmitControlOrdering`
asserts against the live `APIRoute.dependencies` list that
`_rate_limit_public_request` is present **and** precedes `require_captcha`,
so moving the limiter back into the body fails rather than passing silently.

### EV-19 — MED — Refused traffic could exhaust the per-org daily cap — ✅ FIXED

**Reported by Codex on this PR; confirmed.** `daily_cap_exceeded` is an
atomic Redis `INCR` (`security_middleware.py:217`) that returns
`count > limit` — **asking the question spends a slot**. On
`POST /event-requests/public` it was called _before_ `lead_time_error`, so a
schema-valid submission naming a date inside the department's
`min_lead_time_days` incremented the counter and _then_ got its 400.

Distributed callers (the per-IP limiter caps one IP at 10, which is what the
daily cap exists to backstop) could post too-soon dates until the whole day's
allowance was gone, and the department's real public intake would answer
"not accepting further requests today" — a denial of exactly the service the
cap was added to protect. It also contradicts the contract stated in this
codebase's other intake path, whose comment reads _"Reserve daily capacity
only after the request has passed every rejection path"_
(`forms_service.py:1008`); the honeypot on this very endpoint was already
placed above the counter for the same reason, and the lead-time check —
added later — was not.

**Fix.** `lead_time_error` moved above `daily_cap_exceeded`, with the
invariant written down at the call site: every rejection path belongs above
the counter, because the counter is spent by being consulted.

**Guard test:**
`test_event_request_public_intake.py::TestRejectedTrafficCannotSpendTheDailyCap`
— a single too-soon submission is refused with the cap mock never awaited,
and a flood of `2 × limit` too-soon submissions leaves the counter untouched
while a subsequent well-dated request still reaches `db.add` and consults the
cap exactly once with the configured limit.

## Completion gate (pass 2)

| Check                                                                                   | Result                                                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                           | ✅ 0 violations                                                                      |
| `black --check app/ tests/ alembic/`                                                    | ✅ 1323 files unchanged                                                              |
| `isort --check-only app/ tests/ alembic/` (isort 8.0.1, CI's pin)                       | ✅ clean                                                                             |
| `python3 scripts/validate_migrations.py --strict`                                       | ✅ single head, 389 revisions                                                        |
| `pytest tests/ -k "events or event_request or portal or attachment"`                    | ✅ 285 passed, 1 pre-existing skip                                                   |
| `pytest tests/ -k "event"` (broader net — most test files are `test_event_*`, singular) | ✅ 589 passed, 1 pre-existing skip                                                   |
| `pytest tests/` (full backend suite)                                                    | ✅ 9196 passed, 22 pre-existing skips, 0 failed (9181 + the 15 new guard cases)      |
| `tsc --noEmit`                                                                          | ✅ 0 errors                                                                          |
| `eslint .`                                                                              | ✅ 0 errors, 10 pre-existing warnings (same set as SEC-00/AP-13/EC-14/SCH-15 pass 2) |

Guard tests added on the Codex follow-up:
`tests/test_event_attachment_org_scoping.py` (EV-17, 12 cases) and two new
classes in `tests/test_event_request_public_intake.py` (EV-18
`TestPublicSubmitControlOrdering`, EV-19
`TestRejectedTrafficCannotSpendTheDailyCap`). The existing
`test_event_recurrence.py::TestCreateRecurringEventTemplateValidation`
(EV-11) and the full events/event-request suite continue to cover this
feature's previously-fixed classes.

---

## Scope

Module-audit iteration 17 plus four app-review Tier B passes
(2026-08-06 through 2026-08-09) already covered this module in depth — this
is its first pass through the security-review rotation. All three backend
files have grown since that last full read: `events.py` 2,931 → 3,313 L
(53 → 55 routes), `event_requests.py` 1,658 → 1,838 L (18 → 23 routes),
`event_service.py` 3,097 → 4,019 L (+922, ~30%). `event_request_service.py`
is new — the prior notification/pipeline logic was extracted out of
`event_requests.py`'s endpoint file into its own service module.

**Read in full, not sampled:** all three backend files above, plus the new
`event_request_service.py`. Diffed against the oldest reachable git ancestor
for each file to separate genuinely-new surface from refactors, rather than
guessing from line-count growth alone.

**Not read line-by-line:** the frontend module — checked only the
cache-exclusion checklist item (already correct; see Verified good).

## Route inventory

**`events.py` — 55/55 routes authenticated except one, unchanged from the
prior audit:** `GET /public-calendar` has no auth dependency, by design
(public-facing calendar; excludes drafts/cancelled; present since before the
last full read). All 54 other routes carry `get_current_user` (member-level:
list/get/RSVP/self-check-in/QR-data/attachment list-download/visible-event-types)
or `require_permission("events.manage")` / `"events.reopen_attendance"` /
`"events.view"` (one route, `GET /{event_id}/folder` — a baseline member
grant, more restrictive than the bare-`get_current_user` routes above it;
**correction, pass 2:** omitted from this list at first write-up) / an OR of
`"analytics.view","events.manage"`.

**`event_requests.py` — 23/23 routes.** Three are the known-public,
already-audited intake trio (`POST /public` + `require_captcha`,
`GET /status/{token}`, `POST /status/{token}/cancel`). A fourth,
**`GET /types/labels`, is also unauthenticated** and was not explicitly
named alongside the trio in the prior audits' route-by-route lists — it
predates the last full read (not new surface) and is low-risk: it returns
only outreach-type value/label pairs (no PII, no write) to populate the
public intake form's dropdown before an org is even chosen, functionally
part of the same public form flow the trio already serves. Recording it
explicitly here so the public-surface inventory is complete rather than
relying on the trio being read as exhaustive. All 19 remaining routes carry
`get_current_user` (self-scoped: `GET /outreach-roles`) or
`require_permission("events.manage")`.

No new unauthenticated route was added to either file since the last audit.

## Verified good ✅

- **EV-1 through EV-10, EV2-1, EV2-2 all re-verified still fixed** — no
  regressions. Specifically re-checked: `location_id` org-validation on
  `create_event`/`update_event`/`update_future_events`/`create_recurring_event`
  and template `default_location_id` (EV-1/EV-8/EV2-2); `contact_name`
  escaping in outbound notification HTML, still present after the
  extraction into `event_request_service.py` (EV-2); `rsvp-series` anchor
  org-scoping (EV-3); RSVP blocked on draft/past events (EV-6);
  `send_template_email`/`render_request_template` None-safety (EV-7);
  `end_event` audit-log signature (EV-9); draft events excluded from public
  feeds (EV-10); event/RSVP enum `field_validator`s on all nine request
  schemas (EV2-1); `schedule_request`'s `event_location_id` validated
  in-org and `_get_location_name` org-scoped (EV2-2).
- **Every by-id lookup across both endpoint files and both services filters
  `organization_id`** — event, RSVP, attachment, series/recurring, external
  attendee, template, and event-request lookups all confirmed. One
  stylistic exception: `get_check_in_monitoring_stats` fetches the `Event`
  by id alone then compares `organization_id` in Python rather than
  filtering in the query — not a vulnerability (both sides are plain
  strings at runtime, so the comparison is correct and fails closed), just
  inconsistent with the query-filter idiom used everywhere else in the
  file.
- **RSVP capacity locking is correct on both halves of Pitfall #27** — the
  parent event row is locked (`for_update=True`) AND the seat-count query
  itself is a locking read (`select(func.count(EventRSVP.id))...with_for_update()`),
  confirmed at both `create_or_update_rsvp` and `promote_from_waitlist`.
  This is the exact class of bug CLAUDE.md's own pitfall doc warns a
  parent-only lock misses under REPEATABLE READ — and this file is the one
  where it was already found and fixed (commit message: "the lock was not
  the whole fix"), so this iteration verified the fix is intact rather than
  rediscovering the class.
- **Series/recurrence generation remains capped at 365** occurrences
  (`_generate_recurrence_dates` + an independent check in
  `create_recurring_event`) — no unbounded generation path found.
- **No SQL injection / no LIKE surface** in `event_service.py` — zero
  `.like()`/`.ilike()` calls.
- **JSON-column mutation discipline holds** — every write to
  `custom_fields`/`allowed_rsvp_statuses`/`reminder_schedule`/`attachments`
  either deep-copies first or reassigns a wholly new object; no in-place
  mutation of a live mapped JSON attribute found (Pitfall #12).
- **Update payloads correctly distinguish omitted from explicit-null** — all
  update paths use `model_dump(exclude_unset=True)` upstream and iterate
  only present keys (Pitfall #1 mirror-image).
- **The new attendance-finalization lock system** (`finalize_event_attendance`,
  `reopen_event_attendance` behind its own dedicated `events.reopen_attendance`
  permission — deliberately separate from `events.manage` so the person who
  finalized can't unilaterally reopen — and the lock check wired into every
  attendance-affecting write) carries org-scoping correctly on every path,
  including the series-wide bulk paths (`delete_event_series`, `cancel_series`,
  `update_future_events`), which were specifically hardened to refuse the
  whole batch if any occurrence is locked.
- **The new staffing/volunteer-call surface** in `event_request_service.py`
  (`_load_request_for_staffing` and friends) locks its parent row
  (`with_for_update()`) for the same reason RSVP capacity does — two
  coordinators opening the same signup sheet — and is org-scoped throughout.
  `apply_default_assignee` now validates the configured default assignee is
  still in-org before assigning (closes a latent gap that predates this
  iteration, not introduced by it).
- **`get_user_name`'s by-id `User` lookup has no org filter of its own**, but
  every value that reaches it (`assigned_to`, `performed_by`, the caller's
  own id) is already org-validated at the point it was written or is
  trivially the caller's own id — it resolves through an already org-scoped
  parent, satisfying checklist item XC-3's alternative clause. Traced all 5
  call sites to confirm none passes a client-supplied, not-yet-validated id.
  Not a finding.
- **`/events/` and `/event-requests` PII is correctly excluded from the
  frontend response cache** — `/event-requests` is a full prefix exclusion;
  `/events`'s sensitive sub-resources (`/rsvps`, `/rsvp-history`,
  `/external-attendees`, `/check-in-monitoring`, `/missed-mandatory`) are
  covered via `UNCACHEABLE_SUBSTRINGS`/`UNCACHEABLE_PREFIXES`, consistent
  with how other modules split cacheable list/detail from sensitive
  sub-resources. `GET /{event_id}/qr-check-in-data` (new since the last
  audit) returns only event metadata (name, times, validity window) — no
  member PII, no credential — so it doesn't need its own entry.
- **No CSV export in this module** — the one CSV-adjacent code path,
  `import_events_from_csv`/`parse_csv_file`, is an _import_ (bulk event
  creation from an uploaded file), not an export, so `SafeCsvWriter`
  doesn't apply. It's permission-gated (`events.manage`), size-capped
  (5 MB), and writes only server-derived, org-stamped `Event` rows — no
  client-supplied FK ids in the imported columns (`location` is free text,
  not `location_id`).

## Findings

### EV-11 — LOW (correction, XC-1) — `create_recurring_event` stored a client-supplied `template_id` unvalidated — ✅ FIXED

**What:** `RecurringEventCreate.template_id` is a client-supplied
`Optional[UUID]` that flowed into `create_recurring_event`'s `event_data`
dict and onto every generated occurrence with no in-org check — unlike
`location_id`, validated two lines above it in the same function.

**Where:** `app/services/event_service.py` — `create_recurring_event`
(was line ~3343, immediately after the existing `location_id` check).

**Correction during this iteration's own drafting:** the first version of
this fix also added the identical check to `create_event` (the plain,
non-recurring path), reasoning from a misread of `app/schemas/event.py` —
line 396's `template_id` field belongs to `EventResponse`, not `EventCreate`.
**`EventCreate` has no `template_id` field at all**, so `event_data.
template_id` in `create_event` raised `AttributeError` on every call,
failing all 16 tests in `test_event_lifecycle.py`. Caught by running the
full test suite before considering the fix complete, not by external
review. Reverted that half; only `create_recurring_event` needed the guard,
since it's the only path whose input schema (`RecurringEventCreate`) has a
`template_id` field to begin with.

**Failure scenario:** a manager creates a recurring event series naming
another org's `template_id`. Today this persists a dangling foreign key on
every occurrence with no read-back leak — `EventResponse.template_id`
echoes only the raw UUID, no relationship is eager-loaded/name-projected
the way `location_obj` was in the actual EV-1/EV-8 leak, and any subsequent
dereference (`GET /templates/{id}`) is itself org-scoped and 404s on a
foreign id. So this is not a live disclosure. It is the same XC-1 pattern
the `location_id` fix exists to prevent, though, and a future feature that
resolves `event.template_id` without re-checking org (e.g. "apply this
event's template settings") would reopen exactly the read-leak class
EV-1/EV-8 closed for locations.

**Impact:** LOW. No current exploit path; closes a latent gap defensively,
matching the discipline already applied to every other client-supplied FK
in this file.

**Fix:** `create_recurring_event` now validates `template_id` via the
existing org-scoped `get_template()` before generating occurrences,
mirroring the `location_id` check immediately above it. Guard test:
`test_event_recurrence.py::TestCreateRecurringEventTemplateValidation::test_foreign_template_rejected`.

## Schema & migration notes

No schema changes this iteration. No `SET NULL` nullability issues found in
either file's models.

## Guard tests added

- `test_event_recurrence.py::TestCreateRecurringEventTemplateValidation` (1
  test) — EV-11: a foreign `template_id` is rejected before any occurrence
  is generated.

## Completion gate

| Check                                                     | Result                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (changed files)             | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/` (changed files)      | ✅ clean                                                         |
| `isort --check-only app/ tests/ alembic/` (changed files) | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`         | ✅ single head                                                   |
| `pytest tests/ -k "event"`                                | ✅ 548 passed, 1 skipped (pre-existing optional-dependency skip) |
| `pytest tests/` (full backend suite)                      | ✅ 8557 passed, 22 skipped (pre-existing Docker/no-MySQL skips)  |
| `tsc --noEmit` / `eslint .`                               | n/a — no frontend file changed this iteration                    |
