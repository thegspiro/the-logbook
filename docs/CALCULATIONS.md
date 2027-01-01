# Calculations Reference

Every place The Logbook turns numbers into a decision or a figure a person
acts on: who passed, who is compliant, whether a meeting had quorum, who won
an election, what a member is owed. Each section gives the rule in plain
words, the formula, the code that owns it, and the exceptions — the empty,
tied, rounded and boundary cases where the obvious formula would give the
wrong answer.

The code is the authority. This page describes it as of 2026-12-12; when a
rule changes, change the section here in the same pull request. Items still
waiting on an owner decision are collected at the end under
[Open questions](#open-questions).

- [Conventions that apply everywhere](#conventions-that-apply-everywhere)
- [Meeting quorum](#meeting-quorum)
- [Elections](#elections)
- [Voting eligibility by meeting attendance](#voting-eligibility-by-meeting-attendance)
- [Length of service](#length-of-service)
- [Training compliance](#training-compliance)
- [Leave and waiver proration](#leave-and-waiver-proration)
- [Training program progress](#training-program-progress)
- [Reporting hours](#reporting-hours)
- [Evaluation grades](#evaluation-grades)
- [Knowledge tests and skills tests](#knowledge-tests-and-skills-tests)
- [Finance](#finance)
- [Apparatus](#apparatus)
- [Inventory stock levels](#inventory-stock-levels)
- [Event capacity](#event-capacity)
- [Event attendance rate](#event-attendance-rate)
- [Open questions](#open-questions)

---

## Conventions that apply everywhere

**One definition per rule.** A figure shown on two screens is computed once,
on the backend, and both screens show it (CLAUDE.md pitfall #29). The
frontend formats numbers; it does not re-derive them.

**Percentages.** `part / whole × 100`. Each module rounds for display to a
fixed precision: elections to 2 decimals (`round_percentage`), compliance and
most reports to 1 decimal. A whole of zero never divides; what it returns
instead is listed per section, because it differs (see
[Empty sets](#empty-sets-are-not-uniform) below).

**Money.** Python `Decimal`, quantized to the cent with `ROUND_HALF_UP`
(0.005 becomes 0.01). Never floats for a stored amount.

**Hours.** Stored as whole minutes (`duration_minutes`) or a float hours
column (`hours_completed`). Shown to the quarter hour, and graded on that
shown figure. See [Reporting hours](#reporting-hours).

**Pass/fail bars compare the figure shown** _(owner decision, 2026-12-12)_.
Wherever a value is rounded for display, the bar is tested against the rounded
value, so a screen never shows a figure that meets the bar beside a "not met".
Quorum is the one bar stated as a head count rather than a percentage; the
count it shows is the ceiling, so it already follows this rule.

**Floating-point tolerance.** Where a float is compared against a bar,
the code subtracts a tiny epsilon so float drift cannot push an exact value
over or under it — `60% of 5` is `3.0000000000000004` in binary floating
point and must still mean 3. The tolerances in use:

| Where                                | Tolerance                    | Why                                        |
| ------------------------------------ | ---------------------------- | ------------------------------------------ |
| Quorum and session head-counts       | `ceil(x − 1e-9)`             | an exact quotient must not round up        |
| Hours met (`meets_required_hours`)   | `1e-6 × target` (min `1e-6`) | MySQL `FLOAT` sums drift by ~1 part in 10⁷ |
| Whole-unit proration (shifts, calls) | `floor(x + 1e-9)`            | `2.9999999` must floor to 3, not 2         |
| Fully excused period                 | `excused ≥ total − 1e-9`     | sum of fractional month shares             |

**Dates.** Stored in UTC. A "day" a rule counts — a due date, a window edge,
a session date — is the department's calendar day in its configured time
zone, not UTC's.

### Empty sets are not uniform

What a calculation returns when there is nothing to measure is a business
rule, and the modules do not all answer it the same way. Today:

| Calculation                                  | Nothing to measure means         |
| -------------------------------------------- | -------------------------------- |
| A member's compliance standing               | "Not applicable", no %           |
| Department compliance %, no members          | 0.0                              |
| Department compliance %, no requirements     | 100.0 (callers say "not set up") |
| Department compliance %, no one graded       | none (not applicable)            |
| Meeting attendance % for voting, no meetings | 100.0                            |
| Requirement fully excused by leave           | met ("Excused"), counted         |
| Budget % used, zero budget                   | 0.0 (line list) / none (report)  |
| Election candidate %, no votes               | 0.0                              |
| Quorum %, no active members                  | 1 member required                |

---

## Meeting quorum

**Plain words.** A meeting has quorum when enough of the people who count
toward it are checked in. The bar is either a head-count or a percentage of
active members, and a percentage bar always rounds the required head-count
up, so quorum is never declared below the stated percentage.

**Formula.**

```
present  = attendees whose attendance status counts toward quorum
           (department setting: late arrivals, early leavers, proxies)

count rule:      required = max(1, ceil(threshold))
percentage rule: required = max(1, ceil(threshold × active_members / 100))

quorum_met = present ≥ required
```

`active_members` counts accounts in a current status
(`ACTIVE_ACCOUNT_STATUSES`, so probationary members count) that are not
deleted. **Life members marked Retired are left out of both sides**, the
head-count and the total, unless the department turns on **Retired Life members
count** (`quorum_counts_retired`, 2026-12-29). The mark is judged as of the
meeting: marking somebody afterwards, or bringing them back, does not change a
meeting already held.

**Code.** `QuorumService.calculate_quorum` in
[`quorum_service.py`](../backend/app/services/quorum_service.py).

**Exceptions.**

- The meeting's own rule (`quorum_type` + `quorum_threshold`) overrides the
  department's, which is set under **Minutes → Settings → Quorum**
  (`settings.quorum_config`). With neither, quorum is not calculated and the
  minutes show no result.
- 67% of 9 members is 6.03, so 7 are required; 6 of 9 (66.7%) is not
  quorum.
- **Approved minutes are frozen.** Every calculation records the result
  (`quorum_met`, `quorum_count`) together with the bar it was graded against
  (`quorum_required`) and its description (`quorum_basis`). Once minutes are
  approved those four are reported as recorded, so a department that has
  grown since still sees the bar the meeting had. Minutes approved before the
  bar was recorded show their stored result beside a bar rebuilt from today's
  roster, the only figure left for them. A calculation made while quorum
  checking is off clears any earlier result and records "Quorum checking not
  enabled" as the basis, so the minutes show no quorum line rather than a
  pass no rule decided; approved minutes keep that, whatever the setting is
  later. The four fields are part of the sealed approval snapshot that
  verification compares.
- Concurrent check-ins lock the minutes row, so two arrivals at once cannot
  undercount.

---

## Elections

Code: [`election_service.py`](../backend/app/services/election_service.py) —
`_calculate_candidate_results`, `_declare_seat_winners`,
`_calculate_ranked_choice_results`, `get_election_stats`,
`_check_and_create_runoff`.

### Turnout

```
ballots_cast = identified voters who voted
             + paper ballots (the officer-attested count when recorded,
               otherwise a conservative estimate from the paper votes)
turnout %    = ballots_cast / eligible_voters × 100      (0 when no one is eligible)
```

Test votes, deleted votes and unattested votes are excluded. Eligible voters
exclude membership tiers that cannot vote.

### A candidate's percentage

The denominator depends on the kind of race, because a ballot can hold more
than one mark:

| Race                                       | Denominator                               |
| ------------------------------------------ | ----------------------------------------- |
| One seat, one choice per voter             | votes cast in the race                    |
| Approval voting (mark any number)          | ballots cast, not marks                   |
| Multi-seat race (`seats_per_position` > 1) | ballots cast, not marks                   |
| Ranked choice                              | ballots still counting in the final round |

Without the ballot denominator, a candidate every voter approved would read
as `1 / candidates` of the vote, and a mixed paper-and-electronic approval
race once reported 600%.

### Victory conditions

Candidates are sorted by votes. The victory condition decides who
_qualifies_; the seats then go to the highest qualifiers.

| Condition       | Qualifies when                                                      |
| --------------- | ------------------------------------------------------------------- |
| `most_votes`    | has at least one vote; the top count wins                           |
| `majority`      | `votes ≥ floor(total / 2) + 1` — strictly more than half            |
| `supermajority` | `percentage ≥ victory_percentage` (default 67)                      |
| `two_thirds`    | `votes × 3 ≥ total × 2` — exactly two-thirds, no percentage         |
| `threshold`     | `votes ≥ victory_threshold`, else `percentage ≥ victory_percentage` |

A ballot item (a motion, a bylaw amendment) may override the election's
method, condition and percentage; the item's rule is the one applied.

**Exceptions.**

- **One seat means one winner.** Under `majority`, `supermajority` or
  `threshold`, two candidates clearing the bar (possible in approval voting)
  do not both win; the seat goes to the higher count, and a tie for it
  follows the tie policy.
- **A candidate's share is cut, not rounded, to two decimals.** 136 of 203
  (66.995%) shows as 66.99% and fails a 67% bar; it used to show 67.00% and
  pass. The bar is checked on the counts (`votes x 100 >= bar x total`), and
  cutting the share keeps the figure shown in agreement with it, as the
  owner's rule that bars compare the figure shown requires. 2 of 3 shows as
  66.66%.
- **`victory_percentage` is a whole number**, so it cannot express an exact
  two-thirds: at 67, 6 of 9 (66.67%) fails; at 66, 65 of 99 passes. The
  `two_thirds` victory condition (owner decision 2026-12-14) compares the
  fraction itself, `votes x 3 >= total x 2`, for an election or a single
  ballot item. Its bar is the fraction, not a percentage, so 2 of 3 carries
  while its share still shows as 66.66%.
- **Approve/Deny items are never ranked.** On a ranked-choice ballot, a
  motion is still counted by plurality with one seat and its own condition.

### Ties

The election's `tie_policy` decides a tie for a seat. It does not apply to a
motion: a tied Approve/Deny item fails under every policy _(2026-12-22)_, and a
motion without quorum reads "No valid vote (quorum not met)".

| Policy                 | Result                                                          |
| ---------------------- | --------------------------------------------------------------- |
| `co_winners` (default) | every tied candidate wins                                       |
| `runoff`               | no winner; a runoff election is created, if runoffs are enabled |
| `revote`               | no winner; the race is voted again                              |
| `chair_decides`        | no winner; the chair decides and records it                     |

Tied candidates are always flagged `is_tied`, whatever the policy, so the
results screen, the report and the certified PDF say "tie" rather than
printing two equal rows that look decided. In a multi-seat race only a tie
_at the last seat_ that there is not room for is a tie; candidates tied above
the cut line all take seats.

### Ranked choice (instant runoff)

```
ballots   = one per voter (electronic), per paper_ballot_id (ranked paper),
            or per vote (unranked paper)
each round:
  count every ballot for its highest-ranked candidate still standing
  a candidate with more than half of ALL ballots wins
  if two candidates remain and are level  → tie for the seat (tie policy)
  otherwise eliminate the candidate with the fewest votes
repeat until a winner, a tie, or one candidate remains
```

**Exceptions.**

- The majority bar is half of **all** ballots, including ballots that have
  run out of ranked choices (exhausted ballots), not half of those still
  counting. If no candidate ever passes it, the last candidate standing wins
  anyway.
- Ranked choice ignores the victory condition: it always elects by the
  runoff above. A supermajority cannot be required of a ranked race.
- Ranked choice is refused for multi-seat races.
- **A tie for last place follows the department's rule** _(2026-12-15)_,
  set under Election Settings and copied to each election as
  `rcv_last_place_tie`. `eliminate_all` drops every tied candidate together;
  `runoff` stops the count for a runoff of the remaining field. The default,
  `earlier_rounds`, goes to the earlier rounds: of the
  candidates level at the bottom, the one with fewer votes in the most recent
  earlier round that separated them is eliminated. A tie no earlier round
  separates, below other candidates, is settled by a fixed draw (the lowest
  candidate id; ids are random, and a recount repeats the draw).
- **A round in which every remaining candidate is level is a tie** for the
  seat and follows the tie policy, however many candidates remain.
- A level final round between the last two is a tie and follows the tie
  policy, and a ranked race with no ballots elects nobody (fixed
  2026-12-12; until then the count eliminated one of the pair by id).
- Reported vote counts are the final round's, so an eliminated candidate
  shows 0.

### Runoffs

A race with no winner after its tally (a tie under `runoff`, or no one
reaching a majority) gets a runoff, race by race, but only when the election
has runoffs enabled (`enable_runoffs`, off by default) and has not used its
`max_runoff_rounds`; otherwise the race closes with no winner and the officers
resolve it. A race left without a
winner by a tie re-runs between the tied candidates and
everyone who finished above them. A failed quorum or an unfilled seat never
starts a runoff, and voiding a vote after the close checks again
_(2026-12-22)_. Otherwise
`top_two` advances the top two (a multi-seat race keeps one more than its
seats) and `eliminate_lowest` drops only the last, and only while more
candidates than seats remain after it (otherwise it keeps the top-two field,
so a 3-3 race under `majority` runs off between both; before 2026-12-15 it
drafted a runoff with one candidate); a tie at that cut line is broken by
ballot order. A race with no more candidates than seats has no
runoff. Motions never run off.

---

## Voting eligibility by meeting attendance

**Plain words.** A membership tier can require a minimum share of meetings
attended over a period before a member may vote.

```
eligible meetings = meetings held in the period,
                    minus those the member missed and was waived from,
                    minus every meeting held during a leave of absence
                    (a meeting attended counts as attended even if also waived;
                    one attended during a leave counts on neither side)
attendance %      = attended (within eligible) / eligible × 100, rounded to 1 decimal
eligible to vote  = attendance % ≥ minimum %
```

**Code.** `tally_attendance` and `MembershipTierService.get_meeting_attendance_pct`
in [`membership_tier_service.py`](../backend/app/services/membership_tier_service.py);
read by [`voter_rules.py`](../backend/app/services/voter_rules.py) and the
election eligibility check.

**Exceptions.** No eligible meetings — none held, or all excused — reads as
100%, not as a failing record. The comparison uses the rounded figure. A
"last N meetings" mode counts meetings attended out of the last N instead of
a percentage.

---

## Length of service

**Plain words.** A member's years of service, which tier advancement grades
and the profile and ID card show as "Member since", add up the stints they
served. Time away between stints is not counted.

```
closed stint      = end date − start date + 1 day   (the end date is a day served)
open stint        = today − start date              (today is not yet counted)
credited days     = sum of stints that count toward service
member since      = today − credited days
                    (a separated member: the day after their last day − credited days)
years of service  = completed anniversaries from member since to today
```

**Code.** `_days`, `summarize` and `service_since` in
[`member_service_history_service.py`](../backend/app/services/member_service_history_service.py).
The rejoin dialog's "Earlier service" preview
([`RejoinServiceFields.tsx`](../frontend/src/components/RejoinServiceFields.tsx))
counts the typed last day the same way.

**Exceptions.**

- The end date is the member's last day of service, so a stint from
  1 January 2000 to 31 December 2019 is twenty years, and a stint that starts
  and ends on the same day is one day (owner decision 2026-12-15).
- An open stint does not count today, so a member who never left reaches each
  year on their hire-date anniversary, exactly as the hire-date rule always
  gave them.
- Stints cannot overlap, and the next stint must start after the previous
  one's last day, so no day is counted twice.
- A separated member with no recorded stints is counted from hire date to the
  day their status last changed, which is an estimate; the rejoin dialog asks
  for the real last day.
- Earlier stints a department chose to restart from are shown as prior
  service and are not counted.

---

## Training compliance

Code: [`training_compliance.py`](../backend/app/services/training_compliance.py).
This section is the summary; worked examples, certification alert tiers and
every requirement type in detail are in
[training-compliance-calculations.md](./training-compliance-calculations.md).
Thresholds are configured per department and per compliance profile
([COMPLIANCE_CONFIG.md](./COMPLIANCE_CONFIG.md)).

### The window a requirement counts

| Frequency or setting               | Window                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| One-time                           | any completion date                                                                         |
| Monthly                            | the current calendar month                                                                  |
| Quarterly                          | the current calendar quarter                                                                |
| Annual                             | January 1 to December 31 of the requirement's year, or the current year                     |
| Annual with a custom period        | the configured start and end days, clamped to the month's length                            |
| Annual crossing the year (Nov–Jan) | the cycle containing today; between cycles, the last cycle stays open until the next begins |
| Every 2 years (biannual)           | the requirement's year and the year before it                                               |
| Rolling _N_ months                 | the _N_ whole calendar months ending with the current one                                   |

A "last 12 months" window on 13 October starts on 1 November of the
previous year, not 13 October, so the month-by-month breakdown adds up to the
total.

**Grading date (`as_of`).** Today, or the last day of last month when the
department (or the requirement) excludes the current month. Every window is
measured from `as_of`, never from the viewer's clock. A record dated after
`as_of` is not counted, even where an annual, quarterly or biannual window
runs past it, so the month rows add up to the total. The department can
instead count credit dated in the excluded month through today
(`compliance_configs.count_excluded_month`, **Counts now**, 2026-12-15): the
cut-off is then today for every kind of credit, a rolling window's end moves
to today, and only the deadline stays at `as_of`. Nothing dated after today
counts either way. A certificate's expiry
is the exception: it is read against the department's real date, so a card
that lapsed earlier this month is expired while the month is excluded (owner
decision D2, 2026-12-14). A compliance-officer report for a period that has
ended is graded as of its last day with that last month counted.

**Freshness (`recency_days`).** Narrows the window further: a completion
older than `as_of − recency_days` does not count. A record with no completion
date never counts when a freshness window is set.

### Whether one requirement is met

| Type                                         | Met when                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Hours                                        | hours in the window, to the quarter hour, ≥ prorated target (`meets_required_hours`; see [Reporting hours](#reporting-hours)) |
| Shifts, calls                                | count in the window ≥ prorated target (whole units, rounded down)                                                             |
| Courses                                      | every listed course completed in the window                                                                                   |
| Certification                                | a certificate not expired as of the real date (not `as_of`)                                                                   |
| Session attendance                           | sessions attended ≥ `ceil(required_pct × sessions_charged / 100)`                                                             |
| Evaluated shifts/calls, transports, refusals | credited units in the window ≥ prorated target                                                                                |
| Skills evaluation, knowledge test            | a credited result in the window                                                                                               |

**Exceptions.**

- **Biannual recertification.** For an every-2-years hours or courses
  requirement, the counted record whose certificate expires last decides: if
  that certificate has lapsed, the requirement fails whatever the count. An
  expired certificate with a current renewal beside it does not fail it.
- **Session attendance.** Only sessions held in the window, on or before
  `as_of`, and on or after the member joined are charged. An approved waiver
  request excuses its own session; leave excuses sessions inside it. A
  session the member attended is charged even if excused. 60% of 5 sessions
  is 3, not 4.
- **Catch-up period.** An unmet requirement for an existing member (one who
  joined before its `new_member_cutoff_date`) is left out of their tally
  until its `existing_member_deadline`, neither met nor missed. A met one
  still counts, and new members are graded normally. A session requirement
  with no session held yet is left out the same way.
- **Chief's override.** Where the requirement allows it, an override marks a
  member who is short as met; the counts are still reported as they are.

### A member's standing

```
met, total = requirements met, requirements graded (excluded ones removed)
pct        = round(met / total × 100, 1)

threshold type "percentage":
  pct ≥ compliant_threshold   → compliant      (default 100)
  pct ≥ at_risk_threshold     → at risk        (default 75)
  otherwise                   → non-compliant
threshold type "all_required":
  every requirement met       → compliant
  pct ≥ at_risk_threshold     → at risk
  otherwise                   → non-compliant
total = 0                     → not applicable, no percentage
```

**Code.** `classify_standing`, `_standing_for_pct`.

**Exceptions.** The thresholds compare the **rounded** percentage, on
purpose: a displayed 75.0% never reads below a 75 bar. `all_required` is a
count bar, not a percentage: it needs every requirement met, so 2,499 of
2,500 (shown as 100.0%) is still not compliant. Only a member graded on
thousands of requirements could see that.

### Department figures

- **Department average** — the mean of graded members' percentages, rounded
  to 1 decimal, classified by the department's thresholds. Under
  `all_required` it is compliant only if every graded member is.
- **Department compliance %** — `compliant members / graded members × 100`,
  1 decimal. Members nothing applies to are excluded from both counts.

### Monthly pace

Shown beside an hours total, never instead of it as the grade.

```
average = hours in unexcused time / active months
          (a month half excused counts as half a month; fully excused months
           and their hours are left out)
needed  = base target / months in the window     (72 hours over 12 months = 6)
```

The needed pace uses the unprorated target: leave lowers what a member owes,
not the pace the department set.

**Year-crossing window.** For an annual window such as November to January,
"months in the window" is the configured cycle (three), not the window kept
open afterwards for late completions (`proration_window`). A month row after
the cycle adds its hours to the average but not a month.

---

## Leave and waiver proration

**Plain words.** A member on approved leave, or holding a training waiver,
owes a smaller target for the period, in proportion to the time excused.

```
days in window  = the month's days that fall inside the evaluation window
month share     = 1 if all days in window are covered     (every rule)
                  otherwise 1 if any day is covered       (rule "full_month", the default)
                  or covered days / days in window        (rule "proportional")
                  or 0.5 for 15+ covered days, else 0     (rule "half")
excused months  = sum of month shares in the window
active months   = total months − excused months   (never below 0)
adjusted target = base target × active months / total months
                  hours: rounded to 2 decimals
                  shifts, calls: rounded down to a whole number
```

**Code.** `month_waivers`, `adjust_required` and `fully_excused` in
[`training_waiver_service.py`](../backend/app/services/training_waiver_service.py).

**Exceptions.**

- Overlapping waivers never count a day twice; covered days are the union.
- A waiver with no requirement list covers every requirement.
- **Fully excused.** When leave covers every month of the window, an hours,
  shifts, calls or counted-evaluation requirement is met and labelled
  "Excused": it counts as met in the member's tally rather than leaving them
  owing a share.
- **No one-month floor** _(owner decision 2026-12-15, TR2-5)_. A period
  excused for all but part of a month owes only that part: eleven and a half
  months on leave in a year leaves half of one twelfth owed, where a floor of
  one active month used to leave a whole twelfth. An hours target that
  prorates to 0.00 is met, as a shift or call target that rounds down to
  zero is.
- A prorated shift or call target can round down to zero, which the member
  has already met.
- Course-count targets are not prorated: two of four required courses is 50%
  however much of the period was excused.
- **Admin hours requirements are prorated too** _(owner decision
  2026-12-24)_. A profile's admin hours target for a year or a quarter is
  lowered by the same formula and the same month rule, over the calendar
  year or the current quarter: 10 hours a year with January to March on
  leave owes 7.5. A period on leave from end to end owes nothing and reads
  "Excused". Only a leave of absence lowers it. A training waiver does not,
  and neither does a leave recorded as keeping the member's requirements or
  one narrowed to named training requirements. The at-risk share is of the
  lowered target, and without leave the target is the figure entered. Code:
  `get_user_hours_compliance` in
  [`admin_hours_service.py`](../backend/app/services/admin_hours_service.py).
- **Year-crossing window.** The window prorated over is the configured cycle
  (`proration_window` in `training_compliance.py`), not the window stretched
  to keep late completions counting: 12 hours over November to January with
  December on leave owes 8 on 1 February as on 31 January.

---

## Training program progress

```
counted requirement (hours, shifts, calls, courses):
    progress % = min(100, current / target × 100)
checklist:       progress % = items done / items × 100
status requirement (certification, skills, test): 0 or 100
```

A met requirement is 100%; an expired one is 0% regardless of count. The
target is prorated for leave as above. Code:
[`training_program_service.py`](../backend/app/services/training_program_service.py).

---

## Reporting hours

Code: [`backend/app/utils/hours.py`](../backend/app/utils/hours.py), mirrored
by `frontend/src/utils/hoursFormatting.ts`.

- **Recorded time is shown to the nearest quarter hour**, halves rounding
  up (`floor(x / 0.25 + 0.5) × 0.25`).
- **A total is the sum of the rounded parts**, rounded again, so a report's
  total matches the rows above it.
- **Averages are not recorded time**: shown to 2 decimals, not the quarter
  (2.5 hours over 3 shifts is 0.83).
- **Grading reads the figure shown.** The total is rounded to the quarter
  before it is compared with the target (`meets_required_hours`), in
  training and admin hours alike. A consequence the owner accepted: a member
  can be graded as meeting a target while up to 7.5 minutes short (7 h 53 m
  shows as 8 and meets 8). The percentage beside it is of the figure shown
  too, so the shift compliance report reads 100% for that member rather than
  98.5%. The target is compared as entered, since a
  prorated target is not on the quarter, and a total that meets it as
  recorded meets it too: rounding only ever helps (1.83 recorded against a
  1.83 target is met although it rounds to 1.75). A member graded as meeting
  it reads 100% on the shift compliance report in that case too.
- **Screens print the graded figure.** My Training's card, monthly panel and
  upcoming list, the Compliance Matrix, the profile's admin hours and the
  department overview print the quarter-hour total, except that a total
  rounding would drop below an off-quarter target it meets is printed as
  recorded (`formatHoursTowardTarget`), so the printed figure reaches the
  target exactly when the requirement is met. A met matrix cell draws a full
  bar.
- **Programs are the exception.** A training program's hours requirement is
  complete only once the recorded total reaches the target
  (`compliance_projection`, `meets_recorded_hours`), because completing a
  program acts rather than reports: an EVOC program certifies a driver
  (owner decision, 2026-12-13). Until then the program shows the requirement
  in progress at the recorded percentage, while compliance screens show it
  met. An excused requirement stays complete.
- **A preview promises what will be credited.** An event's "hours you'll
  earn" figure is built from the same whole minutes the check-in will
  record, rounded to the quarter the same way, so a 52-minute event reads
  0.75 before and after. A shift's stored total (`shifts.total_hours`) keeps
  two decimals so that it rounds to the same quarter as the attendance
  minutes it summarizes; one decimal turned 8 minutes into 0.1 hours, which
  shows as 0 where the minutes show 0.25.
- **A session split between categories keeps every minute.** An event or
  activity mapped to more than one hours category is divided in whole
  minutes that add up to the session: 45 minutes at 50/50 is 23 and 22, not
  22 and 22. Each mapped category gets one minute first, and the rest are
  handed out one at a time to the category furthest behind its percentage
  (38 minutes at 99/1 is 37 and 1). Because minutes are only ever added, a
  corrected, longer attendance never lowers a category, and a tie goes to
  the larger percentage, so the result does not depend on the order of the
  mappings. Code: `split_minutes_by_percentage` in
  [`hours.py`](../backend/app/utils/hours.py).
- **The admin hours summary is built from one set of rounded cells**, the
  minutes of each category in each status. A category row is its approved
  cell plus its pending one, Approved and Needs review are the columns, and
  the total is all of them, so the three always agree. A member's at-risk
  share of an admin hours requirement is of the quarter-hour figure on the
  card, like the bar beside it, and a share exactly on the threshold is at
  risk.

---

## Evaluation grades

Code: [`evaluation_grading.py`](../backend/app/services/evaluation_grading.py).

```
item on 1–5 scale  = 1 + (rating − scale low) / (scale high − scale low) × 4
                     meets / does not meet = 5 / 1
section score      = weighted mean of its rated items, rounded to 1 decimal
overall score      = weighted mean of the section scores, rounded to 1 decimal
grade              = highest band whose minimum the rounded score reaches
```

**Exceptions.** An item marked N/A drops out and its weight is shared by
the rest. A section the evaluator regraded counts in the overall at the
grade the evaluator gave. A grade the evaluator changes must carry a reason;
an override equal to the calculated grade is not reported as an override.
The grade is read from the rounded score so a printed "3.5" always sits
beside the band that starts at 3.5. Section scores are rounded before they
feed the overall, so the overall is a mean of rounded figures.

---

## Knowledge tests and skills tests

**Knowledge test.**
`score = round(points earned / points possible × 100, 2)`, and
`passed = score ≥ passing score`. Code: `_finalize` in
[`knowledge_tests.py`](../backend/app/api/v1/endpoints/knowledge_tests.py).

**Skills test.** With a point pool:
`score = round(max(earned − deductions, 0) / available × 100, 1)`.
Without one (pass/fail and checklist steps only): the mean of the section
scores. When the template sets `require_all_critical`, a failed critical
step fails the evaluation whatever the score; without it, the score alone
decides. Code:
[`skills_testing_service.py`](../backend/app/services/skills_testing_service.py).

**Rounding.** Evaluation grades, knowledge test scores and skills test scores
round a half up (`round_half_up` in
[`rounding.py`](../backend/app/utils/rounding.py)): a mean of 4.35 reads 4.4,
as it does worked by hand. Python's own `round()` sends 4.35 to 4.3.

**Exceptions.** Both compare the **rounded** score to the passing mark, by
the owner's rule that bars compare the figure shown. Deductions cannot push a score below zero; they
are still reported in full.

---

## Finance

### Mileage

```
amount = total trip miles × department rate per mile, to the cent, half up
```

There is no built-in rate; a trip log is refused until the department sets
one. Trips cannot be dated in the future, a line holds at most 100 trips, and
a log worth less than a cent is refused. The line's date is its earliest
trip. Code:
[`expense_mileage.py`](../backend/app/services/expense_mileage.py).

### Dues late fees

```
last day = due date + grace period days     (department's calendar)
charged once, when: unpaid balance remains AND the last day has ended
                    AND it had not ended when the schedule's terms took effect
amount_due += late fee
```

Charged by a daily task, stored once (`late_fee_applied`), and never
re-priced if the schedule's fee changes later. A waived, exempt or paid
record is never charged. Dues with nothing paid read **Overdue** from the day
after the due date, once the due day has ended in the department's time zone
_(2026-12-22; both used to start a day earlier)_. Code:
[`dues_terms.py`](../backend/app/services/dues_terms.py).

### Dues collection rate

```
waived          = Σ (amount due − amount paid) over waived records, never below 0
outstanding     = expected − collected − waived
collection rate = collected / (expected − waived) × 100, 2 decimals
```

Waived money is not expected any more, so it leaves the denominator (owner
decision 2026-12-16): a schedule whose every record is paid or waived reads
100%. Money paid before a waiver stays on both sides. With nothing left to
collect the rate reads 0. A record paid in full cannot be waived. Code:
`get_dues_summary` and `waived_portion` in
[`finance_service.py`](../backend/app/services/finance_service.py).

### Budget used

```
remaining = budget − spent − committed (encumbered)
% used    = (spent + committed) / budget × 100, 1 decimal
```

One definition, `budget_percent_used`, serves the line list, the fiscal-year
summary and the budget-vs-actual report, so one budget reads the same on all
three. A half rounds up.

Code: `list_my_budgets` in
[`finance_service.py`](../backend/app/services/finance_service.py) (My
budgets) and the
budget-vs-actual report in
[`finance_report_service.py`](../backend/app/services/finance_report_service.py).
A report run for a past date has no commitment figure, since past
commitments are not recorded.

The fiscal-year summary (`GET /finance/budgets/summary`) uses the same
rule: spent plus committed over the total budgeted, so its share used matches
the remaining figure beside it (decided 2026-12-15).

### Grant report

Code: `get_grant_report` in
[`grant_service.py`](../backend/app/services/grant_service.py).

- **Awarded** totals the applications in the funded statuses (awarded,
  active, reporting, closed); **requested** totals every application in range.
  Both are summed as `Decimal` and converted once.
- **Success rate** = awarded ÷ (awarded + denied) × 100, to 1 decimal.
  Applications still being prepared or under review are left out of
  both sides; with none decided it reads 0.
- **Compliance tasks.** Overdue counts the tasks marked Overdue and every
  pending or in-progress task whose due date is before the department's
  today; Pending counts the open tasks not yet past due. A task due today is
  not overdue.
- **Closeout report due** on the application's Final Report Due date, or else
  120 days after the grant end date (2 CFR 200.344) _(2026-12-22; was 90 days)_.
- **Spending by category** sums each budget line's `amount_spent`, so an
  expenditure recorded without a budget line counts in total spent but in no
  category.

### Store sales-tax rate

Entered as a percentage to at most three decimal places and stored as a
fraction to five (`store_settings.tax_rate`, `NUMERIC(7, 5)`), so New York
City's 8.875% is kept as 0.08875. The settings form rounds both ways (a stored
0.0725 shows as 7.25, not 7.249999999999999) and the server settles any
floating-point remainder to five places.

### Fundraising progress

`percent = floor(raised × 100 / goal)` — rounded down, so a campaign reads
100% only once the goal is actually met. Code:
[`public_site_fundraising.py`](../backend/app/services/public_site_fundraising.py).

### Store order totals

Code: `create_order` and `_price_lines` in
[`storefront_service.py`](../backend/app/services/storefront_service.py);
the checkout preview is `computeCartTotals` in
`frontend/src/modules/storefront/store/storefrontStore.ts`.

```
unit price  = product price + variant price change + personalization charge
line total  = unit price × quantity
subtotal    = Σ line totals
tax         = (Σ taxable line totals) × tax rate     rounded to the cent
total       = subtotal + tax + flat shipping (shipped orders only)
```

- Every step rounds to the cent, a half cent up, matching the preview: 7% of
  1.50 is 0.105 and is charged as 0.11.
- Tax is figured once on the taxable subtotal, not per line, so it is never
  more than half a cent away from the exact figure.
- A variant can lower the price but not below zero; such a product is refused
  when it is saved.
- An order whose total is 0 is recorded as paid.
- **Stock** _(2026-12-22)_. `stock_quantity` is units on hand: an order lowers
  it and cancelling restores it, on the product and on an option that keeps its
  own count, whichever order window it was in.

---

## Apparatus

Code: [`apparatus_service.py`](../backend/app/services/apparatus_service.py).

**Next NFPA test due.** Taken from, in order: the date the last completed
test recorded as its next due date; the earliest open scheduled test; the
maintenance type's calendar interval counted from the last test
(`relativedelta`, so a monthly test from 31 January falls due on 28 or 29
February). A distance or engine-hours interval gives no date.

**NFPA standing.**

```
overdue          next due < today
never_performed  no test recorded and nothing scheduled (reported, not alarmed)
scheduled        no test recorded but one is scheduled
due_soon         next due ≤ today + 30 days (NFPA_DUE_SOON_DAYS)
current          otherwise
```

**Maintenance overdue.** An open record is overdue once its due date is
before the department's today. The stored `is_overdue` flag is set when a
record is saved and swept forward daily by `run_mark_overdue_maintenance`, so
a record nobody touched still turns overdue the day after it is due. The
fleet summary's "due soon" count (due within 30 days) includes the overdue
records; the overdue count is a subset of it.

**Odometer and engine hours.** A fuel log moves `current_mileage` and
`current_hours` forward only: a fill logged late with a lower reading is kept
on the log but does not roll the apparatus back. Editing the apparatus, or a
status change that states a reading, sets the figure as entered, which is how
a wrong reading is corrected.

**Exceptions.**

- A fuel log's `total_cost` is stored as entered; it is not checked against
  gallons × price per gallon.

---

## Inventory stock levels

- **Reorder point** — an item is flagged at or below it
  (`on_hand ≤ reorder_point`): the reorder point is the last quantity the
  department is willing to hold. No reorder point, no flag.
- **Category low stock** — a category's summed stock at or below its
  `low_stock_threshold`.
- **Apparatus par** — the larger of the required and expected quantities.

Code: [`inventory_service.py`](../backend/app/services/inventory_service.py).

---

## Event capacity

```
capacity % = occupied seats / max attendees × 100, 2 decimals
```

Measured in seats, so guests a member brings count and volunteers do not.
No `max_attendees` means no percentage. Code:
[`event_service.py`](../backend/app/services/event_service.py).

## Event attendance rate

```
event rate   = checked in / Going × 100        (1 decimal in the report)
average rate = mean of the event rates
```

An event has a rate only once it has ended and if anyone answered Going. A
Not going, Maybe or waitlisted answer is not a no-show, and an event still to
come cannot have been missed, so neither lowers the average. Cancelled and
draft events are left out. A walk-in who checked in without answering Going
counts in the numerator, so an event can read above 100%.

The events dashboard (`get_analytics_summary`, owner decision W21-6) and the
Reports page's Event Attendance report (`_generate_event_attendance` in
[`reports_service.py`](../backend/app/services/reports_service.py)) both read
this rule from
[`event_attendance_rate.py`](../backend/app/services/event_attendance_rate.py),
its one definition. The administration hub's 90-day tile pools its events instead and
counts only checked-in members who answered Going.

---

## Open questions

Items found in the 2026-12-12 review that are choices rather than plain bugs,
awaiting the owner:

1. **Two-thirds.** Resolved 2026-12-14: the `two_thirds` victory condition
   (see Elections above).
2. **Empty sets** return different values in different modules (table
   above).
3. **Ranked choice, exhausted ballots and the `runoff` last-place rule**
   _(found 2026-12-22)_. The majority bar is half of all ballots, so a
   candidate with more than half of the ballots still counting, but not of
   all ballots, has not won yet. Under `earlier_rounds` and `eliminate_all`
   the count goes on and elects that candidate. Under `runoff`, a tie for
   last place among the others stops the count first and sends the field to
   a runoff. 12 ballots, A 5, B 2, C 2, 3 exhausted: A is elected under the
   first two rules and faces a runoff under the third. This follows the
   rules as written; whether it is what a department expects is the owner's
   call.

The election count is checked against a second count written separately, on
thousands of random races, by
[`test_election_count_cross_check.py`](../backend/tests/test_election_count_cross_check.py).
