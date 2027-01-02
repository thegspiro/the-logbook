# Upgrading

Read this before pulling a new version into a running deployment.

## Check the configuration before you restart

<!-- video: 03-admin-22-preflight.mp4 -->

> **Video:** [Ask Before You Restart](https://www.youtube.com/watch?v=4W0lbHn_dwI)

<!-- /video -->

A configuration problem is normally discovered when the container refuses to
boot — which means finding it by losing the service. Ask first:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  run --rm --build backend python -m app.preflight
```

Exit `0` means the configuration starts, `1` means it does not and the
blocking items are listed, `2` means a value is malformed.

Two details of that command are load-bearing:

- **`--build`.** `run` uses the image that already exists; it does not build
  first. Without this you are checking the version you are replacing rather
  than the one you are deploying — and before the first upgrade that carries
  this tool, the old image has no `app.preflight` module at all.
- **The same `-f` files the deployment uses.** Compose merges values from
  every file given, so a bare `docker compose run` evaluates only the base
  development configuration: different `SECURITY_ENFORCE_HTTPS`, different
  `ENABLE_DOCS`, and an answer about a configuration nobody runs. Pass the
  identical `-f` set you bring the stack up with (or none, if the deployment
  uses a single file).

Blocking checks only run for `production` and `staging`, so a run in
development reports nothing regardless of how broken a production
configuration is. To test production values from elsewhere, add
`--as production`.

### Advisory items

Below any blocking items, preflight lists an **"Advisory, does not prevent
startup"** section. These are printed in the startup log too, and the service
boots with them — but each one names something that works worse than intended.

A localhost `FRONTEND_URL` used to be listed here. Since 2026-09-25 it
blocks startup instead — see
[`FRONTEND_URL` must be a public address](#frontend_url-must-be-a-public-address-2026-09-25).

### "I set it in .env and nothing changed"

A Docker Compose `environment:` block is a **whitelist**. A variable missing
from it cannot be set from `.env` at all — Compose does not warn, and the
application sees only its built-in default. When a blocking check fires,
preflight and the startup log both report whether each setting actually
reached the process:

```
SECURITY_REQUIRE_TLS   NOT PRESENT — using built-in default True
```

That line means the value is not arriving. Add the name to the backend
service's `environment:` block and confirm it lands:

```bash
docker compose config | grep SECURITY_REQUIRE_TLS
```

This applies to any hand-maintained compose file — including one managed by
Unraid's Compose Manager plugin, which keeps its own file under
`/boot/config/plugins/compose.manager/projects/<name>/`. Such a file does not
receive changes made to the compose files in this repository, so a setting
added upstream has to be added there by hand.

## Find the gaps before an upgrade gates on them

Rather than waiting for a boot to fail, ask which settings the compose file
cannot pass through at all:

```bash
docker compose run --rm --build \
  -v "$PWD/compose.yaml:/tmp/compose.yaml:ro" \
  backend python -m app.preflight --compose /tmp/compose.yaml
```

The path is read **inside** the container, so a host file has to be mounted;
point the `-v` source at whichever compose file the deployment actually uses.
It reports every setting that can block a boot and is absent from that file:

```
12 of 21 settings that can block a boot are absent from this file:
  ...
  SECURITY_REQUIRE_TLS
```

None of those are a problem on the day you run it. Each becomes one the
moment an upgrade starts gating on it, and the failure then looks like an
unexplained crash loop rather than a missing line. Add them to the backend
service's `environment:` block as `NAME: ${NAME:-<default>}`, keeping the
application's own default so nothing changes until you set it.

### Unraid (Compose Manager)

The plugin keeps its compose file and `.env` on the flash drive, and they are
the only copies — back them up before editing:

```bash
cd /boot/config/plugins/compose.manager/projects/<project>
cp compose.yaml compose.yaml.bak && cp .env .env.bak

docker compose run --rm --build \
  -v "$PWD/compose.yaml:/tmp/compose.yaml:ro" \
  backend python -m app.preflight --compose /tmp/compose.yaml
```

This file is written by hand and never updated by pulling this repository, so
it is the deployment most likely to fall behind a newly added gate. Run the
check before each upgrade.

## Before every upgrade: back up, and do not downgrade to fix a fork

<!-- video: 01-install-05-tls-upgrades.mp4 -->

> **Video:** [TLS and Safe Upgrades](https://www.youtube.com/watch?v=VywsX9wZBE8)

<!-- /video -->

<!-- video: 03-admin-12-operations.mp4 -->

> **Video:** [Upgrade Boundaries and Reset Limits](https://www.youtube.com/watch?v=SNt0ZkCBPC4)

<!-- /video -->

The backend applies database migrations itself when it starts, so the restart
_is_ the upgrade. Before it:

- **Back up the database, and separately back up `ENCRYPTION_KEY` and
  `ENCRYPTION_SALT`.** Sensitive fields are encrypted with them, so a restored
  database is unreadable without the keys that were in use when it was written.
- **If you apply migrations by hand** (`cd backend && alembic upgrade head`),
  run `alembic heads` first. It must print exactly one revision; two means the
  release itself has a fork, and it should be reported rather than repaired
  locally.
- **If the upgrade fails, do not delete the volumes.** `docker compose down -v`
  deletes the database and the uploads. Stop writes, keep the failed state,
  and follow [Recover from a failed upgrade](BACKUP.md#recover-from-a-failed-upgrade).
- **Never downgrade to "repair" a migration fork.** Several migrations
  deliberately do not reverse, and one loses data on the way down — the entries
  below name them. It also only goes so far back. On an installation that has
  been upgraded since before August 2026, `alembic downgrade` stops at
  `20260805_0001`, whose downgrade drops a column that a foreign key still
  uses. On one first installed later, it can stop as early as `2ab993dafede`
  (2026-12-04), because the foreign keys there have different names. To go
  back to an earlier release, restore the backup you took.

**On published release images** _(2026-12-06; updated 2026-12-15: first published as 1.0.0-rc.2, since rc.1 was never tagged)_: an installation
that runs the pinned images through `docker-compose.release.yml` upgrades by
changing `LOGBOOK_VERSION` (and checking out the matching release), then
pulling, running the preflight with `--pull never` instead of `--build`, and
starting with `--no-build`. `LOGBOOK_VERSION` is required with that overlay:
Compose refuses to start without it ("Set LOGBOOK_VERSION to the release image
tag"). A source-built installation is unchanged. A version tag is never
reused, so a fixed release is a new version, not a re-pull of the old one.
See [RELEASING.md](RELEASING.md#upgrade-and-roll-back).

## Changes that can stop an existing deployment from starting

Newest first. Every entry here is a change that was safe on a fresh install
and refused to boot an existing one.

### Inactive and On Leave become "not cleared to staff" (2026-12-29)

Nothing blocks a restart, but **members who could not sign in now can**.
Migration `d6f18b3a7c42` removes three account statuses and adds one:

| Before       | After                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------- |
| **Inactive** | Active (or Probationary), and not cleared to staff by an officer's decision              |
| **On Leave** | Active. Not cleared for the dates of the leave on file; with none, an officer's decision |
| **Retired**  | **Deceased**                                                                             |

- **Check everyone who was on Retired.** The status now means the member has
  died. For a living member, select **Undo it** on their profile after the
  upgrade, set their membership status to Life, and mark them **Retired** on
  their edit page.
- **After you upgrade,** open **Members → Clearance to Staff** and go through
  **Not cleared**. Nobody is emailed by the upgrade. Somebody who should not be
  able to sign in belongs on Suspended or Dropped.
- **An Inactive member's ID card works again**, and a deceased member's stops.
- **A Google or Microsoft account The Logbook manages is suspended** for each
  member who was on Retired, at the next account check. **Undo it** on a living
  member's profile gives it back.
- **The API** no longer takes or returns `inactive`, `leave` or `retired` as a
  member's `status`; `deceased` is new. Refused sign-ins now say why, once the
  password is right.
- **Saved settings that named a removed status** are rewritten: message
  audiences, reimbursement rules, saved reports and the Members page's numbers.

The downgrade puts back members who are still held by the conversion. One an
officer has cleared since stays Active.

### Senior waits for an officer, and tiers can ask for hours and calls (2026-12-29)

Nothing blocks a restart. Migration `e1c94b70a5d3` ticks **An officer confirms
each member** on a saved tier with the id `senior`, so the monthly run no longer
moves anyone onto it. Members who hold it keep it. New ones wait under
**Administration → Members → Tier Confirmations**. To have it automatic again,
clear the box under **Members Admin → Settings → Membership Tiers**. That page
can now also ask for total hours and total calls; no tier does until you set it.
The downgrade clears the box and drops the hours and calls.

### Physicals can carry a hard limit and a follow-up (2026-12-30)

Nothing blocks a restart and nobody's clearance changes. Migration
`b7d2c49e61a8` adds an optional hard limit to each screening requirement, blank
until you set it, and a follow-up note to each record. If your jurisdiction
voids a physical after a fixed time, set **Hard limit** on that requirement. The
downgrade drops every limit and follow-up note.

### Schedulers are emailed when a rig goes out of service (2026-12-30)

Nothing blocks a restart. Migrations `5449776f37e4` and `e512cc4b37ce` add one
nullable column each. From now on, taking a rig with shifts in the next 14 days
out of service emails everyone who holds `scheduling.manage`. Choose a **Repair
type** under **Scheduling → Settings → Notifications**, or officers are asked
for one each time they open a repair from a failed check.

### An officer confirms each new life member (2026-12-29)

Nothing blocks a restart, but **members stop reaching Life by themselves**.
Migration `b6e1a94d7c30` turns on **An officer confirms each member** for a saved
Life tier. Members who already hold Life keep it.

- **Check Members → Tier Confirmations each month,** and confirm those your
  department has granted Life.
- **To advance them automatically as before,** untick the box on the Life tier
  under **Members Admin → Settings → Membership Tiers**.

The downgrade removes the setting and the list of members set aside.

### Life members who still ride are graded on training (2026-12-29)

Nothing blocks a restart, but **compliance figures can drop**. Migration
`3d8f5b27c914` changes the built-in Life tier, which used to excuse everyone on
it from training. It now excuses only members who don't ride: administrative and
social members, and operational members marked **No longer rides**. An exemption
set up on any other tier stays as it was.

- **Before your next compliance report,** open each operational life member who
  has stopped riding on **Members Admin → Edit → Membership** and tick **No
  longer rides**. Nobody is marked by the upgrade. The box also keeps them off
  shift signup.
- **To excuse every life member as before,** clear **Only members who don't
  ride** on the Life tier, under **Members Admin → Settings → Membership
  Tiers**.
- **Administrative and social life members now count as life members** in
  compliance profiles, training requirements and Life ballots. A profile for
  **life** can now reach an administrative member it did not reach before.

The downgrade drops the box, and with it who was marked, and excuses the whole
tier again.

### Imported sign-ups no longer count as attendance on their own (2026-12-29)

Nothing blocks a restart, and nothing already imported changes by itself.
Migration `f97cbf00c822` adds the **Imported Sign-ups** list. When a historical
staffing roster is written, a past sign-up with no recorded time behind it is
listed there for an officer and does not count as attended until they answer. A
roster written before the upgrade is compared only when it is written again. The
downgrade deletes the list and its answers, and keeps the attendance and hours
officers recorded from it.

### The series-ending email gives the real date (2026-12-27)

Nothing blocks a restart. Migration `c7d25e8f1a36` rewrites the stored
**Recurring Series Ending Soon** email so it names the last date instead of saying "approximately
6 months". A template your department has edited is left alone: open it under
**Email Templates** and check that wording yourself.

### Reasons for meeting excusals are encrypted (2026-12-28)

Migration `f3a90c5e7b14` encrypts why each member was excused from a meeting.
Nobody's excusal changes.

- **`ENCRYPTION_KEY` must be set**, as it already must be for the backend to
  start. The migration checks before changing anything.
- **Stop the application while it upgrades**, as Docker Compose does.
- **Backups taken before the upgrade still hold the plain text.** Take a new one
  once the upgrade has finished.
- **Going back** needs the same key. `alembic downgrade b6d41f0e7c25` decrypts
  everything first, and stops without changing anything if the key is wrong or a
  reason has grown past 64 KB.

### Imported meetings stop counting toward voting until confirmed (2026-12-28)

Migration `b6d41f0e7c25` adds `attendance_review`, `attendance_confirmed_by`
and `attendance_confirmed_at` to `meetings`. It does not stop startup, but it
changes who may vote:

- Business meetings created by the Historical Data Import are marked as
  waiting to be confirmed, and voter rules leave them out until someone does.
  This includes imported meetings that were already approved.
- **Before the next election**, have the secretary confirm them at **Elections
  → Meeting Attendance → Past meetings**. The Elections pages show how many are
  left.
- Meetings recorded in The Logbook are unaffected.

Downgrading drops the three columns. The attendance rows stay, every imported
meeting counts again, and which ones had been confirmed is lost.

### Chiefs can confirm who is cleared to staff (2026-12-27)

Nothing blocks a restart. Migration `a5d17c3e9f42` creates the
`staffing_holds` table and adds the new `members.confirm_clearance` permission
to the built-in Chief, Deputy Chief and Assistant Chief positions. Nobody is
marked not cleared by the upgrade. If your department wants somebody else to
decide this, move the permission under **Role Management**. Anyone who holds
it must use two-factor authentication, with the usual grace period; the three
built-in Chief positions already had to.

A member on a leave of absence can no longer sign themselves up for a shift
inside the leave. Seats they already hold are not changed. A department can
allow it again, and choose what else being not cleared stops, under **Members
Admin → Settings → Clearance to Staff**.

Migration `f7b3c58d2e14` adds the columns that hold a warning before anyone is
marked. A new daily task, `clearance_watch`, runs at 05:50 department time. It
does nothing until a department turns on something under **What counts against
clearance** on the same settings page.

A new operational member who is probationary now starts not cleared to staff,
and is emailed why. Members already on the roster are not changed. To keep
adding probationary members who can staff at once, turn off **New probationary
members start not cleared** on that settings page. An integration that creates
members through `POST /api/v1/users` can send `already_serving: true` for
somebody who already staffs.

The **Grace Period (days)** box is gone from the Compliance settings page. It
was saved and never used. Each lapse now has its own grace period on the
Clearance to Staff page.

Migration `b2e64f0c9a75` turns the **Retired** membership status into a mark on
a Life member. Anyone on that status becomes a Life member marked Retired,
since the day the status was recorded, with **No longer rides** and **Exempt
from Compliance** ticked. The account status
**Retired** is not the same thing; see [its own entry](#inactive-and-on-leave-become-not-cleared-to-staff-2026-12-29).

- **Percentage quorums can drop.** Retired Life members no longer count toward
  quorum. If your bylaws count them, turn on **Retired Life members count**
  under **Minutes → Settings → Quorum**. Adopted minutes do not change.
- `retired` is no longer accepted as a `member_status`, in the member import or
  through the API. Import the member as `life`, then mark them Retired.

The downgrade drops the table, and with it the record of who was not cleared
and why. It gives members marked Retired their old membership status back.

### Only the IT Manager can change the mail server (2026-12-27)

A new permission, `system.manage_mail_server`, is needed to change the email
platform, server or sending account under **Settings → Email**. **No seeded
position is given it**: the IT Manager holds it through full access. The Chief,
the President and anyone else with Settings access keep the From name and the
on/off switch, and see the rest without being able to change it. To let another
position change it, add the permission to that position. There is no migration
and nothing saved changes.

Emails that carry a password, a sign-in link, a ballot or an applicant's status
link can no longer be scheduled for later. One that was already waiting is
marked cancelled instead of being sent; send it again from its own screen.

### Sign-in credentials saved in Settings are deleted (2026-12-26)

Migration `a91c5e7d2b48` deletes the client IDs, secrets and server address
that **Settings > Authentication** used to store for Google, Microsoft and
Authentik. No sign-in ever read them: the credentials in use are the
`GOOGLE_*`, `AZURE_AD_*` and `AUTHENTIK_*` settings in `.env`, which this does
not touch, and members keep signing in as before. The email settings'
Microsoft credentials are kept.

**This cannot be undone.** If the only copy of a client secret is in those old
boxes, note it down before upgrading; once upgraded, it is only in your
database backup.

### Going back after a dues reversal or a handled Zeffy payment (2026-12-26)

Nothing here blocks the upgrade. Three migrations add columns and change no
stored value: `c4e8a1d7f253` (Zeffy payments marked as handled), `d7b3f05c9e18`
(a member's dashboard choice) and `9e3b7c51d2a8` (reversed dues payments).

Going back is different. Restoring the backup you took before the upgrade is
still the way to do it. If you run `alembic downgrade` instead:

- `9e3b7c51d2a8` **stops** while QuickBooks still holds a dues payment whose
  reversal has not been exported. Export the days those payments were reversed,
  import that file into QuickBooks, then run the downgrade again.
- The same step then **deletes the reversed payments**, with who reversed them
  and why. The members' balances stay right.
- `c4e8a1d7f253` puts handled Zeffy payments back to **Needs review** and drops
  the notes. The audit log keeps them. A payment that was handled from
  **Awaiting confirmation** also comes back as **Needs review**.

### Evaluations, notes about people and private links are encrypted (2026-12-27)

Migrations `e839afc3b079` and `87d438b7c5da` encrypt what was still plain text:
performance evaluations, notes and reasons kept about members and applicants, a
trainee's comments on a shift report, and the links that approve a request, open
a calendar feed or sign a guest in without an account.

- **`ENCRYPTION_KEY` must be set**, as it already must be for the backend to
  start. Each migration checks before changing anything.
- **Stop the application while it upgrades**, as Docker Compose does. Links
  already sent keep working afterwards.
- **Backups taken before the upgrade still hold the plain text.** Take a new one
  once the upgrade has finished, and remove the old ones when you no longer need
  them to go back.
- **Going back** needs the same key. `alembic downgrade 82a1258150fe` decrypts
  everything first and stops, changing nothing, if the key is wrong or a note
  has grown past the 64 KB the previous release could store.

### Administrative aides to the Chief and the President (2026-12-28)

Nothing blocks a restart, and nobody's access changes. Migration
`3f9b6d20c8e7` inserts an **Administrative Aide to the Chief** and an
**Administrative Aide to the President** position for every department that has
none with that name or under the slugs `chief_administrative_aide` and
`president_administrative_aide`. Both are assigned to nobody. A position the
department already has under either slug or name is left alone. The downgrade keeps the
positions, so nothing linked to them is lost.

### Critical security alerts are emailed as they are raised (2026-12-23)

Nothing blocks a restart. No migration.

- **A new task, `critical_security_alerts` (every minute).** It emails the IT
  Manager, or the administrators if nobody holds the position. A host that runs
  the tasks from cron rather than the built-in scheduler needs the new line
  from `app/services/scheduled_tasks.py`; without it, a critical alert is only
  on the Security Alerts screen and in the weekly report.
- **Alerts already open are not emailed.**

### Startup refuses a database that holds data but no revision (2026-12-23)

The backend used to drop every table in a database with no `alembic_version`
row, or one stamped `20260118_0001`, taking it for a new installation. It now
looks first. If any table holds data it stops, names the tables and changes
nothing. An installation that starts normally today is not affected.

If it stops yours, the database's revision is missing. Restore a complete
backup made with `./scripts/backup.sh`, or put the revision back with
`alembic stamp <revision>` for the release that last ran on it. If `DB_NAME`
names another application's database, point it at an empty one.

`RATE_LIMIT_DEFAULT` is retired. It configured a second limiter that no route
used, so it never limited anything. A `.env` that still sets it starts, with a
warning asking for the line to be removed.

### The apparatus report settings table is deleted (2026-12-23)

Nothing blocks a restart. Migration `1c4857b759ad` drops
`apparatus_report_configs` and every row in it. It held schedules for apparatus
reports that were never sent, and no screen used it.

- **To keep the rows,** export the table before upgrading:
  `mysqldump <database> apparatus_report_configs`.
- **Rolling back.** The previous version needs the table. The downgrade creates
  it again, empty. Restoring the previous image alone does not.

### The Chief and the President can assign the other offices (2026-12-23)

Nothing blocks a restart. Migration `8e2d5c71a9f4` adds permissions to the
built-in Chief and President positions, so that they can give members every
office except IT Manager, Treasurer, Physicals Coordinator and, for the
President, Youth Firesetter Interventionist.

- **Chief:** `facilities.view`, `reports.manage`, `users.view_consents`,
  `scheduling.assign_outreach` and the three `history` permissions.
- **President:** `facilities.view_sensitive`, `inventory.check_view`,
  `users.view_consents`, `scheduling.assign_outreach` and the three `history`
  permissions.

A position from which `members.assign_positions` was removed is left alone. If
your department took one of these permissions away on purpose, take it away
again under **Role Management**. The downgrade removes all of them from both
positions.

### Duplicate dues, candidates and check results are settled (2026-12-22)

Migration `2d48f7a99f89` adds five unique keys. It settles stored duplicates
first, and one kind of duplicate stops the upgrade.

- **Can block startup: a member with two dues records on one schedule, both
  with money.** If each carries a payment, a waiver or a linked online payment,
  the migration stops with `member_dues holds more than one paid or waived
record for the same member and schedule` and lists the record ids. Which
  record should hold the payments is the treasurer's decision. On the previous
  version, move the payments onto one record, delete the other, and upgrade
  again. To look first:

  ```sql
  SELECT dues_schedule_id, user_id, COUNT(*) FROM member_dues
  GROUP BY dues_schedule_id, user_id HAVING COUNT(*) > 1;
  ```

- **Settled without asking.** An extra dues record nothing was paid on is
  deleted. An extra candidate row for the same member and position is deleted if
  it has no votes; one with votes is merged, so its votes count for the row that
  is kept. Two results for one line of an equipment check become one, keeping
  the fault if either was a fault, and the photos and notes of both.
- **Added.** Every organization without a **Medical Screening** document folder
  gets one.
- **Rolling back.** The downgrade drops the keys and columns. It does not bring
  back the deleted duplicates or remove the new folders.

### Form answers are stored as typed; uploads and signatures become documents (2026-12-22)

Nothing blocks a restart, provided `ENCRYPTION_KEY` is set as it already must
be: migration `c91b7e3a5d20` rewrites encrypted answers as well as plain ones.

- **Stored answers are unescaped once**, with the submitter's name and email
  and the event requests copied from a form (`O&#x27;Brien` becomes
  `O'Brien`). It runs in one transaction, so a failure changes nothing. The
  downgrade escapes them again.
- **A program that reads answers through the API must escape them itself**
  before putting them in a web page. They used to arrive already escaped.
- **File and signature answers sent before this version stay as text.** New
  ones are filed in a **Form Uploads** document folder, made when first needed.
  Rolling back leaves those documents and folders; the previous version shows
  such an answer as a list of the link's fields.

### The quartermaster is emailed about new inventory requests (2026-12-22)

Nothing blocks a restart.

- **Schema.** Migration `5a0c7e93d1b6` (on `d3a96f0c57e2`) adds
  `inventory_request_submitted` to the enums of `notification_rules.trigger`,
  `email_templates.template_type` and `scheduled_emails.template_type`. No
  existing row changes.
- **Behaviour.** A new gear request or return notice now emails the
  quartermaster and leaves a bell notice. It is on from the upgrade; to stop
  it, add an **Inventory Request Submitted** rule under **Notifications →
  Notification Rules** and switch it off.
- **Rolling back.** The downgrade deletes rows carrying the new value before
  narrowing each enum: a rule for this trigger, or an edited template.

### Physicals Coordinator position (2026-12-21)

Nothing blocks a restart, and nobody's access changes. Migration
`5d1a7c93e0b4` inserts a **Physicals Coordinator** position for every
department that has none under the slug `physicals_coordinator`, holding the
baseline member permissions and the three `medical_screening` permissions. It is
assigned to nobody. A position the department already has under that slug is left
alone. The downgrade keeps the position, so nothing linked to it is lost.

Whoever is given the position must sign in with multi-factor authentication, as
for any position that can read medical screenings.

### Waiver requests: the last-day escalation waits five minutes (2026-12-20)

Nothing blocks a restart. No migration.

- **A new task, `attendance_waiver_escalations` (every minute).** A training
  or business-meeting waiver request made on or after its warning day is now
  escalated to the Chief (and, for a meeting, the President) once it has
  stayed pending five minutes, rather than when it is filed, so a member who
  withdraws and asks again restarts the wait instead of alerting them each
  time. A request that would close before the wait ends, or within two
  minutes after, is still escalated when filed. The hourly closing-reminders
  sweep applies the same wait. A host that runs the tasks from cron rather
  than the built-in scheduler needs the new line from
  `app/services/scheduled_tasks.py`; without it, such requests are escalated
  only if they are filed close enough to closing to be told at once.
- **Requests already pending.** The previous image escalated these when they
  were filed, and the claim it recorded stops the new task telling the Chief
  again.
- **Rolling back.** The previous image escalates at filing again and ignores
  the new task. The claim table is unchanged, so nothing is sent twice.

### Grant overrun cover (2026-12-20)

Nothing blocks a restart, and existing requests are unchanged.

- **Migration `58196fa56cd7`** adds nullable `cover_budget_id` (a foreign key to
  `budgets`, `ON DELETE RESTRICT`), `grant_portion` and `cover_portion` to
  `purchase_requests` and `check_requests`, a nullable `qb_export_parts` to
  `check_requests`, and creates `grant_cover_approvals`. Every existing row
  keeps NULL in the new columns, which reads as "no cover". Each step is
  skipped when already applied or when `create_all` has not built the table.
- **Downgrade** drops the columns and the table, discarding stored splits and
  cover decisions; a document approved with a split would then read as charged
  wholly to its grant line.

### Restricted event audience and virtual events (2026-12-20)

Nothing blocks a restart, and nothing an existing member could see is hidden
by the upgrade.

- **Migration `b44fd2e5aeb9`** adds `events.is_restricted` (default false),
  `events.attendance_mode` (default `in_person`) and a nullable
  `events.virtual_meeting_url`, and creates `event_audience_entries`, which
  names the positions and the members added to or removed from a restricted
  event. Every existing event reads as unrestricted and in person from the
  server defaults, so there is no backfill. Each step is skipped when already
  applied or when `create_all` has not built `events` yet.
- **Downgrade** drops the table and the three columns. A restricted event then
  shows to every member again, and every event's virtual link is lost. Before
  rolling back past this revision, check which events are restricted and
  whether their titles or details should be seen department-wide.

### Screening visit charges (2026-12-18)

Nothing blocks a restart.

- **Migration `bb6823ce1398`** creates `screening_charges`, one row per
  screening visit (unique on `screening_record_id`), holding the visit date,
  the standard cost, an officer's override, the billing cadence and who paid
  the clinic. The table starts empty. Visits recorded before the upgrade have
  no charge row until their record is next saved; until then the cost
  forecast prices them from the requirement, as before.
- **Downgrade** drops the table, discarding every officer's cost override and
  payer choice. The previous release reads neither, so it boots.

### RSVP dietary and accessibility answers are encrypted (2026-12-18)

Migration `447f2eb8d66f` changes `event_rsvps.dietary_restrictions` and
`event_rsvps.accessibility_needs` from `VARCHAR(500)` to `TEXT` and encrypts
every answer already stored, with the same key as the rest of the encrypted
columns.

- **`ENCRYPTION_KEY` must be set when the upgrade runs** if any RSVP holds an
  answer. Without it the migration stops before changing anything and the
  backend does not start. An installation with no answers needs no key.
- **Do not lose the key.** These answers now read only with it, like the
  profile's Event Needs. `scripts/rotate_encryption_key.py` and
  `scripts/reencrypt_to_aesgcm.py` cover the two columns.
- **Anything reading the table directly sees ciphertext.** A report or query
  run against the database, outside the application, no longer gets the text.
- The downgrade decrypts the answers and restores `VARCHAR(500)`. It needs
  the same key: if any stored answer does not open with `ENCRYPTION_KEY` or
  `ENCRYPTION_KEYS_LEGACY`, it stops before changing either column, so roll
  the image back only with the key the upgrade ran under still configured.

### Volunteer setup time on outreach events (2026-12-17)

Nothing blocks a restart, and nothing changes for an event, request,
template or signup sheet that already exists.

- **Migration `c4e19a7d3b58`** adds three nullable integer columns with no
  default: `events.volunteer_setup_minutes`,
  `event_requests.volunteer_setup_minutes` and
  `event_templates.default_volunteer_setup_minutes`. Every existing row is
  NULL, which means no setup time. Each step is guarded, so a re-run changes
  nothing. `alembic downgrade` drops the three columns; setup times entered
  since are lost and signup sheets keep the start time they have.
- **Signup sheets.** A sheet now starts at the event's start less its setup
  time. A sheet moved by hand in Scheduling must match that time, not the
  event's own start, for an event that has a setup time.
- **Calendar edits of a request's event.** Changing the date, time or setup
  time of a calendar entry that came from a public request now also changes
  the request's confirmed date and moves the request's signup sheet. Before,
  only rescheduling from the request did. The requester is not emailed by a
  calendar edit.
- **API.** `POST /events`, `PATCH /events/{id}` and
  `PATCH /event-requests/{id}/schedule` accept an optional
  `volunteer_setup_minutes` (0 to 480). Template create and update accept
  `default_volunteer_setup_minutes`. The event, request and template
  responses carry the field. Omitting it leaves a stored value alone.

### Screening requirement prices (2026-12-17)

Nothing blocks a restart.

- **Migration `7ae174f4c2a9`** adds `standard_cost` (nullable),
  `position_costs` (nullable JSON) and `billing_cadence` to
  `screening_requirements`. `billing_cadence` is `NOT NULL` with a server
  default of `per_visit`, so every existing requirement is unpriced and
  billed per visit until a department changes it. Each step is guarded, so a
  re-run changes nothing. `alembic downgrade` drops the three columns and the
  prices entered since.

### Event attendance requirements (2026-12-19)

Nothing blocks a restart. Migration `9b25eda5923e` adds a nullable
`event_count_requirements` JSON column to `compliance_profiles`, and
`3c12c630ac5a` creates the empty `event_count_reminder_sends` table. Every
existing profile reads NULL, which means no event attendance requirement and
no reminder. Each step is skipped where `create_all` already built it. The
downgrades drop the column and the table, and with them every requirement a
department set and the record of which reminders were sent.

- **No reminder goes out until a department ticks Email quarterly reminders**
  on a requirement. A new daily task, `event_count_reminders` (09:20 in the
  in-process scheduler), sends only in the first seven days of each quarter of
  a requirement's year.
- **External crontab.** The in-process scheduler runs the task with no setup.
  An installation that triggers tasks itself instead calls
  `POST /api/v1/scheduled/run-task?task=event_count_reminders` daily at 09:20.
  That endpoint needs a signed-in System Owner (`system.run_tasks`): a bare
  `curl` with no session cookie or bearer token is refused with 401 and runs
  nothing, so a crontab line must send the credentials of a System Owner
  session. The header of `backend/app/services/scheduled_tasks.py` does not
  list this task yet.

### Reimbursement request training link (2026-12-24)

Nothing blocks a restart.

- **Migration `abe8f723731a`** adds nullable `training_course_id` to
  `reimbursement_request_types` and nullable `training_record_id` to
  `reimbursement_requests`, both foreign keys with `ON DELETE SET NULL`, with
  no backfill. No type names a course yet, so nothing already filed changes,
  and approvals made before the upgrade start no training record.
- **Downgrade refuses once a request has started a training record.** The
  previous release cannot say which record came from which request. The
  training records themselves are never removed. Restore the backup taken
  before the upgrade instead.

### Reimbursement request repayments (2026-12-24)

Nothing blocks a restart.

- **Migration `1c5c29f79f15`** adds nullable `member_left_on`,
  `repayment_due` and `repayment_settled_at` to `reimbursement_requests`,
  `member_left` to the request status, and the
  `reimbursement_request_repayments` table, with no backfill. Nothing already
  filed changes until the daily task below runs.
- **A new daily task**, `reimbursement_commitment_departures`, runs at 08:40
  department time. On its first run it records every member who already left
  (dropped, retired or archived) during a commitment, closes those requests
  and emails the finance office what each owes. A deployment that drives
  tasks from cron adds
  `40 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=reimbursement_commitment_departures`
  (with a System Owner session, as for the other tasks).
- **Downgrade refuses once a departure or repayment is recorded.** The
  previous release has no status or table for them. Restore the backup taken
  before the upgrade instead.

### Reimbursement request service commitments (2026-12-23)

Nothing blocks a restart.

- **Migration `dc096694675f`** adds a nullable `service_commitment` to
  `reimbursement_request_types` and nullable `commitment`,
  `commitment_accepted_at` and `commitment_accepted_by` to
  `reimbursement_requests`, with no backfill. Existing types ask for no
  commitment, so nothing already filed changes.
- **Downgrade refuses once a member has agreed to a commitment.** The columns
  are the only record of what they agreed to. Restore the backup taken before
  the upgrade instead.

### Reimbursement request deadlines (2026-12-19)

Nothing blocks a restart.

- **Migration `6c1e0b7d2f94`** adds a nullable `completion_window_days` to
  `reimbursement_request_types`, the deadline, extension, reminder and
  `expired_at` columns to `reimbursement_requests` (all nullable, no
  backfill), and `expired` to the request status. Existing types have no
  window, so no request already approved starts to lapse on upgrade.
- **A new daily task**, `reimbursement_request_deadlines`, runs at 08:30
  department time. A deployment that drives tasks from cron adds
  `30 8 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=reimbursement_request_deadlines`.
- **Downgrade refuses once a request has lapsed.** The previous release has
  no status for it and would show it as approved, with its budget hold
  already released. Restore the backup taken before the upgrade instead.

### Reimbursement request payouts (2026-12-19)

Nothing blocks a restart.

- **Migration `4482466aa0d2`** adds `payout_stages` to
  `reimbursement_request_types` (every existing type set to `[]`: one payment
  after completion), `paid` to the request status, the
  `reimbursement_request_payouts` table, and a nullable
  `reimbursement_payout_id` to `expense_reports` and `check_requests`.
- **Downgrade refuses once a stage is paid.** A paid stage has released part
  of its request's budget hold, which the previous release cannot represent,
  so `alembic downgrade` stops with an error rather than leave budget lines
  wrong. Restore the backup taken before the upgrade instead. Before any
  stage is paid, downgrade drops the payout plans, the stages and the links.

### Reimbursement requests (2026-12-17)

Nothing blocks a restart.

- **Migration `5999bec5c672`** creates `reimbursement_request_types`,
  `reimbursement_requests` and `reimbursement_request_documents`, and adds
  `reimbursement_request` to the `applies_to` enum of `approval_chains` and
  the `entity_type` enum of `approval_step_records`. Appending an enum value
  leaves stored rows as they were. Where `create_all` has not built a table a
  step needs yet, the step is skipped and `create_all` builds it from the
  models.
- **Downgrade loses data.** `alembic downgrade` drops the three tables, with
  every request and request type, and deletes the approval chains set up for
  reimbursement requests together with their steps and step records.

### Knowledge-test engine (2026-12-17)

Nothing blocks a restart on a database whose knowledge-test rows are
consistent, but this migration drops two columns the previous release reads,
so take the backup that [Before every upgrade](#before-every-upgrade-back-up-and-do-not-downgrade-to-fix-a-fork) asks for.

- **Migration `7523f55d879b`** creates ten tables (topic categories,
  question banks, scenarios, bank and requirement links, draw rules, attempt
  requirements, retake unlocks, evidence and evidence reservations) and adds
  columns to `knowledge_tests`, `knowledge_test_questions` and
  `knowledge_test_attempts`. New columns are nullable or carry a server
  default.
- **Existing rows.** `knowledge_test_questions.test_id` becomes nullable and
  a check constraint requires exactly one of `test_id` and `bank_id`; every
  existing question keeps its test and satisfies it. Each test's
  `requirement_id`, and each attempt's, is copied into the new link tables and
  the column is dropped. Existing attempts are numbered per member and test
  in the order they were started.
- **Rolling back the image needs the database backup.** The previous release
  reads `requirement_id` on `knowledge_tests` and `knowledge_test_attempts`,
  which no longer exists after the upgrade. `alembic downgrade` puts it back from each test's first linked
  requirement (a test linked to several keeps one), deletes every question
  that belongs to a bank rather than a test, and drops topics, banks,
  scenarios, draw rules, retake unlocks, per-question results and evidence
  rows (uploaded files stay on disk for the orphan sweep). Questions of the
  new types and attempts awaiting an officer's review survive, but the
  previous release cannot grade them.
- **API.** Test create and update accept `requirement_ids`; the single
  `requirement_id` is still accepted, but not both in one request.

### Grant spending goes through Finance (2026-12-17)

Nothing blocks a restart, and existing grant budgets keep their figures.

- **Migration `91eceb9010d2`** adds `amount_committed` (`NOT NULL`, server
  default 0), `qb_account_name`, `qb_offset_account_name` and
  `functional_class` to `grant_budget_items`; `source` (every existing
  expenditure becomes `manual`), `finance_entity_type` and
  `finance_entity_id` to `grant_expenditures`, with a unique constraint on
  the pair, which every existing row satisfies because both are empty; and a
  nullable, indexed `grant_budget_item_id` to `purchase_requests`,
  `check_requests` and `expense_line_items`, a foreign key with
  `ON DELETE RESTRICT`. `grant_expenditures.vendor` widens from 255 to 300
  characters. Steps on the finance tables are skipped where `create_all` has
  not built them yet; every step is skipped when already applied.
- **A grant budget line charged by Finance cannot be deleted** while a
  purchase request, check request or expense line points at it.
- **Recording, editing or deleting a grant expenditure by hand now needs
  `finance.manage`.** A role that managed grant spending with the
  fundraising permission alone loses those controls; grant it
  `finance.manage` if it should keep them.
- **Downgrade** drops the links, commitments and the finance provenance of
  expenditures (the expenditure rows stay, as ordinary ones), and truncates
  any vendor name longer than 255 characters before narrowing the column.

### One install per department, several on one host (2026-12-16)

No migration, and nothing blocks a restart. An existing install is unchanged.

- **Compose.** Every `container_name` in `docker-compose.yml` is now
  `${LOGBOOK_CONTAINER_PREFIX:-intranet}-<service>`, so with the variable
  unset the names stay `intranet-mysql`, `intranet-backend` and so on. A new
  `docker-compose.department.yml` publishes the frontend and public website on
  `127.0.0.1` only; nothing uses it unless `COMPOSE_FILE` names it.
- **`install.sh`.** New `--department <name>` and `--port <port>` options
  (also `LOGBOOK_DEPARTMENT`, `LOGBOOK_PORT`) write `COMPOSE_PROJECT_NAME` and
  `LOGBOOK_CONTAINER_PREFIX` (`logbook-<name>`), `FRONTEND_PORT`,
  `PUBLIC_SITE_PORT` (`<port>` + 1) and the three-file `COMPOSE_FILE`. A fresh
  `.env` also gets the `--public-url` origin appended to `ALLOWED_ORIGINS`, and
  is `chmod 600` before any secret is written. Re-running `install.sh` without
  `--department` on an existing `.env` changes neither.
- **Do not add `--department` to an existing single install.** Its data
  volumes are named after its current project (by default the directory name);
  a new `COMPOSE_PROJECT_NAME` would bring it up on new, empty volumes beside
  its data. Moving a single install onto a department layout is a backup and
  restore into a new install, not a re-run.
- **`scripts/setup-ssl.sh --port <port>`** writes a per-hostname site,
  `/etc/nginx/sites-available/logbook-<hostname>`, plus the shared
  `/etc/nginx/conf.d/logbook-shared.conf`, and refuses while the single-install
  site `/etc/nginx/sites-enabled/logbook` is enabled. Without `--port` it
  behaves as before.
- See [DEPARTMENT_INSTALLS.md](DEPARTMENT_INSTALLS.md).

### Hand-run migrations wait for the startup migration lock (2026-12-16)

No migration, and nothing blocks a restart.

- **What changed.** The backend already took the MySQL named lock
  `the_logbook_migrations` (`GET_LOCK`, 300-second wait) while it migrated at
  startup. `alembic upgrade head` run by hand (or by `install.sh`, which still
  runs it after `docker compose up -d`) now takes the same lock, so it waits
  for a startup migration to finish and then finds nothing to do, instead of
  running the same DDL alongside it. Alembic no longer imports the whole model
  registry for an upgrade (only for `alembic revision --autogenerate`). Two
  runs at once, each with the full registry loaded, could push the backend
  container past its memory limit and get it OOM-killed.
- **`scripts/universal-install.sh`** no longer runs `alembic upgrade head`
  after starting the stack; it waits for the backend's health check, and the
  backend migrates itself.
- **If a hand-run upgrade fails with** `Could not acquire migration lock
within 300s`, another process held the lock that long: check
  `docker compose logs backend` for a migration still running, and
  `SHOW PROCESSLIST` for long-running DDL, before retrying. A Docker upgrade
  needs no hand-run Alembic at all.
- **Rolling back.** The previous image's Alembic takes no lock.

### MySQL is healthy only once the application user can query over TCP (2026-12-16)

No migration. **This can stop the stack from starting:** every service that
waits on `db` being healthy waits until the new check passes.

- **What changed.** `database/healthcheck.sh` no longer runs
  `mysqladmin ping` as root over the socket. It runs `SELECT 1` over TCP
  (`127.0.0.1`) as `MYSQL_USER` with `MYSQL_PASSWORD` in `MYSQL_DATABASE`.
  Both Unraid templates now mount the script and use it, as
  `docker-compose.yml` and `docker-compose.arm.yml` already did. Before, the
  probe passed while MySQL's first-run bootstrap server was still up, and a
  dependent could start early and fail with `ERROR 1045` or `ERROR 2003`.
- **If `db` stays `unhealthy` after the upgrade**, the `DB_PASSWORD` in `.env`
  does not match the password the existing MySQL volume holds for `DB_USER`
  (the backend could not have connected either), or a compose file of your own
  does not pass `MYSQL_USER`, `MYSQL_PASSWORD` and `MYSQL_DATABASE` to the
  `db` container — the script exits at once without them. Run
  `docker exec <db container> sh /healthcheck.sh` to see the error.
- **Your own compose file:** copy both the
  `./database/healthcheck.sh:/healthcheck.sh:ro` mount and the
  `test: ["CMD", "sh", "/healthcheck.sh"]` line.
- **Rolling back.** The previous image's compose files restore the old probe.

### Backups: the restore drill runs inside the backup container (2026-12-16)

Nothing blocks a restart, and there is no migration.

- **Production compose.** The `backup` service sets `BACKUP_VERIFY_LOCAL=1`,
  no longer receives `MYSQL_ROOT_PASSWORD`, and is held to `mem_limit: 1024M`.
  The drill starts a private MySQL server inside that container and loads the
  dump there, instead of creating a `restore_verify_*` schema on the live
  database as root; the drill once ran the live MySQL out of memory and still
  reported success. A failed drill stays due on every run until one passes,
  whatever `VERIFY_EVERY_N_BACKUPS` a one-off run used.
- **`RUN_ONCE=1`** now exits with the run's result. Before this change it
  exited 0 whatever happened, despite the 2026-12-13 entry below.
- **`scripts/backup.sh`** on the host no longer runs the uploads inventory
  inside the backend container (it once got the backend OOM-killed). It starts
  a separate container from the backend's image, limited to 384 MiB, and
  archives uploads with `docker cp` and host-side `gzip`. Its dumps add
  `--no-tablespaces`.
- **Unraid is unchanged:** its sidecar still drills on the live `db`
  container with `MYSQL_ROOT_PASSWORD`.
- **Rolling back.** The previous compose file restores the old drill.

### Compliance: whether an excluded month's training counts (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `952e0f6eb47e` (on merge revision `e12586dea043`)
  adds `compliance_configs.count_excluded_month`, NOT NULL with server default
  0, so every existing row takes **Waits until the month closes**. Guarded on
  the table and column, so a re-run does nothing. The downgrade drops it.
- **Behaviour.** A department that leaves the current month out of compliance
  now has shifts, evaluations, session attendance and knowledge tests dated
  this month wait for the month to close, as training records already did.
  Before, those counted at once, so a member may read a little lower
  mid-month until the month closes or the department picks **Counts now**.
  A department that counts the current month sees no change.
- **Rolling back.** The previous image ignores the column.

### Ranked choice: the rule for a tie for last place (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `d24c57dfaceb` adds `elections.rcv_last_place_tie`,
  `String(20)`, NOT NULL with server default `earlier_rounds`, the rule the
  count already used, so existing elections keep their results. Guarded on
  the table and column; the downgrade drops it. Merge revision
  `e12586dea043` (no operations) rejoins it with `b0562b9f2e1c`.
- **Rolling back.** The previous image ignores the column and counts every
  election by `earlier_rounds`, so an election set to another rule recounts
  differently on the previous image.

### Medical clearance digest (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `ff74d198ae14` (on `28d4027b4355`) creates
  `medical_clearance_digest_sends`, unique on `(organization_id,
recipient_id, digest_date)`, and adds `medical_clearance_digest` to the
  enums of `notification_rules.trigger`, `email_templates.template_type` and
  `scheduled_emails.template_type`. No existing row changes; each step is
  skipped when its table is missing or the value or table is already there.
- **Behaviour.** Nothing is sent until a department sets the seat gate under
  **Scheduling Settings → General → Medical clearance** to warn or block and
  marks a seat. The daily task `medical_clearance_digest` runs at 06:20.
- **Rolling back.** The downgrade deletes rows carrying the new value before
  narrowing each enum (a disabled digest rule, an edited digest template),
  then drops the table.

### Historical import: business meetings (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `b0562b9f2e1c` (on `2a8162d2a25c`) adds the nullable
  JSON column `historical_imports.meeting_settings`. No row is backfilled; an
  import without settings detects them from its headers.
- **Rolling back.** The downgrade drops the column, losing only those
  settings. Meetings an import already created stay, and the previous image
  has no step to undo them, so delete them by hand if needed.

### Store sales-tax rate keeps a thousandth of a percent (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `dc537c0b4489` widens `store_settings.tax_rate` from
  `NUMERIC(6, 4)` to `NUMERIC(7, 5)`. Widening keeps every stored value, so
  nothing is backfilled; the step is skipped when the table does not exist.
  Merge revision `2a8162d2a25c` (no operations) rejoins it with
  `ff74d198ae14`.
- **Behaviour.** A rate such as 8.875% is now stored and charged as entered;
  before, it was saved as 0.0888 and orders were taxed at 8.88%. A rate saved
  before the upgrade is not corrected: a store whose rate has three decimal
  places should re-enter it under **Pricing and delivery** and save.
- **Rolling back.** The downgrade narrows the column back to four places, and
  MySQL rounds a five-place rate as it converts (8.875% becomes 8.88% again).

### Medical screening: duty clearance, and seats that need it (2026-12-14)

Nothing blocks a restart.

- **Schema.** Migration `aafef1947a51` adds three columns to
  `screening_requirements`: `required_for_duty` (NOT NULL, server default 0,
  so every existing requirement is unmarked), and the nullable
  `standard_reference` and `standard_component_key`, with a unique key on
  `(organization_id, standard_component_key)` that existing NULL rows satisfy.
  Migration `df95a3406a8d` adds the nullable
  `scheduling_module_configs.medical_clearance_positions` and
  `medical_clearance_enforcement`; NULL reads as no seats, enforcement off. No
  existing row is rewritten, and both downgrades drop what they added.
- **Behaviour, off until a department turns it on.** Nobody is cleared or
  refused anything until a requirement is marked **Required for duty** in
  Medical Screening and seats are marked under **Scheduling Settings →
  General → Medical clearance**. What members see of their own screenings
  defaults to **Requirements and due dates**, the previous behaviour.
- **Audit readers.** A clearance override (`shift_seat_clearance_override`)
  is hidden from audit log readers without `medical_screening.view`; an
  `audit.export` still carries it.
- **Rolling back.** The previous image ignores the new columns and the
  `medical_screening.member_view` settings key.

### Waiver requests: warnings before a request closes undecided (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `28d4027b4355` (on `5d393e8331be`) creates
  `attendance_waiver_closing_reminders`, one row per request listed in a
  warning, unique on `(request_id, stage, closes_on)`. A new, empty table, so
  no existing row is settled. The step is skipped when the table already
  exists or the tables it points at do not, so a re-run does nothing.
- **Behaviour.** An hourly task, from 8:00 on the department's clock, sends
  the deciders of a pending training or business-meeting waiver request a
  list two days before its last open day and on that day; on the last day
  the Chief (and, for a meeting, the President) are told too, and a member
  whose request waits on their answer or confirmation is reminded. Requests
  already inside their last two days when the new image starts are listed
  at the next sweep.
- **Rolling back.** The previous image does not read the table, and the
  downgrade drops it. The only loss is the record of which warnings went
  out, so a re-upgrade can warn about a request still inside its window a
  second time.

### Meeting minutes record the quorum bar with the result (2026-12-15)

Nothing blocks a restart.

- **Schema.** Migration `5d393e8331be` adds two nullable columns to
  `meeting_minutes`: `quorum_required` and `quorum_basis` (the description,
  such as "50% of 40 active members = 20 required"). Existing rows get
  NULL, so nothing is settled first. Each step is guarded, so a re-run does
  nothing. Its downgrade drops both columns.
- **Behaviour.** Every quorum check writes both columns beside `quorum_met`
  and `quorum_count`, and approved minutes report the bar as recorded instead
  of rebuilding it from today's roster. Minutes approved before the upgrade
  have no recorded bar and report today's, as before. With quorum checking
  turned off, a draft's stored result is cleared at its next check, so the
  minutes and their printed copy no longer state one.
- **Rolling back.** The previous image ignores both columns, but minutes
  approved on the new image sealed the two values into their approved
  version. The previous image rebuilds that snapshot without them, so those
  minutes read "Needs attention" in the approved-versions panel until the
  new image is back. If minutes were approved after the upgrade, roll back
  with the backup taken before it.

### Backups: a failed restore drill fails the run, and administrators are told (2026-12-13)

Nothing blocks a restart.

- **Behaviour.** `scripts/backup-sidecar.sh` now records a run as failed when
  its restore drill fails; before, the drill's failure was logged and the run
  recorded as a success. Administrators (`settings.manage`) see a red **The
  last backup failed** banner until a run succeeds, and **No backup has run for
  two days** when the sidecar has recorded no finished run in 48 hours. See
  [BACKUP.md](BACKUP.md).
- **If your drill was already failing quietly**, the banner appears after the
  first nightly run on the new image. Read `docker compose logs backup`.
- **Scripts.** A one-off `RUN_ONCE=1` run now exits non-zero when its drill
  fails. A cron job or monitor that treated exit 0 as success will now report
  that failure.
- **Rolling back.** The previous image ignores the failed status and shows
  neither notice.

### Public forms: a repeated submission is answered, not stored twice (2026-12-13)

Nothing blocks a restart.

- **Schema.** Migration `5c467f71e7e0` adds a nullable `submission_key` to
  `form_submissions` and `event_requests`, each with a unique key (per form,
  and per organization). Existing rows get NULL, which the unique keys allow,
  so nothing is settled first. Its downgrade drops the keys and columns.
- **One event request per form submission.** Migration `af7ce2cdcae0` adds a
  unique key on `event_requests.form_submission_id`. Where several requests
  already point at the same submission, the earliest keeps the link and the
  others have it set to NULL; no request is deleted. Its downgrade restores
  the plain index and drops the key, but does not re-link the requests it
  unlinked.
- **Behaviour.** The public form page and the outreach request endpoint send
  a random key with each submission. A repeat of the same answers (a double
  tap, a retry after a lost reply) gets the first submission's reply and
  stores nothing, runs no integration and sends no email. Nothing to
  configure.
- **Rolling back.** The previous image ignores both columns and both keys.

### Outreach reminders: roles still open, and one close-out reminder (2026-12-13)

Nothing blocks a restart.

- **Schema.** Migration `a7d3e95c1f42` widens `email_templates.template_type`
  with `outreach_unfilled_roles`. No existing row changes. Its downgrade
  deletes any row of that type before narrowing the column.
- **Template wording.** Migration `c4e81a6f2d93` rewrites the Event Request
  Status and Guest Headcount Reminder templates, but only rows still holding
  the previous default word for word. Rows a department edited are left
  alone. Its downgrade puts the previous wording back on rows holding the new
  one.
- **New scheduled task.** `outreach_unfilled_roles_reminders` runs daily
  (07:50 in the sample crontab). A deployment that drives tasks from its own
  crontab rather than the built-in scheduler needs that line added.
- **Behaviour, on by default.** Three days before an outreach event, its
  organizers and every Community Outreach Manager are told when its signup
  sheet still has essential roles open. The morning after, the guest headcount
  reminder becomes a close-out reminder: it also asks for "How it went", and
  now goes to the Community Outreach Managers as well. A completed request's
  status email now thanks the requester for having the department. Both
  reminders are switched and timed under Events settings → Outreach Reminders.
- **Rolling back.** The previous image ignores the new settings key and the
  new template rows. Downgrade both migrations first if the new template type
  has been saved.

### The Community Outreach Manager's assignment is limited to signup sheets (2026-12-12)

- **Permission.** A migration (`b7d2f4a91c35`) takes `scheduling.assign` off
  the seeded Community Outreach Manager position and gives it the new
  `scheduling.assign_outreach` instead. The new permission seats and removes
  members on a community outreach signup sheet and on no other shift, so the
  holder can no longer change who is on a duty shift. This supersedes the
  breadth described in the entry below.
- **Who is changed.** Every seeded Community Outreach Manager position holding
  `scheduling.assign` loses it and gets the new permission in its place,
  including one an administrator gave it to by hand: nothing in the stored
  position tells the two apart. A position an administrator had already taken
  `scheduling.assign` off gains nothing. Grant
  `scheduling.assign` again on the positions screen if your department wants
  this position to assign duty shifts. A position covered by `scheduling.*`
  is left as it is, as is any position a department created itself.
- **Downgrade.** The downgrade puts `scheduling.assign` back in place of the
  new permission on the same seeded position.
- **A signup sheet's date and time are changed on its event.** Editing a
  community outreach signup sheet in Scheduling can no longer change its date,
  start or end when the sheet belongs to an event or an event request: the
  save is refused and says to change the event (or the request's confirmed
  date), which moves the sheet with it. Other edits to the sheet are
  unaffected, and a sheet that had already been moved apart can be edited back
  onto its event's time. Rescheduling or postponing the event now also tries
  the sheet's waiting list.
- **Waiting-list emails are limited.** The "A seat opened up" email is sent to
  a member at most once per signup sheet in 24 hours, and at most three times
  across all sheets in 24 hours. Past that the member is still seated and
  still gets the in-app notice. Nothing to configure.

### Outreach: organizers can email a requester their status link (2026-12-12)

Nothing blocks a restart. Migration `f3c81d27a6e4` lets
`email_templates.template_type` and `scheduled_emails.template_type` hold
`event_request_status_link`, and adds the nullable
`event_requests.status_link_sent_at`. No existing row changes. Its downgrade
deletes template rows of that type, a department's edits included, and drops
the column.

- **No email goes out on its own.** The new template is sent only when an
  organizer presses **Email status link** on a request. It cannot be switched
  off, because the button would then do nothing; a department can edit its
  wording under Communications → Email Templates.

### Apparatus custom fields are removed (2026-12-12)

- **Schema.** A migration (`82352ca576a9`) drops the
  `apparatus_custom_fields` table and the `apparatus.custom_field_values`
  column. Any definitions or values created through the API are discarded;
  no screen ever showed them. The `/api/v1/apparatus/custom-fields` endpoints
  are gone.
- **Rolling back.** The previous image reads `custom_field_values`. To go
  back to it, run the downgrade (which rebuilds the table and column empty)
  or restore the backup taken before the upgrade.

### Unraid: `unraid-setup.sh` gives the backend's folders to uid 1000 (2026-12-12)

The backend image runs as uid 1000, but `unraid-setup.sh` handed `data/`,
`uploads/` and `logs/` to Unraid's `nobody:users` (99:100), leaving them
read-only to it: uploads, log files and audit archives could not be written.
The script now gives those three folders to uid 1000 and leaves `mysql/`,
`redis/` and the backups folder with 99:100. `unraid/update.sh`, run as root,
does the same for an installation set up earlier, before it rebuilds, and
creates `data/audit_archives` unless `.env` sets `AUDIT_ARCHIVE_DIR`. Run as
another user it changes nothing and prints the command; to fix the folders by
hand:

```bash
cd /mnt/user/appdata/the-logbook
chown -hR 1000:1000 data/ uploads/ logs/
```

### Unraid: audit archives move onto a host folder (2026-12-12)

Rows past `HIPAA_AUDIT_RETENTION_DAYS` are exported to `AUDIT_ARCHIVE_DIR` and
then deleted, so those files become the only copy of that history. On Unraid
the default was `./audit_archives` inside the container, which a rebuild or
image update throws away.

- **Compose Manager installs** (`docker-compose-unraid.yml`,
  `docker-compose-build-from-source.yml`): the default is now
  `/app/data/audit_archives`, inside the existing
  `/mnt/user/appdata/the-logbook/data` mount. The backend runs as uid 1000,
  so give it that folder (`unraid-setup.sh` now does this on every run):

  ```bash
  mkdir -p /mnt/user/appdata/the-logbook/data/audit_archives
  chown -hR 1000:1000 /mnt/user/appdata/the-logbook/data/audit_archives
  chmod 700 /mnt/user/appdata/the-logbook/data/audit_archives
  ```

  Skip this if you set `AUDIT_ARCHIVE_DIR` yourself in `.env`.

- **Community Applications template** (`the-logbook.xml`): a new required
  **Audit Archives** path maps `/mnt/user/appdata/the-logbook/audit_archives`
  to `/app/audit_archives`, and the container now refuses to start, naming
  that folder, when uid 1000 cannot write to it, as it already does for
  uploads and logs. Create it before updating:

  ```bash
  mkdir -p /mnt/user/appdata/the-logbook/audit_archives
  chown -R 1000:1000 /mnt/user/appdata/the-logbook/audit_archives
  ```

### The Community Outreach Manager can assign shifts; Recruitment events can open a signup sheet (2026-12-12)

- **Permission.** A migration (`e14ad4643db8`) adds `scheduling.assign` to the
  seeded Community Outreach Manager position, so its holder can seat members
  on the volunteer signup sheets they open. The permission is not limited to
  signup sheets: it also lets the holder assign members on duty shifts. The
  position is changed only where it still holds `events.manage` or
  `events.*`, and not where `scheduling.*` already covers it; one an
  administrator took event management off is left alone, as is any position
  a department created itself. Remove the permission on the positions screen
  if your department does not want it. The downgrade removes it from the same
  seeded position, including where an administrator had granted it by hand.
- **Hours for recruitment events.** New departments get a default mapping
  that credits a Recruitment event's hours to **Community Outreach**. An
  existing department has no mapping for Recruitment until it adds one under
  the event hour-tracking settings (or re-runs **seed defaults** there, which
  adds only what is missing); until then a recruitment signup sheet records
  who came and credits no hours.

### Full volunteer signup sheets have a waiting list (2026-12-12)

- **Table.** A migration (`99c298b044c6`) adds `shift_waitlist_entries`. It
  changes no existing table. Its downgrade drops the table, and with it every
  member's place in line; no seat is affected.
- **Behaviour.** A member can wait for a role whose seats are all taken on a
  signup sheet. When a seat frees, the member who has waited longest is signed
  up and told. That notice is sent, and emailed, even where the department has
  shift-assignment notices or their email switched off under Scheduling
  settings; a member's own shift-email preference still applies.
- Nothing to configure. Duty shifts have no waiting list.

### Fundraising campaigns get public web addresses; donor names move off the Support page (2026-12-09)

Nothing blocks a restart. Migration `d80173a8e14e` adds the nullable
`donations.public_name_requested` (the gift's **Name to show publicly**);
existing gifts are untouched and keep their review decisions. Migration
`45cdfe858df7`, building on it, adds the nullable
`fundraising_campaigns.public_slug`, gives every existing campaign an address
cut from its name (oldest first, `-2` for a repeated name, deleted campaigns
included), and only then adds a unique constraint on
(`organization_id`, `public_slug`), so rows already there cannot break it.
Both skip a step that is already done, and a database without the table. A
downgrade drops the constraint and both columns; rolling back the image alone
needs no database restore, because the older code ignores the new columns.

- **Approved donor names leave the Support page.** A department that showed
  them under **With thanks to** will find them on each campaign's own page,
  `/support/<address>`, linked from its card. The count of gifts still shows
  on the Support page. Tell whoever looks after the website before upgrading.
- The new pages go through the public listener's existing `location /`; no
  proxy change is needed. The sitemap names each listed campaign's page.

### The built-in scheduler runs daily jobs at their set times (2026-12-09)

Nothing blocks a restart, and nothing changes for a deployment that drives
scheduled tasks from its own crontab.

Without one, each daily, weekly and monthly task used to run when the backend
started and then every 24 hours (7 or 30 days) from that moment, so its hour
followed the last restart. Each now runs at the time listed for it in
`GET /api/v1/scheduled/tasks` (the `SCHEDULE` cron entries) on the
department's timezone from organization settings. Changing that timezone moves
the times without a restart.

- **Emails arrive at their set hour.** Reminders and digests that used to land
  at whatever hour the backend last restarted now arrive in the morning, for
  example the medical screening due-date reminder at 06:15.
- **A restart runs fewer tasks at once.** At startup, a task whose time has
  already passed today runs once, in case the backend was down when it was
  due; the rest wait for their time. A weekly task restarted on any other day
  waits for its next weekday, so one that was due while the backend was down
  for the whole of that day is skipped until the following week. The one
  monthly task, membership tier advancement (08:00 on the 1st), likewise
  waits for the next 1st, so a backend down from before 08:00 on the 1st
  until the next day advances no tiers that month. Tasks that repeat every
  few minutes or hours are unchanged.
- **A restart after a task's time runs it again.** Nothing records that
  today's run already happened, so a restart at 15:00 runs every daily task
  whose time has passed, including those that ran at their time that morning.
  A task that does not record what it sent, such as the low-stock alert
  email, sends it a second time that day. The same happens when another
  worker takes over the scheduler. _(No longer so since #5573.)_
- **Medical screening appointment reminders are hourly now** (#5093). The
  `medical_screening_appointment_reminders` task is checked every hour and
  sends only between 06:00 and 12:00 on the department's clock; repeat runs
  in that window send nothing new. An external crontab still on the old daily
  06:20 line keeps working, since 06:20 is inside the window; the header of
  `backend/app/services/scheduled_tasks.py` now gives an hourly line.

### Monthly training emails (2026-12-09)

Nothing blocks a restart. Migration `e4a7c2b9d1f3` is additive: it adds a
nullable `escalate_after_days` to `training_requirements` and a nullable
`monthly_emails` to `compliance_configs`, and creates two empty tables,
`training_unmet_since` and `monthly_training_email_sends`. Every existing row
reads NULL, which means no requirement escalates and every monthly email is
off. Each step is skipped where `create_all` already built it. Its downgrade
drops both columns and both tables, and with them every escalation limit,
the monthly email settings, and the record of which monthly emails were sent.

- **No email goes out until a department turns one on**, under Training
  Admin → Settings & Data → Compliance → Open compliance settings, in
  **Monthly training emails** on the Thresholds tab. A new daily task,
  `monthly_training_emails` (09:15 in the external crontab, and in the
  in-process scheduler), sends only on the first seven days of a month, and
  only the emails switched on there.
- **The member compliance notice task now records rolling last-met dates for
  every department.** `compliance_member_notices` used to stop early for a
  department with both of its notices off; it now records the date a member
  last met each rolling requirement first, because the monthly emails date a
  lapse from it. It still sends nothing a department has not turned on.
- **External crontab.** An installation that runs scheduled tasks from its own
  crontab rather than the in-process scheduler should add the line from the
  header of `backend/app/services/scheduled_tasks.py`.

### Youth firesetter cases: a child's age is encrypted (2026-12-09)

Migration `585c20727398` encrypts `youth_firesetter_cases.child_age`, which the
child's first name, the guardian's contact and the notes already were. It drops
the column's 0-to-17 check constraint, changes the column from `INTEGER` to
`TEXT`, and encrypts every stored age in place. The API still takes and returns
a whole number.

- **Stop the backend before migrating.** An old backend still serving during
  the backfill can save a case whose age is then left unencrypted until the
  case is next saved. An age changed while the backfill runs is not
  overwritten. See
  [Traditional Deployment](./DEPLOYMENT.md#traditional-deployment).
- **`ENCRYPTION_KEY` must be set when any case holds an age.** The backend
  needs it to start anyway; the migration refuses to write ciphertext without
  it rather than leave ages nobody can read.
- **Rolling back the image alone breaks the page.** The previous release reads
  the column as a number and cannot read ciphertext. Run the downgrade, which
  decrypts the ages and restores the column and its check, or restore the
  backup taken before the upgrade.

### Medical screening: a day-of reminder for appointments booked late (2026-12-07)

Nothing blocks a restart. Migration `bb4e71b335a0` lets
`email_templates.template_type` and `scheduled_emails.template_type` hold
`screening_appointment_day_of`. No existing row changes. Its downgrade deletes
rows of that type, a department's edits included.

- **Members and applicants may receive a new email.** The existing 06:20
  task, `medical_screening_appointment_reminders`, now also emails on the
  morning of an appointment that never got its day-before reminder: one booked
  after the previous day's run, or one the day-before run skipped because its
  confirmation had just gone out. The subject is "Reminder: your appointment
  is today". An appointment is still reminded once; one booked that same
  morning, or whose time has already passed, gets none. No new task or
  crontab line.
- **On by default** wherever the day-before reminder runs. To turn it off,
  switch off **Medical Screening Day-Of Reminder** under Communications →
  Email Templates; the day-before reminder is unaffected.

### History: station records (2026-12-07)

Nothing blocks a restart. Migration `face10790cf7` turns the History station
list into station records in place. Every column it adds to
`history_stations` has a server default or is nullable, so each existing
entry keeps its id, name, sort order and retired flag, and every event and
unit number keeps its station. It also creates four empty tables
(`history_station_names`, `history_media_station_tags`,
`history_document_station_tags`, `history_article_stations`) and adds
`show_stations`, off, to `history_public_settings`. Each step is skipped where
`create_all` already built it.

- **Every existing station becomes a draft.** Its name still shows on events
  and apparatus, but members cannot open its page until the Historian
  publishes it.
- **The department's website links a station only once a record is saved
  again.** An event or apparatus made public before the upgrade names its
  station as text until its public copy is refreshed; saving it as a minor
  edit does that without new clearance.
- **A downgrade drops every station detail.** Going back below
  `face10790cf7` drops the new tables and columns, and with them every
  address, date, description, research note, name over time, station tag,
  article link and publication entered since the upgrade, and the website's
  Stations switch. The list of names, and the stations on events and unit
  numbers, stay. It also deletes the stations' change history and clearance
  requests, since the stations keep their ids and a later upgrade would
  otherwise read an old approval as clearance for new content. Take the
  backup first.

### Medical screening: a day-before appointment reminder (2026-12-05)

Nothing blocks a restart. Migration `b911b3aee4e7` creates an empty table,
`screening_appointment_reminder_sends`, and lets
`email_templates.template_type` hold `screening_appointment_reminder`. No
existing row changes.

- **Members start receiving an email.** A new daily scheduled task,
  `medical_screening_appointment_reminders` (since 2026-12-09 checked hourly,
  sending only between 06:00 and 12:00 department time; an external crontab
  still on the old 06:20 entry lands inside that window), emails a member the
  day before a medical
  screening they are scheduled for. The first run after the upgrade reminds
  only appointments on the next day. The subject is "Reminder: your
  appointment is tomorrow"; the body names the requirement and the date,
  nothing about the result.
- **Applicants too, from 2026-12-07** (#5040). No migration and no new
  setting. From the next daily run, an applicant still in the pipeline
  (active, on hold or approved) whose screening is tomorrow gets the same
  reminder at the address on their application, with a link to their private
  physicals page. A record carried across to membership reminds the member.
  The template's switch still turns it off for everyone. A department that
  already had the template keeps its old description, "Sent to a member the
  day before…"; that text is a label only and does not change who is sent it.
- **On by default** for every department with the Medical Screening module
  switched on. To turn it off, switch off **Medical Screening Appointment
  Reminder** under Communications → Email Templates.
- **External crontab.** An installation that runs scheduled tasks from its own
  crontab rather than the in-process scheduler should add the line from the
  header of `backend/app/services/scheduled_tasks.py`.

### Short Links: a new module, a `/go/` location and a daily clean-up task (2026-12-04)

Nothing here stops a deployment from starting, and nothing changes until a
department switches the module on. It is listed because one piece lives in the
web server's configuration.

The department's own link shortener serves its short addresses at
`/go/<code>`. That address is answered by the **backend**, not by the app, so
`frontend/nginx.conf` gains a `location ^~ /go/` that passes it through. A
Docker, Unraid or AWS install using the shipped images picks it up with the
new web image, and a proxy in front that sends `/` to the web container needs
no change. **An installation that serves the frontend from its own nginx**
(the traditional install, or a hand-written site) must copy that location from
`frontend/nginx.conf`. Without it nothing fails to start: a short link opens
the app's "page not found" screen instead of redirecting.

A member whose browser still runs the previous version of the app may see that
same screen for a `/go/` address until the app updates itself, which it does
on its next visit. Visitors who are not members are unaffected.

- **Off by default.** Switch it on under Settings → Modules → Short Links.
- **Permissions.** Two are new, `links.view` and `links.manage`. A migration
  (`d4e371e0032e`) adds both to the seeded Chief, Deputy Chief, Assistant
  Chief, President, Community Outreach Manager and Communications Officer
  positions. Positions a department created itself are not touched; grant the
  permissions to those by hand. Its downgrade removes both from the same
  seeded positions.
- **Tables.** A migration (`1aceddf708f9`) adds `short_links` and
  `short_link_clicks`. It changes no existing table. Its downgrade drops both,
  and with them every link and its click history.
- **Scheduled task.** `prune_short_link_clicks` runs daily and deletes click
  detail older than 365 days. Each link's lifetime click total is kept.
- **Privacy.** A click stores the referring site's host name, the device,
  browser and system family, and a one-way daily value used to estimate
  distinct visitors. No IP address, full referrer or User-Agent is stored.
- **No new dependency**, and no outside service: QR codes are drawn in the
  browser by the `qrcode.react` package already in the app.

### The nginx images are pinned, and the production nginx offers post-quantum key exchange (2026-12-03)

The web container (`frontend/Dockerfile`) and the production-profile nginx
(`docker-compose.yml`) move from the floating `nginx:alpine` to
**`nginx:1.30-alpine`**, nginx's stable line on Alpine 3.24 and OpenSSL 3.5.
`nginx:alpine` currently resolves to the 1.31 mainline, so this is a step from
mainline to stable, not a feature change; none of the bundled configs uses
anything 1.31 added. Patch and Alpine security rebuilds still arrive by
re-pulling the tag.

`infrastructure/nginx/docker.conf` adds
`ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1:secp384r1;`, offering hybrid
post-quantum key exchange to browsers with a classical fallback. **An nginx
linked against OpenSSL older than 3.5 refuses to start on this line.** The
bundled image is fine; it matters only if you run `docker.conf` in an nginx
image of your own, or overrode the `nginx` service's `image:`. Check before
restarting:

```sh
docker compose --profile production run --rm --no-deps nginx nginx -t
```

`infrastructure/nginx/nginx.conf` (host installs) is unchanged and does not set
the group, because it runs on the host's OpenSSL. No migration, no
environment variable. Per-deployment steps, including Cloudflare Tunnel and
AWS: [POST_QUANTUM_TLS.md](./POST_QUANTUM_TLS.md).

### The public website gains Events, Join us and News pages (2026-11-30)

Nothing blocks a restart. Migration `b8e4d2a6c1f3` (building on
`88464fe57186`) adds columns to `public_site_settings`: page switches that
default to off (`server_default` 0), the nullable `join_text`, the nullable
form-link ids and the nullable `public_url`. Migration `d2f6a8c4e1b7` (building
on `5d2e8a17c4b9`, and the head after this date) adds `show_news`, also off by
default, and creates the empty table `public_site_posts`. Both skip a step whose
column or table already exists. Every new page is off until an administrator
turns it on, so a published website looks the same after the upgrade. The new
paths (`/events`, `/join`, `/news/…`, `/sitemap.xml`) go through the public
listener's existing `location /`; no proxy change is needed, and **Website
address** is optional (left empty, the canonical link and the sitemap are
omitted). A downgrade drops the posts and the new settings.

### Members who declined a session that counts are reminded to ask to be excused (2026-11-30)

Nothing blocks a restart. Migration `5d2e8a17c4b9` creates the empty table
`attendance_waiver_decline_reminders` (unique on event, member and workflow)
and alters no existing table. It is skipped when the table already exists. It
builds on `b8e4d2a6c1f3`. The downgrade drops the table, losing the record of
which reminders went out, so upgrading again can remind a member a second time
about a session still inside its window.

- **A new task, `attendance_waiver_decline_reminders` (every 15 minutes).** It
  reminds a member whose RSVP says Not going to a training session or business
  meeting that counts against them, and who has not asked to be excused, in
  the app and by email (Training and certification reminders, or Event
  reminders for a meeting), 24 hours before the request deadline. Only
  departments that turned on session or meeting waiver requests are affected.
  **Declines made before the upgrade count**: on the first run, every such
  member whose session's deadline falls in the next 24 hours is reminded at
  once, and the rest as their sessions come within 24 hours of the deadline.
  Each member is reminded once per session. A host that runs the tasks from
  cron rather than the built-in scheduler needs the new line from
  `app/services/scheduled_tasks.py`.
- **Declining from the dashboard or the events list changed.** On a session
  or meeting a member could ask to be excused from, **Can't** and **Not
  Going** now open the RSVP form, which requires a reason unless the policy's
  **Written explanation** is **Not asked**, instead of saving at once.

### A migration that existing rows break now stops startup again (2026-11-30)

Since 2026-11-23 the backend skips a migration whose change is already in the
database (see the section of that date below). It also skipped one that failed
with `1062 Duplicate entry`. That error does not mean the change is already
there: it means rows already in the table break the unique index or key the
migration adds. The backend marked such a migration as applied and started
without the index, and never tried it again.

Now `1062 Duplicate entry` stops startup with the error, which is what this
file has always told operators to expect for such a migration (for example
`20260812_0003` and duplicate applicant emails). Settle the duplicate rows the
error names, then start again.

**If an installation already started through such a skip:** its startup log
has an ERROR line "Migration `<revision>` was marked as applied without
completing, because its change already exists: (1062, …)". That migration's
index is missing. Settle the duplicates, then run the migration's step by hand
or restore the backup taken before the upgrade.

### A low outreach feedback rating can be marked as followed up (2026-11-30)

Nothing blocks a restart. Migration `88464fe57186` adds three nullable columns
to `event_request_feedback`: `followed_up_at`, `followed_up_by` (a foreign key
to `users`, `ON DELETE SET NULL`) and `follow_up_note`. Existing responses stay
NULL, which reads as not yet followed up. It builds on `7e4b1c9d2a63`. A
downgrade drops the columns, losing which low ratings were followed up and the
notes on them.

### Juvenile firesetter intervention cases (2026-11-29)

Nothing blocks a restart. Migration `7e4b1c9d2a63` creates
`youth_firesetter_cases` and `youth_firesetter_sessions` and alters no existing
table. It also inserts a **Youth Firesetter Interventionist** position for every
department that has none under that slug (assigned to nobody), and grants the
new `youth_firesetter.manage` permission to each stored system Chief position.
A Chief position the department created itself is left alone. The downgrade
revokes the permission, removes the inserted position where nobody holds it,
and drops both tables with every case in them.

The case details are encrypted with the application key: the two key-rotation
scripts now include them.

**New scheduled task** `youth_firesetter_retention`, daily, which clears the
identifying details of cases closed longer ago than the department's retention
period (24 months by default). The built-in scheduler ran it every 24 hours
from startup until 2026-12-09, and has run it at 04:05 department time since;
a deployment that drives tasks from an external cron needs the line
`5 4 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=youth_firesetter_retention`.
Until it runs, nothing is cleared; as no case exists before the upgrade, there
is nothing to catch up.

### Outreach requesters are reminded once to share feedback (2026-11-26)

Nothing blocks a restart. Migration `7c3e9a51b2d4` adds the
`outreach_feedback_reminder` email template type to
`email_templates.template_type` and `scheduled_emails.template_type`, and the
nullable column `event_requests.feedback_reminder_sent_at`. Existing requests
stay NULL. It builds on `103bffdb9528`. A downgrade drops the column and
deletes rows of the new template type.

- **A new daily task, `outreach_feedback_reminders` (10:10).** It emails an
  outreach requester once, three days after their request was completed, when
  the department has a feedback form and the requester has not answered. Only
  requests completed in the last 14 days are considered, so the first run
  after the upgrade reminds at most a fortnight's requesters, and none unless
  a feedback form is chosen. A host that runs the tasks from cron rather than
  the built-in scheduler needs the new line from
  `app/services/scheduled_tasks.py`.

### A training requirement can count time in one seat (2026-11-26)

Nothing blocks a restart. Migration `103bffdb9528` adds the nullable column
`training_requirements.credited_seat` (#4735). Existing requirements stay NULL
and count every shift, as before. A downgrade drops the column, and a
requirement that was limited to one seat counts every shift again.

### The web container publishes a second port for the public website (2026-11-26)

The department's [public website](./PUBLIC_WEBSITE.md) (#4732) is served by a
second nginx listener in the web container, on container port 8080. The base
Compose file, the Unraid Compose files and the Unraid template now publish it:

| Deployment                        | Host port                    | Setting            |
| --------------------------------- | ---------------------------- | ------------------ |
| `docker-compose.yml`              | 3002                         | `PUBLIC_SITE_PORT` |
| Unraid Compose files and template | 7882                         | `PUBLIC_SITE_PORT` |
| `docker-compose.proxy.yml`        | none (`ports: !reset []`)    | n/a                |
| Host install (`setup-ssl.sh`)     | 127.0.0.1:3002, nginx itself | none               |

**If something on the host already listens on that port, `docker compose up`
refuses to start the web container** ("port is already allocated" or
"address already in use"), and members cannot reach the application. Check
before upgrading:

```sh
ss -ltn | grep -E ':(3002|7882)\b'
```

If it is taken, set `PUBLIC_SITE_PORT` in `.env` to a free port (on Unraid,
edit **Public Website Port** in the template) before you restart. A host
install re-run through `setup-ssl.sh --traditional` makes the host's nginx
listen on `127.0.0.1:3002`, so the same check applies there; nginx will not
reload with the port taken.

Nothing is served on the new port until an officer publishes the website under
**Administration → Organization Settings → Public Website**; until then every
path answers 404. A department that does not want a public website can leave
the port firewalled.

One migration, **`7c3a91e5b2d4`**, creates the empty table
`public_site_settings`. A department without a row reads as a website that is
switched off, so no existing row changes. It is skipped where `create_all`
already built the table. After it, the single head is `7c3a91e5b2d4`. A
downgrade drops the table and the website's text with it.

A self-managed proxy in front of the installation needs nothing for the
members' application. To serve the public website it needs a server block for
the public hostname, which
`infrastructure/nginx/public-site.conf.example` provides.

### The backend needs `pillow-heif` (2026-11-26; decoder changed 2026-12-02)

A HEIC photo filed with a training waiver request is now stored as a JPEG,
decoded with `pillow-heif`, pinned in `backend/requirements.txt` (it was
`pi-heif` until 2026-12-02, before any installation existed). The waiver
document service checks for it when it loads, and the API's waiver routes
load that service whether or not a department takes documents, so **a backend
started without the package fails at import and never serves a request**.
The wheel bundles libheif and libde265 and needs no system package, on amd64
or arm64.

- **Docker Compose (including Unraid Compose Manager):** rebuild the backend
  image (`docker compose build backend` or `--build`). The backend
  Dockerfile installs `requirements.txt`.
- **Single-image Unraid template (Community Applications):** nothing to
  build. Update the container to the release image that carries this change
  (**Apps**, **Check for Updates**, **Update**); the image ships with the
  package installed.
- **Running from source:** run `pip install -r backend/requirements.txt`
  before restarting.
- **Native systemd install (`install.sh --traditional`):** also add
  `OOMPolicy=continue` to the backend's unit, which new installs write. The
  decoder runs in a child Python process that makes itself the kernel's first
  choice when memory runs out; under systemd's default `OOMPolicy=stop`, that
  kill stops the whole backend service until it restarts. Without the line
  the backend still boots, so this does not stop an upgrade; it stops the
  service later, on the first such kill:

  ```sh
  sudo systemctl edit logbook-backend
  # in the editor, add:
  #   [Service]
  #   OOMPolicy=continue
  sudo systemctl daemon-reload
  sudo systemctl restart logbook-backend
  ```

The decoder runs in a child Python process the backend starts per photo
(`python -I`), with the same interpreter, in the temp directory. It needs no
extra port, volume or setting under Docker; a native systemd install needs
the `OOMPolicy` line above.

No data change: HEIC files already stored stay as they were filed.

### History articles, essential seats, double-credit flags and waiver retention counts (2026-11-25)

Nothing blocks a restart. Five migrations that no other entry covers arrive
in this range. They run in one `alembic upgrade head`, and afterwards the
single head is `e9cf8ab7e4e4`. Each one only adds things, so no existing row
changes, and each is skipped where `create_all` already built its table or
column.

- **`8d4ee6cc92ca` (#4620).** Creates the six History article tables:
  `history_articles`, `history_article_blocks`, and the four link tables for
  members, events, apparatus and documents. PDF and Word export need no new
  package: ReportLab, python-docx and Pillow are already pinned. Each export
  is built in memory and re-encodes every photo in the article. A proxy with
  an `/api/` read timeout shorter than the shipped 60 seconds may cut off a
  photo-heavy article. A downgrade drops every article, so take the backup
  first.
- **`bbb6eac6ae34` (#4583).** Adds `is_essential` (NOT NULL, default true) to
  `apparatus_event_template_seats` and `event_apparatus_seats`. Every existing
  seat becomes essential, which is how it already counted. A downgrade loses
  which seats were marked optional.
- **`66f64aabdda2` (#4617).** Creates the empty table
  `training_credit_duplicate_flags`. Finalizes before the upgrade flagged
  nothing. A pair credited twice before the upgrade is flagged the next time
  its event is finalized.
- **`241c1cc27313` (#4646).** Adds `attachments_removed_count` and
  `attachments_removed_at`, both nullable, to `attendance_waiver_requests`.
  There is no backfill, so a request whose documents were swept before the
  upgrade still says nothing about them.
- **Merge:** `e9cf8ab7e4e4` rejoins `46accab49bc1` and `5845dae0c277`.

Behaviour that changes on upgrade, with no setting to restore the old one:

- **Finalizing a Training event no longer takes over** a completed
  hand-entered record with the same name and day, and never takes over a
  self-report's record (#4617). It credits the member and lists the pair
  under **Records → Possible Double Credit** for an officer to decide. Until
  someone decides, both records count.
- **Outreach signup sheet time stops counting as shift hours** (owner
  decision of 2026-11-24, #4671). This includes sheets worked before the
  upgrade, so a member's shift hours, **Department hours this month** and
  shift compliance can drop as soon as the new release starts. Nothing is
  credited as outreach hours on upgrade. To credit past sheets, an officer
  with `scheduling.manage` runs **Check past outreach sheets** under
  Scheduling Administration → Settings → General → **Community outreach
  hours**. Later sheets are credited when their event is finalized.

### The History widget needs an nginx location in a self-managed proxy (2026-11-24)

The History "Today in history" widget is served at `/embed/history/<token>`
and is the second page another site may frame (after `/embed/f/<slug>`). All
three nginx configs shipped with the app gain a location for it:

- `frontend/nginx.conf` asks the backend which websites may frame the page
  (`/api/public/v1/history/widget/<token>/embed-policy`) and writes the answer
  into `frame-ancestors`;
- `infrastructure/nginx/nginx.conf` and `infrastructure/nginx/docker.conf`
  pass the page through without their server-level `X-Frame-Options DENY`.

A Docker, Unraid or AWS install using the shipped images picks these up with
the new images. **An installation that runs its own nginx in front** must copy
the `/embed/history/` location (and, on the site serving the frontend, the
internal `/_history_widget_embed_policy` location) from the shipped config.
Nothing fails to start without it: until then the widget simply refuses to be
framed, and every other page is unchanged.

A migration (`46accab49bc1`) adds the table `history_public_settings`. It
changes no existing table, and with no row a department reads as every
History part switched off. Its downgrade drops the table.

### A migration whose change already exists is skipped alone, not with every later one (2026-11-23)

Until now, when a migration failed at startup because its change was already
in the database ("already exists", "Duplicate column"), the backend marked
**every** remaining migration as applied without running any of them, and
started. Nothing said which migrations had been skipped. An installation that
went through that has missing changes; the one that surfaced was
`event_requests.contact_email` staying required, so a phone-only outreach
request failed with "Internal server error".

Now the backend works out which migration raised, marks only that one as
applied, and runs the rest. Each one skipped this way is:

- logged at ERROR, naming the revision and the database error;
- recorded in the startup status as "Migration `<revision>` was marked as
  applied without completing…" (shown under `errors` by `/health/detailed`,
  which answers only with `ENVIRONMENT=development`).

**What can stop a start that used to succeed:** a duplicate error that cannot
be traced to a single migration now stops startup with that error, where it
used to mark everything as applied. Restore the database backup, or run the
named migration's remaining steps by hand and stamp it, then start again. A
revision graph that cannot be read at all (migration files missing from the
mount, seen on Unraid) still marks everything as applied, as before.

### Duplicate meeting attendance rows are removed, and cannot be restored (2026-11-11)

A migration (`7b6db9dd8e4f`) runs on the next start and adds a unique index on
`meeting_attendees (meeting_id, user_id)`, so a member is recorded once per
meeting. Nothing stopped a member being entered twice until now, and the index
cannot be added while two rows share a pair, so **the migration first deletes
the extra rows** (owner-approved, 2026-11-10). For each member entered more
than once on one meeting it keeps one row:

- a row carrying a waiver, if any does (the most recent of them);
- otherwise the most recent row.

The kept row also takes "present" and "excused" from the deleted ones when any
of them was set, so a check-in recorded only on a deleted row is not lost.
Each deleted row is written to the migration log by its ids (meeting, member,
deleted row, kept row); no reason text is logged.

- **Take the database backup first.** This step cannot be undone: the
  downgrade drops the index and the new column but cannot bring the deleted
  rows back. Only the backup has them.
- The same migration adds `meeting_attendees.waiver_request_id`, a nullable
  link to the member request a waiver came from (empty for every existing
  row).
- Adding a member who is already on a meeting is now refused with a message
  ("already an attendee"), and creating a meeting whose attendee list names a
  member twice is refused (400).

### A screening record's type and requirement link are encrypted at rest (2026-11-08)

A migration (`ac1687769b62`) runs on the next start and turns
`screening_records.screening_type` from an `ENUM` and
`screening_records.requirement_id` from a `VARCHAR(36)` into `TEXT`, then
**encrypts every existing value of both in place**. It first drops the
**foreign key** from `requirement_id` to `screening_requirements` (whatever
the constraint is named on your database) and the index under it: the
database cannot match ciphertext. Same rules as the status change below:

- `ENCRYPTION_KEY` must be set when screening records exist; with it missing
  the migration stops with a clear error and changes nothing.
- **Take the database backup first.** The downgrade decrypts both columns,
  restores the `ENUM` and the `ON DELETE SET NULL` foreign key, and clears any
  link whose requirement no longer exists (the restored key would refuse it).
  Only the same `ENCRYPTION_KEY` / `ENCRYPTION_SALT` can read the ciphertext.
  Backups taken before the upgrade still hold both columns in plaintext.
- **Deleting a requirement still keeps its records**, now unlinking them in
  the application rather than through the database. A requirement deleted by
  hand in SQL leaves its records pointing at nothing; they then count toward
  no requirement, as an unlinked record always has.
- **New audit entries no longer name a screening's type**: the record-created
  entry drops `screening_type`, and the records-list entry records only
  `screening_type_filtered: true/false`. Existing entries are unchanged — the
  audit log is hash-chained, and rewriting a row would break the chain.
- The screens, compliance grading, the expiring list, the Members hub, the
  membership pipeline's screening stage, the data export and anonymisation
  behave as before. A report or query of your own that reads, filters or joins
  on either column directly will now see ciphertext.
- `scripts/rotate_encryption_key.py` and `scripts/reencrypt_to_aesgcm.py` cover
  both columns.
- **Still plaintext:** the dates and which member a record belongs to (see
  `docs/KNOWN_LIMITATIONS.md`, MS-18).

### Positions held now have a dated history (2026-11-08)

A migration (`67ad01c43434`) runs on the next start, creates
`member_position_terms` and gives every existing `user_positions` row one
open term. It does not refuse to start on any data it meets, but what it
records is worth knowing before an evaluation cycle relies on it:

- Each current position's history starts at its `assigned_at` (or, where
  that is empty, the member's `created_at`). **Nothing earlier is
  reconstructed:** a position a member gave up before this upgrade does not
  appear, and the audit log is not replayed into the history.
- From then on every assignment and removal opens or closes a term in the
  same transaction, whichever screen or service made it. A report or script
  of your own that writes `user_positions` with raw SQL bypasses that; call
  `sync_position_terms` (`app/models/member_position_term.py`) after it, as
  `scripts/seed_test_users.py` now does.
- The downgrade drops the table and the history with it; `user_positions` is
  untouched, so the previous release boots. Take the backup first if the
  history matters to you.

### A screening record's status is encrypted at rest (2026-11-05)

A migration (`80fa2c83bf9d`) runs on the next start and turns
`screening_records.status` (passed, failed, waived, …) from an `ENUM` into
`TEXT`, then **encrypts every existing value in place**. The provider, results
and notes beside it were already encrypted; until now the outcome itself was
readable in a dump or backup. It also drops the `idx_screening_rec_status`
index, which an encrypted column cannot use. Same rules as the other
encryption changes:

- `ENCRYPTION_KEY` must be set when screening records exist; with it missing
  the migration stops with a clear error and changes nothing.
- **Take the database backup first.** The downgrade decrypts and restores the
  `ENUM`, but only the same `ENCRYPTION_KEY` / `ENCRYPTION_SALT` can read the
  ciphertext. Backups taken before the upgrade still hold every status in
  plaintext.
- The screens, compliance grading, the expiring list, the Members hub, the
  membership pipeline's screening stage, the data export and anonymisation
  behave as before. A report or query of your own that reads or filters the
  column directly will now see ciphertext.
- `scripts/rotate_encryption_key.py` and `scripts/reencrypt_to_aesgcm.py` cover
  the column.
- **Not part of this change:** the screening type, the dates and which member a
  record belongs to remain plaintext (see `docs/KNOWN_LIMITATIONS.md`, MS-18).

### `REDIS_REQUIRED=true` now refuses to start without Redis (2026-11-04)

`REDIS_REQUIRED` was documented — here, in `.env.example.full` and in the
deployment guides — as making the backend refuse to start when it cannot reach
Redis. It never did: the startup code caught the connection failure, logged a
warning and carried on in degraded mode (caching off, rate limiting per
process). It now does what it says. After its connection retries
(`REDIS_CONNECT_RETRIES`, default 3) the backend logs
`Redis connection failed and REDIS_REQUIRED is true - refusing to start` and
exits, and Docker restarts it until Redis answers.

**Only a deployment that sets `REDIS_REQUIRED=true` is affected**; the default
is `false`, and nothing shipped in this repository sets it. If yours does,
check that the backend actually reaches Redis on the version you are leaving:

```bash
docker compose logs backend | grep -E "Redis connected|Redis connection failed|degraded mode"
```

`✓ Redis connected` means nothing changes. `Redis connection failed` or
`degraded mode` means the backend has been running without Redis and will
**not start** after this upgrade until the Redis settings are fixed — the host,
port, `REDIS_PASSWORD`, or `REDIS_SSL` / `REDIS_SSL_CA`. To keep the old
behaviour while you fix them, set `REDIS_REQUIRED=false`.

### A self-hosted S3 / MinIO endpoint must be listed in `S3_ALLOWED_ENDPOINTS` (2026-11-03)

**Do this before upgrading if any department stores files in MinIO or another
S3-compatible store.** The backend still starts without it; what stops is that
department's file storage, which is why it is listed here. A custom S3 endpoint is now chosen by whoever runs the
installation, not typed by a department administrator (owner decision
2026-11-01; `docs/KNOWN_LIMITATIONS.md`, SCH-10). List every endpoint a
department uses, comma-separated, in the new `S3_ALLOWED_ENDPOINTS` setting —
for the bundled MinIO:

```bash
S3_ALLOWED_ENDPOINTS=http://minio:9000
S3_ALLOW_PRIVATE_ENDPOINT=true   # still needed for a private or plain-HTTP one
```

The variable is in all three compose files' `environment:` blocks (Docker
Compose, both Unraid files), so setting it in `.env` is enough. Find what your
departments use under **Organization Settings → File Storage**, or in the
`file_storage.s3_endpoint_url` key of `organizations.settings`.

What happens if you do not:

- **A department whose endpoint is not listed stops using its bucket at
  once.** Nothing is migrated or deleted, but uploads to it and downloads of
  files already in it are refused with a 503 (`LB-UPLD-006`) — the same as a
  bucket that cannot be reached — rather than going somewhere else. The
  backend log names the organization (by id) and says the endpoint is not
  allowed; the endpoint's URL is not logged. The File Storage screen shows the
  same reason. Adding the endpoint to the setting and restarting puts
  everything back with no further step: the saved connection test still
  matches.
- **Saving a new unlisted endpoint is refused with a 400** naming
  `S3_ALLOWED_ENDPOINTS`, on the settings screen and in onboarding. The screen
  now offers the listed endpoints as a choice instead of a free-text box. An
  endpoint already saved does not block other changes, so a department can
  still switch to local storage while it is unlisted.
- **Amazon S3 is unaffected.** A department with no custom endpoint connects to
  AWS's own regional endpoint, and needs nothing listed.

Matching is exact on scheme, host, port and path; `HTTP://MinIO:9000/` and
`http://minio:9000` are the same endpoint, `https://minio:9000` is not. **A
malformed entry stops the backend from starting** (`python -m app.preflight`
reports it): each entry must be an `http://` or `https://` URL with a host and
no user name, password, query or fragment.

### The backend needs `markdown-it-py`; History uploads need `pypdfium2` and `ffmpeg` (2026-11-02)

The History module renders biographies and other long text as Markdown with
`markdown-it-py`, pinned in `backend/requirements.txt` since 2026-11-02 and
imported when the API's History routes load. Those routes register whether or
not a department uses History, so **a backend started without the package fails
at import and never serves a request**. Two later History additions need more
on a host that runs the backend from source; neither stops a start:

- **`pypdfium2`** (2026-11-14) draws the preview of a History document's first
  page. It is imported only when a PDF is uploaded to History, so without it
  the backend starts and that upload fails.
- **`ffmpeg` and `ffprobe`** (2026-11-13) strip audio and video of their
  metadata — a phone recording carries where it was made — and make a video's
  poster frame. Without them History refuses audio and video uploads with
  "Audio and video uploads need ffmpeg, which is not installed on this server";
  photos and documents still upload.

- **Docker (including Unraid Compose Manager and the single-image Unraid
  template):** rebuild the backend image (`docker compose build backend` or
  `--build`). The backend Dockerfile installs `requirements.txt` and the
  `ffmpeg` package, and the combined image is built from it.
- **Running from source:** run `pip install -r backend/requirements.txt`, and
  install ffmpeg from the distribution (on Debian and Ubuntu,
  `apt-get install --no-install-recommends ffmpeg`), before restarting.

No data change.

### Leave and training-waiver reasons are encrypted at rest (2026-10-28)

A migration (`b74bcce55c11`) runs on the next start and **encrypts every existing
value in place** in `member_leaves_of_absence.reason` and
`training_waivers.reason` — what a member told an officer about a leave or a
medical waiver, often a diagnosis or a family illness. The columns were already
`TEXT`, so only the contents change. Same rules as the date-of-birth change
above:

- `ENCRYPTION_KEY` must be set when members have reasons on file; with it
  missing the migration stops with a clear error and changes nothing.
- **Take the database backup first.** The downgrade decrypts, but only the same
  `ENCRYPTION_KEY` / `ENCRYPTION_SALT` can read the ciphertext, so losing them
  loses these reasons.
- The screens, member data export and anonymisation behave as before. Nothing
  in the application searches or sorts on either column; a report or query of
  your own that reads them directly will see ciphertext.
- `scripts/rotate_encryption_key.py` and `scripts/reencrypt_to_aesgcm.py` cover
  both columns.
- **Not part of this change:** shift time-off and shift-swap reasons
  (`shift_time_off.reason`, `shift_swap_requests.reason`) and the meeting
  attendance waiver reason (`meeting_attendees.waiver_reason`) remain plaintext.

### Email addresses are encrypted at rest (2026-10-26)

A migration (`b8236e29ec44`) runs on the next start and **encrypts every stored
email address in place**: members', applicants', guests', donors', storefront
customers', outside contacts', and the copies in email and notification logs
and in report, alert and form recipient lists. On a large installation, most of
the time goes to the message history, so the first start takes noticeably
longer. A department's own published addresses (the organization, facilities,
vendor companies, the org chart, PayPal) are unchanged.

**Two things stop the upgrade before it changes anything:**

- **`ENCRYPTION_KEY` not set** while addresses are on file. It is already
  required for the backend to start.
- **Two members of one department, or two active applications, share an
  address once spaces are trimmed and case is ignored.** The old index ignored
  case and trailing spaces but not leading ones, so `" chief@x.org"` and
  `"chief@x.org"` could both exist. The error names the row ids; correct one
  address in each pair (in SQL, while the backend is stopped) and start again.

What changes for people using the system:

- **Searching by part of an email address no longer matches** in the member
  form picker, applicant list, storefront orders, donors and message history. A
  complete address still finds the record; names and the other fields search as
  before.
- **Message history:** messages sent before the upgrade to a large batch are
  found by the addresses shown in their summary only. New messages are found by
  any recipient.
- **Audit log:** new OAuth sign-in and onboarding entries no longer record the
  address; they already carry the user id. Older entries keep it: rewriting them
  would break the log's tamper-evident hash chain.

Operational notes:

- **Take the database backup first.** The downgrade decrypts and restores the
  original columns, but only with the same `ENCRYPTION_KEY` and
  `ENCRYPTION_SALT`. **Losing them loses every email address.**
- **Older backups still hold plain addresses** for as long as you keep them, as
  with the phone and address change below.
- **Key rotation:** lookups by email now depend on fingerprints derived from
  `ENCRYPTION_KEY`. Run `scripts/rotate_encryption_key.py --commit` before
  removing an old key from `ENCRYPTION_KEYS_LEGACY`, or sign-in by email stops
  working (see [KEY_ROTATION.md](./KEY_ROTATION.md)).
- **Your own SQL** that reads, compares or exports these columns directly will
  see ciphertext. A user row inserted by raw SQL gets no fingerprint and cannot
  sign in by email; create users through the application or
  `scripts/seed_test_users.py`.

### The frontend's nginx config needs the `auth_request` module (2026-10-25)

`frontend/nginx.conf` now uses `auth_request` for the embedded-form page,
`/embed/f/<slug>`: nginx asks the backend which websites may frame the form
before serving it. Nothing changes for a Docker deployment — the official
`nginx:alpine` image the frontend container is built from includes the module.

A **host install** that runs this file on the host's own nginx (`scripts/setup-ssl.sh`
renders it) needs the module there too. Debian and Ubuntu's `nginx`,
`nginx-light`, `nginx-core` and `nginx-full` packages include it; an nginx built
from source without `--with-http_auth_request_module` does not, and `nginx -t`
then refuses the config with _unknown directive "auth_request"_, so the site
stops serving. Check before upgrading:

```bash
nginx -V 2>&1 | grep -o with-http_auth_request_module
```

No output means the module is missing: install a distribution nginx package,
or rebuild with that flag.

### The backend needs the `webauthn` package for passkeys (2026-10-25)

Members can now use a passkey on their phone or computer as their second
factor (see `docs/MFA.md`). The server verifies passkeys with `webauthn`
(py_webauthn), now pinned in `backend/requirements.txt` and imported when the
authentication code loads, so a backend started without it fails at import
and never serves a request.

- **Docker (including Unraid Compose Manager):** rebuild the backend image
  (`docker compose build backend` or `--build`); the Dockerfile installs
  `requirements.txt`.
- **Running from source:** run `pip install -r backend/requirements.txt`
  before restarting.

The migration only creates two new tables (`user_passkeys`,
`webauthn_challenges`); no existing row changes, and nobody's sign-in changes
until they add a passkey.

**Passkeys need `FRONTEND_URL` to be the site's HTTPS address on a domain
name**, which is what members' browsers will check. On a deployment reached
over plain HTTP or at an IP address the option is hidden and members keep
using the authenticator app. **Changing `FRONTEND_URL` to a different host
later retires every passkey**: they stop counting as a second factor, members
add new ones, and where MFA is required members whose only factor was a
passkey are sent to set one up at their next sign-in. Recovery codes keep
working throughout. An administrator can turn new passkeys off under
**Settings > Authentication**.

### The Unraid compose files no longer ship placeholder secrets (2026-10-16)

`unraid/docker-compose-unraid.yml` and `unraid/docker-compose-build-from-source.yml`
used to fall back to `change_me_strong_password` for `MYSQL_ROOT_PASSWORD`,
`DB_PASSWORD` and `REDIS_PASSWORD`, and (Unraid file only) to
`GENERATE_WITH_openssl_rand_hex_32` for `SECRET_KEY`, `ENCRYPTION_KEY` and
`ENCRYPTION_SALT`. A missing `.env` value therefore started a database
protected by a password printed in the repository. `docker-compose.minimal.yml`
had the same fallback for `REDIS_PASSWORD`. Each is now a required variable,
and `docker compose up` stops with `<NAME> must be set in .env`.

- **Installs made with `unraid-setup.sh`:** nothing to do. It writes all six
  values to `.env`.
- **Compose Manager or hand-written `.env` that relied on the placeholder:**
  the database was initialised with that password, so do not just set a new
  `DB_PASSWORD` — the stored one will no longer match. Either put the password
  you are actually running with into `.env`, or change it inside MySQL/Redis
  first (`ALTER USER`, `CONFIG SET requirepass`) and then update `.env`.
- Elasticsearch and MinIO keep an empty default: both refuse to start without
  a password, and the variables only matter when their profile is enabled.

No migration and no data change.

### The backend needs the `nh3` package for rich-text minutes (2026-10-14)

Meeting-minutes sections can now be written with a rich-text editor. The
server cleans that HTML with `nh3`, now pinned in `backend/requirements.txt`,
and imports it when the minutes schemas load — so a backend started without it
fails at import and never serves a request.

- **Docker (including Unraid Compose Manager):** rebuild the backend image
  (`docker compose build backend` or `--build`); the Dockerfile installs
  `requirements.txt`. Nothing else changes.
- **Running from source:** run `pip install -r backend/requirements.txt`
  before restarting.

No migration, and nothing in existing minutes changes: every section written
before the editor stays plain text until someone edits it.

### Audit rows are sealed onto the hash chain after they commit (2026-10-12)

This does not stop a boot, but it changes what the audit-integrity screens and
the off-host collector see, and it makes one migration refuse to downgrade.

Migration `bcd688674099` adds `audit_logs.chain_seq`, makes
`previous_hash`/`current_hash` nullable and creates `audit_chain_head`. It
backfills every existing row, so the chain carries on from where it was; on a
large audit table the backfill `UPDATE` and the new unique index take a while
on the first start.

From then on an audit row is written without hashes and joined to the chain a
moment later, by a sealer that runs after the commit, at startup, and as the
new `audit_chain_seal` scheduled task every minute. Nothing needs configuring.
What you may notice:

- **The integrity check reports `pending_seal`.** Those rows are waiting for
  their seal and are not verified yet; they are not tampering. A count that
  stays above zero for more than a couple of minutes means sealing is failing —
  look for `Audit chain sealing failed` or `After-commit audit sealing failed`
  in the backend log.
- **Off-host shipping sends a row only once it is sealed**, in chain order, and
  its watermark now counts chain positions (the same numbers as ids for every
  row written before the upgrade). Each batch also carries
  `X-Logbook-First-Seq` / `X-Logbook-Last-Seq`; deduplicate on those, since the
  ids in a batch are no longer guaranteed to be contiguous or ascending.
- **Exports and archives gain a `chain_seq` field.** An offline verifier must
  walk rows by `chain_seq`, not by `id`.
- **Downgrading past this revision refuses while any row is unsealed.** Run the
  `audit_chain_seal` task (`/api/v1/scheduled/run-task?task=audit_chain_seal`)
  and retry. After a downgrade the previous code verifies in id order, so the
  few rows that were sealed out of id order read as broken links until you
  upgrade again.

### A duplicate migration revision stops a production boot (2026-10-11)

When two files in `backend/alembic/versions/` declare the same `revision`,
startup used to rename one of them to `.stale` in every environment and carry
on, logging "Migrations completed successfully" while that file's schema
change was silently skipped. With `ENVIRONMENT=production` the backend now
refuses to start instead, naming the revision id and both files:

```
MIGRATION FAILURE: duplicate Alembic revision id(s) found: 'abc123' in 20261001_0100_x.py, 20261001_0100_y.py ...
```

The usual cause is a stale copy left by a cached Docker layer or a
half-finished checkout. Rebuild the image without cache
(`docker compose build --no-cache backend`) or delete the copy that does not
belong to the release, so each revision id appears in exactly one file, then
start again. Development and staging keep the old rename-and-continue
behaviour.

### Every backend setting in `.env` now reaches the container (2026-10-06)

**Review your `.env` before you upgrade.** Until this release the backend's
`environment:` block in each shipped compose file listed only about a fifth of
the backend's settings (33 of 170 in `docker-compose.yml`, 44 in
`unraid/docker-compose-unraid.yml`). Anything else you put in `.env` never
reached the application: the block is a whitelist, `.env` is not copied into
the image, and the backend kept its built-in default without a word. The
shipped files — `docker-compose.yml`, `unraid/docker-compose-unraid.yml` and
`unraid/docker-compose-build-from-source.yml` — now pass every setting through.

A line in `.env` that has been doing nothing will start doing something on the
first restart. The groups most likely to carry such a line:

- **Email** — `EMAIL_ENABLED`, `SMTP_*`, `CLOUDFLARE_*`. A stale
  `EMAIL_ENABLED=true` with old or placeholder SMTP credentials now tries to
  send, and fails.
- **Sign-in** — `GOOGLE_*`, `AZURE_AD_*`, `AUTHENTIK_*`, `OAUTH_*`,
  `SALESFORCE_*`. A provider switched on in `.env` becomes available. A
  `SALESFORCE_OAUTH_REDIRECT_URI` left at the `.env.example.full` placeholder
  (`https://your-domain/...`) replaces the address the backend used to derive
  from the request, and "Connect Salesforce" fails. Set it to your real
  callback URL or remove the line.
- **SMS and push** — `TWILIO_*`, `PUSH_ENABLED`, `VAPID_*`.
- **Password and session policy** — `PASSWORD_*`, `HIPAA_*`,
  `ACCESS_TOKEN_EXPIRE_MINUTES`, `REFRESH_TOKEN_EXPIRE_DAYS`. These apply from
  the restart; a stricter password rule binds the next password set. A `.env` copied
  from `.env.example.full` before 2026-12-23 carries
  `ACCESS_TOKEN_EXPIRE_MINUTES=480`, which replaces the 30-minute default.
- **Abuse controls** — `CAPTCHA_*`, `BREACHED_PASSWORD_*`, `MAX_LOGIN_ATTEMPTS`,
  `ACCOUNT_LOCKOUT_*`, `SUSPICIOUS_IP_*`, `RATE_LIMIT_*`,
  `PUBLIC_FORM_DAILY_LIMIT`, `GUEST_CHECK_IN_DAILY_LIMIT`.
- **Geo-blocking** — `GEOIP_*`, `BLOCKED_COUNTRIES`, `IP_LOGGING_ENABLED`.
  `BLOCKED_COUNTRIES=` (empty) now means "block no countries".
- **Storage and paths** — `MAX_REQUEST_BODY_SIZE`, `AWS_*`, `AZURE_STORAGE_*`,
  `GCS_*`, `AUDIT_ARCHIVE_DIR`, `GEOIP_DATABASE_PATH`. Paths are read **inside
  the container**. A host path left over from a non-Docker install would now
  send archives somewhere no volume is mounted, and they would be lost with the
  container. (`STORAGE_TYPE`, `UPLOAD_DIR` and `MAX_FILE_SIZE` were retired on
  2026-10-08 — nothing read them; uploads always go to `/app/uploads`.)
- **Audit shipping and signing keys** — `AUDIT_SHIP_*`,
  `AUDIT_ALLOW_CHAIN_REHASH`, `ENCRYPTION_KEYS_LEGACY`, `AUDIT_LOG_SIGNING_KEY`,
  and on the Unraid files `VOTE_SIGNING_KEY`. Read the next paragraph if
  either signing key is in your `.env`.
- **Monitoring and startup** — `SENTRY_*`, `LOG_FORMAT`, `DB_ECHO`,
  `REDIS_REQUIRED`, `SECURITY_BLOCK_INSECURE_DEFAULTS`, `REGISTRATION_ENABLED`.

**A signing key that never arrived signed nothing, and the old records keep
verifying.** Production startup warns when `AUDIT_LOG_SIGNING_KEY` is unset,
so many installs added it to `.env` — where it did not reach the backend, and
every audit row since was signed with the fallback, `SECRET_KEY`. The same
applies to `VOTE_SIGNING_KEY` and ballots on the Unraid files
(`docker-compose.yml` already passed that one through). Leave the key in
`.env`; there is nothing to comment out. Once it arrives:

- New audit rows and ballots are signed with the dedicated key, and each
  records a short fingerprint of the key that signed it (migration
  `01f36743137a` adds `signing_key_id` to `audit_logs` and `votes`; it is
  never the key, nor anything the key can be recovered from).
- Rows signed before the key arrived still verify: a row with no fingerprint
  is checked against the dedicated key, then against `SECRET_KEY`. The
  integrity check logs one `WARNING` per run saying how many it verified with
  `SECRET_KEY`.
- `SECRET_KEY` is accepted only for rows written **before the first row signed
  with the dedicated key** — for ballots, cast no later than the first ballot
  signed with it. A row after that point signed with `SECRET_KEY` is reported
  as tampered, as is a row that matches neither key.

Two things follow. **Keep `SECRET_KEY` unchanged** for as long as you need the
pre-upgrade audit rows and ballots to verify: rotating it makes them read as
tampered, exactly as rotating the dedicated key would. And an off-host audit
collector (`AUDIT_SHIP_*`) verifying the shipped batches' HMAC must be given
the dedicated key, since shipping signs with it from the first restart. To see
whether a key was reaching the container before the upgrade:

```bash
docker compose exec backend printenv AUDIT_LOG_SIGNING_KEY VOTE_SIGNING_KEY
```

A key that printed nothing there but is set in `.env` had never been used,
and the rows written meanwhile are the ones `SECRET_KEY` now verifies. See
`docs/KNOWN_LIMITATIONS.md`, "Audit and ballot signing — `SECRET_KEY` still
verifies rows from before the dedicated key".

**What can stop the boot.** A value that never reached the app was never
validated either. A typo such as `EMAIL_ENABLED=ture` or `SMTP_PORT=587x`
now fails settings validation and the backend refuses to start. A newly
honoured value can also fail a production check that blocks startup:
`RATE_LIMIT_ENABLED=false`, `DB_ECHO=true`, or an `ALGORITHM` other than
`HS256`. `REDIS_REQUIRED=true` refuses to start without Redis, and
`SECURITY_BLOCK_INSECURE_DEFAULTS=true` makes a development stack refuse to
start on a critical warning.

**One template line reads differently under Compose.** Older copies of
`.env.example.full` have `CAPTCHA_SITE_KEY=` followed by spaces and a
`# Public …` comment. Compose takes that whole comment as the value. It does
nothing while CAPTCHA is off; with CAPTCHA on, the browser is given a key that
does not exist and every protected form fails. Delete the comment from that
line.

**Before you upgrade:**

1. Read your `.env` line by line, and delete or correct anything you did not
   mean to run with. Settings you never set keep the same values they had
   before: every new line in the compose files defaults to the application's
   own default, and an empty value for an optional setting counts as unset.
2. Run preflight against the new version, as at the top of this page. It
   validates every setting that will now arrive.
3. After the restart, confirm the values you care about landed:

   ```bash
   docker compose config | grep -E 'EMAIL_ENABLED|SMTP_HOST|PASSWORD_MIN_LENGTH'
   ```

A compose file you maintain yourself, such as one kept by Unraid's Compose
Manager, does not change on upgrade. It keeps its old allowlist, and settings
missing from it still do nothing — see
[Find the gaps before an upgrade gates on them](#find-the-gaps-before-an-upgrade-gates-on-them).
The Unraid Community Apps template (`unraid/the-logbook.xml`) is unaffected:
it has no allowlist, and every variable it defines goes to the container.

### The `production` profile's nginx needs a certificate in `infrastructure/nginx/ssl/` (2026-09-30)

Only deployments started with `--profile production` are affected. That
profile's nginx container used to mount `infrastructure/nginx/nginx.conf`,
which is a host-nginx site file: it has no `events`/`http` blocks, proxies to
`127.0.0.1`, and reads Let's Encrypt paths for a placeholder domain. As shipped
the container could not start, so a working deployment is running a local
edit of that file or of `docker-compose.yml`.

The container now mounts its own `infrastructure/nginx/docker.conf` and reads
`fullchain.pem` and `privkey.pem` from `infrastructure/nginx/ssl/`. **Without
both files it will not start**, and it logs:

```
[emerg] cannot load certificate "/etc/nginx/ssl/fullchain.pem"
```

**The fix:** put the certificate and key there, then bring the profile up
again. "Docker Compose `production` profile" in `docs/DEPLOYMENT.md` covers
issuing one with Let's Encrypt, including renewal. If you had edited
`nginx.conf` or the compose file to make the old setup work, move your
certificate paths to that directory instead. Your edited `nginx.conf` is no
longer read by the container. Git will report a conflict on a locally edited
`docker-compose.yml`; take the incoming `volumes:` list for the `nginx`
service.

Nothing changes for installs that run nginx on the host
(`scripts/setup-ssl.sh`, `docs/deployment/aws.md`) or no proxy at all.

### `FRONTEND_URL` must be a public address (2026-09-25)

A production backend now **refuses to start** while `FRONTEND_URL` points at
the machine itself. Until this release that was an advisory warning, and the
shipped default is `http://localhost:3000`, so any production install that
never set it stops booting on the first restart after the upgrade:

```
CRITICAL: FRONTEND_URL is 'http://localhost:3000', which points at this machine. ...
```

Every link in an outgoing email — password resets, ballots, approvals,
reminders, applicant status — is built from `FRONTEND_URL`, never from the
address a request arrived on. A loopback value mails every recipient a link
to their own computer, and nothing else reports it: the send succeeds, the
link does not open. The check covers a host of `localhost`, a `*.localhost`
name, a loopback address (`127.x.x.x`, `::1`), `0.0.0.0`, or a value with no
parseable host. It runs in `production` only; staging and development are
unaffected.

**A public address in `ALLOWED_ORIGINS` counts.** When `FRONTEND_URL` is
loopback or empty, the backend uses the first address in `ALLOWED_ORIGINS`
that is not loopback, logs that it did, and starts. That covers the Unraid
Community Apps template and `scripts/setup-env.py`, which ask only for the
allowed origins. The block applies only when neither setting names an
address a recipient could open. Setting `FRONTEND_URL` explicitly is still
the way to choose, for example an `https://` domain rather than the LAN
address CORS also allows.

**The fix:** set `FRONTEND_URL` in `.env` to the address members open the site
at — `https://logbook.yourdept.org`, or a LAN address such as
`http://192.168.1.50:7880` for an install nobody reaches from outside — then
confirm it reaches the container and restart:

```bash
docker compose config | grep FRONTEND_URL
```

There is no waiver flag: a deployment that sends email with unusable links
is not a configuration anyone should run. For a trial on a single machine,
run with `ENVIRONMENT=development` instead of production.

**Links already sent keep the old address.** Fixing the setting does not
reach mail already delivered: members request a fresh password reset, and the
secretary re-sends any open ballots.

**The installers now require the address too.** `install.sh` asks for it and
no longer offers "set it later", and without a terminal to ask from it
stops before installing anything. `scripts/universal-install.sh` stops unless
it is given `--public-url <url>` (or `LOGBOOK_PUBLIC_URL`) — so
`curl ... | bash` becomes `curl ... | bash -s -- --public-url <url>`. Both
accept a re-run without the flag when the existing `.env` already names a
public `FRONTEND_URL`, and both refuse a `localhost` address.
`unraid/unraid-setup.sh` refuses a `localhost` HTTPS origin, and its update
path stops, before restarting anything, when the kept `.env` would not boot.

### The production compose file needs Docker Compose v2.24.4 or later (2026-08-16)

`docker-compose.prod.yml` uses `volumes: !override` to throw away the
development bind mounts it inherits from `docker-compose.yml`, so production
runs the built image rather than a source tree mounted over it. Compose older
than v2.24.4 does not understand the tag and will not bring the stack up.

Check with `docker compose version`. **Upgrade Compose; do not delete the
tag** — without it, production mounts the development source over the image.
The Unraid compose files in `unraid/` do not use the tag, and neither does a
compose file of your own unless you copied it in.

### `SECURITY_REQUIRE_TLS` defaults to `true` (2026-08-13)

Absent transport TLS was previously a warning. It is now a **blocking**
critical in production and staging, so a deployment whose MySQL and Redis
speak plaintext stops booting on the next restart after this upgrade — which
may be long after the upgrade itself, making the connection easy to miss.

Choose one:

- **The data services have TLS:** set `DB_SSL=true` and `REDIS_SSL=true`, plus
  `DB_SSL_CA` / `REDIS_SSL_CA` pointing at the CA **inside the container**
  (`/etc/ssl/logbook/...`; put the PEM in `./infrastructure/certs`). Enabling
  TLS without a CA is itself blocking — an encrypted channel that authenticates
  nobody is indistinguishable from a correct one.
- **They do not, and the network protects that traffic** (the bundled MySQL and
  Redis on a private Docker network are this case): set
  `SECURITY_REQUIRE_TLS=false` as an explicit risk acceptance.

`SECURITY_ENFORCE_HTTPS` must also be `true` in production. It has no waiver
flag. It currently gates no behaviour — nothing emits HSTS and nothing
redirects HTTP — so setting it true cannot cause a redirect loop behind a
reverse proxy or CDN. To control the `Secure` flag on auth cookies, use
`COOKIE_SECURE`.

### Duplicate active applicants stop the migration (2026-08-12)

Migration `20260812_0003` restores the rule that a department has at most one
**active** prospective member per email address, and builds a unique index to
hold it. A later step (`20260814_0003`) reconciles duplicates — but the index
is built first, so a database that already holds two active applicants with the
same email fails the upgrade at that index, before the reconciliation can run.

Run this before upgrading an installation older than 2026-08-12:

```sql
SELECT organization_id, LOWER(TRIM(email)) AS normalized_email, COUNT(*) AS active_rows
FROM prospective_members
WHERE status = 'active' AND email IS NOT NULL
GROUP BY organization_id, LOWER(TRIM(email))
HAVING COUNT(*) > 1;
```

**Any row it returns is a hard stop.** For each group, keep the record with the
earliest `created_at` (then the lowest `id`), review the applications linked to
the others, and set those others to `inactive`. Do not delete them. Re-run the
query until it returns nothing, then upgrade, and read the migration log
afterwards for anything the reconciliation merged. The full procedure is in the
[August 12–14 change audit](./CHANGE_AUDIT_2026-08.md#alembic-route-upgrade-data-path-7).

### `RATE_LIMIT_ENABLED` is enforced (2026-08-01)

The flag previously gated nothing. Production and staging now refuse to start
with it disabled, since turning it off removes brute-force protection from
every authentication and public endpoint at once.

## Changes you will notice after an upgrade

Newest first. Nothing here blocks a restart — these are changes an operator
should not have to discover by being surprised.

### Shared stations take ID cards, and can show event check-in (2026-12-31)

Nothing blocks a restart. This matters only if you have a
[shared station](../wiki/Shared-Stations.md).

- **Every existing station starts taking an ID card and PIN** (`2d8f5a1c7e93`).
  Nobody can use one until they set a PIN under **My Account → Security**. For a
  station that should open only by phone, **Edit** it and untick **Also take an ID
  card and PIN**. The downgrade deletes the PINs, and members set them again.
- **The room's event check-in is off** (`5b3e9c7d1f48`) until an IT Manager turns
  it on for a station.

### History: positions held twice, and changes to confirm (2026-12-31)

Nothing blocks a restart. Two migrations run.

- **`b7f41c06d9e5`** lets one position be held more than once in a period of
  service. **Back up before going below it:** where somebody has several entries for
  one title in a period, the downgrade keeps the latest and deletes the others.
- **`c3a86e19f4d2`** starts a dated history of ranks. Everybody's current rank is
  recorded with no start date, because none was kept. The downgrade drops that
  history and the Historian's answers.
- **With History on, holders of `history.manage` are emailed** when a chief rank or
  an office changes hands. Choose which are followed under **History → Titles, lists
  and clearance → Positions to track**.
- **The API**: `PATCH /api/v1/history/events/{id}` now requires
  `expected_revision_number`, and answers 409 if the event changed since.

### A new shift pattern makes its shifts when it is saved (2026-12-31)

Nothing blocks a restart. With **Automatic shift generation** on, saving a new
pattern puts its shifts on the calendar at once, out to **Weeks ahead**; before, they
came with the next 4:00 AM run. To save a pattern without shifts, give it a start
date beyond the weeks ahead. With the setting off, nothing changes.

### Google, Microsoft and Authentik sign-in (2026-12-31)

Nothing blocks a restart.

- **Only the provider the department chose works.** Before, choosing another
  sign-in method in Settings hid the button but the old address went on signing
  members in. Check **Settings → Authentication → Sign-in** before upgrading.
- **Members on a provider are no longer asked to change a password.** Migration
  `7be2c94d1f60` records how each session was opened. A session opened before the
  upgrade counts as a password one, so a member still asked should sign out and
  sign in again with the provider's button.
- **Password reset links are sent whichever sign-in the department uses.**

### Officer pages moved in the menu (2026-12-30)

Nothing blocks a restart, and no address changed. Finance Administration, Grants &
Fundraising, Short Links and Legal Documents are now listed under
**Administration**, and the department's gear list opens from Inventory
Administration. Update any SOP that gives directions through the old menus.

### Shared stations (2026-12-29)

Nothing here blocks a restart, and nothing changes until a station is added. The
department can put a touchscreen in a room and have members sign in to it by
scanning its code with their phone. The guide is
[Shared Stations](../wiki/Shared-Stations.md).

- **One migration** (`7c4e19b0a6d2`) adds three tables and a nullable
  `sessions.station_id`. **Its downgrade signs out everyone at a station and
  removes every station**, so each has to be set up again after a later upgrade.
- **A new permission**, `system.manage_stations`. No default position is given
  it; the IT Manager has it already.
- **Two new settings**, `SESSION_STATION_IDLE_TIMEOUT_MINUTES` (default `5`) and
  `SESSION_STATION_ABSOLUTE_MAX_HOURS` (default `4`). A hand-kept compose file
  needs both in the backend's `environment:` block before `.env` can change them.
- **Phones need `https://`.** A station cannot be used on a plain `http://`
  address.

### Stored figures and dates that change on their own (2026-12-26)

Nothing here blocks a restart. Six migrations run with the upgrade. Four of them
change or fill in what is already stored:

- **Campaign totals can go up** (`4d1f8a6b93ce`). A campaign's raised total now
  includes what its fundraising events made after expenses. If somebody also
  recorded an event's takings as a donation, that money is now counted twice:
  check campaigns that have events, and correct one of the two. The public
  website shows the new total. The downgrade goes back to donations only.
- **Some hire dates change** (`7e4c1b93d5af`). A member's first Service History
  stint and their hire date are now one date. Where they differed, the stint's
  date wins and the hire date is changed to match. Nobody's length of service
  changes. **The old hire dates are not kept**, so export the member list first
  if you may need them. The downgrade changes nothing back.
- **Every knowledge test gains a limit of 3** (`e7a42c91d5b6`). The third time a
  member leaves an open test, it is submitted. Clear **Submit after leaving this
  many times** on a test members may leave. The downgrade loses the recorded
  leaves.
- **Purchase and check requests record when they were submitted**
  (`6ed5ac5705eb`). Older ones get the date they were made. A cancelled one with
  no sign that it was ever submitted closes to approvers who never acted on it.

The other two add and change nothing you will see: `6c2f9d40a7b1` (every
QuickBooks file a payment went out in; earlier files were never recorded, so each
payment starts with its newest) and `b6d2f8a4c1e9` (website colors and photos).
**Downgrading `b6d2f8a4c1e9` deletes the website's photos**, which are kept
nowhere else.

### One backup a month is kept for a year (2026-12-26)

Nothing blocks a restart. Pruning used to delete every backup older than
`BACKUP_RETENTION_DAYS`. It now leaves the first backup of each month in place
for the twelve months before this one.

- **Restart the backup service** to pick it up: `docker compose up -d
--force-recreate backup`, with your usual `-f` files. A running one keeps
  the old rule.
- **Allow disk space for up to 12 more archives.** Each is a full copy of the
  database and uploads. `BACKUP_RETENTION_MONTHS` in `.env` changes the number,
  and `0` restores the old behaviour. A Compose file you maintain by hand needs
  that name added under the `backup` service before `.env` can change it; the
  default of 12 applies without it.
- **Keep replaced keys for at least 13 months**, and expect deleted member data
  to stay in the monthly backups that long. See
  [How long backups are kept](./BACKUP.md#how-long-backups-are-kept).

### Stock keys, payments over approval and scheduled sends (2026-12-22)

Nothing blocks a restart (#5578). Migration `a1d7e40c95b2` adds columns to
six tables and creates two, `inventory_stock_requests` and
`equipment_check_template_revisions`. It drops two foreign keys on equipment
check results. No existing row is changed.

- **Stock API calls need an `idempotency_key`.** Adding a lot or a delivery,
  issuing from or returning to a pool, issuing a kit, and the scanned
  distribute and return batches answer `422` without one. The web app sends it.
  A script of your own must send a new value for each change and repeat it only
  when it resends the same one. A browser tab left open through the upgrade
  has to be reloaded before it can move stock.
- **A payment more than 10% over the approved amount is not recorded.** Marking
  the purchase request paid sends it back for approval at the new amount. A
  script that calls the mark-paid endpoint gets a `200` whose `status` is
  `pending_approval`.
- **External crontab.** Scheduled reports that did not reach someone are retried
  hourly by a new task, `saved_report_retries` (minute 55 in the sample
  crontab). The in-process scheduler runs it with no setup. An installation that
  runs tasks from its own crontab needs that line, or failed recipients wait for
  the next scheduled date.
- **Scheduled emails go out at most once.** One interrupted by a restart is
  marked **Failed**, saying it may have gone out, instead of being sent again.
- **Going back to the previous version** needs the backup from before the
  upgrade, or `alembic downgrade`, which drops the new columns and marks any
  email caught mid-send as failed.

### Unraid and ARM databases keep binary logs and flush every commit (2026-12-22)

Nothing blocks a restart, and there is no migration (#5573). This applies to
`unraid/docker-compose-unraid.yml`,
`unraid/docker-compose-build-from-source.yml` and `docker-compose.arm.yml`.

- **What changed.** The Unraid stacks ran MySQL without binary logs and flushed
  about once a second, so a power cut could lose the last second of saved
  work. They now flush every commit and keep binary logs, as
  `docker-compose.prod.yml` does. The ARM override now keeps binary logs too.
- **The database container is recreated** the first time you run
  `docker compose up -d` with the new file. Take the usual backup first.
- **It uses more disk.** Binary logs are kept for 7 days beside the database;
  on Unraid that is `/mnt/user/appdata/the-logbook/mysql`. Set
  `MYSQL_BINLOG_EXPIRE_SECONDS` in `.env` to keep fewer (259200 is 3 days).
- **A stack in Unraid's Compose Manager** keeps its own copy of the file. Copy
  the new `command:` lines of the `db` service into it.

### Salesforce webhooks must send a signed timestamp (2026-12-16)

Nothing blocks a restart, and there is no migration. **Inbound Salesforce
webhook deliveries signed the old way are refused with `401`** and their
changes are not applied until the sender is updated.

- **What changed.** `POST /api/public/v1/webhooks/salesforce/{integration_id}`
  now requires an `X-Salesforce-Timestamp` header (Unix seconds), and
  `X-Salesforce-Signature` must be `sha256=` + the HMAC-SHA256 of
  `"{timestamp}." + body` with the integration's webhook secret. A timestamp
  more than 5 minutes from the server's clock is refused. Before, the
  signature covered only the body, so a captured delivery could be replayed
  after the 10-minute duplicate window to put members' old names, phone
  numbers and addresses back.
- **Way out 1 (recommended).** Update the Apex callout or middleware that
  posts to the webhook to send both headers; the snippet is in
  `wiki/Integration-Salesforce.md` under "Signing a delivery". Keep the
  sending host's clock in sync (NTP).
- **Way out 2.** Turn inbound sync off (set the sync direction to push-only)
  until the sender is updated, or use **Pull contacts** / scheduled sync,
  which do not use the webhook.
- **Departments not using the Salesforce webhook** are unaffected.

### Anonymous ballots keep the hour, not the second; ballot submissions leave the access log (2026-12-05)

Nothing blocks a restart, and there is no migration.

- **New anonymous votes are signed in a new format** (`hour:`), with only the
  UTC hour they were cast in. Votes already cast are not rewritten and still
  verify. **Rolling back to an image from before this change** leaves every
  anonymous vote cast since then failing that election's integrity check,
  because the older code cannot read the new format. Move forward rather than
  back once ballots have been cast.
- **Ballot submissions are no longer access-logged** by the backend or by the
  bundled nginx configs (`frontend/nginx.conf`,
  `infrastructure/nginx/nginx.conf`, `docker.conf`); errors still are. A
  reverse proxy, CDN or load balancer of your own in front of The Logbook
  still logs them with the client address and the exact second. Add the
  `/api/v1/elections/<id>/(ballot|vote|vote/bulk|proxy-vote)` rule shown in
  `docs/deployment/aws.md` to it, or turn its access log off for those paths.

### Outreach sheet emails say "event"; an edited shift template does not (2026-12-07)

Nothing blocks a restart. Revision `9d800ce9510b` rewrites a department's
stored **Shift Assignment**, **Shift Coverage Needed**, **Shift Reminder** and
**Post-Shift Attendance Validation** templates only where they still hold the
previous default exactly, so they say "event" when sent about a community
outreach signup sheet. A template the department edited is left alone and
keeps saying "shift" on a sheet until someone adds the new variables
(`{{shift_noun}}` and the rest, listed in the Email Templates screen) or uses
**Reset to Default**. Duty-shift emails read as before.

### Public lockouts hold with Redis; scheduled tasks run on the first pass after a restart; a finalized shift's crew is locked for everyone (2026-12-06 – 07)

Nothing blocks a restart and no migration is involved.

- **Public rate-limit lockouts are now enforced through Redis** (#5009).
  Before, a lockout applied only when Redis was down; with Redis up, the limit
  was a plain 60-second window. Kiosk guest sign-in and email lookup now lock
  an IP out for 10 minutes after more than 10 tries in a minute ("Too many
  sign-in attempts. Please try again in a few minutes."), and kiosk badge taps
  for 5 minutes after 60. Public forms and the other public endpoints that
  name a lockout get it too. A venue where many guests share one internet
  address can now hit this; an officer can still add guests by hand with
  **Add guest**. New Redis keys: `rate_limit_lockout:*`.
- **Every scheduled task runs once on the scheduler's first pass after a
  start** (#5007), instead of waiting out its interval. Expect one batch of
  due reminders, election closes and calendar checks shortly after each
  restart. Each task's own markers still stop a notice going out twice.
  _Narrowed on 2026-12-09:_ this now holds for tasks that repeat every few
  minutes or hours; a daily, weekly or monthly task runs at its set time (see
  "The built-in scheduler runs daily jobs at their set times" above).
- **A finalized shift's crew cannot be changed, even by `scheduling.manage`
  holders** (#5019). Assigning, removing, editing, confirming, declining and
  withdrawing answer "Shift was finalized", and Shift Details hides those
  controls. Reopen the shift to correct it.

### Dietary and accessibility answers are cleared from RSVPs 30 days after an event; roster exports are recorded (2026-12-07)

Nothing blocks a restart, and there is no migration.

- **A new nightly task, `event_rsvp_needs_retention`,** clears the dietary
  restrictions and accessibility needs members gave on RSVPs to events that
  ended more than 30 days ago. **The first run after the upgrade clears them
  from every older event at once, and this cannot be undone** except by
  restoring a database backup. The RSVPs themselves, attendance, and the
  needs each member saved on their profile are kept. A host that runs the
  tasks from cron rather than the built-in scheduler needs a line for the new
  task (`10 4 * * *`), or the answers are simply kept.
- **Exporting an event's attendance CSV now writes an audit entry**
  (`event_attendance_exported`: who, which event, how many rows, how many
  carried a member's request). The file is made only once that entry is
  written, so an export attempted while the backend is unreachable makes no
  file and says so. The export is also listed with the server's other exports
  in the security download activity, at 0 bytes because the file is built in
  the browser.
- **Saving Event Needs on a profile updates that member's RSVPs** to events
  that have not ended, so hosts see the current answer. Only RSVPs the member
  answered themselves: a roster a host added them to is not updated.

### A form with a required Member Lookup cannot be put on its link (2026-12-07)

Nothing blocks a restart and no migration is involved. A form's link never
shows a Member Lookup question, so a form that requires one could not be
answered there. Four changes are now refused with a sentence naming the
question: publishing such a form with **Public Access** on, turning **Public Access**
on once it is published, adding a required Member Lookup to a form that is on
its link, and making one required there. The API answers 400, as it does for
other refused form edits.

A form that is already published, public and has a required Member Lookup is
not changed: it keeps accepting answers without that question, and can still
be edited. Nothing lists those forms. If the department has one, make the
question optional, or turn **Public Access** off and fill the form in from
**Preview & Submit**.

### Stored session tokens are hashed; a restore signs everyone out (2026-12-06)

Nothing blocks a restart. Migration `d3cdca675759` (#5013), after
`c9f4b7e2a6d3`, replaces each `sessions.token` and `refresh_token` with its
SHA-256 digest, a thousand rows at a time. **Members stay signed in**: the
cookie still carries the token, and the server now hashes it before looking it
up.

- **Stop every old backend before the migration runs.** An old instance still
  serving afterwards finds no session, so its members are sent to sign in. The
  Docker restart already does this; a hand-run `alembic upgrade head` with the
  old service still up does not.
- **The migration does not reverse.** Its downgrade deletes every session, so
  everyone signs in again.
- **Backups no longer keep sign-ins.** `backup.sh` and the backup sidecar dump
  the `sessions` table's structure without its rows, and `backup.sh --restore`
  empties it, so every restore signs everyone out, including a restore of an
  older archive. A raw `mysqldump` still includes the rows; use `backup.sh`.
- **Archives taken before this upgrade can hold live session tokens.**
  Restrict access to them and dispose of them under your retention policy.

### A failed upgrade no longer tells you to delete your volumes (2026-12-06)

Nothing blocks a restart and no migration is involved. The schema-error
message in the backend log, `/health`'s `schema_error`, and the onboarding
check (now titled **Database Recovery Needed**) used to suggest
`docker compose down -v && docker compose up --build`, which deletes the
database and the uploads (#4991). They now say to stop writes, keep the
database and uploads, check the logs and the Alembic revision, and restore a
verified pre-upgrade backup only if repair is unsafe. See
[Recover from a failed upgrade](BACKUP.md#recover-from-a-failed-upgrade).
`TROUBLESHOOTING.md` no longer offers `down -v` as an update step.

### Fundraising: donors on the public website (2026-12-06)

Nothing blocks a restart. `c9f4b7e2a6d3` (#4968), after `dc867b3cb490`, adds
`fundraising_campaigns.public_donor_display` (`VARCHAR(10) NOT NULL DEFAULT
'off'`) and, on `donations`, `public_name` and `public_name_decision` (both
nullable). Each column is added only where absent. Existing campaigns read
`off` and say nothing about donors, and no gift's name reaches the public
website until a `fundraising.manage` holder approves it. The downgrade drops
the three columns and every review decision with them. New routes (#4968,
#5037): `GET /grants/campaigns/{id}/public-names`,
`PUT …/public-names/{donation_id}` (409 when the name changed since it was
read) and `POST …/public-names/decisions`. `GET
/training/skills-testing/candidates` now returns `name` as the display name
only, no longer falling back to the username, and a `member_reference` for
`training.manage` holders (#5021).

### Generated documents download and count toward Documents' total size (2026-12-06)

Nothing blocks a restart and no migration is involved. Published minutes and
property return reports, filed as generated HTML with no file, now open in
place in Documents and have **Download** (#5006). `GET
/documents/{id}/download` serves them as `.html` with
`Content-Security-Policy: sandbox` where it used to answer 404. Their size is
now counted, so Documents' **Total Size** rises after the upgrade without
anything having been uploaded.

### `/health` answers 503 when the database is lost; production MySQL flushes every commit; uploads volume ownership; document files cleaned up later (2026-12-06)

Nothing blocks a restart and no migration is involved.

- **`/health` answers 503 when a required dependency is lost after
  startup** (#4993). A lost database used to answer `degraded` with HTTP 200.
  It now answers `unhealthy` with HTTP 503 and `"ready": false`, and so does a
  lost Redis when `REDIS_REQUIRED=true`. A lost Redis is otherwise still
  `degraded` with HTTP 200. An uptime monitor that alerts only on a failed
  connection, or reads `status`, should now alert on any code other than 200.
  The backend container's own Docker healthcheck accepts 503 too, so
  `docker compose ps` does not tell you the backend is ready.
- **Production MySQL flushes every commit and keeps binary logs** (#4990).
  With `docker-compose.prod.yml` (and `docker-compose.minimal.yml`), MySQL
  runs with `innodb_flush_log_at_trx_commit=1` and `sync_binlog=1`, and keeps
  binary logs for `MYSQL_BINLOG_EXPIRE_SECONDS` (default 604800, 7 days).
  Before, production inherited the development file's `--skip-log-bin` and
  `innodb_flush_log_at_trx_commit=2`.
  - `docker compose up -d` recreates the `mysql` container, so the database
    restarts briefly.
  - The binary logs live in the `mysql_data` volume and hold a week of
    writes. Check free disk.
  - Writes are slightly slower.
  - The ARM override and the Unraid templates are unchanged and do not get
    these settings. See `KNOWN_LIMITATIONS.md`.
- **Document uploads on an existing `uploads` volume** (#4992). The backend
  image now creates `/app/uploads` owned by `appuser`, so a new volume is
  writable. A volume created from an earlier image can still be owned by
  `root`, and uploads to it fail with HTTP 500 and a `PermissionError`.
  Rebuilding does not change it. Check with
  `docker compose exec backend stat -c '%u:%g %a' /app/uploads`; if it reports
  `0:0`, follow "Local uploads fail with `PermissionError`" in
  `TROUBLESHOOTING.md`.
- **Additive API changes** a script or integration may notice:
  `POST /admin-hours/entries/bulk-approve` returns `skipped_self` beside
  `approved_count` (#4998); outgoing generic webhooks carry an
  `X-Webhook-Delivery` id that stays the same on each retry, so a receiver can
  ignore one it has already handled (#4966); an event's RSVP list carries an
  optional `excuse_request_status`, and two new `series-eligibility` GET routes
  serve the series excuse form (#4973). Nothing is removed.
- **Deleting a document or folder queues its files** (#4997). The stored
  files are removed after the delete commits. One that cannot be removed is
  retried by the hourly `pending_file_deletions` task (reason
  `document_deleted`) instead of being left on disk.

### Medical screening: appointment times, a calendar invite, a formatted physicals page and an editable due reminder (2026-12-06)

Nothing blocks a restart. Three migrations run after `b911b3aee4e7` (the
day-before reminder, above), each guarded and safe to run twice:

- `1a54c458c998` (#4955) lets `email_templates.template_type` and
  `scheduled_emails.template_type` hold `screening_expiry_reminder`. Its
  downgrade deletes rows of that type, a department's edits included.
- `c9558088051d` (#4960) adds `screening_info_pages.content_format`
  (`NOT NULL`, default `text`). Existing pages read `text` and display exactly
  as before until an officer saves them.
- `dc867b3cb490` (#4961) adds `screening_records.scheduled_time` (`TIME NULL`)
  and `screening_schedule_notices.scheduled_time_key`
  (`VARCHAR(5) NOT NULL DEFAULT ''`), and widens the notice table's unique key
  to `(screening_record_id, scheduled_date, scheduled_time_key)`. Existing
  records stay "date, no time". The downgrade keeps only the newest
  confirmation of each record and day, so the old key can be restored.

**What members will notice.** The 90/60/30/7-day screening reminder is now
the **Medical Screening Due Reminder** template (Communications → Email
Templates). It keeps its subject, but its default now links to the physicals
information page and lists the office posted there, instead of the
dashboard. Switching it off marks reminders as sent without sending them, so
switching it back on sends no backlog. The **Medical Screening Scheduled**
confirmation now attaches `appointment.ics`, always titled "Medical
appointment", and the record form has an **Email the member a confirmation**
box, ticked by default, to skip it.

### Applicants are emailed about their physical; recruitment can be paused; fundraising goals on the Support page; one form to decline and ask to be excused (2026-12-05)

Nothing blocks a restart. Three migrations, all additive, each skipping a step
already done: `2ab993dafede` (#4920) adds the pause columns to
`membership_pipelines`, a nullable `recruitment_hold` to
`prospective_members`, and two values to the email template type enum;
`a3d7e1c5f9b2` and `b6e2f8a4d1c7` (#4949) add switches to
`public_site_settings` and `fundraising_campaigns` that default to off.
Existing pipelines read as open and existing campaigns as not shown, so
nothing changes until somebody uses the new settings.

- **Applicants with a scheduled screening are now emailed** (#4963). Saving a
  screening date for an applicant still in the pipeline sends the **Medical
  Screening Scheduled** email, with a private link to a public "where to go and
  what to bring" page at `/physicals/<link>`, valid for 90 days and only while
  the applicant is in the pipeline. Before, only members got the email.
  Records scheduled before the upgrade are not emailed. The department's
  switch on the template turns it off for everyone.
- **A new hourly task, `membership_recruitment_reopen`** (#4920), re-opens a
  paused pipeline on its re-opening date and emails the applicants the pause
  held. It does nothing until a pipeline is paused. A host that runs the tasks
  from cron rather than the built-in scheduler needs the new line from
  `app/services/scheduled_tasks.py`.
- **Declining a session or meeting that counts is one form** (#4958). The
  2026-11-30 entry below says **Not Going** requires a reason; it no longer
  does. The RSVP form now carries an **Ask to be excused** section, ticked by
  default, and one **Submit RSVP** saves the answer and sends the request.
  **Going** or joining the waitlist withdraws a request still waiting.

### Seat emails open the right tab; a report column and a chat line count completed training only (2026-12-05)

Nothing blocks a restart and no migration is involved. Fixes to defects the
November 26 – 28 documentation pass recorded:

- **The open-seats email and the seat-request emails link to the event page's
  Staffing & outreach tab** (`?tab=staffing`), where the seats are. They
  linked to the event page, which opens on Overview. Emails already sent keep
  the old link.
- **The Training & Program Progress Summary's per-course Total Hours counts
  completed records only**, as the per-member hours beside it have since
  #4746. The column can read lower than on an older copy; a scheduled report
  email shows the new figure from its next run.
- **A bulk add of training records posts "_N_ completed training record(s)
  were added." to chat**, counting the completed ones, and posts nothing when
  none is completed. It read "_N_ training record(s) were added." and counted
  every record.
- **A department message is still emailed to the rest of its audience when
  one member's delivery was already recorded.** Before, on a retry or a second
  worker, the members after that one could be skipped and their delivery rows
  left pending with no retry scheduled, with "Department message email
  escalation failed: greenlet_spawn has not been called" in the log. Rows
  left pending that way are picked up by the existing stranded-delivery
  recovery task.
- **Add to Calendar** carries a listed location from **More** and from the
  Events list too, and a draft event no longer offers the two reminders.

### Dietary questions, a new screening email and three website pages (2026-12-03)

Nothing here blocks a restart. Five migrations run on startup
(`e7b3c9d1a5f2`, `dc1577ba3a1d`, `f4a8c2e6b9d1`, `a4b23dbf1108`,
`35e2ddbe31ae`). Each only adds columns, tables or an enum value, and none
narrows a column. They come from #4863, #4868, #4869, #4872 and #4878.

- **Most events stop asking about dietary restrictions** (#4869). The RSVP
  form asks only on an event with **Ask about dietary restrictions (food will
  be served)** ticked. The upgrade ticks it on every event whose RSVPs already
  hold a dietary answer. Every other event, and **every event template**,
  starts with it off. Re-tick it on templates for events that serve food.
  Members can now save their needs under **My Account → Event Needs**. No
  screen shows the answers to organizers yet; see "Found by the December 2 – 3
  Documentation Pass" in `KNOWN_LIMITATIONS.md`.
- **Members get an email when an officer schedules their medical screening**
  (#4863). It sends as soon as a record is saved as **Scheduled** with a date
  that is today or later. Records already scheduled are not confirmed until
  their date changes. To change its wording or switch it off, use **Medical
  Screening Scheduled** under **Communications → Email Templates**. Fill in
  the new **Info Page** tab under Medical Screening first, because the email
  links to it.
- **The public website gains History, Minutes and Support pages** (#4868,
  #4872, #4878). All three are off until someone turns them on. Minutes shows
  only minutes the department already posts publicly. History shows only what
  History has made public.
- **Waiver request history keeps its order within a second** (#4869).
  `attendance_waiver_request_actions.created_at` is widened to microseconds.
  Entries written before the upgrade keep a fraction of zero.
- **Location data is stripped from every member photo upload** (#4865), not
  only from waiver photos. Files already stored are unchanged.

### Figures, reminders and refusals changed by the pass 6 reviews (2026-11-28)

Nothing blocks a restart and none of these has a migration or a setting to
restore the old behaviour. They come from the application reviews merged
2026-11-26 to 28 (#4729 to #4751).

**Emails and notices that start or stop:**

- **Remind Non-respondents and Remind All Members on an event now send**
  (#4747, EV2-15), as a notification and an email. Before, the button reported
  success and sent nothing, so officers who press it out of habit will now
  reach members. A draft event is refused.
- **Certification expiry alerts and an event's "Going" reminders skip members
  who have left** (#4740). The scheduled event reminder sends one reminder
  when two reminder times fall due together (#4747).
- **Security alerts reach the audit log** (#4751, ORU2-18): a blocked
  privilege-escalation attempt, a brute-force detection and the other
  security-monitoring alerts. Their audit rows were rolled back before, so
  earlier alerts are only in the application log.
- **Approving, rejecting and bulk-approving admin hours are audited** (#4745).
- **Finishing an equipment check that was saved part-way now alerts**
  (#4729, EC2-16): the failure notice goes out and the rig's deficiency flag
  is set or cleared, as for a check filed in one go. A crew with an
  unfinished check still gets the end-of-shift reminder. Expect alerts that
  were missing before.
- **Chat channels and generic webhooks** (#4741): `event.created` no longer
  fires for a draft; it fires when the draft is published (an event created
  already published fires at once, as before). `training.recorded` fires only
  for a completed record, so a receiving system that counted every record
  will see fewer. The one-line chat summary of a bulk add counted every record
  until 2026-12-05; see the entry for that date.
- **A scheduled department message that fails to publish stays scheduled**
  and is retried on the next 15-minute run (#4736). Editing a published
  message no longer re-sends it or changes who has it.

**Figures that change with no action:**

- **Dues.** Total Waived counts only the unpaid part of a waived record, so
  Total Outstanding no longer reads too low; the dues delinquency report
  follows (#4750, FIN2-12).
- **Grants and fundraising.** Outstanding Pledges includes pledges marked
  Overdue; Compliance Tasks Due includes tasks marked Overdue and past due;
  year-to-date totals turn over at the department's midnight; the Donations
  total counts completed gifts only (#4743).
- **Reports.** The Annual Training Report and Training Summary count hours
  from completed records only, and the annual report counts approved shift
  reports only, so totals can be lower than on an older copy. Inventory
  Status no longer subtracts issued stock from **Available** and leaves
  retired items out. The Member Roster's **Joined** is the hire date (#4746).
  A scheduled report email shows the new figures from its next run.
- **Training.** A certificate counts as in force through its expiry day on a
  member's stats, and voided or cancelled records no longer count as expired
  (#4748).

**Things that now refuse or behave differently:**

- **Admin hours clocked out past the category's session limit are capped at
  the limit and sent to Pending Review** (#4745, AH2-6), as the half-hourly
  check already did. Expect more pending entries on categories with a limit.
  A manual entry that overlaps a session still running is refused.
- **Approved time off no longer removes a member from a finalized shift**
  (#4749, SCH2-16). A member cannot decline a seat on a finalized or
  cancelled shift.
- **A fiscal year whose end date is before its start date is refused** by the
  server (#4750).
- **The department's only administrator cannot have their rank cleared or be
  moved to the administrative class** (#4751). They can be moved to
  Probationary, which still signs in.
- **An applicant who is on hold, rejected, withdrawn or inactive cannot be
  converted to a member**, and an application reactivated long ago and idle
  since is marked Inactive again at the next nightly run (#4734). Where
  automatic purging is on, check the inactive list after the first night.
- **The ✕ that clears a persistent dashboard message** shows only to officers
  with `notifications.manage` (#4736). Officers with only `settings.manage`
  saw it before and it failed for them.
- **Saving Microsoft 365 settings needs the Application (client) ID typed
  again** each time: it is stored encrypted and never shown (#4741, INT2-16
  open). A directory connected through the screen now works without
  reconnecting.
- **The check-in QR code is not offered on a draft event**, and a code on
  display comes down when the event is cancelled or closed (#4758, #4747).

**Two things to check by hand.** Before #4741, saving the Claude (MCP)
integration's settings turned **Let members connect with their own account**
off without saying so. A department that saved those settings should open
them and confirm the switch. And a shift created before this upgrade with
**Custom Times** that end earlier in the day than its template's may have been
saved running into the next day (#4749, SCH2-20). Nothing corrects those
shifts; an officer should look over shifts made that way.

### Minutes quorum and reminders; outreach goals and CRR tags (2026-11-26)

Nothing blocks a restart and no migration is involved. Behaviour that changes
on upgrade, with no setting to restore the old one:

- **A quorum set as a number of members rounds up** (#4728, MM6-10). A
  fractional threshold such as 2.5 now needs 3 present, and the requirement is
  never below one; before, it rounded down. Adopted minutes keep the quorum
  they were adopted with, but a draft is recounted the next time its quorum is
  checked and can change from met to not met.
- **Bell reminders for minutes action items cover adopted minutes only, and
  now include overdue items** (MM6-14), as the reminder emails and **Action
  Items** already did. Assignees of items on draft minutes stop being
  reminded; assignees of overdue items start.
- **Adopting minutes emails assignees only about open items** (MM6-13), so a
  re-adoption after a reopen does not resend finished or cancelled ones.
- **An approved meeting cannot be edited back out of Approved** (MM6-15).
- **A retired CRR tag cannot be added** to an activity or a type, and **a new
  outreach goal cannot be set on a retired CRR count** (owner decisions of
  2026-11-26, #4726). Tags and goals already in place stay and keep counting.
- **Outreach Impact's all-time totals count an event a request was scheduled
  onto** (#4726), as the period report beside them already did, so an
  all-time figure can rise on upgrade.
- **The daily CRR resident-details clearing now keeps its audit row**
  (#4718). Before, the row was rolled back, so the audit log has no record of
  clearings made before the upgrade.

### Deleting an event now deletes the files attached to it (2026-11-24)

Nothing blocks a restart, and no migration ships with this change.

- **Download any event attachment you must keep before deleting the event.**
  Deleting an event, or a recurring series or the rest of one, now removes the
  files uploaded to those events' Attachments from storage (owner decision of
  2026-11-23). A file another event still lists is kept. The files cannot be
  recovered from the application afterwards.
- The event's folder under **Event Attachments** in Documents is not touched:
  its documents stay where they are.
- A file that cannot be removed straight away (an unreachable remote store)
  is retried by the hourly `pending_file_deletions` sweep.

### Outreach feedback notifies the request's coordinator (2026-11-24)

Nothing blocks a restart. Migration `d41f7a2c9e58` adds
`outreach_feedback_received` to `email_templates.template_type` and
`scheduled_emails.template_type`, and changes no other table. A downgrade
deletes rows of that type, a department's edits included.

Nothing is sent until a department has chosen a feedback form (see
`0a4667186b2d` below). Once one is chosen, each response sends the request's
coordinator (or the default coordinator, or failing both every member who
manages events) an email and an in-app notice. There is no backlog to catch
up: only responses sent after the upgrade notify anyone.

### Erasure repairs, apparatus sign-up approval, requester feedback and waiver rules (2026-11-23)

Nothing blocks a restart. Ten migrations arrive together and run in one
`alembic upgrade head`; the single head afterwards is `07abf8e6553b`. Two of
them rewrite stored data and **cannot be undone** by a downgrade, so take the
backup described above first.

- **`1f3a6c2d9e40` (data only, irreversible, #4615).** For members already
  anonymised, it renames training attachment entries that kept a file name but
  no stored file to "certificate" or "attachment", and it re-excuses meeting
  attendance rows that anonymisation had turned into absences although a
  waiver was granted. Batched, and safe to run twice.
- **`9c41e7b2d5a3` (data only, irreversible, #4624).** Writes "Former member"
  where an anonymised member's name was stored as an instructor:
  `event_templates.training_details`, `training_sessions.instructor` and the
  matching attendees' `training_records.instructor`.
- **`5c8e1f3a9d27` (#4613).** Adds `require_signup_approval` (default off) to
  apparatus event templates and plans, and creates
  `apparatus_event_seat_requests`. **New scheduled task**
  `apparatus_seat_request_lapse`, every 15 minutes. A deployment that drives
  tasks from an external cron needs the line
  `*/15 * * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=apparatus_seat_request_lapse`.
  No new email goes out until a template turns approval on.
- **`0a4667186b2d` (#4587).** Creates `event_request_feedback`. No email
  changes until a department picks a feedback form. Once one is picked, the
  built-in **Completed** email to an outreach requester carries a link to the
  status page to leave feedback. Two new public, rate-limited routes, `GET`
  and `POST /api/v1/event-requests/status/{token}/feedback`, serve it.
- **`07abf8e6553b` (#4614).** Creates the empty table
  `rolling_requirement_last_met`. It has no backfill: last-met dates start with
  the first daily compliance run after the upgrade, so a member already told
  about a lapse is not emailed again until they meet the requirement and lapse
  again.
- **`bfb747c095c3` (#4621).** Adds `program_requirement_reopened` to the email
  template type columns. A downgrade deletes rows of that type.
- **`b37218495d33` (#4608).** Drops the index `idx_meeting_attendees_meeting`
  where another index leads on `meeting_id`. It does nothing otherwise, and no
  rows change.
- **Merges:** `39818e142d35`, `986d6575af35`, `e7ed388345a4`.

Behaviour that changes on upgrade, with no setting to restore the old one:

- **Cancelling or deleting an event voids approved waiver requests**, not
  only pending ones (owner decision of 2026-11-23, #4619). Each voided approval
  stops counting toward the member's yearly limit, comes off the minutes for a
  meeting, and the member is told. Denied requests are kept.
- **Meeting-waiver notices are required.** The expiry, moved-meeting and
  question emails go out under **Changes to your training record**, which a
  member cannot switch off.
- **The waiver policy read is narrower.** `GET .../waivers/requests/policy`
  (training and meetings) no longer returns the approver and copy-to position
  ids or `chief_alternate_user_id` unless the caller holds the workflow's
  manage permission.
- **Report key renamed.** The annual and monthly compliance reports'
  `record_completeness.records_with_certification` is now
  `records_with_course_name`. Reports stored before the upgrade keep the old
  key, so a script reading both needs to accept either.
- **Draft events.** A holder of `training.manage` now sees and opens draft
  Training events; members see no drafts anywhere, the training calendar
  included (#4641).
- **Webhook audit events.** Five public-webhook audit events are now recorded
  against the department (#4644). Rows written before the upgrade stay
  platform-level; there is no backfill.

### Yearly outreach goals (2026-11-24)

Nothing blocks a restart. Migration `1735810be510` creates `outreach_goals`
and changes no existing table; the downgrade drops it and every goal in it.
No goal exists until a department sets one under Events Settings → Outreach
Goals.

### Training sign-off reminders (2026-11-23)

Nothing blocks a restart. Migration `5845dae0c277` adds the
`training_approval_reminder` email template type to
`email_templates.template_type` and `scheduled_emails.template_type`, and
changes no other table. It builds on `d41f7a2c9e58`.

- **A one-time burst of sign-off reminders.** The new daily
  `training_approval_reminders` task (07:50) emails the training officers
  about each training session whose sign-off has waited 7 days, and once more
  at 14 days. The first run after the upgrade reminds every approval already
  waiting 7 days or more, once (an approval past 14 days gets one email, not
  two). A host that runs the tasks from cron rather than the built-in
  scheduler needs the new line from `app/services/scheduled_tasks.py`.

### Community risk reduction tracking, and a street map that loads tiles from OpenStreetMap (2026-11-23)

Nothing blocks a restart. Migrations `89c0b481fe55` and `5c2e8a417d90` create
the CRR tables, add a source column and the `crr_activity` entry method to
Admin Hours, and change no existing row except the stored positions below.

- **Two permissions are added to stored positions.** `crr.record` goes to
  every built-in position holding `events.manage` (or `events.*`) and to the
  Community Outreach Team; `crr.view_contact` goes to the Community Outreach
  Manager (`public_outreach`), the fire, deputy and assistant chiefs, and the
  president. A position the
  department created is not changed. The downgrade revokes both.
- **Resident details are cleared on a schedule.** A daily task (03:55 UTC
  when run from cron; under the built-in scheduler, every 24 hours from startup
  until 2026-12-09 and at 03:55 department time since)
  clears the address, name, phone, email and notes of CRR activities older
  than the department's period, 24 months unless changed under Events
  Settings → CRR Catalogue. The ZIP code and counts are kept. What it clears
  cannot be restored except from a backup.
- **The CSP now allows images from `https://tile.openstreetmap.org`** in all
  three nginx configs (`frontend/nginx.conf`,
  `infrastructure/nginx/nginx.conf`, `infrastructure/nginx/docker.conf`), for
  the map on Outreach Impact. The map loads only when someone presses **Show
  map**, and then each viewer's browser fetches tiles from OpenStreetMap,
  which tells OpenStreetMap what area is being viewed. No activity, count or
  ZIP code is sent.
  - **Your own reverse proxy in front** (Unraid, Traefik, a load balancer)
    that sets its own Content-Security-Policy must add the same host to
    `img-src`, or the map shows its circles over a blank background.
  - **An air-gapped install, or one whose network blocks the host,** gets the
    same blank background and a note saying the street map could not load.
    Nothing else is affected.
- **New frontend dependency:** `leaflet` (BSD-2-Clause), loaded only with the
  map.
- **The bundled ZIP data grows** from about 1.5 MB to 2.2 MB: it now carries
  each ZIP code's centre, from the same GeoNames source and licence.

### Erasing a member now redacts their separation letters and deletes their personal folder (2026-11-23)

Nothing blocks a restart, and no migration ships with this change.

- **Download anything you must keep before upgrading.** Anonymising a member,
  and permanently deleting one, now deletes every folder the member owns under
  **Member Files**, with its sub-folders and documents, files included (owner
  decision of 2026-11-23, LIFE-11). A file another record still names is
  kept. It cannot be recovered from the application afterwards.
- The same two actions rewrite the member's **separation letters** in Member
  Separations: the home address and the stated reason for leaving are removed
  for good, and the item list and values stay. A letter saved before this
  version has no link to its member, so it is found by its name ("Property
  Return - <legal name> - <date>") and, when the member has a membership
  number, by that number printed in it. Letters saved from now on record the
  member.
- A personal document that cannot be deleted (catalogued in History, or a
  receipt a submitted finance record relies on) now refuses the anonymisation
  (400) or the permanent delete (409), with nothing changed.
- The `user_anonymized` audit event and the anonymise response gain
  `separation_letters_redacted`, `personal_folders_deleted`,
  `personal_documents_deleted` and `personal_document_files_queued`;
  `user_hard_deleted` gains the first three. Integers only. Anonymising a
  member with queued files is followed by a `pending_file_deletions_completed`
  event.

### Outreach: a phone-only request repaired, event volunteer calls, self-ticking steps (2026-11-23)

Nothing blocks a restart.

- **Migration `c4e7a9d2f1b8` repairs installations that skipped
  `5a41041e328b`.** Where startup stamped the database past that revision
  without running it, `event_requests.contact_email` stayed NOT NULL, and a
  request entered for a caller who gave only a phone number failed with
  "Internal server error" (MySQL 1048). The next start relaxes the column. It
  does nothing on an installation where `5a41041e328b` ran.
- **Migration `e3b8d61f4a27`** adds the nullable `events.volunteer_call_sent_at`,
  recorded when an outreach event's own signup sheet emails the membership for
  help. Existing rows stay NULL. The downgrade drops the column.
- **Four checklist steps on a request now follow the request's state**
  (Review Request, Assign Coordinator, Confirm Date, Arrange Volunteers) and
  cannot be ticked by hand. A tick a coordinator made by hand on one of them is
  overridden: a postponed request, for example, loses its Confirm Date tick.
- **A swap on an outreach volunteer seat moves the event RSVP** to the member
  who takes the seat.

### Training waivers: nobody grants or extends their own (2026-11-22)

Nothing blocks a restart. Merge revision `561a3e9f4165` joins two heads and
changes no table.

- `POST /training/waivers` returns 400 for a waiver naming the caller, and
  `PATCH` returns 403 on the caller's own waiver. Deactivating
  one's own waiver (the delete route) is still allowed, as it excuses nothing. **In a department where one
  officer is the only holder of `training.manage`, that officer can no longer
  excuse their own training**; another officer must be given the permission.
  See "Separation of Duties" in `docs/KNOWN_LIMITATIONS.md`.

### Compliance matrix CSV gains expiry columns; evaluation goals become a list (2026-11-22)

Nothing blocks a restart, and nothing is migrated.

- **The compliance matrix CSV has one `<requirement> expiry` column per
  certification requirement**, after Percent. A spreadsheet or script that
  reads the export by column position needs updating.
- **A Goals item on an evaluation is now a list of goals with target dates.**
  An older free-text answer is shown as one goal and saved in the new shape the
  next time the part is saved; a submitted part is left as it is. The
  required-item message reads "Set at least one goal in '…'."
- **A period's signed evaluation PDFs download as one zip**
  (`GET /evaluations/export-pdfs`). It asks for step-up verification and is
  monitored as a bulk export.

### Store windows close at their closing time (2026-11-22)

Nothing blocks a restart, and nothing is migrated. A window set to close
automatically now stops taking orders at its exact closing time, not when the
15-minute job next runs; a window whose closing time has passed cannot be
reopened until the time is moved later. Giving a draft window an opening time
makes it Scheduled, and clearing the time makes it a draft again. See
`docs/STOREFRONT_MODULE.md`.

### Leave: stand-in notices, a cover prompt, a calendar and an export (2026-11-22)

Nothing blocks a restart. Migration `b6e3d1f47a29` adds three email template
types (`leave_cover_named`, `leave_cover_cleared`, `leave_cover_ended`) to
`email_templates.template_type` and `scheduled_emails.template_type`, and
changes no other table. It builds on `c4e7a9d2f1b8`.

- **Stand-ins are told.** The officer named to cover an approver gets an
  email and an in-app notice when named, when the cover is cleared, and the
  day after it ends. The first daily run after the upgrade tells the
  stand-ins of covers that ended in the past seven days, once; older covers
  are never told.
- **Approvers going on leave are asked to name a stand-in.** An approver's
  approval email gains one sentence asking them to, and **Leave Requests**
  offers the dates. The sentence is part of the email's summary, so a
  department that edited the Leave of Absence Notice template still gets it.
- **Calendar** and **Export leave records** appear on **Leave Requests** for
  the officers who manage leave. Each view of the calendar and each export
  is written to the audit log. The export has no reasons.
- **Downgrading** deletes any template or scheduled email of the three new
  types before narrowing the column.

### Store payment reminders get their own email choice (2026-11-22)

Nothing blocks a restart, and nothing is migrated.

- **A member who turned off Store announcements receives store payment
  reminders again.** Reminders were part of that group, so muting "ordering is
  open" also muted being told about money owed. They are now the separate
  optional **Your store balance** kind (`store_balance`), on by default, with
  no carry-over from the announcements choice (owner decision, W67b-17). A
  member can turn it off on their notification settings; a department can
  make it required.
- **Store announcements now covers only** the ordering-window notices and the
  vendor-order update.

### History events and apparatus; outreach positions renamed; Zeffy dues wait for a treasurer (2026-11-22)

Nothing blocks a restart. Recorded by the November 21 – 22 documentation
pass for changes that merged without an entry here.

- **History: events, apparatus, timeline and "Today in history"**
  (`9cce83b31c70`, #4537). Adds twelve `history_*` tables,
  `history_titles.show_on_timeline` (off for every existing title) and
  optional held-from / held-to dates on `historical_member_period_titles`.
  Existing rows get no dates; nothing is guessed from a service period, so
  nothing reaches the timeline until the Historian dates a held title and
  switches the title on. With the History module on, a **Today in history**
  card appears on every member's Dashboard on a day with a matching entry.
  **Downgrading** past this revision drops every event, historical apparatus
  record, their links, the station and type lists, the timeline switches and
  the title dates: take a backup first.
- **Outreach positions are renamed** (`1a5c18b46791`, #4505). The seeded
  **Public Outreach** position becomes **Community Outreach Manager** and
  **Community Education / Outreach Team** becomes **Community Outreach
  Team**, with their descriptions, and the guest headcount reminder email now
  names the report **Outreach Impact**. Only rows still carrying the seeded
  wording change: a position your department renamed keeps its name. Slugs
  and permissions are unchanged.
- **A volunteer's RSVP no longer takes an attendee seat** (`c7e1a94d2f58`,
  #4524). Existing volunteer RSVPs on outreach signup sheets are marked, so an
  event's free places can rise after the upgrade.
- **Zeffy membership payments are no longer credited to dues automatically**
  (#4519, ADV2-11). Each new dues payment waits as **Awaiting confirmation**
  on Grants & Fundraising → Zeffy until a `finance.manage` holder confirms
  whose dues it pays. Payments already credited are unchanged.
- **An applicant who edited their own details** (`809893462b67`, #4542) is
  matched to a member only by the transfer link. The migration backfills
  this from the activity log for applications already edited.
- **`GET /api/v1/training/reports/compliance-forecast`** (#4485) now returns
  `{members, averages}` instead of a bare list. A script reading the list
  must read `.members`. `GET /api/v1/training/competency-matrix` is retired
  and answers 404 (#4540); the Compliance Matrix answers the same question.

### Leave requests: an approver's own request goes to the Chief; approver cover (2026-11-21)

Nothing blocks a restart. Migration `a9763f96e072` adds a column to
`leave_requests`, two to `leave_request_votes`, and the table
`leave_approver_covers`.

- **An approver's own request goes to the Chief.** A request made by a member
  who holds one of the department's approver positions is now decided by the
  Chief, not by the other approvers (or by the officers who manage leave when
  the member is the Chief). Only requests made after the upgrade; one already
  waiting keeps the approvers it had.
- **Votes are stored per approver's seat.** Every existing vote is backfilled
  as the voter's own seat, so the tally of a waiting request does not change.
- **Approver cover** appears on **Leave Requests** for approvers and the
  officers who manage leave. Nothing is covered until someone sets a cover.
- **The shift assignment picker** marks members with an undecided leave
  request on the shift's date as **leave requested**. They can still be
  assigned.
- **Downgrading** deletes every vote a stand-in cast in an approver's place,
  and the covers. A request those votes had not yet settled waits for those
  approvers again.

### A command to clear orphaned member files; removing a training record's file (2026-11-21)

Nothing blocks a restart, and nothing runs by itself. Owner decisions
2026-11-21.

- **`scripts/sweep_orphaned_member_files.py`** finds files in the
  member-owned storage areas that no record names any more, and with
  `--apply` deletes them. Run the dry run first; it prints counts only. It
  refuses while an upload relocation or remote migration is unfinalized, and
  sweeps the uploads volume only. How to run it on Docker, Unraid and AWS EC2
  is in [`backend/scripts/README.md`](../backend/scripts/README.md#sweep_orphaned_member_filespy).
- **A file uploaded to a training record can now be removed** from the
  record's Files dialog: by a training officer, or by the member for a file
  they uploaded. Certificates copied by an approval, and files on voided
  records, stay. Each removal is audited as
  `training_record_attachment_removed`.

### The permanent-delete audit event changes shape, and a failed audit write refuses the delete (2026-11-21)

Nothing blocks a restart. Owner decision 2026-11-21.

- **`user_hard_deleted` is now written inside the delete's own transaction**, so a
  delete never commits without it. It no longer carries `files_deleted`,
  `files_not_deleted` or `files_shared_kept`, which are known only after the
  commit. It carries `files_queued` instead.
- **The file outcome moves to a `pending_file_deletions_completed` event**
  written straight after, with `files_deleted`, `files_shared_kept` and
  `files_still_pending` (the old `files_not_deleted`), plus `trigger:
"member_hard_delete"`, `deleted_user_id` and `user_hard_deleted_audit_id`
  naming the first event. A SIEM rule or export reading the file counts off
  `user_hard_deleted` must move to this event.
- **A permanent delete whose audit row cannot be written is refused** with a
  500 and rolls back: the member and their files stay. Every other audit event
  still never blocks the action it records.

### Outreach requests by phone, apparatus events, step assignees and self-approval blocks (2026-11-21)

Nothing blocks a restart. Seventeen migrations land in this range, two of
them merge revisions; `main` at `b0187eae` has one head, `3daf47506e9e`
(checked with `alembic heads`). The two leave-request entries below, dated
2026-11-16 and 2026-11-17, describe changes that merged in this same range
(#4393). Read them too.

**Migrations**, each additive unless noted:

| Revision                       | What it does to existing data                                                                                                                                                                                                                                                                                         | Downgrade                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a6c3e8d17f42`                 | Nullable `evaluation_steps.assignee_id`. Existing steps stay NULL: the workflow decides, as before                                                                                                                                                                                                                    | Drops every named step assignee                                                                                                                                                  |
| `790a86084359`                 | Nullable `events.guest_headcount`                                                                                                                                                                                                                                                                                     | Drops counts entered                                                                                                                                                             |
| `73f64017f9e2`                 | New `guest_headcount_reminder` email template type                                                                                                                                                                                                                                                                    | Deletes those template rows, a department's edits included                                                                                                                       |
| `3f8a1c6e2b94`                 | Six apparatus-event tables. Grants `apparatus_events.manage` to seeded positions holding `events.manage` or `events.*`, and `apparatus_events.signup` to seeded positions holding `events.view`, `events.manage` or `events.*`. Positions your department created are not touched: grant them by hand if they need it | Drops the tables, crew assignments with them, and removes both grants from seeded positions, including any added by hand since                                                   |
| `3daf47506e9e`                 | New `apparatus_event_seat_calls` table                                                                                                                                                                                                                                                                                | Drops that table only                                                                                                                                                            |
| `56377b666eb3`                 | Nullable `event_templates.training_details`                                                                                                                                                                                                                                                                           | Drops saved template training details; events already created keep theirs                                                                                                        |
| `0c22a95b94b8`                 | Rewrites bare-string entries in training records' attachment lists into the one stored object shape                                                                                                                                                                                                                   | See the training note below                                                                                                                                                      |
| `7d6769fca85c`                 | Gives each training-record attachment entry a stable id                                                                                                                                                                                                                                                               | See the training note below                                                                                                                                                      |
| `5a41041e328b`                 | `event_requests.contact_email` becomes nullable; a new `source` column reads `web` for every existing request                                                                                                                                                                                                         | Fills a NULL email with an empty string before restoring NOT NULL. The previous release then fails to email those requesters and logs it; upgrading again does not undo the fill |
| `e016062a4127`                 | `preferred_date_start` / `preferred_date_end` change from DATETIME to DATE. A midnight value keeps its date; any other value is read as UTC and moved to the department's calendar day                                                                                                                                | Returns them to midnight DATETIME; no data lost                                                                                                                                  |
| `9b73e3dcaec7`                 | Nullable `events.staffing_shift_id` (SET NULL) and `events.staffing_roles`                                                                                                                                                                                                                                            | Drops both; signup sheets already opened stay on the schedule but lose their link to the event                                                                                   |
| `d1dfb6c68e9b`                 | Four nullable outreach close-out columns on events                                                                                                                                                                                                                                                                    | Drops what was recorded in them                                                                                                                                                  |
| `e5a9c3d71b28`, `7b4e2d9c1a63` | Leave request conversation, escalation and early end                                                                                                                                                                                                                                                                  | See the 2026-11-16 and 2026-11-17 entries                                                                                                                                        |
| `d5946cb2bd41`                 | `pending_file_deletions`                                                                                                                                                                                                                                                                                              | See "A permanent member delete queues its files" below                                                                                                                           |
| `bc58d756a179`, `a2c4e7f91b36` | Merge revisions, no operations                                                                                                                                                                                                                                                                                        | None                                                                                                                                                                             |

**Changes you will notice:**

- **A one-time burst of guest headcount reminders.** The new daily
  `guest_headcount_reminders` task (07:40) emails and notifies the organizer
  of each outreach event that ended in the last 14 days with no headcount
  recorded. The first run after upgrading covers the whole fortnight.
- **Outreach requests can be entered by staff**, open on a page of their own
  (`/events/requests/<id>`; bookmarks to the old list panel still land on
  the list), and finalizing an outreach event's attendance completes the
  request and sends the requester the **on completed** email if that trigger
  is on. Open Shifts lists outreach signup sheets 60 days ahead instead of 30.
- **Evaluations: the evaluator no longer calibrates or approves their own,
  and nobody signs two approvals on one revision** (ADV2-4, #4384). An
  evaluation already waiting on an approval whose only holder is its own
  evaluator stops until an `evaluations.manage` holder names someone with the
  new **Assign** action on the step, which asks for step-up and is audited at
  warning severity. Check for stalled evaluations after upgrading.
- **A shift officer without `scheduling.manage` cannot record their own
  close-out hours** (ADV2-8, #4468): changing their own times or hours,
  entering manual hours for themselves at finalize, or adding their own
  attendance answers 403. On a one-person shift where the officer missed a
  check-in or check-out, a scheduling administrator records the hours.
- **Nobody records or edits their own leave of absence** (ADV2-9, #4484).
  `POST /users/leaves-of-absence` for oneself answers 400 and
  `PATCH /users/leaves-of-absence/{id}` on one's own leave answers 403. The
  officer files a leave request like any member. Ending one's own leave
  early is still allowed.
- **Anonymising a member who holds permissions you lack is refused** (403,
  #4476). A member manager now needs at least the departed member's
  privileges, as editing that member already required.
- **Auto-approved self-report certificates now expire under the retention
  period** (#4476). In a department with a certificate retention period set,
  certificates on self-reports that were approved automatically, which
  previously never expired, count from when they were submitted. The first
  daily run after upgrading deletes those older than the period. Download any
  you must keep first.
- **A permanent member delete also removes the member's applicant record**,
  its documents and its form answers, and queues those files with the rest
  (#4492). This cannot be undone.

**Training note.** `0c22a95b94b8` rewrites each bare-string entry in
`training_records.attachments` and `training_submissions.attachments` as
`{"file_name": …}`, in batches of 500, keeping order; empty and object-only
lists are untouched. `7d6769fca85c` then gives every entry an `id`. Both are
safe to run twice, and both downgrades are exact (the second removes every
`id`, including ones written after the upgrade). Training changes you will
notice:

- **API: a training record or submission body that sends `attachments`
  answers 422**, even `null` or `[]`; files go through the upload routes. An
  upload to a voided record answers 400. Attachment download and delete
  routes take the entry id; an old index still works, and with
  `?expected_id=` answers 409 if the list has changed. Course Links' link and
  link-all can answer 409 "try again" when two officers link at once.
- **Compliance Report CSV and PDF grade like the Compliance Matrix, as of
  today** (#4477). Status cells are today's standing, the CSV headers read
  "Total Hours (start to end)" and "Completed Records (…)" (was "Completed
  Courses"), requirements are ordered by name and members by last then first
  name. **A script that parses this CSV needs updating.**
- **Figures move in departments with compliance profiles.** The roster,
  competency matrix, exports, forecast and Shift Compliance now narrow to each
  member's profile, and exports and the forecast follow the Evaluation Period
  setting. Two profiles with the same priority now resolve to the older one
  (#4480), so a member may change profile; the profile form warns about ties.
  Every-two-years certifications are graded one way (#4488), so some
  statuses change.
- **Members short of a rolling requirement stop receiving the daily
  compliance reminder and notice** (#4482). The first run after upgrading
  does not notify them again.

### A permanent member delete queues its files; new hourly task (2026-11-20)

Nothing blocks a restart. Migration `d5946cb2bd41` creates one new, empty
table, `pending_file_deletions`, and touches no existing row.

- **A permanent delete now records the member's files in the delete's own
  transaction** and removes them right after it. A crash, a killed worker or
  an unreachable remote store in between used to leave those files with no
  record of them; the new hourly `pending_file_deletions` task now finishes
  them. It checks each file's references again first and keeps one another
  record still uses. (Since 2026-11-21 the file counts are in the
  `pending_file_deletions_completed` event that follows `user_hard_deleted`;
  see above.)
- The task writes a `pending_file_deletions_completed` audit event (integer
  counts only) for a department when it removes something.
- **Downgrading drops the table, and any rows still in it.** The files those
  rows named then become orphans nothing records. Before downgrading past
  `d5946cb2bd41`, check the table is empty
  (`SELECT COUNT(*) FROM pending_file_deletions`), or let the hourly task
  empty it first.

### Anonymising a member also deletes the files on their training records (2026-11-20)

Nothing blocks a restart, and no migration ships with this change.

- **Download any officer-uploaded evidence you must keep before upgrading.**
  Anonymising a member now permanently deletes the files attached to that
  member's own training records — by an officer or by the member — as well as
  the certificates they uploaded with self-reported training (owner decision
  of 2026-11-20). The training records themselves stay, so completions and
  hours still count, but the files cannot be recovered from the application
  afterwards. A file another member's record also names is kept. If your
  department relies on evidence attached to the records of members you may
  anonymise (sign-in rosters, skills sheets, certification cards), download it
  first, or keep it somewhere other than the member's training record.
- The `user_anonymized` audit event and the anonymise response gain three
  integer counts: `training_record_files_deleted`,
  `training_record_files_not_deleted` and `training_record_files_shared_kept`.
  A file that could not be deleted keeps its entry, renamed `attachment.<ext>`.

### My Hours counts outside hours; Course Links and historical imports can be undone (2026-11-20)

Nothing blocks a restart. Two additive migrations ship in this range, and
`main` at `357402ed` has one head, `a541e82fef9f`:

- `0d54dd90d6ba` creates `training_course_links` and
  `training_course_link_records`, so a Course Links link can be undone. No
  existing row changes. Links made before the upgrade were not recorded and
  cannot be unlinked from the screen. The downgrade drops both tables and the
  link history with them; the training records keep their courses.
- `a541e82fef9f` adds the nullable `organizations.short_name` (up to 20
  characters). Every existing department gets NULL and reads exactly as
  before; the downgrade drops the column and any short name entered.

Changes you will notice:

- **My Hours and the profile's Shift & Call History include counted outside
  hours** _(#4394)_. A member who logs shifts worked for other departments
  sees higher headline totals than before, split by a two-colour bar. The
  department's **Member Hours** report is unchanged. Set a **Short Name** in
  **Settings → Profile** so the department's own shifts are labelled briefly in
  the new **All shifts** list.
- **Former members are refused on member-picker writes** _(#4380, #4432)_.
  Pickers across training, events, communications, finance approvals and
  grants no longer list members who have left. The server answers **400**,
  "Only current members can be chosen as …", when a former member is sent as
  an event request's coordinator, the events default coordinator, a grant
  assignee, an instructor qualification's member, a lead instructor, or crew
  on a shift report with no linked shift; a cohort skips one with a warning.
  A record that already names a former member still saves unchanged. An
  integration or script that assigns work to departed members now gets that
  error instead of a stored row.
- **Historical Data Import steps have Undo this step** _(#4353, #4389)_. An
  undo removes what that committed step wrote, keeps records edited since, and
  runs in order.
- **Archiving a vehicle, or archiving or restoring a facility, no longer
  returns an error after it worked** _(#4390)_; nor does reordering a training
  program's requirements.

### My Training follows compliance profiles; scheduling notification settings are read back; a Source column on exports (2026-11-19)

Nothing blocks a restart, and no migration ships in this range: `main` at
`762f1c93` still has the one head `bbeb4867d393`.

- **My Training and the profile card narrow to the member's compliance
  profile** _(#4403)_. In a department that uses compliance profiles with their
  own required requirements, a profiled member's **My Training**, the
  officer's per-member requirements view, the profile compliance card and
  requirement progress list only that profile's requirements. "X of Y
  requirements met", average progress and the Upcoming list will move for
  those members. Departments without profiles see no change.
- **The profile card's colour is the member's Compliance Matrix standing**
  (owner decision 2026-11-20). The compliance card on a member's profile, the
  My Crew badge and the printed training record now read green / yellow / red
  exactly as the matrix classifies the member — the profile's thresholds, else
  the department's — instead of their own 50% / 100% rule and certificate
  overlay. Colours move in **every** department, including one with no
  compliance settings: under the default 100% / 75% thresholds a member
  meeting half but under three quarters of their requirements turns from
  yellow to red, and a member who meets everything but holds a certificate
  expiring within 90 days turns from yellow to green. The expiring and expired
  certificate counts are still shown, for information. Nothing blocks a
  restart and no migration ships.
- **Check Scheduling → Settings → Notifications** _(#4401)_. Before this
  version the section never received the saved settings, so it showed the
  built-in defaults and any save from it overwrote the department's decline /
  drop, assignment, reminder and equipment-check alert choices with them. If
  anyone saved that section, re-check it after upgrading.
- **Failed equipment checks alert Chief and Captain by default** _(#4401)_. In
  a department that never saved Equipment Check Alerts, holders of the Chief
  and Captain positions now receive the in-app alert the screen always showed
  as ticked; before, nobody was alerted. Email still needs **Also send email
  notification**.
- **A Source column ends several CSV exports** _(#4355)_: the training
  Member Records and Certification Report exports, the Certification
  Expiration and Admin Hours report downloads, Admin Hours' **Export CSV**, the
  event list exports and an event's attendee CSV. It is always the last
  column, so a sheet that reads columns by position keeps working; one that
  checks the column count will see one more.
- **Training providers stay verified when only their schedule is edited**
  _(#4419)_. A provider whose sync interval or review time was edited on an
  earlier version was un-verified by that save and has not auto-synced since.
  Open **Training Admin → Integrations** and select **Test** on any provider
  showing _Connection not verified_.
- **Store payments typed by hand cannot exceed the balance** _(#4391)_, and
  **Refund** asks for an amount, a reason and a confirmation.

### Leave requests: escalation, and members ending their own leave early (2026-11-17)

Nothing blocks a restart. Migration `7b4e2d9c1a63` adds two email template
types and changes no other table.

- **The Chief starts hearing about stalled requests.** A request undecided 21
  days after it was made is sent once to the Chief (or, when no Chief can
  open requests, everyone who can record leave), by email and in the app. The
  first daily run after the upgrade sends this for every waiting request
  already 21 or more days old. Set **Members → Administration → Settings →
  Leave of Absence → Tell the Chief about a request still undecided after
  this many days** to **0** to turn it off.
- **Members can shorten their own leave** where the department takes leave
  requests. The officers who manage leave are emailed each time.
- **Downgrading** deletes any customised copies of the two new templates.

### Anonymising a member deletes their uploaded certificates; officer check-ins count from the start (2026-11-17)

Nothing blocks a restart. Migration `bbeb4867d393` adds one nullable column,
`external_training_imports.course_hours_credited`, and backfills it for
imported records that still hold their mapped course's hours; no other row
changes and the downgrade drops the column.

- **Anonymising a member now deletes files** _(#4405)_. The certificates the
  member uploaded with self-reported training are removed from storage, and
  their attachment entries go with them; the training records stay. Permanently
  deleting a member removes the files on the training submissions, training
  records and waiver documents the delete cascades away, after the delete
  commits. A file another row still names is kept either way. If your
  department relies on keeping those certificates after a member leaves,
  download them before anonymising. What remains on disk is listed under "D11"
  in `docs/KNOWN_LIMITATIONS.md`.
- **An officer's check-in after an event starts is recorded at the scheduled
  start** _(#4395)_, not at the click. Attendance figures for events checked
  in late by an officer will read higher than the same habit produced before
  the upgrade. Rows already recorded are not changed.
- **My Shifts → Past shows credited hours** _(#4381)_, so a member with a
  shift awaiting close-out sees a lower figure than before, matching the Hours
  view.

### Leave requests: extensions, questions, changed dates and reminders (2026-11-16)

Nothing blocks a restart. Migration `e5a9c3d71b28` adds columns to
`leave_requests` (all nullable, or defaulting to 1), a `round` column to
`leave_request_votes` (default 1), the new `leave_request_messages` table, and
three template types. Requests and votes already stored stay as they were, in
round 1.

- **Approvers start getting reminders.** An approver who has not decided a
  waiting request is emailed, and notified in the app, three days after it
  was made and weekly after that. The first daily run after the upgrade
  reminds about every request already three or more days old.
- **The daily recheck may settle requests at once.** Under "a majority" or
  "every approver", a request whose approvals already meet the rule against
  today's approvers (because one stepped down) is approved or denied on the
  first run, and its member is emailed.
- **Leave Requests appears in the menu** for every member of a department
  that takes requests, and for anyone with one to decide.
- **Downgrading** drops the conversation table and the new columns. A request
  with votes from more than one round keeps only its latest round's votes.

### Training: one form for Training events, evaluated calls, and evaluation credit that follows the shift (2026-11-16)

Nothing blocks a restart. Migration `9d044fc1d81b` widens the training
requirement type list by one value (`evaluated_calls`); migration
`611204dcf8d1` adds the nullable column `shifts.evaluation_requirements`. No
existing row changes, and nothing is backfilled.

- **Create Session and Create Event share one training-event form.** Training
  Admin's **Create Session** and **Events → Create Event** with the type
  **Training** open the same four-step form, and an event's training details
  are changed with **Edit training details** on its **Training details** card.
  **Require instructor confirmation** is now **Require sign-off**, on the
  **Training Info** step. A new Training event starts with RSVP **off**,
  check-in opening **60** minutes before, and manual check-out **off** (the
  old Create Session form started with RSVP on, 15 minutes and check-out on).
- **Saving training details needs Manage all events.** A training manager
  without it can still edit a Training event's schedule and settings, sees
  **Training Info** read-only, and is shown a notice in place of **Create
  Session**. Check that the officers who create drills hold that permission.
- **Evaluation credit follows the shift.** Taking a member off an ended
  shift, or marking them **No-show**, now takes back that shift's
  shift-evaluation credit toward their program requirements. Changing a
  requirement's type or its "leave out the lowest rating" setting restates
  every evaluation's credit toward it.
- **A department shift's evaluation list is fixed when it ends.** A shift
  that ended before the upgrade is fixed from the settings in force the first
  time it is read afterwards; the settings that applied when it ended cannot be
  recovered.
- **An evaluation form in use cannot be deactivated**; the refusal names the
  program or setting that uses it.
- **Downgrading** turns every **Evaluated Calls** requirement into a
  **Checklist** requirement (which it was is lost), and drops the stored
  evaluation lists, so ended shifts follow the current settings again.

### Elections and minutes: ten notices become editable templates (2026-11-14)

Migration `c4e81b7a2d95` only widens the template type list. Ten notices that
were built in code — nominations open, you've been nominated, nomination
accepted for you, proxy authorized, the pre-meeting package, minutes ready for
review, action items assigned, the two action item reminders and the open
action items digest — now appear under **Communications → Email Templates**,
where a department can reword, preview, test-send or switch them off.

- **Minutes and meeting notices now go out through the department's own mail
  settings, logo and footer**, as every other templated email does.
- **A template's default CC and BCC now apply to these ten** (see the
  2026-11-11 entry below), except the pre-meeting package, which a secretary
  sends by hand.
- **A switched-off Pre-meeting package refuses to send** and says why, before
  the PDF is built.
- The election managers' delivery alarms (ballots, announcement, automatic
  reminder not sent) stay in code and cannot be switched off.
- The downgrade deletes these templates' rows, a department's edits included.

### Shift evaluations: linked department requirements count evaluations, and no-show crew are excused (2026-11-14)

No migration. Two changes to how shift evaluations are counted:

- **A department requirement of type Evaluated shifts, Transports or Refusals
  is credited from submitted shift evaluations, not training records.** Linked
  into a program, such a requirement used to fall back to matching training
  records by type. It now counts the member's submitted evaluations (once each,
  however many programs one is scoped to), and **a training record no longer
  satisfies it**. Members' standing on these requirements can change at the
  upgrade, in either direction; every compliance screen reads the same count.
- **Only Assigned and Confirmed crew need a trainee report or a shift
  evaluation.** A trainee marked No-show, or still pending, no longer holds up
  close-out, and close-out no longer drafts a report or asks an evaluation for
  them.

### Leave reminders, an open-ended leave digest, and member leave requests (2026-11-14)

Nothing blocks a restart. Migration `c8d2f61a7e34` creates three empty tables
(`leave_requests`, `leave_request_votes`, `leave_notice_sends`) and widens the
template type list by five values; no existing row changes.

- **Leave-ending reminders start at once, for every department.** By default
  a member is emailed 7 days before their leave of absence ends, and the
  officers who manage leave are copied. The first daily run after the upgrade
  reminds every member whose leave ends within the next 7 days. To change the
  number of days, stop copying officers, or turn reminders off (0 days), open
  **Members → Administration → Settings → Leave of Absence** before upgrading.
- **A monthly digest of open-ended leaves starts too.** The officers who
  manage leave get one email a month listing leaves with no end date that
  began six or more months ago. The first run after the upgrade sends this
  month's, if there are any.
- **Member leave requests are off** until a department turns them on in the
  same settings section, where it also chooses who decides and how (any one
  approver, a majority, or all of them).
- Five new templates appear under Communications → Email Templates →
  Training & Certifications. None carries a leave's reason or type.
- **Downgrading** drops the three tables, which deletes every leave request
  and its votes, and the record of which reminders were sent: a reminder
  already sent may go out again after a later upgrade. Leaves an approved
  request created are kept.

### Store: order statuses move forward, Cancelled cancels, and PayPal keeps its mode without new keys (2026-11-14)

No migration. Three changes a store manager will meet:

- **An order's status no longer moves backwards into its payment stages.**
  Submitted, Awaiting payment and Paid follow the payments recorded against
  the order, so a status pick that would move an order back — from Paid to
  Awaiting payment, from Ordered to Paid, and so on — is refused with a
  message, singly and in bulk. A settled order cannot be marked Submitted or
  Awaiting payment at all. Ordered, Ready for pickup and Fulfilled may still
  step back among themselves to correct a fulfilment mistake; leaving
  Fulfilled clears the fulfilled date and quantities.
- **Choosing Cancelled is a real cancellation.** It used to set the status
  alone. It now records the cancel date and reason and emails the member the
  cancellation notice, as **Cancel order** does.
- **Switching the PayPal integration between sandbox and live needs that
  mode's Client ID and secret in the same save**; a switch without them is
  refused with a 422, since the two modes are different PayPal REST apps. The
  PayPal card now has a **Settings** button.

### Members are emailed about their leave of absence (2026-11-14)

Nothing blocks a restart. Migration `b4e7c2a91f06` widens the template type
list by one value; no existing row changes.

- **A member is emailed when an officer records, changes or removes their
  leave of absence**, with the dates and what the leave does to their training
  requirements. The email never includes the leave's reason or type. It is
  sent under _Changes to your training record_, which members cannot switch
  off. Only leaves changed after the upgrade are emailed; nothing is sent for
  leaves already on file. Word the new _Leave of Absence Notice_ template
  (Communications → Email Templates → Training & Certifications) before
  upgrading if the default does not suit.
- **Two reports gain a Leave column.** The Annual Training report's CSV gains
  _Months on Leave_ and _Leave Periods_; Program Requirement Progress gains
  _On Leave Now_ and _Leave in Past Year_. No existing figure changes. A
  spreadsheet or script that reads either CSV by column position should be
  checked.
- **Downgrading** deletes the new template's rows (a department's edits to it
  included) and narrows the type list again.

### Elections: voter rules are set per member type, and can take a vote away from some members (2026-11-13)

No migration: stored rules are converted when read and never rewritten.
**Election Settings → Voter Eligibility** now sets who may vote as one row per
member type — may vote, a waiting period, and up to four meeting-attendance
rules — for each of four kinds of vote (regular business meeting, annual
meeting, bylaws amendment, special meeting; each uses the regular set until
given its own). A new election picks its rules with **Kind of vote**. The
membership tier screen no longer offers **Can vote** or an attendance
threshold; its stored values seed the rows until the secretary first saves
Voter Eligibility. Elections created before the upgrade keep their old rules
until they close.

Two changes can only take a vote away, never give one:

- **A tier's attendance threshold now also decides who is sent a ballot.** It
  used to be checked only when the member tried to vote, so a member short of
  it got a ballot link and was then refused. Now they are not sent one.
- **Administrative and social members are held to their status row's waiting
  period** as well as their class row's. Before, they waited only on their
  class.

Check the roster on a new election before sending ballots. A secretary's voter
override still lets a member vote who fails the rules.

### Training: a leave that keeps training requirements excuses no training, and a leave counts once (2026-11-13)

No migration. A leave of absence recorded as applying to **meetings only**
(the officer chose to keep the member's training requirements through it) used
to reduce the member's training targets anyway. It now excuses nothing, so
**those members' training targets go up** to what the officer meant them to be.
The leave still shows wherever leaves are listed.

Recording a leave also writes a matching training waiver, and the two were
counted as two reasons, so every month read both "on leave" and "waived". The
waiver is now read as that leave, so a month is counted once.

### Shift evaluations: outside-agency preceptor links, and credit only for programs joined by the shift (2026-11-13)

Migration `533f8aba187e` creates `shift_evaluation_links` (empty), adds
`training_module_configs.shift_evaluation_link_days` with a server default of
**7**, and adds the `shift_evaluation_preceptor_link` email template type. An
outside agency's preceptor can now fill in a trainee's evaluation through a
no-login link, emailed to them, that stays open that many days after the
shift. The downgrade drops the table, so outstanding links stop working.

- **An outside shift awaiting approval now shows "Evaluation needed"** where
  an evaluation is due.
- **A shift counts only toward programs the member had joined by the shift's
  date.** An evaluation of an earlier shift no longer credits a program joined
  afterwards, and **a requirement already marked complete can reopen** when a
  re-sync leaves its credit short.

### Waiver requests nobody decides close after seven days (2026-11-13)

Nothing blocks a restart, and no migration is involved.

- **A new hourly task, `attendance_waiver_expiry`, closes undecided waiver
  requests** (training sessions and business meetings) seven days after the
  session, as the owner decided. **Its first run after the upgrade closes
  every request already past that point at once**, and each member whose
  request closes gets an in-app notice and an email. An officer who wants to
  decide old requests rather than let them close should do so before
  upgrading: `/attendance-waivers` lists them.
- An expired request counts as an absence. Nothing is written to a meeting's
  roll call, and no training requirement is excused.
- **Business-meeting waiver requests start being emailed**, from the
  _Meeting Waiver Requested / Decided / Withdrawn_ templates that have sat
  unsent since the waiver emails landed: the secretary (or whoever the meeting
  policy routes to) when a member asks, the member when it is decided. They
  follow the event-duty and event-change email preferences. Word those
  templates before upgrading if the defaults do not suit.
- **A waiver policy's CC positions are copied in the app only.** Holders get
  the bell, not an email; to email a copy of each decision, add the positions
  to the _Waiver Decided_ template's CC positions.

### Shift decline and equipment-check alerts reach the Fire Chief, and only current members (2026-11-11)

No migration. The positions a department picks to hear about a declined shift,
and about a failed equipment check, were matched against position names as
written: the setting's `chief` never matched the seeded **Fire Chief** position
(`fire_chief`), so the Chief was never told. They are now matched by office,
so the Fire Chief receives them, and only **current members** holding the
position do (a former member left on a position no longer gets them).

**A department that never saved its shift-decline settings now gets the
defaults the settings screen shows**: alerts to holders of Chief, Deputy Chief
and Captain. Before, an unsaved setting notified no position at all. Review
**Scheduling settings → Notifications** if that is not wanted.

### Email templates: saved CC and BCC addresses start being used, and waiver requests are emailed (2026-11-11)

Nothing blocks a restart. Migration `1c6632035ccd` widens the template type
list, adds `email_templates.default_cc_position_ids` (NULL on every existing
row) and creates the empty `attendance_waiver_email_sends` table.

- **Saved default CC and BCC addresses start being copied.** The Email
  Templates editor has always said its CC addresses are "CC'd on every email
  sent with this template", but until now only scheduled emails used them;
  every email the application sends on its own dropped them. After the
  upgrade they are copied on every email sent with that template. **Before
  upgrading, open Communications → Email Templates and check each template's
  Default CC / BCC**: an address saved long ago and forgotten starts receiving
  mail. A template sent to many members at once (an event reminder, say)
  copies the address on every member's message.
- **Never copied:** the templates that carry a password, a sign-in or reset
  link, a ballot link or an applicant's private link — Welcome, Password
  Reset, IT Password Notification, Ballot Notification, Application Status
  Link, Application Follow-Up Form and Application Contact Changed. A copy of
  one would hand the credential to somebody else. Test sends are not copied
  either.
- **CC by position.** A template can now also copy whoever currently holds a
  position (the Secretary, say). Nobody is copied this way until a department
  picks a position.
- **Training waiver requests are emailed.** Approvers are emailed when a
  member asks to be excused (with Approve and Deny buttons that open the
  request in the Logbook; opening one changes nothing), the member when it is
  decided, and approvers when it is withdrawn. Six new templates —
  _Session Waiver Requested / Decided / Withdrawn_ and the three meeting
  equivalents, which nothing sends yet — appear under Communications → Email
  Templates. People a waiver template CCs get a separate copy without the
  buttons, the category or the decider's note.
- **Downgrading** deletes the six waiver templates' rows (a department's edits
  included), the position CC choices and the send log.

### Training: documents on waiver requests, kept a year (2026-11-11)

Nothing blocks a restart. Migration `86722d75b5a2` creates one empty table,
`attendance_waiver_attachments`. No existing row changes.

- **Off until a department turns it on.** The waiver policy gains
  `attachment` (`off` by default) and `attachment_retention_days` (365 by
  default); a policy saved before the upgrade reads both at their defaults,
  so no member can file a document until a training officer chooses
  `optional` or `required`.
- **Files go under `<org>/attendance-waivers/`** on the uploads volume (or the
  department's bucket), through the same storage service, scanning and
  encryption as every other upload. Back that directory up with the rest of
  the volume.
- **A new daily task, `attendance_waiver_attachment_retention`, permanently
  deletes documents** once their request has been closed longer than the
  retention period. It deletes nothing on the day of the upgrade: no document
  exists yet. A department whose records policy needs them longer should raise
  `attachment_retention_days` before the first anniversary.
- **Downgrading past `86722d75b5a2`** drops the table; the files stay on the
  volume with nothing pointing at them.

### Meetings: a member who was present counts as attending, waiver or not; members can ask to be excused (2026-11-11)

- **Attendance figures and voting eligibility can rise on upgrade, with no
  setting changed.** Until now a meeting waiver beat being present: a member
  marked present at a meeting they also held a waiver for was counted as
  excused from it, not as attending. The owner decided check-in wins
  (2026-11-10), so such a meeting now counts as attended in the voting
  check's attendance percentage and recent-meetings count, the Secretary's
  attendance dashboard and the annual evaluation's business-meeting figure.
  A member with such meetings can move above a voting threshold. A waiver
  still excuses a meeting the member missed. The election attendee import
  already copied members marked present; it now agrees with the tally about
  them (D12).
- **The Secretary's grant takes a JSON body** (D7):
  `POST /api/v1/meetings/{id}/attendance-waiver` now reads `user_id` and
  `reason` from the body, which is what the app already sent (so the call
  used to fail with 422). A script that passed them as query parameters must
  send a JSON body instead. The reason is no longer written to the audit log.
- **Members can ask to be excused from a business meeting**, off until the
  Secretary saves a policy (`PUT /api/v1/meetings/waiver-requests/policy`,
  `meetings.manage`; stored in the organization's settings, so nothing to
  configure at upgrade time). The screens arrive in a later release. An
  approved request writes the same waiver the Secretary grants by hand onto
  the minutes record, with the text "Excused: approved request" and the
  category, never the member's reason.
- **Cancelling or deleting an event now closes the pending waiver requests
  about it**, training and meeting alike; approved and denied ones are kept.

### Finance: a budget request draft can be saved blank (2026-11-11)

Nothing blocks a restart. Migration `0136dd6d4144` makes
`budget_requests.requested_amount` and `budget_requests.justification`
nullable. Every existing request already holds both, and none is rewritten.

- **What changes for owners.** A line owner can save a draft before deciding
  the amount or writing the justification. Submit still needs both: pressing
  it on an unfinished draft opens the draft with the missing fields flagged,
  and the API refuses the submit with a 422 naming them. A submitted request's
  edit still needs both, as before.
- **The Treasurer's review screen** lists a blank draft's amount as _Not
  entered yet_, and its totals count only what has been entered.
- **Rolling back.** The previous release cannot read a blank draft: its
  response schema requires both fields, so listing a year that has one fails.
  Run the downgrade (`alembic downgrade 09f0171ccf5e`) before restoring the
  previous image, or restore the database backup taken before upgrading. The
  downgrade fills each blank draft with an amount of 0.00 and an empty
  justification so the columns can be NOT NULL again; upgrading again does not
  undo that fill, so those drafts then read $0.00 until their owner edits them.

### Training: members can ask to be excused from a session (2026-11-10)

Nothing blocks a restart. Migration `8b1cf6f55425` creates two empty tables,
`attendance_waiver_requests` and `attendance_waiver_request_actions`. No
existing row changes.

- **Off until a training officer saves a policy.** The policy is stored in the
  organization's settings, so there is nothing to configure at upgrade time,
  and until it is saved members cannot ask. The screens arrive in a later
  release; until then the policy can only be saved through the API
  (`PUT /api/v1/training/waivers/requests/policy`, `training.manage`).
- **Compliance exports can change on upgrade, with no policy saved.** The
  department compliance CSV, the compliance PDF and the compliance forecast now
  apply the training waivers, leaves of absence and Chief overrides already on
  file, the way the compliance screens always have. Before, they graded every
  member as if none existed, so an export could print _Not Met_ for a member
  the compliance matrix showed as met. A member with an active leave or waiver,
  or a Chief override, can therefore move from _Not Met_ to _Met_ in an export
  taken after the upgrade. The data did not change; the exports now agree with
  the screens.
- **Once requests are approved, attendance figures move.** An approved request
  drops its session from the member's held and attended counts for every
  session-attendance requirement it counts toward, and from their missed
  mandatory events. Approved requests keep doing so if the policy is later
  turned off; turning it off only stops new requests.
- **Downgrading** drops both tables, and every approved request with them, so
  the sessions they excused count against those members again. Take a backup
  first (see above) once requests are in use.

### Evaluations: training-session attendance is graded by the attendance requirement (2026-11-10)

Nothing blocks a restart, and no migration runs. The **Training session
attendance** figure on an evaluation (`training.session_attendance_pct`) now
uses the same rule as the session-attendance requirement on the training
screens. **The percentage will change** on any evaluation template that shows
it:

- **Only sessions that count toward the member's session-attendance
  requirement are measured.** Before, every training event in the period was,
  including optional ones nobody was asked to attend.
- **Attendance is what finalizing the session recorded**, not an RSVP
  check-in. A session whose attendance has not been finalized is not counted
  yet, as on the training screens.
- **Every waiver and leave the training screens apply now excuses a session**,
  including waivers limited to that requirement, which were ignored before. A
  member who attended an excused session anyway is credited with it; before,
  that session was dropped.
- **The requirement is the one that applies to the member.** If several
  apply, the one naming the member's membership type is used. If that still
  leaves more than one, the figure reads "unavailable" rather than guessing.
  It also reads unavailable for a member exempt from training requirements,
  and when no requirement applies at all. Departments that never set up a
  session-attendance requirement will see "unavailable" where a percentage
  used to appear.
- **The figure covers the evaluation's review period**, not the requirement's
  own window.

**Stored figures are not recalculated.** A finalized evaluation keeps the
figure it was signed with. So does an evaluation already open at the upgrade,
and an amendment of a finalized one, until the evaluator or a manager presses
**Update figures**. That is possible only until the evaluator locks their part,
so an evaluation whose evaluator had already locked it is signed with the old
figure. Evaluations drafted after the upgrade, refreshed figures and template
previews show the new one. The stored snapshot's `version` is now `2`; a
snapshot still at `version` 1 holds the old figure.

### Medical screening: expiry reminder emails, and new requirements recur by default (2026-11-08)

Nothing blocks a restart. Migration `cf93f3b65274` creates an empty table,
`screening_reminder_sends`, and lets `notification_rules.trigger` hold
`medical_screening_expiry`. No existing row changes.

- **Members start receiving emails.** A new daily scheduled task,
  `medical_screening_expiry_reminders` (06:15 in the external crontab, and in
  the in-process scheduler), emails a member 90, 60, 30 and 7 days before
  one of their medical screenings falls due — the certification reminders'
  tiers. Only the most urgent tier a screening has reached is sent, so on the
  first run after the upgrade a member whose physical is due in three weeks
  gets the 30-day email once, not three. The subject is "A medical screening
  is due soon"; the body names the requirement and the due date, nothing
  about the result.
- **On by default** for every department with the Medical Screening module
  switched on. To turn them off, add a **Medical Screening Expiry** rule under
  **Notifications › Rules** and disable it. A member who has turned off
  "Training and certification reminders" (or all reminder emails) is not
  emailed. There is no text message and no notification-bell entry.
- **Each reminder goes once.** A second run the same day, or two runs at once,
  sends nothing more. An officer who corrects a screening's expiration date
  re-arms the reminders for the new date.
- **A new screening requirement starts recurring every 12 months**; the
  One-time box starts unticked. Requirements already saved keep their setting.
- **Downgrading** drops the table, so the next run after re-upgrading may send
  a screening's current tier again, and deletes any Medical Screening Expiry
  rule.

### QuickBooks Online: checks post as checks, card payments as credit card expenses (2026-11-08)

Nothing blocks a restart, and nothing changes for a department that has not
connected QuickBooks Online. No migration. For a connected department, from
the next posting run:

- **An issued check posts as a QuickBooks Check**, numbered with its check
  number, with the check request's number in the transaction's private note.
  It used to post as a cash expense numbered with the request number. Checks
  already in QuickBooks are left as they were posted.
- **A payment from a category whose paid-from account is a QuickBooks Credit
  Card account now posts** as a credit card expense. It used to be refused
  ("not a Bank account") and left for the CSV export. A payment refused that
  way before the upgrade stays refused: press **Send again** on it to post it
  live, or send it in the CSV export as before — not both.
- **A check paid from a credit card account, or numbered past QuickBooks' 21
  characters, is refused** and left for the CSV export. A check number already
  used in the QuickBooks company is refused by QuickBooks, with its reason on
  the posting.
- A posting already waiting on a retry is resent under its original request
  id; if QuickBooks had created it, QuickBooks answers with that original
  (cash) Purchase rather than creating a Check beside it.

### Training imports: a mapped course's hours are credited when the provider reported none (2026-11-06)

A Target Solutions policy acknowledgment, and anything else a provider reports
with zero hours, landed on the member's record as 0 hours even when it was
mapped to a library course the department counts as an hour. Imports now take
the mapped course's hours (its Credit Hours, or its duration when that is
blank), and **mapping a course now updates the records already imported from
it**.

Migration `de53b573ad3c` backfills the records imported before the change. It
updates a record only when the provider reported no hours, the record is still
linked to the course its provider course is mapped to, it holds no hours and no
credit hours, and the course credits some. Hours a provider did report, a
record an officer re-linked by hand, and hours or credit an officer typed in
are left alone.

- **Expect compliance figures to rise** for members whose zero-hour imports
  were holding them short of an hours requirement.
- **The downgrade returns to zero** every record matching the same conditions
  that holds exactly the course's hours, including one an officer set to that
  figure by hand.

### Finance: an optional live QuickBooks Online connection (2026-11-06)

Nothing blocks a restart. Migration `e4c6e82acbc2` creates two empty tables,
`quickbooks_connections` and `quickbooks_postings`, and changes no existing
row.

- **Four new, optional settings**, all blank by default, which leaves the
  feature off: `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI` and
  `QBO_ENVIRONMENT` (`sandbox`, the default, or `production`; anything else
  refuses to start, like any invalid setting). They are passed through all
  three compose files. While any of the first three is blank, **Finance ›
  QuickBooks Export** says the connection is not configured and the CSV export
  works exactly as before.
- **Setting it up.** Register an app at developer.intuit.com with the
  QuickBooks Online Accounting scope (`com.intuit.quickbooks.accounting`),
  add `https://<your-domain>/api/v1/finance/quickbooks/oauth/callback` as a
  redirect URI (exactly, trailing slash and all), and copy the Client ID and
  Client secret from **Keys & OAuth** — the Development keys with
  `QBO_ENVIRONMENT=sandbox`, the Production keys with `production`. The
  backend must be able to reach `appcenter.intuit.com` (the browser only),
  `oauth.platform.intuit.com`, `developer.api.intuit.com` and
  `quickbooks.api.intuit.com` (or `sandbox-quickbooks.api.intuit.com`) over
  HTTPS. See `docs/FINANCE_MODULE.md`, "QuickBooks Online connection".
- **Changing `QBO_ENVIRONMENT` after a department connects** stops its posting
  and asks the Treasurer to reconnect: tokens issued for one environment are
  never sent to the other.
- **A new scheduled task, `quickbooks_sync`**, every five minutes; it does
  nothing until the settings are present and a department has connected.
- **Downgrading** drops both tables. Payments QuickBooks already accepted are
  then offered to the CSV export again, and importing that file would record
  them twice; exclude them by period, or delete the imported duplicates in
  QuickBooks.

### Expense receipts: one receipt on several lines, a mileage trip log, and three board reports (2026-11-06)

Nothing blocks a restart. Migration `5f3bc23bc9a6` adds two nullable columns
to `expense_line_items` — `mileage_trips` and `mileage_rate` — and backfills
nothing.

- **Mileage trip logs need a rate before members can use them.** Set it on
  **Finance › Settings › Approval chains** (_Mileage rate_, dollars a mile,
  `settings.manage`). There is no default; until it is set, the expense form
  says so and members claim mileage with an amount and an uploaded log
  exactly as before.
- **A receipt can be shared between lines of one report**, and taken off one
  draft line without touching the others. A document that a submitted line
  refers to still cannot be deleted.
- **Three new tabs on Finance › Reports** — _Expenses by member_, _Dues
  delinquency_ and _Purchases by vendor_ — for anyone who could already read
  the reports (`finance.view`). Nothing else changes for them.
- **API.** `POST /finance/expense-reports/{id}/items` (and lines in a new
  report) no longer require `amount` and `dateIncurred` when the line carries
  `mileageTrips`; without a log, a line missing either is now a 400 rather
  than a 422.
- **Downgrading** drops both columns: a line priced from a log keeps its
  amount but loses its trips, and having no uploaded receipt it cannot be
  submitted again until one is attached.

### Pledges follow donations, Federal Programs become opportunities, and two Treasurer reminders (2026-11-06)

Nothing blocks a restart. Migration `6dadac1674c8` adds a nullable
`donations.pledge_id` and backfills nothing; migration `3c1f5e2a9d47` inserts
rows.

- **Every department gains up to four grant opportunities** — AFG, SAFER,
  FP&S and the Firehouse Subs Public Safety Foundation — replacing the fixed
  "Federal Programs" cards on **Grants › Opportunities**. A department that
  already has an opportunity with one of those program codes (retired or not)
  is not given a second. They can be edited or retired like any other.
- **A donation can pay toward a pledge.** From now on a linked donation moves
  the pledge's received amount and status. Existing donations stay unlinked
  and existing pledges keep the amounts entered by hand.
- **Budget-request reminders are a department setting** (**Finance ›
  Settings**). Unset, they go out 7 and 1 days before the deadline by email
  only, exactly as before.
- **A new daily scheduled task, `fiscal_year_due_reminders`,** emails the
  Treasurers when an adopted fiscal year reaches its start date or the active
  one passes its end date. A department whose active year ended before the
  upgrade and was never closed is emailed on the first run. Deployments that
  drive scheduled tasks from an external crontab rather than the in-process
  scheduler need the new line from the `SCHEDULE` block in
  `app/services/scheduled_tasks.py` (08:15 daily).
- **Downgrading** drops `donations.pledge_id` (pledge amounts already moved
  stay as they are) and removes the seeded opportunities that still carry
  their seeded name and have no application started from them.

### Dues: schedule terms apply, late fees, My Dues and dues reminder emails (2026-11-06)

Nothing blocks a restart. Migration `ba80cc574948` adds three nullable
columns — `dues_schedules.terms_effective_at`,
`member_dues.due_reminder_sent_at` and `member_dues.overdue_reminder_sent_at`
— and backfills nothing.

- **Existing dues schedules behave exactly as before until someone saves
  one.** Their new `terms_effective_at` is empty, so they keep billing every
  active member and charge no late fee, even if a grace period, late fee,
  fiscal year or membership list was stored on them through the API. Saving a
  schedule from **Finance › Dues** applies those four (the form warns first);
  a late fee is then charged only where the grace period ends after that save.
  New schedules apply them from the start: generation bills only the chosen
  membership types (none chosen bills everyone), a due date outside the chosen
  fiscal year is refused, and generation is refused once that year is closing
  or locked.
- **Two new daily scheduled tasks.** `dues_late_fees` adds a schedule's late
  fee, once, to dues still owing after the due date plus the grace period —
  `amount_due` grows by the fee, so dues totals and exports include it.
  `dues_reminders` emails a member a week before their dues fall due and once
  when they become overdue (only dues overdue for 30 days or less, so the
  first run does not email about dues long since dealt with). The emails are
  the new optional **Your dues** kind: on by default, a member can turn it off
  and a department can make it required.
- **Members see Finance › My Dues** (`/finance/my-dues`), which needs no
  finance permission, and the Treasurer's payment history names who recorded
  each payment.
- **Downgrading** drops the three columns: every schedule reads as never
  saved again, and a reminder already sent may be sent once more after a
  re-upgrade. A late fee already charged stays in `amount_due` and
  `late_fee_applied`, which the older release shows but does not add to.

### Budget amendments: partial reversals, a pending queue, and two new finance emails (2026-11-06)

Nothing blocks a restart. Migration `0961ffc2cdf1` adds a nullable
`budget_amendments.reverses_amendment_ref` and fills it for reversals already
on record — from their link, or for rejected ones from the audit log — so a
rejected reversal keeps naming the amendment it tried to reverse.

- **Officers who may confirm a budget amendment are now emailed** when one is
  entered (`finance.budget_review` and `finance.manage` holders, not whoever
  entered it), and **budget-line owners are emailed** when leadership changes
  their amount in leadership review. Both are optional email kinds a member can
  turn off (_Finance duties_ and _Next year's budget requests_); a department
  can make them required. Amendments already pending at upgrade are not
  emailed retroactively — they are listed on the new **Finance › Budget
  amendments** queue.
- **A reversal can now take back part of an amendment.** The reverse endpoint
  (`POST …/amendments/{id}/reverse`) accepts an optional `amount`; a script
  that sends none still reverses the whole amendment.
- **Downgrading** drops the column; nothing that moves money reads it, and the
  audit log keeps the pairs. The older release's screen strikes a
  part-reversed amendment through as if wholly reversed; the budget figures
  stay right, since they are sums of the stored amounts.

### Finance payments: the amount paid, a receipt before payment, and expense reports committed on approval (2026-11-06)

Nothing blocks a restart. Migration `100121b59d94` adds a nullable, indexed
`check_requests.receipt_document_id` and a nullable
`expense_reports.budget_committed_at`; nothing is backfilled.

- **Mark Paid now asks for the amount paid.** The screen always sends it;
  the mark-paid endpoint (`POST /finance/purchase-requests/{id}/mark-paid`)
  still accepts a call without `actual_amount` and records the approved
  estimate, so existing scripts keep working (an amount of zero or less is a
  422). The budget line spends the amount paid and the request shows the
  difference from the approved amount. Requests paid before the upgrade with no amount recorded
  show no difference.
- **No payment without a receipt.** Mark Paid on a purchase request, and
  Issue Check on a check request, are refused with a 400 until a receipt or
  invoice is uploaded to the request. A typed receipt link does not count.
  An advance and a reimbursement check need none (the expense report's lines
  carry them). **Before upgrading, look at purchase requests that are
  approved, ordered or received, and check requests that are approved:**
  each one without an uploaded receipt needs one attached before it can be
  paid. The receipt upload is on each request's page; check requests gain one
  with this release.
- **An expense report's lines are committed to their budget lines on
  approval**, as a purchase request's estimate is, and the member now picks
  each line's budget line. An approval the line cannot cover is refused like
  a purchase request's. Reports already approved at upgrade committed
  nothing; paying or cancelling one moves only what it always did. A report
  claiming back a purchase commits nothing of its own (the purchase's
  approval already did).
- **Downgrading** drops both columns: a check request's link to its receipt
  is lost (the file stays under Finance → Receipts), and a report approved
  after the upgrade keeps its commitment on the budget line while the older
  release, paying it, would not release it — correct those lines by hand.

### Finance approvals: a named approver can act, approvers and requesters are emailed, and each chain routes only its own type (2026-11-06)

**Each approval chain routes only its own request type.** A chain whose
**Applies To** is Purchase Requests no longer routes expense reports or check
requests — before 2026-10-17 every purchase chain did, and outranked a default
expense or check chain whenever it had an amount range or a category. Nothing
is migrated:

- requests already submitted keep the steps they were given;
- an expense report or check request submitted from now on goes through a
  chain for **its own type**, and when the department has none it waits in
  Pending Approval for any `finance.approve` holder to approve or deny it on
  the request's own page (the same "no chain applies" path a department with
  no chains always had).

**What to check.** Open **Finance → Settings → Approval Chains**. If your
reimbursements or payouts were meant to follow a purchase chain's approvers,
create an Expense Reports chain and a Check Requests chain with those steps.
No chain was copied for you, because which approvers a reimbursement should
have is the department's call, not the upgrade's.

**A member a chain step names can now approve or deny that step** without the
`finance.approve` permission — a Chief named on a step no longer gets a 403.
It covers that step only: a step that names nobody, a request no chain routes
and the Approvals page still need `finance.approve`, and an override still
needs both `finance.approve` and `finance.configure_approvals`. The member
works from the request's page, which the approval email links to. The
approver-coverage report stops flagging such steps (`no_approve_permission`
is no longer reported). If you relied on a named position being unable to
approve, change that step's approver.

**Two new emails, both optional and on by default** (migration
`50c94d5c30f8` adds `approval_step_records.approvers_notified_at`; nothing is
backfilled, so steps already waiting at upgrade are not emailed):

- the members a step names are emailed when a request reaches it (**Finance
  duties**, formerly labelled "Treasurer duties");
- the requester is emailed when their request is approved or denied (**Your
  purchase, expense and check requests**).

A department can make either required on **Member Emails & Texts**.

### Finance dual approval: per-type thresholds, a named second approver, and an email when a request waits (2026-11-06)

Nothing blocks a restart. Migration `ee9ff4596ce7` adds a nullable
`second_approval_requested_at` to `purchase_requests`, `expense_reports` and
`check_requests`; nothing is backfilled.

- **A new email.** When a request at or above the dual-approval threshold is
  held for its second approval, the members who could give it are emailed
  once (**Finance duties**, optional, on by default). A request already
  waiting at upgrade is not emailed.
- **One person by email.** An approval from an emailed link now counts as the
  member whose account has that address. A member who approved that way can
  no longer give the in-app second approval as well; if your department used
  one person's two routes as its two approvals, someone else now has to give
  the second.
- **Two new settings, both off until set** (Finance → Settings → Approval
  Chains, `settings.manage`): a threshold per request type (every type follows
  the existing threshold until changed), and the position that must give the
  second approval. A position named there and later deleted holds every large
  request until the setting is changed — the card says so.

### Integrations: catalog changes reach existing departments, and calendar publishing settings on the card (2026-11-05)

Nothing blocks a restart. Migration `7c41e9a2b6d8` changes no schema. Two
owner decisions of 2026-11-01:

- **Integration cards may read differently after the upgrade.** The migration
  rewrites every department's integration rows to the current catalog's name,
  description and category, and moves a row between **Available** and
  **Coming soon** where the catalog has promoted or demoted it since the
  department was set up. A connected integration, or one showing an error,
  keeps its status, settings and credentials; a demoted one that is connected
  stays connected until someone disconnects it. From now on the Integrations
  page applies the same rule each time it loads, so a later catalog change
  needs no migration.
- **Google Calendar and Outlook publishing** gains **Days ahead** and
  **Event types** on the connected card. Nothing changes until someone saves
  them: 180 days and every type remain the default. The API
  (`PATCH /integrations/{id}`) now refuses an `event_types_to_sync` value that
  is not an event type (422); a value stored before the upgrade is left as it
  is.
- Rollback: the downgrade does not restore the old catalog text or statuses
  (they were stale copies); the previous version simply stops reconciling.

### Legal documents: headings and lists render on `/privacy` and `/terms`, and reverts appear in the history (2026-11-05)

Nothing blocks a restart. Migration `81b38694152f` adds three columns to
`legal_document_revisions` (`reverts_to_default`, false for every existing
row; `edited_by` and `edited_at`, empty) and changes no existing row. Three
owner decisions of 2026-11-01:

- **Published department text may change appearance.** A line starting `## `,
  `# ` or `### ` now renders as a heading, and lines starting `- `, `* ` or
  `1. ` as a list, on `/privacy` and `/terms`. Text published before the
  upgrade that used those marks as plain characters — most often a list typed
  as `- ` lines, which is how the built-in text used to be seeded — now shows
  as a real list. Open each page once after upgrading. HTML and links are
  still shown as typed, never interpreted.
- **Reverting to the built-in text is recorded in the published history**,
  naming who did it and when. Reverts made before the upgrade are in the audit
  log only.
- **An edit to someone else's proposal names the editor** beside the
  proposer.
- Rollback: the downgrade drops the three columns and deletes the revert
  history rows (the audit log keeps each revert). The previous version renders
  any headings and lists as plain characters again.

### Minutes: attachments reach the published copy and the PDF, and meeting action item reminders are emailed (2026-11-05)

Nothing blocks a restart. Migration `a42466630e74` adds two nullable columns
(`minutes_attachments.published_at`, `meeting_action_items.reminder_emailed_on`)
and changes no existing row. Two owner decisions of 2026-11-01:

- **Files filed with minutes become readable by the published copy's
  audience.** From the next publish of a set of minutes, its library copy in
  Documents lists those files and anyone who can open that document can
  download them (a paperclip on the document). For ordinary minutes that is
  every member with `documents.view` who can see the Meeting Minutes folder —
  a wider audience than before, when only those who could read the minutes
  themselves could. Copies published before the upgrade list nothing until
  they are published again. Review what is attached before republishing old
  minutes. Executive-session copies stay in their leadership-only folder.
- **`GET /minutes-records/{id}/pdf` embeds attachments.** Images are printed,
  PDFs appended and other files listed; the export reads up to 40 MB of files
  and appends up to 300 pages, so a minutes PDF can be much larger and slower
  to produce than before.
- **New emails start going out.** Action items on a meeting record are now
  emailed to their assignee on the days the bell already reminded them (3 and
  1 days before, the due date, the day after), from the daily
  `action_item_reminders` task. Members who switched off "Action items from
  meetings and minutes" (formerly "Action items from meeting minutes") get the
  bell only. The first run after the upgrade emails only items whose reminder
  day it is.
- Rollback: the downgrade drops both columns. The previous version reads
  neither; a library copy published by this version keeps its attachment list
  in its text, but the previous version has no route to open the files from it.

### Elections: the synchronous ballot and reminder sends are gone, and a rollback files a correction in the minutes (2026-11-05)

Nothing blocks a restart. Two owner decisions of 2026-11-01; migration
`61e85742f52b` carries the data side.

- **`POST /api/v1/elections/{id}/send-ballot` and
  `POST /api/v1/elections/{id}/remind-non-voters` are removed** and now answer
  404/405. Two calls to either could both pass the in-progress check and mail
  every member twice. API clients must queue the send instead, with the same
  JSON bodies and `elections.manage` as before:
  `POST /api/v1/elections/{id}/ballot-send-jobs` (an `EmailBallot` body) or
  `POST /api/v1/elections/{id}/reminder-send-jobs` (optional `subject`,
  `message`). Each answers `202` with a job; poll
  `GET /api/v1/elections/{id}/ballot-send-jobs/{job_id}` until `status` is
  `completed` (its `result` is the response the old routes returned) or
  `failed` (`error`). A send already in progress is refused with `409`, and a
  refused reminder (election not open, reminders off, inside the cooldown) with
  `400`, before anything is queued. No screen called the old routes.
- **Rolling back a closed election now corrects its filed result.** A result
  in circulated or adopted minutes is kept and marked superseded, with the
  date, the reason given for the rollback and who rolled it back; a draft's own
  result is removed. When the election closes again, its new result is filed
  beside the superseded one and shown as replacing it. Published library and
  public copies of the minutes are re-rendered in place to show the
  correction, keeping their version and posting date.
- **Existing results.** The migration marks as superseded every filed result
  whose election was rolled back from closed after it was filed, dated from
  the election's rollback history. A draft's stale result is marked, not
  removed; the secretary can remove it. An election that has already re-closed
  has no new result filed (the old one blocked it): import it by hand from the
  minutes page. Published copies show the correction from their next publish.
- Rollback: the downgrade keeps one result per minutes and election (the one
  standing, else the latest superseded one), deletes the other superseded
  results, and drops the correction columns. The previous version reads none of
  them.

### `GET /dashboard/action-items` is capped at 200 items, and the Action Items tile counts the Minutes module's open items (2026-11-05)

Nothing blocks a restart, and nothing in the app needs changing. Two things
an operator or an API client may notice:

- **The feed is capped.** `GET /api/v1/dashboard/action-items` still answers
  the same bare JSON list, but now at most 200 items (it used to return every
  matching item). `limit` (up to 200) and `offset` move through it. For totals
  and paging, use the new `GET /api/v1/dashboard/action-items/page`, which
  takes the same filters and answers an object with `items`, `total`,
  `open_total`, `overdue_total`, `limit` and `offset`.
- **The dashboard's Action Items figures may move.** The open and overdue
  counts now use the Minutes module's own rule: a minutes item someone marked
  `overdue` by hand counts as open (and, past its due date, as overdue), and
  an item carried forward into later minutes is counted there only, not twice.
  The tile, the Minutes page's tile and the Action Items list now agree.

### Event-request status links are encrypted at rest, and copied event reminder markers are cleared (2026-11-05)

Nothing blocks a restart. Two migrations change stored data:

- **`e429ae62992e`** — the token in a public event request's status link
  (`/event-request/status/<token>`) is now looked up by its SHA-256 hash and
  stored encrypted, as the applicant status token has been since
  `f7c09cfec5b0`. Existing tokens are converted in place and do not change, so
  a link a coordinator has already shared keeps working. A database or backup
  read no longer yields a live link. The column is encrypted with
  `ENCRYPTION_KEY`; a rollback decrypts it back to plaintext and needs the same
  key. `scripts/rotate_encryption_key.py` and `scripts/reencrypt_to_aesgcm.py`
  now include it. If `event_requests` has not been built yet (it is created at
  first startup), the migration does nothing.
- **`f4583df5025b`** — before 2026-10-04, saving "This and all future events"
  copied the edited occurrence's reminder-sent and validation-prompt-sent
  markers onto every later occurrence, which then skipped those notices. On
  rows in a recurring series, the migration removes a reminder marker whose
  send time, for that occurrence's own start, has not arrived yet, and a
  validation marker on an event that has not ended — unless a reminder (or
  validation prompt) was actually logged for that occurrence, so nothing is
  sent twice. **Members may receive reminders for upcoming recurring events
  they would previously have missed.** The cleanup cannot be undone; its
  downgrade leaves the rows as they are.

### Facility files filed outside the facility folders are moved into them (2026-11-05)

Nothing blocks a restart, but who can open some files changes. Migration
`986b38c2086b` finds every file a facility photo or facility document points
at that sits outside that facility's folders — in General Documents, a
member's or library folder, another facility's folders, or no folder at all —
and moves it into the facility's own folders under **Facility Files**:

- a file a facility **document** points at goes to the facility's
  **Facility Documents** folder, which needs `facilities.view_sensitive`,
  `.edit` or `.manage`;
- a file only facility **photos** point at goes to the facility's **Photos**
  folder, open to any facilities access (`facilities.view` and up).

Missing facility folders are created. **Whoever could open the file only
through the folder it left loses it** — most often a member holding
`documents.view` who could download a facility file from General Documents
without any facilities permission. Facility roles see it where the facility
record already showed it.

Not moved: a file another module also uses — an apparatus photo or document,
a purchase-request or expense receipt, published meeting minutes, or one that
module generated — stays where that module filed it, and a file already in
one of its own facilities' folders stays. A file two facilities point at goes
to the facility that attached it first; if either attaches it as a document,
it goes to the restricted Facility Documents folder.

Rollback: the downgrade moves each file back while it is still where the
migration put it, and removes the folders it created once they are empty. The
moves are recorded in a `facility_outside_refile_backfill` table, which exists
only on a database where something was moved and is dropped by the downgrade.

### Locations: duplicate names are renamed, and deleting one in use by training or meetings deactivates it (2026-11-05)

Nothing blocks a restart, but some location names change. Migration
`2bb7c963f351` makes a location's name unique within its building in the
database, and a location with no building counts as one building for this.
Before it can, it settles the duplicates already stored: in each group of
locations sharing a name and building in a department, **the oldest keeps its
name and each later one gets ` (2)`, ` (3)`, … appended** — for example a
second "Bunk Room" becomes "Bunk Room (2)". Names are compared the way the
database compares them, so "Bunk Room" and "bunk room" are the same name. A
number already in use is skipped. Nothing that points at a location changes;
only its name. Rename them to something meaningful afterwards from the
Locations page. A facility room's location follows the same numbering from now
on when two rooms in one building share a name.

The renaming is **not undone by a downgrade**: nothing records which rows were
renamed, and putting the old names back would recreate the duplicates. The
downgrade removes only the unique key and its generated `building_key` column.
Before upgrading, an operator who wants a record can list the affected rows:

```sql
SELECT organization_id, name, COALESCE(building, '') AS building, COUNT(*)
FROM locations
GROUP BY organization_id, name, COALESCE(building, '')
HAVING COUNT(*) > 1;
```

The same migration changes six foreign keys to `locations` from `ON DELETE SET
NULL` to `ON DELETE RESTRICT` — training records, course classes, cohorts,
cohort classes, meetings and event requests. Deleting a location any of them
names now deactivates it (it leaves every picker but stays on those records)
instead of removing it and blanking their location. The downgrade restores
`SET NULL`. No row changes.

### Scheduling: outside-shift approval, open-swap bell notices, close-out caps (2026-11-04)

Nothing blocks a restart, and no figure moves on upgrade.

- **Outside-department shifts can require approval** (`c4ee38cd931c`).
  Scheduling Settings gains **Require approval for outside-department
  shifts**, off by default, so every department keeps counting an entry as
  soon as it is logged. The migration widens the `external_shift_hours`
  status check to allow `pending`; no existing row changes, so everything
  that counted before the upgrade still counts. Switched on, a new entry
  counts once a scheduling officer approves it, and officers are emailed
  under **Scheduling officer duties** when one is waiting.
- **Open swaps put a bell entry in front of eligible members.** Posting an
  open swap now gives every member cleared for its seat an in-app notice —
  no email, text or push. The same migration adds `open_swap_notices`,
  which keeps each member from being told about the same seat twice.
- **Close-out payloads are capped.** A shift close-out takes at most 100
  per-member call credits and 200 call-type entries; a larger API request is
  refused with a 422. The app's own close-out stays under the cap.
- Rollback: the downgrade drops `open_swap_notices` and restores the
  two-state check, marking any entry still awaiting approval as rejected
  with a reason saying it never counted — not as counted, which would credit
  hours nobody approved. The previous version already leaves `pending`
  entries out of every total, so restoring the previous image without
  downgrading is also safe; it just cannot approve them.

### Training: requirements match records by a stored key, and `POST /training/enrollments` is gone (2026-11-04)

Nothing blocks a restart, but compliance figures a department already reads
can move. Check certification, skills-evaluation, checklist and
knowledge-test standings after the upgrade.

- **Records carry a match key** (`bd8fc0c4a941`). Every training record gets
  `match_key` (from its course name) and `certification_key` (from its
  certification number): the text with case, spacing and punctuation removed,
  so "CPR", "cpr" and "C.P.R." share a key and "CPR Refresher" does not. The
  migration keys every existing record; one whose course name has no letter or
  digit gets no key and can then match only by linked course or training type.
  On a large records table the backfill adds time to the first start.
- **Certification requirements match by key, not by text.** A record that
  predates the requirement's name cut-off (`name_match_until`, set on
  2026-10-05's upgrade) now counts by name only when its course name has the
  **same key** as the requirement's name — a course name that merely
  _contains_ it ("CPR Recertification" for "CPR") no longer counts, even
  before the cut-off. A registry code now has to be **the start** of the
  certification number ("NFPA 1001" matches "NFPA-1001-0042", not
  "TX-NFPA-1001"). Linked courses and the training type are unchanged.
- **Skills-evaluation, checklist and knowledge-test requirements stop matching
  by name, as certifications did.** The migration sets `name_match_until` to
  **the day it runs (UTC)** on every existing requirement of those types (and
  of every other type graded the same way — evaluated shifts, transports,
  refusals), so a record completed by then still counts by name, by key.
  A record completed later needs the requirement's training type. Requirements
  created after the upgrade never match by name.
- **Members can lose credit.** A member whose only match for one of these
  requirements was a course name containing the requirement's name, a later
  record matched only by name, or a certification number with the code
  elsewhere than at its start, reads not started (or in progress) on that
  requirement, on every screen at once. Link the course on the requirement, or
  set its training type, to credit them.
- **`POST /api/v1/training/enrollments` is removed.** API clients must use
  `POST /api/v1/training/programs/enrollments` with a JSON body
  `{"user_id": ..., "program_id": ...}` (optional `target_completion_date`,
  `notes`), `training.manage` as before. It answers 201 with the enrollment,
  creates its progress rows, starting phase and recert deadline, notifies the
  member, and refuses a second active enrollment under a lock. The old route,
  which did none of that, now answers 404/405. No screen called it.
- Rollback: the downgrade drops the two key columns and their indexes. It
  leaves the fallback requirements' new `name_match_until`, which the previous
  version does not read for those types.

### Tier names for every member, tier benefits by status, and plain applicant names (2026-11-04)

Four owner decisions of 2026-11-01. Migration `67fac0bf1c09` carries the
data side.

- **Applicant names are unescaped once.** Applicants created from a
  membership interest form were stored with HTML entities (`O&#x27;Brien`,
  `Smith &amp; Sons`). The migration converts `first_name`, `last_name`,
  `interest_reason` and `referral_source` on `prospective_members` back to the
  text the applicant typed, and new interest-form applicants are stored plain.
  It changes only values that are exactly what HTML escaping produces, so it
  is safe to run twice; the upgrade log reports how many it changed and how
  many ambiguous values (such as `&amp;amp;`) it left as they were. **It
  cannot be undone by a downgrade**, which leaves the plain text — restore the
  pre-upgrade backup if the escaped form is needed. Encrypted columns (email,
  phone, address) are not converted.
- **Tier benefits follow Membership status everywhere.** The remaining
  readers — who may vote and stand for office, the ballot check, the turnout
  denominator, and which members a tier-scoped mandatory event expects —
  now find a member's tier from their status, as the training report and
  attendance dashboard already did. Nothing in the database changes, but
  **an administrative or social member on a tier now gets that tier's rules
  the moment you upgrade**: a tier that cannot vote or hold office refuses
  them, a percentage quorum's denominator can shrink, and events mandatory for
  their tier start listing them as expected.
- **Members see the department's tier names.** The member directory's status
  filter and profiles show the department's own names ("Senior Member")
  instead of "Regular member" / "Life member", from the new
  `GET /users/membership-tiers/names`, open to every signed-in member (ids and
  names only).
- **The Convert dialog offers the department's tiers** as starting statuses,
  and the conversion accepts a tier on the organization's ladder.

### Medical screening: a detail permission, grace periods, and linked requirements (2026-11-04)

Three owner decisions of 2026-11-01 change who reads what and who counts as
compliant. Migration `d6906e3dd76c` carries the data side.

- **Clinical narrative needs `medical_screening.view_details`.** The provider,
  result summary, structured results and notes on a screening record are now
  returned only to holders of the new permission (or of
  `medical_screening.manage`, which edits them). `medical_screening.view`
  alone shows compliance status: who is due, dates, requirements and the
  passed/failed/waived outcome. **So nobody loses access on upgrade, the
  migration gives `view_details` to every position that holds
  `medical_screening.view`.** If a position should see status only — a
  scheduler, say — remove `medical_screening.view_details` from it on the
  Positions screen after upgrading. Removing it from a position that also
  holds `medical_screening.manage` changes nothing; take away `manage` too.
  Holders of the new permission must use MFA, like the other two.
- **Grace periods are enforced.** A requirement's _Grace Period_ (default 30
  days on every existing requirement) now keeps a member compliant that many
  days after a screening falls due; meanwhile it shows as past due and counts
  as expiring soon. Members who lapsed within the grace period read compliant
  again after the upgrade. Set a requirement's grace period to 0 to keep the
  old behaviour.
- **A screening record counts only toward the requirement it is linked to.**
  It used to count toward every requirement of its screening type. The
  migration links each unlinked record to its department's one requirement of
  that type. Where two or more requirements share the type, it cannot choose,
  and leaves the record unlinked: such a record **stops counting**, which can
  make a member read not compliant. Open the Records tab, look for records
  marked _Not linked to a requirement_, and link each from its Edit dialog.
  The link is not removed by a downgrade, and is harmless to the previous
  build.

### The seeded Historian position can use the History module (2026-11-03)

The History module brings three permissions, `history.view`, `history.manage`
and `history.publish`. Migration `02c94bb742d6` adds all three to the seeded
**Historian** position on every existing installation (the `is_system` row
only; a position the department created is not touched), so a department that
turns the module on finds its Historian able to use it. Members holding the
Historian position therefore gain those rights at the upgrade. Remove them on
the positions screen if your department does not want that. The downgrade
takes the three grants back off the same seeded rows, including any an
administrator added there by hand after the upgrade.

### Files stored before malware scanning are scanned now (2026-11-03)

Upload scanning only ever covered new uploads, so files and images stored
before it was turned on — or while `CLAMAV_ENABLED=false` — had never been
scanned. After this upgrade the backend scans them by itself: the
`stored_file_malware_scan` task runs hourly, up to 500 objects a run, until
every stored file and database-held image (logos, member photos, store and
equipment-check photos) has been scanned once. Migration `b5e906ebdd7d`
creates the `stored_file_scans` table it keeps its progress in.

- **Expect extra clamd load for a while.** A department with many stored files
  sees one batch an hour until the backlog is gone, then almost nothing.
- **Nothing happens while scanning is off.** With `CLAMAV_ENABLED=false` the
  task does nothing, and starts the first hour after scanning is turned on.
  With clamd down it records nothing and tries again the next hour.
- **An infected file is removed, as an upload would have been refused.** The
  file is deleted (an image is cleared from its row) and the detection is
  audited as `upload_malware_detected`, with `upload: stored_file_rescan` and
  the row's id. The record that held it remains, and its download then reports
  the file as not found. If you want to keep a copy of anything before it is
  judged, take the backup this document already asks for before upgrading.

### Sign-in limits are counted per member, and step-up has its own limit (2026-11-03)

A station's members share one public address, and the sign-in limit used to
be counted per address: the sixth member signing in within a minute was
turned away, and with Redis down the whole address was locked out for half an
hour. The backend now counts **5 attempts a minute per account at an
address**, with a looser **30 a minute per address** backstop. Account lockout
and the suspicious-IP throttle are unchanged.

- **The bundled nginx configs change to match.** `infrastructure/nginx/nginx.conf`
  and `infrastructure/nginx/docker.conf` raise the `login_limit` zone from
  `5r/m` (burst 3) to `30r/m` (burst 30). **A host install that copied
  `nginx.conf` into `/etc/nginx` keeps the old 5 a minute until you copy it
  again**, and the backend change does not help until you do. A proxy of your
  own in front (SWAG, Nginx Proxy Manager, a load balancer) that limits
  sign-in per address needs raising the same way.
- **"Confirm it's you" (step-up) is limited per account.** After 5 failed
  re-verifications in 15 minutes the member is refused with a 429 for the rest
  of the window. It never locks the account or affects signing in. Tunable with
  `STEPUP_MAX_FAILED_ATTEMPTS` and `STEPUP_FAILURE_WINDOW_MINUTES`.

### Public Information turns on where setup left it off (2026-11-03)

Setup used to store the **Public Information** module as off on every new
installation, although the wizard never asked about it and Settings → Modules
lists it as on by default. Migration `289504a34d3c` turns it **on** for each
department whose stored setting is off **unless an administrator set it
themselves** under Settings → Modules, as recorded in the audit log (switching
it off is how a department retires its public portal, so that choice is kept).

- The **public portal itself has its own switch** (`config.enabled`) and does
  not start publishing on its own: it serves data only when both the portal and
  the module are on. A department that never set the portal up sees only the
  module in its menus and Settings.
- If the audit log table does not exist, the migration changes nothing.
- A department changed by this carries `settings.modules._public_info_backfilled`
  (a timestamp). The downgrade turns it back off for those departments unless
  an administrator has set Public Information since.

### Eight unused tables are dropped, with any rows in them (2026-11-03)

Migration `d75ecbc15bae` drops eight tables on the next start. **Whatever rows
they hold are deleted and cannot be brought back by a downgrade**, so take the
database backup described in
[Before every upgrade](#before-every-upgrade-back-up-and-do-not-downgrade-to-fix-a-fork)
first if you might want them.

- **Five old compliance tables:** `compliance_policies`,
  `policy_acknowledgments`, `compliance_checklists`, `checklist_submissions`
  and `compliance_incidents`. No screen or report ever read or wrote them, so
  rows exist only if something outside The Logbook put them there. The
  facilities checklists are separate tables and are not touched.
- **Three folder-backfill records:** `document_unfiled_backfill`,
  `facility_folder_tier_backfill` and `facility_document_refile_backfill`.
  They existed only so a downgrade past `dcb8a46ac50c` or `65128d5ccd50`
  (2026-10-11) could move documents back to where they were. Those downgrades
  now leave documents filed where they are.

The application behaves exactly as before. A query or report of your own that
reads one of these tables will fail.

### Adopting minutes now approves their meeting, and existing meetings catch up (2026-11-03)

**Adopt Minutes** now also approves the meeting the minutes record. Migration
`6b81e95d4157` brings existing data in line: every meeting whose minutes were
already adopted becomes **approved**, stamped with the earliest adoption's
approver and date. Those meetings stop reading _Draft_ and can no longer be
deleted from the meeting list. A meeting already approved keeps its own stamp,
and minutes adopted before adoptions were stamped give their meeting no
approver or date. See
[Events & Meetings](training/04-events-meetings.md#submitting-and-approving-minutes).

### Evaluations: the seeded Chief position gains five evaluation permissions (2026-11-02)

Member performance evaluations bring new permissions, and three migrations add
them to the seeded **Fire Chief** position (the `is_system` row only), because
that position stores its own copy of the rank's list:

| Migration      | Grants                                        | What it allows                                                                          |
| -------------- | --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `b65eaef983b9` | `evaluations.configure`, `evaluations.manage` | build evaluation templates and workflows; open and close review periods                 |
| `1476abf56dd3` | `evaluations.conduct`, `evaluations.view_all` | be assigned as an evaluator; read every member's evaluations and complete calibration   |
| `857291750c67` | `evaluations.delete`                          | delete an evaluation (the Chief only, owner decision 2026-11-02); the member is emailed |

Whoever holds the Chief position gains all five at the upgrade. A position the
department created is not touched, and the IT Manager already holds `*`. Each
downgrade takes its grants back off the same seeded rows, including grants an
administrator added there by hand afterwards.

### A transferred applicant's screenings now count for the member (2026-11-02)

A department that screens applicants before the membership election recorded
those screenings against the prospect, and the transfer to membership left them
there: the new member read "0 of N met" and owed screenings they had already
passed. The transfer now files them under the member too, and migration
`beedcad5b36a` does the same for every applicant transferred before the
upgrade: each screening record of a transferred prospect that names no member
gets the member the prospect became, when that member still exists in the
department. Nothing is deleted, and the record keeps its prospect link.

- **Members converted from applicants may change compliance standing at the
  upgrade**, from "not compliant" to whatever the screenings they passed as
  applicants say. This is the intended correction.
- The downgrade clears exactly the links this migration or a transfer made.

### A month partly on leave now excuses the whole month by default (2026-11-02)

Training compliance has a new department rule, **Months on leave** (Training
Admin → Compliance Reporting → Configure → **Thresholds**), for a month that a
leave of absence or training waiver only partly covers. Migration
`5438939506b9` sets every department to **Full month (default)**: any day of
leave excuses the whole month. Before, a month was excused only when leave
covered 15 or more of its days. **Members' standing can change the moment you
upgrade:**

- A member with a short leave now owes less, and may turn compliant.
- Shift and call targets reduced for leave are now rounded down (1.6 shifts
  owed is 1, not 2), and a target that rounds to 0 is met.
- The two other options are **15-day rule: proportional** and **15-day rule:
  half**. Neither is the old rule exactly, so a department that wants close to
  the old behaviour picks the half rule. See
  [Training](training/02-training.md#months-on-leave-the-department-rule-2026-11-02).

The downgrade drops the column and returns every department to the old 15-day
rule.

### A member's tier is found by their membership status, whatever their class (2026-11-01)

Two readers still found a member's membership tier from the legacy
`membership_type`, which since the class/status split names an administrative
member "administrative" and a social member "honorary" whatever their status:
the training report's tier exemption and the attendance dashboard's vote
check. Both now use the member's **Membership status**, as tier advancement
already did. Nothing in the database changes, but **standing can change the
moment you upgrade**:

- An administrative or social member on a tier with **Exempt from training
  requirements** now shows compliant.
- On the attendance dashboard, the same members now follow their tier's voting
  rules (not eligible, or an attendance minimum).
- A compliance profile with the **junior** membership type now matches members
  whose status is Junior; before, it matched nobody.

### Applicants are assigned to case managers and interviewers; existing coordinators keep seeing everyone (2026-10-31)

Case managers and interviewers are now assigned to individual applicants, and
seeing every applicant takes the new `prospective_members.view_all`. Without
it, a member sees only the applicants assigned to them — and nobody is assigned
to anyone at the upgrade.

So migration `c588f525fdbb` gives `prospective_members.view_all` to **every
position holding `prospective_members.view` or `prospective_members.manage`,
department-created positions included** (a position already holding `*` or
`prospective_members.*` needs nothing). Everyone who saw the whole pipeline
before the upgrade still does.

- **To limit a committee position to its own applicants**, remove `view_all`
  from it on the positions screen after the upgrade, and assign its members to
  applicants.
- A member assigned to an applicant is emailed (a new template type,
  `application_assigned`). Nothing is sent at the upgrade itself; assignments
  start empty.
- The downgrade removes `view_all` from every position and drops the
  assignments.

### A member is checked in to a shift once; duplicate rows are merged (2026-10-31)

Migration `1740b4886e52` adds a unique key on `shift_attendance (shift_id,
user_id)`. Nothing at the database level stopped a member being recorded twice
on one shift — two requests racing past the service's check, or a check-in
plus an officer's close-out entry — so **the migration first merges any
duplicates**. For each member recorded more than once on a shift it keeps the
earliest-created row and gives it the earliest check-in, the latest check-out,
and the **largest** duration and call count among the group, then deletes the
others.

- **Credited shift hours can fall** for a member who had duplicate rows: two
  rows for the same stint used to count twice, and the merge keeps the longer
  one rather than the sum. Two genuinely separate stints on one shift recorded
  as two rows are also collapsed into one.
- **Take the database backup first if that matters to you.** The downgrade
  removes the key only; the deleted rows do not come back.

### Weather alerts and generic webhooks start doing what they say (2026-10-29)

Both integrations could be connected and passed their **Test**, and that was
all they ever did. An installation that connected either before this release
sees them start working at the upgrade:

- **NWS Weather Alerts** checks the department's zone every 15 minutes and
  announces each Severe or Extreme alert once: a **dashboard banner** while it
  is active and a **bell notice to every current member**, both on by default,
  and an email (the new optional **Severe weather alerts** kind), off by
  default. Turn any of them off in the integration's settings.
- **Generic Webhooks** are now sent `event.created`, `shift.created` and
  `training.recorded`. A webhook's settings pick which; **none ticked means
  all**, so a webhook connected earlier starts receiving every event at its
  URL. Check that the receiving URL is still yours, or tick the events you
  want, before upgrading. (`training.recorded` was retired on 2026-12-22: training
  is no longer sent to webhooks or chat.) Each delivery is recorded in the integration's run
  history.
- Migration `f90b1124e6f4` only creates the empty `weather_alerts` table. The
  downgrade drops it, so alerts still active after a later re-upgrade are
  announced again.

### Election Settings gains a Voter Eligibility section (2026-10-29)

Nothing changes who may vote in any existing election. Migration
`e1a7c4b2d9f3` adds a nullable `elections.eligibility_rules` column and leaves
every existing row NULL, which means "no election-wide rules", the behaviour
every election had before. The downgrade drops the column.

What is new:

- **Election Settings → Voter Eligibility** sets the department's default
  meeting-attendance rule ("attended N of the last M meetings" or "N% of
  meetings over M months"), a waiting period per member type, the check-in default
  for new ballot items, and who votes for named positions. These defaults
  start empty or match the previous behaviour, so an upgrade changes nothing
  until someone sets them.
- **A new election copies the defaults when it is created.** It can change its
  own copy on its Eligibility tab until voting opens. After that the copy is
  fixed, and changing the defaults never reaches an election that already
  exists.
- **The election-wide rules apply alongside each membership tier's own voting
  rules**, which are unchanged and still edited under Members → Settings →
  Tiers. A secretary's voter override bypasses both.
- **The annual meeting can carry its own rules.** Migration `b3d58e0c71a4`
  adds `elections.meeting_kind` (`regular` or `annual`, not nullable, database
  default `regular`). Every existing election reads as a regular-meeting
  election, and the annual meeting uses the regular rules until someone turns
  on **Use different rules at the annual meeting**. The downgrade drops the
  column. Elections lose the label, and their copied rules are untouched.
- **Waiting periods count from when a member became their type.** For
  example, administrative members may vote a year after becoming
  administrative, and probationary members never. Migration `c7e2a91f4d36`
  adds five columns to `users`:
  - `member_class_since` and `member_status_since`, stamped from now on
    whenever a member's class or status changes;
  - `voting_wait_from`, `voting_wait_waived` (not nullable, default false) and
    `voting_wait_override_reason`, for a per-member override.

  **Existing members get a best guess** of when they became their type: their
  last tier change, or else their hire date. Nothing records the real date
  before this release. No waiting period is set until someone sets one, so this
  changes nothing on upgrade. Before you add one, check members whose date
  matters. A secretary corrects the date, or waives the wait, from the
  member's profile under **Voting eligibility**. The downgrade drops the
  columns, and the backfilled dates are lost with them.

  A member on one of your department's own tiers (`senior`) gets the waiting
  period of the built-in status that tier's **Counts as** names, and none at
  all while it is unset, the same way the tier decides who may vote.

### Member class and membership status are two controls; four committees appear (2026-10-29)

**Every department gains four positions:** Community Education / Outreach
Team, History Committee, Fundraising Committee and Membership Committee.
Migration `d8f1a4c27b93` inserts them for every organization that does not
already have a position under those slugs. They are committees — a new
`positions.kind` column, `office` / `committee` / `system` — and grant nothing
beyond the baseline every member already holds (they carry a copy of the
Member position's list). They can be assigned from Manage Positions like any
office; a department that does not want one can simply leave it unassigned
(seeded positions cannot be deleted). The onboarding wizard offers the same
four to new installations.

**The single "Membership Type" dropdown is gone.** Add Member, the member edit
page, the CSV import and the roster now carry **Member class** and
**Membership status** separately, so an administrative life member can be
recorded. Nothing changes on existing rows except the point below. The old
`membership_type` value is still stored and derived from the pair, so reports
and integrations reading it keep working; the `membershipType` import column
still works, and `memberClass` / `memberStatus` columns are added.

**`users.member_status` now holds your department's own tier ids** and is
widened from 20 to 50 characters (migration `c4d7e2a91b60`). A member on a
tier such as `senior` used to have the ladder column stale or empty; the
migration settles it to the tier. Their **class is not touched**: a tier
member whose class was never recorded shows **Not set** on the profile and
under the roster's **Class not set** filter, and stays outside shifts and
class-restricted ballots until an officer sets it on the edit page.

**Check the Senior tier's "Counts as".** Tiers gain a **Counts as** setting
(the built-in status a custom tier stands in for). It is **left unset on
upgrade**, so a member on Senior keeps matching no ballot restricted to
regular or life members, exactly as before. If your bylaws treat senior
members as regular members, set it under Members Admin → Settings →
Membership Tiers.

_(2026-12-26)_ A department set up from this date starts with Senior counting
as Regular. That is the starting ladder only: no migration touches a ladder
already saved, so on an existing installation Senior is still whatever it was,
and the check above still applies.

**Automatic tier advancement now moves administrative and social members
too**, by status only; their class is never changed. An administrative
member with twenty years reaches Life like anyone else.

**An administrative or social probationer is now put on Probationary account
status** when their status is set to probationary, as operational probationers
already were.

**A new "Officer in Charge" qualification** can be granted from a member's
profile and clears the officer, captain and lieutenant seats.

**Downgrade.** Reverting `c4d7e2a91b60` nulls any `member_status` longer than
20 characters before narrowing the column. Reverting `d8f1a4c27b93` removes
only the seeded committees nobody holds; one a member serves on survives as an
ordinary position.

### A template switched Off now stops its email (2026-10-27)

**Before upgrading, open Communications → Email Templates and choose the
"Off" filter.** Until this release, switching a template off only made the
email fall back to the built-in wording: it kept going out. From this release
a switched-off template is **not sent at all**, so every template that list
shows as Off stops reaching its recipients the moment you upgrade. Switch back
on any you still want sent.

Three other changes go with it:

- **Five emails can no longer be switched off:** Password Reset, IT Password
  Notification, Welcome, Ballot Notification and Application Status Link.
  Each carries something its recipient cannot get any other way. Migration
  `0d9897752425` switches any of them that were off back on, so a
  department's edits to them are now what is sent (before, "off" sent the
  default wording).
- **Five templates that were stored but never used are now sent:** Cert
  Expiration (the reminder before a certificate expires), Post-Event
  Validation, Post-Shift Validation, Member Archived and Prospect Inactivity
  Warning. Their emails used to be built in code, so their wording changes to
  what the template says, or to your department's edited copy if you edited
  one. Migration `8079ea63f119` moves untouched stored copies of Cert
  Expiration onto a default that says "expires today" rather than "0 days
  left".
- **The prospective-member pipeline's inactivity "Notify" boxes now send
  email.** "Notify coordinator", which pipelines show ticked unless someone
  unticked it, emails the membership coordinators once a week about each
  applicant nearing the inactivity timeout. "Notify applicant" emails the
  applicant a new **Application Going Inactive** notice. Untick either box in
  Prospective Members → Settings, or switch its template off, if you do not
  want it.

### A screening record with no expiration date now falls due by its frequency (2026-10-25)

Medical screening used to count a Passed, Completed or Waived record saved
**without** an expiration date as met for good. It now falls due that many
months after its **Completed Date**, using the frequency of the requirement
the record is linked to (or, when it is linked to none, of the requirement it
is graded against). Nothing in the database changes, but **members can change
standing the moment you upgrade**: an annual physical recorded two years ago
with no expiration date now reads as overdue, and one due soon appears on the
**Compliance** tab's expiring list as "Due … (by frequency)".

- A record with its own expiration date is unaffected; that date still wins.
- A one-time requirement (no frequency) and a record with no completed date
  are still met for good.
- To see who is affected before members notice, open **Medical Screening →
  Compliance** after upgrading: filter the roster to **Not compliant**, and
  check **Screenings Expiring Within 60 Days**.
  Adding the real expiration date to a record overrides the calculated one.

See [Medical Screening](training/13-medical-screening.md) for how the date is
worked out.

### Gmail can send through a Google Workspace service account (2026-10-25)

Gmail departments can now send through the Gmail API with a domain-wide
delegated service account instead of an App Password, so email no longer stops
when someone changes the sending account's password. **Nothing changes on
upgrade**: every existing Gmail configuration has no method saved, which means
App Password, and keeps signing in to `smtp.gmail.com` exactly as before.

- Choosing it needs `admin.access`, not only `settings.manage`, because the key
  can send as any user in the Workspace domain
  (`docs/KNOWN_LIMITATIONS.md`, "Gmail — Sending Through a Service Account").
- The service account's client ID must be authorized in the Google Admin
  console under **Security > API controls > Domain-wide delegation** for
  `https://www.googleapis.com/auth/gmail.send`, and the Gmail API must be
  enabled in its Google Cloud project.
- The server needs outbound HTTPS to `gmail.googleapis.com` and
  `oauth2.googleapis.com`.
- **Before downgrading** to a release from before this change, switch any
  department on the service account back to an App Password. An older release
  does not know the method, reads the row as App Password, finds none, and
  that department's email stops.

### The command that moves files to a remote store is `migrate_uploads_to_remote.py` (2026-10-25)

`scripts/migrate_uploads_to_s3.py` is now `scripts/migrate_uploads_to_remote.py`,
since it moves files to a Google Shared Drive as well as to a bucket, and its
`--buckets` option is now `--stores`. **Both old names still work**, so
runbooks, shell history and scheduled jobs need no change. The old script runs
the new one with the same options, and gives the same output and exit codes.

- `scripts/backup.sh` asks for the new name first and falls back to the old
  one, so a host script and a backend image may be updated in either order.
- A manifest written by an earlier run still rolls back and finalizes. Their
  directory, `/app/uploads/.s3-migration/`, keeps its name.
- An error now begins `Storage migration failed:` rather than
  `S3 migration failed:`. Anything that matches on that text needs the new
  wording.

### Google Drive's connection test passes with the Content manager role (2026-10-25)

The Google Drive backend from 2026-10-23 deleted a file permanently. On a
Shared Drive that needs the **Manager** role, and the setup asks for **Content
manager**. So **Test and switch to Google Drive** could not delete its probe
file and failed every time, with a message saying to check the role that was
already granted. No department could switch, so no stored file is affected.

A delete now moves the file to the Shared Drive's **trash**, which Content
manager may do, and Google empties the trash after 30 days. Nothing to change
on upgrade: press **Test and switch to Google Drive** again.

- A file the Logbook deletes stays in the drive's trash for those 30 days.
  It is encrypted like every stored file. A drive Manager can restore it there
  or empty the trash sooner.
- Trashed files still count against the Shared Drive's storage until they are
  removed.
- Granting **Manager** instead is not needed and gives the account more than
  it uses: it could also change who belongs to the drive.

### A department can keep its files in a Google Shared Drive (2026-10-23)

Google Drive under **Organization Settings > Storage** (and in onboarding) now
works, the same way as S3. **Nothing moves on upgrade**: new files go to the
drive only after an administrator presses **Test and switch to Google Drive**.

- The screen now asks for a **service account key** (the JSON file Google
  Cloud downloads) and a **Shared Drive ID**, plus an optional folder. Add
  the service account to the Shared Drive as a **Content manager**, and
  enable the Google Drive API in its Google Cloud project. Shared Drives need
  Google Workspace.
- The old OAuth client ID and secret fields were never read. A department
  that filled them in has to enter the service-account details instead; the
  saved values are left where they are and ignored.
- Files are encrypted before upload, a drive that cannot be reached refuses
  uploads (`LB-UPLD-006`), and `scripts/migrate_uploads_to_s3.py` already
  moves existing files to whichever remote platform a department has
  switched to, Google Drive included. `encrypt_uploads.py --rewrap` and the
  `backup.sh` notice cover Drive too.
- The server needs outbound HTTPS to `www.googleapis.com` and
  `oauth2.googleapis.com`.

### An explicit `null` for an on/off or count setting is refused with a 400 (2026-10-23)

Migration `6dce1364ff7e` makes 99 columns `NOT NULL` with defaults. They are
mostly on/off settings, counts, statuses and timestamps, across 36 tables,
including training module configuration, inventory items and categories,
shift templates and users. Which databases it touches:

- **An installation that has been upgraded through the migrations** already had
  these constraints. The migration finds nothing to change and finishes at once.
- **An installation first set up from the models** (a fresh install) is
  changed. Any stored `NULL` in one of these columns is set to the column's
  default, and each affected table is rebuilt once to add the constraint. On a
  large `inventory_items` or `checkout_records` table the rebuild takes longer
  and the backend starts after it finishes. Back up first, as for every
  upgrade.

What you will notice afterwards: an API request that sends `null` for one of
these fields gets a **400** naming the field ("Field 'quantity' cannot be
cleared"). Before, an upgraded installation failed the same request with a 500
and a fresh install stored the NULL. The app's own screens do not send these
nulls. A script or integration that does should leave the field out instead.

The downgrade does nothing on purpose: upgraded installations always had these
constraints.

### Former members' ID cards show as Suspended, and card taps are logged (2026-10-23)

Only affects departments that have turned on **NFC ID Cards** under
Settings → Integrations.

- **The migration suspends cards held by former members.** Any card still
  marked Active whose holder is inactive, suspended, dropped, archived or
  deleted becomes **Suspended**, with the reason "Suspended automatically: the
  card holder is no longer an active member". Those cards were already refused
  at every reader, so nobody loses a working card; the card's status simply
  stops reading Active. Retired and on-leave members keep working cards.
- **From now on this happens on every status change.** A member who leaves
  has their active cards suspended; if they return to active or probationary,
  only the cards the system suspended come back. A card an officer suspended
  by hand, or a lost or revoked card, stays as it is.
- **Every tap at a check-in station or room kiosk is recorded**, refused taps
  included, for the new **Member ID Cards** page (`/members/admin/id-cards`,
  needs `members.manage_id_cards`). History starts at the upgrade; nothing
  earlier was recorded. Taps are deleted after **24 months** by a nightly task
  (`nfc_card_tap_purge`). A department can change that on the page's Settings
  tab, from 3 to 84 months.

Rolling back with `alembic downgrade a0195b397bf3` returns every automatically suspended card to Active — their
taps are still refused by the member-status check — and drops the tap log.

### Moving a department's existing files into its bucket, and key rotation on S3 (2026-10-22)

Nothing runs on upgrade. Three operator commands, all inside the backend
container (`intranet-backend`, or `logbook-backend` on Unraid):

- **`python scripts/migrate_uploads_to_s3.py`** moves the files a department
  stored on the `uploads` volume before it switched to its own bucket. A dry
  run by default; `--apply` copies, verifies and repoints them and keeps the
  disk copies; `--rollback MANIFEST` undoes it; `--finalize MANIFEST` deletes
  the disk copies once each bucket copy verifies again. `--org ID` limits it
  to one department, which must already have passed **Test and switch to
  S3**. A file still in a module's pre-2026-10 folder is reported: run
  `scripts/relocate_uploads.py` first.
- **`python scripts/encrypt_uploads.py --rewrap`** now covers objects in
  departments' buckets as well as the volume (`docs/KEY_ROTATION.md`). A
  bucket object is downloaded and re-uploaded whole, so a large bucket takes
  as long as moving its data. Keep a retired key in `ENCRYPTION_KEYS_LEGACY`
  until both counts read zero.
- **`scripts/backup.sh`** now lists the buckets holding department files,
  under a warning that they are not in the archive. It never downloads them;
  `docs/BACKUP.md` says how to back them up.

`scripts/relocate_uploads.py` no longer reports a file in a department's
bucket as missing on disk. It counts it as already in the new layout.

### A department can keep its files in its own S3 or MinIO bucket (2026-10-22)

The Amazon S3 choice under **Organization Settings > Storage** (and in
onboarding) now does something. Until this version it was saved and ignored,
and every file went to the `uploads` volume whatever a department picked.

**Nothing moves on upgrade.** A department that chose S3 earlier keeps
uploading to the `uploads` volume until an administrator presses **Test and
switch to S3** on that screen. The test writes, reads back and deletes a small
object with the saved settings, and only then are new uploads sent to the
bucket. Editing those settings afterwards sends uploads back to the volume
until the test passes again, and the screen says so. Files already stored stay
where they are and keep working either way. `scripts/migrate_uploads_to_s3.py`
moves them into the bucket (see the next entry up).

What an operator needs to know:

- **Objects are encrypted before upload** with the installation's file key,
  exactly like files on the volume. Back up that key: without it nothing in the
  bucket can be read.
- **A bucket that cannot be reached refuses uploads and downloads with a 503
  (`LB-UPLD-006`)** rather than storing the file somewhere else.
- **A private or plain-HTTP endpoint is refused unless you set
  `S3_ALLOW_PRIVATE_ENDPOINT=true`.** That includes the bundled MinIO
  (`with-s3` profile, `http://minio:9000`). A department administrator types the
  endpoint, so the default stays closed. Cloud-metadata addresses are refused
  either way. The variable is in all three compose files' `environment:` blocks.
- **Backups:** `scripts/backup.sh` copies only the `uploads` volume. Back
  up a department's bucket with the provider's own tooling (versioning or
  replication on AWS, `mc mirror` on MinIO); see `docs/BACKUP.md`.
- **Anonymous suggestions:** a department on S3 stores suggestion screenshots in
  its bucket too, and the bucket records each object's exact upload time. On
  the volume that time is truncated to noon of the day so an anonymous
  submission cannot be matched to a login. Whoever can list the bucket or read
  its access logs can see the exact time (owner decision, 2026-10-22).

### Phone numbers and addresses are encrypted at rest (2026-10-25)

A migration (`5510d5ff49eb`) runs on the next start. **It encrypts every existing
value in place**, so the first start after upgrading takes a moment longer on a
large roster, and it needs `ENCRYPTION_KEY` set, as the backend already does. With
the key missing and data on file, the migration stops with a clear error and
changes nothing.

- **What changes:** personal phone numbers and postal addresses become `TEXT`
  holding AES-256-GCM ciphertext — members' and applicants' `phone`, `mobile`
  and home address, plus the contact details of people who are not members
  (external event attendees, storefront customers, donors, check-request
  payees, officer overrides, facility emergency contacts, contractors,
  insurance agents, occupant contacts, vendor contact people, public event
  requesters). The API, screens and exports see the same values as before. A
  department's own published details (organization, stations, locations,
  vendor companies, org-chart office lines) are unchanged.
- **Take the database backup first.** The downgrade decrypts and restores the
  original column types, but only the same `ENCRYPTION_KEY` and
  `ENCRYPTION_SALT` can read the ciphertext: **losing them loses these values.**
  Keep them with the backup keys but not inside the backup itself (see
  [BACKUP.md](./BACKUP.md)).
- **Older backups still hold the plain values.** Encrypting the live database
  does not reach dumps taken before the upgrade. They keep the plain-text
  phone numbers and addresses for as long as you retain them
  (`BACKUP_RETENTION_DAYS`, 30 by default; `BACKUP_RETENTION_MONTHS`, 12 by
  default, for one backup a month; and however long your offsite copy
  keeps them). Expire or re-encrypt them on the schedule your data-protection
  policy calls for.
- **No longer searchable in SQL.** Nothing in the application filtered or sorted
  on these columns. Custom reports or database queries of your own that read
  them directly will see ciphertext.
- **Key rotation:** `scripts/rotate_encryption_key.py` and
  `scripts/reencrypt_to_aesgcm.py` cover the new columns.

### Date of birth and emergency contacts are encrypted at rest (2026-10-25)

A migration (`3f2593e8071e`) runs on the next start. **It encrypts every existing
value in place**, so the first start after upgrading takes a moment longer on a
large roster, and it needs `ENCRYPTION_KEY` set, as the backend already does. With
the key missing and members on file, the migration stops with a clear error and
changes nothing, instead of writing ciphertext nobody can read back.

- **What changes:** `users.date_of_birth`, `users.emergency_contacts` and
  `prospective_members.date_of_birth` become `TEXT` holding AES-256-GCM
  ciphertext. The API, screens, exports and integrations see the same dates and
  contact lists as before.
- **Take the database backup first**, as for any upgrade. The downgrade decrypts
  and restores `DATE` / `JSON`, but only the same `ENCRYPTION_KEY` and
  `ENCRYPTION_SALT` can read the ciphertext: **losing them loses these values.**
  Keep them with the backup keys (see [BACKUP.md](./BACKUP.md)).
- **No longer searchable in SQL.** Nothing in the application filtered or sorted
  on either column except the applicant self-match, which now compares the date
  after decryption with the same result. Custom reports or database queries of
  your own that read `date_of_birth` or `emergency_contacts` directly will see
  ciphertext.
- **Key rotation:** `scripts/rotate_encryption_key.py` and
  `scripts/reencrypt_to_aesgcm.py` now cover these columns. They also now cover
  `screening_records` (provider, summary, notes, result data), which both scripts
  had been skipping since the medical-screening columns were encrypted: a
  rotation before this release left them under the old key, so **run
  `rotate_encryption_key.py` before removing an old key from
  `ENCRYPTION_KEYS_LEGACY`**.

### Plaintext to MySQL and Redis can now be refused, and certificate expiry is flagged (2026-10-24)

Nothing changes until you set a switch: `DB_REQUIRE_TLS` and
`REDIS_REQUIRE_TLS` both default to `false`. Guide: [TLS.md](./TLS.md#refusing-plaintext).

- **Before switching, run `./scripts/tls-enforce.sh`.** It changes nothing; it
  checks that each server is serving your certificates and lists every client
  still connecting without TLS (they stop working at the switch).
- **`REDIS_REQUIRE_TLS=true` needs the backend already on TLS** (`REDIS_SSL=true`,
  `BACKEND_REDIS_PORT=6380`, client certificate), because it closes the plaintext
  port and requires a client certificate. Otherwise the backend loses its cache
  at the restart.
- **A switch that cannot be honoured stops the container** with a `[tls] ERROR`
  line instead of silently starting without it. Fix the certificates or set the
  switch back to `false`.
- **The Redis health check changed** in all four Unraid/Docker compose files: it
  now runs `infrastructure/redis/healthcheck.sh` (mounted at `/healthcheck.sh`),
  which keeps the password out of the command line and uses a container-local
  socket once plaintext is closed. If you maintain your own compose file, copy
  both the mount and the `test:` line.
- **Administrators see a banner 30 days before a certificate in the backend's
  TLS mount expires** (critical once expired). It reads public certificates only
  and clears when you `--renew` and recreate the services.
- The database does not require a client certificate (the `docker exec`
  backup path would be locked out); see TLS.md for why.

### MySQL and Redis can offer TLS, and `REDIS_SSL=true` now works (2026-10-24)

Nothing changes until you run `./scripts/tls-setup.sh`. With no certificates
mounted the database and Redis start exactly as before, and plaintext keeps
working after you add them. Full guide: [TLS.md](./TLS.md).

- **To turn it on:** `./scripts/tls-setup.sh`, add the lines from
  `./scripts/tls-setup.sh --print-env` to `.env`, `docker compose up -d`. On
  Unraid run it as root so the keys can be handed to the containers' users. It
  writes a private CA, server certificates for MySQL and Redis, and client
  certificates for the backend and backup sidecar. **Keep the CA private key
  (`tls-ca-private/`) off the server's shared storage**; it is needed only to
  renew.
- **Redis port:** the compose files now read the backend's Redis port from
  `BACKEND_REDIS_PORT` (default `6379`, plaintext; `6380` is TLS). Before, it
  was hard-coded; `REDIS_PORT` in `.env` was never what the backend used.
- **Certificates expire** (servers and clients after a year). An expired
  certificate stops the connection it protects. `./scripts/tls-setup.sh --check`
  lists the dates and exits 1 within 30 days; `--renew` reissues them.
- **Bug fix:** `REDIS_SSL=true` never worked. The backend passed redis-py an
  option the pinned version does not accept, so every Redis connection failed and
  the application quietly ran without its cache (unless `REDIS_REQUIRED=true`).
  If you had set `REDIS_SSL=true` and your Redis was not actually serving TLS,
  expect it to start connecting properly once it is.
- **New settings:** `DB_SSL_CERT`, `DB_SSL_KEY`, `REDIS_SSL_CERT`,
  `REDIS_SSL_KEY` (client certificate and key, both or neither; startup reports
  half a pair as critical).
- **Backups:** once `tls/backup` holds a client certificate, the nightly sidecar
  and the restore drill connect with verified TLS and abort rather than fall
  back to plaintext if the directory is incomplete.
- **Not yet enforced:** plaintext is still accepted until you set the switches
  described in the entry above.

### Backups can be encrypted (2026-10-23)

Backups were plaintext. They can now be encrypted, and **nothing changes until
you create a key**: with no key the nightly backup runs as before, logs a
warning every run, and administrators see a critical "Backups are not
encrypted" notice. No migration; no restart is needed to keep working.

To turn it on, on the host in the install directory:

1. `./scripts/backup-keygen.sh`. It writes `backup-keys/` (Unraid:
   `/mnt/user/appdata/the-logbook/backup-keys`), prints a private key **once**
   and asks you to confirm you stored it away from the server. **Store the
   private key and a copy of `backup-keys/backup-drill.key` somewhere other
   than this server and its backups. With both lost, encrypted backups cannot
   be recovered.**
2. Production compose only: `docker compose ... up -d backup backend` so the
   sidecar mounts `./backup-keys` and the backend can read the sidecar's status
   (the backend now mounts the `backups` volume read-only). Unraid users
   re-apply the compose file (the key directory and `BACKUP_ENCRYPT_EXISTING`
   are new).
3. The next nightly run writes `.tar.gz.enc` + `.enc.key` + `.sha256` instead
   of `.tar.gz`, and then **encrypts the plaintext archives already in the
   backups directory and deletes the plaintext** after decrypting each copy and
   comparing it with the original. Set `BACKUP_ENCRYPT_EXISTING=false` to keep
   them.

Things that change once a key exists:

- **Backup files are three files, not one.** Anything that copies the backups
  directory offsite must copy the `.enc`, `.enc.key` and `.sha256`.
- **`backup.sh --destination s3|azure|gcs` now refuses to upload an
  unencrypted archive** (before, it uploaded whatever it made). Create a key
  first, or the offsite step fails.
- Restoring an encrypted archive needs the drill key or the offline private key
  (`backup.sh --restore FILE.enc [--drill-key F | --private-key F]`). Plaintext
  archives restore as before.

Full details: [BACKUP.md](./BACKUP.md#encrypted-backups).

### Administrators must use two-factor authentication, and sensitive actions ask you to confirm (2026-10-23)

Adds a migration (`users.mfa_grace_started_at`, `sessions.stepup_verified_at`, both
nullable and applied by the normal startup). **Nothing is blocked on upgrade day.**

- **Privileged members get 14 days.** A member holding administration or health-record
  permissions (the fire, deputy and assistant chiefs, president, secretary, membership
  coordinator and IT manager in the seeded positions; the full list is on the
  Security-Authentication wiki page) has 14 days from the first request after the
  upgrade to enroll in two-factor authentication. They are emailed once and see a
  banner. After that they can reach only the setup screens. Change the period with
  `MFA_GRACE_DAYS` (`0` closes it at once). **Make sure the IT manager has saved their
  recovery codes first**: they hold `*`, and recovery codes are their only way back
  from a lost authenticator.
- **Sensitive actions ask for a code (or password).** Exports of the audit and error
  logs, security and role changes, positions assignment, IP and integration changes,
  administrator password/MFA resets and deleting or anonymizing a member now need a
  re-verification within the last 10 minutes (`STEPUP_WINDOW_MINUTES`). The app
  prompts and repeats the action. **Scripts calling these endpoints directly** must
  `POST /auth/step-up` first on the same session, or they receive `403 LB-AUTH-013`.
- **Single-sign-on-only accounts without MFA cannot step up** and are told to enroll
  in MFA; they must anyway once their grace period ends.

### Station kiosks can stay signed in for a week (2026-10-21)

Adds a migration (`sessions.is_kiosk`, additive, applied by the normal startup) and one
permission, `security.kiosk_session`, **seeded to no position and no rank**. Nothing
changes for anyone until a department grants it.

- A member holding it sees a "Kiosk session" card on the Check-In Station and the
  inventory kiosk and can switch their own session to a 12-hour idle timeout and a
  7-day lifetime. They can switch it back at any time, and enabling it is audited.
  Change the limits with `SESSION_KIOSK_IDLE_TIMEOUT_MINUTES` (default `720`) and
  `SESSION_KIOSK_ABSOLUTE_MAX_HOURS` (default `168`); `0` turns a limit off.
- The kiosk limits apply only while the member still holds the permission. The `*` and
  `security.*` wildcards grant it, so an administrator already can.
- **Sign a station in with a dedicated account** holding only that station's
  permissions plus `security.kiosk_session`, not a chief's own account: a session left
  on a shared tablet carries every permission of whoever signed in.
- Every session now shows a toast five minutes before its lifetime ends, so a member
  can save work.

### Sessions now end after 12 hours, and idle sessions no longer sign you out everywhere (2026-10-20)

Three changes to how a session ends. None blocks a restart and none needs a migration.

- **A 12-hour absolute lifetime.** A session now ends 12 hours after sign-in however
  active it is, and the member signs in again. Before, a session that kept refreshing
  never had to. Change it with `SESSION_ABSOLUTE_MAX_HOURS` (`0` turns it off). **A
  wall-mounted Check-In Station or inventory kiosk left signed in will ask for a
  sign-in at least once every 12 hours.** Members with the new
  `security.kiosk_session` permission can give a station its own longer limits; see
  the kiosk entry above.
- **Idle sessions are refused on refresh, and no longer revoke the member's other
  sessions.** Coming back to a tab after more than 15 minutes (but before the access
  cookie lapsed) used to be read as a stolen refresh token, and signed the member
  out on every device. It now just asks them to sign in on that device.
- **Background polls no longer count as activity.** The notification count, the
  shift board, the check-in station's target list and live election turnout send an
  `X-Background-Request: 1` header, and the server leaves the idle timer alone for
  them. A tab left open on an unattended computer therefore signs out after the idle
  limit. Real typing or clicking reports itself to the server every couple of minutes
  while it happens, so a member filling in a long form is not signed out.

A reverse proxy that strips unknown request headers needs nothing: the header only
shortens the sender's own session.

### Deleting a member keeps the skill tests and shift reports they filed on others, and no longer fails on apparatus history (2026-10-21)

Two migrations change what permanently deleting a member does:

- **`cbe0de50f202`**: `skill_tests.examiner_id` and
  `shift_completion_reports.officer_id` were `NOT NULL` with
  `ON DELETE CASCADE`, so deleting an examiner or field training officer **silently
  deleted every skill test and shift report they had filed on other members**.
  Both columns become nullable with `ON DELETE SET NULL`: the trainee's record
  stays and reads with no examiner or officer. The downgrade restores the
  cascade, and restores `NOT NULL` only when no row has lost its attribution.
- **`7c8e6565e05e`**: a migration of 2026-02-14 meant to swap each apparatus
  user-attribution column's foreign key (maintenance, fuel, status changes and
  so on) for an `ON DELETE SET NULL` one, but added the new key beside the
  original `RESTRICT` key. On an upgraded database, deleting a member who had
  ever logged apparatus activity failed. The duplicate keys are dropped, so the
  delete now succeeds and the apparatus history keeps its rows with no member
  named. A fresh install never had the duplicates. The downgrade is a no-op.

Neither changes an existing row.

### Positions named after a rank leave the member pickers (2026-10-21)

Onboarding seeds Chief, Deputy Chief, Assistant Chief, Captain, Lieutenant,
Engineer, Firefighter and EMT as **positions** as well as ranks, because those
positions carry the rank's own permission list. Add Member therefore offered
"Firefighter" in the position dropdown beside "Firefighter" in the rank
dropdown, and the roster could show the same word in both columns, or in
neither.

From this version those positions are not offered or shown on the member
screens: the Add Member position dropdown, the roster's Positions column, the
profile's position badges, Member Management's View by Position, and the
positions a member can be given in Manage Positions. A rank is set in the Rank
field, and a member holding the rank already has the access the position would
give. Nothing is removed from the database:

- A member who already holds one of these positions keeps it and its access.
  It stays listed in that member's Manage Positions dialog, marked **Rank**,
  so an officer can untick it.
- **Organization Settings > Role Management** still lists every one of them,
  marked **Mirrors a rank**, because that is where the access a rank carries is
  edited.
- **The member importer rejects a rank name in the `role` column.** A CSV row
  whose `role` reads `Firefighter` (or any other rank name) is reported with
  `role "Firefighter" is a rank — put it in the rank column instead` and not
  imported; before this version it assigned the position. Move the value to
  the `rank` column.

To list the members who hold one of these positions:

```sql
SELECT u.id, u.username, u.rank, p.slug AS position
FROM user_positions up
JOIN positions p ON p.id = up.position_id
JOIN users u ON u.id = up.user_id
WHERE p.is_system = 1
  AND p.slug IN ('fire_chief', 'deputy_chief', 'assistant_chief', 'captain',
                 'lieutenant', 'engineer', 'firefighter', 'emt');
```

### Account status follows membership type for probationary members (2026-10-21)

A member's **membership type** (probationary, active, life, administrative, or
a tier of your ladder) and their **account status** (active, probationary, on
leave, retired, dropped) were two separate facts that nothing connected: a
member added as probationary had an active account, and the tier ladder
advancing them off probation never changed their status.

From this version the type drives the status, one way, between the two
statuses that say nothing about leave or separation:

- Setting a member's type to **Probationary** (Add Member, Edit Member, the
  importer's `membershipType` column, or a prospect converted as one) puts an
  **active** account on **probationary**.
- Setting it to anything else, including the monthly tier advance moving a
  member up the ladder, moves a **probationary** account back to **active**.
- A member who is on leave, inactive, suspended, retired or dropped keeps that
  status whatever their type says; it catches up when they return.
- The profile's **Change Status** dialog still works on its own. A status set
  there holds until the member's type is next written.

**Migration `2794794bda6e` settles the members you already have.** On the
first start after upgrading it moves every active account whose type is
probationary onto probationary, and every probationary account whose type is
anything else onto active. Each change is written to the audit log as
`account_status_backfilled` with both statuses and the member, and sets the
member's status-change reason to "Follows membership type …", so the profile's
status history shows it. To list what moved:

```sql
SELECT JSON_UNQUOTE(JSON_EXTRACT(event_data, '$.username')) AS member,
       JSON_UNQUOTE(JSON_EXTRACT(event_data, '$.previous_status')) AS was,
       JSON_UNQUOTE(JSON_EXTRACT(event_data, '$.new_status')) AS now_
FROM audit_logs WHERE event_type = 'account_status_backfilled';
```

`alembic downgrade -1` restores the previous status of every member the
migration moved who still holds the status it wrote, and logs each reversal
the same way. A member whose status an officer changed since is not touched.
Audit rows are never deleted.

Because the previous version already counts a probationary account as a
current member everywhere (the entry below), moving these accounts changes
nothing about what a member can do; it changes what the roster, the admin
hub's Active and Probationary tiles, and the status filters show.

### A probationary account is a current member everywhere (2026-10-20)

`probationary` is one of the account statuses an officer can set from a
member's profile (**Change status**), and junior members derive to it. Sign-in
and shift eligibility already treated it as current, but about forty other
queries asked for the literal `active` status and left probationary accounts
out: training compliance and the compliance officer views, certificate expiry
alerts, the competency matrix, meeting quorum's denominator, the attendance
dashboard, the org chart, the training and compliance reports and CSV exports,
saved report recipients, the inventory assignee pickers and impact planner,
the consent roster, the forms and skills-test member searches, event
eligibility, pipeline sign-offs, and the administrator-continuity guard.

All of them now count a probationary account as a current member. What you
may notice after the upgrade, for any member whose status is probationary:

- They appear in compliance, certification and training reports and alerts,
  and can be picked as an assignee, candidate or recipient.
- Percentage quorum divides by one more member each.
- A probationary member holding an administrator position now counts as an
  administrator, so removing the last active one is refused if a probationary
  one remains, and vice versa.
- "Active members" counts on the dashboards, the members page and the
  reports include them. The admin hub keeps separate Active and Probationary
  tiles, which still add up to the current roster.

No data changes and no migration runs; the rule is enforced by
`backend/tests/test_account_status_gates.py`.

### Ranked-choice paper ballots are counted, and entered ballot by ballot (2026-10-20)

Paper votes in a **ranked-choice** race were miscounted. The instant-runoff
count groups votes into ballots by voter, a paper vote has no voter, and every
paper vote in the race was pooled into a single ballot: a stack of thirty
counted as one. Plurality, supermajority and approval races were not affected,
and neither were electronic ranked ballots.

- **Past results can change.** Results are computed from the stored votes each
  time they are read, so a ranked-choice race that took paper votes now reports
  each paper vote as its own ballot — on screen and on the certified results
  PDF. Where paper votes were a large share of the box, the winner can change.
  To list the elections affected, run against the database:

  ```sql
  SELECT DISTINCT e.id, e.title, e.status
  FROM elections e
  JOIN votes v ON v.election_id = e.id
  WHERE v.is_manual = 1 AND v.deleted_at IS NULL
    AND (e.voting_method = 'ranked_choice'
         OR e.ballot_items LIKE '%"ranked_choice"%');
  ```

  Paper votes recorded before this upgrade carry no ranking — the form only
  took totals — so each counts as a first choice and nothing further can be
  recovered from them.

- **Record Paper Ballots asks for rankings in a ranked race.** Each ballot's
  1st, 2nd, 3rd... choices are entered, and identical ballots once with a copy
  count. Totals per candidate are refused for a ranked race (the request
  returns 400 with a message saying so); every other race is entered as before.
- **One new column, `votes.paper_ballot_id`.** The migration only adds it
  (nullable, no backfill). `alembic downgrade -1` drops it, after which ranked
  paper ballots recorded since the upgrade are counted one row at a time again.

### Finance timestamps recorded before the UTC fix are corrected (2026-10-18)

Finance records showed times hours off from each other — a purchase request's
"Created" four hours before its "Approved", for example. The database stamped
`created_at` and `updated_at` in the **MySQL server's own time zone** while the
application reads every stored time as UTC. Connections now pin the session to
UTC, which stops the skew for new rows. This upgrade corrects the rows written
before it, in the 19 finance tables only (purchase, expense and check requests,
budgets and their categories, amendments and requests, approval chains and
records, dues, fiscal years, QuickBooks export mappings and logs).

- **Nothing happens if your MySQL server runs on UTC**, which was never skewed.
  The migration reads the server's own zone and checks it is not UTC before
  touching a row. The shipped Unraid compose files set `America/New_York`, so
  those installations are corrected.
- **Daylight saving is applied row by row.** A January row moves five hours, a
  July row four, using the same rules the server used to stamp them. The one
  hour a year when local clocks repeat (the autumn change) cannot be told apart,
  so a row stamped in that hour may be off by an hour.
- **Deploy it together with the UTC fix, or tell it when the fix started.** The
  migration treats every row up to the moment it runs as old. If the build that
  pins UTC has already been serving for a while, rows written since then are
  correct and must not be shifted again: set `FINANCE_TS_FIX_CUTOFF_UTC` (for
  example `2026-10-18 17:00:00`, in UTC) to when that build started, in the
  backend container's environment, before restarting.
- **If the zone cannot be resolved the upgrade stops and changes nothing.** A
  named server zone needs MySQL's time zone tables; the message says so. Load
  them (`mysql_tzinfo_to_sql`), or set `FINANCE_TS_FIX_SOURCE_TZ` to a fixed
  offset such as `-05:00` (accepting one offset for the whole year).
- **Other modules are not corrected.** Their timestamps carry the same skew, but
  some are covered by integrity hashes (the audit log, election records) and
  others are written by code on some paths, so each needs its own reviewed
  migration. Rows written after this upgrade are correct everywhere.
- **Back up first.** The downgrade (`alembic downgrade -1`) converts back, and is
  exact apart from the repeated autumn hour, but run it straight after a bad
  upgrade, not after the application has been writing new rows.

### Equipment checklists: a Date line needs its date to publish (2026-10-18)

A **Date** line (stored as `expiry`) checks the expiration date on record, so a
checklist can no longer be **published** while one of its Date lines has no
date. The builder lists each one under "Before publishing" and the server
refuses the publish with `date item "<name>" needs an expiration date`. Drafts
still save. A Date line linked to an inventory item is exempt, because its
dates come from the lots aboard, and so is a line with a dated lot aboard.

- **A checklist that is already published keeps running.** Nothing is
  unpublished at upgrade. The rule applies the next time someone publishes it,
  which also happens after any structural edit, since those return a checklist
  to draft. Add the missing dates, or switch those lines to another type,
  before then.
- **Choosing Date turns Has Expiration on**, and it cannot be turned off on a
  Date line. Other types can still tick it.
- **Crews can record a replacement's date.** On a Date line not linked to
  inventory, the crew can enter the date (and optionally the lot) printed on a
  replacement unit they put in. The line's date on the checklist is updated to
  it, the change log names the member and the check, and the checklist stays
  published. A date in the past is refused. Inventory-linked lines keep using
  Swap.

The same release adds two things that need no action:

- **Items can sit directly on a checklist**, between locations, with no
  heading. They are stored as a headingless group, using the new
  `check_template_compartments.is_inline` column. Migration `e99f068be43e` only
  adds that column (default false) and rewrites no rows, so it is safe on a
  running database. An emptied group is removed when the checklist is saved.
  A second revision, `d80493f28236`, adds the same column under the same
  existence guard; it was written in parallel and finds the column already
  there, so on every database it changes nothing. Both are expected in
  `alembic history`.
- **A Present answer type** (Present / Absent). Absent fails the line and needs
  no note. No existing line is converted. A device still running the previous
  app shows a Present line as a Works line and files its Pass / Fail, which the
  server stores the same way.

### Medical supplies are filed under the storage area their location text names (2026-10-16)

Medical supplies recorded where they are kept only as free text ("Medical
Cabinet"), while the rest of Inventory files items under storage areas. The
medical supply form now offers the storage areas, and migration
`58522b08f6a7` carries the existing text across: a medical supply with no
storage area is filed under an **active** storage area of the department whose
name matches its text, ignoring case and extra spaces, **only when exactly one
area matches**. Everything else is left as it was.

- The free text is kept, as the note shown beside the area (hidden when it
  merely repeats the area's name). The room is not touched.
- A supply whose text matched no area, or several, still shows only its text;
  file it by hand.
- Migration `0bbf263a5ff0` also adds a per-supply **Kept on apparatus only** setting
  (a LUCAS device or cardiac monitor that lives on the ambulance and has no
  shelf stock). Every existing supply starts with it off.

### A weekly security report is emailed to the IT Manager (2026-10-16)

Every department now receives a weekly email of **counts** — security alerts by
severity and type, application errors by type, and whether the audit log's hash
chain verified — with links to the Security Alerts and Audit Log pages. It
carries no member names, usernames or event descriptions. A quiet week sends a
short all-clear, so a missing email means the scheduler or mail is broken.

- **On by default, Monday 07:00 on the department's clock.** Change the day and
  hour, or turn it off, under **Organization Settings > Authentication >
  Security Report**. Nothing is stored until someone saves, so an installation
  upgrading today starts receiving it without any action.
- **Recipients:** active members who hold the **IT Manager** position; if no
  one does, active full administrators. The settings page says which. It is a
  required email, so a recipient cannot switch it off in their own preferences.
- **Needs the scheduler.** The `weekly_security_report` task is checked hourly
  (`0 * * * *` on a host cron setup, listed with the other tasks in
  `scheduled_tasks.py`). A deployment that does not run scheduled tasks sends
  nothing.
- **First send:** a department is not sent last week's slot at upgrade time; it
  waits for its next scheduled day and hour.
- **Single-department installs** also count alerts raised before sign-in (for
  example repeated failed logins), which have no organization and appear in no
  department's alert list on a shared install.

No migration; the setting lives in the organization's existing settings JSON.

### Equipment-check counts: short of par is a restock, not a failure (2026-10-16)

A count line on an equipment checklist now answers two questions with two
numbers. **Min to Pass** fails the line when the count is below it, and so
does **Critical Min** even when Min to Pass is blank. **Par** no longer fails
anything: a count below par but at or above the minimum **passes** and puts the
shortfall on the restock list.

What changes from the upgrade onward:

- **Checklists with only Par set stop failing for being short.** Under the old
  rule a count below par failed the line, the check, and the apparatus's
  readiness. Those lines now pass with a restock line instead, so compliance
  and failure reports show fewer failures from the upgrade date. Checks filed
  before the upgrade keep their original verdict. If a line should still fail
  below a number, set **Min to Pass** on it in the checklist builder.
- **Par and Min to Pass both set now raise a restock between them.** Before,
  Min to Pass was used as the only target, so a count of 8 against par 10 /
  min 6 passed and nothing was restocked. It now passes and asks for 2.
- **The CSV checklist import stops copying the par column into Min to Pass.**
  Add a `Min to Pass` column to the file to set a pass floor.
- **Count lines can name a unit** ("each", "rolls", "boxes", …). Count a
  partial pack in the smaller unit; every quantity stays a whole number. A line
  linked to an inventory item always counts in that item's unit of measure.

The migration (`12e20092c1a8`) only adds three nullable columns and rewrites
no rows, so it is safe on a running database.

A check saved for offline sending on a device still running the previous app
is accepted: that app reports short-of-par lines as **Fail**, and the server
files the crew's answer as sent.

### Installer and backup settings (2026-10-13)

- **`BACKUP_ENABLED` and `BACKUP_SCHEDULE` did nothing** and are gone from the
  example files and the Unraid template; a `.env` that still has them boots as
  before. The backup service runs whenever it is started, once a day at
  **`BACKUP_TIME`** (`HH:MM`, UTC, default `02:00`). There is no on/off switch;
  stop the service to stop backups. `scripts/setup-env.py` now asks for the time
  and re-asks until it is a valid 24-hour value, because anything else fails
  every scheduled run.
- **`install.sh --traditional` needs Python 3.13 or newer** and stops before
  installing anything if it is not found (Debian 13 and Ubuntu 25.04+ have it;
  otherwise install `python3.13` first or use `--docker`). It used to install
  3.10 and fail at `pip install` after MySQL, Redis and nginx were on the server.
- **`scripts/setup-ssl.sh` detects the install** (`--docker` or `--traditional`
  overrides) and obtains the certificate before writing the HTTPS server block.
  Re-run it on a server where the old script left a site that loaded but
  answered no API calls.
- **ClamAV starts with the stack.** There is no `with-clamav` profile; ignore
  older instructions to pass one.
- **The Unraid installer stops** when updating the repository fails, instead of
  rebuilding the old code and reporting an update. Its Community Applications
  template is a draft.

### Budget categories can restrict who may charge their lines (2026-10-14)

Migration `252c7517d80a` adds `budget_categories.charge_access` and the
`budget_category_charge_positions` table. **Nothing changes until a category is
restricted:** a top-level category with no setting is open, which is how every
line behaved before, and a sub-category with no setting follows its parent.
Once a category is restricted, other members stop seeing its lines in the
purchase, check and expense request pickers, and the server refuses a request
that names one (`finance.manage` is exempt). A request already on a line stays
editable. A budget owner can set the rule on their own categories from
**Finance > My Budgets** without `finance.manage`. Downgrading drops the column
and the table: every restricted category reads as open again.

### Finance: cash advances (2026-10-14)

Migration `a39a1999776f` adds `check_requests.is_advance`,
`expense_reports.advance_id` / `advance_applied` and a new `advance_returns`
table. Nothing existing changes: no check is an advance until a member asks for
one, and an export needs the new **Cash advances** accounts on **Finance ›
QuickBooks Export** only once an advance, a report accounting for one or
returned cash falls in its period — it is refused, naming them, until then.
Downgrading drops the table and the columns: every advance reads as an ordinary
check with no budget line, and the reports and returns recorded against it are
lost.

### QuickBooks: dues payments are exported (2026-10-14)

Migration `0d32069fea4d` adds QuickBooks accounts to dues schedules and an
exported mark to dues payments. **Nothing changes until a dues account is set**
(**Finance › QuickBooks Export › Dues**, or on a schedule): until then exports
leave dues out, as before. Once one is set, no dues payment has been marked as
sent, so the next export covering a period carries every dues payment received
in it; a department that already entered those in QuickBooks by hand should
export only later periods, or delete the duplicates after import. From then on,
an export with dues from a schedule lacking an account is refused, naming the
schedule. Downgrading drops the columns: the schedules'
accounts and which payments were sent are lost.

### QuickBooks: subcategories export through their parent's accounts (2026-10-14)

A budget subcategory with no QuickBooks account or mapping of its own used to
refuse the export ("'Diesel' has no account"). It now posts to its nearest
ancestor's accounts, and **Finance › QuickBooks Export** shows **From …** beside
them. Check the Budget categories table after upgrading: a subcategory that
should post somewhere other than its parent needs its own account or mapping.
Nothing in the database changes. The export can now be run from that page, and
its download is named `quickbooks-journal_<first day>_<last day>.csv` instead
of `finance_export.csv`.

### The maintenance commands now run in production images (2026-10-12)

Commands this guide and `docs/KEY_ROTATION.md` tell you to run —
`relocate_uploads.py`, `encrypt_uploads.py`, `rotate_encryption_key.py` and the
rest of `backend/scripts/` — answered `can't open file '/app/scripts/...'` on
every production install: the production image never contained `scripts/`.
It does from this release; rebuild to pick it up. `seed_test_users.py` is
deliberately left out of production images.

The container name in these commands is the standard compose file's
`intranet-backend`. **On Unraid it is `logbook-backend`**
(`unraid/UNRAID-INSTALLATION.md`, "Running maintenance commands").

### Editing a colleague's profile needs `members.manage` (2026-10-13)

`PATCH /users/{id}/profile` and `PATCH /users/{id}/contact-info` now refuse
(403) anyone editing a colleague who holds `users.edit` without
`members.manage`. Members still edit their own records. Before this, a
`users.edit` holder could make those writes through the API even though the
profile page already showed them no edit forms.

**No default position loses anything.** The five seeded positions that carry
`users.edit` (Fire Chief, Deputy Chief, Assistant Chief, President, Membership
Coordinator) all hold `members.manage` too. Only a **custom** position built
with `users.edit` and without `members.manage` is affected; if someone in it
must keep editing colleagues' profiles, grant that position `members.manage` in
**Role Management** (`/settings/roles`). `users.edit` still opens everything
else it did, such as a member's consent record.

### Public-portal access-log rows older than 90 days are deleted (2026-10-12)

A new daily scheduled task, `prune_public_portal_access_log`, deletes rows in
`public_portal_access_log` older than 90 days — successful requests and refused
ones alike, including the rows that carry no organization. Nothing pruned the
table before, so **the first run after the upgrade deletes every row older
than 90 days at once**, in batches of 1,000 with a commit after each. If you
need that history (for an investigation, or an export kept outside the
application), copy it out before upgrading.

What a department will notice: the public portal's **Access Logs** tab lists
only the last 90 days, and the Usage Statistics screen's average response
time, which averaged every row ever kept, now averages the last 90 days. The
other all-time figures in the usage-statistics API response —
`total_requests`, `unique_ips` and `flagged_requests`, which the screen does
not display — cover the last 90 days too. The anomaly detector (the last few
minutes) and the request-count tiles (at most 30 days) look back far less than
90 days and are unchanged.

### A failed equipment-check item needs a note on the server too (2026-10-12)

The server now refuses, with a 400, an equipment check that marks an item
**Fail** or **Out of service** without a note, unless a count, a reading or a
past expiry date already explains it — the rule the check form has enforced
since 2026-10-04. Nothing changes for anyone using the form. The one case to
know about: a check saved for offline sending on a device that has not
reloaded the app since before 2026-10-04, holding such an item, is refused when
it finally sends, and the offline queue gives up on it after its retries. If
crews may have such checks waiting, have them open the app online **before**
upgrading so the queue sends them while the old rule still applies.

### Facility folders open to every facilities role, and some files move (2026-10-11)

The upgrade (migration `65128d5ccd50`) gives the Facility Files root, each
facility's folder, and its Photos, Maintenance Records and Inspection Reports
sub-folders to anyone with any facilities access — `facilities.view` upwards —
where before they needed `facilities.view_sensitive`, `.edit` or `.manage`.
Blueprints & Permits, Insurance & Leases and Capital Projects stay restricted.

So that nothing restricted until now becomes readable as a side effect, files
that sat loose in a facility's folder (or in Facility Files itself) are moved
into restricted folders — a new **Facility Documents** sub-folder per
facility, and a **Restricted Facility Files** folder under the root where no
facility can be identified — and files a facility photo points to move into
Photos. Folders a department created inside the tree are given the restricted
tier. Every move and restamp is recorded, and a downgrade reverses them.

After upgrading, look through **Photos**, **Maintenance Records** and
**Inspection Reports**: anything filed there by hand is now readable by every
facilities role.

### A setup-wizard session ends 24 hours after it began (2026-10-11)

Only matters to an installation whose setup wizard is still open. An
onboarding session used to live as long as it kept being used; it now ends 24
hours after it was issued, however active. A setup left open across the
upgrade for longer than that gets "Your onboarding session reached its
24-hour limit" on its next step: refresh the page and a new session picks up
the saved answers, as after a 30-minute idle lapse. Signed-in members'
sessions are not affected.

### Fundraising campaigns can be restricted funds that payments spend (2026-10-13)

Migration `3decd3ff6ce5` adds `is_restricted` and `restriction_purpose` to
fundraising campaigns and a nullable `fund_campaign_id` to purchase requests,
check requests and expense line items. Nothing is backfilled: every campaign
starts unrestricted and no payment is charged to a fund, so no approval
changes until a department marks a campaign restricted and charges it.

- **The new setting `finance.fund_overspend_mode` defaults to `warn`**, not
  `off`: a payment charged to a fund for more than it has left is flagged and
  can still be approved. `block` refuses the approval with a 409; `off` checks
  nothing. It only ever applies to payments someone has charged to a fund.
- **The request forms read the new `GET /finance/funds`**,
  open to `finance.request`. It lists the restricted funds' names, purposes
  and what each has left — figures a department may already publish on a
  campaign page.
- **Downgrading** drops the columns: which campaigns were restricted and which
  payments were charged to them are lost.

### Expenses can be classified as program, management & general or fundraising (2026-10-13)

Migration `390fa30d0200` adds a nullable `functional_class` to budget
categories, purchase requests, check requests and expense line items. Nothing
is backfilled and nothing changes until a department classifies its
categories: **Finance › Reports › Functional expenses** lists every payment as
unclassified until then. Downgrading drops the columns and every
classification set.

### Expense reports can enforce a deadline for claiming expenses (2026-10-12)

Migration `afaca8c1f812` adds `submitted_at`, `late_acknowledged_by` and
`late_acknowledged_at` to expense reports and `substantiated_late` to expense
line items. Nothing is backfilled.

- **Nothing changes until you turn it on.** The new organization settings
  `finance.substantiation_mode` (`off` by default, `warn` or `block`) and
  `finance.substantiation_days` (1–60, default 60) are set by a member with
  `settings.manage` on **Finance > Settings > Approval Chains**. Under `warn` a
  report with a line older than the deadline still submits, but every approval
  of it must confirm the late lines (`acknowledgeLateSubstantiation` on the
  approve endpoints, `acknowledge_late_substantiation` on the emailed-token
  endpoint; 400 without it). Under `block` it cannot be submitted.
- **Reports submitted before this upgrade are never graded**, whatever the
  setting: when they were submitted was not recorded.
- **`GET /finance/settings` now answers `finance.request`**, so the expense form
  can warn a member about a late date. It returns only the department's finance
  rules.
- **A receipt's download name now carries the date the expense was incurred**,
  as written. It used the day before in time zones west of UTC.
- **Downgrading** drops the columns. Which lines were late, and who confirmed
  them, are lost; a report held for that confirmation stays waiting for
  approval, and the previous version lets any approver approve it.

### Program requirements with a due-after-enrollment setting start sending reminders (2026-10-12)

A program requirement's **due after enrollment (days)** setting was stored —
by cloning a program or importing one — but nothing read it. It now does, for
every enrollment already running: the requirement is due that many days after
the member enrolled, members are emailed on the program's reminder schedule,
and a member whose date has **already passed** is sent **one** overdue notice
on the first daily `program_requirement_deadlines` run after the upgrade (not a
replay of every earlier reminder). Programs whose requirements never had the
setting see no change.

The same applies to a requirement's completion message: it is emailed from now
on when a member completes the requirement. Completions from before the upgrade
are marked as already announced by the migration, so nobody receives a message
for training they finished earlier.

To see which requirements are affected before upgrading, check the
`program_requirements` rows with `custom_deadline_days` or
`notification_message` set; an officer can clear either on the program's
**Edit requirement** modal.

### A department runs one practical-skills system (2026-10-12)

Training had two ways to record practical skills: **Skills Testing** (station
sheets, scored by an examiner and validated by an officer) and **shift-report
sign-offs** (skills a shift officer ticks as demonstrated, which raise the
member's competency). A department now runs one of them, chosen under
**Training Administration → Settings & Data → Practical Skills**, and the
other's screens are hidden from the hub, both navigation bars, My Training,
the shift report form and the command palette.

What the upgrade picks for each department:

- **Sign-offs and no skills tests ever run** → shift-report sign-offs. Nothing
  it uses disappears.
- **Everyone else** → Skills Testing. This includes a department that used
  both: its shift report form loses the skills list, and approving a shift
  report no longer records sign-offs or raises competency.

Nothing is deleted. Past sign-offs, competency levels and skills-test results
stay on file, and switching the setting back shows them again. If a department
used both, check its choice after the upgrade.

Migration `bde76b481a16` adds `training_module_configs.practical_skills_method`.
Downgrading drops the column and with it only the choice.

### Each document's file gets its own folder on disk (2026-10-11)

Documents uploaded from this release on — through the Documents page, and the
apparatus and finance screens that store documents — are written to
`/app/uploads/<organization_id>/documents/<document_id>/`, like every other
kind of upload, instead of flat in `…/documents/`. Nothing changes for anyone
using the app, and files already stored keep downloading where they are.

To tidy the ones already stored flat, run the relocation command; its dry run
now lists them alongside any legacy files, and `--apply`, `--rollback` and
`--finalize` treat them the same way:

```bash
docker exec -it intranet-backend python scripts/relocate_uploads.py
```

### Documents with no folder are filed into General Documents (2026-10-11)

The upgrade moves every document that had no folder into its department's
**General Documents** folder (creating that folder if the department never
had one). Who can open each one does not change — General Documents is open
to everyone who could see the document before — but its folder now governs
it. From now on:

- An upload with no folder chosen goes to General Documents; the upload form
  says so.
- Moving a document "out of its folder" moves it to General Documents, and
  needs write access there like any other move. A document can no longer be
  taken out of a restricted folder into a place the whole department can read.

The migration is reversible: a downgrade returns each moved document to no
folder unless somebody has filed it elsewhere since.

### Pre-shift work is on by default, and the Compliance box gains a question (2026-10-11)

- **Pre-shift work.** Migration `46c55e6a3330` adds `shift_pre_work_sessions`;
  nothing existing is touched. The department setting
  `scheduling.pre_shift_work_enabled` is **on** unless an organization has set it,
  so members scanning a vehicle before check-in opens are offered "Doing pre-shift
  work?" the moment you upgrade. Time counts only once a shift officer or
  `scheduling.manage` approves it, and it adds hours, never shifts. To keep the
  old behaviour, turn off **Allow pre-shift work** in Shift Settings.
- **Shift history import.** Migrations `c6c4ffcfdfb3` and `376ec2fef6d3` add the
  draft, row and remembered-decision tables. Additive; the feature is reached from
  Administration → Scheduling and needs `scheduling.manage`. A committed import is
  final and writes finalized shifts that count toward hours and compliance.
- **Suggestion intake questions.** Migration `778c3de73086` adds three nullable
  columns (no backfill). `4b7e1f0c9a2d` then gives each Compliance box that is
  still an unedited seed a required "What kind of concern is this?" question; an
  edited box is left alone, and its downgrade removes only an untouched copy.

### Facility files upload in one step (2026-10-16)

Nothing here stops the stack from starting, and there is no migration. The
facility Files section now uploads through two new endpoints:

- `POST /facilities/{facility_id}/photos/upload`: an image, with an optional
  `caption`.
- `POST /facilities/{facility_id}/documents/upload`: any document type the
  Documents library accepts, with an optional `document_type` (default
  `facility_record`) and `description`.

Both take `facilities.create`, `facilities.edit` or `facilities.manage`, and
no Documents permission. Before this, a facilities manager without
`documents.manage` was refused. The file is stored straight into the
facility's Photos or Facility Documents folder.

The old two-step path still works: `POST /documents/upload`, then
`POST /facilities/photos` or `POST /facilities/documents`.

### Full administrators get a weekly email of admin-only folders (2026-10-16)

Nothing here stops the stack from starting, and there is no migration. A new
scheduled task, `admin_only_folder_digest`, checks daily and emails each
department's active full administrators at most once a week, while any folder
is on the Documents page's list of folders only they can open. Each email
lists every such folder.

- **External cron:** if you run scheduled tasks from cron rather than the
  backend's own loop, add
  `25 7 * * * curl -s -X POST http://localhost:3001/api/v1/scheduled/run-task?task=admin_only_folder_digest`.
- **Opting out:** it is the optional "Document folder access" email. A full
  administrator can turn it off under their email settings, and a department
  can make it required on the Member Emails & Texts page.
- When it was last sent is stored in the organization's settings, under
  `documents.admin_only_digest_last_sent`.

### Folders that lose everyone but administrators are listed (2026-10-15)

Nothing here stops the stack from starting. Migration `c903fc771081` adds two
nullable columns to `document_folders`, `admin_only_confirmed_at` and
`admin_only_confirmed_by`, with no backfill. A folder can come to open to full
administrators alone without being saved, for example when the last member
holding its position leaves it. Full administrators now see those folders
listed on the Documents page, each with **Change access** and **Keep for
administrators only**.

- **Folders confirmed before this upgrade are listed once.** The save-time
  question from 2026-10-14 recorded nothing, so a folder confirmed then
  appears on the list and needs **Keep for administrators only** a second
  time.
- **Probationary members now count** as members who open a folder, for this
  list and for the save-time question. Sign-in already treats them as active,
  and before this change a folder only probationary members could open was
  reported as administrators-only.
- **API:** `GET /documents/folders/admin-only` returns the list, and is empty
  for anyone but a full administrator.
  `POST /documents/folders/{id}/confirm-admin-only` records the confirmation.
- **A confirmation lapses when the folder regains an audience.** Reading the
  list clears it, so `GET /documents/folders/admin-only` can write: it clears
  the confirmation on any folder someone besides administrators can open
  again.
- **Downgrade** drops both columns, so the list shows every confirmed folder
  again after the next upgrade.

### A folder only administrators could open is confirmed first (2026-10-14)

Nothing here stops the stack from starting. Some folder saves now ask first:

- creating a folder;
- changing who can open it;
- moving it.

The save is refused with `LB-DOC-001` (400) when no active member except a
full administrator could open the folder afterwards. The Documents dialogs ask
for confirmation and save again with `confirm_admin_only: true`. A script
calling `POST` / `PATCH /documents/folders` must send that flag to create such
a folder on purpose. There is no migration.

### Folders name positions by id; deleting a position can be refused (2026-10-13)

Nothing here stops the stack from starting. Migration `5b2e9c7d4a18` rewrites
each document folder's position list from slugs to position ids. It does this
within each folder's own department.

- A slug that matches no position (one deleted earlier) is kept as it is. It
  still opens the folder to nobody, as before. The Manage folder dialog removes
  it, and says so, the next time the folder is opened.
- `allowed_roles` in the `/documents/folders` API now carries position ids.
  `GET /documents/folders/role-options` returns each position's `id` alongside
  its slug and name. A script that wrote slugs there must send ids instead;
  a slug is refused as an unknown position.
- **Deleting a position is refused (400) while it is the only position that
  opens a document folder.** The message names the folders. Change who can
  open them, then delete the position. Otherwise, the deleted position is taken
  out of every folder that lists it, and the folders are named in the audit
  log.

Rollback: `cd backend && alembic downgrade 4d8807bdd737` maps ids back to slugs.

### Folder access can be set by position and permission; some saves are refused (2026-10-12)

Nothing here stops the stack from starting. The Documents folder dialogs, and
`POST` / `PATCH /documents/folders`, now accept `required_permissions` on a
custom folder. They refuse (400) a few saves that used to succeed silently:

- a position that is not one of the department's;
- positions together with leadership-only, or on a personal folder, where
  they were stored but never applied;
- a change to a built-in folder's module rights;
- settings that would shut the person saving them out of the folder (a full
  administrator is exempt).

A folder already stored as leadership-only with positions keeps working as
before. Its next access edit must clear the positions or choose
Organization; the Manage folder dialog does that on its own.

### Stored files are encrypted; confirm the key is kept safe (2026-10-09)

Phase 4 of the file-storage hardening (`docs/FILE_STORAGE_HARDENING.md`).
Nothing here stops the stack from starting. Every file uploaded from now on
is encrypted with a key derived from `ENCRYPTION_KEY` and `ENCRYPTION_SALT`,
which compose already refuses to start without. Migration `7e1a3c94d2b6`
adds one table, `encryption_key_custody`. Three things to do:

1. **Store the key somewhere other than the server and its backups**, then
   confirm it. Administrators (`settings.manage`) see a red notice with a
   **Confirm the key is stored safely** button until somebody does. Without
   the key, neither the database's encrypted fields nor any uploaded file
   can be recovered from a backup. With the key kept beside the backups,
   anyone holding a backup can read them.
2. **Encrypt the files already on disk.** They keep working as they are, and
   administrators see a "not yet encrypted" notice until this is done:

   ```bash
   docker exec -it intranet-backend python scripts/encrypt_uploads.py            # dry run
   docker exec -it intranet-backend python scripts/encrypt_uploads.py --apply    # encrypt; originals kept
   ```

   `--apply` ends by printing the exact `--finalize` and `--rollback`
   commands for its run, with the manifest's real path filled in, for
   example:

   ```bash
   docker exec -it intranet-backend python scripts/encrypt_uploads.py \
       --finalize /app/uploads/.encryption/encryption-20261013T224204Z.json     # delete the originals
   ```

   Paste the printed path rather than typing a placeholder: a name written as
   `encryption-<stamp>.json` is read by the shell as a redirect and fails
   with `stamp: No such file or directory` before the script starts.
   `--rollback` with the same path undoes an `--apply` until it is finalized.
   The originals sit beside each file as `.<name>.plaintext` until finalize,
   and the backup sidecar archives them, so finalize once you have checked a
   few downloads. The notice clears as soon as a finalize leaves nothing
   unencrypted.

   On Unraid the backend container is `logbook-backend`, not
   `intranet-backend`; substitute it in every command above.

3. **Treat older `uploads.tar.gz` archives as plaintext.** They were made
   before encryption.

**A setup still in progress** when you upgrade gains a required Encryption Key
step. Its last page reports "Required step 'key_custody' has not been
completed" until the administrator visits `/onboarding/encryption-key`.

**Do not downgrade the code past this change** once files have been uploaded:
earlier releases serve an encrypted file's raw bytes. The database part does
roll back: `cd backend && alembic downgrade c6c4ffcfdfb3` drops
`encryption_key_custody`, and the notice returns after a re-upgrade.

### Large finance requests can require two approvers (2026-10-11)

Migration `3c9c5025a380` adds `first_approved_by` and `first_approved_at` to
purchase requests, check requests and expense reports. Nothing is backfilled.

- **Nothing changes until you turn it on.** The new organization setting
  `finance.dual_approval_threshold` is off by default. A member with
  `settings.manage` sets it on **Finance > Settings > Approval Chains**; at or
  above that amount, a request waits after its first approval until a
  second, different person approves it.
- **The manual approve and deny actions now also act on a request held for its
  second approver**, even though it has approval steps. A request whose chain
  is still running is refused (409) as before.
- **The detail panel's approve message now reads "Approval recorded"** rather
  than "Request approved", since an approval may be the first of two.
- **Downgrading** drops the columns. A request held for its second approver at
  that point stays waiting for approval, and the previous version lets any
  approver approve it alone.

### QuickBooks exports send each payment once, and reverse voided checks (2026-10-11)

Migration `3f3bd6f3c7e4` records which payments an export has carried.

- **Payments an earlier export already carried are left out** of later
  exports. The upgrade marks what your past successful exports carried (every
  payment in an export's date range made before that export ran), so the first
  export afterwards sends only what is new. To send a period again, pass
  `includeExported: true`. Partial or failed exports mark nothing.
- **A check voided after it was exported now gets a reversing entry**
  (`CK-…-V`) in the next export covering the day it was voided. Before this
  change a voided check stayed in QuickBooks as an expense. The upgrade dates
  checks already voided from their last change, and a check the backfill finds
  was exported before it was voided gets its reversal in the next export
  covering that date. **Review voided checks in QuickBooks before your next
  export:** if you already reversed or deleted one there by hand, delete the
  `CK-…-V` entry after importing, or it will be reversed twice.
- **A second export while one is still being prepared is refused** (409).

### QuickBooks exports follow Intuit's import limits (2026-10-09)

- **An export that would reach 1,000 rows is refused** (400), since QuickBooks
  Online does not import a file that long. That is about 499 transactions;
  export a shorter period. The limit was 10,000 transactions, which produced
  files QuickBooks rejected.
- **Accounts Payable and Accounts Receivable are refused** as a category's
  QuickBooks account or a mapping's account or paid-from account, because the
  import needs a vendor or customer on those lines. A mapping already saved
  with one shows **Payable/receivable account** on **Finance › QuickBooks
  Export**, and an export using it is refused until it is changed to the bank
  or card account the money is paid from.

### Budget amendments wait for a second officer; adopted amounts change only by amendment (2026-10-09)

Migration `0a55dae43a0a` adds a status and the confirmer's details to
`budget_amendments`. Every amendment already recorded is marked **confirmed**,
so no budget moves on upgrade. Downgrading deletes pending and rejected
amendments — which never moved a budget — before dropping the columns.

- **A new amendment, or a reversal, no longer changes the budget when it is
  entered.** It is saved _Pending confirmation_ and moves the line's budget
  only when someone holding `finance.budget_review` or `finance.manage`, other
  than whoever entered it, clicks **Confirm** on the line's page.
- **Grant `finance.budget_review` to the second officer** (the President, for
  example) if only one member holds `finance.manage`. Without a second
  holder, amendments stay pending.
- **A closing year cannot be locked while an amendment is pending.** Confirm
  or reject each one first; the lock dialog lists them.
- **A line's amount can no longer be edited directly once the budget goes
  before the board** — board review, adopted, active and closing years — and a
  new line in such a year starts at zero. Use an amendment. Owner, station and
  notes stay editable. Scripts or integrations calling
  `PUT /finance/budgets/{id}` with a changed `amountBudgeted` on such a line now
  get 400.

### Expense reports need a receipt on every line (2026-10-09)

Builds on the uploaded receipts below (migration `c0bf0b155719`); no
migration of its own.

- **Submitting an expense report now refuses (400)** until every line has an
  uploaded receipt. Members attach them on the report's page after saving it.
  Drafts saved before the upgrade need receipts before they are submitted;
  reports already submitted, approved or paid are unaffected.
- **Approvers can now open the reports they decide on.** An approver without
  `finance.manage` was linked from the approvals queue to a report that
  answered 404; the report and its receipts now open for the people its chain
  names (and for any `finance.approve` holder on a report no chain applies
  to). Other members' reports stay hidden as before.
- **A closing year takes no new receipts from members**, and a locked year
  none at all; the finance office can still attach receipts in a closing year
  for what it is settling.

### Adopting, starting and closing a fiscal year are separate steps (2026-10-09)

The year-end close is now a period the Treasurer begins, and the budget's
adoption no longer starts the year. Migration `af92f1496c43`. This supersedes
the activate behaviour described in the next entry:

- **Adoption has its own endpoint.** `POST /finance/fiscal-years/{id}/adopt`
  takes the board's vote (`{"adoptedOn", "adoptionReference",
"adoptionNotes"?}`) on a draft in board review and moves it to a new
  `adopted` stage. The year stays a draft; nobody is emailed yet.
- **`POST /finance/fiscal-years/{id}/activate` takes no body.** On a draft it
  now refuses (400) unless the year was adopted and the department's today is
  on or after its start date; starting it emails the line owners. A client
  still sending the adoption body to `activate` gets that refusal — send it to
  `adopt` first.
- **Starting a year no longer closes the active one.** It is refused while
  another year is active: `POST /finance/fiscal-years/{id}/begin-close` on the
  current year first. A year in its close can be reopened with `activate`.
- **A closing year takes nothing new.** Purchase requests, expense reports and
  check requests can no longer be created, edited, given line items or
  submitted against a closed year (400). Approving, paying, issuing, voiding
  and cancelling what is already in it still work, as do budget amendments. A
  **locked** year refuses all of those.
- **`POST /finance/fiscal-years/{id}/lock` needs a body and a clear year:**
  `{"notes": "..."}` (the reconciliation sign-off, required), only from a year
  in its close, and refused (400) while any request is still submitted or
  approved-but-unpaid — `GET /finance/fiscal-years/{id}/open-items` lists them.
  Locking an active year directly is no longer possible.
- **Years closed before the upgrade but never locked** — the ones a newer year
  replaced — now show as **Closing** and take no new requests. Lock them from
  _Finance › Settings_ once their open items are cleared, or reopen one if it
  was closed by mistake. They have no close date recorded, and years locked
  before the upgrade have no sign-off; none is invented.
- **Downgrading** drops the close date and sign-off columns and returns any
  adopted draft to board review (its adoption record stays).

### Prospective members: Auto-Purge now deletes — the clock starts at this upgrade (2026-10-09)

The pipeline **Auto-Purge** setting (Pipeline Settings → inactivity) used to be
stored and never read. It is now in effect: a daily task
(`membership_auto_purge`) permanently deletes, with their uploaded documents,
the **inactive** applications in each pipeline that has Auto-Purge on, once
they have been inactive for the configured number of days (30–1095; a value
outside that range is treated as the nearest bound, and an unreadable one
skips the pipeline). Each run writes a `membership_pipeline.prospects_purged`
audit event marked `trigger: auto_purge`, with the pipeline, the threshold and
the purged ids. Seven days before an application is purged, the department's
prospect coordinators (the withdrawal notice's recipients) get one email per
run listing the applications due and their deletion dates; each application is
warned once per inactive spell, and a failed send is retried on the next run.

**Nothing already inactive is deleted straight away.** Migration
`feecd81eef2d` adds `prospective_members.inactive_since` and sets it to the
time the migration runs for every application inactive at that moment — not
to the date it actually went inactive. So an application that has sat
inactive for years in a pipeline with Auto-Purge switched on is purged only
after a full grace period has passed **after the upgrade**. The **Deactivated**
date shown on the application is unchanged. An application with no
`inactive_since` is never auto-purged.

If a pipeline had Auto-Purge switched on without anyone expecting it to act,
review it during that grace period: turn it off, or reactivate the
applications you want to keep. Reactivating an application stops its clock;
if it goes inactive again, the clock starts afresh.

### Document folders open to module rights; who sees what changes (2026-10-09)

Phase 3 of the file-storage hardening (`docs/FILE_STORAGE_HARDENING.md`).
Nothing here stops the stack from starting, but people will find folders
appear and disappear, so tell the department before you upgrade.

**Only a full administrator (`*`) still sees every folder.** Holding
`documents.manage` or `members.manage` no longer opens everything. Browsing
Documents still needs `documents.view`; on top of that, a folder now asks for
its module's rights. Computed from the seeded positions alone — a member who
also holds the **Member** position (every member does, by default) keeps
`training.view` and `events.view` from it:

| Folder                              | Opens to (any one)                                     | Changes, seeded positions on their own                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apparatus Files                     | `apparatus.view`, `apparatus.edit`, `apparatus.manage` | Gained by lieutenant, engineer and training officer. Lost by treasurer, historian, compliance officer and assistant secretary. The apparatus officer and quartermaster have no `documents.view`; they reach vehicle files on the apparatus screens, which now upload and open them |
| Training Materials                  | `training.view`, `training.manage`                     | Lost by treasurer, board of directors, communications officer, historian, fundraising chair and assistant secretary, unless they also hold Member                                                                                                                                  |
| Event Attachments                   | `events.view`, `events.edit`, `events.manage`          | Lost by treasurer and board of directors, unless they also hold Member                                                                                                                                                                                                             |
| Member Separations                  | `members.manage`                                       | Lost by treasurer, historian, safety officer and compliance officer                                                                                                                                                                                                                |
| Finance (new), with Receipts        | `finance.view`, `finance.manage`, `finance.approve`    | Opens to the treasurer. A member opens their own receipt from the purchase request or expense report, not from Documents                                                                                                                                                           |
| A member's personal folder          | that member                                            | Lost by captains, chiefs, president, vice president, secretaries, membership coordinator and every other `members.manage` or `documents.manage` holder                                                                                                                             |
| A custom "leadership only" folder   | `documents.manage`                                     | Lost by `members.manage` holders without `documents.manage`                                                                                                                                                                                                                        |
| A custom folder restricted to roles | holders of those roles                                 | `documents.manage` no longer passes the role check                                                                                                                                                                                                                                 |

Changing what is in a module folder (upload, move, rename, delete through
Documents) still needs `documents.manage` **and** a non-view right from that
folder's list. Facility folders are unchanged.

**Apparatus files and finance receipts are uploaded, not typed:**

- `POST /apparatus/{id}/photos` and `/documents` no longer accept a URL in
  `file_path`; it must be `document:<id>` of a stored document, or use the new
  `.../photos/upload` and `.../documents/upload`. Rows already on file keep
  their link; responses now carry `fileUrl`, which is the link only if it is
  HTTP(S). A stored `javascript:` or other value is no longer handed to the
  page.
- `receipt_url` on purchase requests and expense lines must be an HTTP(S)
  URL; anything else is a 422. Existing values that are not are withheld from
  responses, and left in the database untouched.

**Migrations.** `b38df38d849b` stamps the rights onto each department's
existing system folders, `6c25b7d68965` adds `document_id` to apparatus
photos and documents, `c0bf0b155719` adds `receipt_document_id` to purchase
requests and expense lines. All three run on `alembic upgrade head` and are
reversible: `alembic downgrade 5c8be05f2f0f`, then redeploy the previous
image. Downgrading closes the Finance folder to leadership-only (the earlier
code has no finance gate) and drops the receipt and apparatus links; the
uploaded files remain in Documents.

### A draft fiscal year is adopted through board review, not activated directly (2026-10-09)

Next year's budget now passes through stages — taking requests, leadership
review, board review — and activating a **draft** year is its adoption:

- **`POST /finance/fiscal-years/{id}/activate` on a draft now refuses (400)**
  unless the year is in board review and the body records the board's vote:
  `{"adoptedOn": "YYYY-MM-DD", "adoptionReference": "..."}`. The **Activate**
  button on a draft is replaced by stage buttons and **Record adoption**.
  Re-activating a year that is not a draft is unchanged.
- **Lock** now refuses a draft year.
- **Existing draft years** are set to the taking-requests stage by migration
  `5c8be05f2f0f`; nothing about them changes until the Treasurer moves them.
  Years activated before the upgrade have no adoption record, and none is
  invented. The downgrade drops the new columns and the stages, adoption
  records and leadership changes in them; amounts already written into lines
  stay.
- **Grant `finance.budget_review`** to the positions that sit in leadership
  review (typically the President and the Chief) in **Role Management**
  (`/settings/roles`).
  It is seeded to no position, so until it is granted nobody can change amounts
  in leadership review.

### Every upload is malware-scanned, and the scanner starts with the stack (2026-10-08)

Phase 2 of the file-storage hardening (`docs/FILE_STORAGE_HARDENING.md`).

- **A ClamAV container now starts with everything else.** `docker compose up
-d` pulls `clamav/clamav-debian:1.4.3` (multi-arch — ARM hosts included) and
  `CLAMAV_ENABLED` now defaults to `true`. **Budget roughly 1.5–3 GB of extra
  RAM.** On first start clamd spends a few minutes downloading signatures;
  until it is healthy, **uploads are refused** with a retryable 503
  (`LB-UPLD-005`). The rest of the application works meanwhile.
- **If the scanner is not running, uploads are refused** — by design (fail
  closed). That bites a deployment built from its own compose file or run with
  `--scale clamav=0`: add the `clamav` service, or point `CLAMAV_HOST` at a
  clamd you run, with `StreamMaxLength` of at least 60M.
- **A `.env` that already says `CLAMAV_ENABLED=false` keeps scanning off** —
  the upgrade does not override it. Files are then accepted unscanned, and you
  will see a `WARNING: CLAMAV_ENABLED is false` line in the startup log and in
  `python -m app.preflight`, and every administrator with `settings.manage`
  sees a red notice in the app until it is turned back on.
- **Small hosts.** The `minimal` profile's floor is now about 3 GB: ClamAV is
  required on every profile, and on a 1–2 GB host it is killed for memory,
  after which uploads are refused. The installer warns below 3 GB.
- **Scanning now covers every upload**, not just self-reported certificates:
  documents, all attachments, applicant files, email-template attachments,
  suggestion screenshots, member photos, logos, storefront and equipment-check
  photos, and every CSV import. Files already stored are not rescanned
  (until the 2026-11-03 release, which scans them once — see "Files stored
  before malware scanning are scanned now" above).
- **New uploads use a new folder layout**:
  `/app/uploads/<organization_id>/<area>/<record_id>/<uuid><ext>`. Existing
  files keep working where they are. To move them, run (dry run first — it
  changes nothing without `--apply`):

  ```bash
  docker exec -it intranet-backend python scripts/relocate_uploads.py
  docker exec -it intranet-backend python scripts/relocate_uploads.py --apply
  # check the app, then delete the old copies:
  docker exec -it intranet-backend python scripts/relocate_uploads.py \
      --finalize /app/uploads/.relocation/relocation-20261013T224204Z.json
  ```

  Use the path the `--apply` run printed under `"manifest"`; the name above
  is an example. Do not type a `<stamp>` placeholder, which the shell reads as
  a redirect. `--apply` copies and checksum-verifies every file and keeps the
  originals; `--rollback` with the same path undoes it until you finalize.
  Disk use doubles for the moved files until `--finalize`. On Unraid the
  container is `logbook-backend`.

- **Downloads have descriptive names**, built from the record:
  `2026-10-08_Smith-John_EMT-Recertification.pdf` for a training certificate
  (member name, last name first), the event date and title for an event
  attachment, the date and name for a document. Emailed template attachments
  reach recipients under the name they were uploaded with, not a UUID.
- **Smaller behaviour changes:** an email-template attachment that is too large
  is now refused with 400 rather than 413, like every other upload; a training
  history CSV that is not UTF-8 is decoded as Latin-1 as intended instead of
  being reported as "exceeds the 10MB limit".

### Uploaded files: tighter access, and email attachments move onto the uploads volume (2026-10-08)

Phase 1 of the file-storage hardening (`docs/FILE_STORAGE_HARDENING.md`).

- **Email-template attachments now persist.** They were written to
  `/app/storage/email_attachments`, which no compose file mounts, so every
  container rebuild lost them and backups never included them. New uploads go
  to `/app/uploads/email-attachments/<org_id>/`, and migration `2be075025403`
  moves the files that still exist (copy, checksum, rename, then remove the
  original; safe to re-run). **Attachments already lost to an earlier rebuild
  cannot be recovered** — they still list on the template but are skipped when
  the email is sent, exactly as before. Re-upload them. A file the migration
  cannot move is logged (`Email attachment relocation …`) and stays sendable
  from its old location.
- **Event attachments need `events.view`** to list or download (or
  `events.manage`), and a draft event's attachments are visible to organizers
  only. Every seeded rank carries `events.view`, so only a member with a
  custom position and no rank can lose access.
- **Equipment-check photos** can only be added by the member who performed
  the check, or by holders of `inventory.check_manage`.
- **Training-record, self-reported certificate, applicant and document files**
  are now served and deleted only from inside their own organization's
  directory. Nothing moves; every file the application wrote is already there.
- **Event and email-template uploads** whose extension disagrees with the
  file's contents (a PDF named `.png`) are refused, and the stored type is the
  detected one rather than the browser's claim.

The migration's downgrade moves relocated email attachments back to the old,
unpersisted path.

### A locked fiscal year's budget amounts are frozen (2026-10-08)

`PUT /finance/budgets/{id}` that **changes** `amountBudgeted` on a line in a
**locked** fiscal year is now refused with 400 "This fiscal year is locked.
Budget amounts can no longer be changed or amended." It used to succeed, though
the training guide already called a locked year read-only. Notes, station and
owner still save, as does a request that sends the unchanged amount. An
integration that adjusts locked-year amounts through the API will start getting
the 400.

The same upgrade adds **budget amendments** — logged increases to a line, with
who approved them and when (Finance › Budgets › a line › **Add amendment**).
Migration `ca564ba5a9ad` creates the `budget_amendments` table on an
installation that has a `budgets` table; one that does not yet gets it from
`create_all` with the rest of the finance tables. Existing lines are untouched
and report their current amount as their original until amended.

### The QuickBooks export is a journal-entry import, and needs accounts first (2026-10-08)

`POST /finance/export/transactions` now produces a file QuickBooks Online's
**Journal Entries** import accepts. Before this, every row had an empty
Account and a debit with no matching credit, so QuickBooks rejected the file.

- **New columns:** `Journal No, Journal Date, Memo, Account Name, Debits,
Credits, Description`. Each transaction is two lines (two per expense line on
  an expense report) under one Journal No: a debit to the category's account
  and a credit to the account it was paid from. Update anything that reads the
  old `Date, Type, Num, Name, Memo, Account, Debit, Credit` header.
- **Journal No is the request number** (`PR-…`, `CK-…`, `ER-…`). A check's
  number moves into Description.
- **The export now refuses** (HTTP 400, naming what to fix) when any
  transaction in the range has no budget line, or its budget category has no
  QuickBooks account, or no **offset account**. The account comes from the
  category's `qb_account_name`, or else from the export mapping whose
  `internal_category` matches the category name. The offset account comes only
  from that mapping's new `qbOffsetAccountName` field. Nothing is backfilled,
  so **existing installations must set offset accounts before their next
  export**, on **Finance › QuickBooks Export** (`/finance/settings/quickbooks`,
  added 2026-10-09), which lists each budget category and what it is missing.
- A migration adds the nullable `finance_export_mappings.qb_offset_account_name`
  column. Its downgrade drops the column and the values stored in it.

### Training provider imports credit members automatically (2026-10-08)

A **Target Solutions** sync or report upload now credits matched members as it
stages them; completions that match nobody wait under **Imports**. Vector
Solutions, Lexipol, iAmResponding and Custom API keep the officer's review step
until each is reviewed (the list is `AUTO_CREDIT_PROVIDERS` in
`external_training_service.py`). The Import and Bulk Import buttons now honour
the category and credit hours the officer chose.

Five migrations land after head `8c4f2a6e1d93`, ending at `7db20aa49329`:

- `9bb4af123ebc` makes `(provider_id, external_record_id)` unique on staged
  imports. Existing duplicates are settled first and **nothing is deleted**: the
  imported row (else the earliest) is kept; others get `#dup:<id>` on their
  record id and, if never imported, status `duplicate`. The downgrade restores
  them exactly.
- `6cf89b44dc08` adds the `policy_acknowledgment` training type.
- `95dbdfb6591d` creates `external_course_mappings`, seeded with unmapped rows;
  nobody is emailed and nothing is mapped until an officer does it. Downgrading
  loses the mappings.
- `26ca07c56d0f` adds `voided_at`, `voided_by`, `void_reason` to training records.

**Check after upgrading:** the HIPAA, Bloodborne Pathogens and Hazmat requirement
templates now create **Courses** requirements. Existing requirements are not
rewritten; an hours requirement with one of those codes and no category or course
scope shows a warning on its card. Fix them in **Training Admin › Requirements**.

### Every member can raise their own finance requests (2026-10-07)

A new permission, **`finance.request`** — "Create, submit and track your own
purchase requests, expense reports and check requests" — is **granted to every
member** by this upgrade. Migration `7db20aa49329` adds it to each
department's seeded **Member** position, which every member holds; a position
your department created is not touched. Until now raising a request
needed `finance.manage`, so only the Treasurer and the IT Manager could.

What a member can do with it, and nothing more:

- raise a purchase request, expense report or check request, edit it until it
  is submitted, submit it, and withdraw it while it is still a draft;
- see **only the requests they raised** — another member's is "not found";
- pick a budget line by its name and the amount left on it, without seeing
  the budget pages.

Requests from members go through your approval chains like any other, and
nobody can approve or pay their own. A new **Finance** entry appears in the
navigation when the module is on; a member sees **My Purchase Requests**,
**My Expense Reports** and **My Check Requests** under it.

Two smaller changes come with it. A holder of `finance.view` alone still reads
every purchase and check request but is no longer offered the New / Edit
forms, which it could never save. And the Mark Ordered / Received / Paid,
Issue Check and Void buttons are now shown only to `finance.manage` holders,
who were the only people the server ever accepted them from.

**If your department does not want members raising requests**, remove
`finance.request` from the **Member** position on the positions screen. It is
not a rank default, so that one edit withdraws it from everybody who holds it
only through Member. Downgrading past this revision removes it from the seeded
Member positions.

### Member badges carry a server-issued code; old badges keep scanning until you turn them off (2026-10-05)

Migration `ad3b979746f1` adds `users.badge_code` and gives **every existing
member** a random code such as `MB-7KQ2W9HXRT` (unique per organization; new
members get one by default). Labels, CR80 ID cards and the digital ID card now
encode that code instead of the membership number or short member id, which any
member could read in the directory.

- **Nothing stops working on upgrade.** Both scanners resolve through
  `POST /member-badges/resolve`, which still accepts the membership number, the
  short id and the old phone-card QR until an officer turns **Accept old badges**
  off (Members → select → **Print ID Cards**, switch at the bottom). Absent means
  accepted. Turn it off only after every member holds a reprinted card; it stops
  every pre-badge-code card at every station and the inventory issue-by-badge
  scanner.
- **A badge printed after the upgrade is only as good as the code.** **Reissue
  badge** on a member's ID card page cancels a lost badge and prints a new code.
  The code is shown only to the member and to `members.manage` /
  `members.manage_id_cards` holders, and is not in rosters, profile responses,
  exports or anonymized records.
- Scripts or integrations that built a badge from the membership number must
  fetch the code (`GET /member-badges/{id}`) or keep Accept old badges on.
- Rollback: the downgrade drops the column, and badges printed with a code stop
  scanning on a version below this one.

### Training and compliance figures move (2026-10-05)

Nothing blocks a restart, but percentages a department already published or
reads on the dashboard can change. Check them after the upgrade.

- **Certification name matching is now legacy-only** (`60aaf273de27`). A
  completed record whose course name merely contained a certification
  requirement's name (a "CPR Refresher" crediting "CPR") used to count.
  The migration sets `training_requirements.name_match_until` on every
  requirement that exists to **the day it runs (UTC)**: records completed on or
  before it still match by name, so published standings do not move on upgrade
  day. From then on a record needs a linked course, the training type or the
  registry code. Requirements created afterwards, and every requirement on a fresh
  install, never match by name. Downgrade drops the column and every record name-
  matches again.
- **Required roles match the member's rank.** `required_roles` holds rank slugs,
  but every screen compared it with position ids, so a requirement scoped only by
  role applied to nobody. It now grades the members of those ranks on My
  Training, the matrix, the dashboard percentage, the roster, the profile card,
  the competency matrix, the annual report and Scheduling's Shift Compliance
  report: **their standings, and the department percentages that include them,
  move.** Stored values were already rank slugs; there is no data migration.
  Compliance-profile `role_ids` are unchanged (position ids).
- **One definition of who is graded.** The dashboard's Department Compliance
  card and the annual and monthly compliance reports now use compliance profiles
  (narrowed requirement lists, threshold overrides) and the org's own thresholds,
  as the matrix always did. Departments with profiles, or a compliant threshold
  under 100%, see those figures change; **stored annual reports keep the
  figures they were generated with.**
- **Members nothing grades are "not applicable", not 100%.** A member with no
  applicable requirement (none applies, a profile selects none, or all are in
  catch-up) used to count as compliant at 100% and now shows N/A and leaves every
  percentage's denominator. Percentages can fall for a department with many
  such members, and read blank when nobody is graded. A compliance attestation
  records the server's figure as of the period's last day, not a typed one.
- **Shift Compliance grades only shift-credited requirements** (`f16b004db34e`).
  A SHIFTS requirement is shift-credited by default (existing ones are
  backfilled); an HOURS requirement is not. **Every existing HOURS requirement
  drops off Scheduling Reports → Shift Compliance until an officer ticks Shift
  Credit** on it. The cards are now Requirement Checks, Checks Met and Checks Not
  Met; the numbers are unchanged. Downgrade drops the column.
- **Skills testing:** `GET /training/skills-testing/tests` returns
  `{ items, total }` (it was a bare list), and the CSV export needs `date_from`
  and `date_to` at most 366 days apart. `GET /training/records` is paged
  (limit 500, `X-Total-Count`). Scripts reading these must page.

### Self-reported certificate files can now expire — default is keep (2026-10-05)

`cdb725bb1d12` adds `self_report_configs.attachment_retention_days`. **NULL, the
default, keeps files indefinitely and nothing is backfilled, so an upgrade
deletes nothing.** When a department sets a period (Review Submissions →
Settings → Certificate Files; 90 days minimum), the daily
`self_report_attachment_retention` task **permanently deletes** the certificate
files of submissions decided longer ago than that, and removes the references
from the submission and the member's training records; the rows stay. It is not
reversible — back up first, and set the period only after the department's
records policy says so. Audited as `self_report_attachment_retention` per
organization run and `self_report_attachment_retention_updated` per change.

### Proxy per-address limits are sized for a department (2026-10-05)

The bundled nginx configs (`infrastructure/nginx/nginx.conf` and `docker.conf`)
allowed 10 concurrent requests per address and 10 API requests a second (burst
20, refused beyond it). Under HTTP/2 every in-flight request counts, and one
dashboard load is about 20 API calls, so one member could lose most of a page to
503, and a station whose members share one public address lost most requests.
Now `limit_conn 400` and the API zone at **50/s with `burst=600 delay=100`** (the
first 100 requests of a burst pass at once, the rest queue at 50/s rather than
being refused). The sign-in limits (`login_limit`, 5 a minute, burst 3, and the
backend's `rate_limit_login`) are **unchanged** brute-force controls. **A reverse
proxy you run yourself keeps whatever limits it was given:** raise its per-address
connection and rate limits the same way, or a station sees 503 at shift change.
No migration; a container rebuild or `nginx -s reload` picks the bundled change
up.

### Events: finalized events can be edited; series saves are checked per occurrence (2026-10-06)

A **finalized** event can be saved from the edit form: the attendance lock now
refuses a changed value of a locked field (type, category, start, end, check-in
rules), not the mere presence of one, and the form disables those fields with an
explanation. **This and all future events** is decided per finalized later
occurrence and now refuses with "(N of M finalized occurrences would change)"
(it used to count every occurrence in the series). A description-only series edit
from an open occurrence is refused when a finalized later occurrence differs in
type, **category** or check-in rules; the category part is new. A series save no
longer copies the edited occurrence's `attendance_finalized`, `reminders_sent`
and `validation_notification_sent` markers onto later occurrences. No migration;
an occurrence a previous series save wrongly marked finalized or unmarked is not
repaired.

### Smaller behaviour changes in this release (2026-10-05)

- **Rank vocabulary.** Once a department has any rank rows, the built-in rank
  codes (`firefighter`, …) are no longer accepted for a _new_ assignment by the
  member API, CSV import or prospect conversion unless the department's own
  ladder has that rung (ONBOARD-3); members already holding one keep their
  seats. A department that deleted a seeded rank during setup and still imports
  members with it must re-add the rung first.
- **Two-way shift exchanges** need both members cleared for the seat they would
  take; an unqualified exchange is refused when submitted. A request that lapsed
  while pending is refused at approval with `LB-SCHED-002`, and a duty officer can
  **Approve anyway** (audited).
- **Alert email wording and subjects changed.** Low stock says "at or below
  reorder point"; the certification alert subject reads "Expires Today" /
  "Expires Tomorrow" (it read "Expiring in 0 Days"); the weekly supply alert is
  "Supplies to Replace" with a Status column; the NFPA alert says "approaching or
  past". Five more emails (property return reminder, member-dropped notice,
  election results, low stock, NFPA retirement) were reflowed to fit phones. A
  mail rule that filters on an old subject needs updating.
- **Sessions survive a two-tab refresh.** A refresh that loses a rotation race is
  answered 409 `LB-AUTH-012` and revokes nothing; it no longer logs the member out
  everywhere. A refresh arriving after the first has committed is still treated
  as replay.
- **Sign-out is confirmed.** A failed sign-out is retried and then blocks the
  screen until the server confirms; offline queue entries are owned by the member
  who queued them, and entries from before the upgrade are held behind **Send as
  me** / **Discard**.
- **Scheduled-task failures** now appear on Error Monitoring ("Scheduled task"),
  so a department that never saw them may suddenly see a backlog of recurring
  ones. The end-of-shift summary is retried until its email is sent.
- **Integrations.** Every integration sender (teams, webhook, slack, discord,
  calcom, documenso, audit shipping) resolves the destination once and connects
  to that address; DNS rebinding between check and connect no longer works.
  `AUDIT_SHIP_ALLOW_PRIVATE_DESTINATION` still lifts the public-address rule only.
  Proxy-mounted clients are not pinned (KNOWN_LIMITATIONS). Google Calendar
  responses are capped at 10 MB with 5 s connect and 10 s socket timeouts.
- **Migrations `99b16109d44c`** resets stale `in_progress` prospect stage rows
  that sit ahead of the applicant's current stage (idempotent, logs the count,
  **no downgrade effect**), **`d4d0a483cdd5`** adds cohort missed-class decisions
  (downgrade drops the table and loses every decision) and **`c56303befb2c`**
  adds indexed `document_id` columns to facility documents and photos and two
  folder indexes (backfilled from `file_path`; downgrade drops them). `15802f3df5c4`
  is a no-op merge. The chain has a single head.

### Finance approvals now go to the approver each step names (2026-10-04)

Until this release an approval chain step's approver — "Treasurer position",
"members with finance.manage", a named member, an email address — was a label.
Anyone holding `finance.approve` could approve or deny any step, whatever it
named. **From this release only the named approver can.** There is no setting
to turn it off and no migration; the rule applies to requests already waiting.

- A step with **no approver** set still takes any `finance.approve` holder,
  exactly as before.
- A **position** step takes active members holding that position; a
  **permission** step takes active members granted that permission (an
  administrator holding `*` included); a **member** step takes that member; an
  **email** step takes the member with that account email, or the outside
  approver through the emailed link.
- Somebody holding `finance.configure_approvals` — the Treasurer, since
  2026-09-06 — can still approve or deny a step they are not named on by
  giving an **override reason**. It is written to the audit log at warning
  severity. It does not let anyone approve their own request.
- An emailed approval link stops working if its step has since been changed
  away from an email approver.
- The Approvals page lists only the steps the viewer can act on (plus, for an
  approvals administrator, the rest, marked as needing an override). The
  dashboard's pending-approvals count is unchanged and still counts every
  waiting request.

**What to check, before and after upgrading.** A step that names a position
nobody active holds, a member who has left, a permission nobody has or a
mistyped value now leaves its requests waiting with nobody able to act. Open
**Finance → Settings → Approval Chains** and confirm every approval step names
somebody who is still there. After upgrading,
`GET /api/v1/finance/approval-chains/approver-coverage` (needs
`finance.configure_approvals`) lists every approval step with how many active
members can act on it, a `problem` when none can (`no_value`, `not_found`,
`no_active_members`, `invalid_email`), and how many requests are waiting on it
now. Fix each flagged step, or have an approvals administrator act on the
waiting requests with an override reason in the meantime.

Saving a step now also checks its approver: a position must exist in the
department, a member must be active, a permission must be a real permission
name (`*` is allowed, a module wildcard like `finance.*` is not), and an email
step takes exactly one address. A step saved before this release keeps
working and can still be renamed; changing its approver re-checks it.

### A reverse proxy you run yourself keeps its own upload limit (2026-09-30)

The bundled proxies — the frontend container's nginx, the `production`
profile's nginx and the host-nginx site file — now all allow **60 MB**
uploads; the frontend's nginx had nginx's 1 MB default, which refused any
larger upload before it reached the application. A proxy you run yourself
(Nginx Proxy Manager, SWAG, a host nginx with your own config, a cloud load
balancer) keeps whatever limit it was given: **raise its body-size limit to at
least 60 MB** (`client_max_body_size 60M;` for nginx), or larger uploads are
still refused with 413.

### A malformed Host header is answered with 400 (2026-09-24)

Starlette 1.7.0 tightens the Host-header allowlist: wherever it is active
(`TRUSTED_HOSTS` set, or derived from `ALLOWED_ORIGINS` in production), a
request with a missing or malformed `Host` header now receives **400**. Make
sure health checks and any external proxy send the real hostname. CORS
responses now always carry `Vary: Origin`.

### Steps in this release that do not reverse (2026-09-24 – 2026-10-04)

Read this before planning a rollback past this release; the
[back-up-first](#before-every-upgrade-back-up-and-do-not-downgrade-to-fix-a-fork)
rule applies with more force than usual.

- **No downgrade at all:** `b795d1b3401b` (untouched email templates moved to
  the then-current default) and `6394fbf42581` (clears the duplicate-vote hash
  on voided ballots so the member can vote again — irreversible by design).
- **Downgrade loses data:** `34d3d56d1479` (every preferred name entered), `d4d0a483cdd5` (every cohort missed-class decision; 2026-10-05), `cdb725bb1d12` (every department's chosen certificate-file retention period), the inventory NFC revisions `b713c2e8ee26`
  (storage-area tags and every recorded scan), `7ad83f52735c` (shelf audits)
  and `45b36bae9098` (compartment tags), and the suggestion-box revisions
  `0010291816fd` (status history and responses to submitters) and
  `e79309de6735` (idea-board publishing and votes).
- **Downgrade restores from a backup table:** `15c5bc7700aa` (the email
  template reset) puts each template back from `email_template_backups`.

### Preferred names, department-only shift-report totals and one call-type list (2026-10-04)

Three migrations run on the next `alembic upgrade head`; all are safe on a
populated database and none needs a maintenance window.

- **`34d3d56d1479` adds `users.preferred_name`** (nullable, idempotent). NULL
  means the member goes by their first name, so every member renders as before
  until someone sets one. Everyday screens show the preferred name; reports,
  exports, training records, certificates, ballots, legal documents, signed
  forms, property custody and the audit log keep the legal first name. If your
  own scripts or integrations read `full_name` from the API it is unchanged and
  still the legal name; `display_name` and `preferred_name` are new fields beside
  it. Anonymizing a member now clears the preferred name.
- **`84819ea78a79` grants the new `training.view_analytics`** to seeded
  leadership positions (Chief, Deputy Chief, Assistant Chief, President,
  Training Officer) **that still hold `training.manage`**. The _Written by me_
  shift-report panel used to total every officer's reports for anyone with
  `training.manage`; it now shows the caller's own by default and the
  **Department** view needs the new permission. A position a department created
  itself, or one that had `training.manage` taken away, is not given it — grant
  it by hand if a captain-level role should see department totals. A script
  calling `GET /training/shift-reports/officer-analytics` with no `scope` now gets
  the caller's own figures, not the department's.
- **`edf608b5a8ea` folds each department's free-text shift-report call types**
  into its one call-type list (Scheduling → Settings → General). Entries already
  named by slug or label are skipped; new ones become active types, up to the
  list's cap of 50 (the old column is left intact). Training requirements that
  held call-type text now match through the department list, so a requirement
  naming `mva` will start crediting reports that list _Motor Vehicle Accident_.
  Percentages for call-type requirements can rise once.

Rollback: `84819ea78a79` and `edf608b5a8ea` reverse cleanly (the second removes
only the entries it added, and only while the department has not re-saved its
call types); **`34d3d56d1479` drops the column and discards any preferred names
entered since.**

### Requirements tagged with two or more categories were never credited — repair is manual (2026-10-04)

A training requirement linked to more than one **training category** did not
advance from a finalized training session or an imported external completion:
the match was a text search against the stored list, which only found a
requirement whose sole category was the one completed. The record was written and
general hours counted, but the pipeline requirement stayed where it was, with no
error. The query is fixed, so **new** completions credit correctly after the
upgrade. Credit already missed is **not** repaired automatically.

To see what would be repaired, then repair it (run once per deployment, after
upgrading):

```bash
docker exec -it intranet-backend python scripts/backfill_category_requirement_credit.py
docker exec -it intranet-backend python scripts/backfill_category_requirement_credit.py --apply
```

The first command is a dry run and writes nothing. `--apply` writes a rollback
file; `--restore FILE` reverses exactly what that run credited. It is idempotent,
org-scoped, audit-logged and sends no email, SMS or push, so a department will
not receive months of notifications. Member percentages and pipeline phases
move once, upward. `GET /training/requirements?position=` also treated `%` and
`_` in the filter as wildcards; it no longer does.

### Scheduled reminders no longer duplicate across workers (2026-10-04)

A worker whose scheduler claim had lapsed could take it back without learning
another worker held it, so on a multi-worker deployment two or more workers ran
every scheduled task (event and shift reminders, certification-expiry and
inactivity alerts) and members received them more than once. Renewal is now
conditional on still holding the claim (CRON-40). Nothing to configure. If you
saw duplicate reminders, they should stop after the restart.

### Probationary and junior members can sign in and be scheduled (2026-10-03)

A member whose status is **Probationary** — which includes every junior
member, whose membership type derives to it — used to be refused at sign-in
with "Account is inactive. Please contact an administrator.", and an officer
adding one to a shift was told the member "is no longer active in this
organization". Probationary now counts as an active account everywhere the
application asks whether an account is active (`ACTIVE_ACCOUNT_STATUSES` in
`models/user.py`).

After upgrading, those members can sign in, sign themselves up for open
shifts, and appear on the platoon roster, the availability summary and the
shift compliance report. **A department that does not want probationary
members signing themselves up for shifts** should add the membership type to
**Excluded from Self-Signup** in Scheduling's **Eligibility** settings —
account status is not the lever for that
policy. **If you kept a Probationary account from signing in on purpose,
it can sign in after this upgrade:** set it to Inactive or Suspended instead. About forty other screens (training compliance, rosters, quorum and
others) still count only fully active members; that is recorded as an open
decision, not a defect.

### Training requirements can exempt existing members (2026-10-03)

Migration `d058b5e7c1f4` adds three nullable date columns for it. Every
requirement keeps today's behaviour until someone sets a cutoff, so nothing
changes at upgrade. Two things do, for every department: the dashboard,
Compliance Matrix and member status now **honour role-scoped requirements**
(My Training always did), and the compliance exports and forecast print **N/A**
where a requirement does not apply to a member, rather than grading them
against it. Expect some percentages to move once.

### Compliance settings start emailing members (2026-10-11)

The two **Notifications** settings on the Compliance configuration screen —
reminder days before a deadline (`notify_days_before_deadline`) and the
non-compliance notice (`notify_non_compliant_members`) — were stored but never
read. A new daily task, `compliance_member_notices`, now sends them. A
department whose saved configuration already holds reminder days (the screen
suggests 30, 14 and 7) or has the notice switched on will start emailing
members on the first run after upgrade. A department with no compliance
configuration sends nothing, as before.

The emails are training-reminder mail, so a member who turned training
reminders off is not sent them unless the department made that kind required.
Each email is logged and not sent twice. To keep things quiet, clear the
reminder days and switch the notice off before upgrading.

### The seeded Quartermaster gains `locations.create` (2026-10-11)

Migration `9e8b0b6f3fe8` **adds** `locations.create` to the stored seeded
Quartermaster position, so a quartermaster can add the rooms and storage
locations the inventory screens ask for. Only creating is granted — not
editing or deleting locations. The grant is written only while the row still
holds `inventory.manage` (so a Quartermaster your department re-purposed is
left alone), and not where the row already covers it through
`locations.manage`, `locations.*` or `*`. Remove it on the positions screen if
your department keeps location setup with the facilities officer.
Downgrading the revision revokes it from the same rows.

### Seeded positions gain checklist, NFC-tag and ID-card grants (2026-09-30, 2026-10-02)

Two migrations **add** grants to the seeded positions already stored. Each is
gated on evidence that the row is still the department's seeded position, so a
position your department created, emptied, or re-purposed is left alone.

| Migration      | Position                                                        | Gains                                                       | Only while the row                       |
| -------------- | --------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| `f73b449bdb8b` | Quartermaster                                                   | `inventory.check_manage` (build equipment checklists)       | still holds `inventory.manage`           |
| `5bed4c485d2f` | President, Vice President, Chief, Deputy Chief, Assistant Chief | `apparatus.manage_nfc_tags` and `locations.manage_nfc_tags` | is not empty                             |
| `5bed4c485d2f` | Apparatus Officer                                               | `apparatus.manage_nfc_tags`                                 | is not empty                             |
| `5bed4c485d2f` | Facilities Manager                                              | `locations.manage_nfc_tags`                                 | is not empty                             |
| `5bed4c485d2f` | Assistant Membership Coordinator                                | `members.manage_id_cards`                                   | still holds `prospective_members.manage` |

The two NFC grants are new and only decide who the application **offers** the
tag writer to. `members.manage_id_cards` is not new: the Assistant Membership
Coordinator who gains it can issue and revoke ID cards and open other
members' cards. Remove any of these on the positions screen if your
department assigns that work differently. Downgrading either revision revokes
the grant from the same rows, including one added by hand afterwards.

### Only badge officers can open another member's ID card (2026-09-30)

The **ID Card** button on a colleague's profile, and the card page itself, now
require `members.manage` or `members.manage_id_cards` when the card is not
your own. A member keeps their own card. Positions holding only `members.view`
lose the button on other members' profiles; grant `members.manage_id_cards` to
anyone who prints or checks badges for others. Printing member badges
(**Print Badges** on the member list, `/members/print-labels`, and the label
API's `membership` module) follows the same rule from 2026-10-04: a position
holding only `members.view` can no longer print them, and a script calling
`/api/v1/labels/*` with `module: "membership"` as such a member now receives 403.

### Close any election that is OPEN before you upgrade (2026-09-30)

Do not upgrade over an election whose status is **Open**. Close it first, or
wait until it has closed, and do not open a new one until the upgrade is
done.

This release changes how a vote on a **ballot-item** election (a motion, an
Approve/Deny question, an officer seat set up as a ballot item rather than a
plain position) is stored and recognised as a duplicate. A vote cast from the
signed-in ballot before the upgrade carries no position; one cast after it
carries the ballot item's id, and the emailed-link route keys the same vote by
a hash of that id. The two shapes do not match each other, so a member who
voted in-app before the upgrade could vote once more on the same item
afterwards — from the app, from their emailed link, or through a proxy — and
both votes would count. Turnout on that election may also count such a member
twice.

Votes already stored are not rewritten: a closed election's tally is a
certified record and is left exactly as it was. An election that is still in
**Draft** or **Nominations** has no votes and is unaffected. Only an election
that is accepting votes across the deploy is exposed, which is why the
instruction is simply to close it, or not to upgrade until it has closed.

### An applicant on an Election Vote stage needs an election package to advance (2026-09-30)

An applicant is no longer advanced off an **Election Vote** stage, or
converted from one, until an election package exists for them. Packages are
now created by the server whenever an applicant reaches the stage by any path
— single or bulk Advance, Skip, Back, placing them on the stage, or a deleted
stage's fallback. Before, only a single Advance click in the browser created
one, so applicants who arrived any other way never appeared among the packages
waiting for a ballot.

**Applicants already sitting on a vote stage without a package are refused on
Advance** after the upgrade. Open each one and press **Create Package** in the
drawer's election package section. Draft and ready packages advance as before,
so a department that votes at a meeting and records the result by hand is not
held to a ballot. Pipelines with no vote stage are unaffected. No migration.

### Anonymous suggestions are no longer written to request logs — check your own proxy (2026-09-30)

Submitting to a suggestion box and following up with a key
(`/api/v1/suggestions/boxes/<id>/submissions`, `/api/v1/suggestions/follow-up/…`)
are no longer logged as requests anywhere The Logbook controls: the bundled
nginx configs (`frontend/nginx.conf`, `infrastructure/nginx/nginx.conf`) leave
out the access-log line and log only critical errors for them, uvicorn's access
log and the backend's IP logging skip them, and a failure on them no longer
appears on **Error Monitoring**. A log line holding the client's IP and the
exact second would show who made an anonymous submission.

**A reverse proxy of your own still records them** — a host nginx, SWAG, Nginx
Proxy Manager, a cloud load balancer's access logs, Cloudflare. Add the
`map $request_uri $access_loggable { … }` block shown in
[`deployment/aws.md`](./deployment/aws.md) and put `if=$access_loggable` on
that proxy's `access_log`, or the equivalent in your proxy. If you copied and
edited `infrastructure/nginx/nginx.conf`, merge in the new map, the
`if=$access_loggable` and the nested location that sets `error_log … crit`.

What you give up: a failed or rate-limited anonymous submission leaves no proxy
log line and no Error Monitoring row. The backend's own log still records the
failure with the route and time, without a user or IP.

### Purge Selected now deletes; Auto-Purge still does not (2026-09-30)

**Purge Selected** on the **Inactive Applications** tab used to delete nothing
— it matched withdrawn applications instead of inactive ones — while reporting
"Purged N". It now permanently deletes the selected applications that are still
inactive, removes their uploaded documents from the server, and records the
purge in the audit log (count and ids only); the message reports how many were
really deleted. Withdrawn, rejected and on-hold applications are never purged.
The pipeline's **Auto-Purge** setting is still stored but nothing reads it, so
no application is ever deleted automatically. _(Wired on 2026-10-09 — see
"Auto-Purge now deletes" above.)_

### Each pipeline decides what a converted applicant becomes (2026-09-30)

Migration `601fdb28ab8c` adds **When an Applicant Becomes a Member** to
Pipeline Settings: a **Member class** and **Starting status** for operational
applicants and another for administrative applicants. Until you save it, a
pipeline uses the defaults — operational applicants become probationary
operational members, administrative applicants regular administrative members —
which is what the Convert dialog already produced, so manual conversions are
unchanged. In **Convert to Member** the **Membership Type** buttons are replaced
by **Member class** and **Starting status**, pre-filled from the setting and
changeable for one applicant.

**The automatic conversion at a pipeline's final stage now follows the same
setting.** It used to make every applicant a probationary operational member,
administrative applicants included. A downgrade drops the setting.

### Training credit from an event: finalizing writes the records, and approving needs `training.manage` (2026-09-29)

Finalizing a **Training** event's attendance now completes the training credit
and links each record to the event it came from (`training_records.source_event_id`,
migration `2b15c5a8ba82`). Approving that credit through the emailed link
(`/training/approve/:token`) now requires **`training.manage`**, as viewing the
roster already did; it used to require `events.manage`, so a position holding
only `events.manage` can no longer complete an approval. Training events also
stop crediting administrative hours.

**Nothing is backfilled.** A past event credits its attendees only if it is
reopened and finalized again. Reversing `2b15c5a8ba82` drops the links.

### Re-enter Target Solutions credentials (2026-09-29)

A **Target Solutions** provider on the **External Training Integrations** page now
reads Target Solutions' Training Records API and matches members by email. It
needs both an **API key** and an **API secret**: a provider saved before this
upgrade fails every connection test and sync with "Target Solutions API key
and secret are both required" until both are entered. Syncs then run hourly,
with a daily review of the previous 30 days.

### A target role chosen before this upgrade is not applied by automatic conversion (2026-09-29)

An applicant's **target role** — the position they receive when converted —
is now held to the permission ceiling of whoever chose it (security finding
MP-31: a coordinator could otherwise convert an applicant into an
administrator account). The server records who chose each role. **A role
stored before the upgrade has no recorded chooser, so automatic conversion
skips it**: the member is created with the default position and the
applicant's activity log says a leader must assign the role. Manual
**Convert** still applies it, within the converting officer's own ceiling;
clearing and re-choosing the role records a chooser. No migration.

### The public portal's admin API requires `settings.manage` (2026-09-29)

The thirteen `/api/v1/public-portal/*` administration endpoints (API keys,
configuration, the published-fields whitelist, logs and usage) checked only
that the caller was signed in. They now require **`settings.manage`**, the same
permission the **Public Portal** screen always required. Nothing changes in the
application; **a script or integration that called these endpoints with a
plain member's credentials now receives 403** and needs an account holding
`settings.manage`.

### Refusals on finalized attendance now answer 409 (2026-09-29)

Eleven event routes that refuse a change because the event's attendance is
finalized now return **409** with one plain sentence ("Attendance for this
event has been finalized, so … is no longer available. A department leader can
reopen attendance …"). They used to return 400 or 404 with an internal
`ATTENDANCE_LOCKED::` code, or a generic error. Nothing changes in the
application; **a script or integration that matched the old status or text
should match 409.**

### A swap is cancelled when its seat goes away, and both members are emailed (2026-09-29)

A pending shift swap or seat offer is now cancelled as soon as the seat it
names is vacated: a member withdrawing or declining, an officer removing,
reassigning or cancelling the seat, the shift being cancelled, approved time
off, a leave of absence, or the same seat going to another approved swap or
accepted offer. Both members get an in-app notice and an email, "Shift swap
request cancelled", sent under the **Shift notices** email kind, so a member who
has turned those off gets only the in-app notice.

**Requests stranded before the upgrade are not swept.** Clear them from the
Requests tab by denying them, or ask the requester to cancel. In the same
release a duty officer can approve a one-way offer to a named member (the
Requests tab now reads "Offered to _name_"); approving it moves the seat to that
member, who is told in-app.

### An inventory CSV import skips negative quantities and prices (2026-09-29)

A row whose **Quantity** or **Purchase price** is below zero is now reported and
skipped — "Row 6: Quantity cannot be negative: '-3'" — while the rest of the
file imports. Before, such a row was saved, and every item list that included
it then failed with a server error, taking the Items page and item search down
for the whole department.

**Upgrading does not repair a row already stored.** If the Items page or item
search has been failing since an import, back up the database, then find the
rows:

```sql
SELECT id, organization_id, name, quantity, purchase_price
FROM inventory_items
WHERE quantity < 0 OR purchase_price < 0;
```

Set each value to the real count or price (or to 0). The list works again at
once, with no restart. If the query returns nothing, there is nothing to do.

### Meeting attendance for voting counts only meetings since the member joined, up to today (2026-09-29)

This matters only if a Membership Tier ticks **Must meet a meeting-attendance
threshold to vote**. That check used to count every meeting in the last **Over
the last (months)** — including meetings held before the member joined,
meetings held while a reinstated member was dropped, and meetings entered ahead
of time but not yet held — each as an absence. The window now runs from the
later of the look-back date and the start of the member's current stint (their
return date if they rejoined, otherwise their hire date) to the department's
today.

**Who can vote can change on upgrade, with no setting touched.** Recent hires
and departments that enter meetings in advance will usually see a higher
percentage; a member reinstated after the 2026-09-24 upgrade is judged only on
meetings since their return, which can go either way; one reinstated earlier is
still judged from their hire date until their stint is corrected on the
**Service History** card. A member with no meetings in their window reads 100%.
If an election is open across the upgrade, re-check its eligibility afterwards.
The refusal still says "over the last N months" even when a member's window is
shorter.

### Membership numbers are never reissued, and departments can set their own format (2026-09-29)

**Nothing is migrated**: stored settings keep producing numbers exactly as
before (prefix, then four digits). Three things you may notice:

- **A former member's number is kept for them.** Automatic numbering now skips
  every number any member holds or once held — archived, anonymized and
  deactivated members' included — so the counter may jump past a number you
  expected. Typing such a number on Add Member, a member's record or a
  conversion is refused with "This membership number belonged to a former
  member and is kept for them in case they return"; reactivate that member to
  give it back. Numbers already reissued before this upgrade stay with their
  current holders.
- **Add Member has one Membership Number field.** With auto-generation on,
  leave it blank and the next number is assigned; the separate override box is
  gone. With auto-generation off it is required.
- **New format options** under **Members → Administration → Settings →
  Membership IDs**: a number pattern (`{SEQ}`, `{PREFIX}`, `{YYYY}`, `{YY}`),
  minimum digits, a starting number, and an optional yearly restart on the
  calendar or a fiscal year.

### Three settings that never took effect are gone (2026-09-29)

Three controls saved a value that nothing ever read. They are removed rather
than left to suggest an effect; the stored values are kept, and no migration
runs.

- **Elections → Settings → Defaults** (voting method, victory condition, quorum,
  anonymous voting, write-ins). Each election's own form sets these. The page
  now opens on **Proxy Voting**, and an old `?tab=defaults` link lands there.
- **Public Portal → Configuration → Allowed Origins (CORS)** and **Caching.**
  Browser access to the public API has always been decided by the server's
  `ALLOWED_ORIGINS`, and the public API does not cache. If a site you listed on
  that tab cannot call the API, add it to `ALLOWED_ORIGINS`. The tab now holds
  only the default rate limit.
- **Scheduling → Settings → General → Department Defaults → Require assignment
  confirmation.** Nothing ever asked a member to confirm an assignment because
  of it.

### Waiver Management lists every leave and waiver, not just the newest 100 (2026-09-29)

**Waiver Management** and Training Admin's **Training Waivers** tab showed only
the newest 100 leaves of absence and 100 training waivers. An older leave was
missing, and its linked training waiver appeared as a standalone one;
**Deactivate** on that waiver removed it while the hidden leave stayed active and
kept excusing the member. Both screens now load everything. **If your department
has more than 100 leaves or training waivers**, open Waiver Management after
upgrading and deactivate any leave you believed you had already ended.

### Recurring events keep their local time, and series edits stop moving dates (2026-09-28)

A new recurring series is now laid out in the department's own time: a
weekly 7pm drill stays at 7pm after the clocks change, and custom weekdays,
"the 2nd Monday" patterns and dates to skip land on the department's
calendar day rather than the UTC one (which is the next day for an evening
event). The rolling 12-month extension follows the same rule.

**Edit → This and all future events** no longer copies the edited
occurrence's date onto every later one. A change to the time moves each
occurrence by the same amount; leaving the time alone leaves every date
where it was.

**Nothing already stored is changed.** Series created before this upgrade
that span a daylight-saving change, and any series edited with "This and all
future events", may have occurrences at the wrong time or on one date. Check
the department's recurring events after upgrading and fix or recreate any
that look wrong; see `docs/KNOWN_LIMITATIONS.md`.

### An applicant cannot be converted while a required stage is unfinished (2026-09-28)

**Convert to Member** used to succeed from any stage. It is now refused while
any stage marked **Required** in the applicant's pipeline is not complete, and
the refusal names the stage — for a Multi-Signer Approval stage, also the
officers who have not yet signed. The automatic conversion that follows a
pipeline's final stage is held the same way. A stage that was **skipped** does
not count as complete; optional stages never hold conversion.

Nothing is migrated, and no applicant is moved. An applicant who is already
sitting at an unsigned sign-off stage stays there until the named officers
sign. Signers do that from **Sign-offs** (linked from the dashboard's "waiting
on your sign-off" row), which lists only the applicants waiting on a role they
hold. If a pipeline has stages marked Required that your department does not
actually enforce, clear the Required flag on those stages in Pipeline Settings
rather than expecting Convert to step over them.

### Applicant badges printed before this upgrade carry the applicant's status link (2026-09-28)

Applicant labels used to encode the applicant's **status token** — the only
credential for the public status page, which can read and **withdraw** the
application. Labels now print a short record id instead (workflow review
W17-3). **Badges printed before the upgrade still carry the token: collect and
destroy them**, and reprint any you still need. The print page now also opens
for a coordinator holding only `prospective_members.manage`.

### Members are told when an equipment request is decided (2026-09-28)

A member now receives an in-app notice, a push notification where enabled and
an email when their equipment request is approved, declined or issued, through
a new **Equipment Request Update** rule (migration `fb7da5b05833`) that is on
by default. **Deny** is now **Decline**, and the quartermaster's review note is
shown to the member — write it accordingly. Switch the rule off under
notification rules if your department does not want the notices.

### The Email Notifications switch now covers every optional email (2026-09-28)

Every email the platform sends to a member's account is now classified as
**required** (account and security, ballots, department messages, leaving the
department, store receipts, skills-test results, overdue equipment) or
**optional** (reminders, shift and inventory notices, store announcements,
volunteer calls, election notices, suggestion-box notices and officer-duty
emails). A member who has **Email Notifications** switched off stops receiving
**every** optional kind — including shift, inventory, store, election and
suggestion-box emails that some senders used to send regardless. Certification
escalations likewise stop reaching an opted-out member's personal address.
Members can now also turn individual optional emails off in their notification
settings; their earlier Event and Training Reminder choices are carried over.

If an optional email must reach everyone, make it required on
**Communications → Member Emails & Texts** (`/communications/member-emails`),
which lists every member email and whether it can be turned off. Making an
email required is audited and one-way from that screen.

### Emails show the department logo, and a new logo must be a PNG or JPEG (2026-09-28)

An uploaded logo now appears at the top of every email (since 2026-09-25).
Emails link to `/api/public/v1/branding/email-logo?v=<digest>` on
`FRONTEND_URL` rather than embedding the image, which would push a message past
Gmail's clipping size. No logo is linked while `FRONTEND_URL` is a loopback
address. The path is under `/api/`, which the bundled proxy configurations
already send to the backend; **a hand-built proxy must do the same**. Replacing
the logo changes the address, so emails sent earlier show the department name
instead of the old crest.

**Settings → General → Profile** now checks a new logo the way onboarding always
has: PNG or JPEG, at most 5 MB, between 16 and 4096 pixels on each side,
re-encoded on save. Other formats are refused with the reason, and a link to an
image elsewhere is refused with "Upload the logo as a PNG or JPEG file rather
than a link." A logo already stored is not re-checked until it is changed.

### Wrong two-factor codes now count toward the account lockout (2026-09-28)

For a member with two-factor authentication on, a correct password no longer
clears the failed sign-in count. Wrong authenticator or recovery codes add to
the count the lockout uses, and only a successful code clears it. Before, typing
the password again reset the count, so the lockout never tripped on code
guesses.

A member who enters five wrong codes (`MAX_LOGIN_ATTEMPTS`) is locked for
`ACCOUNT_LOCKOUT_DURATION_MINUTES` (15 by default). With `ACCOUNT_LOCKOUT_REVEAL`
off (the default) the sign-in page still says only "Incorrect username or
password", so expect "my password stopped working". To unlock sooner, reset the
member's password from Member Management or run
`backend/scripts/reset_login_lockout.py <username> --unlock`. Password-only
accounts behave as before.

### Creating a member with a welcome email needs a password while email is off (2026-09-27)

`POST /api/v1/users` with `send_welcome_email: true` and no `password` now
returns **400** while the department's email cannot send, instead of creating
an account nobody can sign in to. **Add Member** requires **Set initial
password** in that state, the CSV import withdraws its welcome-email option,
and **Convert to Member** offers a three-way password choice. Scripts that
create members through the API should send a password, or turn the welcome
email off and set passwords afterwards.

### Every email template is reset to the new design (2026-09-27)

Every email the platform sends now uses one design: a solid tab naming the
category, the title on a tinted card, the message card, and a centred footer,
with a dark rendering for mail apps that support it.

Migration `15c5bc7700aa` **resets every stored email template to its new
default, including templates your department edited.** Subject lines, both
bodies, the footer choice and the colour are all put back to what ships. Two
kinds of row are left alone: a row that already matches the new default, and
a **custom** template, which has no default to reset to.

**Nothing you wrote is deleted.** Before a row is reset, its previous subject,
bodies, stylesheet, footer and colour are copied into the new
`email_template_backups` table, tagged `15c5bc7700aa`. To bring your wording
back, open **Email Templates** and select the template: a **Previous version
(before the redesign)** panel above the editor lists what was saved. **Load
this wording** puts your subject, message and plain-text body into the new
design in the editor; check the preview and press **Save** to keep it, or
**Discard** to drop it. The old header, colours and stylesheet are not brought
back.

**Per-template stylesheets are gone.** A template's **CSS Styles** box has
been removed. Every email renders with the built-in stylesheet, and a
stylesheet saved on a template before the upgrade is kept only in the backup.
The API still accepts `css_styles` so older clients are not refused, but it
is not stored.

Three other changes follow from the same decision:

- **Event-request emails** (the templates on **Events → Settings → Email**)
  are sent inside the design, with the subject as the heading and the public
  footer. Write only the message: a template's own
  `{{organization_logo_img}}` now fills with nothing, because the logo is in
  the masthead, and a template written as a whole HTML page is reduced to
  what its `<body>` held.
- **The election rollback and deletion alerts** now send the
  **Election Rollback Alert** and **Election Deleted** templates, so an edit
  made on the Email Templates screen reaches leadership. Both gained
  variables for the stage change, the time and the vote count.
- **Welcome emails are green**, not red. Red is kept for official notices.

A downgrade of `15c5bc7700aa` puts every reset row back exactly as it was and
drops the backup table. Anything edited after the upgrade is overwritten by
the pre-upgrade values, since only those render correctly on the older
release.

### Dates and exported times now follow the department's timezone — check it is set (2026-09-27)

Every date the server decides for itself — whether a certificate, stock lot or
maintenance item is expired or overdue, whether tonight's shift is already past,
how many days an enrollment has left, which month a drill counts toward, the day
the monthly compliance report goes out — is now taken from the department's own
calendar instead of the server's. A container's clock runs in UTC, which is
already tomorrow for a US department every evening: before this upgrade, from
about 7–8 PM Eastern, a certificate good through today read expired, tonight's
shift could not be signed up for, and an evening drill on the 31st counted
toward the next month.

The department's calendar is **Settings → General → Profile → Timezone**;
if it was never set, `America/New_York` is used. **Check it after upgrading** —
every date above depends on it, and so does every time printed in an email, a
PDF or a CSV export. The `TZ` environment variable does not set it.

What you may notice:

- Emails, PDFs and exports print the department's time. PDF timestamps and
  most export timestamps name the zone (for example `EDT`); the Admin Hours and
  QuickBooks exports print the department's local time without naming the
  zone; the store's ordering-window
  emails no longer say "UTC".
- **Items Not Seen CSV:** the column `Last Seen (UTC)` is renamed `Last Seen`,
  and each value carries its zone. Update anything that reads the header.
- **Store orders CSV:** `Submitted` is local time with its zone.
- **Admin Hours CSV** (Date, Clock In, Clock Out) and the **Finance QuickBooks
  export** (Date) use the department's day and time, so a re-export of a period
  already exported can disagree with the earlier file on evening rows.
- Equipment-check CSV timestamps carry the department's UTC offset.
- **Training records created from an event are dated by the session's day on
  the department's calendar. Records written before this upgrade keep the date
  they were given** — an evening session may sit on the following day or month.
  Nothing rewrites them; correct an individual record where it matters.

### Replies go to the department, and the "do not reply" line is removed (2026-09-25)

Every email now carries a **Reply-To** of the department's own contact
address, unless the sender names another (ballots still name the election
administrator). Make sure that mailbox is read: members can now reply to any
notice. Migration `3f3b315165ed` removes the exact seeded line "Please do not
reply to this email." from every saved footer library; nothing else in a
footer changes.

### Settings → Email shows the address emailed links use, and the IT Manager can change it (2026-09-25)

**Settings → Email** now opens with an **Email link address** card showing the
address every emailed link starts with, and where it came from: the
`FRONTEND_URL` setting, an address picked from `ALLOWED_ORIGINS` because
`FRONTEND_URL` is still `localhost`, or an address saved on this screen. It
warns in red when the address only works on the server itself, and in amber
when it is `http://`, only resolves inside the station's network, or differs
from the address you are browsing on. Check it once after upgrading.

A new permission, `system.manage_link_domain`, lets its holder change that
address on the card, with no restart. **No seeded position is given it**: the
IT Manager holds it through the all-access wildcard, and only someone who
already holds it can grant it. Everyone else with Settings access sees the card
read-only. A saved address must be a host this server already accepts
(`TRUSTED_HOSTS`, or the `ALLOWED_ORIGINS` hostnames) — on a deployment whose
`ALLOWED_ORIGINS` is still localhost-only every save is refused until one of
them names the public host. It takes priority over `FRONTEND_URL` for the whole
installation until someone presses **Go back to the server setting**, and each
change is audit-logged as `email_link_domain_changed`. It cannot make a
production server that refuses to start boot.

### Suggestion boxes: notices in the bell, a status history, an idea board, and deleting a box (2026-09-25)

**Reviewers now also get a bell notification and a push** (where web push is
configured) for every new submission and submitter reply, and each reviewer gets
**their own email** — the old email named every reviewer in To:. Named
submitters get the same for a status change, a response or a reply. Every notice
still carries a link, never the content.

- **Notifications → Notification Rules** has a new trigger, **Suggestion
  Submitted**. With no rule it is on; switched off, it stops the new-submission
  notices only.
- **Email Templates** gains a **Suggestion Boxes** category holding the
  reviewers' **Suggestion Submitted** email.
- Each box can name people to **Also notify**. They are told a submission
  arrived but cannot read it.
- **Submitters see a status history** in follow-up boxes, and reviewers can
  write a response to the submitter. Migration `0010291816fd` gives every
  suggestion already past New one history step, dated when its status last
  changed; earlier steps were never recorded.
- **The idea board is off on every box** until an administrator ticks **Public
  idea board**. Nothing is published automatically (migration `e79309de6735`).
- **A box can be deleted** by anyone with `suggestions.manage`, including a
  person who cannot read it. An empty box goes after a confirmation; one with
  submissions only after its name is typed, taking every submission,
  screenshot, reply, status step and vote with it. **Archive instead** is
  offered first, and deletions are audit-logged.

Rolling back `1ae1ffbc445e` deletes any Suggestion Submitted rule or template
edit and every Also notify list; rolling back `0010291816fd` deletes every
response reviewers have written; rolling back `e79309de6735` deletes every vote
and published idea.

### Enable Status Page stages now do what they say (2026-09-25)

An **Enable Status Page** stage used to be stored and ignored: whether
applicants could open their public status page was decided only by the
pipeline's public status page switch. Now the latest such stage an applicant has
reached overrides the switch for them — an enabling stage turns their page on
even if the switch is off, and a stage with **Enable public status page at this
stage** unticked turns it off, so their link (and self-withdrawal) stops
working, even if the switch is on. Applicants who have reached no such stage
follow the switch as before.

Nothing is migrated: it is worked out from where each applicant stands, so it
applies at once to applicants already past such a stage. From now on an
applicant who reaches an enabling stage is emailed their status link and the
stage completes itself; a disabling stage sends nothing and completes itself.
**Before upgrading, check any pipeline that contains an Enable Status Page
stage.**

### Two new seeded positions, an open Compliance suggestion box, and "Chief" (2026-09-24, 2026-09-25)

- **Assistant Membership Coordinator** (`43e9df281412`) and **Compliance
  Officer** (`3c918c06466d`) are added to every onboarded department, held by
  nobody. The Assistant Membership Coordinator receives applicant-withdrawal
  notices with the Membership Coordinator. The Compliance Officer carries
  training, compliance, reports and documents management, and becomes the copy
  recipient of certification-expiry alerts — which previously resolved to
  nobody.
- **A Compliance suggestion box, reviewed by the Compliance Officer, is seeded
  and switched on** (`3c918c06466d`, `7d2b4e8a1c35`). Members can file to it
  from the day of the upgrade, but **reports wait unread until somebody holds
  Compliance Officer.** Appoint one, or switch the box off under
  **Administration → Forms & Comms → Suggestion Boxes**. A box your department
  already edited is not switched on.
- **The seeded "Fire Chief" position and rank now read "Chief"**
  (`d4e1a7c93b58`). Only the display name changes, and only where it was still
  exactly "Fire Chief": the `fire_chief` code, its permissions and its holders
  are untouched, and a title your department chose is kept. Downgrading
  restores "Fire Chief" on the same rows, including one a department renamed to
  "Chief" itself.

Downgrading removes a seeded position only if nobody holds it, and the seeded
box only if it is unedited and empty.

### Property-return reminders now go out daily — expect one round on the first run (2026-09-24)

The 30- and 90-day reminders to dropped members still holding department
property were implemented but never scheduled. A new daily task,
`property_return_reminders` (07:45), now sends them. **On the first run after
the upgrade, which happens at server start, every dropped member who has passed
a threshold without its reminder receives one email** — the latest threshold
only, never both at once — and the configured notify roles get the matching
summary. Tell whoever handles separations before you upgrade.

### Automated email stages complete themselves (2026-09-24)

An **Automated Email** stage — the seeded **Send Welcome Email**, for example —
used to send its email when an applicant arrived and then wait, in progress,
until a coordinator clicked past it. It now completes itself once the email is
sent, and the applicant moves on to the next stage. If the send fails the
applicant stays on the stage, which is the sign to check **Settings → Email**. A
stage flagged as the pipeline's final stage is never completed this way.
**Applicants already sitting on an email stage when you upgrade are not moved**;
complete them by hand.

Migration `77d4aa7798dd` also fills in when each application was last
deactivated, reactivated and withdrawn, with the reasons, from each applicant's
activity log, so the **Inactive Applications** and **Withdrawn** tabs and the
applicant drawer show dates that used to read "—". A status change older than
the activity log stays blank.

### Length of service now leaves out time away; rolling back discards the record (2026-09-24)

Migration `500a63596f66` adds `member_service_periods`, one row per continuous
stint of membership, and writes nothing at upgrade. A member with no rows is
still counted from their hire date exactly as before, so no one's tier moves.

From now on, dropping or retiring a member closes a stint, and bringing them
back — **Reactivate** for an archived member, or a status change from Dropped or
Retired to Active, Probationary or Inactive — opens a new one, asking whether
their earlier service keeps counting. The department default is under
**Members → Administration → Settings → Membership Tiers → When a former member
rejoins**, which ships as **Continue prior service**.

**Members you reinstated before this upgrade still count the time they were
away**, because nothing recorded their break. Correct any that matter with
**Edit** on the **Service History** card of their profile (`members.manage`).
**Rolling back past `500a63596f66` drops the table**, including every stint
recorded or edited since.

### Every inventory item starts out "Needs a label" (2026-09-23)

Inventory items now record when their barcode label was printed. Migration
`5a70c5dcd138` adds two nullable columns to `inventory_items`
(`label_printed_at`, `label_printed_by`) and an index; it is additive and
reverses cleanly, losing only the print history.

**There is no backfill**, because nothing recorded which items were labelled
before. So on the first load after upgrading, **every item reads "Needs a
label"** on its detail page and matches the items list's new **Needs a Label**
filter. Nothing is wrong with your data; the department simply has no history
yet.

**If your stock is already labelled** and you want the filter to mean
something from day one, catch the records up without printing: filter the
items list to **Needs a Label**, tick one row, choose **Select all N
matching** (up to 500 at a time), press **Print Labels**, **cancel** the
browser's print dialog, and answer **Mark N items as labelled**. Repeat per
category or storage room. Only confirm for items whose labels really are on
the gear — that answer is the whole record.

After that, a mark clears itself whenever the value the label encodes changes
(barcode, else asset tag, else serial number), so an item whose barcode is
edited goes back to needing a label. Details in
[`training/05-inventory.md`](./training/05-inventory.md#knowing-which-items-still-need-a-label).

### Suggestion boxes, and a new permission on five seeded positions (2026-09-23)

A new **Suggestions** item appears in every member's sidebar, and a
**Suggestion Boxes** screen under **Administration → Forms & Comms**. Nothing
is live until someone creates a box: with none, the page tells members "No suggestion boxes yet — Your department has not opened any suggestion boxes."
_(Superseded 2026-09-24: an upgrade from this point on also seeds a
**Compliance** box that is switched on — see "Two new seeded positions, an open
Compliance suggestion box, and "Chief"" above.)_

**Three migrations** (`80e2004cd691`, `394600cbfae2`, `9cb132ad83dc`). Two add
tables. The middle one **adds a grant**: `suggestions.manage` is written onto
the system **Fire Chief, Deputy Chief, Assistant Chief, President** and
**Communications Officer** positions, where absent. It only touches seeded
(`is_system`) positions — a position your department created is left alone —
and it is safe to run unconditionally because the permission did not exist
before, so no department can have removed it on purpose.

**What that grant does and does not do.** It lets the holder create boxes and
choose their reviewers. **It does not let them read any submission** — only
the reviewers named on a box can. That is deliberate: it is what lets a
department run a complaints box that its own administrators cannot open. It
also makes the **Administration** section visible to anyone holding it, which
for these five positions changes nothing.

**Suggestion boxes are not tied to the Communications module switch**, which
ships off. A department that has never enabled Communications still gets the
sidebar item; that is intended, since gating it on a switch nobody turns on
would hide it everywhere.

**Downgrade warning.** Reversing `80e2004cd691` drops the tables and with them
**every suggestion, attachment record and reply**; uploaded screenshots are left
on disk under `uploads/suggestions`. Reversing `394600cbfae2` removes the grant
from the same five seeded positions, including one your department added by
hand after upgrading — nothing distinguishes the two. Reversing `9cb132ad83dc`
drops **every forward** (a suggestion a reviewer passed to a member or position);
the suggestions themselves are untouched. Back up first if you might roll back.

**Decide who reviews a box before you announce it.** A box's reviewers are the
only people who will ever read it, so choose them with the box's purpose in
mind: a complaints box reviewed by the people most likely to be complained about
will not be used. Reviewers are emailed a link when something arrives, never the
content.

**Anonymity has limits worth telling members about.** An anonymous submission
stores no author and no exact time, but whoever administers the **server** could
correlate its arrival with access logs and mail records. The application does
not expose that to any user. See
[`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md) before promising anonymity to
anyone on a department's behalf.

### A form no longer demands, or keeps, answers to hidden questions (2026-09-23)

Form fields with **conditional visibility** — "Previous EMT experience", shown
only when Membership Type is EMT — were hidden on screen but not on the
server. Two consequences, both fixed:

- **A required question the submitter could not see made the form impossible
  to submit.** The applicant who chose Administrative was refused with an
  **LB-API-400** "Required field … is missing" for a question they were never
  shown. If applicants have been reporting that they cannot submit an interest
  or application form, this is the likely cause, and nothing needs changing on
  the form itself.
- **An answer typed into a question that was later hidden was stored.** It is
  now discarded at submission.

**Older submissions may still hold hidden answers.** A one-off script clears
them, and it is careful about it: it only removes an answer whose rule — applied
to that submission's own answers — hid it, **and** only when neither the
question nor the question controlling it has been edited since the submission
came in (no history of rule changes is kept, so anything newer is listed for a
person instead). It is a dry run by default:

```bash
# See what it would remove — writes nothing:
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py

# Remove (the backup file is required and must not already exist):
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py \
    --apply --backup-file /tmp/hidden-answers-backup.json

# Undo:
docker exec -it intranet-backend python scripts/clear_hidden_form_answers.py \
    --restore /tmp/hidden-answers-backup.json
```

The backup holds applicants' answers; it is written readable by its owner only.
Delete it once you no longer need the undo. Running the script is optional — the
stale answers do no harm beyond sitting in the record — and it does not touch
records other features already built from those submissions. Full options in
[`backend/scripts/README.md`](../backend/scripts/README.md#clear_hidden_form_answerspy).

### The installed app now carries the department's own logo (2026-09-17)

A member who installs The Logbook from their browser — "Add to Home Screen" on
a phone, the install button in Chrome or Edge on a desktop — used to get the
stock Logbook mark as the icon. It is now the department's own logo, the same
one uploaded under Settings → Organization → Profile, rendered by the server
into each size a browser asks for. The iOS home-screen icon and the launch
screen an installed app shows while it starts are branded the same way.

**Nothing to do, and nothing to configure**, as long as the department has a
logo uploaded. A department that has not uploaded one keeps the shipped icon,
and so does an installation whose logo is stored as a link to an image
elsewhere rather than as an uploaded file — the server renders only uploaded
images, because fetching a URL out of the database on an unauthenticated
request is a door worth leaving shut.

**Members who already installed the app keep the old icon.** An icon is chosen
once, when the app is installed, and neither Android nor iOS revisits it.
Anyone who wants the new one removes the app from their home screen and adds it
again. New installs get it immediately, as does anyone who installs after a
logo is changed.

**Only if you run your own reverse proxy in front of the stack.** The icons are
served at the URLs they always had — `/pwa-192x192.png`, `/apple-touch-icon.png`,
`/apple-splash-*.png` and the new `/pwa-maskable-512x512.png` — and the
frontend container's own nginx asks the backend for them before falling back to
the file it ships. A proxy that passes these paths through to the frontend
container, which is what the bundled configurations do, needs no change. A
proxy that serves the frontend's built files directly off disk will keep
serving the stock icons, because the branded ones do not exist on disk: point
those paths at the frontend container instead.

### A meeting stage advances on finalized attendance, not on the check-in (2026-09-16)

Follows the entry below, which made a meeting stage that names an event an
attendance requirement. This changes **when** that requirement is met.

**A sign-in at the door is no longer enough.** The applicant must be checked in
**and** that event's attendance must be **finalized** — the organizer running
End Event, recording an actual end time, or pressing Finalize Attendance. Until
then the stage holds them, by hand and automatically alike.

**Why.** Checking a guest in records that they were at the door, which is not
the department's word on who attended: a guest can be signed in and struck off
ten minutes later, and until the event is closed out the roster is still being
decided. Finalizing is the act that settles it, and it is already the act that
derives the durations and lands the hours. The advance used to fire at the
sign-in, so an applicant moved on a number nobody had stood behind yet.

**What replaces the old trigger.** Finalizing an event now advances every
checked-in applicant it clears, in one pass. That covers all three routes at
once, since End Event and recording an actual end time both finalize.

**An event nobody finalizes still settles on its own.** Finalizing is a human
act that routinely never happens — the nightly post-event task only _prompts_
the organizer — so attendance also counts as settled once
`PIPELINE_ATTENDANCE_SETTLE_DAYS` (default **7**) have passed since the event
ended. A nightly `prospect_attendance_advance` task re-asks the question, since
nothing else would notice the day an unfinalized event aged into being good
enough. Set the window in `.env`; `0` settles it at the event's end.

**What you will see.** An applicant who signed in this evening no longer jumps
to the next stage during the meeting. They advance when you close the event
out, along with everyone else who was there — or, if nobody closes it out, a
week later. Trying to advance one by hand in between names the event and says
what is missing:

> Checked in at 'Recruitment Night', but that event's attendance has not been
> finalized, so 'Chief Interview' cannot advance yet. Finalize the event (End
> Event or Finalize Attendance) and they advance on their own.

(Wording shortened on 2026-10-25 so a single Advance shows it in full — a
longer message was replaced with "An unexpected error occurred".)

**The stage checkbox was relabelled** from "Auto-advance when attendance is
recorded" to "Auto-advance when the event's attendance is finalized". The
setting itself is unchanged — no stage needs editing.

**One wrinkle worth knowing.** Once an event is finalized, adding a missed
attendee is refused until somebody with `events.reopen_attendance` reopens it.
So if you finalize and _then_ discover an applicant's attendance was never
recorded, reopen the event, check them in, and finalize again — re-finalizing
re-runs the advance and skips anyone already moved.

### A meeting stage that names its event now requires attendance (2026-09-16)

This supersedes the 2026-09-15 entry below, which narrowed the same gate to
**Bulk Advance** only. Two changes, both to meeting stages.

**Which stages are enforced is now decided by the stage, not by who is
advancing.** A meeting stage covers two unlike things. "Meet with the Chief" is
an arrangement between two people that nothing will ever record, so the
coordinator's word is the only evidence there can be. "Attend a business
meeting" names an event you run, and check-in produces a record of who was
there. Reading the caller instead meant the same coordinator, the same
applicant and the same stage were refused in a bulk advance and allowed one
card at a time — so the way past an unattended meeting was to advance the cards
singly, which is not a decision anybody made on purpose.

A stage that names its event — it has an **Auto-Link Event Type**, or was
pinned to a specific event — is now an attendance requirement on every path:
**Advance**, a drag across the board, Bulk Advance and every automated advance
alike. A stage that names no event is unchanged and still takes the
coordinator's word, on every path.

**Attendance from before the application was opened no longer counts.**
Attendance is recorded per person and is unbounded in time, so a check-in from
years ago graded exactly like one from last week. That bit hardest in the flow
this module is built around: when a kiosk sign-in opens a prospect record at a
business meeting, that applicant carries a matching business-meeting attendance
from the moment they exist — and a later "attend a business meeting" stage was
satisfied by the sign-in that created them, without their ever attending a
second one. The cut-off is the event's check-in window closing, so the meeting
that opened the record still counts and genuinely old attendance does not.

**What you will see.** On a stage that names its event, an applicant with no
attendance recorded since their application was opened can no longer be
advanced, and the refusal names what to do:

> No attendance has been recorded for 'Chief Interview' since this application
> was opened. Check them in on the event and finalize its attendance; otherwise
> un-tick Required on the stage to skip it, or clear its Auto-Link Event Type.

Those are the three ways out, in the order to reach for them. Recording the
attendance is the one to prefer — it is how the applicant is meant to clear the
stage, and it leaves the attendance record true rather than working around it.
You can add someone to an event's attendees and check them in after the fact
from the event itself.

**Who this affects.** Only stages with an Auto-Link Event Type or a pinned
event. The stage builder leaves both empty by default, so a meeting stage
nobody configured that way behaves exactly as it does today. If you do have
such a stage with applicants parked on it who attended without it being
recorded, they will be refused until you record it — worth a look at who is
sitting on that stage before you upgrade.

**Amended on 2026-09-16** — see the entry above. Being checked in is necessary
but no longer sufficient: the event's attendance must also be finalized, and
the refusal's wording changed to say so.

### Bulk Advance is held to the meeting-attendance gate (2026-09-15)

A meeting stage set to auto-advance refuses an automated advance when no
attendance is recorded. A coordinator's single **Advance** is deliberately
exempt — they may have watched the applicant arrive and found no record of it.
**Bulk Advance** inherited that exemption and should not have.

**Why.** The exemption is written for one applicant at a time. The board lets
cards be ticked across every column, so a bulk selection routinely spans stages
and nobody formed a view about any single one of them. Every other stage gate —
checklist, interview, references, documents, medical screening, the election
vote — already refused per item on this path and named the refusal in the
result. The meeting gate was the only one a bulk advance walked straight
through, which made it the easiest way to move an applicant past an interview
they had not attended, and the way that gave the coordinator no sign it had
happened.

**What you will see.** A bulk advance now reports anyone on a meeting stage
with no recorded attendance among its skipped items, naming the stage:
"Advanced 27, skipped 3: Dana Reed (No attendance has been recorded for 'Chief
Interview' yet)…". The rest of the selection still advances — one refusal has
never stopped the others. Advancing that applicant singly still works and is
still ungated, which is the intended way to handle attendance nobody wrote
down.

**Superseded on 2026-09-16** — see the entry above. The single **Advance** is
no longer exempt on a stage that names its event, and the refusal's wording has
changed; the exemption now survives only on a stage that names no event.

Nothing else changes: the flag this uses is read only by the meeting gate, so
every other stage type behaves on a bulk advance exactly as before.

### A membership form submission no longer moves the wrong applicant (2026-09-15)

Three changes to how a submitted form affects a **Form Submission** pipeline
stage. The first is a fix with no setting attached; the second is a setting
that now does something; the third changes nothing for a stage you have not
edited.

**A submission only affects the stage the applicant is currently on.** It used
to find the stage by matching the _form_, complete it wherever the applicant
had actually got to, and advance them to the stage after it — pulling people
**backward**. An applicant at the membership vote landed back on the welcome
email. A guard normally hid this, but it tested for one status only, so a
stage a coordinator had **skipped** fell straight through: hand an applicant a
paper form, un-tick Required, Skip the stage, and any later submission of that
form for their email dragged them back. The public form endpoint runs the same
path, so this did not require an account. Duplicate detection only ever matches
an **active** application, so held, rejected and withdrawn applicants were
never reachable.

**The advance now goes through the same path as every other.** It previously
wrote the progress row by hand and moved the applicant directly, which skipped
the status guard, the stage gates, the row lock and the activity log — the one
advance in the system that moved somebody leaving no audit trail. A held
applicant is no longer advanced by a submission, and every form advance now
appears in the applicant's history.

**"Auto-advance when form is submitted" now decides something.** The box was
inert in both directions: ticked or un-ticked, a submission advanced the
applicant. Un-tick it and they stay on the stage with their answers recorded
for you to review.

**What you will see.** Nothing, unless you want to. A stage that carries no
auto-advance setting — which includes every stage in the seeded pipelines and
any stage where nobody touched the box — keeps advancing exactly as it does
today; absence means on, not off. The box now renders ticked by default to
match. If you had deliberately left it un-ticked expecting it to hold
applicants, it will now do that, which is a change from what you have been
getting.

### Direct label printing needs an approved network (2026-09-14)

The backend opens a network connection to a registered label printer, so the
addresses it may reach are now an **operator** decision rather than something
a department administrator types in. `LABEL_PRINTER_ALLOWED_NETWORKS` takes a
comma-separated list of printer IP addresses or CIDR ranges, and it is **empty
by default, which turns direct printing off**. A printer outside the list is
refused with "… does not resolve to an operator-approved label-printer
network."

A department that registered printers before this upgrade loses direct
printing until the setting is made. Add the printers' subnet to `.env`, for
example `LABEL_PRINTER_ALLOWED_NETWORKS=192.168.10.0/24`. The shipped
`docker-compose.yml` passes it through, and since 2026-10-06 so do the Unraid
compose files in `unraid/` (see
[Every backend setting in `.env` now reaches the container](#every-backend-setting-in-env-now-reaches-the-container-2026-10-06)).
A compose file of your own does not: add
`LABEL_PRINTER_ALLOWED_NETWORKS: ${LABEL_PRINTER_ALLOWED_NETWORKS:-}` to the
backend's `environment:` block, or the value in `.env` never reaches the
container. Loopback, link-local and
reserved addresses are refused whatever the list says.

### Two prospective-member stages now hold applicants where they should (2026-09-13)

Both changes are to the membership pipeline and neither touches an existing
record. **They are not gated the same way**, which matters if you are deciding
what to check after upgrading: the Election Vote gate refuses a coordinator's
**Advance** as well as an automatic one, because a vote the department has
already held is a result rather than a judgement call. The Meeting gate
withholds only the _automatic_ advance and leaves **Advance** to the
coordinator.

**An Election Vote stage now waits for the ballot.** A stage of that type
refuses **Advance** while the applicant's election package reads _Added to
Ballot_, and refuses it outright when the package comes back _Not Elected_.

**Why.** The package status was already the authoritative record of the vote —
the Elections module writes it when a package is put on a ballot and again
when the closed ballot is tallied — and nothing consulted it when moving an
applicant. An applicant the department had voted _down_ advanced on a click,
beside a panel reading "This applicant was not elected by the membership
vote"; on a pipeline with **Auto-transfer on approval** and the vote as its
final stage, that click made them a member.

**What you will see.** If your department holds its vote at a meeting and
records the result by hand, nothing changes: a stage with no package, or one
still _Draft_ or _Ready_, advances exactly as before. Only a package that
actually reached a ballot is held. If a ballot closed but the result was never
synced, the applicant stays put — un-tick **Required** on the stage and use
**Skip**, which stays audited, or record the result.

**The gate reached the Convert button on 2026-09-14.** It originally ran inside
`complete_step` alone, and **Convert** — the button shown whenever an applicant
is on the pipeline's last stage, and the documented way to finish one — calls
the transfer path directly without going through it. So for one day an
applicant the vote had rejected could still be converted to a full member by
that button. Both paths carry the gate now, with the same wording and the same
escape hatch.

**A Meeting stage that names no event no longer auto-advances at all.** The
stage builder's **Auto-Link Event Type** is what tells a meeting stage which
event counts. A stage that named none used to accept attendance at _any_ event
in the department; it now accepts none, and the stage builder refuses to save
an auto-advancing meeting stage until a type is chosen.

**Why.** Guest check-in is department-wide and is usually enabled on public
events — open houses, fundraisers, public education — which is exactly where a
prospective member turns up casually. So a stage reading "Meeting with the Fire
Chief" advanced an applicant who signed in at a pancake breakfast. **Meeting
Type** does not stand in for the event type: that field names the stage's
purpose for whoever reads it and is read by nothing.

**What you will see.** Check your meeting stages: any with _Auto-advance when
attendance is recorded_ ticked and **Auto-Link Event Type** set to _None_ will
stop advancing on their own after this upgrade. Set the event type and they
resume; the coordinator can advance by hand meanwhile. Stages that
self-schedule through **Cal.com** are unaffected — they advance when Cal.com
reports the meeting ended, not off an attendance record, so they need no
linked event.

### An email configuration that cannot send is now refused when you save it (2026-09-13, completed 2026-09-15)

Settings → Email would save an **enabled** section green that had no chance of
delivering a message. Two shapes did this: **Cloudflare** with no account ID or
API token, and the platform left at **Other**, which stores nothing at all.
(That button is now labelled **Not configured**.) Both now name the missing
field on the write, and the settings screen says so inline rather than leaving
Save to explain it. A present-but-misshapen Cloudflare account ID is rejected
too — it must be the 32-character hexadecimal value from your Cloudflare
dashboard, not the account name.

**Why this matters more than a validation message.** An enabled section short-
circuits the deployment-wide `SMTP_*` settings: `_get_smtp_config` returns early
once the organization's own section is enabled, so a hollow section did not just
fail to send on its own, **it stopped whatever server-level SMTP the deployment
had from being used.** A department that had been sending mail perfectly well
through the deployment's SMTP server and then half-filled an email section
stopped sending, with a green toast and no error anywhere.

**What to do.** If your department's mail stopped and you cannot explain it,
open Settings → Email. Either complete the section or **turn it off** — a
disabled section hands sending back to the deployment's own SMTP configuration.

**Four more things changed on the same screen.** Three are additive; the first
changes what two buttons are called.

- **Two platform buttons were renamed.** **Self-Hosted SMTP** is now **SMTP
  (any provider)**, and **Other** is now **Not configured**. Nothing beneath
  either button changed and no stored value moved — but every screenshot,
  recording and SOP that names the old labels is now wrong about them, and an
  operator following one will look for a button that is not there. The rename is
  part of the fix above rather than a separate tidy-up: both old names pointed
  departments at the one option that cannot send.
- **Twelve SMTP quick-fill presets.** Yahoo, iCloud, Zoho, Fastmail, AOL, GMX,
  SendGrid, Amazon SES, Mailgun, Postmark, Brevo and Mailjet each fill in the
  host, port and encryption the provider documents, along with what its Username
  and password fields expect — most of them require an app password generated in
  the provider's own settings once two-factor sign-in is on, which is the
  commonest reason a correct host and port still fails to authenticate. **The
  stored shape is unchanged**: still a self-hosted SMTP configuration with the
  same fields, so nothing about an existing one moves. This is a labelling fix.
  A department running on Yahoo read "Self-Hosted SMTP — your own mail server",
  reasonably concluded it was not supported, and picked "Other", which cannot
  send. Both of those names are what the rename above replaced.
- **Cloudflare departments can send ballot email.** The election ballot fan-out
  is the one batch sender, and it handed the Cloudflare path raw MIME, which
  that API does not accept — so it warned about falling back to SMTP and fell
  back to a host those organizations do not have.
- **A stored `email_service: null` no longer breaks sending.** The settings API
  accepts an explicit null and stored it, after which every read inside the
  sender raised — while the settings screen itself displayed normally, because
  the read path already guarded.

**Also fixed on 2026-09-15**, from a review of the above: an organization with
its own enabled email section is no longer overridden by a deployment-wide
Cloudflare account (that account is a default for organizations that have not
chosen, not an override for ones that have), the Cloudflare paths now carry the
`List-Unsubscribe` headers the SMTP path always did, and a partial save that
omits the platform field no longer fails with "Email cannot be enabled without
an email platform" while naming a perfectly good SMTP host.

### A click outside a dialog no longer closes it (2026-09-13)

Clicking in the margin around an open dialog used to close it. Where the dialog
held a form, that discarded the form — with no draft, no confirmation and no
undo. The case this was reported for is adding a uniform to inventory, where a
name, category, room, storage area and a set of sizes and garment style axes are
chosen before anything is saved; one click in the gutter threw all of it away
and reopened the dialog blank.

**Escape and the X in the dialog's header still close everything**, so nothing
is harder to get out of — there is just no longer a way to lose a form by
missing.

**Five surfaces deliberately keep click-away**, because none of them holds
anything you could lose: the command palette, the two equipment-check jump
sheets, the checklist picker and the "before publishing" blocker sheet. Menus
and dropdowns are unaffected — closing on an outside click is how a menu is
supposed to behave.

**Nothing to do.** This is here because it changes a habit rather than a
setting, and because a department that trains new members on video will find
that take no longer matches the application.

### Completing a repair no longer moves an inspection deadline (2026-09-13)

**This is the one item in this window that may have left bad data behind, so
read the last paragraph.**

Marking any maintenance record complete used to write the item's **last
inspection date** — a repair, a cleaning, a decontamination, anything — and
recalculate the next inspection due date from it. A structural coat inspected in
April and repaired in August had its annual NFPA 1851 inspection silently
rescheduled from the following April to the following August, and the department
read as compliant for four months longer than it actually was. Nothing raised
and nothing was logged; the only visible sign was two dates on the item page
that did not agree.

Only an **inspection** now moves that clock — routine, advanced or independent.
The type is read off the record after the update applies, so a record that is
completed and has its type corrected in the same action is judged on what it
ends up being.

⚠️ **The fix is forward-only. Items whose inspection date already slid keep the
date they hold.** If your department tracks gear on an inspection interval and
has been completing repair or cleaning records against it, **spot-check the last
inspection date on that gear against your paper records** before trusting the
next-due figure. There is no migration for this: the application cannot tell a
date that slid from one a quartermaster entered deliberately.

### The Open Shifts board no longer lists shifts you cannot take (2026-09-13)

A member picking their position off the Open Shifts board could be refused with
**"Position was filled after this request was submitted"** — a message about a
race, for a seat that had been taken for days. Two checks were answering
different questions: one asked whether the _shift_ still needed somebody, the
other whether the _member_ was cleared for anything on it, and nothing
intersected them. A shift with an empty driver's seat and a full firefighter
seat was offered to a firefighter, whose signup was then refused.

**A member's board now lists a shift only when one of its unclaimed seats is a
position they are cleared for**, so the board will be shorter than it was — and
what it drops is what the system would have refused anyway. Two related
improvements come with it: the signup picker offers only seats the server will
grant, and a shift where every seat you are cleared for is taken now says so,
instead of "you are not eligible", which was sending members to a scheduling
admin about qualifications that were fine.

**A holder of `scheduling.manage` sees no change.** That tab is also how a
scheduling admin finds the department's staffing gaps, so it keeps the
department-wide view. The short-staffed metric on the administration hub, the
MCP tool and outreach sheets are all unchanged for the same reason.

**Nothing to do**, but expect the question: a member who used to see eight open
shifts and now sees three has not lost access to anything.

### A skills test can no longer be filed with unmarked steps (2026-09-12)

Completing a skills evaluation now requires a result against every step on the
sheet. `POST /api/v1/skills-testing/tests/{id}/complete` returns **400** when
any step is still blank, listing them in `detail.unresolved_criteria`, and the
examiner screen will not offer Submit until they are resolved.

**Why.** A blank step was never neutral. A point-carrying one enlarged the
denominator and earned nothing, so it silently cost the candidate full marks,
and under `require_all_critical` a blank critical step already scored exactly
like a failure. Neither was visible anywhere on the filed result — and the two
rules pointed opposite ways, because an unmarked _deduct_ step has always been
charged nothing on the grounds that the examiner made no judgement. There was
no way to tell, reading a finished scorecard, which of those had happened.

**The way out for a step nobody could watch:** the review screen lists every
blank step and offers **Not observed** on each, which records a required reason
and takes the step out of the point pool in both directions — it credits and
penalises nothing. A **critical** step cannot be waived: that is a skill the
candidate must demonstrate, so "did not apply" is never the right answer, and
the API rejects it. This takes nothing away from an examiner, since a blank
critical step already scored as a failure.

**What you will see:** nothing changes for a test that was already fully
marked, and no stored result is re-scored. An evaluation left part-marked when
you upgrade is not stranded — reopen it, and the review screen names the steps
that still need a call.

**If you drive the API directly** (a kiosk, an import, a script), a completion
posted with blanks will now be rejected rather than filed. Send a mark for
every non-statement step, or a `{"waived": true, "waive_reason": "..."}` on the
ones that could not be observed. Statements are exempt — they are read aloud
and mark themselves.

**Also in this release, and worth knowing if you author sheets by API:** a
criterion whose `passing_score` exceeds its `max_score`, and a `score`-type
criterion with no `max_score`, are now rejected at the write. The template
builder has always refused both in the browser; a sheet posted by a script
could previously save either, and both are silent at scoring time — the first
is a step nobody can pass, the second a step that appears scored out of
something and carries no points. Existing stored templates are untouched.

### A setup wizard stuck on a 500 is fixed by this upgrade (2026-09-12)

Only relevant if you have an installation whose **first-run setup never
finished**, returning a 500 from the setup screen with no way past it. If your
department is already set up, this changes nothing you will notice.

`onboarding_status` is meant to hold exactly one row and nothing enforced it.
Two concurrent first-run requests — which the wizard's own page load issues in
parallel — could each create one, and the reader then raised on finding two, so
`GET /api/v1/onboarding/status` returned 500 **permanently**. Recovery needed
direct database access at the one moment no account exists to sign in with.

Migration `6ab7d903fae5` **collapses the duplicate rows and adds a unique
index** so they cannot recur. The surviving row is the completed one if there
is one, otherwise the furthest-progressed — so setup resumes where it actually
got to, not where an accidental twin did. Duplicate rows are deleted; they were
partial copies of a singleton, and the survivor carries the progress.

**What to do:** nothing. If setup was stuck, reload it after upgrading and it
will continue.

### Navigation layout became a department setting (2026-09-11)

Setup has always asked whether a department wants navigation across the top or
down the side. Until now the answer reached only the browser that gave it: the
wizard wrote `localStorage`, which is where the app read it, and the copy sent
to the server was stored on the onboarding session and read by nothing. So the
officer who ran setup saw their choice and every other member saw the default,
with no screen anywhere to change it.

The answer is now stored on the organization and applies to everyone.

**What you will see on the first load after upgrading:** an existing
installation has no stored layout, so every member — including the officer
whose browser held `top` — gets the `left` default. The old value lived in one
browser's local storage and was not reachable from the server, so there was
nothing to migrate.

**What to do:** if the department wants the top bar, set it once at
**Settings → General → Profile → Navigation Layout**. It applies to every
member from their next page load. Departments already on the default need do
nothing.

### Off-list event-request preferences are settled, and it does not reverse (2026-09-10)

An event request's **date flexibility**, **venue preference** and **preferred
time of day** are fixed vocabularies that the coordinator's board and the
public status page are written against. A department could rename its own
form's option values, so stored requests could carry something else and render
as a raw slug, or as nothing. Migration `0533644945cd` settles those rows the
way intake now does: trimmed and lower-cased first, and replaced with the
fallback value only when genuinely unrecognised.

**Only values outside the vocabulary are touched.** A request whose flexibility
says "specific dates" without naming one is left alone, and **outreach types
are not touched at all**, because a type missing from today's list may be one
your department genuinely offered and has since retired.

**It does not reverse.** The original off-list text is not recorded anywhere,
so the downgrade is a no-op; the settled values are valid under the older code
too.

### Published event-request forms keep working (2026-09-09)

`events.request_pipeline.accept_public_requests` shipped read by exactly one of
the two intake paths. `POST /api/v1/event-requests/public` honoured it; the
**Forms** path — the one your own "Generate Event Request Form" button
produces, and the one the settings screen tells you to publish — never looked
at it. The same release makes the Forms path honour it too.

Left alone, that would have silently stopped community requests arriving at
every installation with a published request form, **with the toggle already
showing off and no error anywhere**.

Migration `d19b2c2ae9b9` writes down what was already true: every organization
with a **published, public** form that would actually create a request today is
recorded as accepting public event requests. It sets the flag unconditionally
for those organizations rather than only where the key is absent — a stored
`false` on such an organization cannot have meant "do not take requests from my
published form", because the toggle never controlled that form.

**Organizations with no such form are untouched** and keep the shipped default
of `false`.

**What to check:** if you publish an event-request form and do _not_ want
public submissions, the toggle now genuinely controls it — turn it off at
**Events → Settings → Public Requests → Overview** (called **Pipeline**
before 2026-11-05).

### Applicant pipeline stages are renumbered (2026-09-08)

A stage's position is not only its column on the applicant board: **Advance**
moves an applicant to the next stage in that order. Two stages could end up
sharing a position — adding a stage numbered it from the count of stages, and
deleting a middle stage left a gap — and then both the column order and where
Advance went depended on how the tie happened to break.

Migration `a3f61c8d27b4` renumbers every pipeline's stages densely, keeping the
order a coordinator currently sees and breaking a tie toward the stage created
first. Nothing is added, dropped or deleted.

**What to check:** open the applicant board. Where two stages were tied, the
column order may settle differently from what you were used to — that is the
tie being broken deliberately rather than at random. If it is not the order you
want, reorder the stages in the pipeline settings.

### Property-return reports are no longer readable department-wide (2026-09-07)

`PropertyReturnService.save_as_document` filed each generated property-return
report into the `Reports` system folder, which carries the default
`organization` visibility. Every holder of plain `documents.view` could read a
report that names a departed member, quotes the reason for the separation —
involuntary ones included — and prints their home address so the letter can be
posted.

Reports now file into a `member-separations` folder with
`FolderVisibility.LEADERSHIP`. Migration `b1e7c3a92f45` creates that folder for
organizations whose system folders were already initialised (the service's own
`initialize_system_folders` returns early for them) and moves the reports
already written into `Reports`.

**Nothing to configure.** This is listed so you know what was exposed, and to
whom, before the upgrade — and so you can **tell whoever handles separations**
that new reports are filed in the leadership-only **member-separations** folder,
not Reports.

**The downgrade restores the disclosure.** It moves the reports back to
`Reports` and drops the folders the revision created, restoring the prior state
exactly — which is correct for a schema rollback and wrong as a decision.

### Your Treasurer can now approve purchase requests (2026-09-06)

`finance.approve` and `finance.configure_approvals` are both defined and both
gate real endpoints, but **no seeded position held either**. Only `it_manager`
could reach them, and only through its `*` wildcard — the IT administrator
rather than a finance role.

**What that cost a department.** Configure a chain _without_ also granting
`finance.approve`, and every submitted request lands in `PENDING_APPROVAL` with
nobody able to action it — and the settings screen that produces that state was
itself unreachable. (With no chain configured at all, `submit_purchase_request`
also sets `PENDING_APPROVAL`, creating no approval records, for manual
approval.)

_Corrected 2026-09-25: this entry previously said that with no chain configured
a request skips approval entirely. It does not — see the `else` branch in
`FinanceService.submit_purchase_request`._

Migration `ee7390dcdf47` grants both to the Treasurer position.

**What you will see after upgrading:** the Treasurer can action the approval
chain. This does **not** enable self-approval — `FinanceService.approve_step`
calls `assert_different_person` and refuses it whoever holds the permission.
Denial is left unguarded on purpose: withdrawing your own request is not a
conflict.

**What to check.** The grant is **gated**, not unconditional: it applies only
where the position's finance grants are exactly
`{finance.view, finance.manage}` — what the registry seeded. A row already
holding either new grant, or any other finance shape, is left alone. **If you
deliberately curated your Treasurer to exactly view + manage, meaning "no
approval powers", review that position after upgrading** — nothing in the
stored row distinguishes that decision from the untouched seed.

**Then look for a backlog.** If you built a chain that nobody could action,
requests may be sitting in _Pending Approval_; the Treasurer can now work
through them.

### A call type your department named "unclassified" is renamed (2026-09-05)

`unclassified` is the slug of the synthetic bucket a call with **no** type falls
into. A department-configured type sharing it was indistinguishable from that
remainder: the call-volume report merged its calls with the untyped ones and
labelled the total "Not categorised", and the type's own name vanished from
every screen. Migration `c9f4a2b71d38` renames such a slug, deriving the new one
from your own label, and moves the calls and filed reports that point at it.

**Nothing to do** unless you had such a type — then expect its calls to reappear
under its own name.

### The Membership Coordinator rename, and two other repairs, finally run (2026-09-05)

Four earlier migrations named the `positions` table at a point in the chain
where it was still called `roles`, and an existence guard turned the resulting
crash into a silent no-op. On every department that upgraded:

- the **Membership Committee Chair** position was never renamed to **Membership
  Coordinator**;
- role-targeted department messages were never converted from position names to
  ids;
- the default **Member** position never received the equipment-check submit
  grant, **so those members lost the checklist on upgrade**.

Migration `e8a1c04f6b27` performs all three. It skips a department that already
has a Membership Coordinator, leaves a position the department created alone,
and converts message targeting **before** renaming, so a message addressed to
the old name still resolves. A message targeting a name two positions share is
left as-is, rather than silently dropping one position's members.

### Scheduling administration moved, and six addresses stop working (2026-09-05)

Everything an officer administers about the schedule is at `/scheduling/admin`,
gated by `scheduling.manage`. These addresses stop resolving, **with no
redirect** — they land on the dashboard:

| Old address                  | New address                                                      |
| ---------------------------- | ---------------------------------------------------------------- |
| `/scheduling/settings`       | `/scheduling/admin/settings/general` (and five sibling sections) |
| `/scheduling/templates`      | `/scheduling/admin/planning/templates`                           |
| `/scheduling/patterns`       | `/scheduling/admin/planning/patterns`                            |
| `/scheduling/reports`        | `/scheduling/admin/reports`                                      |
| `/scheduling/platoons`       | `/scheduling/admin/platoons`                                     |
| `/scheduling/qualifications` | `/scheduling/admin/positions`                                    |

`/scheduling/admin/settings?tab=…` still forwards to the section it names.

**The position roster was narrowed to `scheduling.manage`.** It used to accept
the training grants too, so a training officer could open
`/scheduling/admin/positions`; the page and the API behind it
(`GET /scheduling/eligibility/roster`) now both require `scheduling.manage`
alone. Grant it if that officer needs the roster.

**Update station SOPs, pinned tabs and saved links** to these addresses, and to
the eight equipment-checklist addresses retired on 2026-08-31 (below).

### Compliance percentages may rise (2026-09-05)

Two grading defects were fixed, both in the favourable direction:

- a member exempt from a requirement could never reach 100%, because the
  percentage divided by every active requirement while counting only the ones
  that applied to that member;
- a certification that is valid today but expiring soon read as a failure.

**Expect some members' percentages to go up** after upgrading. Nothing to
configure. The Compliance Matrix's **Notify** and **Assign** buttons are gone:
they had no endpoint behind them.

### Six upgrade steps take permissions away (2026-09-05)

The old onboarding position editor saved a heuristic's checkbox defaults over
the seeded position rows, and a user's permissions are the union of every
position they hold, so the difference became live grants on every department
that finished setup. Migrations `c9a5e21f7b04`, `d1c7f4a92e63`, `f3b8d0c26a17`,
`a2e9f6b04c71`, `b6e4a0d17c93` and `d5f2b8c04a19` remove them:

| Grant                                                                                   | Comes off                                                                                                                   | What those members lose                                                                                     |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `reports.view`                                                                          | Member, Firefighter                                                                                                         | Administration → Reports, and with it the Administration section itself for anyone who had nothing else     |
| `apparatus.view`                                                                        | The rank-and-file, including the membership-standing positions (Probationary, Junior, Life, Administrative, Social, Exempt) | The fleet maintenance and compliance record                                                                 |
| `integrations.view`, `medical_supplies.view`, `mobile.view`, `prospective_members.view` | Member, Firefighter, Engineer, EMT                                                                                          | Those four workspaces                                                                                       |
| `positions.view`, `reports.view`, `settings.view`, and the `apparatus.*` wildcard       | Engineer                                                                                                                    | Engineer keeps `apparatus.view` and `apparatus.maintenance`, which is what a driver/operator is seeded with |

Two steps go the other way (`f7b3c8d2e569`, `b4d1c8e37f52`): four grants are
restored on EMT positions (seeing the department's own information, its
locations and its meetings, and asking to swap a shift), and the store-order
and equipment-check-submit grants on Member.

**⚠️ The revocation is unconditional, including where you granted it on
purpose.** Nothing in a stored position row distinguishes a deliberate grant
from the setup screen's mistake — earlier attempts to tell them apart missed
every department that had switched those modules off during setup. Because
these grants expose other members' aggregated hours, training and roster data,
they are removed wherever they are found. A position your department created
itself is never touched.

**What to do:** if your department deliberately gave members Reports, or wants
them to see the fleet, **grant it again on the positions screen after
upgrading.** The lightweight `/apparatus-basic` page, shown when the Apparatus
module is off, stays open to everyone.

### Gmail and Microsoft 365 email never sent; stored OAuth fields are deleted (2026-09-03)

The settings form saved these platforms' credentials under keys the sender never
read, so every message failed with "SMTP host and from_email are required" —
after a green "Email settings saved" toast, and **in preference to** a working
server-wide SMTP configuration, because the organization's own section wins
whenever it is enabled. Both platforms now resolve host, port, encryption and
login from a fixed preset shared by the sender and the connection test.

**What to do:** re-open **Settings → Email**, confirm the From address and app
password, and press **Test Connection**, which signs in to the provider without
saving.

**Migration `e3a9c1d5b7f2` deletes the stored Gmail and Microsoft OAuth Client
ID / Client Secret values, and does not reverse.** Nothing ever read them — no
refresh token was obtained and no send path existed.

**Microsoft 365 has a deadline.** Exchange Online is retiring Basic
authentication for SMTP submission: unchanged through December 2026, disabled by
default for existing tenants at the end of it, unavailable to tenants created
after, and removed in the second half of 2027. An App Password _is_ Basic auth.
Settings → Email offers **App registration (OAuth)** alongside it; an existing
App Password configuration keeps working, and keeps its method, until you
choose to move.

### Equipment checklists moved to Inventory; eight addresses and three permissions renamed (2026-08-31)

These addresses stop resolving with no redirect. Seven land on the dashboard;
`/scheduling?tab=equipment-checks` opens Scheduling on its **Schedule** tab,
because that page still exists and ignores the removed tab:

| Old address                               | New address                                 |
| ----------------------------------------- | ------------------------------------------- |
| `/scheduling/equipment-check-templates/…` | `/inventory/admin/checklists/templates/…`   |
| `/scheduling/equipment-check-reports`     | `/inventory/admin/checklists/reports`       |
| `/scheduling/supply/expiring`             | `/inventory/admin/checklists/supply`        |
| `/scheduling/equipment`                   | `/inventory/checklists`                     |
| `/scheduling/equipment/checks`            | `/inventory/checklists/log`                 |
| `/scheduling/equipment/{id}`              | `/inventory/checklists/apparatus/{id}`      |
| `/scheduling/apparatus-inventory`         | `/inventory/checklists/apparatus-inventory` |
| `/scheduling?tab=equipment-checks`        | `/inventory/checklists/my`                  |

**Tell your crews:** members find their checks at **Operations → My
Checklists**, and officers at **Fleet Readiness** beside it. End-of-shift
reminders **already in members' bells** carry the old address; new ones point
at the right place, and the old ones age out within a few days.

**Permissions.** Migration `ff8076f4987a` renames `equipment_check.view` /
`.manage` / `.submit` to `inventory.check_view` / `.check_manage` /
`.check_submit` on every stored position, so every position keeps exactly the
authority it had. **⚠️ A position holding the `inventory.*` wildcard now also
authors and submits equipment checklists.** No seeded position holds
`inventory.*`, so this reaches only positions your department built — typically
a quartermaster. If that is wider than you intend, replace the wildcard with the
specific `inventory.` grants you want.

### Re-check four things after the August 24–31 upgrade (2026-08-31)

- **Compliance percentages.** Clearing a compliance setting and saving used to
  keep the old value, and a compliance profile with every requirement unchecked
  was graded against every department-wide requirement. Both are fixed, so a
  percentage can move — a lot, for any group meant to have no required
  certifications.
- **Any grant or fundraising report whose range ended on the day it was run.**
  It left out that day's later records; run it again.
- **Your quartermaster.** "Checkout batch" is now **Item Distribution**
  (labels only — the data is unchanged), and stock received through the reorder
  workflow can be issued, which it could not before.
- **Empty is correct here.** Member qualifications, the organizational chart and
  testing runs all start empty after the upgrade; nothing is inferred from
  ranks, positions or members.

### The Testing Checklist is a module, and it starts switched off (2026-08-27)

`/testing` stops resolving because the checklist became a module of its own and
is off unless a department enables it: **Settings → Modules → Testing
Checklist**. Marks already on the server come back when it is on. Marks kept in
the **browser** by builds older than the server-side checklist (under
`logbook.testing-checklist.v1`) have no import path — **export that run before
you upgrade**.

### Administrative members lose their operational rank, and it does not come back (2026-08-27)

Migration `a7c4e9b13f58` clears the operational rank of every member whose
class is **administrative**. A rank carries chain-of-command permissions, so an
administrative member holding one held grants that class is outside of. The
downgrade does not restore the ranks: nothing recorded which were cleared, and
putting them back would also restore ranks an officer had cleared on purpose.

**You cannot simply set the rank again** — the API refuses an administrative
member with a rank, and the edit screen disables the control. If the rank is
right for that person, change their class first.

### Four upgrade steps take permissions away from seeded positions (2026-08-27)

Each rewrites only the positions the system seeded; nothing grants the
permission back.

| Migration      | Removes              | From                                  |
| -------------- | -------------------- | ------------------------------------- |
| `31e2816df7c3` | `compliance.view`    | Member and Firefighter                |
| `a1f7c34e9b02` | `notifications.view` | Member, Firefighter and Engineer      |
| `e4f5a6b7c8d9` | `facilities.view`    | Member, Firefighter, EMT and Engineer |
| `c7e2b9a41f83` | `facilities.view`    | the chiefs, Captain and Lieutenant    |

`compliance.view` let any member read another member's admin-hours compliance,
and `notifications.view` let any member read the Send Log of every notification
the department had sent. Facilities became a leadership and facility-manager
workspace. If someone still needs one of these, grant it in Role Management.

The chiefs keep `facilities.manage`, so they lose no access.

Two steps **add** grants, again only to seeded rows. `e3b7c25f9a41` gives
`training.configure` to the Membership Coordinator, and to the seeded chief,
officer, president, safety-officer and training-officer positions that still
hold `training.manage`. `c4a91b7e2f08` gives `users.view_consents` (the
photo-use consent roster) to the Communications Officer / PIO, Historian and
Public Outreach positions, but
only where their permissions still match the shipped default — a position your
department edited is left alone.

**Facility files uploaded before this upgrade stay readable department-wide.**
Migration `a9c4e7b2f631` gates the facility document folders on the facilities
permissions, and new uploads are filed into them, but a file already stored
outside those folders is not moved. Re-attach or re-file anything sensitive —
insurance policies, leases, capital project files.

### Who receives a ballot changes (2026-08-26)

A member's single "membership type" became two facts, a **class** and a
**status**. Two ballot categories reach a different set of members:

- A **life** member now receives a `regular` ballot, which they could not
  before.
- An **administrative** member with regular standing **no longer** receives
  ballots restricted to active or life members.

The `operational` category is unchanged: it still requires the operational
class and regular standing. Check the recipient list of your next ballot; to
include administrative voters, use an override or an explicit voter list.

### Three upgrade steps do not reverse (2026-08-26)

None loses data on the way up, and each downgrade is a deliberate no-op,
because putting the old values back would do more damage than leaving them:

- `c3d4e5f6a7b8` recovers members' class and status from the membership
  "positions" onboarding used to create (Probationary, Life and so on). Nothing
  records which members it reclassified, so undoing it would also flatten
  standings a department set by hand. The positions themselves are kept.
- `d7a4e9c31b60` and `e2c8f5a71d40` settle stored crew-seat names onto one
  spelling (`EMT` becomes `ems`, which fixes EMT seats nobody could sign up
  for). Nothing records which spelling a row had.
- `b8d5f0c24a69` adds the administrative-access flag to stored crew seats.
  Older versions read the extra field without complaint.

### Rolling back past the org chart loses every additional holder (2026-08-25)

> **⚠️ This downgrade destroys data.** `a7c93f21d5b8` lets one seat on the
> organizational chart hold several people. Its downgrade restores the
> single-holder shape by keeping **each seat's first holder only**, then drops
> the holders table: every other holder is lost, and a seat whose holders came
> only from a linked position comes back **empty**. If your department has drawn
> its chart and you may roll back, write the holders down first.

### Equipment-check item types collapse from nine to four, and it does not reverse (2026-08-23)

Migration `c3f81a4d5e72` turns the old check types into four — **Level**,
**Function**, **Count** and **Expiry** (Pass/Fail, Present and Functional all
become Function; Reading joins Level). Headings and free text are untouched. It
also writes default instructions into items that had none, and leaves any
description an author wrote alone.

The downgrade leaves the types collapsed. Nothing records which of three old
names a Function item started as, and **a wrong guess renders the wrong control
on a safety checklist.** No data is lost either way.

### ID cards, label printers and the new columns start empty (2026-08-23)

- **NFC ID cards are off** until turned on at **Settings → Integrations → NFC ID
  Cards**. Grant `members.manage_id_cards` to whoever issues cards and
  `members.check_in` to whoever runs a check-in station; the upgrade grants
  neither.
- **Register your label printers** before anyone tries to print, and set
  `LABEL_PRINTER_ALLOWED_NETWORKS` — see
  [Direct label printing needs an approved network](#direct-label-printing-needs-an-approved-network-2026-09-14).
- **Several new columns deliberately start empty**, and an empty value is not a
  failed upgrade: no compartment is sealed, no earlier check-in has an
  early-arrival figure, earlier QR check-ins stay recorded as `qr_scan`,
  training submitted before this has no start time, existing email templates
  keep their own colours, no standing shift claims are inferred from anyone's
  assignments, and a department with no metric preferences gets the built-in
  metrics on each administration page.

### Two access rules tighten for officers (2026-08-23)

- **Screening compliance needs `medical_screening.view`.** Officers who saw
  medical-screening compliance on the Members administration page through
  `members.manage` alone now see it reading _unknown_, with an empty queue,
  until they hold it.
- **Schedulers are held to position eligibility.** Assigning a member to a seat
  their rank is not cleared for is refused, with the missing qualification
  named — the same rule members already met when claiming a seat.

### Seat lists and equipment checks: two steps that do not reverse (2026-08-22)

Neither loses data:

- `1eeb053d59b7` rewrites every stored seat list into one shape, expanding a
  legacy crew **count** into that many seats. Its downgrade is a no-op: the
  original count cannot be recovered from the seats, and both old and new code
  read the new shape.
- `a17c4e9d2b61` allows one equipment check per shift per template. Historical
  duplicates are detached from their shift, not deleted, and their item
  snapshots are kept. The downgrade cannot re-attach them.

**Do not downgrade past both `d6f4a13c9e20` and `4c8d7e2a91b3`.** Both widen
`shift_equipment_check_items.compartment_name` to `TEXT`; downgrading past the
second narrows it back and truncates deep compartment paths (SCHEMA-1 in
[Known Limitations](./KNOWN_LIMITATIONS.md)).

Three further migrations in this window (`7ed8593bc904`, `5c2f6a8b1d34`,
`9f6d1c2a4b70`) repair databases that were stamped as having run work they
never ran, after earlier revisions were renumbered. On a healthy database they
do nothing.

### Legal Documents and swap approval change who can do what (2026-08-20)

- **Governance → Legal Documents** needs `legal.propose` to draft and
  `legal.publish` to publish. Migration `06adc68a8b84` grants `legal.propose` to
  every position holding `settings.view` and `legal.publish` to every position
  holding `settings.manage`. Review who that reaches before anyone drafts.
- **Nobody can review a swap or time-off request they are part of**, even with
  `scheduling.manage`. If exactly one person holds `scheduling.manage` and they
  also request swaps, their own requests will wait — grant a second person.

### Rooms can nest, storage areas get barcodes, and suppliers become vendors (2026-08-16)

- `20260816_0001` lets a facility room sit inside another. Existing rooms stay
  top-level.
- `20260816_0002` gives every storage area without a barcode the next code in
  the department's `SA-` series. Codes already in use, including on retired
  areas, are skipped.
- `20260816_0003` creates one inventory vendor for every distinct free-text
  supplier name (ignoring case) and links the items and reorders that named it.
  `Galls` and `Galls Inc.` become two vendors; merge them by hand if they are
  one.

## When adding a change that can block startup

Anything that can stop an existing deployment from booting — a new critical, a
default flipped toward fail-closed, a newly enforced flag — needs an entry in
this file naming the setting and both ways out. A fresh install passing is not
evidence: these failures only ever appear on installations that already
existed.

This file is the operator-facing record and is **not** covered by the changelog
freeze: it is per-change prose that concurrent branches rarely land on at the
same offset, and an operator upgrading has nowhere else to read it.
