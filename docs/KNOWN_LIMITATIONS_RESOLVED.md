# Known Limitations — Resolved Entries

Entries moved verbatim from [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) once everything in them was resolved, fixed or decided. Kept as the record of what was found, what the owner chose and why. Nothing here is waiting on a decision; still-open items stay in KNOWN_LIMITATIONS.md and are listed in [OWNER_DECISIONS.md](OWNER_DECISIONS.md).

New resolved entries can be moved here the same way: cut the whole `##` section and paste it below, unchanged.

## Onboarding — Two Module Switches the Setup Wizard Offers or Sets Without a Reader (2026-10-31)

**✅ Resolved (Mobile App Access removed 2026-11-01; Public Information offered
during setup 2026-11-03).** Found in the workflow review's W01 third pass
(`docs/workflow-review/W01-onboarding.md`).

- **Mobile App Access (W01-23) — resolved 2026-11-01.** Owner decision: remove
  it. It is no longer offered by the setup wizard or by Settings → Modules. The
  `ModuleSettings.mobile` field is kept (in `ONBOARDING_RETIRED_MODULES`) so
  stored settings and the modules API do not change; nothing reads it.
- **Public Information (W01-24) — resolved 2026-11-03.** Owner decision
  (2026-11-01, confirmed 2026-11-04 over a later "leave it on by default"
  record): offer it during setup. It is in the Modules step under
  Communication (`ONBOARDING_OFFERED_MODULES` and the wizard's module
  registry), so what the department answers is what is stored. It has no
  permissions of its own (its admin screens need `settings.manage`), so the
  Positions step shows no row for it. Tested in
  `tests/test_module_settings_defaults.py`. Every module setup does not ask
  about keeps its declared default (`modules_from_setup_answers` in
  `services/onboarding.py`, used by both writers). Existing installations were
  backfilled by migration `289504a34d3c` (2026-11-03): Public Information turns
  on where setup stored it off, but not where the audit log shows an
  administrator set it under Settings → Modules. See `docs/UPGRADING.md`.
  **Resolved 2026-11-04** (owner decision: keep Public Information on for
  these installs). An installation old enough to have no stored module
  settings builds them once, on first read, from its legacy onboarding record
  (`OrganizationService`). That writer used to store Public Information off,
  and the backfill runs before it. It now follows the setup rule
  (`modules_from_setup_answers`), except that Public Information keeps its
  declared default (on) when the record does not name it: the setup that
  wrote such a record never asked about it, so its absence is not a "no".

Also from the same pass, resolved 2026-11-01: the email step saved settings that
had just failed their connection test without a word (W01-27). Owner decision:
warn, but allow saving. The failure now stays on the page, and Continue asks
before saving.

**✅ Resolved (owner decision 2026-11-01: confirm; built 2026-11-05).** Asked
whether a failed test should still save, the owner chose to ask the installer
first, who can go back and fix the settings. That is the W01-27 behaviour, and
it was checked against the decision rather than rebuilt: after a failed test,
**Continue** opens **Save settings that failed the test?** through
`useConfirm` (CLAUDE.md pitfall #16) with **Fix the settings** and **Save
anyway**. Fix the settings saves nothing and stays on the step; Save anyway
saves and moves on. A passing test, no test, or a test whose settings were
changed since (the warning clears) saves without asking, as before. Covered by
`EmailConfiguration.failedTest.test.tsx` (both confirmation tests go red with
the confirmation removed).

## Members — No History of Positions Held (2026-11-01)

**✅ Resolved (owner decision 2026-11-06: keep a dated history; built
2026-11-08).** `member_position_terms` (migration `67ad01c43434`) records each
stretch a member held a position: `started_at`, `ended_at` (NULL while held),
and who assigned and removed it when the path knows (the position endpoints and
the position service do; onboarding and the membership pipeline's conversion
record no one). A session hook keeps it in step with `user_positions` on every
path that goes through the relationship, in the same transaction; the paths
that write `user_positions` with Core statements (member creation, the position
service, the onboarding position step's bulk delete, the test-user seed) call
the same reconciliation. One open term per member and position is held by a
generated `open_marker` column under a unique key, and a repeated assignment or
a removal of a position not held opens or closes nothing.

What is kept and what is not:

- A position deleted outright closes its open terms, and the terms survive
  under the name and kind it had (`position_id` becomes NULL). A hard-deleted
  member's terms go with them, as their `user_positions` rows do.
- History starts at each member's current `assigned_at` when the migration
  ran. Earlier changes are **not** reconstructed from the audit log's
  `user_role_assigned` / `user_role_removed` events.
- "Positions held" on an evaluation now lists every office and committee seat
  held at any time during the review period (a term overlapping it), not only
  those held when the figures were taken.
- The member profile lists earlier offices and committee seats with their
  dates, to everyone who sees the current ones, without the baseline Member
  position or the rank mirrors.

The original entry follows.

`user_positions` records only who holds each position now: assigning one adds
a row stamped `assigned_at`, and removing one deletes the row. Nothing keeps a
member's earlier offices or committee seats.

Member performance evaluations show "Positions held" as a data source, and the
owner chose (2026-11-01) to list the offices and committee seats the member
holds when the figures are taken and that were assigned by the end of the
review period (`EvaluationDataService._positions`). A position held earlier in
the period and given up before the figures were taken does not appear, and the
evaluation says the list is as of when the figures were taken.

**Open decision:** keep a dated history of position assignments (an
assignment table with start and end dates, written when a position is assigned
or removed), after which evaluations can list what a member held during the
period. The audit log records `user_role_assigned` / `user_role_removed`
events, but rebuilding history from it depends on the log being complete and
was not chosen.

## Outreach Events — Edges Left by the 2026-11-20 Changes (All Closed)

The owner decisions of 2026-11-20 (staff-entered requests, calendar-date
preferences, event signup sheets, volunteer RSVPs, close-out) left four edges
for a later decision rather than guessing at them: a series cancel left its
sheets on the schedule, volunteer RSVPs counted against `max_attendees`, a
shift swap did not move a volunteer's RSVP, and an event's own sheet could not
email the membership. Each was closed as follows.

Closed on 2026-11-21: a series cancel or delete now stands down every
occurrence's own sheet, as a single cancel or delete does; and a volunteer's
RSVP is marked `is_volunteer` and takes no attendee seat (owner decision,
2026-11-21 — crew, not audience; the sheet's role counts cap the crew). Guests
a volunteer brings still take seats, and must fit when added, because a
volunteer is never waitlisted off the crew list.

Closed on 2026-11-22: a seat traded by a shift swap — an officer-approved
exchange or move, an accepted offer, or a picked-up open swap — now moves the
going RSVP with it, as any other seat change does; and an event's own signup
sheet can email the membership for help, the same email a request's sheet
sends, with the time of the last send recorded on the event
(`events.volunteer_call_sent_at`).

Every edge this section listed is now closed.

## ONBOARD-7 — Concurrent First-Run Requests Brick Setup With a 500 (resolved 2026-09-12)

**Found while capturing the setup-wizard screenshots, reproduced twice on a
freshly-migrated database.** Not a theoretical race: it fired on an ordinary
first load of `/onboarding`, and recovery needed direct database access.

`OnboardingService.start_onboarding` is a read-then-write with nothing
serialising it:

```python
existing = await self.get_onboarding_status()
if existing and not existing.is_completed:
    return existing
# ...otherwise create a new OnboardingStatus
```

Two concurrent `POST /api/v1/onboarding/start` calls therefore both read "none
exists" and both insert. There is no unique constraint on
`onboarding_status` to stop the second.

`needs_onboarding()` then reads that table with `scalar_one_or_none()`
(`app/services/onboarding.py:256`), which raises `MultipleResultsFound` the
moment two in-progress rows exist. `GET /api/v1/onboarding/status` returns
**500 `LB-SYS-001` permanently**, and the wizard cannot proceed.

**Observed:** two rows written in the same second, `is_completed = 0`,
`current_step = 1`. Deleting either one restores the endpoint immediately,
which is what confirms the diagnosis.

**Why it is reachable.** The wizard's own page load issues these calls in
parallel, so no unusual behaviour is required. It is also exactly what
`08-admin-reports.md` tells operators they may do — "Open `/onboarding` in a
second tab … that tab starts its own new session".

**Recovery today is manual and needs database access**, which on a first run is
the worst time to need it: the System Owner does not exist yet, so there is no
account to sign in as, and `/onboarding/reset` authenticates against the same
broken state.

## Resolved (2026-09-12)

Both halves were needed, because they fail independently: the constraint stops
new duplicates and does nothing for a database that already has them, while the
tolerant read rescues that database and does nothing to stop the race.

- **`onboarding_status.singleton`, uniquely indexed.** There is nothing to lock
  instead — the conflicting row does not exist yet, so `FOR UPDATE` has no
  target. The index decides the race; the loser gets an IntegrityError.
- **`start_onboarding` adopts the winner's row.** The insert runs inside a
  SAVEPOINT so a failed flush cannot poison the caller's session, and on
  conflict the transaction is **rolled back** before re-reading. That rollback
  is the subtle part: under REPEATABLE READ the loser's snapshot predates the
  winner's commit, so re-reading inside it finds nothing and would raise on a
  row that demonstrably exists. Bounded at three attempts.
- **`needs_onboarding` reads with `.first()`**, so an installation duplicated
  before the constraint existed answers instead of raising — which is what lets
  the migration reach it at all.
- **Migration `6ab7d903fae5`** collapses existing duplicates before adding the
  index, since it cannot be created over them. The survivor is the completed
  row if any, else the furthest-progressed, tie-broken oldest — losing recorded
  progress being the harm worth avoiding.

**Verified against a real database, not just mocks.** Twenty concurrent
`POST /onboarding/start` against an empty install: **20/20 → 200, one row**,
and `/onboarding/status` healthy. Before the fix the same run produced
duplicates and a permanent 500. Two intermediate versions each got 10 and 6 of
20 wrong and passed the mocked tests throughout — an `expunge()` on an instance
the SAVEPOINT rollback had already detached, then the REPEATABLE READ snapshot
above. Neither was visible without a live MySQL.

**Related, same family, found and fixed the same rotation window
(security-review pass 4, ONB3-30-3):** the resumability fix that let a lapsed
onboarding session be re-minted (`get_or_create_session` keying its refusal on
completion rather than mere organization existence) had, as an unavoidable
consequence, widened who can obtain a session at all — an unrelated caller can
now mint one any time between organization creation and System Owner creation,
not merely in the sub-millisecond window before any organization exists. That
made `create_system_owner`'s own single-owner guard (a plain read-then-write,
never itself locked) newly and directly reachable as a two-caller race rather
than only as a single-session replay: reproduced against a real database, two
concurrent `POST /system-owner` calls both created a full-access "\*" account.
Fixed the same way as this entry's own singleton race — lock the parent
(`onboarding_status`, guaranteed to exist and be unique by this point) and make
the existence check itself a locking read. See
`docs/security-review/ONB3-30-onboarding.md` → Pass 4.

## ONBOARD-5 — Navigation Layout Was a Per-Browser Preference (resolved 2026-09-11)

The setup wizard's last step asks whether the department wants top or left
navigation, and it does take effect — `onboardingStore` writes the answer to
`localStorage` under `navigationLayout`, and `AppLayout` reads it from there.

That is the whole of the mechanism, and it is per-browser. The chief who ran
setup sees the layout they chose; every other member, and the chief on their
phone, gets the `'left'` default, because nothing about the choice reaches
them. The step also POSTs `navigation_layout` to the backend, where it is
stored on the organization and read by nothing — Pitfall #19's "a switch wired
to nothing", with the twist that the half that is wired is wired to the wrong
scope.

**Fixed 2026-09-11.** The answer is now stored on the organization
(`settings.appearance.navigation_layout`), served beside the name and logo by
`GET /auth/branding` so the shell paints in the right shape on first load, and
editable at Settings → General → Profile. `AppLayout` reconciles against
the server on every mount rather than only on a first visit — a departmental
setting has to reach members whose browsers already hold a value, which the old
first-visit-only fetch could never do.

**Scope deliberately stopped at department-wide.** A per-member override was
considered and not built: `users` has no general preferences column, so it
would need a migration, an API field and a profile control, and no one had
asked for the ability to disagree with the department's choice. If that comes
up, the org setting is the default it would layer over.

**One upgrade consequence**, recorded in `docs/UPGRADING.md`: an existing
install has no stored `appearance` block, so every member — including the
officer whose browser held `top` — now sees the `left` default until somebody
sets it in Settings. The old value lived in one browser's `localStorage` and
was not reachable from the server, so there was nothing to migrate.

## Inventory — Input Rules Deliberately Left Open (2026-10-20, resolved 2026-11-05)

Found by driving the module end to end. The rest of that pass (blank names,
numbers a column cannot hold, duplicate identifiers, a tracking-mode change
under a live assignment, the assign URL/body mismatch, category loops) is fixed;
these were left because each is a policy choice or needs a schema change. The
owner decided all three on 2026-11-01, and they were built on 2026-11-05.

| Item                                                  | Status                                                                                                 | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate category names                              | ✅ Resolved (owner decision 2026-11-01: unique among siblings, grandfather existing; built 2026-11-05) | Creating, renaming, moving or reactivating a category onto a name an active sibling already uses is refused with a 400 ("A category with this name already exists at this level"). Siblings share an organization, a parent (top level counts as one) and a domain — medical or gear, the split the two category pages already draw — and names are compared trimmed and case-insensitively. The check runs under a per-department lock (`INVENTORY_CATEGORY_NAMES` in `app/utils/org_locks.py`) with a locking read, so two simultaneous creates cannot both land; the setup presets take the same lock. Deactivated categories hold no name. Existing duplicates were left as they are — no data migration and no database constraint, since installations hold them — and stay editable; the gear and medical category lists now send `duplicate_name` and show a **Duplicate name** badge on each so an officer can rename one. |
| Date plausibility on items                            | ✅ Resolved (owner decision 2026-11-01: check only when a date changes; built 2026-11-05)              | `app/utils/item_dates.py` refuses a warranty expiring before the purchase date, and any purchase, warranty or inspection date outside 1900 to 100 years past the current year, naming the field. A create checks every date it writes. An update checks only a date whose value differs from the stored one — the edit form resends every field, so presence alone would not do — and compares a changed side of the pair with the stored other side. A row already holding a bad pair therefore saves for unrelated edits, and is refused once someone changes either date without fixing it. The item form shows the refusal beside the dates as well as in the toast.                                                                                                                                                                                                                                                            |
| Unassign takes effect on one click, with no condition | ✅ Resolved (owner decision 2026-11-01: confirm and ask condition; built 2026-11-05)                   | **Unassign** on `ItemDetailPage` opens a dialog that names the member and asks for the return condition, from the Returns screen's own list (`RETURN_CONDITION_OPTIONS`: excellent, good, fair, poor, damaged), with optional notes; nothing is sent until a condition is chosen, and **Keep it assigned** backs out. No API change: `POST /inventory/items/{id}/unassign` already stored `return_condition` and `return_notes` on the assignment and applied the condition to the item (poor or damaged sends it to maintenance). The field stays optional there, so other clients that omit it keep working, and the item then keeps its stored condition as before.                                                                                                                                                                                                                                                              |

## Prospective Members — The Inactivity "Notify" Checkboxes Have No Reader (resolved 2026-10-27)

Pipeline Settings → Inactivity offers **Notify coordinator** (on by default)
and **Notify applicant**. Until 2026-10-27 both were saved and nothing read
either: the daily inactivity sweep (`process_inactivity_warnings` in
`membership_pipeline_service.py`) only logged an `inactivity_warning_sent`
activity entry — the shape Pitfall #19 forbids.

**Resolved as the owner chose.** On each warning the sweep records (at most
once a week per applicant, the cadence it already had):

- **Notify coordinator** emails the membership coordinators — the same
  recipients as the withdrawal notice, filtered by their membership-admin
  email preference — through the **Prospect Inactivity Warning** template.
- **Notify applicant** emails the applicant through the new **Application
  Going Inactive** template (`application_going_inactive`, migration
  `0d9897752425`), which gives the date the application will be marked
  inactive.

A pipeline with no stored inactivity settings behaves as Pipeline Settings
shows it: coordinator on, applicant off. Either template can be switched off
in Communications → Email Templates, which stops that email.

## Password Reset Requests Store the Typed Address in the Audit Log (W03-13, 2026-11-08)

**Resolved (2026-11-08), owner decision: a keyed fingerprint for unknown
addresses.** `POST /auth/forgot-password` wrote the typed address into its
`auth.password_reset_requested` audit row, including addresses that match
nobody. The audit log is hash-chained and kept for good.

It no longer writes the address:

- **A request that matched a member** is named by `user_id` alone.
- **Any other request** stores `email_fingerprint`, the keyed HMAC the account lookup uses (`app.core.security.email_fingerprint`). Repeats of one address can be matched, but the address can't be read back.
- **Requests with email off** always carry the fingerprint, because the server looks nothing up then.

Every row also carries the department's `organization_id` (W03-9).
`tests/test_forgot_password_audit_scope.py` covers all three cases.

**Still true:**

- Rows written before this change keep the address, because editing them would break the hash chain.
- A fingerprint is computed under the current `ENCRYPTION_KEY`, so after a key rotation the same address fingerprints differently from older rows.
- No screen turns an address into its fingerprint, so an administrator who wants to ask "was this address tried?" has no tool for it yet.

## Sign-in From a Shared Station Address (2026-10-05)

**Resolved (2026-11-03), owner decision of 2026-11-01: count attempts per
account as well.** The backend's `rate_limit_login` now counts 5 attempts a
minute per **account at an address** — the submitted username or email on
`/login` (trimmed, case-folded and hashed, and counted whether or not it names
a real member, so the limit does not reveal which names exist), the
pending-MFA token's member on `/mfa/login`, and the session's member on the
signed-in routes that share the limiter (step-up, MFA setup and disable,
recovery codes, passkey registration). One member's attempts no longer spend
another's, and the in-memory fallback's 30-minute lockout lands on that one
account at that address rather than on everyone behind it. A looser
per-address backstop of 30 a minute (a plain sliding window, no lockout)
stops one address trying accounts without bound, and nginx's `login_limit` in
both bundled proxies was raised to the same 30 a minute (burst 30) so the
proxy does not refuse what the backend allows —
`test_nginx_config_consistency.py` pins the two together. Account lockout and
the suspicious-IP throttle, which count failures across accounts, are
unchanged. `tests/test_login_rate_limit_per_account.py` covers the sixth
member, the same account's sixth attempt, the backstop and the fallback, on
Redis and without it. What follows is the problem as it stood.

A station's members usually share one public address, and
two sign-in limits were counted per address rather than per member:

- nginx's `login_limit` in both bundled proxies (`infrastructure/nginx/nginx.conf`,
  `infrastructure/nginx/docker.conf`): 5 a minute, burst 3.
- The backend's `rate_limit_login` (`app/core/security_middleware.py`): 5
  attempts in 60 seconds, counting successful ones. With Redis — the bundled
  stack — the next sign-in is refused with a 429 for the rest of the minute;
  on the in-memory fallback it locks the address out for 30 minutes.

So at shift change, the sixth member to sign in at the station within a minute
is turned away, and on the in-memory fallback everyone behind that address is
locked out for half an hour. Both are brute-force controls, so neither was
loosened when the general per-address limits were sized for a department
(`limit_conn 400`, API 50/s with a burst of 600 — see
`test_nginx_config_consistency.py`). The options are to raise the per-address
count, or to key the backend limiter on the account as well as the address;
account lockout and the suspicious-IP throttle already cover the cross-account
case. Until then, with Redis running, the cost is a member asked to wait a
minute.

### Resolved: the sign-in screen's own back-off is per account (W02-8, 2026-11-05)

**Owner decision 2026-11-05: per account.** The sign-in page's failed-attempt
counter used to be one per tab. From the fifth failure it disabled Sign in
for `2s × 2^(n−5)`, capped at five minutes, whatever name was typed. So at a
station computer one member's mistakes held the next member at the sign-in
screen. The workflow review's W02 second pass drove it.

`authStore` (`frontend/src/stores/authStore.ts`) now keeps `loginLockouts`,
one entry per account, keyed the way the server folds a name (trimmed,
lower-cased). It keeps at most 20 accounts per tab. A successful sign-in
clears only that account, and the sign-in page shows the wait for the name in
the field. A `429` still sets that account's wait from `Retry-After`. If the
server's per-address backstop is what refused, every other account reaches
the server and gets its own `429`, so nothing is lost by keying the client
per account. Tests: `authStore.test.ts`, `LoginPage.test.tsx`.

## Medical Screening — No Per-Member Compliance Screen (2026-08-08)

**Resolved 2026-10-11** — both screens in the table below are built.

**The Add Record half of this entry is resolved (2026-10-05, owner decision,
MS-13).** It was filed as "The Add Record Form Attaches to Nobody": the dialog
had no member or prospect control, so every record it created counted toward
nobody's compliance. The dialog now has a member/prospect picker fed by
`GET /medical-screening/subjects`, and `POST /medical-screening/records`
rejects a record naming neither or both (422). See
`docs/security-review/MS-09-medical-screening.md`, "Owner decisions".

**Residual: records created before the fix stay unattached.** Nothing can say
who they were about, and the edit dialog cannot set a subject (the update
schema accepts neither id, deliberately). They show as **Not linked to a
member or prospect** on the Records tab; re-enter them through Add Record and
delete the unattached copy.

`docs/training/13-medical-screening.md` pictures two per-member compliance
screens that do not exist:

| Guide section                      | What exists                                                                                                                                                                                                                                                                                                                                                                                                                                | State    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| Member compliance detail view      | **Built 2026-10-11 (owner decision: build it).** **View** on a roster row renders the server's `ComplianceSummary` for that member or prospect, requirement by requirement (`SubjectCompliancePanel`).                                                                                                                                                                                                                                     | ✅ Built |
| Compliance tab filtered to overdue | **Built 2026-10-11 (owner decision: add filter).** `GET /medical-screening/compliance?standing=` returns every screenable member and open prospect graded by the same `_grade` rule as the per-subject summary, with totals; the tab's **Show** filter offers Everyone / Not compliant (overdue or missing) / Expiring within 30 days / Compliant, applied on the server and audit-logged with the subjects returned (`ComplianceRoster`). | ✅ Built |

## Finance — Dual Approval: What It Does Not Cover (2026-10-11, resolved 2026-11-06)

Large requests can need two different approvers
(`finance.dual_approval_threshold`; see `docs/FINANCE_MODULE.md`, "Dual
approval"). Four gaps were left pending a decision; the owner decided all four
on 2026-11-01 and they were built on 2026-11-06.

- **Nobody is told a request is waiting for its second approval — ✅ resolved
  (owner decision 2026-11-01: email finance approvers; built 2026-11-06).**
  The first time a request is held, the members who could give the second
  approval are emailed (`app/services/finance_second_approval.py`): active
  `finance.approve` holders who have not approved it and did not raise it,
  narrowed to the named office's holders while that office is still owed.
  Email only, under the optional `finance_duties` kind; no text or bell entry
  (pitfall 18). The request's `second_approval_requested_at` (migration
  `ee9ff4596ce7`) is claimed with a conditional update in the approval's
  transaction, which queues the notice; the endpoint sends it only after the
  commit, on the same queue as the other approval emails
  (`finance_approval_notifications`). A rollback takes the claim and the
  notice with it, a retry finds the claim taken, and a crash between the
  commit and the send loses that one email (the Approvals screen still lists
  the request). A failed send is logged and never fails the approval. A
  request already held when the upgrade ran is not emailed retroactively.
- **Any `finance.approve` holder may give the second approval — ✅ resolved
  (owner decision 2026-11-01: named second approver setting; built
  2026-11-06).** `finance.second_approver_position` names a position by slug
  (Finance > Settings > Approval chains, "Who gives the second approval";
  `settings.manage`). A held request then completes only once two different
  people have approved it **and** one of them holds that position: a request
  the office has not yet approved waits for one of its holders, and another
  approver is refused with "The second approval on this request must come
  from the … position". Unset, the rule is "two different people" as before.
  Saving a slug the department does not have is refused; one deleted after it
  was chosen fails closed (the request waits, and the settings card says the
  position no longer exists). The office's holders also need
  `finance.approve` to use the manual approval.
- **People are told apart by account — ✅ resolved (owner decision
  2026-11-01: match by email address too; built 2026-11-06).** An approval
  from an emailed link now counts as the member whose account has the step's
  address (case-insensitive, deleted accounts excepted), so a member who
  approved by link cannot also give the in-app approval. An address no member
  has is still a person of its own. Steps that auto-approve still count as
  nobody.
- **The threshold is one figure for all three request types — ✅ resolved
  (owner decision 2026-11-01: per-type thresholds; built 2026-11-06).**
  `finance.dual_approval_thresholds` holds a figure per type
  (`purchase_request`, `check_request`, `expense_report`). A type left unset
  follows `dual_approval_threshold`, so nothing changed for any department
  until one is set; `0` turns the rule off for that type alone.
  `FinanceSettings.threshold_for` is the one reader, shared by the approval
  hold, the route preview and `GET /finance/settings`. Still not supported, and
  not asked for: a per-category threshold, and cents (the figure is whole
  dollars).

## Finance — Amendment Confirmation: What It Does Not Cover (2026-10-09, resolved 2026-11-06)

Amendments and reversals are entered pending and move money only once a
`finance.budget_review` or `finance.manage` holder other than whoever entered
them confirms them (`docs/FINANCE_MODULE.md`, "Second-officer confirmation").
Three gaps were left pending a decision; the owner decided all three on
2026-11-01, and the two that called for building were built on 2026-11-06.

- ~~**Nobody is told an amendment is waiting.** No email, bell entry or queue
  lists pending amendments across lines; the confirmer finds them on the line's
  page (marked _Pending confirmation_) or, at year-end, in the open items that
  hold the lock. The Treasurer tells the confirming officer.~~ **✅ Resolved
  (owner decision 2026-11-01: email + pending queue; built 2026-11-06).**
  Entering an amendment or a reversal emails every active member who may
  confirm it — `finance.budget_review` or `finance.manage`, wildcards
  included — other than whoever entered it, under the optional _Finance
  duties_ kind (`finance_duties`); email only, no text or bell entry (pitfall
  #18). Each send is recorded in the email sent-log keyed on the amendment, so
  a second notice for the same amendment sends nothing. **Finance › Budget
  amendments** (`/finance/budget-amendments`; the API is
  `GET /finance/budget-amendments/pending`, the same two permissions) lists every
  pending one across the department's lines, oldest first, with its line and
  year, and offers Confirm and Reject there — so a reviewer who holds only
  `finance.budget_review` and cannot open the line can still act. Tests:
  `tests/test_finance_budget_change_notices.py`,
  `PendingAmendmentsPage.test.tsx`.
- **A department with one finance officer cannot confirm anything** (owner
  decision 2026-11-01: leave as is, require a second officer). Someone
  other than the entering member must hold `finance.budget_review` or
  `finance.manage`; until one does, amendments stay pending and a closing year
  cannot be locked. This is the control working as intended, but a very small
  department has to grant `finance.budget_review` to a second officer first.
- ~~**A rejected reversal loses its link on the row.** Rejecting a pending
  reversal clears `reverses_amendment_id` so the original can be reversed
  again; the rejected row then reads "Reverses an earlier amendment" rather
  than naming it. The audit event `finance.budget_amendment_rejected` keeps
  `reversed_amendment_id`.~~ **✅ Resolved (owner decision 2026-11-01: keep a
  display-only link; built 2026-11-06).** `budget_amendments.reverses_amendment_ref`
  (migration `0961ffc2cdf1`) is written when a reversal is entered and never
  cleared; it has no foreign or unique key, so it frees nothing and holds
  nothing back, and nothing that moves money reads it. A rejected reversal now
  reads "Would have reversed the {date} amendment of +$Y". The migration
  filled it for existing reversals — from the link where it still stands,
  and for already-rejected ones from the audit log's
  `finance.budget_amendment_reversed` / `…_rejected` events, only where the
  amendment named is on the same line. Tests:
  `TestRejectedReversalKeepsItsReference`,
  `tests/test_budget_amendment_reversal_ref_migration.py`.

## Finance — Budget Adoption Stages: What They Do Not Cover (2026-10-09, resolved 2026-11-06)

Next year's budget moves through taking requests, leadership review and board
review to an adoption the Treasurer records (see `docs/FINANCE_MODULE.md`,
"Adopting the budget"). Three gaps were left pending a decision; the owner
decided all three on 2026-11-01, and the one that called for building was
built on 2026-11-06.

- **Leadership changes only what the Treasurer decided** (owner decision
  2026-11-01: leave as is). A request still
  submitted or declined, and a draft line nobody requested (one copied from
  last year and never requested), cannot be changed in leadership review. The
  Treasurer moves the year back to taking requests, or edits the line.
- ~~**Owners are not emailed when leadership changes their amount.** They see the
  change and its note on _Next year's budget_, and the adoption email lists the
  final amounts.~~ **✅ Resolved (owner decision 2026-11-01: email owners on
  change; built 2026-11-06).** When leadership changes a request's amount in
  leadership review, the request's submitter and the active holders of the
  line's owner position (its own, else its category's) are emailed — never
  the reviewer — with the amount before and after and leadership's note, under
  the optional _Next year's budget requests_ kind (`budget_requests`). Saving
  the amount the owner already had sends nothing, and a second notice for the
  same review sends nothing (sent-log keyed on the request, the review time
  and the amount). Tests: `TestLeadershipChangeEmail` in
  `tests/test_finance_budget_change_notices.py`.
- **The board's changes are entered by moving the year back** (owner decision
  2026-11-01: leave as is). Board review
  freezes the draft; if the board amends the budget at its meeting, the
  Treasurer moves the year back to leadership review (or taking requests),
  makes the change there, and returns it to board review before recording the
  adoption.

