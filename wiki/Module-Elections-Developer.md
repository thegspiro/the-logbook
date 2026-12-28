# Elections Module — Developer Reference

Routes, API endpoints, data model and frontend architecture for the
elections module. What the module does and how departments use it is on
[Elections Module](Module-Elections).

## Pages

| URL                        | Page               | Permission                                                    |
| -------------------------- | ------------------ | ------------------------------------------------------------- |
| `/elections`               | Elections List     | Authenticated, module enabled (API requires `elections.view`) |
| `/elections/:electionId`   | Election Detail    | Authenticated, module enabled (API requires `elections.view`) |
| `/elections/settings`      | Election Settings  | `elections.manage`                                            |
| `/elections/attendance`    | Meeting Attendance | `elections.manage` (2026-11-13)                               |
| `/elections/past-meetings` | Past Meetings      | `meetings.manage` (2026-12-28)                                |
| `/ballot`                  | Ballot Voting      | Public (token-based, rate-limited)                            |

The elections list shows four summary cards — **Active Elections**, **Need
Attention** (drafts and overdue elections), **Completed** and **Total Votes
Cast** — above the election cards. A card for an election closed early shows
the real close time (`closed_at`), not the scheduled end.

### Election Detail Sections _(2026-11-15, #4297)_

`/elections/:electionId` is the **Overview**; `/elections/:electionId/<section>`
opens one section. A single splat route (`/elections/:electionId/*`, rendered
through `ElectionDetailRoute`) serves every section, so switching sections does
not remount the page or lose a vote receipt. _(2026-11-24, ELEC2-14)_ The page
is keyed by `electionId`, so moving to **another** election (the runoff chain,
a clone) does remount it: the integrity result, forensics report, paper
batches and a pending batch void no longer carry over to the new election.
Section changes push history, so
Back steps through them. A section the viewer may not open, or an unknown one,
falls back to the Overview with `replace`, so Back does not loop.

**Old links:** `ElectionDetailRoute` permanently forwards `?tab=<id>` to
`/elections/:id/<id>`, keeping other query parameters and the hash. Emailed
nomination links (`?tab=nominations`) depend on this, and the backend still
sends them. An unknown tab, including the old `?tab=overview`, opens the
Overview.

The single visibility rule is `visibleElectionSections` in
`modules/elections/electionSections.ts`:

| Path segment  | Label             | Visible to                                         |
| ------------- | ----------------- | -------------------------------------------------- |
| _(none)_      | Overview          | Everyone                                           |
| `ballot`      | Ballot            | Managers, unless cancelled                         |
| `nominations` | Nominations       | Everyone during nominations; managers in draft     |
| `candidates`  | Candidates        | Managers                                           |
| `eligibility` | Eligibility       | Managers, unless cancelled                         |
| `attendance`  | Attendance        | Managers, unless cancelled                         |
| `overrides`   | Overrides         | Managers, unless cancelled                         |
| `proxies`     | Proxy Voting      | Managers, unless cancelled                         |
| `voting`      | Cast Vote         | Everyone, while open                               |
| `results`     | Results           | Closed elections, or `results_visible_immediately` |
| `integrity`   | Integrity & Audit | Managers, while open or closed (was Forensics)     |

