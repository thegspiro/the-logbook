# Application Review — Notifications (Tier B)

**Prefix:** `NOTIF2` · **Iteration:** B11 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-08 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-15 (pass 5), 2026-11-26 (pass 6), 2026-12-01 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — delta senders, the endpoint sweep and pass 8's open list: 1 fixed, 0 flagged

### Scope

- **Delta since pass 8 (ec1c5d244).** The notifications module itself did not
  change. Re-verified the two security-review pass 18 commits, then read every
  sender added or changed since then that writes the bell, a push, or a
  notification-log email row:
  - the monthly training emails (`monthly_training_emails.py`, new);
  - the donor-names-waiting notice in `grant_reminder_notifications.py`;
  - the per-event and per-shift commits in `scheduled_tasks.py`
    (1d9ac67f7);
  - the outreach-sheet shift reminders that skip volunteers the event
    already reminded (`_reminded_by_event`).

  No file gained or lost a call to `NotificationRuleResolver`,
  `resolve_sms_recipients`, `SmsAlert`, `log_notification` or the push
  senders since ec1c5d244.

- **Every notifications endpoint**, all 20 routes in `notifications.py`: the
  rules, the send log, the inbox and bell, the summary, push config, subscribe
  and unsubscribe. Also the places that write notification preferences and
  CC lists: `PATCH /users/{id}/contact-info`, the scheduling widget
  preferences and `PATCH /organization/settings`.
- **Pass 8's open list**, and NOTIF2-37 and NOTIF2-38 re-verified.

### Fixed

#### NOTIF2-39 — LOW — The CC box lost focus each time an address was saved — ✅ FIXED

Each scheduling section's fieldset is disabled while it saves (NOTIF2-28). A
browser moves focus from a control that becomes disabled to the page, so an
officer adding several CC addresses had to click back into the box after each
one. `CcEmailInput` (`SchedulingNotificationsPanel.tsx`) now gives the box its
focus back when the save ends. It does so only when:

- an add or remove that this box made started the save (a refused address
  starts none, so it cannot pull focus on a later, unrelated save); and
- focus was lost to the page, so it never takes focus from a control the
  officer has moved to.

Tests (`SchedulingNotificationsPanel.test.tsx`, CC addresses):

- "gives the box its focus back once the address is saved" was red before the
  fix.
- "leaves focus alone when a save the box did not start finishes" went red
  when the fix armed the refocus on a refused add.

### Flagged

None new.

- **NOTIF2-37 — still open.** `run_due_expirations` and
  `run_due_recert_resets` (`training_program_service.py`) still select
  enrollments without the member's status.
- **NOTIF2-38 — resolved upstream, not by this pass.** 1d9ac67f7 (2026-12-06)
  commits each shift's summary stamps before the next shift. The same commit
  did the same per event for NOTIF2-27 and per shift for post-shift validation.
  `test_scheduled_reminder_delivery.py` covers all three. Both entries in
  `docs/KNOWN_LIMITATIONS.md` now say so. The at-least-once residue (a crash
  between a send and its commit) is recorded in that file's existing entry
  "Scheduled reminder delivery is not atomic with its database stamp".

### Open (LOW)

- A departed member still receives one enrollment-expired bell notice. Not
  fixed: whether it goes is part of NOTIF2-37's decision, since skipping
  departed members in that run would also stop their enrollments expiring.

### Verified

- **Security review pass 18 holds.**
  - `push_dispatch.py`'s worker logs the user id and the exception's type
    only (stdlib `%s` formatting, one pass).
  - `POST /email-templates/schedule` refuses CC or BCC on a never-copied
    template, judged by the type `template_id` actually resolves to within
    the organization (bbbf87e6d).
  - `PATCH /scheduled/{id}` cannot change the copy list.