## Audit Log — The Search Box Needs Apply, The Dropdowns Do Not (2026-08-10, resolved 2026-10-11)

Two filters on the same bar behave differently. The severity and category
selects write straight to the query state and refetch on change; the search
input holds a separate draft that only reaches the query when **Apply** is
pressed. Typing a term and reading the table gives the unfiltered list under a
filled-in search box, with no cue that the term has not been applied.

The Apply step stays — an unconditionally live search on a table this size is
a fetch per keystroke. **Resolved 2026-10-11 (owner decision: disable Apply
until the draft differs / show an unapplied cue):** Apply is disabled while the
box (trimmed) matches the search already applied, and a typed-but-unapplied
term shows "Not applied yet — press Enter or Apply to search" under the box,
linked to the input by `aria-describedby`. A filled box above unfiltered rows
now says so. `AuditLogPage.searchApply.test.tsx` covers it.

## Prospects — `referral_source` Is Stored But Never Shown (2026-08-10, resolved 2026-10-11)

**✅ Resolved 2026-10-11 (owner decision: show in the drawer — add to the
`Applicant` type and mapper).** `referral_source`, `interest_reason` and the
referrer are now on `Applicant`, mapped by `mapProspectToApplicant`, and shown
in the drawer's **How They Found Us** section. `referred_by` is a user id, so
the detail response gained `referred_by_name` (resolved in `get_prospect`,
never stored); it is filled only when the referrer belongs to the prospect's
organization, so a legacy cross-org `referred_by` names nobody. The list
endpoint still omits the three fields — the drawer is the place to read them.
The history below is kept for context.

A guest sign-in stamps the prospect's `referral_source` with
`"Attended: <event name>"`, and the detail endpoint returns it. No screen
displays it: the applicant detail drawer renders contact details, membership
type, current stage, linked events, progress and stage history, and the
`referral_source` entry in its `FORM_FIELD_LABELS` map applies to _form
submission_ answers, not to the prospect's own column. The list endpoint omits
the field entirely.

The provenance is not lost — the drawer's Linked Events panel names the event
the guest walked in from, which is the same fact by a different route — so this
is recorded rather than fixed. The training guide claimed the drawer showed the
referral source; corrected 2026-08-10 to point at Linked Events, and to say the
stamped text is reachable only through an export or the API.

**Re-verified 2026-09-24, and it is three fields, not one.** The mapper sweep
confirms this still holds and that `interest_reason` and `referred_by` are in
the same position: all three are columns on `prospective_members`, all three are
returned by `ProspectResponse`, and none is declared on the frontend `Applicant`
type or read by any mapper. Unlike the seven fields recorded below, nothing on
the frontend reads these, so they are unused data rather than a blank screen.

## Screenshot Seeding — Apparatus Inventory Was Empty For Every Truck (2026-08-11, resolved)

Resolved the same day by `seed_supply_tracking`, which stocks **M-3** with a
catalog of dated consumables, a checklist bound to that apparatus by id, and
deployed-lot rows saying what is aboard. Recorded here because the diagnosis
still applies to any department whose inventory page is bare:

`GET /equipment-checks/apparatus/{id}/inventory` joins template compartments to
an apparatus by `EquipmentCheckTemplate.apparatus_id`. A checklist bound by
`apparatus_type` — what a template that applies to every engine looks like —
supplies checklists for shifts but stocks no particular truck, and a rig with
only type-bound templates shows an empty inventory. That is documented in
`03-scheduling.md` as a callout rather than left for the reader to discover.

Two things the seeding turned up, both now fixed:

- A position nobody has counted reports its **target** as the units aboard — a
  NULL count means "not counted since this was defined", not "empty" — and the
  first swap materializes that assumption as a real undated lot row before
  adding the swapped units on top. A seeder that fills a fresh position without
  counting it to zero first leaves the truck holding roughly double its par
  behind a phantom lot with no number and no date.
- The lot number a position reported came from `CheckTemplateItem.lot_number`,
  the scalar left over from the last swap, while the date beside it came from
  the soonest-expiring deployed lot. On a position carrying several lots those
  are different lots, and the pair reads as one false fact about a specific lot.
  Both now come from the same row (`_soonest_lot_number`).

An id-bound template also attaches to that apparatus's **shifts**, because
`_resolve_templates` matches by `apparatus_id` **or** `apparatus_type`. M-3
carries no seeded shift checklists, so nothing already published moved; a future
template bound to a rig that does needs the neighbouring equipment-check shots
re-captured and diffed before applying.

## Email Templates — A Chosen Footer Is Silently Ignored By Most Bodies (2026-08-11)

