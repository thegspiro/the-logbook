# Clearance to staff: design

The full design, approved by the owner on 2026-12-27, is the Claude Doc
<https://claude.ai/artifact/MVi18sFurkADmLCyEQismX>. This file holds the rules
the code is written against.

**Why.** "Inactive" meant three things at once: cannot sign in, on leave, and
not allowed on a crew. A member with a lapsed CPR card lost the sign-in they
needed to book the class that fixes it.

**Four separate facts.** Class (operational, administrative, social), standing
(probationary to life), clearance (cleared to staff or not, with reasons) and
account status (active, suspended, dropped voluntarily or involuntarily,
deceased, archived). None changes another without someone being told.

**Reasons for not cleared:** in training, on leave, out of compliance,
officer's decision. A member can have several and is cleared only when all end.

- On leave is read from the dated leave record, never stored a second time.
- Every other reason is a row in `staffing_holds`.
- A hold takes effect only once a holder of `members.confirm_clearance`
  confirms it. Chief, Deputy Chief and Assistant Chief hold it from the start.
  Nobody confirms or clears themselves.
- Ending a hold is also confirmed. When the last cause is fixed the app nudges
  the Chief; while another cause remains it does not.
- The member is always emailed the reason. The email cannot be muted.
- Future crew seats are released when a hold takes effect.

**What a hold stops (starting values):** crew seats for every reason; training
seats for every reason except in training. Community outreach sheets and
parades, events, voting, requests and signing in are not stopped.

**On leave:** a member cannot sign up for a shift inside their leave dates and
can sign up before or after it. This replaces the 2026-12-01 decision.

**Approaches considered:** keep Inactive but let it sign in (one word would
still cover leave, lapses and recruits); one stored yes/no (goes stale when a
leave ends); a row per reason (chosen).

## Decisions added while building (owner, 2026-12-27)

- Only the member, confirmers and members-managers see why a member is not
  cleared. Everyone else sees "Not cleared to staff".
- A new probationary member starts not cleared.
- Leave: the member takes no shift inside the dates, by any path. An officer's
  refusal gives the dates. Approving a leave reopens the shifts inside it and
  emails the member which ones.
- Retired is a mark on a living life member who has stepped away. They keep
  life membership, can sign in, and get meeting notices, ballots and
  announcements, but no shift, training or compliance reminders. Whether they
  count toward quorum and which ballots they vote on are department settings,
  starting at "not in quorum" and "general membership ballots".
- A retired member who returns must be in compliance before being cleared.
- Suspended, Dropped (voluntary) and Dropped (involuntary) stay as statuses.
- Who may confirm clearance is a permission the department can move.
- What each reason stops is a department setting (`settings.clearance.stops`,
  read by `clearance_policy.py`). Crew seats are not a choice. Voting is not
  offered until the election rules read it.
- Which lapses count, how early each warns and how long it waits is
  `settings.clearance_lapses`, read by `clearance_lapses.py`. All start off.
  The daily `clearance_watch` task warns, then proposes; it never marks anybody
  not cleared. A proposal needs a warning that reached the member, or an
  officer who recorded telling them.
- Automatic return, when a department turns it on, clears only holds that came
  from a lapse. An officer's own reason always needs an officer.