- **Monthly training emails.**
  - Email only (#18).
  - The graded members and the officer and chief recipients are current
    members (`grade_org_members` and `current_holder_ids` filter
    `ACTIVE_ACCOUNT_STATUSES`).
  - Every query is org-scoped.
  - At most once per recipient, kind and period: the claim row is committed
    before the send, and `uq_monthly_training_email_send` catches two runs
    racing (#36).
  - Logs carry the kind, the member id and the exception type (#33).
- **Donor names waiting.**
  - Email only, and the log row is an email-channel row the bell never lists.
  - A name is stored only as an HMAC keyed with the server's secret, so the
    send log does not reveal it.
  - A repeat run sends nothing new: the sent-log is keyed per member and gift.
- **Rules.** `ENFORCED_TRIGGERS` is still honest: each of its five triggers
  has a reader (event reminders, cert alerts, suggestions, equipment requests,
  screening reminders).
- **Endpoints.**
  - Rules: every route carries `notifications.view` or `.manage`, and every
    by-id read or write filters `organization_id`. The create and update
    schemas carry no foreign key a client could point at another
    organization (14c).
  - Inbox, bell and pin routes: always filtered to the caller's own
    `recipient_id` and organization, and to the in-app channel.
  - `/logs/{id}/read`: `notifications.manage`. The org-wide `/logs` scope also
    requires `.manage`.
  - Push subscribe takes no id from the client. Unsubscribe filters on the
    endpoint hash, the organization and the caller.
  - The preference writes merge into a deep copy. A colleague's preferences
    need `members.manage`, and the row is resolved in-org.
- **Outreach reminders.** `_reminded_by_event` reads only this organization's
  event-reminder rows for the sheet's own volunteers.

### Completion gate

- Backend
  `pytest -k "notification or push or scheduled_reminder_delivery or monthly_training_email or grant_reminder"`
  (`DB_NAME=intranet_test`): 556 passed, 1 skipped (py_vapid not installed).
  No backend file changed, so flake8, black and isort had nothing to check.
- Frontend Vitest (scheduling, notifications module, `NotificationsPage`,
  `useEmailListInput`): 44 files, 546 tests passed.
- `npm run typecheck`, `npm run typecheck:tests` and
  `eslint src --max-warnings 0`: clean. Prettier on the changed files: clean.
- `npm run build`: clean. Initial-bundle check: 404.5 KB of a 407.0 KB budget.

## Pass 8 (2026-12-05) — in-flight saves, screen-reader state, erasure and bulk writes: 9 fixed, 2 flagged

### Scope

Pass 8 re-read the notifications module end to end, frontend and backend:
the admin notifications page, the scheduling notifications panel, the member
inbox and its send log, the admin service types, the erasure and anonymization
paths, the struggling-member alert, and the mark-all-read endpoints. Every
finding was re-checked against the code before it was recorded, and each fix
has a test that was seen red on the unfixed code before the fix was applied.

### Fixed

#### NOTIF2-28 — MED-LOW — A scheduling notification section could be edited while it saved — ✅ FIXED

`SchedulingNotificationsPanel` left every control live during a save, so a
second change made mid-save was sent with the first section's stale state and
one of the two writes was lost. Each section is now a `<fieldset>` disabled
while that section saves.

#### NOTIF2-29 — MED-LOW — Toggling a rule twice quickly sent two writes and miscounted — ✅ FIXED

`NotificationsPage` did not track an in-flight rule toggle, so a double tap
sent two opposite writes and the active-rule count moved twice. In-flight
toggles are held in a `Set`, a second tap on the same rule is ignored, and the
count change is worked out from the server's `updated.enabled` rather than from
the request.

#### NOTIF2-30 — LOW — A pin could be sent twice — ✅ FIXED

The pin action had no in-flight guard. A `pinningIds` ref now drops a repeat
request for a notification already being pinned.

#### NOTIF2-31 — LOW — State shown only by colour or styling — ✅ FIXED

- An unread card was marked only by its styling; it now carries an sr-only
  "Unread".
- The send log showed delivery by icon alone; it now reads "Delivered" or
  "Not delivered: <error>" to a screen reader.
- The role filter buttons carry `aria-pressed` and `type="button"`.

#### NOTIF2-32 — LOW — Nullable API fields typed as always present — ✅ FIXED

`adminServices.ts` typed fields the backend sends as `null` (optional ids,
timestamps, error text) as plain strings. They are now `| null`; three
formatting helpers accept `null`, and the fixtures in eleven test files were
updated to match the real wire shape.

#### NOTIF2-33 — LOW — Erasure could write a subject longer than its column — ✅ FIXED

`notification_erasure.py` built the replacement subject without bounding it, so
a long prefix overflowed the column under strict `sql_mode`. It is truncated to
`_SUBJECT_LENGTH`.

#### NOTIF2-34 — LOW — The struggling-member alert named a requirement by its id — ✅ FIXED

The alert text read "Requirement <uuid> has had no progress update". It now
reads "Requirement 'Name' has had no progress update in N days", or "A
requirement …" when the name cannot be resolved.

#### NOTIF2-35 — LOW — Mark-all-read loaded and saved every row — ✅ FIXED

`mark_all_user_notifications_read` and `mark_all_logs_read` loaded each unread
row and set it in Python. Both are now single bulk `UPDATE`s, scoped exactly as
before. Test: `test_notification_mark_all_read_bulk.py`.

#### NOTIF2-36 — MED-LOW — Anonymizing a member left their push subscriptions — ✅ FIXED

`member_anonymization_service.py` cleared the member's record but kept their
`PushSubscription` rows, so a device endpoint still identified the anonymized
member and could still be sent to. The rows are deleted and counted in
`push_subscriptions_deleted`.

### Flagged

- **NOTIF2-37 — departed members' recertification resets.** See
  `docs/KNOWN_LIMITATIONS.md`.
- **NOTIF2-38 — end-of-shift summary re-sends.** See
  `docs/KNOWN_LIMITATIONS.md`; decide with NOTIF2-27.

### Open (LOW)

- A departed member receives one enrollment-expired bell notice. The run is
  daily, so it is a single notice; NOTIF2-37 decides whether it should go at
  all.
- The CC box loses focus while its section saves, a side effect of the
  NOTIF2-28 fieldset.

### Verified

- Every endpoint in the module keeps its permission gate and org scoping.
- The bulk updates filter the same user and organization the per-row code did.
- Anonymization's returned counts are internal; the endpoint reads named keys
  only, so the new key changes no response.

### Gate

- Backend `pytest -k "notification or erasure or anonymi or struggling or push"`:
  567 passed, 1 skipped (py_vapid not installed).
- `flake8` (with flake8-pytest-style) and `black --check` on changed files:
  clean.
- Frontend Vitest for the module: 76 files, 772 tests passed.
- `npm run typecheck`, `npm run typecheck:tests`, `eslint src --max-warnings 0`,
  `npm run build` and the initial-bundle check: clean.

## Pass 7 (2026-12-01) — the remaining senders, the bell's own transaction, and pass 6's open list: 9 fixed, 2 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the `log_notification` callers and the direct `NotificationLog` writers, for
  recipient status, links and org scoping;
- whether medical, waiver and skills senders put sensitive text in a push;
- the storefront's notification settings.

It also re-checked every item on pass 6's open list:

- **Push to deactivated members: already fixed.** `send_to_user` now joins
  `User` and filters `is_active`, which covers every sender.
- **Every due reminder interval sent at once: already fixed.** Only the first
  due interval is sent.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed

#### NOTIF2-17 — MED-LOW — A failed bell insert threw away the caller's work — ✅ FIXED

`log_notification` committed the caller's session, and on any error rolled the
whole session back. Senders call it mid-request while the session still holds
their own work:

- skills-test completion and voiding, and event updates, write their audit row
  and then notify, so a failed bell insert lost the audit row;
- the rollback also expired the saved event, so the event-change email sent
  next read an expired object and failed. The email is the channel of record.

The insert now runs in a SAVEPOINT, so a failure discards only the bell row.
Test: `test_log_notification_savepoint.py` (real database).

#### NOTIF2-18 — MED-LOW — Event cancellation, postponement and change notices reached departed members — ✅ FIXED

NOTIF2-11 closed this gap for reminders. These three paths built their bell
and email lists from the RSVPs, and leaving never removes an RSVP. The email
query filtered `deleted_at` only, so a retired member who had RSVP'd kept
getting "Event Cancelled" at their personal address.

- The email recipients are now current members only (pitfall #32).
- The bell list goes through a new `EventService.current_member_ids`.

Tests: `test_event_change_emails_integration.py` → "a member who has left is
not emailed" and "the bell list keeps current members only".

#### NOTIF2-19 — MED-LOW — Training alerts reached departed officers, and were about departed members — ✅ FIXED

- `_get_training_officers` said "active users" but had no status filter, so a
  retired training officer kept getting "falling behind" alerts. The same
  roster sends "Enrollment expired".
- The struggling scan and the deadline sweep read ACTIVE enrollments without
  the member's status. A departed member kept getting deadline warnings every
  5 days, and officers were alerted about them.

All three reads now take current members only. Tests:
`test_struggling_alerts.py::TestDepartedMembers`.

#### NOTIF2-20 — LOW — The struggling-member officer alert opened Not Found — ✅ FIXED

It linked to `/training/programs/{id}/enrollments`, which is not a page. It
now uses `?tab=enrollments`, as its sibling senders do. Test:
`test_struggling_alerts.py::TestOfficerAlertLink`.

#### NOTIF2-21 — LOW — The event-request coordinator was looked up by id alone — ✅ FIXED

A coordinator who had left kept receiving new public requests, with the
requester's contact details. The lookup is now scoped to the department
(pitfall #14) and to current members. Test:
`test_event_request_assignee_lookup.py`. Its red run was an import error,
because the lookup moved into the new `_load_current_assignee`.

#### NOTIF2-23 — LOW — A failed inbox load read "You're all caught up" — ✅ FIXED

The catch was empty, so a failed fetch showed the empty state beside an unread
badge. The inbox now says it could not be loaded, with Try again. Test:
`NotificationsPage.inboxPaging.test.tsx` → "says the inbox could not be loaded
instead of that the member is caught up".

#### NOTIF2-24 — LOW — The inbox could show the wrong filter's page — ✅ FIXED

The fetch and Load more had no stale-response guard. Toggling Show read twice
let the older answer land last, and a Load more in flight across a toggle
appended the old filter's rows. Both now use a request counter. Test: "shows
the page for the filter chosen last, whatever answers first".

#### NOTIF2-25 — LOW — The unread badge survived sign-out — ✅ FIXED

`endSessionLocally` reset the caches but not the badge, so on a shared station
device the next member saw the previous one's count until their first poll
answered, and kept seeing it if that poll failed. Test: `authStore.test.ts` →
"drops the unread badge, which belongs to the member signing out".

#### NOTIF2-26 — LOW — The scheduling notifications panel saved defaults after a failed load — ✅ FIXED

The catch treated a failed read as "settings may not exist yet" and showed the
defaults as live controls. One click saved a whole section of them over what
was stored. The panel now says the load failed, with Try again, and offers no
controls. Tests: `SchedulingNotificationsPanel.test.tsx` → "offers no control
to save when the settings failed to load" and "loads the settings again from
Try again".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **NOTIF2-22 —** Skills-test outcomes appear in the push text on the lock
  screen.
- **NOTIF2-27 —** One failing event rolls back the organization's reminder
  stamps after their emails went out, so the next run re-emails everyone. This
  was open from pass 6.

### Open (LOW, not fixed this pass)

- Quick successive clicks in the scheduling panel can drop an earlier change:
  each save builds on state that updates only after the request returns.
- Overlapping rule toggles re-enable the first switch, and the summary count
  moves twice.
- Unread cards and send-log status are shown by colour and icon only.
- The stalled-requirement alert shows the requirement's id instead of its name.
- Not confirmed: the weekly enrollment-expiry sweep and the recert reset read
  enrollments without the member's status, so a departed member's notices may
  repeat each cycle.

### Verified good ✅

- **Endpoints:**
  - every `/my/*` read, mark and pin filters org, recipient and in-app;
  - admin mark-read needs `notifications.manage`;
  - pagination is capped, and a bad cursor answers 400.
- **Storefront:** every setting has a reader (#19), and recipients use the
  current-member statuses (#32).
- **Waivers:** the bell leaves out the reason and category; screening reminders
  are email only.
- **Recipients already filtered:** milestones, event notifications, grant and
  finance reminders, guest headcount, outreach feedback.
- **Links:** every other literal `action_url` matches a frontend route.
- **Frontend:**
  - response casing matches the snake_case schemas;
  - buttons are gated as the backend gates them;
  - the rule dialog has an inert scrim (#31) and a reachable height (#21);
  - delete goes through `useConfirm`.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "notification or event or struggling or training_program or
log_call or push or cert_alert or skills"`: 3,339 passed, 1 skipped
    (`pywebpush`). The run used `-n 3`; the 11 tests that failed there all pass
    serially. Migration downgrade tests run DDL against the one shared local
    database, and the implicit commit drops other workers' savepoints.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest run` on the notifications pages, the auth store and the scheduling
    panel: 143 passed in 15 files, and the scheduling module with the tab tests that render the panel, 489 passed in 34 files.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — the senders' own delivery logic, and the bell and settings screens: 4 fixed, 5 flagged

### Scope, stated plainly

Pass 5 checked that each enforced trigger's sender calls the rule resolver.
This pass read the senders' own delivery logic:

- certification alerts;
- event reminders;
- screening reminders;
- equipment requests;
- suggestions;
- push delivery.

It also read the bell and inbox, unread counts, mark-read, notification preferences and push opt-in on the frontend. The backend findings were reproduced first against the real database. Every fix has a test that failed on the unfixed code.

**Not read:**

- most of the 20 `log_notification` callers and the 55 direct `NotificationLog` writers;
- whether medical, waiver or skills senders put PHI in push titles;
- `NotificationStack` internals;
- the storefront's notification settings.

### Fixed

**NOTIF2-8 — MED — Certification-expiry alerts opened the Not Found page — ✅ FIXED**

- The in-app alert and the escalation linked to `/training/records?user_id=…`, which is an API path, not a page. The expiry email's renewal link did the same.
- "View Training" on the alert most likely to matter opened Not Found.
- All three now point at the member's own training page.

**NOTIF2-9 — MED — A failed preferences load let Save overwrite the member's choices — ✅ FIXED**

- `UserSettingsPage` kept both switches on after a failed read, and Save sent them.
- So a member who had muted texts, and still holds SMS consent, started receiving texts again.
- A failed load now says so and Save is disabled.

**NOTIF2-10 — MED-LOW — Certification alerts went to departed members — ✅ FIXED**

- The member was looked up by id with no status filter. A retired or inactive member kept getting every tier's email and in-app alert, pushed to their phone, and officers were copied.
- Alerts now go to current members only, probationary included (pitfall #32).

**NOTIF2-11 — MED-LOW — "Going" event reminders reached departed members — ✅ FIXED**

- The RSVP'd members were loaded with no active filter, unlike the "all" audience, and leaving never removes an RSVP.
- They are now filtered the way the "all" audience is.

### Flagged for the owner (in `docs/KNOWN_LIMITATIONS.md`)

- **NOTIF2-12 (MED) — An expired-certification escalation repeats daily while email cannot be sent.**
  - The escalation is stamped only when an email goes out. With email off or failing, the member and every escalation officer get a new "EXPIRED Certification" alert, and push, every day.
  - Decide whether the in-app escalation is stamped on its own, and whether a failed email is retried.
- **NOTIF2-13 (MED) — Certification alerts ignore renewals.**
  - Each record is judged alone. A renewed certificate's old record still escalates "EXPIRED … may need to be taken out of service" to the chief, and an early renewal still gets the 30-day warning.
  - The compliance screens already treat a renewal as replacing the old certificate (pitfall #29).
  - Decide how two records are matched as the same certificate.
- **NOTIF2-14 (LOW) — Web push covers a minority of in-app notifications.**
  - Only `log_notification` and two senders push. The 55 direct inserts do not, including event reminders, scheduling, elections, waivers and training submissions.
  - The settings copy implies full coverage.
- **NOTIF2-15 (LOW) — "Pinned ones stay at the top" is true only on the first page.**
  - The server orders by time, and the client sorts what it has loaded.
- **NOTIF2-16 (LOW) — Push survives sign-out.**
  - It is released only when a different member signs in, so a shared station device can show the previous member's alerts in between. This is deliberate in the code; the owner should confirm it.

### Open (not flagged)

- **LOW-MED — Pushes still reach deactivated members' devices.** `send_to_user` never checks the member is active, and nothing removes their subscriptions. The fix is a join, but the push tests do not run without the optional `pywebpush` dependency, so it was not made untested.
- **LOW — Event reminders:**
  - Every due interval is sent at once (an event created three hours ahead sends "starts in 2 hours" twice).
  - One failing event rolls back the organization's stamps after their emails went out, so the whole organization is re-emailed every 30 minutes.
- **LOW — `log_notification` commits or rolls back the caller's session.** A rollback there throws away a cert tier stamp, so the alert repeats the next day.
- **LOW — Frontend:**
  - A failed inbox fetch reads "You're all caught up" beside an unread badge.
  - The scheduling notifications panel saves defaults over a section after a failed load.
  - The inbox list does not refresh while the badge moves, and its filter toggle and load-more can land stale pages.
  - The unread count is not reset on sign-out.
  - Unread cards and send-log status are shown by colour and icon only.

### Mechanical checks

- **Route gating:** 20 routes.
  - 3 `notifications.view` and 5 `notifications.manage`.
  - 12 scoped to the caller by sign-in: their own inbox, counts, marks, pins and push subscription.
  - The organization-wide log and its read-all check `notifications.manage` in `_resolve_log_scope`.
- **Senders:**
  - Email-first holds (pitfall #18): no SMS outside `resolve_sms_targets`.
  - A disabled rule stops all five enforced senders.
  - Absent rules keep the built-in defaults (pitfall #19).

### Completion gate (pass 6)

| Check                                                | Result                                                   |
| ---------------------------------------------------- | -------------------------------------------------------- |
| cert-alert, event-reminder, notification, task tests | ✅ **561 passed**, 1 skipped (optional `pywebpush`)      |
| new tests                                            | ✅ 3 backend (2 real database), 1 frontend; failed first |
| `flake8` / `black` / `isort` (changed files)         | ✅ clean                                                 |
| mypy ratchet                                         | ✅ 0 errors, matching the baseline                       |
| `UserSettingsPage` tests                             | ✅ 52 passed                                             |
| `npm run typecheck` / `npm run lint`                 | ✅ 0 errors / 0 warnings                                 |

---

## Pass 5 (2026-10-15) — a rule's `enabled` could be cleared to NULL, breaking its own listing (1 fixed, 1 noqa removed, 2 noted)

Lens for this pass: the update-payload discipline the B4–B9 passes applied
(`exclude_unset`, `apply_updates`, an explicit `null`), driven through the real
handler, plus CLAUDE.md #19 (does anything store a setting nothing reads) and an
AST dead-code scan that counts `tests/` as a reference source. The module here is
smaller than most of the rotation — 20 routes, a 660-line service, a 142-line rule
resolver, 169 lines of channel gating — and this pass read all of the rule path and
the log-scope routes.

### NOTIF2-5 — LOW/MED — `PATCH /rules/{id}` with `{"enabled": null}` stored NULL, then returned 500 — ✅ FIXED

`NotificationRuleUpdate.enabled` is `Optional[bool]`, the handler dumps with
`exclude_unset`, and the column is nullable (`Mapped[Optional[bool]]`), so
`apply_updates` — which refuses a null only against a NOT NULL column — wrote it.
The commit succeeded; building the response then failed, because
`NotificationRuleResponse.enabled` is a plain `bool`. Two things follow from a row
left with `enabled = NULL`:

- **every later `GET /rules` that includes it fails the same way**, so one bad
  PATCH takes the organization's rules screen down until the row is repaired in
  the database (the same shape as DOC-20 in the documents module, where a nullable
  column sat behind a non-Optional response field);
- the resolver reads `if rule.enabled` as false, so the notification that rule
  governs is silently **off**.

**Reproduced before fixing**, through the real handler against the real schema: the
PATCH was a 500, and a `GET /rules` issued right after it was a 500 too (2 of 9 new
cases failed on the unmodified schema; the other seven passed — `name`, `trigger`,
`category`, `channel` already come back 400, and `description` / `config` still
clear). Fixed in the request schema, not the handler: a `field_validator("enabled")`
on `NotificationRuleUpdate` answers 422 for an explicit null and does nothing when
the key is omitted. Reachability is low — the UI toggles through
`POST /rules/{id}/toggle`, which sends a real boolean — so it needs a direct API
client; the cost of one was an org-wide screen failure.

### NOTIF2-6 — LOW — the rules screen can create and toggle a rule, but not edit or delete one — ✅ FIXED 2026-10-25

Owner chose option 1 with a warning: Edit and Delete on each rule, and the delete
confirmation says when removing it switches the trigger on or off
(`NotificationsPage.ruleEdit.test.tsx`). Original finding below.

`NotificationsPage` calls `getRules`, `createRule` and `toggleRule`.
`updateRule`, `deleteRule` and `getRule` exist in `communicationsServices.ts` and the
endpoints behind them are live, but nothing in the app calls them, so a rule made
with the wrong trigger can only be switched off. Because the resolver keeps a
notification on if **any** rule for it is enabled, "off" is a per-rule state the
admin has to remember to apply to every stray one. Not a defect in what is shipped
and not mine to design — mirrored to `docs/KNOWN_LIMITATIONS.md` (NOTIF2-6) with the
two options. The unused client wrappers are left in place for that reason.

### NOTIF2-7 — INFO — a `# noqa: F401` re-export that nothing imported — ✅ REMOVED

`services/notification_rules.py` re-exported `ENFORCED_TRIGGERS` and `is_enforced`
under `# noqa: F401  (re-exported for callers)`. No file imports either name from
that path (the tests import them from `app.models.notification`, where they live),
and pitfall #10 allows the narrow `# noqa: F401` for an `__init__.py` re-export, not
this. Removed the two names and the suppression; the module docstring now points at
the real home of `ENFORCED_TRIGGERS`.

### Observation, not changed — redundant `# noqa: E712 / E711` repo-wide

The same scan of `# noqa` comments found **67 `# noqa: E712` and 6 `# noqa: E711`**
in `backend/app`, 16 of them in `scheduled_tasks.py` (the notification senders).
`backend/.flake8` ignores E711 and E712 globally ("required by SQLAlchemy
filters"), so every one is a no-op: harmless, but it is exactly the suppression
pattern CLAUDE.md asks not to add, and earlier passes swept other files of it. Left
alone here because deleting 73 comments across a dozen unrelated modules is its own
mechanical change set and belongs in its own PR. (Also seen, not touched: four
`# noqa: F821` on string `httpx.Response` annotations in `salesforce_service.py`,
which a `TYPE_CHECKING` import would settle.)

### Verified good ✅ (this pass)

- **`#19` holds.** `ENFORCED_TRIGGERS` has four triggers (event reminder, training
  expiry, suggestion submitted, equipment request update); each has a caller of
  `NotificationRuleResolver` (`scheduled_tasks`, `cert_alert_service`,
  `suggestions`, `equipment_request_notifications`), the response reports
  `enforced` per rule, and the create form fixes `channel` to `in_app` and derives
  `category` from the trigger, so no stored-but-inert control is offered. An
  absent rule means on.
- **Log scope.** `GET /logs` and `POST /logs/read-all` default to the caller's own
  rows and require `notifications.manage` for `scope=organization`; the per-log
  admin read needs `notifications.manage`; every `/my/*` route filters
  `recipient_id`. A malformed pagination cursor is a 400, not a silent first page.
- **`resolve_sms_recipients`** is called only by tests. That is by design: it is the
  documented number-only wrapper over `resolve_sms_targets`, which the production
  send path uses precisely because a bare number cannot be matched back to a member
  when two share a handset. Kept.
- `/notifications` log and `/my` routes are in `UNCACHEABLE_PREFIXES`.
- Related suites: 607 backend tests (notification, push, SMS, message delivery,
  consent, org-scoping ratchet, CSV, LIKE) pass.

### Not read (scope, stated plainly)

The Web Push send path and its SSRF controls were covered by passes 2–4 and were not
re-read; the bell / inbox rendering in `NotificationsPage.tsx` was read only at its
rule and log calls. The individual senders behind the four enforced triggers were
checked for a resolver call, not for their own delivery logic.

### Completion gate (pass 5)

| Check                                                                                              | Result                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/`                                                                               | ✅ exit 0, no output                                                                                                     |
| `black --check app/ tests/`                                                                        | ✅ 1726 files unchanged                                                                                                  |
| `isort --check-only` (changed files)                                                               | ✅ clean                                                                                                                 |
| new backend file, mutation-checked                                                                 | ✅ 9 pass with the fix; **2 fail with the schema validator stashed** (`enabled` null → 500; the follow-up listing → 500) |
| marker routing                                                                                     | ✅ `-m "not integration and not slow and not docker"` selects 0 of 9; `-m integration` selects 9                         |
| backend tests (notification, push, SMS, message delivery, consent, org-scoping ratchet, CSV, LIKE) | ✅ **607 passed, 1 skipped** (optional `pywebpush`)                                                                      |
| `check_route_permissions.py --strict`                                                              | ✅ 0 errors, 0 warnings (no route added or removed)                                                                      |
| frontend                                                                                           | n/a — no frontend file changed, so `tsc` / `eslint` / `vitest` were not re-run                                           |

---

## Pass 4 (2026-08-09) — NOTIF2-3 DNS-rebinding residual closed at send time

The one substantive standing item on this module was the DNS-rebinding residual
on Web Push. Pass 4 closes it — in the place pass 3 identified as the right one
(send time, not subscribe time), which is also why it no longer collides with the
test harness pass 3 flagged as the blocker.

### NOTIF2-3 (residual) — MED — Public push host re-pointed at an internal IP after subscribe — ✅ FIXED

**What:** `validate_push_endpoint` blocks IP-literal / localhost / `.internal`
hosts at subscribe time, but a **public hostname that resolves to a private IP**
(DNS rebinding) slipped through — and `PushService._send_one` later hands the
stored endpoint to `webpush`, which POSTs to it. So a member could register a
public host, flip its DNS to `169.254.169.254` / `127.0.0.1` / an intranet host,
and turn each push to themselves into a blind SSRF.

**Why it stayed flagged until now:** pass 3 recorded that adding real DNS
resolution _at subscribe time_ would break the delivery integration tests (they
call `service.subscribe` directly with a `127.0.0.1` endpoint) and the 17
endpoint-validation unit tests (non-resolving fake hosts). The insight this pass:
the rebinding window is _between subscribe and send_, so the correct guard is at
**send time**, which sidesteps the subscribe-time harness entirely.

**Fix:** `_send_one` now calls the shared `assert_outbound_url_safe(endpoint)`
(the same send-time re-resolution the Slack/Discord/Teams/webhook integrations
use) immediately before `webpush`, and `send_to_user` gained an `except ValueError`
that **skips** an endpoint that now resolves non-public (logs a warning, keeps the
row — a transient mis-resolution shouldn't permanently drop a device). The check
runs inside the `asyncio.to_thread` worker, so the blocking `getaddrinfo` stays
off the event loop. It is **gated to `ENVIRONMENT in ("production", "staging")`**,
so the loopback push emulator the wire-format tests (and local dev) point at still
works — mirroring the `http`-in-development allowance already baked into the URL
validator. In prod/staging the rebinding window shrinks to the resolve→connect
interval, the same guarantee the outbound integrations already have. The
subscribe-time `validate_push_endpoint` (IP-literals/localhost/`.internal`) still
runs in **all** environments, so the obvious-internal endpoints are blocked
everywhere regardless.

**4 DB-free tests added** (`test_push_rebinding_guard.py`): production blocks a
private-resolving endpoint (webpush never called) and allows a public one; staging
also guards; development skips the guard so a loopback endpoint still dispatches.

### Still flagged (unchanged)

- Unused frontend `markLogRead` (frontend-shared cleanup); `get_logs` pagination
  (build-query-then-subquery-count, fine at scale).

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · `test_push_rebinding_guard.py` **4 passed** +
`test_push_endpoint_validation.py` **17 passed** (all DB-free). The push
wire-format `TestSend` tests are DB-backed (`db_session`) and unaffected — they run
under the default `development` env, where the new guard is intentionally skipped.

---

## Pass 3 (2026-08-09) — latent-500 on rule enums; push SSRF re-verified

Re-verified NOTIF2-3 (`validate_push_endpoint` at the API boundary, `push_service.py`

- `notifications.py:380`) and the push scoping/fail-safe delivery hold. The B1
  latent-500 lens surfaced a genuine recurrence on the rule schemas.

### NOTIF2-4 — LOW/MED — Rule `trigger`/`category`/`channel` 500 on a bad value — ✅ FIXED

**What:** `trigger`, `category`, and `channel` on `NotificationRuleCreate`/`Update`
were typed as free `str` but map to **strict MySQL ENUM** columns
(`NotificationTrigger` / `NotificationCategory` / `NotificationChannel`), and are
stored **raw** — `create_rule` via `**rule_data`, `update_rule` via its `setattr`
loop. So an out-of-set value passed Pydantic, reached MySQL, and 500'd. The B1 class
(pass 1's "mass-assignment not reachable" note confirmed these fields flow straight
into the row, which is exactly the raw-insert path).

**Fix:** `@field_validator`s on all three fields on both request classes, each
deriving its value set from the model enum, lowercase-normalizing and rejecting
unknowns → 422. Request-only, so `NotificationRuleResponse` (built from the ORM enum)
is untouched; the rule editor sends only valid values. **7 tests added.**

### NOTIF2-3 residual (DNS rebinding) — 🚩 STILL FLAGGED (deliberately)

The push-endpoint validator blocks IP-literal/localhost/private-suffix hosts at
subscribe time, but a public hostname that _resolves_ to a private IP still isn't
caught. A shared `assert_outbound_url_safe` (with `_assert_hostname_resolves_public`)
exists in `app/utils/url_validator.py` and would close it — **but** pass 2 put the
validator at the API boundary precisely because the delivery integration tests call
`service.subscribe` directly with a `127.0.0.1` endpoint, and the 17 endpoint-validation
unit tests use non-resolving fake hosts. Adding real DNS resolution (subscribe-time
vs the send-time rebinding window, plus the test-harness interaction) is a careful
change, not a batch drive-by; kept as the recorded hardening follow-up.

### Still flagged (unchanged)

- Unused frontend `markLogRead` (frontend-shared cleanup); `get_logs` pagination
  (build-query-then-subquery-count pattern, fine at scale).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · new rule-enum tests **7 passed** + notification-service
tests pass (DB-free).

---

## Pass 2 (2026-08-08, against freshly-merged main)

Run after merging 144 commits of `main`, which brought **new notification code**
this pass had to review: a parallel session's NOTIF-2 fix (`a604016`, same as
pass 1 — converged), the BXC `rule_name` `lazy="joined"` fix (now merged), and —
the substantive new surface — a **Web Push feature** (`ccea8c0`: `push_service.py`,
`PushSubscription` model, `/push/*` endpoints, a migration, a frontend hook).

Re-verified the standing fixes hold on the merged tree: `rule_name`/`recipient_name`
relationships are both `lazy="joined"` (no `MissingGreenlet`), all six mutating
methods route errors through `safe_error_detail`, and `update_rule`'s
`NotificationRuleUpdate` still exposes no FK (BXC update-bypass clean). Then
reviewed the new push code.

### NOTIF2-3 — MED — Web Push endpoint URL unvalidated → blind SSRF — ✅ FIXED

`POST /push/subscribe` (`get_current_user` — any member) accepts a
`PushSubscriptionCreate.endpoint` that is a **bare string** (`Field(max_length=2048)`,
no URL/host check), stores it, and `PushService._send_one` later hands it to
`webpush`, which **POSTs to that URL** whenever the user is notified. So an
authenticated member could register `endpoint=https://169.254.169.254/…` (cloud
metadata), `https://127.0.0.1:<port>/…`, or an intranet host, and turn every push
to themselves into a server-side request to an internal target — a **blind SSRF**
(the response isn't returned, but the request fires). New code, merged without a
security pass on this surface.

**Fix:** a `validate_push_endpoint` helper rejects anything a real browser push
service never is — non-HTTPS scheme, an **IP-literal host** (v4/v6, so 169.254.x /
127.x / 10.x / ::1 and even bare public IPs), `localhost`, and `.localhost` /
`.local` / `.internal` suffixes — raising `ValueError → 400`. Called at the **API
boundary** (`subscribe_to_push`), where the untrusted value enters, not inside
`service.subscribe` (which the delivery integration tests call directly with a
`127.0.0.1` test-server endpoint — validating there would have broken the harness
that verifies real push send). Legitimate endpoints (always HTTPS on a public DNS
host) pass unchanged. 17 unit tests added (`test_push_endpoint_validation.py`,
DB-free so they run in the unit job). **Residual flagged:** a public hostname that
_resolves_ to a private IP (DNS rebinding) isn't caught without a resolve-time IP
check — recorded as a hardening follow-up.

### Web push — verified good ✅

- **Subscribe/unsubscribe scoping:** `send_to_user` selects `WHERE organization_id
AND user_id` (a member's pushes go only to their own devices); `unsubscribe` is
  org-scoped so a known endpoint can't be deleted cross-tenant. `subscribe`
  re-points an existing endpoint_hash to the current user (device-handoff design,
  documented) — the endpoint is a browser secret so this isn't a takeover vector.
- **Delivery is fail-safe:** `send_to_user` never raises (a push outage can't fail
  or roll back the triggering action), runs the blocking `webpush` off the loop via
  `asyncio.to_thread`, and prunes 404/410 (browser-dropped) subscriptions on send.
- **Secrets:** the VAPID **private** key is only read server-side for signing; the
  `/push/vapid-public-key` endpoint and `PushSubscriptionResponse` expose only the
  public key / endpoint id — no private material leaks.

---

## Pass 1 (2026-08-06)

**Prefix:** `NOTIF2` · **Iteration:** B11 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/notifications.py` (325 L, 15 endpoints),
`services/notifications_service.py` (414 L), `schemas/notifications.py`,
model `models/notification.py`
**Prior audit:** `docs/module-audit/notifications.md` (iteration 11) — NOTIF-1
fixed; **no open findings.** The audit rated user-scoping/IDOR prevention
"exemplary" and tenant isolation solid.

---

## Scope

With no open security findings, this pass re-verified a sample of the audit's
conclusions and applied the broader Tier B lens (correctness beyond isolation,
error-handling standard, dead code, duplication). One new LOW finding surfaced
from the error-handling lens.

## Findings

### NOTIF-2 — LOW — Raw exception text returned to the client (and swallowed, unlogged) — ✅ FIXED

All six mutating service methods (`create_rule`, `update_rule`, `delete_rule`,
`log_notification`, `mark_as_read`, `toggle_pin`) caught `Exception` and returned
`str(e)` as the error, which every endpoint then interpolated into its response
detail (`detail=f"Unable to create notification rule. {error}"`). A DB-layer
failure — an `IntegrityError` or `OperationalError` — therefore returned raw SQL
fragments, driver text, and column names to the client, and the real exception
was **never logged** (it was swallowed into the return value). This is the
project's `safe_error_detail()` standard being bypassed (the same class as SF-2,
the PayPal webhook's raw `str(exc)`).

**Fix:** all six methods now return `safe_error_detail(e)`, which returns a
generic message for non-validation exceptions (so no internals leak) **and** logs
the real error at ERROR level for ops — closing both the disclosure and the
silent-swallow. Behavior for the success path is unchanged. **2 regression tests
added** (`TestErrorSanitization`): a raw `pymysql` INSERT error in `create_rule`
and in `log_notification` both come back as the generic message with the SQL
stripped, and `rollback` still runs.

### NOTIF-1 — LOW — `/logs/{id}/read` gate — ✅ FIXED (prior, re-verified)

Re-confirmed the fix holds: `mark_notification_read` (org-wide log write) requires
`notifications.manage`, matching `/logs/read-all`, and its docstring points members
to the recipient-scoped `/my/{id}/read`.

## Verified good ✅ (re-confirmed, not re-derived)

- **IDOR prevention:** every `/my/*` path filters `recipient_id == current_user.id`
  alongside `organization_id`; `mark_as_read` takes an optional `user_id` and the
  `/my/{id}/read` route passes it (recipient-scoped) while the privileged admin
  route omits it — the documented, intentional split. `toggle_pin` is
  recipient-scoped and IN_APP-only.
- **Mass-assignment is not reachable:** `create_rule`'s `**rule_data` and
  `update_rule`'s `setattr` loop are fed only by `NotificationRuleCreate`/`Update`,
  whose fields are `name/description/trigger/category/channel/enabled/config` — no
  `id`/`organization_id`/`created_by` is exposed, and the service passes org/creator
  as explicit kwargs. So a client cannot set a protected column.
- Rule mutations route through the org-scoped `get_rule_by_id`; every log/summary
  query filters `organization_id`; search LIKE is escaped.

## Duplication / cleanup applied

- Removed five `== True`/`== False  # noqa: E712` suppressions (in
  `get_user_notifications`, `get_user_unread_count`,
  `mark_all_user_notifications_read`, `mark_all_logs_read`, `get_summary`) in favor
  of `.is_(True)`/`.is_(False)` — the AP-2 cleanup, honoring Pitfall #10.

## Dead code

`NotificationsService.markLogRead` (frontend service method for `/logs/{id}/read`)
remains effectively unused — the UI's single mark-read uses the recipient-scoped
`/my/{id}/read`. The endpoint itself is a legitimate admin capability, so this is a
frontend-only cleanup candidate; recorded for the future frontend-shared
iteration, not removed here (prior audit's note stands).

## Documentation

`docs/module-audit/notifications.md` updated with NOTIF-2.

## Future development

1. **Remove the unused frontend `markLogRead`** in the frontend-shared pass.
2. **`get_logs` pagination** counts via `select(count()).select_from(query.subquery())`
   — correct, but the same "build full query then subquery-count" pattern as other
   list endpoints; fine at scale here.

## Completion gate

| Check                     | Result                                                                                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8` (service + test) | ✅ 0 violations                                                                                                                                                              |
| `black --check`           | ✅ unchanged                                                                                                                                                                 |
| `tsc --noEmit`            | ✅ n/a — no frontend change                                                                                                                                                  |
| `eslint`                  | ✅ n/a — no frontend change                                                                                                                                                  |
| backend tests             | ✅ `test_notification_dispatch` + `test_notifications_service` + `test_security_notifications`: **17 passed** (2 new `TestErrorSanitization`). No DB needed for these files. |