> ✅ **Resolved (2026-10-11), as the owner chose option 1: append when
> missing.** `EmailTemplateService.render` now adds the chosen footer to a body
> that has no `{{footer_html}}` — inside the message card when the body ends
> with the shell's card, at the end otherwise — and the text footer to a
> plain-text body without `{{footer_text}}`. A body that has the variable is
> unchanged. **Accepted cost:** a template a department customised to close its
> own way now carries the footer as well; remove the custom closing or place
> `{{footer_html}}` where the footer should sit. Nothing is appended when no
> organization is passed to the renderer, since the footer names the
> department. The contract tests in
> `backend/tests/test_email_footer_rendering.py` were deliberately rewritten.
> The history below is kept as the record.

The footer library gives every template a **Closes with** selector, and the
Footers tab reports "N templates close with this footer". But the closing block
reaches the message as the `{{footer_html}}` variable, and there is no fallback
that appends it: a body without that variable renders **no footer at all**, no
matter what the selector says. Nothing on the screen distinguishes the two —
choosing a footer, saving and sending looks identical either way.

Most shipped bodies do include the variable. Two populations do not:

- **A department that customised a template body** before this release, or since.
- **Any database seeded before the footers release.** Re-seeding never touches a
  template that already exists by name, which is the same drift that left
  `check_type: "presence"` rows behind (see `_repair_seeded_check_types` in
  `scripts/screenshots/seed_demo_data.py`). In the screenshot demo database
  **31 of 35 templates** carry no `{{footer_html}}`, so the Footers tab's count
  of 35 is a count of templates _pointing at_ the footer, not of templates that
  will print it.

The count is not wrong for what it measures — a template really does resolve to
that footer — but read beside a selector that appears to take effect, it
overstates what will happen.

Three options, none obviously right, which is why this is recorded rather than
fixed:

1. **Append the footer when the body omits the variable.** Makes the selector
   always mean something, and changes the output of every customised template
   that deliberately closes its own way.
2. **A repair pass over legacy bodies**, as `check_type` got. Fixes the upgrade
   population without touching deliberate customisation, but has to guess where
   in the body the variable belongs.
3. **Say so in the UI** — mark a template whose body omits `{{footer_html}}`,
   and grey its selector. Smallest change, and leaves the work with the
   administrator.

`backend/tests/test_email_footer_rendering.py` pins the current contract in
either direction, so whichever option is chosen has something deliberate to
change rather than a silent behavioural shift.

## Events — Series RSVP Never Shows the Training Phase-Gate Warning (2026-09-04, security review EV-23)

> ✅ **Resolved (2026-10-11), as the owner chose: list every ahead-of-phase
> occurrence in the 409.** `POST /events/{id}/rsvp-series` now takes
> `override` (query, default false). For a **going** response it evaluates
> the phase gate on every future occurrence before writing anything, and if
> any is ahead of the member's phase answers 409 with
> `{"warning_type": "phase_gate", "message": "N sessions are in this series
ahead of your current training phase.", "occurrences": [{event_id, title,
start_datetime (UTC ISO), message}, ...]}`. The RSVP form lists those
> sessions by name and date in the department's timezone, and **RSVP to
> series** retries with `override=true`; **Not now** leaves nothing written.
> The per-occurrence write still passes `override=True`, now because the gate
> has already been evaluated for the whole series. The text below is the
> original finding.

An individual RSVP to a training session ahead of the member's current
pipeline phase gets a soft, overridable 409 warning that the member must
confirm before it proceeds. `rsvp_to_series` (rewritten 2026-09 to delegate
to `create_or_update_rsvp` per occurrence, closing a separate set of
capacity/deadline/`allow_guests` gaps) passes `override=True`
unconditionally for every occurrence, with a code comment claiming the
member "already confirmed once for the series." No such confirmation
exists anywhere in the series path — `useRSVPForm.ts`'s series branch
calls the series endpoint directly with no warning/retry handling, and
`POST /events/{id}/rsvp-series` has no `override` parameter to receive one.
A member applying to a whole series therefore never sees the warning an
individual RSVP to the identical session would have required.

Soft and overridable even when working correctly — a training-pipeline
advisory, not an authorization or tenancy boundary — so the gap is a member
proceeding without a nudge, not unauthorized access.

**Needs an owner decision, not a mechanical fix:** a series can span
sessions in different training phases, so "the" phase-gate warning for a
series submission isn't single-valued the way it is for one event. Does the
series endpoint warn once for the _first_ ahead-of-phase occurrence found,
list every one, or warn only if _any_ occurrence would? Any is defensible;
picking one needs a real response-shape change (a 409 from
`POST /events/{id}/rsvp-series`, matching frontend confirm-and-retry
handling). Full write-up: `docs/security-review/EV-16-events-requests.md`
(EV-23). A related ordering bug in the same review (EV-24: editing an
existing waitlisted RSVP could promote it ahead of an earlier-queued party)
was a straightforward engineering fix rather than an owner decision and was
fixed in the pass 4 follow-up (2026-09-10) — tracked only in that findings
doc, not here.

## Users: A Membership-Tier Removal's Occupancy Check Can Still Miss an Unattended Batch Advancement (2026-09-14)

✅ **Resolved 2026-10-11 (owner decision: hold the Organization lock for the
whole `advance_all` scan — settings edits block while it runs).**

`PUT /users/membership-tiers/config` (`update_membership_tier_config`,
`member_status.py`) refuses to remove or rename a tier members currently
hold, and `PATCH /users/{user_id}/membership-type` (`change_membership_type`)
refuses to assign a tier that no longer exists. Security review pass 5 fixed
the race between those two endpoints, but not against a third writer:
`MembershipTierService.advance_all`, the unattended tier-advancement scan,
wrote `User.membership_type` without locking the `Organization` row, so a
scan committing a member onto a tier could pass an edit removing it.

What changed:

- **`advance_all` locks the `Organization` row first and holds it for the
  whole scan**, reading the ladder off the locked row, and commits on every
  path (including "auto-advance disabled" and "no tiers"), which is what
  releases it. A tier-config save in that organization waits for the scan to
  finish — normally well under a second, longer for a very large roster.
- **The lock alone was not enough, and the edit now counts in a fresh
  snapshot.** The occupancy count is a plain read, and InnoDB answers a plain
  read from the snapshot taken at the transaction's first read — the auth
  dependency's, before the lock was asked for — so an edit that waited out a
  scan still counted the roster as it was before the scan. The edit now ends
  its read-only transaction before taking the lock, so its count sees every
  tier change committed before it. Demonstrated on real connections: without
  this, both race tests fail.
- **`change_membership_type` now locks the `Organization` row before the
  member row**, the order the scan uses. The previous member-then-organization
  order was safe only while the scan never took the organization lock; with
  it, a manual tier change and a scan could each hold what the other waited
  for.

Tested in `tests/test_membership_tier_lock_race.py` (the scan against the edit
on real connections) and the lock-order assertions in
`tests/test_capacity_locking.py`. (Security review USR-10a,
`docs/security-review/USR-07-users-organizations.md`.)

## Membership Pipeline — `/widget-summary` Loads Every Prospect Row to Count Them (2026-09-02, resolved 2026-10-11)

**✅ Resolved 2026-10-11 (owner decision: counts via SQL `GROUP BY`; details
capped at the 10 most recent + "View all").** `by_status` is one `GROUP BY`,
the three aging buckets one `CASE` aggregate with the same whole-day
boundaries as before, and `total` their sum — no prospect row is loaded to
count. A manager's `details` selects only id, name and status for the
`PIPELINE_WIDGET_DETAIL_LIMIT` (10) most recently created applicants, and the
new `details_truncated` flag says more exist behind `queue_url`, the "View all"
link. Response change is additive (`details_truncated`); the list is now a
glance, not a roster. Note that no dashboard screen renders this widget yet
(DASH-1 below — the registry entry now names the right path but is marked
unwired), so the "View all" link exists in the API contract for whichever widget consumes it.
`tests/test_pipeline_widget_summary_counts.py` pins the counts, the cap and
the self-application exclusion. The original finding follows.

`GET /prospective-members/widget-summary` (`pipeline_widget_summary`,
`membership_pipeline.py:121-178`) loads every full `ProspectiveMember` row in
the organization — every column, unbounded — into Python just to compute
`by_status` counts, three aging buckets, and (for a caller holding
`prospective_members.manage`) a `details` list of every applicant's id/name/
status. Same class as MP-10 above and the medical-screening/finance entries
elsewhere on this page: access control is sound (org-scoped,
permission-gated, and the manager-only `details` field is already withheld
from view-only callers), so this is a scaling concern, not a leak — but a
department with years of applicant history materializes its entire prospect
table, full PII columns included, on every render of this dashboard widget.

Not fixed: the aggregate counts (`by_status`/`aging`/`total`) could be
computed with `GROUP BY`/`CASE` SQL instead of a full row scan without
changing the response shape, but the `details` list itself has no natural
cap in the current contract — capping it silently truncates what a manager
sees, and paginating it is a response-envelope change for the frontend
widget, the same class of decision MP-10 already declined to make
unilaterally. (Security review MP-08 pass 3, PR #2176,
`docs/security-review/MP-08-membership-pipeline.md`.) The sibling read in
this same finding — `GET /pipelines`'s `selectinload(...prospects)` used
only to `len()` the collection — **was** fixed in the same pass: it now
counts prospects per pipeline with one aggregate query instead of
eager-loading every row, with no response-shape change.

## Membership Pipeline — Typing Your Own Email Into the Duplicate Check Names Your Own Application (2026-10-23, resolved 2026-10-23)

`POST /prospective-members/prospects/check-existing` returns
`existing_applicant` (name, pipeline, stage) for the active applicant holding
the email the caller typed, and `POST /prospects` refuses that email with a
409 that names the same three things. Neither route has `{prospect_id}` in its
path, so the router-wide `block_self_prospect_access` guard never runs, and
neither applies `get_hidden_prospect_ids`. A caller holding `members.create`
or `prospective_members.manage` who also has an active application of their
own can type their own email and learn which pipeline and stage that
application is at. `prospect_privacy.py` says a member must never be able to
read that about their own file.