`ElectionWorkflowTabs` is a `<nav>` of links with `aria-current="page"` (no
longer the WAI-ARIA Tabs pattern), Overview first; members get no section
links. `ElectionHeaderCard` renders the lifecycle stepper (a named list with
`aria-current="step"`), the voting window and time left, turnout when the API
returns it, the winner rule, and the section links. Open Election, Close
Nominations, Close Election and Certified Results (PDF) moved from the controls
panel to the header beside the status badge. Integrity & Audit loads its report
on arrival, and the integrity alert banner links to it. On a phone an officer's
Overview is the meeting-night dashboard (`ElectionPhoneDashboard`, #4330);
**Details and all controls** opens the full page.

`ElectionsAreaNav` adds the **Elections pages** row (All Elections, Meeting
Attendance, Settings; short labels on a phone) to `ElectionsPage`,
`ElectionAttendancePage` and `ElectionsSettingsPage` for `elections.manage`
holders.

### Ballot Voting Page (`/ballot`)

The emailed link carries the token in the URL **fragment**
(`/ballot#token=…`), which browsers never send to a server. The page captures
the token, scrubs it from the address bar, and loads the ballot with one
`POST /elections/ballot/lookup` call. A `?token=` query string is also
accepted. Approval and multi-vote items render as checkboxes, ranked-choice
items as per-candidate rank selects; a confirmation modal summarises every
choice before the ballot is submitted atomically. A test ballot shows a
**TEST BALLOT** banner.

_(2026-11-30, ELEC2-23)_ A submit refused with "This ballot has already been
submitted" or a voting-closed message goes through the same `describeLoadError`
as the lookup and shows its card (**You've already voted**, or the closed
card) instead of the form, since a repeated submit after a lost response means
the vote is recorded. Each lookup and cast carries a sequence number, so a
second link opened before the first answers cannot land its ballot or outcome
under the new token.

---

## API Endpoints

All paths are under `/api/v1`. "manage" means `elections.manage`; "view"
means `elections.view`; "auth" means any signed-in member.

```
# Elections
GET    /elections                                   # List elections (view; includes closed_at)
POST   /elections                                   # Create election (manage)
GET    /elections/{id}                              # Get election details (view)
PATCH  /elections/{id}                              # Update election; field allowlist varies by status (manage)
DELETE /elections/{id}                              # Delete election; reason required unless draft (manage)
POST   /elections/{id}/open                         # Open voting (manage)
POST   /elections/{id}/close                        # Close voting; evaluates runoffs (manage)
POST   /elections/{id}/rollback                     # Roll back status, guarded; closed → open supersedes a filed minutes result with a dated correction (manage)
POST   /elections/{id}/clone                        # Fresh draft from this election's setup (manage)
POST   /elections/eligibility-preview               # Members a rule set would admit today, for the create form (manage)
GET    /elections/settings                          # Election settings: proxy voting, features (manage)
PATCH  /elections/settings                          # Update election settings (manage)

# Ballot building
GET    /elections/templates/ballot-items            # Built-in ballot item templates (manage)
GET    /elections/templates/saved-ballots           # List the org's saved templates (manage)
POST   /elections/templates/saved-ballots           # Save a ballot as a template; 409 on duplicate name (manage)
DELETE /elections/templates/saved-ballots/{template_id}  # Delete a saved template; 404 if not in org (manage)
GET    /elections/{id}/preview-ballot               # Preview a member's ballot (manage)
GET    /elections/{id}/printable-ballot             # Official blank paper ballot PDF (manage)

# Candidates and nominations
GET    /elections/{id}/candidates                   # List candidates; pending only in nominations or for managers (view)
POST   /elections/{id}/candidates                   # Add candidate (manage)
PATCH  /elections/{id}/candidates/{cid}             # Update candidate (manage)
DELETE /elections/{id}/candidates/{cid}             # Remove candidate (manage)
POST   /elections/{id}/write-ins/merge              # Consolidate write-in variants (manage)
POST   /elections/{id}/open-nominations             # Draft -> nomination phase (manage)
POST   /elections/{id}/close-nominations            # Nomination phase -> draft (manage)
POST   /elections/{id}/nominations                  # Nominate a member or yourself (view)
POST   /elections/{id}/nominations/{cid}/accept     # Nominee accepts (view)
POST   /elections/{id}/nominations/{cid}/decline    # Nominee declines; entry removed (view)

# Voting (in-app)
GET    /elections/{id}/eligibility                  # Current user's eligibility (auth)
GET    /elections/{id}/ballot                       # In-app ballot; ?proxy_authorization_id= for a proxy ballot (auth)
POST   /elections/{id}/ballot                       # Cast the in-app or proxy ballot atomically (auth)
GET    /elections/{id}/ballot/proxies               # Proxies the current member holds, named elections only (auth)
POST   /elections/{id}/vote                         # Cast a single vote (auth)
POST   /elections/{id}/vote/bulk                    # Cast votes atomically (auth)
POST   /elections/{id}/proxy-vote                   # Cast a vote as an authorized proxy (auth)
POST   /elections/{id}/verify-receipt               # Verify a receipt, {"receipt": …} in the body (public, rate-limited)
GET    /elections/{id}/verify-receipt               # Deprecated ?receipt= form (public, rate-limited)

# Public token ballot (no auth, rate-limited; the token always travels in
# the POST body — never a query string or path)
POST   /elections/ballot/lookup                     # Ballot + candidates, filtered to the token's eligibility snapshots
POST   /elections/ballot/vote                       # Cast one vote (method-aware)
POST   /elections/ballot/vote/bulk                  # Submit full ballot atomically (single choice, candidate_ids, or rankings)

# Results, reports and integrity
GET    /elections/{id}/results                      # Results, visibility-gated (view)
GET    /elections/{id}/stats                        # Ballot counts / turnout (manage)
GET    /elections/{id}/certified-results            # Certified results PDF, closed only (manage)
POST   /elections/{id}/send-report                  # Email results report, closed only (manage)
GET    /elections/{id}/integrity                    # Verify vote signatures (manage)
GET    /elections/{id}/forensics                    # Forensic report (manage)
DELETE /elections/{id}/votes/{vote_id}              # Void a vote; ?reason= 3-500 chars (manage)

# Ballot email and communication
POST   /elections/{id}/ballot-send-jobs             # Queue ballot emails with unique tokens, open elections only; 202, 409 while any send runs (manage)
GET    /elections/{id}/ballot-send-jobs/{job_id}    # Status of a queued ballot, reminder or package send and its outcome (manage)
POST   /elections/{id}/send-test-ballot             # Test ballot to yourself; excluded from results (manage)
GET    /elections/{id}/non-voters                   # Eligible voters who haven't voted (manage)
POST   /elections/{id}/reminder-send-jobs           # Queue a reminder with a fresh link to non-voters only; 202, 409 while any send runs (manage)
GET    /elections/{id}/package-recipients           # Prefill list for the pre-meeting package (manage)
GET    /elections/{id}/package-pdf                  # Pre-meeting package PDF; variant=member|full (manage)
POST   /elections/{id}/send-package                 # Email pre-meeting package, one message per address; synchronous, kept for API callers (manage)
POST   /elections/{id}/package-send-jobs            # Queue the same package send in the background; 202, 409 while another package send runs (manage)

# Paper ballots
POST   /elections/{id}/manual-ballots               # Record an in-room paper tally (manage)
GET    /elections/{id}/manual-ballots               # List paper batches with attestation trail (manage)
POST   /elections/{id}/manual-ballots/{batch}/attest  # Attest a batch's count; not the recorder (manage)
POST   /elections/{id}/manual-ballots/{batch}/void    # Void a mis-keyed batch (manage)

# Eligibility, attendance, overrides and proxies
GET    /elections/{id}/eligibility-roster           # Full eligibility breakdown for the secretary (manage)
GET    /elections/{id}/attendance                   # Meeting Attendance page: counts and May vote per member; start, end, meeting_type (manage)
GET    /elections/{id}/attendance/{user_id}/meetings  # One member's meetings behind the count (manage)
GET    /elections/{id}/attendees                    # List meeting check-ins (view)
POST   /elections/{id}/attendees                    # Check in an attendee (manage)
DELETE /elections/{id}/attendees/{user_id}          # Remove a check-in (manage)
POST   /elections/{id}/import-meeting-attendees     # Import check-ins from the linked meeting or event (manage)
GET    /elections/{id}/voter-overrides              # List voter overrides (manage)
POST   /elections/{id}/voter-overrides              # Grant a voter override (manage; reason 10-500 chars)
POST   /elections/{id}/voter-overrides/bulk         # Grant overrides in bulk (manage)
DELETE /elections/{id}/voter-overrides/{user_id}    # Remove an override (manage)
GET    /elections/{id}/proxy-authorizations         # List proxy authorizations (manage)
POST   /elections/{id}/proxy-authorizations         # Authorize a proxy (manage)
DELETE /elections/{id}/proxy-authorizations/{authorization_id}  # Revoke a proxy (manage)
```

**Optional workflows** are gated server-side by per-organization toggles in
`org.settings.election_features`: `nominations_enabled`,
`paper_ballots_enabled`, `reminders_enabled` and `auto_open_enabled` (each
defaults to on), plus `paper_ballot_attestations_required` (default 2).
They are read and written through `GET/PATCH /elections/settings`.

**Pre-meeting package.** `package-pdf` and `send-package` work only on draft
or open elections. `package-recipients` takes `mode=leadership` or
`mode=eligible_voters`; `package-pdf` takes `variant=member` (eligible
voters and counts) or `variant=full` (adds per-member ineligibility
detail). Each address on the edited list gets its own message with the PDF
attached, plus a copy to the sender, so the outcome names any address that was
not sent. The page queues it through `package-send-jobs` and polls the job;
`send-package` does the same send synchronously for API callers. A package
send has its own one-at-a-time guard and does not wait on a ballot send.

**Nominations-open announcement.** Opening nominations emails each opted-in
active member a separate message. `open-nominations` queues it as a
`ballot_send_jobs` row of `kind = 'announcement'` (`NominationsAnnouncementSend`,
its own one-at-a-time guard), and the election response carries the latest
one as `nominations_announcement` for election managers, which the
Nominations tab follows. A miss or an outright failure is audited
(`nominations_announcement_failed`) and emails the managers. A failed
announcement never undoes the phase change.

**Locking the election row.** Any code that reads a JSON list off
`Election` (attendees, proxy authorizations, voter overrides) and writes it
back takes `get_election(..., for_update=True)`, which adds `FOR UPDATE` and
`populate_existing` so the identity map is refreshed after the lock
(ELEC2-27, Pitfall #27).

**Paper ballots.** A recorded tally is plausibility-guarded; exceeding it
needs `allow_over_count`, which is audited. The recording officer cannot
attest their own batch, and each officer attests a batch once. Voiding a
batch requires a reason.

**Reminders.** A reminder sends a fresh ballot link to eligible
members who have not voted, with a one-hour cooldown that starts only when
a reminder is delivered.
The page queues it through `reminder-send-jobs` and polls the job, as it
does for ballot sends (the synchronous `send-ballot` and `remind-non-voters`
routes were removed on 2026-11-05, owner decision 2026-11-01: two calls to
either could race past the in-progress check); the two kinds share the `ballot_send_jobs` table and
the one-send-at-a-time guard.
The election lifecycle task queues its own sends the same way — the ballots
after an automatic open, and the pre-close reminder — so they share that
guard too, and the task never waits on a send. An automatic reminder that
fails for anyone emails the managers once per election.

**Rollback and filed minutes results.** `rollback_election` (closed → open)
calls `supersede_filed_results` (`app/services/minutes_election_filing.py`)
inside its own transaction. A result in circulated or adopted minutes, or one
filed as an addendum, keeps its row and snapshot and gains `superseded_at`,
`superseded_reason` and `superseded_by`; its `current_election_id` goes NULL.
A draft's own result is deleted. The unique key on `minutes_election_results`
is (`minutes_id`, `current_election_id`), so a superseded result does not block
the re-run's result from being filed, while two standing results for one
election cannot exist. `replaced_corrections` (`app/utils/minutes_election_corrections.py`)
links a later result to the correction it replaces, for the screen, the PDF
and both published copies, which are re-rendered in place
(`refresh_published_copies`) after a correction or any later addendum. Only a
standing result is touched, so a repeated call is a no-op. Owner decision
2026-11-01 (ELEC-49).

**Saved ballot templates** store reusable ballot configuration only —
`name` (1–200), `description`, `ballot_items` (1–250), `voting_method` and
`allow_write_ins`. The create schema forbids extra fields, so candidates,
voters, votes, tokens and attendance are never captured. Names are unique
per organization, case-insensitively (`409` on a duplicate).

Related endpoints in other modules:

```
GET    /prospective-members/prospects/{id}/election-package  # prospective_members.view|manage or elections.manage
GET    /prospective-members/election-packages                # prospective_members.view|manage or elections.manage
GET    /meetings/attendance/dashboard                        # Secretary attendance dashboard (shares the attendance window)
```

---

## Data Model

Models live in `backend/app/models/election.py`; schemas in
`backend/app/schemas/election.py`; business logic in
`backend/app/services/election_service.py`.

| Model                     | Table                        | Purpose                                                                                                      |
| ------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `Election`                | `elections`                  | The election: type, positions, `ballot_items`, `position_eligibility`, dates, status, rules, runoff links    |
| `Candidate`               | `candidates`                 | A candidate or nominee; `accepted`, `is_write_in`, `merged_into_candidate_id`, `statement`                   |
| `VotingToken`             | `voting_tokens`              | Hashed ballot token with `voter_hash`, `is_test`, `eligible_item_ids`, `eligible_positions`, `superseded_at` |
| `Vote`                    | `votes`                      | One vote row: `candidate_id`, `position`, `vote_rank`, signature, chain/receipt hashes, `vote_dedup_hash`    |
| `ManualBallotBatch`       | `manual_ballot_batches`      | A paper-tally batch: `status`, `required_attestations`, `ballots_cast`, void fields                          |
| `ManualBallotAttestation` | `manual_ballot_attestations` | One officer's attestation of a batch                                                                         |
| `SavedBallotTemplate`     | `saved_ballot_templates`     | Org-scoped reusable ballot structure; `name_key` for case-insensitive uniqueness                             |

Notable `Election` columns:

| Column                                                                                                         | Purpose                                                                                             |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `status`                                                                                                       | `draft`, `nominations`, `open`, `closed`, `cancelled`                                               |
| `voting_method`, `victory_condition`, `victory_threshold`, `victory_percentage`                                | How winners are decided                                                                             |
| `max_votes_per_position`, `seats_per_position`, `tie_policy`                                                   | Multi-vote, multi-seat and tie rules                                                                |
| `anonymous_voting`, `voter_anonymity_salt`                                                                     | Secret ballot; salt destroyed at close                                                              |
| `eligible_voters`, `eligible_roster_snapshot`                                                                  | Restricted voter list; roll frozen at open                                                          |
| `attendees`, `voter_overrides`, `proxy_authorizations`                                                         | JSON lists managed through their endpoints                                                          |
| `quorum_type`, `quorum_value`                                                                                  | Quorum rule                                                                                         |
| `enable_runoffs`, `runoff_type`, `max_runoff_rounds`, `is_runoff`, `parent_election_id`, `runoff_round`        | Runoff chain                                                                                        |
| `meeting_id`, `event_id`, `meeting_date`                                                                       | Meeting or event link                                                                               |
| `meeting_kind`, `eligibility_rules`, `eligibility_override_reason`                                             | Kind of vote, voter rules (version 2 since 2026-11-13) and the reason they differ from the defaults |
| `auto_open`, `reminder_hours_before_close`, `reminder_sent_at`, `nomination_deadline`, `nominations_closed_at` | Lifecycle automation                                                                                |
| `email_sent`, `email_sent_at`, `email_recipients`, `email_skipped_details`                                     | Ballot send record                                                                                  |
| `closed_at`, `closed_by`                                                                                       | Actual close time and actor                                                                         |
| `results_visible_immediately`, `results_revisions`                                                             | Results visibility and post-close revisions                                                         |
| `last_chain_hash`, `rollback_history`                                                                          | Integrity chain head and rollback log                                                               |

`Vote` also records `is_test`, `is_manual` / `recorded_by` / `manual_batch_id`
for paper votes, `is_proxy_vote` / `proxy_voter_id` /
`proxy_authorization_id` / `proxy_delegating_user_id` for proxy votes,
`ip_address` / `user_agent` (purged at close on anonymous elections), and
soft-delete fields `deleted_at` / `deleted_by` / `deletion_reason`.

New ordinary anonymous electronic votes store the start of their UTC hour in
`voted_at`. Their `hour:` signature authenticates both the version and the
bucket; legacy signatures still authenticate their original second-resolution
timestamp. If the signing-key cutover falls in a bucket, the integrity check
accepts legacy votes whose known time range overlaps the possible cutover, but
not ones from later hours. Existing votes, chain links and receipts are not
rewritten. Deploy the updated verifying code together with the casting code;
older versions cannot verify the new signature format.

---

## Frontend Architecture

| Location                           | Contents                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `modules/elections/routes.tsx`     | `getElectionsRoutes()` (protected) and `getElectionsPublicRoutes()` (`/ballot`)                           |
| `pages/ElectionsPage.tsx`          | List, summary cards and create form                                                                       |
| `pages/ElectionDetailPage.tsx`     | Detail page, workflow tabs, panels and modals                                                             |
| `pages/ElectionsSettingsPage.tsx`  | Election Settings, rendered through `SettingsLayout`                                                      |
| `pages/ElectionAttendancePage.tsx` | Meeting Attendance (`/elections/attendance`)                                                              |
| `pages/PastMeetingsPage.tsx`       | Past Meetings (`/elections/past-meetings`); its parts are in `modules/elections/components/pastMeetings/` |
| `pages/BallotVotingPage.tsx`       | Public token ballot                                                                                       |
| `services/electionService.ts`      | API client for every elections endpoint                                                                   |
| `types/election.ts`                | Election, ballot, candidate and result types                                                              |
| `utils/electionHelpers.ts`         | `getVictoryDescription` and other display helpers                                                         |
| `utils/electionForensics.ts`       | Forensics report formatting                                                                               |
| `constants/enums.ts`               | `VotingMethod`, `VictoryCondition`, `BallotChoice`, `RunoffType`, `QuorumType`                            |

Module components (`modules/elections/components/`):

| Component                       | Purpose                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `ElectionWorkflowTabs`          | Tabbed navigation with tab visibility based on status and permission                               |
| `EligibilityRoster`             | Secretary eligibility dashboard with search, filter, per-member detail                             |
| `PublishResultsPanel`           | Result publishing and report email                                                                 |
| `RunoffChain`                   | Multi-stage election timeline                                                                      |
| `ElectionSummaryCards`          | Metrics cards on the elections list page                                                           |
| `TypeRulesEditor`               | Per-member-type voter rules (version 2), shared by settings, create, the election and ballot items |
| `CreateVoterRulesSection`       | The create dialog's **Who may vote**: kind, customize, reason, member count                        |
| `BallotItemVoterRules`          | A ballot item's **Voter rules for this item** carve-out                                            |
| `ElectionEligibilityRulesPanel` | The election's own voter rules, kind and reason                                                    |

Shared components (`components/`): `BallotBuilder`, `CandidateManagement`,
`ElectionBallot` (in-app ballot), `ElectionResults`, `MeetingAttendance`,
`VoterOverrideManagement`, `VerifyReceipt`, and `ballot/` (`BallotItemCard`,
`ballotChoices`, `useBallotChoices`, shared by the in-app and token ballots).

`BallotBuilder` writes through `saveEdit` _(2026-12-16, #5380/#5382/#5384)_.
`PUT` replaces the whole `ballot_items` list and typing writes per keystroke,
so each change is queued as an edit function, applied to the last
server-accepted ballot when its write is sent, and the writes run one at a
time; the screen renders the accepted ballot with the queued edits on top. A
refused write drops only its own edits, so the screen falls back to the
accepted ballot. `optimistic: true` adds (template and custom items) show at
once so `usedPositions` reserves their position, while `pendingAddIds` keeps
their cards locked until the add lands; a saved-template replace runs with
`optimistic: false` under `replacingBallot`, which locks every card and
disables **Replace**. Overlapping writes had lost edits and items, and a
refused write left its edit on screen (ELEC2-22; save-on-blur and an unsaved
marker are not built).

`BallotBuilder`'s **Use Template** picker is placed by `placePopover` in
`utils/popoverPlacement.ts` _(2026-11-21)_, measured from its button on open
and on resize: it opens on the side with more room (below when neither has
160px, since overflow below can be scrolled to and overflow above the top edge
cannot), is capped to that room and scrolls inside, and is shifted
horizontally to keep both edges on screen. It had been fixed above and
right-aligned, which ran it off the top of the ballot page and off the left of
a phone. The card raises itself (`relative z-30`) while the picker is open,
because its `backdrop-blur` makes it a stacking context. `bottomNavInset` from the same module is now
also what `RowActionsMenu` and `EventComposer` read for the phone tab bar.

Detail-page panels and modals (`components/election-detail/`):
`BallotPreviewModal`, `CloneElectionModal`, `DeleteElectionModal`,
`EditDatesModal`, `ElectionCloseStamp`, `ExtendElectionModal`,
`LiveTurnoutPanel`, `MergeWriteInsModal`, `NominationsPanel`,
`PaperBallotBatchesPanel`, `PreMeetingPackageModal`,
`RecordPaperBallotsModal`, `RemindNonVotersModal`, `RollbackElectionModal`,
`SendBallotEmailsModal`.

---
