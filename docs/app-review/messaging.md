# Application Review — Messaging / Communications (Tier B)

**Prefix:** `MSG2` · **Iteration:** B10 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4), 2026-08-13
(pass 5, owner-requested docs/screenshots verification), 2026-11-26 (pass 6), 2026-11-30 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — the screening reminders, pass 8's open list, and every endpoint again: 4 fixed, 0 flagged

**Backend:** `services/screening_appointment_reminder_service.py`,
`services/screening_reminder_service.py`,
`services/screening_schedule_notice_service.py`,
`services/message_delivery_service.py`, `services/officer_service.py`,
`api/v1/endpoints/email_templates.py`, `schemas/email_template.py`
**Frontend:** read only; no change.

### Scope

The delta since pass 8 (`99938f7df`), kept to what touches messaging, email
templates, scheduled emails or suggestions:

- `d67399357`: the messages search debounce no longer resets the page on
  mount.
- `7fa21de11`, `7a2e49500`, `b248e33e1`: the day-before and day-of medical
  screening reminders, their two templates, and applicants receiving them.
- `d09bd2bd9`: the screening due reminder became an editable template.
- `894906371`: long addresses wrap in the email-link notice.
- `642846fde` / `bbbf87e6d` (MSG2-37's guard, security review) and
  `f426300e7` / `e56f73dad` (the one-kind email policy endpoint).

`2cd68f1e2` (the monthly training emails) was read for the email rules only;
its grading belongs to B18. The outreach and fundraising notices in the same
range belong to their own rows.

Then pass 8's open list, and every route in the module for its gate and org
scoping. Each fix has a test that was seen to fail on the unfixed code.

### Fixed

#### MSG2-38 — LOW — Reminder and delivery failures logged the exception's text — ✅ FIXED

The day-before/day-of reminder (`screening_appointment_reminder_service.py`),
the due reminder (`screening_reminder_service.py`), the scheduled
confirmation's two failure handlers and their clean-up handlers
(`screening_schedule_notice_service.py`), and the department message fan-out
(`message_delivery_service.py`) each logged the raised exception's text. A
refused recipient's exception text is the address, so it reached the log
(pitfall #33, the class pass 8 closed as MSG2-35 in the SMTP path). They now
log the exception's type beside the record or message id. Tests: one per
service, each raising an exception that names an address and asserting the
log carries the id and the type but not the address
(`test_screening_appointment_reminders.py`,
`test_screening_expiry_reminders.py`, `test_screening_schedule_notices.py` ×2,
`test_message_delivery_service.py`).

#### MSG2-39 — LOW — The footer save was unaudited, and wrote over a concurrent policy save — ✅ FIXED

Pass 8's open item. `PUT /email-templates/footers` wrote no audit event, and
it read the organization without the row lock that both member email policy
writers take (`_locked_org`). All three rewrite the whole settings JSON from
what they read, so a footer save that read before a policy save committed
wrote the old required list back. The save now takes `_locked_org` and logs
`email_footers_updated` with the default key and footer keys before and after
(the keys, not the footer text). Tests: `test_email_footer_save.py`.

#### MSG2-40 — LOW — The officer directory sync wrote the settings JSON without the lock — ✅ FIXED

Found beside MSG2-39. `OfficerService.sync_directory` caches the office
directory in the same JSON, rewritten from an unlocked read, and runs on
every load of the officers screen, every officer save and nightly. It now
re-reads the row with `with_for_update()` and `populate_existing` before it
writes, and builds the new JSON from that read. A sync with nothing to change
still takes no lock, so loading the screen does not wait on a settings save.
Tests: `test_officer_directory_sync_lock.py`.

#### MSG2-41 — LOW — A recipient list too long to store failed as a 500 — ✅ FIXED

Pass 8's open item. `to_emails`, `cc_emails` and `bcc_emails` are stored
encrypted in MySQL `TEXT` columns (65,535 bytes), and strict mode refuses a
longer value, so an oversized list reached the commit and answered 500.
`ScheduledEmailCreate` now refuses it with a 422 naming the field. The bound
is the column's, measured on the value as it would be stored, so nothing the
database accepted is refused. The integration half of
`test_scheduled_email_address_cap.py` stores the longest accepted list
(1,227 addresses of 36 characters) and shows one more fails at the database on
its own.

### Flagged

None new.

### Open (LOW, not fixed this pass)

- Pass 7's MSG2-23 to MSG2-26 remain with the owner, and each is still
  accurate: the test send's `to_email` is a bare string and merges real
  records; scheduled emails send and then stamp, with the row lock held
  through the send; the footer library has no version check (MSG2-39's lock
  closes the server-side race between writers, not two admins' stale
  copies); and the email-templates screen still asks for `settings.manage`
  only.
- The scheduled send's failure handler logs the exception's text, and so
  does `safe_error_detail()`, which it calls for the stored message. Fixing
  the handler's own line alone would not keep the text out of the log;
  `safe_error_detail()` logging the text is repo-wide.
- Other writers of `organizations.settings` outside this module still
  rewrite it without the row lock.

### Verified good ✅

- **The screening reminders:**
  - run twice, send once: `(record, date)` is unique, each claim is made in a
    savepoint, and a failed send releases it for a later run that day;
  - org-scoped at every read: records, claims, confirmations, members and
    applicants;
  - only current recipients: a record no longer _scheduled_ is skipped, a
    member must be current and not deleted, and an applicant must still be in
    the pipeline;
  - email only, never copied and sent without `db`, so nothing lands in
    message history, and no SMS;
  - templates escape every user value; `office_details_html` is built from
    escaped values.
- **The debounce fix (`d67399357`):** the page still resets to 1 when the
  search really changes, and typing back to the applied text within the delay
  sends nothing. Message History already compared against the applied search.
- **The one-kind policy endpoint:** gated on `settings.manage` /
  `organization.update_settings`, limited to the three monthly kinds, locks
  the row and audits the change.
- **Routes:** all 65 in `messages.py` (13), `message_history.py` (2),
  `email_templates.py` (18), `officers.py` (3) and `suggestions.py` (29) carry
  an auth dependency. The admin routes require the permission they document;
  the member routes (inbox, suggestions, board) scope to the caller.
- **Org scoping (#14):** every by-id read and write filters
  `organization_id`, or resolves through an in-org parent (message
  recipients, attachments, forwards, votes). Client foreign keys are checked
  in-org: the schedule's `template_id`, the preview's `member_id`, the
  officer's `user_id`, and forward targets through `assert_all_in_org`.
- **The monthly training emails (for the email rules only):** claimed and
  committed before the send (at most once), email only, and logged by member
  id and exception type.

### Not filed

- The messages admin search resets to page 1 and asks again when only
  trailing spaces change; the trimmed query is the same.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the 14 changed
    files: clean.
  - `pytest -k "message or suggestion or officer or scheduled_email or push or email_template or footer or screening or email_policy or monthly_training"`
    against `intranet_test`: 3,310 passed, 1 skipped (`py_vapid`).
  - Marker routing (#30b): the no-database selection collects none of the
    new database-backed tests.
  - `check_endpoint_permissions.py --strict`: 0 errors, 0 warnings.
  - With the fixes removed, the 11 new regression tests failed: 2 footer,
    1 officer sync, 3 address cap (one per list) and 5 log-line tests (the
    two reminders, the notice twice, the fan-out).
- Frontend (no source change): `npm run typecheck`,
  `npm run typecheck:tests` and `eslint src/modules/communications
--max-warnings 0` clean; `vitest src/modules/communications`: 347 passed.

---

## Pass 8 (2026-12-05) — every endpoint again, pass 7's open list, and the screens: 10 fixed, 1 flagged

**Backend:** `services/suggestion_service.py`, `services/scheduled_tasks.py`,
`services/email_service.py`, `services/officer_service.py`
**Frontend:** `modules/communications/` (Message History, the inbox, the
messages admin page, message detail, the suggestion review panel, the
officers store)

### Scope

Since pass 7, only a few commits touched this module: two suggestion-box push
fixes (`422b6c854`, `bed52b6e0`), a push-service fix from the security review
(`386ebf170`), and two new email template families (`16bf7887f`, `e91698e42`).
This pass read those, then checked every one of the module's 70 routes again
for its auth gate and org scoping. It also re-checked pass 7's open list,
every item of which was still real. Each fix has a test that was seen to fail
on the unfixed code; the test commits come before their fixes.

### Fixed — backend

#### MSG2-33 — LOW — One reviewer's database error stopped every later reviewer's push — ✅ FIXED

`422b6c854` wrapped each reviewer's push in its own `try`. But
`PushService.send_to_user` never raises, so that `try` could not fire. The
failure that can happen is in pruning a dead endpoint: a failed delete or
commit leaves the shared session in pending-rollback, and every later
reviewer's subscription query then fails, so they get no push. Each
reviewer's push now goes through `push_dispatch.schedule_push`, which gives
each its own session behind the capped queue, after their email as before.
The two unit tests that drove the old mechanism are replaced by integration
tests through `send_suggestion_notice`; the test commit says why.

#### MSG2-34 — LOW — Scheduled emails decided CC by the wrong rule — ✅ FIXED

The scheduled sender used `is_always_sent`. The immediate path uses
`NO_TEMPLATE_COPY_TYPES`, which also covers the waiver types and the
recipient-only screening email. A scheduled waiver email CCed the template's
default copies on the copy that carries Approve and Deny. That breaks owner
decision D1, which mails copies separately without the buttons. The sender
now applies the same rule, and CUSTOM templates keep their copies.

#### MSG2-35 — LOW — A refused recipient's address reached the log — ✅ FIXED

The single-recipient SMTP path redacted the address, then logged the raw
exception. For `SMTPRecipientsRefused`, that exception's text is the address.
It now logs `_smtp_replies(e)`, as the batch path does. Three handlers in
`suggestion_service.py` now log the exception's type, not its text (pitfall
#33).

#### MSG2-36 — LOW — An office could be given to a member who had left — ✅ FIXED

`set_officer` checked only the organization. Since MSG2-21, the directory
resolves current members only, so the assignment answered 200 and was then
ignored: the signature kept showing the auto-detected holder. A member who is
not current is now refused, and a probationary member is still accepted
(pitfall #32).

### Fixed — frontend

#### MSG2-27 — LOW — Message History searched per keystroke, and the last answer won — ✅ FIXED

The search now waits 300 ms after typing, and only the newest request may fill
the list. The page resets in the filter handlers, not in an effect, so a
filter change on a later page sends one request instead of two. The messages
admin page had the same race and the same double request; both are fixed
there too.

#### MSG2-28 — LOW — Failed loads read as empty — ✅ FIXED

Message History, the inbox, the messages admin page and the suggestion review
panel each showed their empty state, beside a toast or a banner, when the list
failed to load. They now show `LoadFailedNotice` with Try again.

#### MSG2-29 — LOW-MED — A save could land on the submission opened after it — ✅ FIXED

A save, forward or publish answering after the reviewer had opened another
submission replaced the detail. Submission A then showed under B's
selection, and the next save went to A. The answer now replaces the detail
only while that submission is still selected. The list load and Load more
drop answers that started under an earlier filter.

#### MSG2-30 — LOW — Acknowledged showed no date until reload — ✅ FIXED

The acknowledge endpoint returns no body, so the page now sets
`acknowledged_at` itself. Only the load for the message now in the URL may
fill the page.

#### MSG2-31 — LOW — Overlapping officer saves could show an older directory — ✅ FIXED

An older save's answer could replace a newer one's, and the first save to
finish cleared the saving state while another was still running. A save's
answer is now applied only if no later save's answer has been. Only the
latest write clears the saving state.

#### MSG2-32 — LOW — Accessibility on the inbox and history — ✅ FIXED

- Unread inbox rows now say "Unread" to a screen reader.
- The history's page buttons are named, and its status filter is labelled.
- The test-email labels are tied to their fields.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **MSG2-37 — LOW — ✅ Fixed (security review, Feature 25 pass 18, 2026-12-06).**
  Scheduling a medical-screening email still accepted CC and BCC addresses
  typed for that one email, while the editor says the email "cannot be
  copied". `POST /email-templates/schedule` now refuses `cc_emails`/
  `bcc_emails` on any never-copied template type. See
  `docs/KNOWN_LIMITATIONS.md`'s updated entry.

### Open (LOW, not fixed this pass)

- ~~The push dispatcher's worker logs a failed push with `logger.exception`,
  which includes the exception's text.~~ ✅ Fixed (security review, Feature
  25 pass 18, 2026-12-06): it now logs the exception's type only
  (`push_dispatch.py`'s `run_worker`), per pitfall #33.
- The footer save writes no audit event, and `to_emails` has no length cap.
- Pass 7's MSG2-23 to MSG2-26 remain with the owner.

### Verified good ✅

- **Routes:** all 70 carry an auth dependency, and the admin routes use the
  permission they document.
- **Org scoping:** every by-id query is org-scoped, and client-supplied
  foreign keys are checked in-org.
- **Update paths:** messages and templates drop no explicit null, and the
  editor refuses CC on recipient-only types.
- **Member gates (#32):** push, suggestion and message targeting use
  `User.is_active`.
- **Suggestion notices:** email before push, and one recipient's failure
  does not stop the rest.
- **Searches (#25):** both pass `escape=`.
- **Screens:**
  - no browser dialogs or click-outside dismissal;
  - dates go through the formatters with the department's time zone;
  - casing matches each module's schema.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the 8 changed
    files: clean.
  - `pytest -k "message or suggestion or officer or scheduled_email or push or email_template"`:
    2,488 passed, 1 skipped (`py_vapid`).
  - Marker routing (#30b): the no-database selection collects no
    database-backed class.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint src --max-warnings 0`: clean.
  - `vitest src/modules/communications`: 345 passed.
  - The source-scanning tests (`src/*.test.ts`): 189 passed.
  - With the fixes removed, the 18 new tests failed.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 7 (2026-11-30) — push, the communications module, and pass 6's open list: 6 fixed, 4 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- web push;
- `message_history` and the test email;
- recipient rows on a hard user delete;
- the rest of the communications module: suggestions, templates, footers,
  officers and scheduled emails.

It also confirmed every item on pass 6's open list.
`docs/security-review/MSG-25-messaging-notifications.md` already covers much of
push (MSG-13, MSG-15, MSG-16) and the test email to any address (MSG-3); none of
that is reported again. Both reads were delegated, and every finding was
re-checked against the code before it was recorded. Each fix has a test that
was red on the unfixed code.

### Fixed

#### MSG2-17 — MED — A failed footer load opened an editor whose Save wiped the footer library — ✅ FIXED

After a failed load the Footers panel showed an empty editor with "Add a
footer". `PUT /footers` replaces the library whole, so an admin who added one
footer and saved deleted every other, and templates fell back silently. Until
the library loads, the panel now shows the error with Try again and no editor.
Test: `FootersPanel.test.tsx` → "offers no editor when the footers failed to
load".

#### MSG2-21 — MED-LOW — The signature directory kept naming a member who had left — ✅ FIXED

`_load_members` read an assigned officer by id and organization alone.
Deactivating or retiring a member is a soft delete that leaves the
assignment's `user_id` in place, so the departed member kept signing every
templated email with their own email and phone, and the nightly sync rebuilt
the same snapshot. Only current members resolve now (pitfall #32); a departed
one falls through to auto-detection, as a hard delete already did. Test:
`test_officer_directory.py::TestAssignedMemberWhoHasLeft`.

#### MSG2-22 — LOW — A suggestion-box push failure took the email with it — ✅ FIXED

The notice ran push before email, awaiting each device in turn. A failing or
stalled push service skipped the email, the channel of record (pitfall #18).
Email now goes first, and a push failure is logged on its own. Test:
`test_suggestion_boxes.py` → `test_the_email_goes_out_even_when_the_push_fails`.

#### MSG2-18 — LOW — Delete could fire twice — ✅ FIXED

There was no in-flight guard, so a double tap sent two deletes and a success
toast was followed by "Unable to delete". The delete is now guarded, and the
dialog shows it is working. Test: `MessagesAdminPage.test.tsx` → "deletes once
however fast Delete is pressed".

#### MSG2-19 — LOW — The acknowledgment report could show another message's figures — ✅ FIXED

A report arriving after another message's report was opened replaced it under
the second row. Only the report of the message opened last lands now. Test:
"shows the report of the message opened last, whatever answers first".

#### MSG2-20 — LOW — A failed scheduled-email load read "No scheduled emails yet" — ✅ FIXED

An admin could schedule a duplicate or leave a queued one uncancelled. The
list now says the load failed, with Try again. Test:
`ScheduledEmailList.test.tsx` → "says the scheduled emails could not be loaded
instead of that there are none".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **MSG2-23 —** A template test email to another address carries the
  department's real records and the template's attachments, and the address
  is not validated as an email.
- **MSG2-24 —** Scheduled emails send, then stamp SENT, with no comment
  stating that choice (pitfall #36). The row lock is held through the SMTP
  send, so a cancel during a slow batch can time out.
- **MSG2-25 —** The footer library is saved whole with no concurrency check,
  so one admin's save overwrites another's.
- **MSG2-26 —** `/communications/email-templates` needs `settings.manage`,
  while every backend route it calls also accepts
  `organization.update_settings`.

### Open (LOW, not fixed this pass)

- Message History search fires per keystroke with no stale guard, and the
  history and inbox show a failed load beside their empty state.
- The message detail page has no stale guard, and shows "Acknowledged" with
  no date until reload.
- Unread inbox rows have no text or screen-reader cue.
- Overlapping officer saves can show an older directory.
- The suggestion review panel has no stale guard.
- The footer save writes no audit event, and `to_emails` has no length cap.

### Verified good ✅

- **Web push:**
  - subscribe takes no client ids;
  - sends skip inactive members (#32);
  - dead endpoints are pruned;
  - push is off without VAPID keys;
  - the queue is capped (#9).
- **Message history and test email:** org-scoped, LIKE escaped (#25), the
  address redacted in logs, each log message formatted once (#33).
- **Hard delete:** recipient, read and delivery rows cascade, set-null columns
  are nullable (#2), and stats and the report count the same rows (#29).
- **Templates:** no Jinja; a single escaped substitution pass, with the preview
  in a sandboxed iframe.
- **Scheduled emails:** template ids are checked in-org, times are UTC, and a
  cancel cannot cross a send.
- **Suggestions:** anonymity as documented.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "message or communication or officer or suggestion or
email_template or scheduled_email or push or footer"`: 2,491 passed, 1
    skipped (the optional `py_vapid`).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run src/modules/communications`: 326 passed in 43 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — business logic since pass 5, and the screens: 5 fixed, 5 flagged

### Scope, stated plainly

Passes 1–4 were security; pass 5 checked the documentation and screenshots.
This pass read the module's business logic, unreviewed across 44 commits since
2026-08-13:

- audience resolution and recipient rows;
- scheduled publishing and expiry;
- delivery and its retries;
- acknowledgments.

It also read the compose form, admin page, inbox, detail page, message history
and the Dashboard's message card. The backend findings were reproduced first
against the real database. Every fix has a test that failed on the unfixed
code.

**Not read:** web push, `message_history` beyond its list filters and test
email, recipient rows on a hard user delete, the rest of the communications
module (suggestions, templates, footers, officers, scheduled emails).

### Frontend

**MSG2-7 — MED — An expired message could not be edited at all — ✅ FIXED**

- Every edit re-sent the stored expiry, and the server validates the expiry whenever the key is present.
- So a published message past its expiry refused every save, even a typo fix: "The expiry time must be in the future".
- An edit now sends the expiry and schedule only when changed, and still sends null when one is cleared (pitfall #1).

**MSG2-8 — MED — The edit form offered to schedule a message already published — ✅ FIXED**

- The server refuses it. The field is no longer shown on a published message.

**MSG2-9 — MED — The Dashboard's "clear persistent message" took it down for everyone, on one tap, and was offered to members the endpoint refuses — ✅ FIXED**

- The X calls `PATCH is_active=false`, which removes the message from every member's inbox, and the compose form cannot reactivate it.
- It was offered on `settings.manage`, which the endpoint refuses (403).
- It is now offered on `notifications.manage` and asks first, naming that it clears the message for every member.
- Whether "clear" should instead mean "hide from my dashboard" is MSG2-14.

### Backend

**MSG2-10 — MED — Every edit of a published message re-resolved its audience — ✅ FIXED**

- The edit form sends every targeting field on every save, and `update_message` treated their presence as an audience change.
- So a typo fix re-resolved the audience against today's roster:
  - members who had joined since were added and emailed;
  - members who had dropped out lost an unread row.
- The audience is now compared as stored, before and after.

**MSG2-11 — MED — A scheduled message that failed to publish went live for nobody, and was never retried — ✅ FIXED**

- The publish task cleared `scheduled_at` for the whole batch and committed, then wrote recipients per message.
- A failure in between left the message active with no schedule and no recipients. The inbox, unread count and acknowledgment report read recipient rows, so nobody saw it, and the next run did not select it.
- The claim and the recipient rows are now written together in a savepoint per message, and delivery runs after the commit.
- The docstring's claim that a failed delivery still leaves the message in members' inboxes was true only of delivery, and now says so.

### Flagged

- **MSG2-12 (HIGH-MED, engineering) — Retry rows whose channel no longer applies stay `retrying` forever, and each pass uses up the department's email limit.**
  - Examples of a channel that no longer applies: SMS after Twilio is disabled, consent is withdrawn or the phone is removed; email after the address is removed.
  - Each 5-minute pass re-enters `deliver()`, which records an email rate-limit hit before it skips the member. One stuck row costs 12 of the 30 hourly email slots.
  - Three stuck urgent messages keep the department over its limit permanently, so every new message's email, the channel of record (pitfall #18), is held back.
  - The fix is local but touches the retry and recovery tasks and the limiter call, and needs its own tests. It is recorded in `docs/KNOWN_LIMITATIONS.md` so it is not lost.
- **MSG2-13 (MED) — Targeting by Leave or Inactive reaches nobody, and Retired almost nobody.**
  - The picker offers them and the post succeeds, but the audience is limited to active accounts.
  - Decide whether to remove them from the picker or reach those members; refusing a zero-member audience is a safe follow-up.
- **MSG2-14 (MED) — Is a published audience frozen or live?**
  - Rows are written at publish and revisited only by an audience edit. So members who leave stay in the acknowledgment report as owing an acknowledgment, and newcomers never get older standing notices.
  - A related question is whether the Dashboard's clear should be per-member.
- **MSG2-15 (LOW) — The author is counted in the audience and as owing an acknowledgment, but is never sent the message.**
- **MSG2-16 (LOW) — Acknowledgments survive an edit of the body.**
  - Turning on "require acknowledgment" after publishing puts members who already read it back to pending, with no notice to them.

### Open (not flagged)

- **LOW — Editing a scheduled message to a past time waits up to 15 minutes for the next run.** Creating one with a past time publishes now.
- **LOW — Documentation drift in `docs/COMMUNICATIONS_MODULE.md`:**
  - targeting is described via `_is_targeted`, though the inbox reads recipient rows;
  - read and acknowledgment evidence is described in `department_message_reads`;
  - the retry and recovery tasks are undocumented.
  - Separately, a scheduled-task comment still says the history cleanup keeps 90 days.
- **LOW — Frontend:**
  - The acknowledgment report can show the previous message's data, and is not refreshed after an audience edit.
  - Unread inbox rows have no text or screen-reader cue.
  - Message History search fires per keystroke with no stale guard, and its placeholder implies partial recipient matches.
  - History controls lack accessible names, and its Type column is dropped in card mode (pitfall #39).
  - Delete can fire twice.
  - The detail page has no stale guard, and shows "Acknowledged on" without a date until reload.
  - The admin list shows no expiry.
  - One failing picker list loses both.

### Mechanical checks

- **Route gating:** 15 routes.
  - `messages.py` (13): 8 `notifications.manage`; 5 inbox routes scoped to the member by sign-in.
  - `message_history.py` (2): `settings.manage` or `organization.update_settings`.
- **SMS:** goes only through `resolve_sms_recipients` with `SmsAlert.URGENT_DEPARTMENT_MESSAGE` (pitfall #18).
- **Status filters:** no `== UserStatus.ACTIVE` gates.

### Completion gate (pass 6)

| Check                                         | Result                                                 |
| --------------------------------------------- | ------------------------------------------------------ |
| messaging, department-message, scheduled-task | ✅ **510 passed**, 1 skipped (optional `pywebpush`)    |
| new tests                                     | ✅ 2 backend (real database), 4 frontend; failed first |
| `flake8` / `black` / `isort` (changed files)  | ✅ clean                                               |
| mypy ratchet                                  | ✅ 0 errors, matching the baseline                     |
| communications and Dashboard frontend tests   | ✅ 149 passed (compose form 16, Dashboard 133)         |
| `npm run typecheck` / `npm run lint`          | ✅ 0 errors / 0 warnings                               |

One existing test changed:
`test_one_message_failure_does_not_lose_the_rest_of_the_batch` asserted the
failed message's `scheduled_at` was cleared, which is the defect, and mocked a
session with no savepoints. It now provides a savepoint and asserts what still
holds. The real-database test beside it passes unchanged.

---

## Pass 5 (2026-08-13) — owner-requested: verify in-app messaging works as documented and matches the screenshots

Scope differs from passes 1–4 (security): this pass verified the **user-facing
documentation** — `docs/COMMUNICATIONS_MODULE.md`,
`docs/training/07-documents-forms.md` § Department Messages,
`wiki/Module-Communications.md`, and the two training screenshots
(`07-11-new-message-form.png`, `07-12-acknowledgment-report.png`) — against the
actual frontend and backend behavior.

### Screenshots — ✅ both match the current UI

- **07-11 (compose form):** every element verified against
  `MessageComposeForm.tsx` / `MessagesAdminPage.tsx` — Title, Message, Priority
  (Normal/Important/Urgent, default Normal), Audience
  (Everyone/By role/By status/Specific members), the role-checkbox grid fed by
  `GET /messages/roles` (ordered by role priority), the Pin to top / Persistent
  / Require acknowledgment checkboxes, "Schedule for later (optional)" with the
  "Leave blank to publish immediately." helper, "Expires (optional)", Cancel(✕)
  / "Post message" (which becomes "Schedule message" when a schedule time is
  set — `MessageComposeForm.tsx:379`), and below it the admin list with the
  "Search messages…" box, "All priorities" filter, pin icon, priority badges,
  "Ack required" badge, "Everyone · <date>" audience line, and the
  bar-chart/pencil/trash action icons.
- **07-12 (acknowledgment report):** matches `MessagesAdminPage.tsx:324-385` —
  inline expansion under the message row, "Read: X/Y" + "Acknowledged: X/Y"
  (denominator = `total_targeted` from the org-scoped audience resolver),
  per-member rows with name + status chip and the amber clock "Not
  acknowledged" state, sorted so members who still owe an acknowledgment come
  first (`messaging_service.py:799`).

### Behavior claims verified against code — ✅ (all except the delivery matrix)

- Routes/permissions: `/messages` authenticated-only, `/communications/messages`
  behind `notifications.manage` (`routes.tsx`); all 12 `/api/v1/messages*`
  endpoints gated as documented; create/update/delete/acknowledge audit-logged.
- Sidebar megaphone entry, dashboard "Department Messages" card (unread badge
  from `/inbox/unread-count`, Persistent badge, Clear button rendered only for
  `notifications.manage` holders and implemented as an admin `PATCH
is_active=false`).
- Read/ack semantics: opening a message marks it read; an ack-required message
  stays in the pending count until acknowledged (opening is not enough) —
  `get_unread_count`'s `resolved` logic matches the doc exactly.
- Scheduling: future-only deferral, hidden from inbox/unread until due,
  "Scheduled · <time>" badge in the admin list, published by
  `publish_scheduled_messages` every 15 min (`TASK_INTERVALS_SECONDS: 900`),
  `scheduled_at` cleared **before** delivery, and `update_message` rejects
  moving an already-published message back to a future time.
- Soft delete preserves `department_message_reads` (compliance evidence);
  the admin delete confirm dialog says so.
- Edit does not re-send/re-escalate (only create and the publish task deliver).
- SMS: urgent-only + Twilio enabled + mobile on file + express consent
  (`granted_user_ids`, fail-closed) + `sms_notifications` preference; author
  excluded from all delivery; per-org email/SMS rate limits fail-open; in-app
  never rate-limited. Twilio-absent → SMS silently skipped, email/in-app still
  delivered.
- Targeting: role-id matching with legacy name fallback (rename-safe), statuses,
  hand-picked members; `_targeted_users` org-scoped choke point unchanged.
- `/messages` is in `UNCACHEABLE_PREFIXES` (inbox/read state never cached).

### MSG2-2 — MED (doc accuracy) — Delivery matrix said Normal/Important don't email; the code deliberately emails every message — ✅ FIXED (docs corrected)

The delivery matrices in `docs/COMMUNICATIONS_MODULE.md`,
`docs/training/07-documents-forms.md` and `wiki/Module-Communications.md` (and
narration in two YouTube scripts, `04-fire-chief` and `07-secretary`) claimed
email goes out only for ack-required/urgent (wiki bullet: important too), and
the wiki additionally claimed members can opt out of message email under
Settings → Notifications. The code sends email for **every** department message
at **every** priority, unconditionally per member — and this is the deliberate,
owner-directed design, not a bug: the AUTH-2 owner rule (2026-08-05, recorded in
`KNOWN_LIMITATIONS.md` "Consent enforcement") is _"messages always go to the
member's email"_; the delivery service's module docstring documents email as the
record-of-notice channel, and `test_message_delivery_service.py` asserts a
normal no-ack message still emails. An officer following the guide would post a
"Normal" FYI believing it stays in-app and unintentionally email the whole
department. All five documents corrected to match the code (matrix rows,
member-controls text, opt-out claim), plus the stale
"escalation for urgent/ack-required" comment at `endpoints/messages.py:241`.
If the owner ever wants the old matrix back, it is a priority gate in
`MessageDeliveryService.deliver()` — but the docs now describe what ships.

### MSG2-3 — NIT — residual `== True  # noqa: E712` in the publish task — ✅ FIXED

Pass 3 declared the module E712-free but only swept `messaging_service.py` /
`message_delivery_service.py`; the messaging query in
`scheduled_tasks.py` (`run_publish_scheduled_messages`) still carried one.
Converted to `.is_(True)` (AP-2 pattern, Pitfall #10).

### MSG2-4 — NIT — `apiCache.ts` mislabeled the `/messages` exclusion — ✅ FIXED

The comment said "private member-to-member messages"; the app has no
member-to-member messaging. Relabeled as department messages + per-member
inbox/read state. The exclusion itself was already correct.

### MSG2-5 — LOW (doc) — migration list cited a renumbered filename — ✅ FIXED

`COMMUNICATIONS_MODULE.md` listed `20260720_0001_add_department_message_deleted_at.py`;
the file was renumbered to `20260720_0004` (and re-parented after
`0003_scheduled_at`) in the 2026-08-05 duplicate-revision fix. List corrected to
match `ALEMBIC_MIGRATIONS.md` and the tree.

### MSG2-6 — LOW (UX) — persistent messages can fall off the dashboard card — ✅ FIXED (2026-08-13, owner-directed)

`Dashboard.tsx` loaded the card with `getInbox({ limit: 10 })`, leaving
`include_read` at its backend default (true). Consequences: (a) read
non-persistent messages never dropped off the card, so the "persistent = stays
visible" contrast the guide describes was only observable on `/messages` with
"Show read" unchecked; (b) an **unpinned persistent** notice older than the 10
most recent messages disappeared from the card entirely — contradicting the
guide's "stays on the dashboard until leadership takes it down".

**Fix (owner-directed after the pass-5 report):** the card now loads with
`include_read: false`, so it shows only what still needs attention — unread
messages, unacknowledged ack-required messages, and persistent notices (the
backend's `resolved`/`is_persistent` branch in `get_inbox` exempts persistent
messages from this filter, and existed for exactly this caller). Two deliberate
details: a message the member just clicked is marked read **in place** rather
than removed — yanking the text out from under the reader would be worse than
the extra render — and it drops off on the next load; and the ack-required
pending semantics are unchanged (read-but-unacked messages stay on the card).
**3 Dashboard tests added**: the exact `{ include_read: false, limit: 10 }`
call shape (fails against the old call), pending + persistent rendering with
the badge and unread count, and the card hiding when nothing is pending — the
`messagesService` test mock was **extended** (`getUnreadCount`, `markAsRead`,
`acknowledge`, `updateMessage`), not weakened. Guides updated
(`07-documents-forms.md`, `00-getting-started.md` — which had also claimed
"urgent items first" for a card sorted pinned-then-newest) to describe the
needs-attention card and the pin recommendation. A follow-up review improvement
orders persistent messages ahead of newer non-persistent messages before the
10-item slice, so an ordinary pending-message backlog cannot page a standing
notice off the card. It also adds an id tie-breaker for stable pagination and
org-scopes the inbox user and author lookups as defense in depth. The follow-up
also rejects empty or invalid targeted audiences, centralizes org-scoped member
context loading across inbox/count/read/ack flows, and resolves author names
only after slicing the requested page. Acknowledgment writes are now limited to
messages that actually require acknowledgment, preserving report semantics;
both read and acknowledgment writes also require the message to be currently
live. Audience validation considers only the selected target type, so stale
irrelevant fields cannot block a legitimate target-type change; create and
audience-update paths normalize those unused lists back to `null`.
`KNOWN_LIMITATIONS.md` entry marked resolved.

### Completion gate (pass 5)

| Check                                | Result                                                                                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/`                 | ✅ 0 violations                                                                                                                                                                   |
| `black --check app/ tests/`          | ✅ 673 files unchanged                                                                                                                                                            |
| `npx tsc --noEmit` (via `typecheck`) | ✅ 0 errors                                                                                                                                                                       |
| `npx eslint .`                       | ✅ 0 errors                                                                                                                                                                       |
| backend messaging tests              | ✅ `test_messaging_service.py` + `test_message_delivery_service.py` + `test_message_history.py` **57 passed** (DB-free)                                                           |
| scheduled-task tests                 | ✅ 10 passed; 17 errors are the documented no-MySQL fixture failures (`pymysql` connect at setup), unrelated to the one-line E712 change                                          |
| frontend tests (touched areas)       | ✅ communications module + `communicationsServices` + `apiCache` — **187 passed** (13 files)                                                                                      |
| `tests/test_push_service.py`         | ⚠️ collection error in this sandbox only: optional `pywebpush`/`py_vapid` dep can't install (`http-ece` wheel build fails); pre-existing environment limitation, not a regression |

---

## Pass 4 (2026-08-09) — invariants re-verified; no code change

Pass 3 verified the module clean and swept the last E712. Pass 4 re-confirmed:

- **MSG-2 targeting validation intact** — `_validate_targeting` wired into
  `create_message` and `update_message` (3 refs); the org-scoped `_targeted_users`
  choke point still bounds audience selection to the message's own org.
- **E712-free** in both `messaging_service.py` and `message_delivery_service.py`.
- **Latent-500 clean** — `priority`/`target_type` are enum-typed in the request
  schemas (this module did the right thing before the lens existed).

Open items unchanged: **MSG-3** (test-email to a client-supplied address — an
org-admin `settings.manage` capability by design; optional rate-limit/same-domain
hardening is future dev) and the `get_inbox` in-Python pagination (a perf smell at
scale, a response-contract change orthogonal to security).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a · `test_messaging_service.py` **36 passed** (DB-free).

---

## Pass 3 (2026-08-09) — verified clean; latent-500 clean; 1 residual E712

Re-verified MSG-2 (`_validate_targeting` wired into both `create_message` and
`update_message`, service 59/195/640) and the org-scoped `_targeted_users` choke
point hold.

### Latent-500 lens (the B1 finding) — clean

`DepartmentMessage`'s enum columns are `priority` and `target_type`, and the inline
request schemas in `messages.py` already type them as `MessagePriority` /
`MessageTargetType` (with a comment: _"Typed as enums so an invalid
priority/target_type is rejected with a 422"_). No free-string→ENUM path — this
module was already doing the right thing before the lens existed.

### MSG2-1 — NIT — 1 residual `is_active == True  # noqa: E712` swept — ✅ FIXED

Pass 1 swept the 3 E712 suppressions in `messaging_service.py` but the sibling
`message_delivery_service.py:294` still carried one (`DepartmentMessage.is_active`
in the department-message delivery query); converted to `.is_(True)`. The module is
now E712-free.

### Still flagged (unchanged)

- **MSG-3** — test-email sends to a client-supplied address (org-admin capability by
  design, `settings.manage`-gated + logged); optional rate-limit/same-domain
  hardening remains future dev.
- **`get_inbox` pagination** — in-Python slice with no `total`; a perf smell at
  scale, orthogonal to security, response-contract change.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_messaging_service.py` **36 passed** (no DB needed).

---

## Pass 2 (2026-08-06) — clean-module verification, no code change

Messaging was pre-scanned in the BXC cross-cutting sweep and came back clean on
both root-cause patterns; this pass confirmed that and swept the surfaces BXC
didn't scope. Everything holds.

- **Update-bypass — clean.** `update_message` uses an explicit `allowed_fields`
  allow-list (no blind `setattr`), and the only client FKs (`target_member_ids`,
  `target_roles`) are re-validated in-org by MSG-2's `_validate_targeting`.
- **Projection read-leak — clean.** Audience targeting can't cross org
  boundaries: the single `_targeted_users` choke point loads candidates
  `WHERE organization_id == message.org`, so a foreign member id/role matches
  nobody (re-confirmed against `_is_targeted` / `_visible_message_or_none`).
- **MS2-4 — not a live defect.** `MessageResponse.author_name` is declared but the
  single-message endpoints' `_serialize_message` never fills it — however it is
  **not rendered**: only `MessagesInboxPage.tsx:152` renders `author_name`, fed by
  the inbox path whose `InboxMessage` schema **is** populated
  (`messaging_service.py:365/404`). The admin manage page (`getMessages`) doesn't
  render it. Cosmetic dead field, not a UI defect — flagged, not fixed.
  `MessageHistoryResponse` (the outbound log) exposes only `to_email`/`subject`/
  `sent_by` (a raw id), no `*_name` enrichment — nothing to populate.
- **Consent / delivery boundary (AUTH-2) — intact.** Department-message **email
  is the unconditional record-of-notice channel** (deliberately not filtered by
  `email_notifications` or consent, `message_delivery_service.py:170-171`); **SMS
  is consent-gated** via `ConsentService.granted_user_ids(SMS_NOTIFICATIONS)`
  (fails closed) + the `sms_notifications` preference (`:234-249`). Re-verified.
- **`message_history` (out of BXC scope) — clean.** Two endpoints, both
  `settings.manage`-gated; no update loops; MSG-3's test-email destination is the
  one client-supplied address, by design (unchanged).

**No code changed.** The verifications are the deliverable, same disposition as the
B5 elections / B26 public-portal clean passes.

---

## Pass 1 (2026-08-06)

**Prefix:** `MSG2` · **Iteration:** B10 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/messages.py` (445 L), `endpoints/message_history.py` (230 L),
`services/messaging_service.py` (768 L), `services/message_delivery_service.py`
**Frontend:** `modules/communications`
**Prior audit:** `docs/module-audit/messaging.md` (iteration 10) — MSG-1 fixed;
MSG-2 (targeting lists not org-validated on write, XC-1 defense-in-depth) and
MSG-3 (test-email to an arbitrary address, by design) left open, plus a
`get_inbox` pagination note.

---

## Scope

Tier B: the two open findings plus the broader lens. The security pass had already
established the crux of this module — **audience targeting cannot cross org
boundaries**, because the single delivery/stats choke point `_targeted_users`
loads candidates with `User.organization_id == message.organization_id`, so a
client-supplied foreign member id or role matches nobody. Re-verified against
`_is_targeted` and `_visible_message_or_none` (the read/ack gate): still true, not
re-derived.

## Findings

### MSG-2 — LOW — Targeting lists not org-validated on create/update (XC-1, defense-in-depth) — ✅ FIXED

`create_message` / `update_message` stored client-supplied `target_member_ids`
and `target_roles` verbatim. **Not exploitable** for cross-org delivery (the
org-scoped `_targeted_users` neutralizes foreign ids — confirmed), but it
persisted garbage/foreign ids on the row.

**Fix:** a new `_validate_targeting(org_id, target_member_ids, target_roles)`
helper rejects any supplied member id that isn't a user in the caller's org, and
any supplied role entry that isn't a role **id or name** in the org (matching
`_is_targeted`'s rename-safe semantics — `Role`/`Position.organization_id` is
`NOT NULL`, so there are no cross-org system roles to special-case). Called inside
both `create_message` and `update_message`; both already funnel a raised
`ValueError` through `safe_error_detail` → a clean 400. Only the values **supplied
in the request** are checked, so a legacy stored role name (retained for a
since-deleted role) is never re-validated on an unrelated edit.

The real UI never sends foreign ids (the compose form's role/member pickers list
only the org's own roles and members, and send role **ids**), so this is
data-hygiene hardening with no legitimate-flow impact. **5 unit tests added**
(`TestValidateTargeting`): in-org pass, foreign-member reject, role id + rename
pass, foreign-role reject, and empty lists issue no query.

### MSG-3 — LOW / informational — Test-email sends to an arbitrary client address — 🚩 NOTED (by design, unchanged)

`POST /message-history/test-email` still sends to a fully client-supplied
`to_email` using org SMTP credentials. Re-verified: gated behind
`settings.manage` / `organization.update_settings` and logged with the sender's
id — an org-admin capability by design, and the one destination in the module not
derived from an org-scoped user record. Left as-is; a rate-limit or same-domain
restriction is recorded as future development if abuse becomes a concern.

## Verified good ✅ (re-confirmed)

- MSG-1 (org name `html.escape`d in the test-email HTML) remains fixed.
- All 14 endpoints authenticated; broadcast/CRUD/stats/ack-report require
  `notifications.manage`. Every by-id path routes through
  `get_message_by_id(id, org)`; read/ack go through `_visible_message_or_none`
  (org filter + `_is_targeted`), so a member cannot ack another org's message or
  fake an ack on a message not aimed at them (acks are compliance evidence).
- Delivery is not a spam/phishing relay: `_send_email`/`_send_sms` destinations
  all come from org-scoped user records. No SSRF (no callback URLs here).

## Duplication / cleanup applied

- Removed three `DepartmentMessage.is_active == True  # noqa: E712` suppressions
  (in `get_messages`, `get_inbox`, `get_unread_count`) in favor of
  `.is_(True)` — same cleanup applied as AP-2, honoring Pitfall #10's
  "no `# noqa`" standard. Behavior-identical for a boolean column.

## Dead code

None. Model attributes all verified; no TODO/FIXME.

## Documentation

`docs/module-audit/messaging.md` updated: MSG-2 resolved, MSG-3 status clarified.

## Future development

1. **`get_inbox` pagination** — still slices `skip:skip+limit` in Python after
   building the full enriched list and returns no total (a perf smell noted in
   the prior audit). It walks every active message for the org and filters in
   Python; fine at department scale, but a DB-level targeting filter + count
   would scale better. Not changed — it's orthogonal to the security work and
   would alter the response contract (no `total` today).
2. **MSG-3 test-email hardening** — optional rate-limit / same-domain restriction.
3. **`_targeted_users` in-Python filter** — same "bounded by org size" pattern;
   acceptable for this admin-only path, noted for consistency.

## Completion gate

| Check                     | Result                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `flake8` (service + test) | ✅ 0 violations                                                                                                    |
| `black --check`           | ✅ unchanged                                                                                                       |
| `tsc --noEmit`            | ✅ n/a — no frontend change                                                                                        |
| `eslint`                  | ✅ n/a — no frontend change                                                                                        |
| backend tests             | ✅ `test_messaging_service.py` **36 passed** (was 31; +5 new `TestValidateTargeting`). No DB needed for this file. |