**Resolved (2026-10-23, owner decision: hide the caller's own match).** Both
routes now depend on `get_hidden_prospect_ids`. `check-existing` returns
`existing_applicant: null` when the match is the caller's own application,
and the 409 says only "An active applicant already uses this email", with no
name, pipeline or stage. The refusal still confirms that an active
application holds the email; it has to refuse, and the caller already knows
they applied. That is the same line the router guard's 404 draws. Both routes
were removed from `EXEMPT` in `tests/test_prospect_route_self_access_coverage.py`.

## Membership — Department Email Generation Has No Settings Screen (2026-08-12)

**✅ Resolved 2026-10-11 (owner decision: build a Department Email section in
Organization settings).** **Settings → Organization → Department Email** now
has the switch, the domain and the address format, with a live example, and an
explicit Save (not autosave — half a domain must never be what a conversion
uses). It refuses to save "on" without a domain, and normalizes what is typed
(trims, drops a leading "@", lowercases) and rejects a URL. It writes through
the general `PATCH /organization/settings`, which the generator already reads;
`tests/test_department_email_settings_roundtrip.py` pins that the saved value
drives the generated address and that switching it off stops generation. The
original entry follows.

The backend implements department email generation end to end.
`DepartmentEmailSettings` (`enabled`, `domain`, `format`) is a real field on
organization settings, `PUT /organizations/{id}/settings` accepts it, and
`MembershipPipelineService._generate_department_email` uses it when a prospect
is transferred to membership — including the numeric-suffix collision handling
(`john.smith2@…`) the guide describes.

What does not exist is anywhere to set it. The frontend references
`DepartmentEmailSettings` in exactly two places — `types/user.ts` and a type
annotation in `services/userServices.ts` — and no component renders a toggle, a
domain field, or a format selector. `docs/training/01-membership.md` sent
administrators to "Settings > Organization > Department Email", which is not a
section that exists.

The defaults are `enabled: false`, `domain: ""`, `format: first.last`, so out of
the box the feature is off and stays off. Turning it on today requires writing
organization settings through the API. The guide now says so, and its screenshot
placeholder is retired until a screen exists to photograph.

Needs an owner decision: whether to build the settings section or drop the
feature. This loop does not make that call.

## Onboarding Cannot Be Resumed Across a Browser Restart (2026-08-15)

**✅ Resolved 2026-11-03 (owner decision 2026-11-01: show a banner).** When a
setup step opens with typed answers and no session in this tab,
`ExpiredSessionBanner` (rendered by `OnboardingGate` on every step) says the
session has ended, that the answers shown are a draft kept on this device, and
that the first step starts a new session (asking the System Owner to sign in
once that account exists). The session identifier still does not survive a
restart, by design. The history below is kept for context.

**Status before 2026-11-03: accepted trade-off**, recorded because it is visible to installers and
because the wizard's own behavior makes it look like a bug.

The onboarding session identifier moved from `localStorage` to `sessionStorage`
so that a bearer credential capable of authorizing setup mutations cannot outlive
the tab on a shared or station-kiosk machine. The consequence is that onboarding
is now a **one tab, one sitting** operation: a second tab starts a new server
session, and closing the browser ends the run (as does 30 minutes of inactivity,
which was always true — the server session expires on a sliding 30-minute timer).

What makes this worth recording rather than merely documenting: the wizard's
typed answers live in a _different_ store (`localStorage['onboarding-storage']`),
which the change deliberately did not touch, because they are non-sensitive and
re-typing an entire department profile is a real cost. So reopening `/onboarding`
after a restart **repaints the form** while the session behind it is gone. The
failure surfaces at the next step that saves something, as `401` /
`ONBD_SESSION_INVALID` — not at the repaint, where the user would understand it.

The obvious tightening — clearing `onboarding-storage` whenever the session
identifier is absent — was not done, because it would discard a part-finished
department profile every time an installer glanced at another tab and came back.
An owner may want the opposite trade; the honest middle option is a banner on
wizard load that says the session has expired and the answers shown are a local
draft. Until then the guides carry the caution explicitly (see
[`ONBOARDING.md`](../ONBOARDING.md) → Data Persistence and
[`training/00-getting-started.md`](./training/00-getting-started.md)).

## DASH-1 — The Main Widget Registry Is Mostly Unread (2026-08-23, resolved 2026-10-11)

**✅ Resolved 2026-10-11 (owner decision 2026-10-05: mark the unwired entries
in the file).** Every entry in `widgetRegistry.ts` now carries `wired` (true
only when a screen reads it through `dashboardWidget()`) and
`aggregateEndpoint` (`mounted` or `not-built`). Seven entries read
`wired: false`; five of those read `aggregateEndpoint: 'not-built'`
(onboarding, membership status, admin hours, meetings, messages). The two
paths that pointed at the wrong prefix were corrected while marking them —
`/prospective-members/widget-summary` and `/organization/setup-checklist` —
since both routes exist and nothing fetched the old strings.
`widgetRegistry.test.ts` scans the source for `dashboardWidget('…')` calls and
fails if the set of `wired: true` entries differs from the set actually read,
or if a wired entry's endpoint is `not-built`. No endpoints were built and no
entries were deleted. The original finding follows; its table describes the
paths as they were.

`frontend/src/components/dashboard/widgetRegistry.ts` declares eight widgets,
each with a `permission`, an `aggregatePath` and a `queuePath`. **Only one —
`department-setup` — is read by any screen**, via
`dashboardWidget('department-setup')` in `OrganizationSetupWidget.tsx`. The
other seven are exported, covered by a test that asserts the registry against
itself, and consumed by nothing.

Seven of the eight `aggregatePath` values do not resolve to a mounted route:

| `aggregatePath`                           | Resolves to a mounted route?                                   |
| ----------------------------------------- | -------------------------------------------------------------- |
| `/users/leaves-of-absence/widget-summary` | ✅ yes                                                         |
| `/membership-pipeline/widget-summary`     | ❌ **no** — the route is `/prospective-members/widget-summary` |
| `/organizations/setup-checklist`          | ❌ **no** — the router mounts at `/organization`, singular     |
| `/onboarding/widget-summary`              | ❌ no                                                          |
| `/users/status/widget-summary`            | ❌ no                                                          |
| `/admin-hours/widget-summary`             | ❌ no                                                          |
| `/meetings/widget-summary`                | ❌ no                                                          |
| `/messages/widget-summary`                | ❌ no                                                          |

> **Corrected 2026-08-24 — it is seven of eight, not five.** The two rows now
> marked ❌ were previously recorded as ✅. Both were checked by finding the
> route decorator (`@router.get("/widget-summary")`,
> `@router.get("/setup-checklist")`) without also checking the `include_router`
> prefix in `app/api/v1/api.py` — which is `/prospective-members` and
> `/organization` respectively, not the paths the registry declares. A
> decorator alone never gives the URL. The same mistake produced three wrong
> endpoint URLs in the August 23–24 API reference, caught in review on #1772.

**Status:** Resolved 2026-10-11 by marking (LOW — found 2026-08-23, verified
against the code the same day).

Nothing is broken today, because nothing fetches those paths. This is
[pitfall #19](../CLAUDE.md) in its milder form — a declaration without a
reader — and the risk is entirely forward-looking: the next contributor wires
a widget to the registry, trusts a path that sits in a file called a
registry, and gets a 404 from an endpoint that was never built.

| Option                                            | Consequence                                                                              |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Build the five missing `widget-summary` endpoints | Makes the registry true. Five endpoints of work, each needing its own permission scoping |
| Mark the unwired entries in the file              | Cheap and honest; the registry stops reading as a promise                                |
| Delete the seven unread entries                   | Smallest surface, but discards the design intent the file records                        |

Not resolved here because it is a design decision about how far the widget
layer is meant to go, not a documentation fix.

## Documents — Legal Revision History Is Unbounded (2026-08-25)

✅ **Resolved 2026-10-11 (owner decision: paginate drafts and history with a
"load more" UI — bounded cost, changes the response envelope).**

`GET /legal-documents` used to return every draft and every archived revision's
full body (up to 100,000 characters each), for both document types, on every
load of Governance → Legal Documents, with no cap on how many drafts a
`legal.propose` holder could accumulate.

It now returns, per document, the **first ten** drafts and the first ten
history entries (newest first, `id` breaking ties) plus `draftsTotal` and
`historyTotal`; the live revision's publisher is read on its own rather than
picked out of the full list. **Envelope change:** `drafts` and `history` are
no longer complete — a client must read the totals. The rest is served by the
new `GET /legal-documents/{document_type}/revisions?kind=drafts|history&offset=&limit=`
(limit 1–50, default 10; same permissions as the overview), and the screen
appends it with **Load more proposals** / **Load more versions**, skipping any
revision already shown. Tested in `tests/test_legal_documents_paging.py`,
`legalDocumentsStore.test.ts` and `LegalDocumentsPage.test.tsx`.

~~**What remains:** draft creation is still uncapped per user and per
organization; only the cost of _reading_ them is now bounded.~~

✅ **Draft creation capped 2026-10-12 (owner decision: at most 10 open drafts
per member per document type).** `LegalDocumentService.create_draft` refuses
an eleventh with a 400 — "You already have 10 open proposals for the privacy
policy. Publish or withdraw one first." — and the screen shows that message.
An **open** draft is one in status `draft`: publishing moves it to
`published` (later `archived`) and withdrawing deletes it, so either frees the
slot; `archived` and `published` rows never count. The check locks the
proposer's own `users` row (org-scoped) and counts with a locking read
(pitfall #27) — the user row rather than the organization row, because publish
already locks the organization and would otherwise queue every member's
proposal behind every other member's. The decision sets a per-member cap
only, so there is **no separate per-organization cap**: an organization's open
drafts are bounded by 10 × 2 document types × its number of members who can
propose. Tested in
`tests/test_legal_documents_draft_cap.py` (including a two-connection race at
nine) and `tests/test_capacity_locking.py::TestLegalDraftCap`. (Security review
DOC-8, `docs/security-review/DOC-10-documents-legal.md`.)

## Calendar Publishing — What a Pass Sends, and What No Screen Sets (2026-10-16)

✅ **Resolved 2026-11-05** — the range and event types are set on the card (below).

The `calendar_sync` scheduled task publishes department events one way to a
Google Calendar or Outlook integration's calendar
(`app/services/calendar_sync_service.py`, mapping rows in
`calendar_sync_mappings`). It does nothing unless `CALENDAR_SYNC_ENABLED` is
on, and then only for an integration that is connected and holds a refresh or
access token plus a `calendar_id` in its config — which only the provider
sign-ins on the two cards write (see
[guide 16](training/16-integrations.md#calendar-integrations)).

What a pass sends is the allowlist in `build_calendar_payload`: title, start
and end in the department's timezone, location name, event type label, a link
back, and the description only when the integration's `sync_descriptions` is
true. It skips drafts, deletes cancelled events from the calendar, covers 30
days back to `days_ahead` (default 180) ahead, and honours an
`event_types_to_sync` list. The cards set `sync_descriptions`; no screen sets
`days_ahead` or `event_types_to_sync`, which only the API accepts.

**✅ Resolved (owner decision 2026-11-01: add settings on the integration
card; built 2026-11-05).** A connected Google Calendar or Outlook card now has
a **What is published** section: **Days ahead** (a whole number from 1 to 730,
showing 180 when nothing is saved) and an **Event types** checklist of the
department's event types (none ticked publishes every type), saved together
with **Save publishing settings** as one `PATCH /integrations/{id}`. The
reader is unchanged — `_load_desired` in `calendar_sync_service.py` already
read both keys, defaulting to 180 days and every type, so a department that
never opens the section publishes exactly what it did. The API now refuses an
event type the pass could not match (anything outside `EventType`, which used
to be stored and silently filtered out every event of that name) with a 422,
alongside the range bounds it already enforced. A filter saved before this
check that names an unknown type is left in place rather than rewritten, does
not block later changes to the other settings, and the card says it is there.
The 30-day look-back stays fixed. Covered by
`tests/test_calendar_publish_settings.py` (including a saved range and filter
reaching the pass) and `CalendarPublishPanel.test.tsx`.

## Salesforce Integration — Clearing the Refresh Token Has No Reachable UI Control (INT-11, 2026-09-13)

✅ **Resolved 2026-10-11 (owner decision: a dedicated "Switch to Client
Credentials" button sending `""`).**

`connect_integration`/`update_integration`
(`backend/app/api/v1/endpoints/integrations.py`) already special-cased an
explicit `config["refresh_token"] == ""` on a Salesforce integration: it clears
the stored `refresh_token` and `access_token`, moving the integration from a
person's interactive OAuth grant to the Connected App's client-credentials
flow on the next sync. The page could not send it — `refresh_token:
sfRefreshToken || undefined` drops a blank, and an omitted secret means "leave
unchanged" — so an administrator who cleared the box and saved changed
nothing.

The Salesforce **Sync** panel now has a **Sign-in method** section with a
**Switch to Client Credentials** button. After a confirmation that says what
the Connected App needs, it sends `PATCH /integrations/{id}` with exactly
`{"refresh_token": ""}` — no other field — and the backend behaviour above does
the rest. The blank-means-unchanged rule for every secret field on the page
is deliberately untouched (option 2, which would have risked wiping working
secrets, was not chosen). Tested in `IntegrationsPage.test.tsx` (the request
sent, and nothing sent on cancel) and
`tests/test_salesforce_switch_to_client_credentials.py` (the tokens cleared,
the client id/secret and public settings kept, an omitted token left alone).

(Security review INT-27 pass 4, 2026-09-13:
`docs/security-review/INT-27-integrations.md`.)

## RPT2-29-2 — Saved Report Scheduling Is Stored and API-Writable, but Nothing Reads It (2026-08-27)

> **✅ Resolved 2026-10-11 (owner decision: build the `TASK_RUNNERS` sender
> and a saved-reports screen with the PII gate — the full feature).** The daily
> `saved_report_delivery` task (`app/services/saved_report_schedule.py`) sends
> each active scheduled report on its `next_run_date` (the department's date)
> and advances it, so a second run the same day sends nothing; a schedule saved
> before the sender existed gets its first email at its next occurrence, not on
> upgrade day. `POST`/`PATCH /reports/saved` now validate a schedule
> (frequency, day, 1–25 recipients, a known `filters.period`), compute
> `next_run_at`, and report `enforced: true` for a live schedule; saving or
> editing a PII-bearing report type needs the same permission as running it.
> **The PII gate:** for the eight `PII_REPORT_PERMISSIONS` types every
> recipient must be an active member holding that permission (refused with the
> addresses named on save, dropped and logged at send), and the schedule's
> owner must still hold it on the run day or the send stops. **The email
> carries only the report's top-level counts** and a link to the new
> `/reports/saved` screen — never member rows — so non-PII reports may go to an
> outside address (audited via `audit_external_recipients`). Saved reports also
> take a relative `filters.period`, resolved on the run day by both the
> scheduled send and **Run**. **Accepted, by design:** the email is a summary,
> not an attachment; a member-data report reaches its recipients only through
> the app. Tests: `tests/test_saved_report_delivery.py`,
> `SavedReportsPage.test.tsx`. The text below is the original finding.

`POST /reports/saved` and `PATCH /reports/saved/{id}` fully accept and
persist `is_scheduled`, `schedule_frequency` (daily/weekly/monthly/quarterly),
`schedule_day`, and `email_recipients`. `GET /reports/saved` reports
`next_run_at` back to the caller as though it's live. But no code anywhere
reads these fields to actually generate and email a report:

- `create_saved_report` never computes `next_run_date` — it stays `None`
  forever.
- `scheduled_tasks.py`'s `TASK_RUNNERS` registry has no entry for saved/
  scheduled reports (`run_compliance_auto_reports` is a distinct,
  `ComplianceConfig`-driven feature, not `SavedReport`-driven).
- No Celery beat / APScheduler config exists for this anywhere in the
  backend.

This is CLAUDE.md **Pitfall #19** — a config switch with no reader. A chief
can set `is_scheduled=True`, `schedule_frequency="weekly"`, add
`email_recipients`, see it listed as scheduled, and no report is ever
generated or emailed, with no error at any point.

**Fix applied (2026-08-27):** `SavedReportResponse.enforced` reports `False`
(hardcoded — there is no per-row state to compute; see the comment on
`SavedReport.is_scheduled` in `app/models/analytics.py`) and the frontend's
`SavedReportConfig` type now carries the same field, so a future
saved-reports screen can show a saved report as "not yet automated" rather
than badging it Active. **No UI currently exposes this at all** —
`ReportsPage.tsx` doesn't render saved reports despite `reportsStore.ts`/
`services/api.ts` having full CRUD support for them — so nothing is
mislabeled in the shipped app today; this closes the type gap Codex flagged
on PR #1912 ahead of that screen being built. The underlying scheduling
fields are left writable (no data-model change) — wiring a `TASK_RUNNERS`
entry that scans due `SavedReport` rows, generates, emails via the resolved
creator's permissions (the RPT-3 PII gate lives only in the endpoint layer
today, so a future sender must re-derive or enforce it itself before
emailing any of `PII_REPORT_PERMISSIONS`' report types — `member_roster`,
`pipeline_overview`, `training_summary`, `training_progress`,
`annual_training`, `certification_expiration`, `compliance_status`, and
`admin_hours` — output), advances
`next_run_date`, and builds the saved-reports screen itself is a feature
addition, not a security-review drive-by fix.

**Options for closing it:** (1) implement the `TASK_RUNNERS` reader, or (2)
reject `is_scheduled=True` at the API layer with a clear "not yet supported"
error until a sender exists, rather than the current silent-accept.

## RPT5-29-1 — `compliance_status`/`training_summary` Re-Derive Training Compliance Instead of Consuming the Shared Evaluator (2026-09-06)

> **✅ Resolved 2026-10-11 (owner decision: relabel as program-enrollment
> progress, and fix `requirement_breakdown` grandfathering — no silent number
> change).** Option (2) below. The `compliance_status` report is now titled
> **Program Requirement Progress** and `training_summary` **Training & Program
> Progress Summary** (report ids, routes and response shapes unchanged); both
> descriptions say they are not requirement compliance, and the renderers no
> longer use the word — the buckets read All Requirements Met / Some Met /
> None Met, the column Program Progress. `_generate_training_summary`'s
> `requirement_breakdown` now grades each requirement with
> `requirement_applies_to_user` and `catch_up_deadline`, exactly as
> `_generate_compliance_status` does, so a member a requirement exempts or is
> still giving time to catch up is left out of that requirement's count rather
> than counted unmet (its population — enrolled members, or active members when
> nobody is enrolled — is unchanged). That fix does move those percentages
> where grandfathering or role/position scoping applies; it is the change the
> owner asked for. The always-zero `compliance_percentage` on summary member
> rows is no longer exported (the API field is unchanged). **Remaining, by
> decision:** the two reports still measure program progress and can disagree
> with the dashboard; that is now stated on them. Tests:
> `tests/test_training_summary_program_progress.py`,
> `programProgressLabels.test.tsx`. **Reaffirmed 2026-11-14:** asked whether
> to rebuild `compliance_status` on the dashboard's evaluation so a leave of
> absence reduces its targets, the owner kept this decision and chose instead
> to list each member's leave in the past year beside the progress (an
> **On leave** mark and the dates); no figure changes
> (`tests/test_reports_leave.py`). The text below is the original finding.

`reports_service._generate_compliance_status` (the `compliance_status`
report) and `_generate_training_summary`'s `requirement_breakdown` section
both compute per-member/per-requirement completion from `ProgramEnrollment` +
`RequirementProgress` — "did this member's structured training-program
enrollment mark this requirement complete?" `app/services/
training_compliance.py`'s `compute_org_compliance_pct` (used by
`/dashboard/admin-summary`'s `training_completion_pct`, and by the training
compliance-matrix endpoint) answers a related but different question —
"has this member completed a `TrainingRecord` inside this requirement's
compliance window?" — additionally applying compliance-profile-scoped
requirement lists, per-profile threshold overrides, waivers, and per-
requirement date windows (rolling periods, custom annual windows).

This is CLAUDE.md **Pitfall #29**: two endpoints computing the same-sounding
"compliance" metric off the same `TrainingRequirement` rows, by different
rules, with no shared authority. An organization that tracks its annual
training requirements via direct `TrainingRecord` completion (no formal
`ProgramEnrollment`) sees every member as 0%/sharply-understated on the
"Compliance Status" report while `/dashboard/admin-summary` and the
compliance-matrix screen show the same members compliant for the same date —
visible only by opening both screens, not by any test or error.

**Not fixed:** `compute_org_compliance_pct` currently returns only an
org-wide percentage, not the per-member breakdown `compliance_status` renders,
so consuming it directly is a return-shape refactor of a shared utility, not a
drive-by. The alternative — relabeling `compliance_status`/`requirement_
breakdown` to say plainly they measure program-enrollment progress, not
org-wide annual compliance — is a product decision about what those screens
should say. (Security review RPT-29 pass 5,
`docs/security-review/RPT5-29-reports-analytics.md`, RPT5-29-1.)

**Options for closing it:** (1) extend `training_compliance.py` to also
return a per-member breakdown and have `_generate_compliance_status` consume
it, retiring its own `ProgramEnrollment`-based evaluation; or (2) rename/
re-scope `compliance_status` and `requirement_breakdown` to be explicit that
they measure training-_program_ enrollment completion, distinct from the
org-wide annual-requirement compliance the dashboard and compliance-matrix
report.

**Widened, not narrowed, by a later feature commit (2026-10-04, security
review pass 7):** `ea939c38` ("Let a training requirement exempt members who
joined before it") added per-requirement grandfathering
(`new_member_cutoff_date`/`existing_member_deadline`) and routed "every
screen that decides who a requirement grades" through `training_compliance.
py`'s shared `requirement_applies_to_user`/`catch_up_deadline`/
`member_join_date` helpers — explicitly including `_generate_compliance_
status` (`reports_service.py:1148-1243`), which now correctly exempts or
catches-up a grandfathered member. **`_generate_training_summary`'s sibling
`requirement_breakdown` section (`reports_service.py:358-421`) was not
updated and calls none of the three helpers** — it still counts a
grandfathered-exempt member as unmet in its per-requirement completion
percentage, the identical requirement `compliance_status` now excludes. This
is RPT5-29-1's own scenario, now reachable with a concrete, shipped trigger
rather than a hypothetical one, and is invisible to `tests/
test_requirement_grandfathering.py`'s own guard sweep, which only flags a
call to one of the three helpers that omits `join_date=` — not a report that
never calls any of them. See `docs/security-review/RPT5-29-reports-
analytics.md`, RPT5-29-5, for the full analysis. Still not fixed, for the
same reason as above: converging the two requires either rewriting
`requirement_breakdown`'s aggregate-SQL shape into `compliance_status`'s
per-member loop, or explicitly re-scoping what each report claims to
measure — a product/architecture decision, not a drive-by.

## MM-9 — `approve_meeting` Has No Approval State Machine or Separation of Duties (2026-08-31)

> ✅ **Resolved (2026-10-11), as the owner chose: keep `Meeting` approval
> single-actor, but require `PENDING_APPROVAL` first and block approval by
> edit.** `MeetingsService.approve_meeting` now refuses a meeting that is not
> `pending_approval` (400: _"Only a meeting pending approval can be approved;
> submit it for approval first"_, or _"This meeting is already approved"_, so
> an approved record's `approved_by`/`approved_at` are never re-stamped), and
> `update_meeting` refuses a `PATCH /meetings/{id}` that moves `status` into
> `approved` (400), so every approval carries an approver and a timestamp. A
> draft is submitted by `PATCH` with `status: "pending_approval"`. No
> `submitted_by` field or second-person rule was added — the same officer may
> submit and approve — which is the deliberate difference from
> `MeetingMinutes` (MM-5). The text below is the original finding.

`minute_service.approve_minutes` (the `MeetingMinutes` governance workflow)
requires the record be `SUBMITTED` and refuses to let the submitter also
approve it (`assert_different_person`). `meetings_service.approve_meeting`
(the sibling `Meeting` model — same shape of content: `agenda`/`notes`/
`motions` text, a `DRAFT → PENDING_APPROVAL → APPROVED` status, an
`approved_by`/`approved_at` pair) has neither control: it sets `APPROVED`
unconditionally from any status, and there is no `submitted_by` field or
submit step to compare the approver against in the first place — only
`created_by`.

Closing this needs a product decision, not a mechanical patch: `Meeting` has
no natural "the submitter can't approve their own submission" comparison the
way `MeetingMinutes` does, and blocking approval whenever `approved_by ==
created_by` would also block the common single-secretary workflow of one
person entering and approving a routine meeting record — a materially
different policy than the one MM-5 already established elsewhere. The
options are (a) give `Meeting` its own `submitted_by` field and a submit
step so the same guard MM-5 uses actually applies to the right pair of
people, or (b) leave `Meeting` approval as a lighter-weight, single-actor
record type and accept that its "approval" is closer to a status flag than a
governance control. Neither was chosen here.

Found by `docs/security-review/MM-24-meetings-minutes.md` (feature 24, pass
2). Confirmed not currently reachable from the reviewed frontend (no
`meetingsService.approveMeeting()` call site exists in `frontend/src/**`
today), which lowers today's exploitability but does not change that the API
itself grants any `meetings.manage` holder an unconditional, unaudited-before-
this-pass, untracked approval with no self-check.

**Update (pass 3, 2026-09-06):** the same missing state-machine guard is also
reachable through the generic `PATCH /meetings/{id}` route — `MeetingUpdate.
status` accepts any legal enum value including `"approved"`, and
`MeetingsService.update_meeting` applies it via `apply_updates` with no
transition check, so a plain edit can flip a meeting straight to `APPROVED`
while leaving `approved_by`/`approved_at` at whatever they already were
(typically still `None`) — a more silent version of the same gap, since it
records no approval actor or timestamp at all. Same permission
(`meetings.manage`) gates both routes, so this doesn't widen who can reach
the gap, only how. Whichever option is chosen for the sibling `/approve`
route above should also close this path — most likely by having
`update_meeting` reject a client-supplied `status` transition into
`APPROVED` and requiring the dedicated route (or its replacement) for that
transition specifically.

## MM-17 — `set_meeting_quorum_config` Has No Finalization Guard on Approved Minutes (2026-09-13)

> ✅ **Resolved (2026-10-11), as the owner chose: lock on APPROVED, with a
> reopen path for corrections.** `PATCH /minutes-records/{id}/quorum-config`
> now refuses approved minutes (400, _"Approved minutes are locked. Reopen
> them to correct the quorum settings."_), matching every sibling mutation.
> `GET /{id}/quorum` — which recalculated and **wrote** `quorum_met` /
> `quorum_count` on every call, from today's active-member count and today's
> org default — no longer writes on approved minutes and reports the stored
> result. The correction path is the new `POST /{id}/reopen` (`minutes.manage`,
> a 10–500 character reason): approved minutes return to draft with their
> approval and submission cleared, the prior approver and approval time go
> into a `minutes_reopened` audit event, and the record is submitted and
> approved again under the usual separation of duties. The minutes page offers
> it as **Reopen for Correction** on approved minutes. The text below is the
> original finding.
>
> ✅ **Residual resolved (2026-10-12), as the owner chose: the published
> document stays readable, marked "Being corrected", until the corrected
> minutes are republished, which replaces it.** A reopen now stamps
> `documents.under_correction_since` on the document named by the minutes'
> `published_document_id` (resolved in-org; migration `4d8807bdd737`, a
> guarded nullable column). `DocumentResponse` carries the field, and the
> Documents screen shows a warning notice on that document in both grid and
> list views — _"These minutes were reopened for correction on [date]. A
> corrected version will replace this document when it is approved."_ The flag
> is stored rather than derived from the minutes' status because it must
> outlast the re-approval: approved-but-not-republished minutes still leave the
> old text in Documents. Republishing already updated the same document row in
> place (links stay valid, no second copy); it now also clears the flag. A
> reopen that happened before this revision left no mark, so such a document
> reads as current until it is republished.

Every other mutating route against a `MeetingMinutes` record —
`update_minutes`, `add_motion`/`update_motion`/`delete_motion`,
`delete_action_item` — rejects the call once the record's status is
`APPROVED` (draft or rejected only). _(Corrected 2026-11-26: this list used to
name `add_action_item` too. It has no status guard, and adding an item to
approved minutes changes the approved content; see MM6-18 under "Meetings &
Minutes — Decisions From App Review B6 Pass 6".)_ `PATCH
/minutes/{id}/quorum-config` (`set_meeting_quorum_config` in
`app/api/v1/endpoints/minutes.py`) has no such guard: a `minutes.manage`
holder can overwrite `quorum_type`/`quorum_threshold` and immediately trigger
a recalculation of `quorum_met`/`quorum_count` on a minutes record that has
already been ratified, changing whether the historical record says quorum
was met for a vote the organization has already treated as final.

Closing this needs a product decision, not a mechanical patch: adding the
same `if minutes.status == MinutesStatus.APPROVED.value: raise ValueError(...)`
guard the four sibling endpoints already use would newly forbid an action the
API has always allowed, and it is plausible a secretary legitimately needs to
correct a quorum misconfiguration discovered after approval — the four
guarded endpoints are all content edits a correction workflow wouldn't need,
while this one is closer to record metadata. The options are (a) add the
finalization guard to match every sibling mutation and require a distinct
"reopen" or "amend" path for a genuine post-approval correction, or (b)
leave this endpoint deliberately exempt from the finalization convention and
document why. Neither was chosen here.

First surfaced as an unfiled observation in
`docs/security-review/MM-24-meetings-minutes.md` (feature 24, pass 3,
"Looked suspicious, not fixed"); promoted to a tracked finding with an id and
disposition in pass 4, when a related fix (MM-15) touched the same
validation block.

## MM-19 — A Prepared Motion's Find-or-Create Had No Lock (2026-10-20, resolved 2026-10-25)

**Resolved.** `ensure_section_motions` locks the minutes row and reads the
motions with a locking read, so two saves of one draft cannot each add the
section's motion. Kept only because code and tests cite it by name; history in
`docs/security-review/MM-24-meetings-minutes.md`.

## MM-20 — Publishing a Public Minutes Copy Had No Lock Either (2026-10-20, resolved 2026-10-25)

**Resolved.** `_post_public` locks the minutes row and reads the copy with a
locking read, so a second publish replaces the first one's copy instead of
failing on the unique key with a 500. Kept only because code and tests cite it
by name; history in `docs/security-review/MM-24-meetings-minutes.md`.

## MSG-15 — Web Push's Send-Time DNS-Rebinding Pin Is Skipped Outside `ENVIRONMENT in ("production", "staging")` (2026-09-06)

> ✅ **Resolved (2026-10-11), as the owner chose: pin by default, with an
> explicit test-only bypass.** `PushService._send_one` now pins every send
> whatever `ENVIRONMENT` says. The only way round it is the module attribute
> `push_service._UNPINNED_SENDS_FOR_TESTS`, which `tests/test_push_service.py`
> sets so its local stand-in push service can be reached; it is not a setting,
> so no deployment can switch it on, and production/staging pin even if it
> were. Guard tests in `tests/test_push_rebinding_guard.py`. The history below
> is kept as the record.

`PushService._send_one` only builds the IP-pinned `requests` session that
closes the check/use DNS-rebinding window
(`_pinned_session`/`_resolve_public_address`) when `settings.ENVIRONMENT`
is exactly `"production"` or `"staging"`. `ENVIRONMENT` is a bare,
unvalidated `str` (`core/config.py:32`, default `"development"`, no
enum) — so a real deployment left at the default, or set to any value
other than those two exact strings, sends every push through `webpush()`
with no send-time pin, relying solely on `validate_push_endpoint`'s
one-time, subscribe-time check.

The gate is not an oversight: `tests/test_push_service.py` runs a real
local HTTP server standing in for a browser push service (deliberately
not mocked, so encryption/VAPID/DB constraints are genuinely exercised),
reachable only at `http://127.0.0.1:<port>` — which `validate_push_endpoint`'s
HTTPS-only, exact-vendor-hostname allowlist would reject outright if
pinning/validation ran unconditionally in tests. `PushService.subscribe()`
itself does not call `validate_push_endpoint` (by design, that check lives
at the API boundary), so the test suite subscribes such endpoints
directly and depends on the environment gate to reach them at all. The
same `ENVIRONMENT in ("production", "staging")` idiom is also this
codebase's established pattern for other prod-only checks
(`core/config.py:460`), so a push-specific carve-out would be
inconsistent with it.

Closing this properly needs one of: a test-infrastructure change so the
local test server does not depend on skipping validation (e.g. an
explicit test-only bypass rather than an environment-string coincidence),
or a more precise signal than `ENVIRONMENT` for "is this deployment
internet-facing." Either is a design decision, not a one-line fix. The
practical exposure today is narrow — `validate_push_endpoint`'s exact-
hostname allowlist (~7 real vendor hosts) already means an attacker would
need to compromise DNS for a major push vendor (`fcm.googleapis.com` et
al.), not merely stand up an arbitrary host, so this is a defense-in-depth
gap rather than an open path.

Found by `docs/security-review/MSG-25-messaging-notifications.md` (feature
25, pass 3, MSG-15). Not exploitable cross-tenant — this affects the send
path for any recipient's push, regardless of org, and requires either a
misconfigured `ENVIRONMENT` on a real deployment or DNS compromise of a
push vendor to matter at all.

## FORM-10-related — `allow_multiple_submissions` Is Enforced Only On The Public Submit Path (2026-09-06)

> ✅ **Resolved (2026-10-11), as the owner chose: enforce on both paths.**
> `FormsService.submit_form` now runs the same locked duplicate check
> (`_already_submitted`) as the public path, and a prior submission by the same
> member on either path counts. Accepted cost: a form set to one submission
> per person through the API but used for repeat in-app submissions now
> refuses the second one with _"You have already submitted this form"_; untick
> **One submission per person** on such a form. The history below is kept as
> the record.

`Form.allow_multiple_submissions` is a single, general-purpose column with no
hint in the schema that it applies to one submission channel only, but only
`public/forms.py`'s `submit_public_form` (and the service method behind it)
actually enforces it. The authenticated, non-public path
(`POST /forms/{form_id}/submit` → `FormsService.submit_form`) never checks it
at all — a member can submit the same "one submission per person" form
repeatedly through that endpoint regardless of the setting.

This has stood since the setting was introduced and every prior review pass
(module audit, app-review, and security-review passes 1-2) scoped FORM-5
(the sibling finding about this same column) to the public path specifically,
so it is a pre-existing scope question rather than a regression. Whether the
authenticated path should also honor it depends on what "multiple
submissions" is meant to mean for an internally-submitted form — e.g. a
recurring training acknowledgment is presumably meant to be resubmittable,
while a one-time equipment request is not — which needs a product decision
(most likely a separate setting, since the two channels' correct defaults
may differ), not a guess encoded as a fix.

Found by `docs/security-review/FORM-26-forms.md` (feature 26, pass 3,
FORM-10 note). Not a cross-tenant or disclosure issue — the only effect is
that a form-specific business rule silently doesn't apply to one of its two
submission channels.

## FORM-10-related — `allow_multiple_submissions` Has No Control In The Form Builder (2026-09-06)

> ✅ **Resolved (2026-10-11), as the owner chose: add the control.** A **One
> submission per person** checkbox in the Create Form dialog and at the top of
> the form editor's Builder tab writes `allow_multiple_submissions`; with the
> scope entry above resolved, it governs both submit paths. The default stays
> "repeats allowed". The history below is kept as the record.

Distinct from the scope question above, and found while documenting it rather
than by the review pass: **nothing in the frontend writes
`allow_multiple_submissions`.** `components/forms/FormBuilder.tsx` exposes no
control for it, `pages/FormsPage.tsx` writes only `is_public`, and a grep of
`frontend/src` finds the field in exactly three places — the type in
`services/formTypes.ts`, test fixtures, and `pages/PublicFormPage.tsx:345`,
which **reads** it to decide whether to offer _Submit Another Response_ after a
successful submission.

The column defaults to `True` (`models/form.py:127`, and `bool = True` on the
create schema). So every form a department creates through the application
allows multiple submissions, and there is **no path in the UI to change that** —
only a caller hitting the API directly can set it `False`.

The practical consequence is that the enforcement #2306 hardened is currently
unreachable for any department using the application normally. Nothing is
broken by this and no data is at risk; the fix was still correct, because the
column is settable through the API and the race was real for anyone who had set
it. But it means "set your form to one submission per person" must not be
written into operator documentation as an available step, and it is why
`docs/training/07-documents-forms.md` (Public Forms) and the wiki handoff for
this window say explicitly that the checkbox does not exist.

This is the inverse of CLAUDE.md Pitfall #19 ("a config switch must have a
reader before it has a UI"): here there is a reader, an enforcer and a stored
column, and no writer. Closing it means either adding the control to the form
builder — which needs the product decision in the entry above first, since a
checkbox labelled "one submission per person" that silently governs only the
public link would be its own defect — or removing the column and its
enforcement. Recorded rather than fixed because both directions are product
calls, not documentation ones.

## MS-14 — `medical_screening.view` Grants Full Narrative PHI, With No Finer-Grained Read Tier (2026-10-06)

✅ **Resolved (owner decision 2026-11-01: add a detail permission; built
2026-11-04).** `medical_screening.view_details` reads a record's clinical
narrative — `provider_name`, `result_summary`, `result_data`, `notes`
(`NARRATIVE_FIELDS` in `schemas/medical_screening.py`). `GET /records` and
`GET /records/{id}` return those four null to a caller holding `.view` alone;
everything else on a record (type, dates, the passed/failed/waived outcome,
the linked requirement, the reviewer) stays on `.view`, as do the compliance
and expiring routes, which never carried the narrative. `.manage` reads it
too, because the edit form that writes those fields has to show them; the
form hides and stops sending them when the caller cannot read them, so a
save cannot erase them. The read audit records `narrative_included`. The
grant is MFA-privileged like the other two. **Upgrade:** migration
`d6906e3dd76c` gives `view_details` to every position, system or
department-created, that holds `medical_screening.view`, so nobody loses the
narrative on upgrade; `docs/UPGRADING.md` tells the department to remove it
from positions meant to see status only. No seeded position holds a medical
screening grant, so `DEFAULT_POSITIONS` is unchanged. Covered by
`tests/test_medical_screening_narrative_permission.py`,
`tests/test_medical_screening_owner_decisions_migration.py` and
`MedicalScreeningPage.narrative.test.tsx`.

Five routes are gated on `medical_screening.view`:
`GET /requirements`/`{id}` (configuration only, not PHI), `GET /records`/
`{id}` (the full `ScreeningRecordResponse` — including the decrypted
`provider_name`, `result_summary`, `notes`, `result_data` fields), and
`GET /compliance/{user_id}`/`.../prospect/{id}`/`GET /expiring` (derived
status only — a requirement name, a date, a `passed`/`failed`/`waived`
status — never the narrative fields). There is no permission tier between
"can see who is compliant" and "can see the clinical narrative": anyone an
administrator grants `.view` to, without also granting `.manage`, can read
every member's examining provider, free-text result summary, and reviewer
notes for every screening in the organization. HIPAA's minimum-necessary
principle would be better served by a split that lets an org grant
read-only compliance visibility (e.g. for scheduling) without also granting
read access to the clinical detail.

Not fixed, and not escalated to "the permission model is wrong": the
`view`/`manage` split here is the same pattern used uniformly across every
other resource in this codebase (view reads, manage writes), so a
three-tier model for this one feature would be an inconsistent special case
rather than a drop-in fix. Neither permission is baseline-granted — an
administrator must deliberately assign `.view` to a role, which is a
materially different posture than a route reachable by every member by
default. Splitting `GET /records`/`{id}` onto a narrower permission (or
trimming the response for `.view`-only callers) would change who can read
what for any organization that has already assigned `.view` without
`.manage` today — a behavior change on a PHI read path that only the
application owner can decide. If this is to be wired, the shape is a new
permission (e.g. `medical_screening.view_detail`) gating only the narrative
fields, with plain `.view` continuing to cover the five derived-status
routes. Found in `docs/security-review/MS-09-medical-screening.md` (feature
09, pass 7, MS-14).

## MS-17 — `GET /medical-screening/compliance/{user_id}` Returned 200 For a Nonexistent Subject (2026-08-25, resolved 2026-10-25)

**Resolved (owner decision: 404).** Both compliance routes, member and
prospect, now answer 404 for an id that is not a member or prospect of the
caller's organization, before anything is graded or audited. Kept only because
`endpoints/medical_screening.py` and
`tests/test_medical_screening_compliance_subjects.py` cite it by name; history
in `docs/security-review/MS-09-medical-screening.md`.

## Prospects — Seven Drawer Fields Have Readers and No Producer (2026-09-24, resolved 2026-09-24)

Found by the mapper sweep that followed the `election_title` fix (see below).
The frontend `Applicant`, `ApplicantListItem` and `ElectionPackage` types
declare seven fields that components read and nothing anywhere supplies:
`target_role_id`, `target_role_name`, `deactivated_at`, `deactivated_reason`,
`reactivated_at`, `withdrawn_at` and `withdrawal_reason`.

These are not dropped in the mapping — the `prospective_members` table has no
such columns, no schema serialises them, and a repository-wide search finds
`target_role` in the backend only under training and messaging, which are
unrelated. The status lifecycle is carried by `status`, `metadata_` and the
activity log instead.

**What it costs today.** The drawer's "Deactivated: …", "Previously reactivated
on …" and withdrawal-reason lines never render; the deactivated/withdrawn
columns in the applicant table render `—` for every row. The live one is the
conversion: `ConversionModal` sends `target_role_id: applicant.target_role_id`,
which is always `undefined`, so `convertToMember` never populates `role_ids` and
`_do_transfer` takes its `if role_ids:` branch never. The new member still gets
the default `member` role — the fallback below that branch guarantees it — but
never the role the drawer's own Target Role block was written to carry, and no
error says so.

**Resolved by adding the columns**, which is the direction the UI was written
expecting. `20260924_1540_77d4aa7798dd` adds `target_role_id` (FK to
`positions`, `SET NULL`) and the five lifecycle columns, and backfills the
latter from `prospect_activity_log`, which had been recording every status
change and its reason all along — so an existing department sees real dates on
applications it withdrew years ago rather than the blank fields this entry was
about.

The stamps are historical rather than mirrors of `status`: the drawer's Details
block renders "Deactivated:" and "Last reactivated:" whatever the application's
status is now, and its inactive banner expects to show a _prior_ reactivation on
a record that has gone inactive again. `_apply_status_change` — the single choke
point for every transition, single and bulk — stamps forward on that same rule
and never clears, and the backfill used it too.

The target role is now settable on the three surfaces that display it: the
add-applicant form, the drawer's contact editor, and the conversion dialog,
where it is pre-filled and changeable because that is the last moment anyone can
correct it. `_do_transfer` uses an explicit `role_ids` when given and the
application's own target role otherwise, which also reaches the automatic path
at `_complete_step` — that one passes no roles at all and so could never have
honoured the applicant's role.

**Choosing a target role is granting it (MP-31, 2026-09-30).** Saving one is
held to the saver's own permissions, manual conversion to the converting
member's, and automatic conversion applies it only while whoever chose it is
still active and holds every permission it grants. **Accepted:** a target role
saved before 2026-09-30 has no recorded chooser, so automatic conversion gives
that applicant the default position and logs that a leader must assign the
role. Converting manually applies it as normal. To have it applied
automatically, clear the role on the applicant and choose it again: only a
change records who chose it, because the applicant drawer re-sends the stored
role on every save.

**Two further defects surfaced while closing this**, both fixed here:

- `new_user.roles = roles` in `_do_transfer` was a lazy load on a persistent
  instance (the role query autoflushes the INSERT), so it raised
  `MissingGreenlet`. It was unreachable only because `role_ids` was always
  empty — meaning the explicit-role path was broken too, not just the default.
- `ApplicantListItem.current_stage_type` was declared, never populated and
  never read on that type. Removed.

The one gap that remains is `ElectionPackage.target_role_name`, which
`mapperFieldIntegrity.test.ts` still carries as its single `KNOWN_GAPS` entry —
see the comment there for why resolving it live would put a current value beside
two frozen snapshot ones in the same panel.

## Prospects — The Screen Re-Derives "Last Stage" Instead of Reading `is_final_step` (2026-09-24, resolved 2026-10-11)

**✅ Resolved 2026-10-11 (owner decision: read the flag; keep Convert on the
highest stage when none is flagged).** `PipelineStage` now carries
`is_final_step` from the step response, and `isConvertStage`
(`modules/prospective-members/utils`) decides the drawer's Advance/Convert:
in a pipeline with any flagged stage, only a flagged stage shows **Convert**
(and hides **Skip**), wherever it sits; in a pipeline with none, the
highest-`sort_order` stage keeps **Convert**, since the manual transfer works
without the flag. `isFirstStage` still follows the order. Covered by
`utils/isConvertStage.test.ts` and `services/stageMapping.test.ts`. The
original entry follows.

`ProspectiveMembersPage` computes `isLastStage` as "the stage with the highest
`sort_order`", and that is what decides whether the drawer's action row offers
**Advance** or **Convert**. The backend ships `is_final_step` per step and
decides auto-transfer from the flag, not from the ordering.

They normally agree: `reorder_steps` normalises the flag onto the new last
position after a reorder. But it does so **only for a pipeline that already has
some step flagged** — deliberately, so normalisation cannot invent an
auto-transfer trigger nobody configured — and a step can be created with
`is_final_step=True` in any position. The service's own comments at
`membership_pipeline_service.py:2397` and `:2491` guard the skip path against
exactly that state, which is the evidence it occurs.

Where they disagree, completing a mid-pipeline stage can auto-convert a prospect
while the UI labelled that stage's action **Advance** — a conversion nobody read
as a conversion. This is CLAUDE.md pitfall #29: the screen re-deriving a
decision the backend already made and shipped.

**What would fix it.** Carry `is_final_step` and `is_first_step` on
`PipelineStage`, map them, and read the flag instead of the ordering. The one
judgement needed first is what **Convert** should mean on a pipeline with no
flagged final stage: today the button appears on the highest-`sort_order` stage
and the manual `/transfer` it calls works regardless of the flag, so reading the
flag alone would remove the button from those pipelines entirely.

## Legal Documents — History, Attribution and Formatting Gaps (2026-10-04)

> ✅ **All three resolved (owner decision 2026-11-01, built 2026-11-05).**
>
> - **W54-3, as the owner chose: record reverts.** "Revert to the built-in
>   text" now writes a row into the published history — **Built-in text
>   restored by …**, with the date — so the history shows what members saw
>   after it. A revert row (`reverts_to_default`) was chosen over "replaced
>   at / by" columns because a revert can follow text that has no revision
>   row at all (configured in settings before this screen existed), and only
>   a row of its own can record that. It is born archived, so it can never be
>   edited, published or discarded, and nothing is recorded when the built-in
>   text was already live. The history is now ordered by when each entry went
>   live rather than when it was drafted. Existing rows were left untouched:
>   reverts made before 2026-11-05 are in the audit log only.
> - **W54-4, as the owner chose: record "edited by".** When someone other
>   than the proposer edits a draft, the revision records them and the time
>   (`edited_by` / `edited_at`); the card reads "Sam Ortiz proposed this" and
>   "Edited by Pat Lee on …", and the published history keeps both names
>   ("Proposed by Sam Ortiz, edited by Pat Lee"). Only the latest such editor
>   is shown; every edit remains in the audit log
>   (`legal.revision_updated`). The proposer revising their own wording names
>   no editor.
> - **W54-5, as the owner chose: allow headings and lists.** Department text
>   may use `## ` / `### ` headings, `- ` (or `* `) bullets and `1. `
>   numbered items; everything else — HTML, links, emphasis — is shown exactly
>   as typed. No dependency was added: `pages/legal/legalMarkup.ts` parses the
>   subset into plain data and `LegalMarkup.tsx` renders each string as a
>   React text node, so there is no HTML to sanitize. The one renderer is used
>   on `/privacy` and `/terms` (and so their printout), for the published text,
>   proposals and history in Governance → Legal Documents, and as a preview in
>   the editor. A new proposal now starts from the built-in text with its
>   headings as `## ` lines. Published text that already had lines starting
>   `- ` now shows them as a list. Tests:
>   `backend/tests/test_legal_documents_history_attribution.py`,
>   `test_legal_revert_edit_migration.py`,
>   `frontend/src/pages/legal/legalMarkup.test.tsx` (XSS cases included),
>   `LegalPage.test.tsx`, `LegalDocumentsPage.test.tsx`.

Found driving W54 (`docs/workflow-review/W54-org-chart-and-legal.md`, W54-3 to
W54-5). Publishing, reverting and the permission split all work; these three
need an owner decision before anything is built.

- **W54-3 — A revert leaves no trace on the screen.** After "Revert to the
  built-in text", the published history reads "Replaced — published by …" and
  stops. Nothing says when the built-in text came back, or who restored it;
  only the audit log knows. So the history cannot do what the page says it is
  for: show what members saw on a given date. Fixing it needs a revert row or
  "replaced at / replaced by" columns, which is a migration.
- **W54-4 — Edits to someone else's proposal are not attributed.** A
  publisher may edit any draft. The card keeps "Sam Ortiz proposed this" with
  no sign of the edit, and the published history names only the publisher.
  - Option: an "edited by" column.
  - Option: publishers comment on a proposal rather than editing it.
- **W54-5 — Department text is plain paragraphs only.** A proposal starts
  from the built-in text flattened to plain text, and `/privacy` renders
  department text as paragraphs only. So headings become capitalised
  paragraphs and lists become lines starting with "- ". This is by design: no
  markup reaches a public page. The decision is whether to support a small,
  safe set (headings, lists) so that adapting the built-in text does not make
  the page look worse.

## Member Emails — An Opted-Out Officer or Nominee Hears Nothing for Email-Only Alerts (2026-09-30)

> ✅ **Resolved (2026-10-29), as the owner chose: give them in-app copies.**
> `app/services/officer_alert_copies.py` writes a bell entry for every officer
> each alert is about, whether or not they receive the email: low stock, the
> shelf-audit digest, NFPA retirement, Supplies to Replace and the automatic
> reorder request; member archived, the property return summary, a new store
> order, the directory-accounts digest, and an applicant withdrawing, going
> inactive or coming up for auto-purge. A recurring digest refreshes an unread
> entry instead of adding one per run. Two of the original items needed
> nothing: failed equipment checks already wrote a bell entry for every
> recipient, and the third-party nominee's accept-or-decline request already
> had one (`_record_nominee_bell_notice`). Behaviour that changed with it: an
> auto-purge warning, the shelf-audit digest and a withdrawal now count as given
> when every coordinator or manager has turned the email off, because the bell
> entries are the notice. The administrator view of who has opted out of what
> is resolved separately, below. Covered by `tests/test_officer_alert_copies.py`
> and `tests/test_prospect_auto_purge_warning.py`. The history below is kept as
> the record.
>
> ✅ **Resolved (owner decision 2026-11-01: add an opt-out view; built
> 2026-11-05).** **Member Email Opt-Outs**
> (`/communications/member-emails/opt-outs`), linked from **Member Emails &
> Texts** as "See which members have turned these off", lists the
> department's current members (active and probationary) who have turned off
> **Email Notifications** or any optional email, by the emails' own labels.
> **Show** narrows it to the members who will not be emailed one kind, and
> each choice carries that count, so an officer deciding whether to switch on
> **Require for every member** can see who it would reach. An opt-out from a
> kind the department already requires is marked _still sent_. Read-only:
> opt-outs stay the member's own choice. Gated like the policy page it sits
> beside — `settings.manage`, `organization.update_settings` or
> `notifications.manage`, no new permission — and backed by
> `GET /api/v1/email-templates/member-email-opt-outs`, which is org-scoped,
> paged (`limit` at most 200), carries no contact fields and is in the
> frontend's `UNCACHEABLE_PREFIXES`. Who counts as not emailed is decided by
> `email_policy.not_emailed`, tested to agree with `member_receives_email`
> for every kind, so the view cannot drift from the senders (CLAUDE.md
> pitfall #29). Covered by `tests/test_member_email_opt_outs.py`,
> `tests/test_member_email_opt_outs_integration.py` and
> `MemberEmailOptOutsPage.test.tsx`.

**Open (owner decision).** Since 2026-09-28 every member email is either always
sent or optional (`app/services/email_policy.py`), and a member's **Email
Notifications** switch, or their own switch for one optional email, stops it.
For most optional emails the in-app entry still arrives. For these it does not,
because they have no in-app copy:

- **Quartermaster duties** — low-stock, shelf-audit digest, gear due for
  retirement, supplies expiring, and failed equipment checks. The conditions
  still show on the Inventory screens, but nothing tells an opted-out officer
  to look.
- **The third-party nominee's accept-or-decline email** (`_notify_nominee`,
  under **Election notices**). A nominee who has opted out is never told they
  must accept before nominations close; the pending nomination shows only on
  the election page.
- **Membership and store administration** — if every officer opts out, nobody
  is told a member was archived or an applicant withdrew.

There is also no administrator view of which members have opted out of what.
Options: make these kinds required by default, give them in-app copies, or rely
on each department switching on **Require for every member** for them under
**Administration → Forms & Comms → Member Emails & Texts** (`settings.manage`
or `organization.update_settings`).

## FAC2-5 — The Cross-Facility Maintenance And Inspection Lists Showed At Most 100 Records (2026-10-11, resolved 2026-10-25)

**Resolved.** `GET /facilities/maintenance/page` and `GET /facilities/inspections/page`
return a page and the organization-wide total, with search and the tri-state
inspection `result` (`passed` / `failed` / `pending`) applied by the server. The
two cross-facility screens and the two facility-detail sections page through
them. The original `GET /facilities/maintenance` and `/inspections` list
endpoints are unchanged for other callers. Kept only because code and tests cite
it by name; history in `docs/app-review/facilities.md`.

## W56-4 / NOTIF2-6 — Notification Rules Could Not Be Edited or Deleted From the Screen (2026-10-12, resolved 2026-10-25)

**Resolved (owner decision: delete, with a warning).** Each rule on Notifications
→ Rules now has Edit and Delete. Because a trigger with no rule sends with its
defaults, and one with rules sends while any is on, the delete confirmation
says when removing the rule switches that notification back on or off for the
whole department, and the edit dialog says the same when the trigger changes.
Kept only because `NotificationsPage.ruleEdit.test.tsx` cites it; history in
`docs/workflow-review/W56-notifications.md` and `docs/app-review/notifications.md`.

## ELEC2-9 — Seven `default_*` Election Settings Are Accepted, Stored And Returned, But Nothing Reads Them (2026-10-13)

> ✅ **Resolved (2026-10-29), as the owner chose: wire a reader.** Election
> Settings has a **Defaults** section again, and the **Create Election** form
> starts from the saved values; with nothing saved it starts where it always
> did. The PATCH now refuses an unknown voting method, victory condition or
> quorum type, and the GET reads a value stored before that check (or a null)
> as the built-in. A default quorum, which the form has no control for, is
> shown on the form as a read-only line. Accepted limit: only the form reads
> the defaults, so an election created directly through the API still takes
> the schema's own. Covered by `tests/test_election_defaults.py`,
> `ElectionsPage.defaults.test.tsx`, `ElectionsSettingsPage.test.tsx` and
> `utils/electionDefaults.test.ts`. The history below is kept as the record.

`PATCH /elections/settings` accepts `default_voting_method`,
`default_victory_condition`, `default_victory_percentage`,
`default_anonymous_voting`, `default_allow_write_ins`, `default_quorum_type` and
`default_quorum_value`. The handler writes them into
`org.settings["election_defaults"]` and `GET /elections/settings` returns them
back — and that is the whole of their life. Nothing reads `election_defaults`
anywhere else in the backend (the service, the create path and the schemas do
not), no frontend code reads them (the only references are the type definition
and one test fixture), and the settings screen renders no control for any of
them.

The wiki already says so: _"there are no organization-wide election defaults"_
(`wiki/Module-Elections.md`, Election Settings). The API disagrees with it in
the one place a person or an integrator would look. A client that PATCHes
`default_voting_method: "ranked_choice"` gets a 200 and sees the value come back
on the next GET, which reads as "this is now my department's default" — and the
next election created still starts as simple majority. This is CLAUDE.md pitfall
#19 (a setting with no reader) in its API-only form: no screen misleads anyone,
which is why it is rated low, but the contract does.

**Not changed in the review pass that found it**, because both fixes alter the
public API or add a feature:

1. **Remove them** — drop the seven fields from `ElectionSettingsUpdate`, from
   `ElectionSettingsResponse`, from both handlers, and from the frontend
   `ElectionSettings` type. Consistent with the wiki. Senders are not broken
   (unknown keys on the request are ignored), but the GET response loses seven
   keys, and any `election_defaults` already stored in an organization's
   settings becomes dead data unless a migration clears it.
2. **Wire a reader** — have the create-election form seed its starting values
   from them, and add the missing controls to the settings screen. This is the
   feature the endpoint appears to promise; it also needs a decision on whether a
   stored default may override the form's own initial values for an officer who
   never touched the setting.
3. **Leave it and say so** — document the seven fields as reserved and unused in
   the API reference. Cheapest, and it leaves the trap in place.

Until one is chosen, the fields are harmless to set and useless.

## INT2-3 / INT2-4 — Integrations Connect Without Credentials, And The Catalog Never Updates Existing Rows (2026-10-16, INT2-3 resolved 2026-10-27)

✅ **Both resolved** — INT2-3 on 2026-10-27, INT2-4 on 2026-11-05 (below).

**INT2-3 — resolved (owner decision: require the credentials at connect).**
`POST /integrations/{id}/connect` now refuses PayPal without `client_id` and
`client_secret`, Documenso without `api_token`, Cal.com without `api_key`, and
Salesforce without `client_id` and `client_secret` (a 400 naming the missing
fields, as chat integrations already got). A blank value counts as missing, and
a credential already stored lets a reconnect through. Their config schemas keep
the credentials optional, because a partial settings update is validated
against the same schema, so the check is a list by type in the endpoint
(`_CREDENTIALS_REQUIRED_TO_CONNECT`). Covered by
`tests/test_integration_connect_required_fields.py`.

**INT2-4.** `ensure_catalog` only inserts rows an organization lacks. A catalog entry
promoted from `coming_soon` to `available`, demoted, or reworded keeps its seeded values
for every existing department, and no migration reconciles them. **Owner decision:**
decide which columns the catalog owns (status, description, category), then reconcile
them in a migration — noting that a status reconcile can change what a department sees as
connected — or accept that catalog changes reach new organizations only.

**✅ INT2-4 resolved (owner decision 2026-11-01: reconcile chosen columns;
built 2026-11-05).** The catalog owns `name`, `description` and `category`
outright, and `status` only between `available` and `coming_soon`
(`CATALOG_OWNED_COLUMNS` and `catalog_status` in
`app/api/v1/endpoints/integrations.py`). A row that is `connected` or in
`error` is the department's connection and keeps its status — so a demoted
integration a department has connected stays connected until it disconnects,
and reads coming soon from then on; nothing a department sees as connected is
changed by a catalog edit. `enabled`, `config`, the encrypted secrets, the
health columns and `contains_phi` (which the Claude MCP row derives from a
department setting) are never touched. Migration `7c41e9a2b6d8` applied the
rule, from a frozen copy of the catalog, to every row that existed; from then
on `ensure_catalog` applies it to a department's existing rows each time the
integrations page lists them, so the next catalog change reaches existing
departments without another migration. A row whose type the catalog no longer
lists is left alone. Covered by `tests/test_integration_catalog_reconcile.py`.

See `docs/app-review/integrations.md` → Pass 5.

## Finance — Dues: Overpayments, and Members Who Cannot See What They Owe (2026-10-14, overpayments resolved 2026-10-27, self-view and reminders resolved 2026-11-06)

Found driving W66 (`docs/workflow-review/W66-dues.md`, W66-3 and W66-4).

- **An overpayment is accepted silently — resolved 2026-10-27** (owner
  decision: warn and allow, and the excess is a donation). The Record payment
  dialog asks first; `record_dues_payment` refuses an overpayment unless the
  request carries `excessAsDonation`. With it, the dues are settled at the
  balance and the excess is a completed Fundraising donation under no campaign,
  from the member's donor record (created from their account if they have
  none). If the dues are already paid, the whole amount is the donation. A
  retried submission with the same reference records neither twice. Covered by
  `tests/test_dues_overpayment_donation.py` and `DuesPaymentDialog.test.tsx`.
- **A member cannot see their own dues — resolved 2026-11-06** (owner
  decision 2026-11-01: "My dues view + email reminders").
  - **Finance › My Dues** (`/finance/my-dues`, `GET /finance/my-dues`) needs
    only a session: it lists the caller's own dues — amount, paid, still owed,
    due date, status, any late fee charged, a late fee still to come and the
    date after which it is added, and the payments. Status and late fee come
    from the same rules the Treasurer's screen and the late-fee task use
    (pitfall #29). It is in the Finance navigation for everyone who sees the
    group.
  - The daily `dues_reminders` task emails a member once when their dues fall
    due within 7 days and once when they become overdue (naming any late fee
    and when it is added). Email only, never SMS (pitfall #18), as the new
    optional **Your dues** email kind (`dues_reminders`): on by default, and a
    member may turn it off; a department may make it required. Each is sent at
    most once per dues record (`member_dues.due_reminder_sent_at` /
    `overdue_reminder_sent_at`); a failed send is retried the next day. Only the
    member the dues belong to, while their account is current, is emailed.
  - **Accepted limits.** The overdue email goes only for dues that became
    overdue in the last 30 days, so the first run after an upgrade does not
    email everyone about dues long overdue that the Treasurer has dealt with
    by hand; such members are not reminded, and see the dues on My Dues. A
    member with no dues still sees the My Dues entry and an empty page. The
    `GET /finance/dues` list itself still needs `finance.view`. Tests:
    `tests/test_dues_terms_and_reminders.py`, `myDues.test.tsx`.

## Department Store — The Cart Does Not Survive a Reload (2026-10-15, resolved 2026-10-27)

**Resolved (owner decision: keep it in this browser).** The cart is saved in
the browser's local storage, per member and per order window
(`modules/storefront/utils/savedCart.ts`), and restored when the store loads.
Only each line's product, variant, personalization and quantity are kept;
names and prices are rebuilt from the current catalog, and a line whose
product or variant is no longer offered is dropped. A saved cart is cleared
when its order is placed, when its window is no longer open, and at sign-out
(`purgeLocalMemberData`), since station computers are shared. Each window keeps
its own cart, so with several windows open a reload shows the store's default
window's cart until the member picks the other window again. It does not follow
the member to another device. History in
`docs/workflow-review/W67-department-store.md` (W67-6).

## Medical Screening — A Screening With No Expiration Date Never Fell Due (2026-10-16, grading resolved 2026-10-25)

Found driving W71 (`docs/workflow-review/W71-medical-screening.md`, W71-1).

- **Resolved (owner decision):** a passed, completed or waived record with no
  `expiration_date` falls due `frequency_months` after its completed date —
  the frequency of the requirement it is linked to (even if that requirement
  is inactive), else of the requirement it is graded against. Its own
  expiration date still wins; with no frequency anywhere it stays compliant
  indefinitely. `_effective_expiration` in `medical_screening_service.py`
  holds the rule for both the compliance summary and the expiring list, and
  both screens mark such a date "by frequency". **Upgrade effect, accepted:**
  existing records saved without an expiration can change standing on the
  first read after upgrade.
- ✅ **Resolved (owner decision 2026-11-01: match by linked requirement;
  built 2026-11-04) — a record satisfies only the requirement it is linked
  to.** Grading, supersession (`superseded_record_clause`) and the expiring
  list all partition by `requirement_id`; a record linked to nothing counts
  toward nothing and is marked "Not linked to a requirement" on the Records
  tab, and the Edit dialog can now set or change the link. The frequency an
  undated record falls due by is its own requirement's. **Upgrade:** migration
  `d6906e3dd76c` links each unlinked record to its organization's one active
  requirement of the same type (with none active, to the one requirement of
  that type); a department with one requirement per type sees no change. A
  record whose type matches two or more requirements is left unlinked — it
  counted toward all of them before and counts toward none now, until an
  officer links it — and a record whose type matches no requirement counted
  toward nothing before either. Covered by
  `tests/test_medical_screening_linked_requirement.py`.
- ✅ **Resolved (owner decision 2026-11-01: compute in the tool; built
  2026-11-04) — the MCP `list_expiring_screenings` tool** now takes its rows
  from `get_expiring_soon(members_only=True)`, the Compliance tab's own list,
  so it includes screenings due by frequency and ones in their grace period
  (`due_by_frequency`, `in_grace_period`, `grace_period_ends`), and pages the
  window in Python rather than SQL; the window is bounded by `days` ≤ 365 and
  one current record per member and requirement.
- **Resolved 2026-10-25 — superseded records on the expiring list.**
  `get_expiring_soon` now leaves out a record a newer one of the same type
  supersedes for the same member or prospect, using the same
  `superseded_record_clause` the MCP tool uses, so the list and the count
  agree.

## Inventory — "Needs Attention" Means Two Things on One Dashboard (2026-10-23, resolved 2026-10-27)

**Resolved (owner decision: rename the queue).** The inventory dashboard's
work queue (pending returns, requests, write-offs, low stock, maintenance due,
overdue loans and deliveries, departure clearances) is now **Waiting for
action**. The headline tile keeps **Needs attention** and its count, which the
other administration hubs' frames share. The training guide follows; its two
screenshots of the queue (`05-97`, `05-132`) still show the old heading until
they are next captured. Covered by `InventoryAdminHub.test.tsx`. History in
`docs/workflow-review/W79-phone-pass.md` (W79-10).

## Public Portal — Three Statistics Fields Can Be Enabled but Always Publish Null (2026-10-21, resolved 2026-10-27)

**Resolved (owner decision: define each and wire it).**
`GET /api/public/v1/organization/stats` now computes all three, in
`app/services/public_stats_service.py`:

- **stations**: facilities of the "Fire Station" type, not archived. An
  EMS-only department, whose onboarding creates "EMS Station" facilities,
  reads 0 until its stations use that type.
- **total_calls_ytd**: calls in call tracking dated from 1 January to today in
  the department's timezone.
- **total_volunteer_hours**: whole hours over the same period, from approved
  admin hours, completed training, shift attendance and event attendance. An
  event check-in that also became an approved admin-hours entry or a training
  record is counted once.

Data Control's descriptions say the same. Covered by
`tests/test_public_portal_stats.py`. History in
`docs/workflow-review/W76-public-portal.md` (W76-6).

## RPT2-3 — The QR Check-In Analytics Dashboard Had A Reader And No Writer (2026-10-20, resolved 2026-10-25)

**Resolved (owner decision: record server-side).** The self-check-in page's
first load records one `qr_scan` per member per event (the data endpoint is
polled, and the officer's QR display page polls it too, so the page marks only
its first load and the server deduplicates). `POST /events/{id}/self-check-in`
records `check_in_success`, or `check_in_failure` with one of `not_open_yet`,
`closed`, `event_cancelled` or `attendance_locked`; a check-out, a repeat scan,
the phase-gate warning and a manual officer check-in are not counted. Rows
from before this change do not exist, so the dashboard starts from zero on
upgrade. `POST /analytics/track` and its unused client methods remain. Kept
only because code and tests cite it by name; history in
`docs/app-review/reports-analytics.md`.

## OPS-8 — Recording A Payment Against Your Own Dues Has No Separation Guard (2026-10-04)

> **✅ Resolved 2026-10-11 (FIN-4 owner decision: same-person guard on every
> disbursement, no new role).** `record_dues_payment` now calls
> `assert_different_person(recorded_by, dues.user_id, ...)` before touching the
> ledger, exactly as proposed below; an unattributed (`recorded_by=None`)
> reconciliation still passes. The operational cost described below is the
> accepted consequence: a treasurer's own dues are recorded by another
> `finance.manage` holder. Covered by
> `tests/test_dues_payment_guards.py::TestRecordingYourOwnDuesIsRefused`. The
> text below is the original finding, kept for the record.

`FinanceService.record_dues_payment` accepts a `recorded_by` and appends to the
dues ledger, re-deriving the member's paid total — a money settlement. It does
**not** call `assert_different_person`, so a `finance.manage` holder can record
a payment against their own dues with no second person involved.

Three things make this a real asymmetry rather than a judgement call about
scope:

- **Its exact analogue is guarded.** `StorefrontService.record_payment` carries
  the check, with a comment explaining that it belongs on the shared engine
  rather than the wrapper because the engine is also reachable directly
  (`POST /orders/{id}/payments`) — the SF-6 finding. Dues payment recording is
  the same shape and has no such guard.
- **Its sibling on the same record is guarded.** `waive_dues` compares
  `waived_by` against `dues.user_id` and refuses. So waiving your own dues is
  blocked while recording a payment on them is not.
- **The exemption mechanism already exists.** `assert_different_person` no-ops
  when either id is missing, and `recorded_by` is `Optional`, so an
  out-of-band/reconciliation path would pass through untouched exactly as the
  storefront's `actor_id=None` path does.

`tests/test_money_separation_of_duties.py` reflects the gap: it asserts a
member cannot waive their own dues and has no case for recording a payment on
them.

**Why it is here rather than fixed.** It changes a money workflow, and the
operational cost is the one OPS-1 already recorded for admin hours: a treasurer
paying their own dues in cash at a meeting would no longer be able to record
it, and in a single-officer department nobody else can. The owner's 2026-08-09
decision chose option (a) — block self-dealing — for an enumerated set of paths
that did not include this one, so extending it is a decision rather than a
correction. The fix itself is one line mirroring the storefront call:

```python
assert_different_person(
    recorded_by, dues.user_id, action="record a payment on", record="dues"
)
```

## SF8-04-2 — A Storefront Order Status Update Could Settle A Payment From A Stale Read (2026-10-12, resolved 2026-10-25)

**Resolved (option 1, narrowed).** `update_order_status` reads the order with
`for_update=True` when, and only when, the target status is `PAID` — the one
transition that can write `amount_paid` — so routine status changes still do
not queue behind a row lock. Kept only because `storefront_service.py` and
`tests/test_storefront_payment_race.py` cite it by name; history in
`docs/security-review/SF-04-storefront-payments.md`.

## FIN8-05-1 — Deciding A Budget Request Had No Separation-Of-Duties Guard (2026-10-12, resolved 2026-10-26)

**Resolved (owner decision: refuse, no single-officer exception).**
`FinanceBudgetRequestService.decide_request` refuses a decider who submitted
the request or owns its line, with the same check `review_request` already
made; another `finance.manage` holder has to decide it. A department with one
finance officer grants the permission to a second member. Kept only because
code and tests cite it by name; history in
`docs/security-review/FIN-05-finance-approvals.md`.

## CI-1 — Backend Lint's Pinned `flake8`/`isort` Have Drifted From `requirements.txt` Again (2026-10-12) — ✅ FIXED (2026-10-25)

`.github/workflows/ci.yml`'s Backend Lint job installs
`flake8==7.3.0`/`isort==9.0.1` explicitly (its own comment at lines 110-121
explains why: an earlier drift let "CI was green against a toolchain no
developer actually ran"). `backend/requirements.txt` currently declares
`flake8==7.4.1`/`isort==9.0.2` — a developer running `pip install -r
requirements.txt` and then `flake8`/`isort` locally is not running what CI
runs, which is exactly the failure mode the workflow's own comment warns
against. `black==26.5.1` is in step with both.

Found incidentally during security review SF-04 pass 8 (2026-10-12) while
installing the completion gate's linters at CI's pinned versions — not a
storefront-specific finding, flagged for whichever pass next touched
`requirements.txt` or the workflow file to resolve.

**Fixed in security review CI9-33 (core infrastructure, pass 9,
2026-10-25):** by that point `backend/requirements.txt` had also moved
`black` to `26.10.1`, widening the drift to all three tools. Re-ran all three
linters against the full `app/ tests/ alembic/` tree at the newer
(`requirements.txt`) versions first — clean at `flake8==7.4.1`,
`black==26.10.1`, `isort==9.0.2` — then bumped `.github/workflows/ci.yml`'s
pin to match rather than reverting `requirements.txt` backward, so a
Dependabot-style forward bump doesn't have to fight this pin again. See
`docs/security-review/CI9-33-core-infra.md`.

## LOC-37 — A Room Tag Tapped With An Expired Session Loses The Room (2026-10-04, resolved 2026-11-05)

> ✅ **Resolved (owner decision 2026-11-01: return to the room; built
> 2026-11-05).** Both check-in landing pages, `/locations/:locationId/check-in`
> and `/events/:id/check-in`, are now wrapped in their own bare
> `<ProtectedRoute>` — authentication only, no module and no permission gate —
> in `modules/facilities/routes.tsx` and `modules/events/routes.tsx`.
>
> **One correction to the analysis below.** Both routes already sat under the
> layout route's bare `ProtectedRoute` in `App.tsx`, so a visitor with **no**
> session was already sent to `/login` with `state.from` and came back. The
> room was lost on the other path: a phone still carrying `has_session` from
> a session that had lapsed. There `ProtectedRoute` waits on `loadUser()`, its
> `GET /auth/me` 401s, the refresh fails, and `handleExpiredSession` leaves
> with a full page load to `/login`, which can carry no router state. The
> route-level wrap makes the sign-in each page promises its own, so moving one
> out from under the layout cannot drop it; the fix for the lost room is the
> second half:
>
> - `handleExpiredSession` (`services/apiClient.ts`) now redirects to
>   `/login?from=<path+query+hash>` via `loginPathReturningTo`, for every page
>   but `/` and `/login` itself — the same return `ProtectedRoute` already
>   gave a signed-out visitor, now also given to an expired one.
> - `postLoginRedirect(state, search)` (`utils/postLoginRedirect.ts`) reads
>   `?from=` when the router state names no page; router state wins. Both go
>   through one check: a path beginning with a single `/`, with no backslash
>   (which a browser reads as `/`, so `/\host` is `//host`) and no control
>   character; a `?from=` is also parsed against a throwaway origin and must
>   stay on it. The backslash rule is new for router state too — before it,
>   `{ from: { pathname: '/\evil.example' } }` passed the check.
>
> The OAuth sign-in buttons still leave the app for the provider and come back
> to the dashboard, with or without `from`, exactly as for any other protected
> page; nothing about that changed here. Covered by
> `modules/facilities/checkInRoutes.test.tsx`, `utils/postLoginRedirect.test.ts`,
> `services/apiClient.test.ts` and `pages/LoginPage.test.tsx`.

`/locations/:locationId/check-in` is where a room's NFC sticker lands a member's
phone. It is the **only route in the app entered cold from a physical object**
rather than from inside a live session, which makes it both the likeliest to be
hit with no valid session and the worst at handling it.

The route carries no `ProtectedRoute`
(`frontend/src/modules/facilities/routes.tsx`). So a member whose session has
expired renders the page, which calls `GET /locations/{id}/display`, receives a
401, and is hard-redirected by `handleExpiredSession`
(`frontend/src/services/apiClient.ts:207`) via
`window.location.href = '/login'`. That is a full page load carrying **no
`state.from`**, so `postLoginRedirect` falls through to its default and the
member arrives at the dashboard. To check in they must walk back to the door and
tap the sticker again.

The machinery to do this correctly already exists and is used everywhere else:
`ProtectedRoute` redirects with `<Navigate to="/login" state={{ from: location }} replace />`,
and `postLoginRedirect` reads that, validates it against open-redirect, and
returns `pathname + search + hash`. This route simply never reaches it.

**Why it is here rather than fixed.** The obvious fix is to wrap the route in a
bare `<ProtectedRoute>`, which gates on authentication alone and so preserves
the route's documented intent exactly — no module gate, no permission gate,
because a room tag must work in Locations mode as well as Facilities mode and
any member may check in. But `/events/:id/check-in`, which this page forwards to,
is ungated in precisely the same way. So this is a convention shared by both
check-in landing pages rather than a one-route slip, and the fix belongs to both
at once. It is also a change to the session/redirect flow, which this
repository's standing instructions put behind an explicit confirmation.

**Bounded.** Nothing is exposed and nothing errors — the endpoint's own auth
dependency is what actually protects the data, and it holds. The cost is a
member standing at a door, sent to a dashboard, with no indication that tapping
again after signing in is what they need to do.

## MS2-7 — A Lapsing Waiver Was Counted As Expiring Soon But Never Listed (2026-10-05, resolved 2026-10-25)

**Resolved (owner decision: list it).** `_grade` and `get_expiring_soon` read
one `_SATISFYING_STATUSES` (passed, completed, waived), so the count and the
list agree; the list now returns each row's `status`, and the Compliance tab
marks a waiver. Kept only because code and tests cite it by name; history in
`docs/app-review/medical-screening.md`.

## Training — Online Knowledge Tests Have No Owning Feature In The Security Rotation (2026-10-06, resolved 2026-10-29)

Found by security review SKT-19 pass 7
(`docs/security-review/SKT-19-skills-testing.md`, pass 7 cross-feature scope
note), while reviewing Skills Testing. `feat(training): online knowledge
tests with a question bank and auto-grading` (`b310f532`) added a
substantial new surface — `app/api/v1/endpoints/knowledge_tests.py`
(1,147 L, mounted at `/training/knowledge-tests`), `app/models/knowledge_test.py`,
`app/schemas/knowledge_test.py`, and migration `7c2e9a41b6d3` (three new
tables: `knowledge_tests`, `knowledge_test_questions`,
`knowledge_test_attempts`). Members sit a test online and the server grades
it and credits a linked `knowledge_test` requirement through the same
`update_requirement_progress` path an officer's hand-entered score uses.

This file is not named in any feature's declared scope: not Feature 19
(Skills testing — `skills_testing.py` and its service/schema/model only),
not Feature 17 (Training core — `training.py`, `training_programs.py`,
`training_sessions.py`), and not Feature 18 (Training extended —
`training_submissions.py`, `training_enhancements.py`, `training_waivers.py`,
`external_training.py`, `course_cohorts.py`, `course_syllabus.py`). It
merged (2026-10-06 09:32 UTC) before Feature 18's pass 7 merged (16:09 UTC)
without being added to either Training feature's scope line, so neither
pass reviewed it, and the rotation's checklist (auth coverage, permission
fit, tenant isolation, injection, data exposure, abuse resistance, schema
integrity) has not yet been run against it. The commit message describes
org-scoped FK validation on the requirement link (XC-1) and a frozen-per-attempt
paper design, but a self-description in a commit message is exactly what
this rotation exists to verify independently rather than accept.

**Resolved (2026-10-29, security review TR-17 pass 12).** The three files
(plus `app/schemas/knowledge_test.py`) are now in Feature 17's declared
scope and received their first full pass against all seven checklist
dimensions — see `docs/security-review/TR-17-training-core.md`'s **Pass 12**
section. Clean: every one of the 13 routes carries an auth dependency and the
correct permission (`training.manage` for every bank write, self/officer
split for attempts), every query is org-scoped or XC-1-validated, answer
secrecy holds under direct trace (no path reaches `correct_option_ids` before
submission), the attempt cap and the start-attempt dedup both lock before
they read (Pitfall #27), and migration `7c2e9a41b6d3` is `create_all`-
tolerant with both `SET NULL` columns nullable. No fix was needed. One
process gap was found and corrected: this surface's own guard tests
(`tests/test_knowledge_tests.py`, `tests/test_training_knowledge_test_score.py`)
did not match training-core's scoped completion-gate filter
(`pytest tests/ -k "training or compliance"`), so they had never actually run
under that gate; the filter is now `"training or compliance or
knowledge_test"`.

## DOC-31 — A Document Delete's New Receipt-Reference Guard Reads Without Locking The Row It Checks (2026-10-23, resolved 2026-11-05)

Found by security review DOC-10 pass 11
(`docs/security-review/DOC-10-documents-legal.md`, pass 11, DOC-31). An
owner-direct change landed between pass 10 and pass 11 that makes
`DocumentsService.delete_document`/`delete_folder` refuse to delete a
document that is the receipt on a purchase request or expense report once
that record has left `DRAFT` — closing a prior silent-data-loss gap where the
`SET NULL` foreign key let the receipt reference disappear with no trace.

The new check (`_release_document_references`) reads the referencing
`PurchaseRequest`/`ExpenseReport` rows with a plain `SELECT`, not
`.with_for_update()`. If another transaction submits that same request past
`DRAFT` between this read and the deleting transaction's commit, the delete
can still proceed and the request ends up referencing a document that no
longer exists — the original failure mode, reached through a race instead of
through the missing check. The window is one request's own transaction, and
the worst case is no worse than the pre-pass-11 behavior; this is an unclosed
gap in the new guard, not a regression.

~~**Not fixed.** Closing it means taking a locking read
(`.with_for_update()`) on the referencing `PurchaseRequest`/`ExpenseReport`
rows inside a document-delete transaction, which raises a lock-ordering
question against Finance's own locking conventions (Pitfall #27) that a
documents-feature review pass should not decide unilaterally — Finance and
Documents would need to agree on one order before this can lock safely
without risking a new cross-feature deadlock.~~

**✅ Resolved (owner decision 2026-11-01: agree a lock order and lock; built
2026-11-05).** One order now covers both features, written once in the
"canonical lock order" note at the top of `app/services/documents_service.py`
(FAC-35's note, extended): document folder, then document, then the record
that points at the document — a facility reference, or a purchase request,
expense line or expense report.

- **The guard locks what it reads.** `_release_document_references` reads
  every purchase request and expense line naming the document with
  `FOR UPDATE`, and their reports with a shared lock, all `NOWAIT`
  (`read_referencing_rows_nowait` in `app/utils/document_locks.py`). A
  request submitted after the delete's snapshot is now seen and the delete
  refused; a submit arriving after the guard waits for the delete, and finds
  the draft's receipt gone, as a draft's may. Requests and lines are locked
  exclusively because the `SET NULL` key writes them when the document goes:
  a shared lock upgraded at that write deadlocked against a waiting submit.
- **The delete never waits on a finance row or a minutes row.** A finance
  writer can hold its record and then need the document (the foreign key
  check on a receipt), and minutes lock their own row and then write their
  library copy, so a delete waiting on either could close a cycle. A row
  another transaction is changing makes the delete refuse with "being changed
  right now; try the delete again in a moment" (400) instead of waiting.
- **Finance takes the document side first where it will reference one.**
  Claiming a purchase back share-locks the receipt it copies before locking
  the purchase (`lock_documents_for_reference`), and both receipt uploads
  share-lock Finance > Receipts before the request or report
  (`DocumentsService.lock_finance_receipts_folder`); the new document's
  foreign key would otherwise take that lock last. Submitting, approving,
  cancelling and paying touch no document and take nothing from the first
  two levels. Cash advances and check requests hold no document reference.
- **Two deadlocks found while agreeing the order are fixed too.**
  - _Finance against itself._ Submitting or paying a reimbursement report,
    and issuing or voiding the check that pays it, locked the report and then
    the purchase it claims back; cancelling or paying the purchase, and
    raising the claim, locked the purchase and then the report. Purchase
    first is now the order everywhere (`_lock_claimed_purchase` in
    `finance_service.py`), and the note records the whole Finance order:
    purchase, report, line, check.
  - _Minutes against a document delete._ Reopening minutes locks them and
    then flags their library copy; the delete held the copy and then cleared
    the minutes naming it, and with `published_document_id` unindexed that
    clear locked every minutes row in the department. Migration
    `c6b690cc33d6` indexes the column (no data change; skipped where the
    table or index already exists), and the delete now takes the naming rows
    `NOWAIT` and clears them by primary key.
- The finance locking reads need no migration: the foreign keys' indexes on
  `receipt_document_id` already make them touch only the referencing rows.

`tests/test_document_receipt_reference_race.py` runs each interleaving on two
real connections: a request and a report submitted after the delete's
snapshot keep their receipts, a submit after the guard waits for it, a delete
meeting a submit in flight refuses without waiting, and the reimbursement and
upload paths leave the purchase request unlocked while they wait for the
document side. All six failed against the unlocked guard.
`tests/test_cross_feature_lock_order.py` covers the two deadlocks: paying a
report while its purchase is being cancelled, and reopening minutes while
their copy is being deleted (both ended in MySQL error 1213 before), the
purchase-first order on submit and on issuing the check, and the delete
leaving unrelated minutes unlocked and refusing at once on minutes in flight.
All six failed before the fix.

## EC-17 — A Shift Report Stays Editable By Its Filing Officer After Approval (2026-10-26, resolved 2026-10-27)

**Resolved (owner decision: an edit sends the report back to review).**
`ShiftCompletionService.update_report` now returns a submitted report to
`pending_review` when its filing officer changes any field. A flagged report
always goes back once revised. An approved one goes back where the department
requires review; where review is off it stays approved, as a newly submitted
report would. Returning a report clears its reviewer and review date, which
vouched for the earlier text, and keeps the reviewer's notes. Re-saving
unchanged values keeps the approval. Training credit is keyed on the report, so
approving it again does not credit the trainee twice. The app's own screens
edit only drafts; this governs `PUT /shift-reports/{id}`. Covered by
`tests/test_shift_completion.py::TestAnEditedReportGoesBackToReview`; history
in `docs/security-review/EC-14-equipment-check-shifts.md`.

## W80 — Training Event Decisions (2026-11-08, resolved 2026-11-11)

From the training-event lifecycle pass
([`workflow-review/W80-training-event-lifecycle.md`](./workflow-review/W80-training-event-lifecycle.md)).
Decided and fixed in the same pass (#4169): over-credit is warned, not capped;
an approver on a roster cannot approve it; a schedule change that strands
check-ins is refused; a training-only waiver can name its requirements. The
items left open were decided by the owner on 2026-11-08 and are now fixed:

- **W80-11 — Postpone** (#4179, list badge #4188). `POST
/events/{id}/postpone`, three nullable columns on `events` (migration
  `09f0171ccf5e`), and a Postpone Event action on the event page. It clears
  check-ins and the credit they produced, keeps RSVPs, and notifies Going and
  Maybe with the old and new time.
- **W80-16 — Editing an event's time and its reminders** (#4181). Decision:
  reset them when the start moves. An edit that moves the start lets the
  reminders go out again; one that keeps it does not.
- **W80-8 — Recording one member on a past drill** (#4187). Decision: add the
  member, with times. Once check-in has closed, an attendance manager can add a
  member with arrival and departure times from the event page.
- **W80-9 — "0/0 sessions — Complete"** (#4185). Decision: not applicable. A
  session-attendance requirement with no session held in a member's window is
  not graded, and is left out of every compliance count rather than counted
  met. Departments with such members will see their percentages move.
- **W80-10 — Training waivers and "missed mandatory"** (#4182). Decision: yes,
  when the waiver covers the event. An active training waiver covering the
  event's date, and its linked requirements when the waiver names any, takes it
  off the list.

The review loop (see [review-log.md](./review-log.md)) advances through one area
per tick and appends findings. New "needs owner decision" items should be
mirrored here so they're visible outside the log. The parallel module-by-module
security audit tracks its rotation and per-module findings under
[`docs/module-audit/`](./module-audit/PROGRESS.md); its open decisions are
mirrored in the Multi-Tenant Isolation section above.

## LIFE-11 — Anonymizing a Member Leaves Their Separation Letter, With Home Address, in Documents (2026-11-10, app review A6 pass 6)

**Resolved 2026-11-23** (owner decision of that date: option 1 for the
letter, delete for the personal folder). Anonymisation and permanent delete
both call `app.services.member_documents.erase_member_documents` before they
change or remove the users row:

- The member's separation letters are **redacted in place**: the stored HTML
  loses the home address and the "Reason:" paragraph, and any remaining copy of
  the member's street line or stored status reason. The item list and values
  stay. They are rewritten rather than regenerated, because a regenerated
  letter would list today's property, not the property owed on the day of the
  drop. The member's name and membership number stay on the letter (owner
  decision 2026-11-23): it records what that person owes.
- Every folder the member owns under **Member Files** is deleted with its
  sub-folders and documents, through the same code as the folder delete; the
  files are queued on `pending_file_deletions`.

**Accepted residuals:** a letter saved before 2026-11-23 has no link to its
member, so it is found by its name, and, when the member has a membership
number, also by that number (current or previous) printed in it. A letter whose
name no longer matches (the member was renamed after the drop), or which does
not print the member's number, is not found and keeps the address. A letter in
a backup taken before the erasure is not changed.

The original entry follows.

Anonymization (`POST /users/{id}/anonymize`, `MemberAnonymizationService`)
scrubs the member's personal data from a long list of tables but touches no
`Document`. The property-return letter generated when the member was dropped is
filed in the leadership-only **Member Separations** folder, and its body states
the member's home address and the reason given for the separation. After an
erasure both remain readable to anyone with access to that folder.

A separation letter may be a record the department must keep: it states a
chargeable liability for property not returned. So this is a decision, not a
fix. Options:

1. **Redact on anonymization** — rewrite stored letters with the address and
   reason removed, keeping the item list and values.
2. **Delete** the letters with the rest of the member's personal data.
3. **Keep them as they are** and say so in the anonymization docstring and
   `docs/COMPLIANCE.md`, so a privacy reviewer is not told the member is fully
   scrubbed.

## PERM-13 — The Unattended Membership-Tier Advancement Scan Can Clear the Organization's Last Administrator's Rank Without Checking (2026-12-01, security review PERM-02 pass 19) — resolved 2026-12-01 (app-review ORU2-26)

**Resolved.** App-review's B21 orgs-roles-users pass 7 (commit `dca7b679b`)
fixed this with the exact shape this decision called for: the
continuity check now runs in `_advance_members` _before_ `_move_to_tier`, so
a protected member's tier is left where it was too (all-or-nothing, matching
every sibling writer), and the skip is surfaced as a new
`kept_for_administrator` count in `advance_all`'s returned summary and log
line. A DB-backed guard test
(`test_the_tier_scan_keeps_the_only_administrators_rank` in
`tests/test_orgs_roles_users_pass7_integration.py`, `pytest.mark.integration`)
proves it against real rows. Re-verified by security review (USR-07, pass 19) by reading the fix directly rather than trusting the app-review commit
message. The paragraphs below are preserved as the original finding.

Every writer that can clear `User.rank` guards against leaving the
organization with no administrator — `update_user_profile`'s rank/class
change (`app/api/v1/endpoints/users.py:2419-2430`) and
`member_status.py`'s tier-change endpoint (`:1443-1454`) both call
`assert_rank_change_retains_administrator` — except one:
`MembershipTierService._advance_members`
(`app/services/membership_tier_service.py:922-924`), the scan behind the
unattended scheduled tier-advancement task
(`app/services/scheduled_tasks.py:1447`) and the on-demand `POST
/users/advance-membership-tiers` endpoint (any `members.manage` holder may
trigger it). It clears a member's rank on a move into a tier resolving to
the legacy `administrative` class with no continuity check at all.

`MembershipTier.id` (`app/schemas/organization.py:883-888`) is a free-form
1-50 character string with no reserved-word validation, so an organization
is free to name a tier `administrative` with a `years_required` threshold —
a plausible real label ("after 25 years, move to an administrative/emeritus
status"). If that organization's sole administrator holds `members.manage`
only through their rank (e.g. `captain`, `fire_chief`) rather than through a
position, the next scan run — scheduled, or triggered by that same
administrator — silently clears their rank. Per
`admin_continuity_service.py`'s own module docstring, there is no in-app
recovery from that state: "Recovery from that state needs a database
administrator."

`tests/test_administrative_rank_restriction.py`'s
`TestAutomaticTierAdvancement::test_advancing_into_an_administrative_tier_clears_the_rank`
already exercises this exact code path (its own class docstring calls this
writer "the dangerous one," for the unrelated reason that an administrative
member must not silently keep rank-derived permissions) but only asserts
the rank clears — it does not check whether the member being advanced was
the organization's last administrator, so it would not catch this gap.

**The decision:** the fix changes the scan's control flow, not just its
wiring — it is not a drop-in guard call. `member_status.py`'s sibling guard
aborts the whole request (nothing is written) when continuity would break;
an unattended batch over the whole roster cannot raise out of its loop the
same way without abandoning every other member it would otherwise advance.
Needed: (a) moving the check before `_move_to_tier` so a protected member's
tier is left where it was too (matching every sibling writer's
all-or-nothing semantics, rather than leaving the tier moved with the rank
intact), and (b) how the skip should be surfaced, since the whole point of
this writer is that nobody is watching it run — a counter in the returned
summary (alongside the existing `off_ladder` count), a log line, an audit
event, or a notification to the department. Full finding:
`docs/security-review/PERM-02-permissions-roles.md`'s **Pass 19** section
(PERM-13).
