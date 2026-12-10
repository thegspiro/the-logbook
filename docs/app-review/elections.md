# Application Review — Elections (Tier B)

**Prefix:** `ELEC2` · **Iteration:** B5 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-08-21 (pass 5), 2026-10-13 (pass 6), 2026-11-24 (pass 7), 2026-11-30 (pass 8),
2026-12-05 (pass 9, for the rotation's pass 8), 2026-12-10 (pass 10, for the
rotation's pass 9)

---

## Pass 10 (2026-12-10) — the officers' write paths: merges, status races, dialogs (5 fixed, 4 flagged)

This is the rotation's pass 9; the module's own numbering runs one ahead (see
Pass 9).

**Backend:** `services/election_service.py`, `api/v1/endpoints/elections.py`
**Frontend:** `components/election-detail/` (nine dialogs, `NominationsPanel.tsx`)

### Scope

Passes 7 to 9 read the tally, the vote routes, links, proxies and eligibility.
This pass read what they left: the officers' write paths and the nomination
phase. That is the candidate routes, nominations open and close, nominate,
accept and decline, write-in merges, clone, the paper-batch attest and void,
election update and delete, and saved ballot templates. On the frontend it
read the dialogs on the election page and the nominations panel.

It did not re-read the tally, the vote routes, the token routes or the proxy
paths. Each fix has a test that was run against the unfixed code and failed
there: 3 backend merge tests (2 red), 8 backend lock tests (8 red), 16 dialog
tests (16 red) and 3 nominations tests (2 red; the third is the control).

**Route gating, re-counted:** 77 routes. 57 need `elections.manage` and 7
`elections.view` (3 of them the member's own nominate, accept and decline,
which the service limits to the nominee). 1 takes view or manage. 7 need only
sign-in: the member's own ballot, proxies, eligibility, vote, bulk vote, ballot
submit and proxy vote. 5 are public and rate-limited: lookup, vote, bulk vote,
and the receipt check as POST and GET. Every by-id candidate and batch read
goes through an org-scoped election (pitfall #14b).

### Fixed

#### ELEC2-42 — MED — Merging a write-in that already had variants lost their votes — ✅ FIXED

**Where:** `merge_write_in_candidates` in `election_service.py`.

The merge screen offers as a source any write-in that is not itself merged.
That includes one that other variants were already merged into. Merging
"bob" into "Bob B" and then "Bob B" into "Bob Baker" left a chain, and the
tally followed only one link. "bob"'s votes went to "Bob B", which had just
left the results list, so they counted for no one. The PDF, the report email
and the package sync all read the same results. In the test, 3 of 6 votes
went missing.

A merge now re-points the source's own variants to the new target in the same
step, which records a results revision on a closed election, so no chain is
left. The tally still follows one link. An earlier draft of this fix followed
stored chains when reading results instead. Devin pointed out on the pull
request that this would change a closed election's winner at deploy, with no
revision and against the result filed with the minutes. Chains stored before
this change are ELEC2-50, flagged below. Devin also found that two merges
at once could each validate before the other committed and still leave a
chain. The merge now takes the election lock, and its candidate reads are
locking reads. The variant read scans one election's candidates, behind a lock
every candidate writer takes first, so it cannot deadlock with them. Tests:
`test_election_write_in_merge_chain.py` (integration), including a stored
chain whose count must not change.

#### ELEC2-43 — LOW — The service merged a write-in into another contest — ✅ FIXED

**Where:** `election_service.py:6549`.

The merge screen keeps a merge inside one contest (W50-30), but the service did
not. A vote keeps the position it was cast in, so a variant merged into another
position's candidate counted in neither contest. Only a direct API call could
reach it. The service now refuses with "can only be merged into a candidate in
the same contest". Tests: the same file, with a same-contest control.

#### ELEC2-44 — MED — Writers that decide on an election's status read it unlocked — ✅ FIXED

**Where:** `elections.py:1922` (`update_election`), `:2280`
(`delete_election`), `:3175`, `:3275` and `:3417` (create, update and delete
candidate); `election_service.py:5296` (`create_nomination`) and `:5553`
(`respond_to_nomination`).

Open, close, rollback and nominations open/close each lock the election row.
These seven writers read it with a plain read, which does not wait for that
lock, so each could act on a status that had already changed:

- a ballot-builder save landing as Open Voting commits (it saves on every
  keystroke, ELEC2-22) changed an open election's ballot;
- a delete that read "draft" while voting opened removed an open election
  without the reason and leadership alert a non-draft delete requires;
- a candidate could be removed from a ballot that had just opened;
- a nomination, or a nominee's decline, could land after Close Nominations had
  frozen the slate. The owner closed that window on 2026-10-08 (W50-38),
  because a late decline took a candidate off a finalized ballot.

Each now reads the election with a locking read by primary key, the parent
lock the transitions take, in the same parent-first order. Test:
`test_election_status_writers_lock.py` (unit, with a mocked session that
records the statements).

#### ELEC2-45 — LOW — Election dialogs closed on Escape mid-request — ✅ FIXED

**Where:** `SendBallotEmailsModal`, `RemindNonVotersModal`,
`DeleteElectionModal`, `CloneElectionModal`, `RollbackElectionModal`,
`MergeWriteInsModal`, `PreMeetingPackageModal`, `EditDatesModal`,
`ExtendElectionModal`.

Each dialog disables Cancel while its request is in flight. Each also kept its
own Escape handler beside `useDialog`'s, so Escape still closed it. A failure
then landed in a closed dialog, and the officer could reopen it and send the
ballots, the reminder or the package again. The extra handler also made one
Escape call `onClose` twice. The extra handlers are gone, and the seven with a
busy state pass `closeOnEscape: !busy` (ELEC2-25 made the same change to the
paper-ballot dialog). Test: `electionDialogs.escape.test.tsx`.

#### ELEC2-46 — LOW — A failed nominations load read as an empty slate — ✅ FIXED

**Where:** `NominationsPanel.tsx:35`, `:136`.

A failed load showed a toast, "No nominations yet.", and a form whose nominee
list held only "Myself". A member could not tell a failure from an empty
slate, and could nominate no one else. The panel now shows an alert with Try
again in place of the form and the list. Test:
`NominationsPanel.load-error.test.tsx`, with an empty-slate control.

The member directory is loaded separately. It needs a grant the nomination
routes do not, and Devin pointed out that a member without directory access
would otherwise lose the whole panel: the slate, Accept and self-nomination.
Now a directory failure shows its own alert beside the nominee picker, which
offers only "Myself", and the rest of the panel stays usable.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **ELEC2-47 (MED) —** Two officers attesting a paper batch at once can leave it
  pending with both attestations on file. The count after the lock is a
  snapshot read (`election_service.py:6098`). Pending batches stay out of the
  results. The fix is a locking range scan or a counter column with a
  migration, so the choice is left to the owner.
- **ELEC2-48 (LOW) —** Two members nominating the same person at once can both
  succeed. `candidates` has no unique key, and the duplicate check is still a
  snapshot read after ELEC2-44's lock.
- **ELEC2-49 (LOW) —** Add Candidate ignores the frozen slate and an open
  ballot, though removal respects both.
- **ELEC2-50 (MED) —** A merge chain stored before ELEC2-42's fix still loses
  the first variant's votes. Recounting it would change a closed election's
  result. That needs an audited correction, recorded as a results revision and
  superseding the filed minutes result, so it is left to the owner.

### Open (not fixed this pass)

- `update_candidate`'s check for existing votes, which freezes a candidate's
  name and position, is still a snapshot read. ELEC2-44's lock makes the status
  check current, but the vote count is a range read, left as it is under the
  same lock guidance as ELEC2-47.
- Carried over: the proxy form's raw user IDs, the silent closing of ranking
  gaps, and the order of the link route's first error (Pass 9's Open list).
- Pass 8's ELEC2-30 to ELEC2-32 and Pass 9's ELEC2-40 and ELEC2-41 stay
  flagged.

### Verified good ✅

- **Saved ballot templates:** the 200-per-org cap locks the organization row
  and counts with a locking read; delete is org-scoped; names are unique per
  org by a normalized key.
- **Clone:** stateful fields (votes, tokens, attendees, salt, package links,
  published results) are not copied; merged variants are not copied as
  candidates.
- **Paper batches:** attest and void lock the election, then the batch, in the
  parent-first order `delete_election` uses. The recording officer cannot
  attest their own batch, and a void is stamped as a results revision.
- **Candidate edits:** null on a NOT NULL field is a 422 (`_refuse_cleared`).
  Acceptance goes through the frozen-slate check, and name and position freeze
  once a vote exists.
- **Nominee checks:** a nominee must be a current member, using `is_active`,
  which reads `ACTIVE_ACCOUNT_STATUSES` (pitfall #32), and must hold an
  office-eligible tier. A pending-nomination cap limits spam.

### Completion gate

- Backend:
  - `python -m flake8 app/ tests/`: 0 after splitting three PT018 asserts in
    the new tests.
  - `black --check app tests` and `isort --check-only app tests`: clean.
  - `pytest tests/ -k "election or ballot or vote or candidate"` against
    `intranet_test`: 1,720 passed, 1 skipped (the optional `py_vapid`). The
    first run had one failure, in `test_zeffy_sync_service.py`: an unknown
    column `donations.public_name_requested`, so the test schema was stale.
    `scripts/repair_schema.py` against `intranet_test` added the missing
    columns, and the re-run was clean.
  - Marker routing (#30b): the merge tests are integration and the lock tests
    are unit (they use no database).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `npx eslint src --max-warnings 0`: clean.
  - `npx prettier --check` on the 12 changed files: clean, after formatting
    two of them.
  - `vitest run` on `modules/elections`, `components/election-detail`,
    `ElectionDetailPage`, `ElectionsPage`, `BallotVotingPage`,
    `ElectionBallot` and `ElectionResults`: 91 files, 386 tests passed. The
    29 tree-wide `src/*.test.ts` integrity sweeps: 192 passed.
- No route was added, so the three registries of pitfall #30a are untouched.

---

## Pass 9 (2026-12-05) — the open list: 7 fixed, 2 flagged

This is the rotation's pass 8. Elections had an extra pass on 2026-11-30,
recorded below as Pass 8, so its own numbering runs one ahead.

**Backend:** `services/election_service.py`
**Frontend:** `components/ElectionBallot.tsx`, `ElectionResults.tsx`,
`ProxyVotingManagement.tsx`, `pages/BallotVotingPage.tsx`,
`ElectionDetailPage.tsx`, `modules/minutes/components/ElectionResultsPanel.tsx`

### Scope

Since Pass 8, only `6fd9d16e8` (B24) touched elections code. It cuts
`Vote.user_agent` to the column's 500 characters, and `_sign_vote` does not
sign that field, so the cut cannot break a signature. This pass took up
Pass 8's open list. Each fix has a test that was seen red on the unfixed
code; the test commits come before their fixes.

### Fixed

#### ELEC2-33 — MED — The link vote checked ranks against the election's method — ✅ FIXED

`cast_vote_with_token` validated `vote_rank` against `election.voting_method`
before it found the item, so an item with its own method override was judged
by the wrong rule:

- a ranked item in a simple-majority election refused every rank;
- a simple item in a ranked election demanded one, or accepted one.

Its "fully used" check also read only the election's method, so a ranked
item's first rank closed the token. Both routes now resolve the item's
method through one helper, `_vote_method_for_item`, which the in-app and
proxy route also use. Tests: `test_token_vote_item_method.py` (integration).

#### ELEC2-34 — LOW — The results email called a motion "Elected" — ✅ FIXED

An Approve/Deny item's leading row read "Elected", and nothing said whether
the motion carried. The row now reads "Winner", like the screens and the
certified PDF, and a "Motion passed" or "Motion failed" line follows. It
passes exactly when the Approve row is a winner, the rule the
membership-package sync uses. Tests: `test_results_email_motion_wording.py`.

#### ELEC2-35 — MED — The proxy form's labels named no field — ✅ FIXED

All four labels are now tied to their controls. The form still asks for user
IDs: no reusable member picker exists (see Open).
Test: `ProxyVotingManagement.labels.test.tsx`.

#### ELEC2-36 — LOW — A refused in-app vote left the stale ballot — ✅ FIXED

After a refusal, the ballot is read again in place, keeping the refusal on
screen. A retry therefore sends only what is still open. If that read fails
too, the message says to reload. Test: `ElectionBallot.rejected-vote.test.tsx`.

#### ELEC2-37 — LOW — A member's results did not refresh after they voted — ✅ FIXED

`ElectionResults` takes a `refreshKey`, which the detail page bumps when a
vote is cast. Test: `ElectionDetailPage.vote-refreshes-results.test.tsx`.

#### ELEC2-38 — LOW — An untitled ballot item showed as its id — ✅ FIXED

A new `utils/ballotItemLabel.ts` names it "Untitled item" in the ballot
hints, the write-in error, the confirmation summary, the results heading and
tie banner, and the filed minutes table. Tests: the `untitled-item` tests,
`ElectionResults.app-review-p8.test.tsx` and `ElectionResultsPanel.test.tsx`.

#### ELEC2-39 — LOW — The tie banner contradicted a failed quorum — ✅ FIXED

The banner now reads `quorum_met` from the results response. When quorum
failed, it says no winner is declared and the tie is not resolved, matching
the backend, which clears every winner. Tests:
`ElectionResults.app-review-p8.test.tsx`, with a quorum-met control.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **ELEC2-40 —** A tied Approve/Deny motion is carried under the default
  co-winners tie policy, and the package sync marks the applicant elected.
- **ELEC2-41 —** A motion under a failed quorum reads "Motion failed"; the
  alternative is "No valid vote".

### Open (not fixed this pass)

- The proxy form asks for raw user IDs. A picker needs a shared member-search
  component; `MemberPickerModal` reads through the inventory service.
- A gap in a ranking is closed up without saying so; the confirm summary does
  show the renumbered order.
- A rank error on the link route is now reported after the candidate and
  eligibility checks, so a voter may see a different first error.
- Pass 8's ELEC2-30 to ELEC2-32 stay as flagged.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `pytest -k "election or ballot or proxy or vote"`: 1,499 passed, 1 skipped
    (`py_vapid`); the email-wording tests with the report tests: 32 passed.
  - Marker routing (#30b): the token tests are integration, the email tests
    unit.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint src --max-warnings 0`: clean.
  - `prettier --check` on the touched directories: clean.
  - With the fixes removed, 14 new tests failed.
  - `vitest run` on elections, minutes, `components`, `pages` and `utils`:
    834 files, 8,975 tests passed.

---

## Pass 8 (2026-11-30) — casting a vote, links, proxies and lists: 7 fixed, 3 flagged

This is the rotation's pass 7. Elections had its own pass 7 six days earlier,
so this is the module's eighth.

### Scope

Nothing in elections changed since pass 7, which checked the tally and left
these paths to the security review:

- casting a vote;
- the emailed ballot links;
- proxy votes;
- eligibility.

The security review checked who may act, not whether the result is right.
This pass read those paths for correctness:

- every vote route (in-app, link, bulk link, proxy, paper);
- the link lifecycle;
- proxy grant and revoke;
- the eligibility roster and the quorum denominator;
- the attendance service and minutes filing.

It also read the voting screens and pass 7's open frontend list. Both reads
were delegated, and every finding below was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code.

### Fixed

#### ELEC2-26 — HIGH — One emailed ballot link could vote both Approve and Deny on a motion — ✅ FIXED

The in-app ballot treats an Approve/Deny motion as one answer per voter,
whatever the election's method (`_validate_vote_limits`). The two
emailed-link routes did not:

- `cast_vote_with_token` applied the election's method, so in an approval
  election, or any race allowing two votes, one link could vote Approve and
  then Deny on the same motion.
- `submit_ballot_with_token` accepted `candidate_ids` or `rankings` on a
  motion, recording both sides in one submission.

Approve and Deny are different candidates, so the unique vote key never
caught it. The tally counts every row, so the voter counted for and against
the motion, and the total grew with them. Both routes now hold a motion to
one answer: the single-vote route caps it at one vote, and the full-ballot
route refuses a multi-select or ranking on it with "Choose one answer, Approve
or Deny". Votes already stored are not changed. Tests:
`test_election_token_ballot.py::TestMethodAwareTokenVoting` →
`test_single_link_route_takes_one_answer_on_a_motion`,
`test_full_ballot_refuses_several_answers_on_a_motion`,
`test_full_ballot_refuses_a_ranking_on_a_motion`, with a control for a single
Approve.

#### ELEC2-27 — MED — Concurrent changes to an election's lists could silently lose one — ✅ FIXED

Each of these reads the election without a lock, deep-copies a JSON list,
changes one entry and writes the whole list back:

- check-in and attendee removal;
- proxy grant and revoke;
- the three voter-override writers;
- the meeting-attendee import.

Two officers working at once each wrote back their own copy, and one change
was lost behind a 200. That could drop a check-in, which decides who may vote
on attendance-required items, or let the proxy cap be passed. A revoke that
waited on a proxy vote's lock could also stamp an authorization that had
already voted. Each now locks the election row and refreshes it first, and
the revoke checks for a cast vote with a locking read. `get_election` gains an
optional `for_update`. Tests: `test_election_codex_fixes.py::TestElectionListWritersLockTheRow`.

#### ELEC2-28 — MED — The link routes checked earlier votes against a stale snapshot — ✅ FIXED

Both link routes took the election lock, then checked the member's earlier
votes with a plain read. That read answers from the snapshot taken before the
lock (pitfall #27). A vote the same member committed in the app meanwhile was
therefore missed, and a multi-seat race could take more choices than its cap.
Both reads now lock, matching `_get_user_votes(for_update=True)`. Tests:
`TestTokenRoutesReadEarlierVotesLocked`.

#### ELEC2-23 — MED — The token ballot reported a recorded vote as a failure — ✅ FIXED

A submit whose response was lost, then repeated, finds the ballot already
cast. The voter was left on the form under a red "This ballot has already been
submitted", with Submit enabled and no receipt. A submit that finds the ballot
cast or the voting closed now shows the same card the lookup does ("You've
already voted"). The inline error also carries `role="alert"`. Tests:
`BallotVotingPage.w50-errors.test.tsx` → "treats a repeated submit that finds
the ballot cast as a recorded vote", with a control for any other refusal.

#### ELEC2-24 — MED — The in-app ballot lost the receipt when the reload after voting failed — ✅ FIXED

The receipt is handed out once, with the cast. If the reload after a
successful cast failed, the ballot cleared and the receipt went with it, for
good. The failure branch now keeps the receipt on screen. Test:
`ElectionBallot.w50-receipt.test.tsx` → "keeps the receipt on screen when the
reload after the cast fails".

#### ELEC2-25 — LOW — The paper-ballot tally truncated a count, and Escape closed it mid-record — ✅ FIXED

- `parseInt` read "2.5" as 2 and recorded it without a word. A count must now
  be a whole number; anything else is named and holds Record.
- Escape closed the dialog while a batch was recording, so a failure landed in
  a closed dialog and the officer could record the batch again. Escape now
  waits for the record to finish, through `useDialog`'s own handler; the
  second handler is gone.

Tests: `RecordPaperBallotsModal.w50.test.tsx` → "refuses a count that is not
a whole number…" and "does not close on Escape while the batch is recording",
with a control for a whole count.

#### ELEC2-29 — LOW — The result bars had no accessible name — ✅ FIXED

Each bar has `role="progressbar"` and was announced as a bare percentage. It
is now named after the candidate whose share it shows. Test:
`ElectionResults.w50-label.test.tsx` → "names each bar after the candidate
whose share it shows".

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **ELEC2-30 —** Emailed links are judged against the eligibility frozen when
  the ballot was sent, not live as the owner decision of 2026-11-13 describes.
- **ELEC2-31 —** Retrying the paper-ballot request records the batch twice;
  there is no batch key (pitfall #36).
- **ELEC2-32 —** For an older election with no frozen roll, the quorum
  denominator ignores a tier's attendance threshold, which the vote check
  enforces (pitfall #29).

### Open (not fixed this pass)

- **MED:** the proxy form asks a secretary for raw user IDs, and none of its
  four labels is tied to its field.
- A rejected in-app vote leaves the stale ballot on screen; retries fail the
  same way until a reload.
- A gap in a ranking is closed up without saying so; the confirm summary does
  show the renumbered order.
- `cast_vote_with_token`'s rank check reads the election's method, not an
  item's own override, unlike the in-app route.
- From pass 7:
  - a member's results do not refresh after they vote;
  - raw ballot-item ids show where an item has no title (four places);
  - the results email labels an approved motion "Elected";
  - the tie banner can contradict a failed quorum.

### Verified good ✅

- **One vote per member:** in-app and proxy votes lock the election, then read
  earlier votes with a locking read. The unique `vote_dedup_hash` is built from
  the same voter hash on every route, so app, link and proxy votes cannot
  double.
- **Links:**
  - used, retired and expired tokens are re-checked under the row lock;
  - a reminder retires the old link only once delivery is confirmed;
  - a ballot change or a reopen retires every live link;
  - test ballots stay apart from real votes.
- **Proxies:**
  - no self-proxy;
  - one active authorization per member, and the per-proxy cap holds;
  - the absent member's eligibility and limits govern;
  - a revoked authorization is refused;
  - the member's own later vote is refused, not substituted.
- **Account status:** every roster and denominator query uses
  `ACTIVE_ACCOUNT_STATUSES` (#32).
- **Candidates:** an unaccepted candidate is refused on every route. Write-ins
  are refused on motions and when disabled.
- **Ballots:**
  - in-app all-or-nothing ballots roll back fully;
  - minutes filing is unique per minutes and election, and safe to run twice;
  - both ballots disable Cast while submitting, and a failed lookup is never
    shown as an empty ballot.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "election or ballot or proxy or vote or minutes"`: 2,484 passed,
    1 skipped (the optional `py_vapid`).
  - Marker routing (#30b): the new locking checks read source only and run in
    the no-database job; the motion tests sit in the integration module.
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest` across the election components, ballots, election pages and
    minutes: 822 passed in 144 files.
- Docs link check: 0 broken links.

---

## Pass 7 (2026-11-24) — the count itself, and the election screens: 8 fixed, 5 flagged

### Scope, stated plainly

No earlier pass checked whether the **tally is right**. Passes 1–6 and the
security review's eleven passes covered who may do what. None ran worked
examples through `_calculate_candidate_results` to see who it declares elected.
This pass did that. It also read every frontend file under
`components/election-detail/`, `modules/elections/` and `ElectionDetailPage.tsx`
for state and refresh defects.

The service is now 12,469 lines and the endpoint file 5,614. This pass read:

- the tally (`_calculate_candidate_results`, `_declare_seat_winners`,
  `_calculate_ranked_choice_results`, the write-in merge in
  `get_election_results`);
- the runoff trigger;
- the membership-package sync;
- the election screens.

It did not re-read the ballot, token, proxy or eligibility paths, which the
security review covers.

**The tally is recomputed on every read.** Results are not snapshotted at close.
Corrections after close are stamped as revisions (owner decision 2026-10-05).
So the four tally fixes below change **what past closed elections display** if
one of them hit a broken case. The owner approved this on 2026-11-24 ("fix the
clear bugs"), and the pull request says so. Each fix makes the count follow a
rule the module already states. No new rule was invented.

Each tally finding was first reproduced by a probe script against the real
service, then by a failing unit test.

### ELEC2-10 — HIGH — A one-seat race could declare two winners — ✅ FIXED

**Seen:** an approval election, one seat, majority: 8 of 10 approve A and 7 of
10 approve B. Both are over the majority bar, and **both were marked elected to
the one seat**. A threshold race of 3 votes did the same (A 5, B 4). Only
multi-seat races went through `_declare_seat_winners`, which caps winners at the
seat count and applies the tie policy. The majority, supermajority and threshold
branches marked every qualifier.

**Fix:** those three branches now go through `_declare_seat_winners` with one
seat. Qualifiers tied for the seat follow `tie_policy`, as multi-seat ties
already did. `election_service.py`, in `_calculate_candidate_results`.

### ELEC2-11 — HIGH — A motion inside a ranked-choice election was counted by instant runoff — ✅ FIXED

**Seen:** `contest_is_ranked` says an Approve/Deny item is never ranked. The
tally checked only the election's voting method, so a motion on a ranked-choice
ballot went through instant runoff:

- a 5–5 split was "carried", its tie broken by candidate id;
- a 67% motion passed at 6 to 4, because instant runoff ignores the item's
  victory condition.

**Fix:** an approval item takes the plurality/threshold path and one seat,
whatever the election's method.

### ELEC2-12 — HIGH — A merged write-in split its paper ballot apart — ✅ FIXED

**Seen:** merging write-in variants ("Smyth" into "Smith") copies each affected
vote with the target's id. The copy dropped `paper_ballot_id`, and instant
runoff groups a ranked paper sheet by that id. So every row of a sheet carrying
a merged write-in became a ballot of its own, and its lower rankings counted as
first choices.

Worked example: 7 sheets — 3× Smyth>King, 1× Jones>King, 3× King>Jones. King
should win 4 to 3. Before the fix he was counted 6.

**Fix:** `_remap_merged_votes` copies every field the count reads.

### ELEC2-13 — HIGH — A membership package's status ignored the result — ✅ FIXED

**Seen:** `_sync_package_statuses` re-counted Approve against Deny itself, so it
ignored the item's victory condition, quorum and write-in merges. A 67%
membership vote at 6 to 4 was reported **failed** on the results screen, the
certified PDF and the report email, while the prospect's package was set to
**elected**. An advisory vote that missed quorum elected too.

**Fix:** the sync reads `get_election_results` and takes the Approve row's
`is_winner` (pitfall #29).

### ELEC2-14 — HIGH — Moving to another election kept the last one's page state — ✅ FIXED

**Seen (read from code, then reproduced in a test):** `ElectionDetailRoute`
rendered `ElectionDetailPage` without a key. Moving to another election through
the runoff chain or a clone reused the instance, so these stayed on screen
against the new election:

- the integrity result;
- the forensics report;
- the paper batches;
- a pending batch void.

The pending void would have been sent with the new election's id.

**Fix:** the page is keyed by `electionId`.

### ELEC2-15 — MED — Void Batch disappeared once the election closed — ✅ FIXED

The backend never gates a batch void on status, and post-close corrections are
kept and marked as revisions (owner decision 2026-10-05). The panel hid the
button whenever the election was not open, so the screen offered no way to make
the correction the owner decided to keep. Attesting stays open-only, matching
the backend. `PaperBallotBatchesPanel.tsx`.

### ELEC2-16 — LOW — Voiding a vote left the revised-results banner stale — ✅ FIXED

The batch void re-fetched the election; the single-vote void refreshed only the
forensics report. A void after close stamps a revision on the election, so the
banner did not show it until a reload. `handleVoidVote` now re-fetches.

### ELEC2-17 — LOW — Live Turnout could disagree with the results about quorum — ✅ FIXED

The panel compared the backend's two-decimal turnout with a target it worked out
itself. The results call compares the raw voter count (count quorum) or the raw
ratio (percentage quorum). Two examples:

- 7 of 30 against a 7-voter quorum read "progress" (23.33 < 23.333…);
- 2 of 3 against 66.67% read "MET" while the results said not met.

The panel now makes the same comparison as the results call (pitfall #29).

### Flagged for the owner (in `docs/KNOWN_LIMITATIONS.md`)

- **ELEC2-18 (HIGH)** — **Instant-runoff ties are settled by candidate id.**
  When two candidates tie for elimination, the one with the lower UUID goes out
  (`_calculate_ranked_choice_results`, the elimination step). `tie_policy` is
  not consulted. The tie is not reported. Which rule settles it (bylaws, lot,
  prior-round count, a runoff) is a bylaw decision.
- **ELEC2-19 (MED)** — **Percentages on paper-only approval and multi-seat
  races can be inflated.** When a paper batch carries no attested
  `ballots_cast`, the denominator falls back to the largest candidate's tally,
  so a majority bar is measured against too few ballots. Requiring the
  attestation, or reporting the race as unverifiable, changes what an officer
  must enter.
- **ELEC2-20 (MED)** — **The runoff rules disagree with the tie policy.**
  - Runoffs fire on `enable_runoffs` whatever `tie_policy` says.
  - A quorum failure creates a top-two runoff.
  - Unfilled seats in a multi-seat race get no runoff.
  - A tie at the runoff cut-line is settled silently.
  - Corrections after close re-run neither the runoff check nor the package
    sync.
- **ELEC2-21 (MED)** — **Ranked-choice results show the last round only.**
  Instant runoff ignores the victory condition. Eliminated candidates show 0
  votes, with no round history. `total_votes` counts rows rather than ballots.
  What a ranked-choice result should display is a product decision.
- **ELEC2-22 (MED)** — **The ballot builder saves on every keystroke and does
  not roll back.** `handleUpdateItem` sends the whole ballot on each change.
  Responses can land out of order, and a failed save leaves the edit on screen
  as if saved. Saving on blur or debouncing changes when edits take effect.

### Open, LOW (not flagged)

- Exactly two-thirds fails the default 67% supermajority bar.
- Abstentions are not stored.
- Approve/Deny rows are labelled "Elected".
- The tie banner can contradict a failed quorum.
- `RecordPaperBallotsModal` parses counts with `parseInt`, and Escape closes it
  while it is recording.
- The results progress bar has no accessible name.
- The attendance table has no table-fit spec.
- A member's results do not refresh after they vote.
- Raw ballot-item ids are shown in two places.

### Mechanical checks

- **Route gating:** 76 routes, broken down as follows:
  - 56 `elections.manage`;
  - 7 `elections.view`;
  - 1 view-or-manage;
  - 7 sign-in only — the member's own ballot, eligibility, vote and proxy
    routes;
  - 5 public — ballot lookup, vote, bulk vote, and both receipt checks. Each is
    documented as public and rate-limited by `_ballot_read_rate_limit` /
    `_ballot_vote_rate_limit`.
- **Updates:** no raw `setattr` update loops in the module.
- **Pass 6 flags still open:** ELEC2-8 (`has_user_voted` has no caller) and
  ELEC2-9 (seven unread `default_*` settings).

### Completion gate (pass 7)

| Check                                        | Result                                                       |
| -------------------------------------------- | ------------------------------------------------------------ |
| election-named backend tests                 | ✅ **1,070 passed**, 1 skipped (optional `pywebpush`)        |
| new tests                                    | ✅ 9 backend + 7 frontend, each seen to fail on the old code |
| `flake8` / `black` / `isort` (changed files) | ✅ clean                                                     |
| mypy ratchet                                 | ✅ 0 errors, matching the baseline                           |
| elections frontend tests                     | ✅ 260 passed (68 files)                                     |
| `npm run typecheck` / `npm run lint`         | ✅ 0 errors / 0 warnings                                     |

The first typecheck failed on `leaflet` in `CrrZipMap.tsx`, a file this change
does not touch. The package is declared, but the local `node_modules` predated
it. `npm ci` from the lockfile fixed it, and the lockfile is unchanged.

---

## Pass 6 (2026-10-13) — the write paths, the new ballot contract, and what nothing reads: 1 fixed, 2 flagged

### Scope, stated plainly

Pass 5 saw a module of **46 routes and a 4,616-line service**. It is now **69
routes, a 11,208-line service, 2,040 lines of schemas and ~11,155 frontend lines
across 96 files** — most of that growth is surface no app-review pass has opened.
This pass does not claim to have read it. It also did not redo the backend's
security lens: `docs/security-review/ELEC-06-elections-ballots.md` ran its eighth
pass on these files the same day (PR #3142: real delta read, 0 fixed, 0 flagged),
and a second pass over the same ground would have spent the iteration
re-reading cleared work.

**Read, in the lenses that found real defects on facilities:**

- every **update path**, backend and frontend — `update_election`,
  `update_candidate`, the organization settings save, and all four frontend
  `updateElection` call sites, `updateCandidate`, and the create form;
- the **contract of the four new in-app ballot routes** against the frontend
  types, field by field;
- every use of the **browser clock** in the election screens (pitfall #29);
- **dead code** across all 151 definitions in `election_service.py`;
- the documented route counts and the one wiki claim the settings finding
  turned on.

**Not read, and so not reviewed here:** the service's business logic (tallying,
runoffs, quorum, forensics, the hash chain) — security-review territory, and
cleared by it today; the results, forensics and manual-ballot screens'
rendering; `BallotBuilder`'s internals beyond its save call; accessibility and
mobile layout of the 96 files. A clean result from this pass says nothing about
those.

### ELEC2-7 — LOW correctness — an explicit `null` for a NOT NULL column answers 500, not 4xx — ✅ FIXED

`ElectionUpdate` and `CandidateUpdate` type every field `Optional` so a PATCH may
omit it, and both handlers dump with `exclude_unset`, so a field that _was_ sent —
a `null` included — reaches the write. For a nullable column that is a clear. For
a NOT NULL column it can only be a mistake, and nothing refused it.

Reproduced through the real handlers against the real schema before changing
anything, one field at a time:

| Handler            | Field(s)                                                                                                                                                                                                                                                                         | Outcome on the unmodified code                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `update_election`  | 14 fields: `title`, `election_type`, `anonymous_voting`, `allow_write_ins`, `max_votes_per_position`, `seats_per_position`, `voting_method`, `victory_condition`, `enable_runoffs`, `runoff_type`, `max_runoff_rounds`, `results_visible_immediately`, `auto_open`, `tie_policy` | `IntegrityError` (MySQL 1048) at commit — a 500                                                                |
| `update_election`  | `start_date`, `end_date`                                                                                                                                                                                                                                                         | `TypeError` from `update_data["end_date"] <= update_data["start_date"]` — a 500, and raised _before_ the write |
| `update_election`  | `quorum_type`                                                                                                                                                                                                                                                                    | already refused cleanly (the only one that was)                                                                |
| `update_candidate` | `name`, `display_order`                                                                                                                                                                                                                                                          | `IntegrityError` — a 500                                                                                       |
| `update_candidate` | `accepted`                                                                                                                                                                                                                                                                       | already refused: the handler's own explicit `400`                                                              |

**Severity is LOW because the UI cannot send these.** The frontend
`ElectionUpdate` and `CandidateUpdate` types carry no `| null` on any NOT NULL
field, and every call site sends a real value behind an emptiness check
(`handleExtendElection`, `handleEditDates`, `saveItems`, the candidate edit).
Only a direct API client can trigger it, and what it gets is a 500 and a
server-side stack trace in place of a message naming the field. Nothing is
corrupted: the transaction fails and rolls back.

**Fix — in the schemas, not the handlers.** A null is a _request_ error, and
`ElectionUpdate`/`CandidateUpdate` already carry validators. A
`model_validator(mode="after")` on each now refuses an explicit null for the
listed fields with a 422 that names every offender (`end_date, title cannot be
null; leave the field out to keep its current value`), before any handler logic
runs. Converting the two `setattr` loops to `apply_updates` was the alternative,
and was rejected: it would not have covered the date fields, which fail earlier
in a comparison, and it would have meant wrapping `ValueError` in two long
handlers.

- `accepted` is deliberately **not** in `CANDIDATE_UPDATE_REQUIRED_FIELDS`: the
  handler refuses it with its own message after routing acceptance through the
  service, and an existing test depends on that. Listing it would make that guard
  dead code.
- The required sets are hand-kept, because the schema cannot see the column.
  `test_election_update_required_fields.py` (database-free, `unit`) derives the
  NOT NULL set from the models and fails if either set drifts, and the
  integration test's parametrization is itself derived from the model — a new NOT
  NULL column becomes a new failing case the day it is added.
- **Positive halves**, so a validator that refused every null would not pass:
  a null for a _nullable_ column (`description` on an election, `statement` on a
  candidate) still clears it, through the real handlers.

**Verification:** 22 integration tests + 7 unit tests, reproduced failing first
(16 of 17 election fields and 2 of 3 candidate fields failed on the unmodified
code). Mutation-tested: disabling the election validator brings back exactly the
16 failures, disabling the candidate validator brings back exactly `name` and
`display_order`. Marker routing checked by collection: 7 tests under the unit
job's expression, 22 under `integration` (pitfall #30b).

### ELEC2-8 — LOW — `ElectionService.has_user_voted` has no production caller — 🚩 FLAGGED

An AST scan of every definition in `election_service.py` against every `Name`,
`Attribute` and string-dispatch reference in `app/`, `scripts/` and `main.py`
found **one** unreferenced definition out of 151: `has_user_voted`
(`election_service.py`, ~line 9502). Its only mentions are a docstring that lists
it among the readers of the shared voter-identity filter, and
`test_election_voting_flow.py`. The scan was repeated with real code references
only after a text-match version returned zero — a comment mentioning a name had
been counting as a use.

**Left in place deliberately.** It lives in the file that hash-chains votes, and
its test is also one of the few that exercise the anonymous-voting identity
filter end to end (`test_has_user_voted_before_and_after`). Deleting the method
and its test removes that coverage for no functional gain; if it is removed, the
identity-filter case needs a new home first. A maintainer's call.

### ELEC2-9 — LOW — seven `default_*` election settings are accepted, stored and returned, and nothing reads them — 🚩 FLAGGED

`PATCH /elections/settings` accepts `default_voting_method`,
`default_victory_condition`, `default_victory_percentage`,
`default_anonymous_voting`, `default_allow_write_ins`, `default_quorum_type` and
`default_quorum_value`, stores them under `org.settings["election_defaults"]`, and
`GET` returns them. Nothing else reads that key — not the service, not the create
path, not any frontend code — and the settings screen renders no control for any
of them. `wiki/Module-Elections.md` states the intended behaviour: _"there are no
organization-wide election defaults."_

The harm is to the contract, not a screen: a client that sets
`default_voting_method` gets a 200 and sees the value echoed back, while the next
election still starts as simple majority. CLAUDE.md pitfall #19, API-only form.
Removing the fields, wiring a reader, or documenting them as reserved are all
product or API decisions, so this is an owner decision recorded in
`docs/KNOWN_LIMITATIONS.md` with the three options.

### Verified good ✅

Each of these was checked with something that could have failed the other way.

- **The `update_election` allowlist matches the schema exactly** — 30 fields
  each, nothing silently dropped, no dead entries. (`test_election_update_allowlist.py`
  already locks this; re-derived here rather than inherited.)
- **The frontend's update payloads clear correctly.** The meeting-link edit sends
  explicit nulls for all three nullable columns, with a comment explaining why;
  the candidate edit uses `blankToNull` for `position` and `statement`; the
  create payloads use `|| undefined`; the create form's only blank optional
  string, `description`, is trimmed to `undefined` at submit and everything else
  starts with a real value. The `?? null` hits are all on API-returned values.
- **The in-app ballot contract matches field for field.** The four new routes'
  response models (`MemberBallotResponse`, `BallotSubmissionResponse`,
  `MyProxyAuthorizationsResponse`, `VoteReceiptResponse`) and their nested models
  have identical key sets to the frontend interfaces; the schemas carry no
  `alias_generator`, so the wire is snake_case and the types are too (pitfall
  #5). `BallotElection` is identical to `BallotElectionResponse`, and
  `ElectionBallot.tsx` reads no candidate field the route omits.
- **The browser clock is advisory, never authoritative** (pitfall #29). The
  open-election confirmation and the extend-voting modal compare instants in
  milliseconds rather than wall-clock strings, only gate a warning, and the
  open handler reports the server's returned `start_date` as the real outcome.
- **The settings save deep-copies before reassigning** (pitfall #12), and the
  service's reader of `max_proxies_per_person` degrades a bad stored value to the
  default instead of raising (pitfall #19) — so an explicit null stored by the
  settings endpoint is harmless there.
- **Route gating:** 69 routes in `elections.py`; not re-enumerated this pass,
  because the same-day security review enumerated them.

### Observation (not actioned)

`MemberBallotResponse.candidates` is typed as the full `Candidate`, which
declares `vote_count`, `nominated_by`, `user_id` and `accepted_on_behalf_*` —
fields the ballot route deliberately never sends. No reader touches them today.
A narrow `BallotCandidate` type, matching the backend's `BallotCandidateResponse`
the way `BallotElection` already matches `BallotElectionResponse`, would let the
compiler catch the first reader that does.

### Documentation

The route counts in `docs/module-audit/elections.md` and this file's Pass 1
section are explicitly dated ("46 endpoints", "65 endpoints incl. …
at iteration-5 audit time"), so they are historical rather than wrong. Current
size: 69 routes, 4,618-line endpoint file, 11,208-line service.

### Process note

A first run of the election test suite failed one test, in
`test_storefront_service.py`. My `-k election` expression had matched it because
"s-**election**" contains "election". It was unrelated to this change — but the
failure was a real `(1054, "Unknown column 'users.dashboard_pulse'")` from a
local schema built before `main` gained that column, which is the stale-schema
signature `CHECKLIST.md` describes. The schema was rebuilt
(`alembic upgrade head` + `repair_schema.py`) and the full election run repeated
rather than waving it off as unrelated.

### Completion gate (pass 6)

| Check                                | Result                                                          |
| ------------------------------------ | --------------------------------------------------------------- |
| election-named backend tests         | ✅ **807 passed**, 1 skipped (an unrelated optional dependency) |
| new tests                            | ✅ 22 integration + 7 unit; failing first, mutation-tested      |
| `flake8 app/ tests/`                 | ✅ 0 violations                                                 |
| `black --check app/ tests/`          | ✅ 1,627 files unchanged                                        |
| `isort --check-only` (changed files) | ✅ clean                                                        |
| `npm run typecheck` / `npm run lint` | ✅ 0 errors / clean (no frontend file changed)                  |

---

## Pass 5 (2026-08-21) — public ballot input and write-in authorization

Reviewed the authenticated management/voting routes and all public token routes
from request validation through persistence. Tenant scoping, token hashing,
eligibility snapshots, candidate ownership checks, rate limiting, vote deduplication,
and anonymous-vote metadata purging remain intact.

### ELEC2-3 — MEDIUM — Disabled write-ins accepted by token bulk ballot — ✅ FIXED

The public bulk-ballot service created a write-in candidate whenever the payload
selected `write_in`, but did not enforce the election's `allow_write_ins` setting.
A token holder could therefore add and vote for a write-in candidate even when the
ballot UI hid that option. The service now rejects the selection before creating a
candidate when write-ins are disabled; a database-backed regression test covers the
disabled setting.

### ELEC2-4 — LOW — Public ballot payloads lacked defensive size/uniqueness bounds — ✅ FIXED

Token strings, ballot lists, item ids, choices, and write-in names were accepted
without complete request-layer bounds. Duplicate entries for one ballot item were
also ambiguous and unnecessarily exercised persistence-level deduplication. Public
token credentials are now capped at 256 characters; ballot submissions at 250
items; item ids at the persisted 100-character safe format; choices/write-ins at
200 characters; and duplicate item entries are rejected. Authenticated bulk votes
receive the same 250-entry cap.

### ELEC2-5 — HIGH — Token submissions did not serialize lifecycle/replay checks — ✅ FIXED

Authenticated voting already locked the election row before eligibility and
duplicate checks, but both token write paths validated before taking any row lock.
Two concurrent requests could therefore validate the same unused token, and
concurrent ballots could update `last_chain_hash` from the same predecessor,
forking the tamper-evident vote chain. Token submissions now lock the election and
token rows, in that order, then re-check token use/expiry and election status/window
under the locks before inspecting candidates or creating votes. Focused DB-free
tests cover a token consumed and an election closed between optimistic validation
and lock acquisition.

### ELEC2-6 — LOW — Public schemas silently discarded unexpected fields — ✅ FIXED

The single-token vote schema inherited the authenticated `VoteCreate` payload,
requiring an `election_id` that the service ignored in favor of the token's bound
election. Public ballot models also used Pydantic's default behavior of silently
discarding unknown keys. The token vote now declares only the fields it consumes,
and all public token/ballot request layers reject extra fields rather than accepting
ambiguous or security-looking client input.

**Completion gate (pass 5):** focused DB-free tests 9 passed; black and flake8
clean. The database-backed regression test could not run locally because MySQL was
not available on `localhost:3306`.

---

## Pass 4 (2026-08-09) — invariants re-verified; 2 E712 the pass-3 sweep missed

Re-verified the headline invariants hold (`create_candidate` `user_id`
`assert_in_org`; `CandidateUpdate` exposes no FK fields; `get_client_ip` at every
site; `'/elections'` in `UNCACHEABLE_PREFIXES`; the `status` enum column is
enum-typed in the schemas, so the latent-500 lens stays clean).

### ELEC2-2 — NIT — 2 `== True  # noqa: E712` the pass-3 sweep missed — ✅ FIXED

Pass 3's ELEC2-1 swept the 31 E712 comparisons in **`election_service.py`** and
claimed "every E712 noqa from the module," but two survived in the **endpoint**
file `api/v1/endpoints/elections.py` (`Candidate.accepted == True  # noqa: E712`
at lines 409 and 3504 — the accepted-candidates filter in two list paths).
`Candidate.accepted` is a plain `Boolean` column, so `.is_(True)` is the
behavior-neutral conversion (Pitfall #10). Swept both; the module (service **and**
endpoints) is now fully E712-free.

**Completion gate (pass 4):** `flake8` 0 · `black --check` clean · `tsc --noEmit`
n/a (no frontend change) · elections DB-free tests unaffected (the sweep changes
only boolean-predicate SQL syntax, never which rows match).

---

## Pass 3 (2026-08-09) — invariants re-verified; the deferred E712 sweep, done

Re-verified the module's headline invariants still hold, then swept the one
standing style item passes 1–2 had deferred.

**Re-verified:** `create_candidate`'s `user_id` validation via `assert_in_org`
(elections.py:1716) intact; `CandidateUpdate` still exposes **no FK fields** (the
update-bypass vector stays closed); the AXC-1 IP fix holds (`get_client_ip` at 6
sites, `request.client.host` at 0); `'/elections'` remains in
`UNCACHEABLE_PREFIXES`. Latent-500 lens clean: the module's only enum column
(`status`) is properly enum-typed in the schemas (no free-string→ENUM 500 path).

### ELEC2-1 — NIT — 31 `== True/False  # noqa: E712` suppressions swept — ✅ FIXED

Passes 1–2 deferred this deliberately, citing churn/risk in the codebase's most
security-critical file (hash-chained audit, ballot forensics). On closer analysis
the risk is churn, not semantics: all 31 are `.where(<boolean flag> == True/False)`
on `User.is_active` / `Vote.is_test` / `Vote.is_manual` / `VotingToken.used` /
`Candidate.accepted` / `Candidate.is_write_in` — the `.is_(True)`/`.is_(False)`
conversion changes only the SQL boolean-predicate syntax, never which rows match, so
it cannot affect vote counting, dedup, or the hash-chain (which operate on data
values, not on this WHERE syntax). Swept all 31 (Pitfall #10), removing every E712
noqa from the module — now consistent with the B2/B3/B4 sweeps. flake8/black clean;
82 non-DB election tests pass unchanged.

### Future development (unchanged)

The prior audits enumerated the remaining product/feature decisions; no further
code work identified. The R-D2 audit-log-IP residual note stands (pre-change
anonymous-election audit rows keep voter IPs by hash-chain design — tamper-evidence
over scrubbing).

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit` 0
(no frontend change) · eslint unaffected · elections tests **82 passed** (all
DB-free; the 121 `db_session` errors are the known no-MySQL fixture failures,
unchanged by this behavior-neutral sweep).

---

## Pass 2 (2026-08-06) — clean-module verification, no code change

Ran the elections FK surface through the four lenses that have been productive
across B1–B4 (update-bypass, projection read-leak, MS2-4 unpopulated names, and
newer FK-input paths beyond the create cluster). **Every one comes back clean** —
a real result for the most-audited module in the codebase, not a rubber stamp.

- **Candidate update-bypass — not present.** `create_candidate` validates
  `user_id` via `assert_in_org` (pass 1), and `CandidateUpdate` exposes **no FK
  fields at all** (only name/position/statement/photo/accepted/display_order), so
  the blind `setattr` loop in `update_candidate` has nothing org-sensitive to
  reassign — `user_id`/`election_id` cannot be changed post-create. This is the
  B2 operator pattern (update omits the FK), verified here.
- **Projection read-leak — not present.** `CandidateResponse` is scalar-only
  (`user_id`, `nominated_by` as bare ids; `name` is the candidate's own stored
  column). No `User` relationship is eager-loaded into a candidate response, so
  there is no AP2-1/INV2-1 member-name leak vector.
- **MS2-4 — not present.** The one place that could exhibit it — the manual-ballot
  batch listing, whose schema declares `recorded_by_name` / attestation `name` /
  `candidate_name` — **populates them correctly**: `list_manual_ballot_batches`
  batch-resolves the recorder/attestor names (service 3318-3326) and joins the
  candidate name (3298), rather than returning a bare ORM row. The MS2-4 pattern
  done right.
- **The newer FK-input paths validate in-org.** `create_nomination` requires the
  `nominee_user_id` to be an **active member of the caller's org** (service
  2800-2808); `merge_write_in_candidates` resolves every source/target id under an
  org-scoped election via `election_id == X AND id IN (…)`, so a foreign candidate
  id falls out as "missing" (3546-3554). Both fail closed.

One minor observation (not fixed, consistent with INV2-2): `election_service.py`
carries ~31 `== True/False # noqa: E712` suppressions. They are suppressed
(flake8 is clean) and this is the codebase's most security-critical file
(hash-chained audit, ballot forensics) — a pure-style sweep with no other change
here is not worth the churn/risk; recorded as a standalone cleanup.

**No code changed.** The verifications above are the deliverable, same disposition
as pass 1 (and the same shape as the B20 finance / B26 public-portal clean passes).

---

## Pass 1 (2026-08-06)

**Prefix:** `ELEC2` · **Iteration:** B5 · **Reviewed:** 2026-08-06

**Backend:** `app/api/v1/endpoints/elections.py` (2,721 L, 46 endpoints),
`app/services/election_service.py` (4,616 L), `quorum_service.py`
**Frontend:** `modules/elections`
**Prior audit:** `docs/module-audit/elections.md` — the most heavily reviewed
module in the codebase: iteration 5 (security-critical), plus a full 2026-07
follow-up (R-1…R-13) and a practical-workflow pass (R-D1…R-D5).

---

## Scope

Tier B on the most-audited module. Rather than re-derive the two exhaustive
security passes, this iteration **verified their fixes still hold**, resolved
the one finding the tracker still listed open (ELEC-7), and applied the broader
lens (dead code, docs, frontend pitfalls, and consistency with the AXC-1 sweep
this review made earlier).

**No code change was needed — the module is clean.** That is a real outcome for
the surface that has had the most scrutiny, not a shallow pass; the verifications
below are the deliverable.

## Findings

### ELEC-7 — LOW — `create_candidate` user_id unvalidated — ✅ ALREADY FIXED (doc corrected)

The tracker listed this XC-1 gap as open. It is **fixed**: `create_candidate`
(`elections.py:1669`) resolves the election org-scoped, then validates
`candidate.user_id` via the shared `assert_in_org` helper with `allow_none=True`
(write-ins) and `ValueError → 400`. This landed in the zero-trust review; the
module-audit entry had simply never been ticked. Corrected there.

With ELEC-7 closed, **every** elections finding across all three prior passes is
resolved.

## Verified good ✅ (re-confirmed this pass)

- **AXC-1 fix holds.** The vote-recording paths use `get_client_ip(request)`
  (5 sites), not `request.client.host` (0) — the earlier cross-cutting sweep is
  intact, so per-vote IPs (which feed the fraud detection documented in
  `BALLOT_FORENSICS_GUIDE.md`) resolve to the real client behind the proxy.
- **ELEC-7 XC-1 closed** (above).
- **No dead code.** An AST unreferenced-private scan flagged only
  `_notify_leadership_of_deletion`, which is a false positive — it's called from
  `elections.py:992` (the scan was service-file-local). ELEC-9's genuinely dead
  max-votes branch was already removed in iteration 5.
- **No TODO/FIXME markers** anywhere in the module.
- **Frontend clean:** no Pitfall #1 (`??` on outgoing form values), no banned
  date APIs (`toLocaleDateString`/`date-fns`), and the R-10e cache fix is intact
  — `'/elections'` (no trailing slash) is in `UNCACHEABLE_PREFIXES`, so the list
  endpoint is excluded.
- **The headline security invariants from the prior passes remain in place** by
  inspection: 512-bit tokens hashed at rest (ELEC-5), anonymous-ballot IP purge
  at close (ELEC-6), the eligibility gate on `cast_vote` (ELEC-1), the
  org-scoped candidate update/delete (ELEC-2), the method-aware dedup hash
  (ELEC-3), and the rollback-double-vote guard (ELEC-4).

## Duplication

None found beyond the deliberate shared-source-of-truth the R-7 fix introduced
(`annotate_ballot_items_for_user`, from which the eligibility filter derives) —
which is _de_-duplication, the correct direction.

## Dead code

None (see the false-positive note above).

## Documentation

- `docs/module-audit/elections.md`: ELEC-7 corrected to fixed.
- `BALLOT_FORENSICS_GUIDE.md` remains accurate; note its dependence on the
  AXC-1 IP fix (verified holding) — a reader relying on `suspicious_ips` needs
  `TRUSTED_PROXY_IPS` set, the deployment caveat recorded in
  [`CROSS-CUTTING.md`](./CROSS-CUTTING.md).

## Future development

The prior audits already enumerated the design decisions. The one forward note
this pass adds:

1. **The audit-log IP residual (R-D2) is permanent by design** — voter-action
   audit rows written before the `_audit_ip` change keep their IPs because
   `ip_address` is in the hash-chain input. That is correct (tamper-evidence
   over scrubbing), but it means a pre-change anonymous election's audit trail
   still carries voter IPs. Worth a one-line note in the operator/forensics docs
   so it isn't mistaken for a leak — the _forensics API_ is threshold-only, but
   the _raw audit rows_ from before the change are not.
2. **No further code work identified.** This module is at the point where the
   next increment is product/feature decisions, not defect-fixing.

## Completion gate

| Check                | Result                                                                               |
| -------------------- | ------------------------------------------------------------------------------------ |
| `tsc --noEmit`       | ✅ 0 errors (no change this iteration)                                               |
| `flake8 app/ tests/` | ✅ 0 violations                                                                      |
| `black --check`      | ✅ 503 files unchanged                                                               |
| `eslint`             | ✅ clean                                                                             |
| backend tests        | ✅ unchanged — no code modified. Full suite baseline (2517 passed, 0 failed) stands. |

</content>
