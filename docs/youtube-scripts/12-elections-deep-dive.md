# Script 12: Creating, Running & Auditing Elections — The Complete Guide

**Video Type:** Feature Deep Dive (Long-Form)
**Estimated Length:** 50–55 minutes (Chapters 14–16 added 2026-07-29)
**Target Audience:** Secretaries, Presidents, Fire Chiefs, election administrators — anyone who runs a department vote
**Roles Covered:** secretary, president, fire_chief (any role holding `elections.manage`)
**Chapters:** 16 (each designed as a standalone clip; 14–16 cover the 2026-07 meeting-night features and can be recorded as a standalone follow-up video)
**Companion Content:** Edge-Case Shorts Pack 12a–12q (scripts included at the end of this file)

> **Relationship to other scripts:** This supersedes the elections chapters in
> Script 4 (Chief, Ch. 5) and Script 7 (Secretary, Ch. 6) as the canonical
> deep-dive. Members who just need to vote can watch Script 6's voting segment
> or Short 12d. Short 8E remains the 90-second teaser.

---

## CHAPTER 1: Introduction — Why Digital Elections (0:00 – 2:00)

### HOOK (0:00 – 0:40)

**[SCREEN: A meeting room shot (stock or B-roll) — paper ballots being passed
around, someone tallying on a legal pad. Cut to: the Elections list page with
an open election, live turnout percentage climbing.]**

> "Every department has been here: it's 9 PM at the business meeting, someone's
> counting paper ballots at the front table, someone else is double-checking,
> and a member in the back is asking whether proxies were counted. The Logbook
> replaces all of that — secret ballots, automatic tallying, eligibility rules
> enforced by the system, and a cryptographic audit trail you can hand to
> anyone who disputes the result."

### WHAT WE'LL COVER (0:40 – 2:00)

**[SCREEN: Elections list page, then a quick montage: Ballot Builder,
Eligibility Roster, the public ballot on a phone, the Results page, the
Integrity & Audit section.]**

> "This is the complete guide. We'll create an election from scratch, build the
> ballot, configure who's allowed to vote — down to individual ballot items —
> send it out, watch the votes come in, close it, publish results, handle
> runoffs, and then the part most systems can't do at all: audit it. Vote
> signatures, receipts, forensics, the works."

> "You'll need the `elections.manage` permission for everything in this video —
> by default that's the Secretary, President, and Chief roles."

**[CALLOUT: "Requires: elections.manage permission"]**

---

## CHAPTER 2: Organization Settings — Election Settings (2:00 – 3:30)

**[SCREEN: Navigate to Elections > Settings (ElectionsSettingsPage)]**

> "Before your first election, take two minutes in Elections Settings. These
> apply to every election in the department."

**[SCREEN: Walk through Proxy Voting and Features]**

> "Proxy voting — off by default. If your bylaws allow a member to vote on
> behalf of an absent member, enable it here and set the maximum number of
> members one person can represent. Under Features you can turn off the
> nomination phase, paper-ballot entry, reminders or scheduled opening if your
> department doesn't use them. Voting method, victory condition, quorum and
> anonymity aren't set here — you choose them on each election's own form."

**[SCREEN: Elections Settings → Voter Eligibility. Show the four kinds of vote
along the top — Regular business meeting, Annual meeting, Bylaws amendment,
Special meeting — then **Rules by member type**: one member type's row with
**May vote**, **Waiting period** and a meeting-attendance rule.]**

> "Then **Voter Eligibility**. These are your department's default voter rules,
> and every new election copies them. There's one row per member type. For
> each, say whether that type **may vote**, set a **waiting period** — none, or
> a number of months counted from joining the department or from becoming that
> type — and add meeting-attendance rules: attended a number of recent
> meetings, or a percentage of them. A member has to pass every rule on their
> row. Your bylaws may treat an annual meeting, a bylaws amendment or a special
> meeting differently: pick that kind along the top and switch on its own
> rules. Until you do, it uses the regular-meeting rules. You can also set who
> votes for each position. Changing the defaults never touches an election
> that already exists."

**[PRODUCTION NOTE — 2026-11-05. New beat, about 40 seconds; re-time Chapter 2.
Labels checked against Election Settings. Default is no rules, so a department
that does nothing here sees no change.]**

**[PRODUCTION NOTE — 2026-11-16. Rewritten for the per-member-type rows of
2026-11-13: "Rules every voter must meet" and the two-kind choice are gone
for new rules, and the voting and attendance settings left the membership tier
screen for this one. Re-shoot the cue; a department's old tier settings seed
the rows until the secretary first saves.]**

**[SCREEN: All Elections, with the yellow notice "3 past meetings are not confirmed"; **Confirm past meetings**, then **Check attendance** on the first one.]**

> "Settle one thing before your next election. If your department imported
> its older meetings, a yellow notice here counts the ones nobody has
> confirmed. They don't count toward voting yet. Select Confirm past
> meetings, and check each one against its minutes. Leave it undone, and
> your attendance rules judge members on fewer meetings than you held."

> "One note for your IT manager: the settings page — like everything else in
> this video — is gated behind the `elections.manage` permission. Members
> can't wander in here."

---

## CHAPTER 3: Creating the Election (3:30 – 7:30)

**[SCREEN: Elections list > Create Election. Fill the form as we talk.]**

> "Let's build a real one: the 2027 Annual Officer Election. Title,
> description, election type — officer election. Start and end dates: I'm
> setting it to open at 7 PM on meeting night and close at 9 PM the same
> night. Don't worry about closing exactly on time — you can close it manually
> the moment the last vote is in, and everything downstream still works.
> More on that in the results chapter."

### VOTING METHODS (4:30 – 5:45)

**[SCREEN: Open the "How is the Winner Determined?" dropdown, pause on each
option]**

> "One dropdown, **How is the Winner Determined?**, sets two things at once: how
> votes are counted, and what it takes to win. Three ways of counting sit behind
> its seven options, and picking the right one matters:"

> "**One mark per voter** — each voter picks one candidate per position. Most
> Votes Wins is the default and what most officer elections use; Majority
> Required, Two-Thirds Required, Supermajority Required and Custom Threshold
> count the same way against a higher bar."

> "**Ranked choice** — voters rank candidates in order of preference. If
> nobody has a majority of first-choice votes, the last-place candidate is
> eliminated and their votes transfer to each voter's next choice, round by
> round, until someone crosses fifty percent. Great for three-plus candidate
> races because it eliminates the spoiler effect."

> "**Approval** — voters approve as many candidates as they like; most
> approvals wins. Perfect for board seats or 'vote for any you support'
> situations. And a technical note: when a voter submits approvals or
> rankings, all of their selections are recorded together in one atomic
> transaction — you can never end up with half a ballot."

> "For a two-thirds vote, pick **Two-Thirds Required (exactly 2/3)**. No whole
> percentage is two-thirds: a sixty-seven percent bar fails a two-to-one vote.
> **Supermajority Required (set percentage)** is for a bar your bylaws write as
> a number. It adds a **Supermajority Percentage** field — sixty-seven by
> default — which brings us to victory conditions."

_Production note (2026-12-16):_ the dropdown gained **Two-Thirds Required
(exactly 2/3)** on 2026-12-15 (#5276), and the percentage option, formerly
**Supermajority Required (2/3)**, is now **Supermajority Required (set
percentage)**. Footage of the old menu must be re-shot.

### VICTORY CONDITIONS, QUORUM & RUNOFFS (5:45 – 7:30)

**[SCREEN: The threshold and percentage fields, then the quorum and runoff
sections of the form]**

> "The victory condition — the second half of that dropdown — defines what
> winning means. **Most votes** — a
> plurality, ties flag every tied candidate. **Majority** — more than half of
> votes cast. **Two-thirds** — at least two votes in three, exactly.
> **Supermajority** — a configured percentage. **Threshold** — an absolute
> vote count."

> "**Quorum** is separate from winning: it defines whether the election is
> valid at all. Percentage quorum — say, fifty-one percent turnout — or a
> fixed count of voters. Here's the important part: the turnout denominator
> only counts members who are actually allowed to vote. If your organization
> has social or junior members whose voter rules say they may not vote, they
> don't count against your quorum. If quorum fails, results still display, but every
> winner flag is cleared and the results are marked advisory."

> "**Runoffs**: enable them and pick a style — top-two advance, or eliminate
> the lowest and re-vote — plus a maximum number of rounds. If no one meets
> the victory condition when the election closes, the system creates the
> runoff for you automatically. We'll run one later in this video."

**[CALLOUT: "Quorum = is the election valid? Victory condition = who won?"]**

> "Finally, link the election to tonight's meeting record or calendar event.
> This is what lets you import meeting check-ins as attendance — which can
> gate voting eligibility. Create — and we have a draft election."

---

## CHAPTER 4: Building the Ballot (7:30 – 11:00)

**[SCREEN: Election detail page, Ballot tab, the card-based Ballot Builder]**

> "The ballot is a stack of items — each one is a question the voters answer.
> Officer positions, bylaw amendments, membership approvals, budget votes."

### BALLOT ITEMS & TEMPLATES (8:00 – 9:00)

**[SCREEN: Click Add Ballot Item, then open the template popover]**

> "Templates cover the common cases — officer election, membership approval,
> general resolution, budget approval — pre-configured with sensible
> eligibility and vote types. Or build a custom item."

**[SCREEN: Create 'Chief' item from the officer template; position
dropdown showing org ranks with type-ahead]**

> "For officer items, the position dropdown loads your organization's actual
> rank structure. One ballot item per position — the dropdown only shows
> unused positions, so you can't accidentally create two 'Chief' items. Drag
> the cards to reorder; the ballot presents them in this order."

### PER-ITEM ELIGIBILITY — THE IMPORTANT PART (9:00 – 10:30)

**[SCREEN: Expand a ballot item's eligibility section. Show the
eligible-voter-types selector and the attendance toggle.]**

> "Each item carries its own eligibility rules, and this is where The Logbook
> is more precise than a paper ballot. **Eligible voter types** read a member's
> **standing** — not their roles. And standing is two things, which matters
> more than it sounds: a member's **class** — operational, administrative or
> social — and their **status** on the membership ladder: probationary,
> regular, life, retired."

**[CALLOUT: "Class = what kind of member. Status = where on the ladder."]**

> "'Operational' reads **both**: operational class _and_ regular standing.
> That's the same electorate you had before the split, deliberately. 'Life'
> and 'probationary' read the class _and_ their own status."

**[SCREEN: A life member's ballot — the `regular` item present, the
`operational` item absent.]**

> "Here's what did change. **A life member now qualifies for a `regular`
> ballot.** Under the old single field, 'life' and 'regular' were competing
> values — a member could be one or the other, never both — so your life
> members were dropping out of `regular` restrictions. Now they qualify."

**[CALLOUT: "Life members are in `regular` now. They were never in
`operational`."]**

> "And one that goes the other way: **every status category now also requires
> the operational class.** An administrative member with regular standing used
> to satisfy a `regular` restriction. They don't any more. If your bylaws
> intend them to vote on that item, use an override or an explicit voter
> list."

> "A member who holds the EMT position but is classified administrative is
> _not_ operational — class controls the ballot, positions control system
> permissions."

**[PRODUCTION NOTE — rewritten 2026-08-26, corrected again 2026-08-31. This
beat has now been wrong in both directions, which is worth knowing before
touching it a third time.

The original take said "'Operational' means active members. 'Regular' means
active plus life members." That accurately described the build — and a defect,
since one fused field could not express both facts.

The 2026-08-31 rewrite then over-corrected, claiming the class/status split
made every operational standing eligible for `operational` items. That was true
of commit `7204f9134` and **false ninety minutes later**: `f65e4e7ae` reverted
the widening the same day, because reading class alone admitted probationary
and retired members to a restricted ballot.

**The shipped contract is the one narrated above** — `operational` = class AND
regular status, unchanged in effect from the legacy meaning. Verify against
`ElectionService._user_has_role_type` before editing this beat, not against the
changelog, which carried the reverted claim for five days.]**

> "So your officer election item might be open to operational members, while
> the bylaw amendment right below it is restricted to regular members. Same
> ballot, different electorates — and each member only sees, and can only
> vote on, the items they qualify for."

> "**Require attendance** on an item means the voter must be checked in as
> present at the linked meeting. And here's the security guarantee: these
> rules aren't just cosmetic filtering on the ballot page. When a ballot is
> issued, the member's eligible items are locked to their voting token, and
> the server enforces them again at submission. Someone hand-crafting a
> request to vote on a restricted item gets rejected — with an audit trail."

**[CALLOUT: "Eligibility is enforced at the ballot box, not just the mailbox"]**

### PER-ITEM OVERRIDES (10:30 – 11:00)

**[SCREEN: Show victory-condition override fields on a bylaw item]**

> "Items can also override the election-level victory condition — so your
> officer races run majority while the bylaw amendment on the same ballot
> requires two-thirds. Tick **Override election default**, choose
> **Two-thirds (exactly 2/3)**, and the tally handles the rest."

**[PRODUCTION NOTE — 2026-12-16. Since #5375 a ranked-choice race has no
override: its card reads "Decided by instant runoff: the candidate holding a
majority of the ballots still counted wins, so this race cannot set its own
victory condition." and saving one with a rule is refused. Shoot this beat on
an Approve / Deny bylaw item (as the narration says), not a ranked race.
Optional line: "A ranked-choice race can't take an override — instant runoff
is its rule." Since #5380 a refused ballot save puts the last saved ballot
back, so footage of an edit still showing after an error toast is dated.]**

---

## CHAPTER 5: Candidates & Nominations (11:00 – 13:00)

**[SCREEN: Candidates tab. Add candidates to the Chief position.]**

> "Add candidates to each position. Pick the member from the roster — their
> name fills in — set the position, and optionally a statement and photo that
> voters see on the ballot. Display order controls ballot ordering."

**[PRODUCTION NOTE — 2026-12-23. Since #5568 Add Candidate is refused once
nominations are closed or voting is open. Film this beat before either. Optional
add, about 5 seconds: _"Do it before nominations close. After that, the slate is
final."_]**

**[SCREEN: Toggle a candidate's accepted status]**

> "Candidates have an accepted flag. If someone declines the nomination, mark
> them not accepted — they stay visible in your records but voters can't vote
> for them."

> "And 'your records' means exactly that: members only see pending
> nominations while the nomination window is open, so nominees can respond.
> Once it closes, the member-facing candidate list shows accepted candidates
> only — you, with election-manage permission, always see the full list."

**[EDITOR (2026-08-16): new 15-second beat — pending-nomination visibility
is now phase-scoped (member list returns accepted-only outside the
nominations phase). Re-time Chapter 5 onward by ~0:15. B-roll: capture the
candidate list from a plain member account after closing nominations to show
the pending entry absent.]**

**[SCREEN: Attempt to delete a candidate who has votes — show the block]**

> "Two guardrails: a candidate with recorded votes can't be deleted — that
> would corrupt the tally and the audit trail. Mark them declined instead.
> And write-in candidates, when you allow them, are created automatically at
> vote time with the name the voter typed — sanitized, and flagged as
> write-ins in the results."

> "For membership approval items you usually don't add candidates at all —
> the system generates Approve and Deny options automatically."

---

## CHAPTER 6: Who Can Vote — Eligibility, the Roster & Overrides (13:00 – 17:00)

> "This chapter is the one to re-watch before your first real election.
> Eligibility has five layers, checked in order."

**[SCREEN: Diagram callout — five stacked layers:

1. Election voter list (optional explicit list)
2. The election's voter rules for the member's type (may vote, waiting
   period, attendance)
3. Membership tier rules — elections created before 2026-11-13 only
4. Per-item voter types
5. Per-item attendance requirement]**

> "Layer one: an explicit voter list on the election, if you set one — only
> those members, period. Layer two: the election's own voter rules — the row
> for the member's type, copied from Election Settings by the election's
> **Kind of vote** and adjustable on the **Eligibility** tab until voting
> opens. May that type vote, has the member served the waiting period, and do
> they meet every attendance rule on the row? Attendance counts only meetings
> that have actually happened since the member's current period of membership
> began, leaving out excused meetings and leave, so a new member isn't charged
> with meetings held before they were here. Administrative and social members
> are judged by two rows, their status and their class, and must pass both.
> And because these rules apply everywhere, a member who falls short isn't
> even sent a ballot. Layer three only matters for an election created before
> November 13th: it still reads the old membership tier settings — voting
> eligibility and a minimum attendance percentage — until it closes. New
> elections don't use tiers for voting at all. Layers four and five we covered: per-item voter types and per-item
> attendance."

### THE ELIGIBILITY ROSTER (14:00 – 15:30)

**[SCREEN: Eligibility tab — the full roster. Point at the color coding.]**

> "Before you send a single ballot, open the Eligibility Roster. Every active
> member, color-coded: green rows are eligible, red are ineligible — with the
> reason, per ballot item — blue rows have an override, and muted rows have
> already voted. Search, filter, and expand any member to see exactly which
> items they'll receive and why."

**[SCREEN: Expand a red row — show the per-item reason. The reason reads
"membership type not eligible for N of M items (open only to: …; this member
is: …)". A capture showing "item(s) (requires: …; member has: …)" is from before
2026-12-23.]**

> "This kills the number-one election headache: 'why can't I vote?' The
> answer is right here, before it becomes a meeting-night argument."

**[PRODUCTION NOTE — 2026-12-14 (#5151). The roster now counts an office that
no ballot item covers as a race of its own, so a member who may vote only for
that office reads as receiving a ballot. Before, such a member was shown as
not receiving one, was left off the roll frozen at open, and never got a
ballot. An election with offices only shows a dash in the Items column, not
"0/0". Footage of a mixed election's roster taken before 2026-12-13 may show
the old count; check the Items column before using it.]**

**[SCREEN: A member's profile → Voting tab, Voting eligibility card: the member type and
when it started, a box for each kind of meeting; then Override for this member
with Count the wait from and Waive the waiting period]**

> "One member held back by a waiting period they've already served? On their
> profile, the **Voting** tab has a **Voting eligibility** card. It shows their member type and when they
> became it. If the date is a best guess from an upgrade, set **Count the wait
> from**, or tick **Waive the waiting period** for that one member. It reaches
> every election whose voter roll isn't frozen yet."

### PREVIEW A MEMBER'S BALLOT (15:30 – 16:00)

**[SCREEN: Use the ballot preview for a specific member]**

> "Want to see it exactly as one member will? Preview their ballot. Eligible
> items render normally; ineligible items are grayed out with the reason. And
> this preview runs the _same_ eligibility code as the real ballot — it can't
> drift from what the member actually receives."

**[PRODUCTION NOTE — 2026-12-14. There is no per-member ballot preview on any
screen (the backend's preview endpoint has none); **Preview Ballot** shows the
ballot once, for everyone, and the produced chapter (video-production/guides/
12-elections-03-voters) says so. Since #5151 it also lists each office no
ballot item covers, after the items, as voters see it. Re-record this beat and
the "Ballot preview for that member" cue in the troubleshooting chapter as the
roster's per-member reasons instead.]**

### OVERRIDES (16:00 – 17:00)

**[SCREEN: The Overrides tab — click "+ Add Override", pick the ineligible
member from the list, type a reason (ten characters minimum), click "Add Override". Back on the
roster, their row turns blue and the "Voter Overrides" count goes up by one.]**

> "Overrides are the escape hatch. A member whose standing was set wrong, an
> excused absence your bylaws allow — grant an override with a reason, and
> that member is eligible for everything, bypassing every layer. Overrides
> are logged with who granted them and when, they're visible in the roster,
> and overridden members count in your quorum denominator. Use them
> deliberately — the reason field is your paper trail."

**[CALLOUT: "Every override is audit-logged: who, when, why"]**

---

## CHAPTER 7: Test Ballots & Opening the Election (17:00 – 19:30)

### SEND YOURSELF A TEST BALLOT FIRST (17:00 – 18:00)

**[SCREEN: Click Send Test Ballot. Open the email. Cast a test vote.]**

> "Never send four hundred ballots untested. Send Test Ballot emails a real
> ballot to _you_ — real email rendering, real voting link, real submission
> flow. And it's safe to actually vote on it: test-ballot votes are flagged
> internally, excluded from every result, statistic, and roster, and they
> don't use up your real vote. When the real ballots go out, you vote again
> like everyone else."

**[CALLOUT: "Test votes never count — and never block your real vote"]**

### THE PRE-MEETING PACKAGE (17:55 – 18:00, brief beat — full demo is Short 12k)

**[SCREEN: Click Pre-Meeting Package; flash the generated PDF]**

> "One more prep tool: the Pre-Meeting Package — a printable PDF with the
> meeting agenda, the full ballot preview, and the eligible-voter list, ready
> to email out before the meeting or file with the minutes. Two versions: a
> member version with names and counts, and a leadership version that adds
> the ineligibility reasons. More in the shorts below."

### OPEN & SEND (18:00 – 19:30)

**[SCREEN: Click Open Election. Then Send Ballots. Show the confirmation
summary: sent / failed / skipped with reasons.]**

> "Open the election — it needs at least one accepted candidate or one ballot
> item, and the system will tell you if it's not ready. Then send ballots.
> The system walks your eligible voters, issues each one a unique
> single-use voting token, locks their eligible items to it, and emails a
> voting link. The summary tells you exactly what happened: sent, failed,
> and skipped — with per-member reasons. No email on file, ineligible tier,
> zero eligible items — nobody silently falls through the cracks, and the
> skipped list is emailed to you for follow-up."

> "Two operational notes. Ballot links are built from the installation's
> public address, not from whoever clicked Send. You can see it under
> **Settings → Email**, on the **Email link address** card. If members report
> dead links, have IT look there: the System Owner can correct it right on that
> card, with no restart. Then re-send the ballots, because links already sent
> keep the old address. And tokens expire at the election's end date, or thirty
> days, whichever comes first — re-sending a ballot issues a fresh token."

**[SCREEN: Settings → Email — the "Email link address" card at the top, showing
the address and the line saying where it came from. Use a demo address; do not
capture a real installation's hostname.]**

**[CALLOUT: "Check Settings → Email → Email link address before election night"]**

---

## CHAPTER 8: The Voting Experience (19:30 – 23:00)

### TOKEN VOTING — THE EMAIL LINK (19:30 – 21:00)

**[SCREEN: Phone mockup — open the ballot email, tap Vote Now, land on the
public ballot page]**

> "Members click the link and vote from any device — no login. The token _is_
> the authentication, and it's a 512-bit random value with rate limiting on
> every public ballot endpoint. The link carries the token in the URL
> fragment — the part after the hash mark that browsers never send to any
> server — and the page removes it from the address bar the moment it loads,
> so the credential never sits in an access log or a copied URL. The page
> shows only that voter's eligible items — and in a positional election,
> only the positions their membership type may vote for. Every item starts
> unselected, and choosing Abstain records nothing for that item."

_Production note (2026-12-16):_ the filmed guide `12-elections-04-voting`
(#5223) found the earlier line wrong: items do not default to Abstain. The
email's subject is "Ballot Available: (title)" unless the department edited
the template.

**[PRODUCTION NOTE (2026-12-11): no narration change. Until #5117, a good
link could now and then open on "This link has no voting token. Open the
ballot link from your email." as the page first loaded, most often in Safari
on an iPhone. If a take of the phone mockup shows that message, it predates
the fix; re-shoot on a current build. A link that has really lost its token
still shows it.]**

> "The ballot also adapts to your voting method. Single-choice elections get
> radio buttons. Approval elections get checkboxes — select every candidate
> you support. Ranked choice gets a rank dropdown next to each candidate:
> one is your first preference, and each rank can only be used once."

**[SCREEN: Walk the ballot: approve a membership item, pick a Chief candidate,
type a write-in on another, leave one item on abstain. Review the
confirmation modal. Submit.]**

> "A confirmation modal summarizes every choice before submission — then the
> whole ballot submits atomically. All the votes record together, or none
> do; there is no such thing as a half-submitted ballot."

**[SCREEN: The confirmation screen with receipt hashes displayed]**

> "And this is my favorite detail: the voter gets **receipts**. One code per
> vote. Save them. Later — even after the election closes — anyone holding a
> receipt can verify against the system that the vote was recorded, without
> revealing _what_ the vote was. We'll use these in the audit chapter."

**[PRODUCTION NOTE — 2026-10-06. Re-record any in-app [SCREEN] where the receipt
is meant to stay on screen after "Vote submitted for <position>": until
92468ec2 the page refetched after the vote, flashed its loading skeleton, and
the receipt block was thrown away with it, so a take filmed before that shows it
vanishing (or never painting). It now stays and the verify form reports the
vote counted. The same fix covers a refetch after close or publish, which now
update the page in place.]**

### IN-APP VOTING (21:00 – 21:45)

**[SCREEN: Logged-in member on the election detail page, the ballot on its
Overview]**

> "Members can also vote logged-in, right on the election's page. Same eligibility
> checks, same one-ballot rule — the system tracks that a member voted, by
> either path, and blocks a second attempt."

**[PRODUCTION NOTE — 2026-11-17. RE-RECORD this beat. Since 2026-11-15 a
member's election page has no tab strip: their ballot shows on the page
itself, and only officers see a **Cast Vote** section link. The old narration
said "on the Cast Vote tab". Every "tab" cue in this script is now a
**section** with its own address (`/elections/:id/<section>`), reached from
the section links in the header card, which starts with **Overview**; re-shoot
any cue that shows the old tab bar. On a phone, an officer's Overview is now
the meeting-night dashboard (guide 14, "On a phone, at the meeting").]**

> "The list of who may vote is fixed when you open the election. A member who
> isn't on it is told why: if they still fail a rule — a waiting period,
> attendance or their tier — the message names that rule first. Only a member who
> now passes every rule, say one waived after opening, reads that they aren't on
> the roll that was frozen when the election opened. Either way they can't vote
> without an override."

### THE ANONYMITY MODEL (21:45 – 23:00)

**[SCREEN: Simple diagram callout: user ID + per-election secret salt →
one-way voter hash → stored on the vote. The user ID itself: never stored.]**

> "How can it block double-voting _and_ be a secret ballot? Anonymous
> elections never store who you are on the vote. Instead, your ID is run
> through a one-way hash keyed by a secret salt generated for that election
> alone. The hash proves 'this voter already voted' without saying which vote
> is theirs. And when the election closes, the salt is destroyed — after
> that, connecting members to votes isn't just against policy, it's
> mathematically impossible. Even for the database administrator."

**[CALLOUT: "Salt destroyed at close = de-anonymization permanently impossible"]**

**[PRODUCTION NOTE — 2026-12-08 (#5015). The narration overclaims and the
callout is false. Close destroys the salt in the live database only: a
backup, replica or snapshot taken while voting was open still holds it, and
`wiki/Module-Elections.md` now says so ("What anonymity protects"). Since
#5015 new anonymous votes keep only the hour they were cast, and ballot
submissions are left out of access logs. Re-record this beat. Suggested
narration: "…when the election closes, the salt is destroyed, and the cast
time is only ever kept to the hour. After that, nobody using The Logbook can
connect a member to a vote. The one caveat: a backup taken while voting was
open still has the salt, so lock those down." Suggested callout: "Salt
destroyed at close — protect backups taken before it".]**

---

## CHAPTER 9: Proxy Voting (23:00 – 25:00)

**[SCREEN: Election Settings — proxy voting enabled. Then the election's
Proxies tab.]**

> "If your bylaws allow it and you've enabled it in settings: proxy voting.
> A member who can't attend authorizes another member to vote on their
> behalf. On the Proxies tab, create the authorization — the delegating
> member, the proxy holder, and the reason. The proxy holder gets notified,
> and they're CC'd on the delegating member's ballot notifications."

**[SCREEN: Cast a proxy vote; point out the recorded proxy metadata]**

> "When the proxy votes, the vote is recorded as the _delegating member's_
> vote — their eligibility is what's checked, their one-ballot rule is what
> applies — with full proxy metadata attached: who physically cast it, and
> under which authorization. If the absent member shows up and votes first,
> the proxy attempt is blocked; first vote wins, always."

> "Revoking an authorization stops future proxy votes but never un-casts a
> vote. And every authorization, revocation, and proxy vote is audit-logged."

**[CALLOUT: "Proxy votes carry full metadata: who voted, for whom, under which authorization"]**

**[PRODUCTION NOTE — 2026-12-14. Two corrections. (1) Since #5151 the
**New Proxy Authorization** form picks **Delegating Member (Absent)** and
**Proxy Member (Voting on behalf)** by name from lists; before, it asked for
user IDs, so footage of two ID boxes is out of date. (2) "The proxy holder
gets notified" is not what happens at authorization: the absent member is
emailed, and the proxy holder is copied on the absent member's ballot email
when ballots go out (guide 14, Proxy Voting). Say "the absent member is told,
and the proxy holder is copied on their ballot email".]**

---

## CHAPTER 10: Monitoring While Voting Is Open (25:00 – 26:30)

**[SCREEN: Stats view — ballots issued, ballots received, turnout percentage
climbing. Then the Non-Voters list.]**

> "While the election is open you see participation, not results: how many
> ballots issued, how many returned, turnout percentage. Individual votes
> stay sealed — even from you — unless you deliberately configured immediate
> results visibility, which I'd reserve for informal polls."

> "The Non-Voters view lists eligible members who haven't voted yet. On
> meeting night, that's your last-call list — read it out or use it to nudge
> the room before you close voting."

---

## CHAPTER 11: Closing, Results & Quorum (26:30 – 30:00)

### CLOSING — INCLUDING EARLY (26:30 – 27:30)

**[SCREEN: Click Close Election before the scheduled end time; confirm]**

> "When the last vote is in, close the election. Closing early — before the
> scheduled end time — is the normal move at a live meeting, and everything
> downstream works: the tally runs, runoff conditions are evaluated, pipeline
> results flow, and the anonymity salt is destroyed."

> "And closing early doesn't hide anything: closing is what releases the
> results, early or on schedule, so the room sees them the moment you close.
> Short 12c covers just this."

**[CALLOUT: "Closed early? The results are out the moment you close"]**

**[PRODUCTION NOTE — 2026-11-16. Rewritten: an early close releases the
results (owner decision 2026-10-05, W50-10), and the Publish Results / Hide
Results button is gone from the Results & Publishing panel. The 2026-10-04
note below is superseded.]**

**[PRODUCTION NOTE — 2026-10-04. The control is the **Publish Results** button
(it becomes **Hide Results** once pressed) on a panel titled **Results &
Publishing**; there is no "results visible immediately" toggle on screen —
that was the API field's name. Pre-existing. Narration only; the panel shot
stands if it shows the button.]**

### READING THE RESULTS (27:30 – 29:00)

**[SCREEN: The Results tab — per-position tallies, winner highlighted,
turnout bar, quorum banner]**

> "Results show per-position vote counts with the winner flagged by your
> victory condition, write-ins tallied under their typed names, overall
> turnout, and — if you configured quorum — the quorum banner. For ranked
> choice you see the final round: the winner and the last candidates
> standing."

**[PRODUCTION NOTE — 2026-11-25. The narration promised a round-by-round
elimination; the results show only the final round, and eliminated candidates
read 0 (app review ELEC2-21; decided by the owner on 2026-12-16 to show every
round, not yet built, so the line stands).
Line changed to match. Since #4681 (2026-11-24) a one-seat race marks one
winner even when two candidates clear the bar, and a motion on a ranked-choice
ballot is counted by its own rule; footage showing either older result needs
re-shooting.]**

**[PRODUCTION NOTE — 2026-12-13. Since #5189 a ranked-choice race whose last
two candidates finish level is a tie and follows the election's tie rule, and
a ranked race with no ballots elects nobody. Before, one of the pair was
dropped arbitrarily and the results read 10–0 for a 5–5 race. Optional beat
here: "If the last two finish level, that's a tie, and your tie rule decides
it — just like any other race." Footage of a ranked race with a lopsided
final round from a tied count is now wrong.]**

**[PRODUCTION NOTE — 2026-12-15. Two counting changes; footage check, no
narration change required. Since #5255 a tie for last place in an earlier
ranked round is broken by the earlier rounds (fewest votes in the most recent
round that separated them), and any round where every remaining candidate is
level is a tie under the tie rule; before, the lowest internal id was dropped.
Since #5249 a candidate's share is shown to two decimals and cut, not rounded,
and a supermajority or percentage bar is judged on the votes: 136 of 203 reads
66.99% and fails a 67% bar, where it used to read 67.00% and win. A take
showing a share sitting exactly on a bar it only reached by rounding is
dated. Optional line: "A two-thirds bar means two-thirds of the votes — the
percentage on screen is never rounded up onto it."]**

**[PRODUCTION NOTE — 2026-12-18. Re-rendered for #5249: `12-elections-06-results`,
`12-elections-07-runoffs`, `12-elections-08-auditing`,
`12-elections-11-automation` and short `12q-certified-results` had rounded
each share, so two votes of three read 66.67%. They now cut it as the server
does, 66.66%, and the supermajority bar in their mock data is judged on the
votes. No narration changed.]**

**[PRODUCTION NOTE — 2026-12-16. Since #5299 the rule for a tie for last
place in an earlier ranked round is the department's choice, under **Election
Settings → Defaults → Ranked choice: if candidates tie for last in a round**,
and each ranked-choice election's create form has **If Candidates Tie for
Last in a Round**: **Look back at earlier rounds** (the default, #5255's
rule), **Remove all of the tied candidates**, or **Stop the count and hold a
runoff**, which stops the count with no winner and reads "Tie for last place
in …". Footage check only; optional 8-second add after the ranked-choice
explanation: "And if two candidates tie for last in an early round, your
department decides: look back at earlier rounds, drop them both, or stop and
hold a runoff."]**

**[PRODUCTION NOTE — 2026-12-19. Filmed as guide `12-elections-12-ties`
(Chapter 17, "Ties: Ranked Choice and Motions"), which follows the app where
this chapter is silent. The create form shows **If Candidates Tie for Last in
a Round** only once **Ranked Choice Voting** is chosen, directly under **If
the Top Candidates Tie**, and its hint ends "A tie between the last two
candidates follows the tie rule above." A ranked race's results show the final
round only, so a candidate eliminated earlier reads 0 votes, and the race's
header counts vote rows, one per ranking, not ballots: the guide's 5–5 Captain
race, ten ballots, reads "12 votes". Neither is a defect to re-shoot around;
narrate the rows, not the header.]**

> "If quorum failed, the banner says so, the winner flags are cleared, and
> the numbers stand as advisory. What your bylaws do next is up to you — the
> system just refuses to call it a valid result."

### PUBLISH & REPORT (29:00 – 30:00)

**[SCREEN: Results & Publishing panel — "Results are visible to members",
then **Send Me a Copy** under Results Report]** **[PRODUCTION NOTE — 2026-11-16.
There is no Publish Results switch any more: closing the election releases
the results. The report button is **Send Me a Copy**. Re-shoot this cue.]**

> "The **Results & Publishing** panel is your close-out. There's nothing to
> publish: closing the election is what shows the results to the membership.
> The results report is emailed to the election's creator and leadership when
> it closes, and **Send Me a Copy** sends you another. Then record the outcome
> in your meeting minutes — if the election is linked to the meeting, it's
> displayed right on the minutes page."

---

## CHAPTER 12: Runoffs (30:00 – 32:00)

**[SCREEN: Close a tied majority-condition election. The runoff appears —
show the Runoff Chain timeline.]**

> "Nobody hit the victory condition? With runoffs enabled, the system builds
> the runoff for you at close: a child election, top-two candidates — or
> everyone minus last place, per your setting — write-ins disabled, in draft
> status so you control when it opens. The Runoff Chain view shows the whole
> series: original, runoff one, runoff two, each with its status and vote
> count, up to your configured round limit."

**[SCREEN: Open the runoff, members vote, close it, winner declared]**

> "And the runoff carries the original's full rule set — quorum, position
> eligibility, the meeting link, your overrides — with a fresh anonymity
> salt of its own. Running it at the meeting is one click: opening an
> election _starts_ it, even if its scheduled start was later — so open the
> runoff and the room can vote immediately. Want a defined window instead?
> Edit Dates on the draft lets you set, say, a fifteen-minute floor vote.
> Ballots, votes, close, results. On a meeting night a runoff adds about
> ten minutes, not a second meeting."

**[SCREEN: Show the Edit Dates modal on the draft runoff — Start Now +
15 Min quick buttons — then Open Election]**

**[CALLOUT: "Runoffs are evaluated on every close — early closes included"]**

**[PRODUCTION NOTE — 2026-12-23. Since #5568 a failed quorum never creates a
runoff, and neither do unfilled seats: only a tie or a missing majority does.
Voiding a vote after the close checks again. Guide `12-elections-07-runoffs`
said a failed quorum gets one; its narration is corrected.]**

---

## CHAPTER 13: Auditing — Integrity, Forensics & Disputes (32:00 – 38:00)

> "Here's what separates this from a web poll. Every election carries a
> tamper-evident audit layer, and you should know how to read it _before_
> anyone disputes a result."

### THE INTEGRITY MODEL IN 90 SECONDS (32:00 – 33:30)

**[SCREEN: Diagram callout, three layers:

1. Signature — every vote HMAC-signed over all its fields
2. Chain — each vote's hash linked to the previous vote's
3. Receipt — voter-held proof a vote exists]**

> "Three layers. Every vote is **signed** — an HMAC over the vote's fields:
> candidate, position, rank, proxy data, timestamp. Change anything in the
> database and the signature no longer matches. Every vote is **chained** —
> its hash incorporates the previous vote's hash, so deleting or reordering
> votes breaks the chain visibly. And every voter holds a **receipt** that
> proves their vote exists without exposing its content. On top of all that,
> every operation — open, close, vote, override, rollback, even pulling a
> forensics report — lands in the organization-wide tamper-proof audit log."

### RUNNING AN INTEGRITY CHECK (33:30 – 34:30)

**[SCREEN: The Integrity check — "142 votes verified, 0 tampered, chain
verified, status PASS"]**

> "One click re-verifies every signature and walks the whole chain. PASS
> means no vote was altered, deleted, or reordered since casting. FAIL names
> the exact tampered vote IDs. Run it before you announce results — it takes
> seconds, and 'the integrity check passed' is a wonderful sentence to say
> out loud at a meeting."

### THE FORENSICS REPORT (34:30 – 36:00)

**[SCREEN: The election's **Integrity & Audit** section (address ending
`/integrity`) — walk each section]**

**[PRODUCTION NOTE — 2026-11-16. Elections pages were reorganised (#4297,
merged 2026-11-15): each election has a header with the stages, voting window,
turnout and winner rule, and the Open / Close Nominations / Close Election /
Certified Results buttons beside the status badge. Sections are links with
their own addresses (`/elections/<id>/results`), not tabs. The old Forensics &
Integrity panel is now the **Integrity & Audit** section and loads on arrival.
Election Settings is reached from the **Elections pages** row, not a gear.
Re-shoot any footage of the tabs, the gear or the Forensics toggle.]**

**[PRODUCTION NOTE — 2026-11-17. RE-RECORD the shot. The collapsible
Forensics & Integrity block at the bottom of the page is now the **Integrity &
Audit** section in the header's section links (open and closed elections),
and the report loads on arrival. Narration changed from "pull Forensics".]**

> "For a dispute, open Integrity & Audit — one report with everything: the integrity
> results; every soft-deleted vote with who deleted it and why — votes are
> never physically erased; rollback history; token issuance and usage — who
> got ballots, which were used, access counts; anomaly detection flagging
> IPs with unusual vote counts; and an hour-by-hour voting timeline that
> makes ballot-stuffing bursts jump out. Three context notes: a shared
> station computer legitimately produces many votes from one IP — read
> anomalies with judgment. Anomalies show only a _thresholded_ suspicious
> list, never a full per-IP vote map — that map could identify voters in a
> small department. And for anonymous elections, per-vote IP data is erased
> the moment the election closes — the same moment the anonymity salt is
> destroyed — so run IP-based checks while voting is open. Pulling this
> report is itself audit-logged."

### RECEIPTS, DISPUTES & THE ROLLBACK RULE (36:00 – 38:00)

**[SCREEN: Verify a receipt via the verification endpoint — valid, timestamp,
position. Then attempt a rollback on the closed election — show the refusal.]**

> "A member claims their vote wasn't counted? Ask for their receipt. Valid —
> here's proof it was recorded, timestamp and position, content still
> secret. Invalid — now you have a real problem report, and forensics is
> your next stop. This works because receipts are handed to voters at
> submission time — remind members to save them."

> "Last rule, and it's important: an anonymous election that has votes
> **cannot be reopened** after closing. The salt that made voter hashes
> comparable was destroyed at close — reopening would let everyone who
> already voted vote again, undetectably. The system refuses, tells you why,
> and the answer is a fresh election. A closed election with _zero_ votes
> can still be rolled back — that's for the 'opened it by mistake' case.
> Every rollback requires a written reason and emails all of leadership."

**[CALLOUT: "Closed + anonymous + has votes = permanent. By design."]**

### WRAP-UP (38:00 – 38:30)

> "That's the full lifecycle: configure, build, verify eligibility, test,
> send, vote, monitor, close, publish, run off, and audit. Your next election
> can be counted in seconds, defended in a dispute, and secret to everyone —
> including you. Below this video: a shorts pack covering the ten edge cases
> that generate every election-night support question."

**[SCREEN: End card — subscribe, shorts pack playlist, docs link]**

---

## CHAPTER 14: Nominations — Let the Membership Build the Ballot (38:30 – 43:00)

_(Added 2026-07-29. Chapters 14–16 can also be produced as a standalone
"Meeting-Night Elections" follow-up video.)_

**[SCREEN: A draft positional election — the Open Nominations button]**

> "So far, the secretary typed in every candidate. But most bylaws say the
> _membership_ nominates. That's now a first-class phase: on a draft election
> with positions, open nominations. The election enters the nomination phase —
> before voting, before the ballot is final — and every active member gets an
> announcement email."

**[SCREEN: A member's view — the Nominations tab: position selector, member
picker, statement box]**

> "Any member can nominate. Nominate _yourself_ and you're on the pending
> ballot immediately. Nominate _someone else_ and here's the important part:
> they get an email — 'you've been nominated for Captain, accept or decline' —
> and they only reach the ballot after they accept. Nobody gets drafted onto a
> ballot they never agreed to. Declining removes the entry; the audit log
> keeps the record."

**[SCREEN: Nominations list — Accepted badges, a Pending entry, an
accept/decline flow on the nominee's screen]**

> "Guardrails: nominees must be active members of your department, duplicates
> are rejected, and one member can have at most ten pending third-party
> nominations outstanding per election — nomination-spamming the entire
> roster isn't a thing."

**[SCREEN: Close Nominations]**

> "Nominations stay open until you select Close Nominations — the election
> returns to draft, you finalize the ballot
> from the accepted nominees, and open voting as usual. And if your
> department doesn't work this way? One toggle in Election Settings turns
> the whole feature off."

_Production note (2026-12-16):_ no screen sets a nomination deadline (the
field exists only in the API), so the earlier "set a nomination deadline and
the system closes it for you" was not filmable and has been cut. A nominee can
also decline a nomination already accepted for them, or their own
self-nomination, while nominations are open (#5223, 2026-12-15).

**[CALLOUT: "Nominated ≠ on the ballot — the nominee must accept"]**

---

## CHAPTER 15: Paper Ballots, Attestation & the Printable Ballot (43:00 – 49:00)

**[SCREEN: The Print Blank Ballots button; the generated PDF]**

> "Some departments — some votes — still want paper in the room. Fine: the
> system meets you there. **Print Blank Ballots** generates the official
> blank ballot straight from the election setup: positions in ballot order,
> accepted candidates, write-in lines, and instructions matched to your
> voting method. Print, distribute, vote, count."

### RECORDING THE TALLY (44:00 – 45:30)

**[SCREEN: Record Paper Ballots modal — per-candidate counts, notes field]**

> "Now get the count into the system. Record Paper Ballots takes the
> per-candidate tallies and stores one vote row per mark — flagged as
> manual, attributed to the recording officer. Those are votes, not sheets:
> four ballots marked in three races are eleven votes, and the batch card says
> so — four ballots, eleven votes. These votes carry no voter
> identity — the officers' count is the source of truth — but they're signed
> and chained exactly like electronic votes. The integrity check covers the
> whole mixed ballot box, and a paper vote can't be quietly re-labeled as
> electronic later. The certified results PDF lists every paper batch, with
> its ballots and its votes."

_Production note (2026-12-16):_ no screen shows paper and electronic totals
separately; only the certified PDF lists the batches. The record button reads
**Record N Votes** and the card **N ballots · N votes** since #5223
(2026-12-15).

_Production note (2026-12-16):_ since #5391 an approval or multi-seat race
decided by a majority, two-thirds or percentage bar needs **Physical ballots
in this stack**; leaving it blank is refused ("… is decided by a share of
ballots cast: enter the number of physical ballots in this stack"). Fill the
field in this take if the demo race is one of those. Optional line: "For an
approval or multi-seat race decided by a share, enter how many sheets were in
the stack — the system won't guess."

**[SCREEN: Enter an absurd count — the plausibility guard fires]**

> "Typo protection: a count that exceeds what's mathematically possible —
> eligible voters times allowed votes — is rejected with the numbers spelled
> out. Genuinely correct anyway? An explicit over-count override records it,
> and that override lands in the audit log at warning severity."

### ATTESTATION — FOUR-EYES FOR PAPER COUNTS (45:30 – 48:00)

**[SCREEN: The Paper-Ballot Batches panel — a batch in Pending status, "1 of 2
attestations"]**

> "Here's the piece that makes paper defensible: attestation. By default, a
> recorded batch starts _pending_ — stored, signed, chained, but **excluded
> from results** — until two officers _other than the recorder_ attest that
> the entered numbers match the physical count. The recorder can never attest
> their own batch, each officer counts once — the database enforces both —
> and your department picks the requirement: zero to three, in Election
> Settings."

**[SCREEN: A second officer clicks Attest; the batch flips to Confirmed;
results update]**

> "Requirement met, batch confirms, ballots count. Mis-keyed batch? Void it
> with a reason and re-record — same soft-delete honesty as everything else.
> Two details worth knowing: each batch snapshots the requirement at record
> time, so changing the setting later never silently confirms old batches.
> And attestation only works while voting is open — a batch still pending at
> close stays out of the certified results, with a warning event in the
> audit log. No unverified paper ever slides into a certified total."

**[CALLOUT: "Secretary records. Two officers confirm. Then it counts."]**

### THE LIVE TURNOUT BOARD (48:00 – 49:00)

**[SCREEN: The Live Turnout panel, fullscreen on a projector mockup —
ballots received vs eligible, quorum progress bar climbing]**

> "While all this is happening, put the Live Turnout panel on the projector:
> ballots received against the frozen eligible roll, quorum progress,
> auto-refreshing. It never shows candidate tallies before close — the room
> sees participation, never a scoreboard that could swing votes."

---

## CHAPTER 16: Set-and-Forget — Automation, Ties, Write-Ins & Certification (49:00 – 55:00)

### LIFECYCLE AUTOMATION (49:00 – 50:30)

**[SCREEN: The election form — Open Automatically at Start Time toggle,
Auto-Remind Non-Voters window select]**

> "A background task sweeps every fifteen minutes and does the timing work.
> Auto-close is always on: an open election past its end date closes itself —
> because closing is what finalizes results, evaluates runoffs, and destroys
> the anonymity salt. An overdue election left open is a privacy problem, so
> the system won't leave one. Auto-_open_ is opt-in per election: flag a
> draft and it opens itself at start time — through the real open path, so
> an invalid draft is skipped and retried, never force-opened."

**[PRODUCTION NOTE — 2026-12-14 (#5151). The hint under **Open Automatically at
Start Time** used to say ballot emails are "still sent separately", which was
wrong: the scheduled open emails the ballots. It now says the ballots are
emailed when it opens. Footage of the toggle from before 2026-12-13 shows the
old hint; re-shoot the cue, and it is worth saying aloud that the ballots go
out by themselves.]**

### REMINDERS THAT DON'T DOUBLE-SEND (50:30 – 51:30)

**[SCREEN: Remind Non-Voters — the confirmation; then the auto-reminder
window setting]**

> "Remind Non-Voters emails a fresh ballot link to eligible members who
> haven't voted — the list is recomputed at send time, so nobody who voted
> gets nagged. There's a one-hour cooldown, an old member's previous link is
> only expired once the new email is confirmed handed off — a bounce never
> strands anyone with zero working links — and you can schedule exactly one
> automatic reminder before close. Manual or automatic, the system sends at
> most one; a fresh link per reminder, one vote per member, always."

### TIES & WRITE-INS (51:30 – 53:00)

**[SCREEN: The tie_policy selector on the election form; then a closed
election showing a flagged tie, no winner declared]**

> "Decide your tie rule _before_ the vote: co-winners — the legacy default —
> or runoff, revote, or chair-decides. Under anything but co-winners, a tie
> declares no winner: it's flagged in the results, audited, and handed to
> your bylaws process. Arguing about the tie-break rule _after_ seeing the
> tally is exactly the meeting this prevents."

**[PRODUCTION NOTE — 2026-12-16. Since #5368 a tied Approve / Deny item has
no co-winners: under co-winners it reads "Tie for … — the motion fails; a
tied question does not carry." and the report says **Motion failed**.
Shoot the flagged tie on a candidate race. Optional line after "co-winners":
"— for candidates. A tied motion simply fails."]**

**[PRODUCTION NOTE — 2026-12-19. Checked against the app for guide
`12-elections-12-ties`. The tie notice appears on a motion only when its rule
lets Approve and Deny both "win" an even split: **Most Votes Wins**, or a bar
of 50% or less. Under the usual **Majority Required (>50%)** a 4–4 motion
clears no bar, is never flagged as a tie, and simply fails with no notice on
the results screen, so the guide films the tied motion on a plurality ballot.
**Motion failed** is printed by the emailed results report (under its tie line
"Tie — the motion fails; a tied question does not carry"); the certified
results PDF prints the tie line, "TIE for … — the motion fails; a tied
question does not carry.", and no separate **Motion failed** line. Narrate
"the report", not "the certified results", for **Motion failed**.]**

**[PRODUCTION NOTE — 2026-12-23. Since #5568 a tied motion fails under every tie
rule, not only co-winners, and a motion without quorum is reported as "No valid
vote (quorum not met)". The narration in `12-elections-12-ties` still holds.]**

**[SCREEN: Merge Write-Ins modal — "J. Smith", "John Smith" merged into one
candidate; results re-tally]**

> "And write-ins: three spellings of the same name tally as three candidates
> until you merge them. The merge is an audited _alias_ — the signed vote
> rows are never touched, so the integrity check still passes — and results
> count every variant under the real candidate."

### CLONE & CERTIFY (53:00 – 55:00)

**[SCREEN: Clone Election modal — new dates, copy-candidates checkbox]**

> "Next year? Clone. The configuration copies; votes, tokens, attendees,
> overrides, and the salt never do — a fresh salt means the clone can't be
> correlated with the original's voter hashes."

**[SCREEN: A closed election — Download Certified Results; page through the
PDF: tallies, turnout/quorum, attestation trail, integrity result,
signature lines]**

> "And the finale: the Certified Results package, available once the
> election closes. Final tallies with winners or flagged ties, turnout and
> quorum against the frozen roll, the full paper-batch attestation trail,
> the integrity verification run at generation time — and signature lines
> for wet-ink certification. Sign it, file it with the minutes, and the
> next 'are we sure about that count?' is answered with a document instead
> of a debate."

**[PRODUCTION NOTE — 2026-11-23. Since #4588 the certified results print the
department's mailing address, phone and FDID under its name and a report
number (RPT-…) on page 1 and in each later page's header. Narration still
holds; footage recorded before then shows neither, so re-shoot the page-through
(about 10 seconds) when this chapter is next refreshed.]**

**[CALLOUT: "Close → verify → certify → sign → file with the minutes"]**

---

## Clip Extraction Guide

| Clip                             | Timecode    | Standalone Title                                         |
| -------------------------------- | ----------- | -------------------------------------------------------- |
| Election Settings                | 2:00–3:30   | "Election Settings Every Department Should Check"        |
| Voting Methods Explained         | 4:30–5:45   | "Simple Majority vs Ranked Choice vs Approval Voting"    |
| Quorum & Victory Conditions      | 5:45–7:30   | "Quorum, Supermajorities & Victory Conditions"           |
| Ballot Builder                   | 7:30–11:00  | "Building a Department Ballot"                           |
| Eligibility Deep Dive            | 13:00–17:00 | "Who Can Vote? Eligibility, Rosters & Overrides"         |
| Test Ballot & Send               | 17:00–19:30 | "Test Your Ballot Before You Send 400 of Them"           |
| The Voting Experience            | 19:30–23:00 | "How Members Vote (And Why It's Actually Secret)"        |
| Proxy Voting                     | 23:00–25:00 | "Proxy Voting: Setup to Cast"                            |
| Closing & Results                | 26:30–30:00 | "Closing an Election & Publishing Results"               |
| Runoffs                          | 30:00–32:00 | "Automatic Runoff Elections"                             |
| The Audit Layer                  | 32:00–38:00 | "Auditing a Department Election (Integrity & Forensics)" |
| Nominations                      | 38:30–43:00 | "Member Nominations: Open Phase to Final Ballot"         |
| Paper Ballots & Attestation      | 43:00–49:00 | "Paper Ballots With a Digital Audit Trail"               |
| Automation, Ties & Certification | 49:00–55:00 | "Election Autopilot, Tie Policies & Certified Results"   |

---

---

# Edge-Case Shorts Pack (12a – 12q)

**Format:** 60–120 seconds each, vertical (1080×1920), standalone — no series
context required. Each answers one real support question. Record against the
same demo org as Script 12 for visual continuity.

---

## SHORT 12a: "Why Can't This Member Vote?" — Eligibility Debugging

**Length:** 90 seconds
**Audience:** Election admins

**[SCREEN: Eligibility Roster, a red row]**

> "A member says they can't vote. Don't guess — look it up. Eligibility
> Roster, search their name."

**[SCREEN: Expand the red row — per-item reasons visible]**

> "The roster tells you exactly why, per ballot item: wrong membership type —
> here it wants regular members and they're probationary. Not checked in at
> the meeting. Attendance percentage below the tier's minimum. A waiting period
> they haven't served, or an election-wide attendance rule. Or they're not
> on the election's voter list."

**[SCREEN: Ballot preview for that member]**

> "Still unsure? Preview their exact ballot — it uses the same eligibility
> code the real ballot uses, so what you see is what they get."

**[SCREEN: Overrides tab → "+ Add Override" → pick the member → type a Reason
(at least ten characters) → "Add Override"; back on the roster the row shows
"Voter Overrides"]**

> "If they _should_ be able to vote, open the **Overrides** tab, press **Add
> Override**, pick the member and give a reason — ten characters at least, and
> it's logged — then re-send their ballot so their new token picks up the
> change."

**[PRODUCTION NOTE — 2026-10-04. There is no "Grant Override" button on the
roster row; overrides have always been added on the Overrides tab
(pre-existing). Since 2026-09-30 the member is chosen from a picker rather than
typed as a user ID. Re-record this cue.]**

**[CALLOUT: "Roster → reason → override → re-send"]**

---

## SHORT 12b: Test Ballots — Practice Without Polluting the Results

**Length:** 60 seconds
**Audience:** Election admins

**[SCREEN: Send Test Ballot; the [TEST] email arrives]**

> "Before ballots go department-wide, send one to yourself. Real email, real
> link, real ballot."

**[SCREEN: Cast a test vote; then show Results — zero votes]**

> "And yes — actually vote on it. Test votes are flagged internally: they
> never appear in results, statistics, or rosters, and they don't use your
> real vote. When the real election runs, you vote again like everyone else."

**[SCREEN: The same admin's real vote landing later — counted]**

> "Practice run, zero consequences. Every election, every time."

**[CALLOUT: "Test votes: never counted, never block your real vote"]**

---

## SHORT 12c: Closed Early? Here's Why Results Are Hidden

**Length:** 75 seconds
**Audience:** Election admins

**[PRODUCTION NOTE — 2026-11-16. Do not film as written. Its premise is gone:
closing an election early now releases the results at once (owner decision
2026-10-05, W50-10), and the Publish Results button no longer exists. Retitle
before filming (for example "Closed Early? Your Results Are Already Out") and
re-shoot every cue. The narration below has been corrected.]**

**[SCREEN: Close an election at the meeting, hours before its scheduled end]**

> "You closed the vote at the meeting, hours before the scheduled end. Do the
> results wait for that time? No."

**[SCREEN: Results & Publishing panel — "Results are visible to members" and
"Closing the election released them, early or at the scheduled end alike."]**

> "Closing is what releases the results, early or on schedule. They're live for
> the membership the moment you close, the report goes to the election's
> creator and leadership, and **Send Me a Copy** sends you one too."

> "Runoffs, by the way, don't wait either — if one's needed, it was
> already created the moment you closed."

**[CALLOUT: "Early close = instant results"]**

---

## SHORT 12d: Your Vote Receipt — Proof Without Exposure

**Length:** 60 seconds
**Audience:** All members

**[SCREEN: Phone — ballot submitted, receipt codes on the confirmation screen]**

> "When you submit your ballot, you get receipts — one code per vote. Screenshot
> them."

**[SCREEN: The receipt verification check returning valid + timestamp]**

> "Ever wonder if your vote actually counted? Verify the receipt. The system
> confirms a vote with that receipt exists — when it was cast and for which
> office — but never _what_ you voted. Not to you, not to the officers, not
> to anyone."

> "Proof it counted. Secret forever. That's the deal."

**[CALLOUT: "Save your receipts — proof your vote was counted"]**

---

## SHORT 12e: Proxy Voting in Two Minutes

**Length:** 120 seconds
**Audience:** Secretaries, election admins

**[SCREEN: Election Settings — proxy voting toggle + max proxies]**

> "Member can't make the meeting, bylaws allow a proxy? First: proxy voting
> is off until you enable it in Election Settings — and you cap how many
> members one person can represent."

**[SCREEN: Proxies tab — create an authorization]**

> "On the election, authorize it: who's absent, who votes for them, and why.
> The proxy holder is notified and CC'd on the ballot emails."

**[SCREEN: Proxy holder casting; show the vote recording under the delegator]**

> "The proxy's vote records as the _absent member's_ vote — their
> eligibility, their one-ballot limit — with metadata showing who physically
> cast it and under which authorization."

**[SCREEN: The absent member trying to vote afterward — blocked]**

> "If both try to vote, first one in wins; the second is blocked. Revoking an
> authorization stops future votes but never un-casts one. And all of it —
> authorization, vote, revocation — is in the audit log."

**[CALLOUT: "Enable → authorize → vote → audit trail"]**

---

## SHORT 12f: Nobody Won — Automatic Runoffs

**Length:** 90 seconds
**Audience:** Election admins

**[SCREEN: Results — three candidates, none over 50%, majority required]**

> "Three candidates, nobody over fifty percent, and your rules require a
> majority. On paper, that's a second ballot and another hour. Here:"

**[SCREEN: Close the election; the runoff appears in the Runoff Chain]**

> "Close the election — the runoff already exists. Top two candidates
> advance — or drop just the last-place finisher, your choice — write-ins
> off, created as a draft so you pick the moment."

**[SCREEN: Adjust dates, open, vote, close — winner]**

> "Check its dates, open it, members vote on fresh ballots, close, done. The
> Runoff Chain shows the whole series — original through final — with a
> round cap so it can't loop forever. Works even when you close the original
> early."

**[CALLOUT: "No majority? The runoff is already built"]**

---

## SHORT 12g: Quorum — Making Elections Count (Literally)

**Length:** 90 seconds
**Audience:** Election admins, leadership

**[SCREEN: Election form — quorum type percentage, value 51]**

> "A vote with ten of your eighty members isn't much of a mandate. Set a
> quorum: a turnout percentage, or a hard voter count."

**[SCREEN: Results with the quorum banner — met, winners flagged]**

> "Meet it, and results certify normally. Miss it —"

**[SCREEN: Results with quorum FAILED — winner flags cleared, advisory note]**

> "— and the system shows the numbers but clears every winner flag and marks
> the outcome advisory. No accidental certification of a hollow vote."

> "And the denominator is fair: only members _allowed_ to vote count toward
> it. Social members who may not vote can't sink your quorum — and
> members you granted overrides count in."

**[CALLOUT: "Quorum failed = numbers shown, no winners declared"]**

---

## SHORT 12h: Why You Can't Reopen a Closed Election

**Length:** 75 seconds
**Audience:** Election admins

**[SCREEN: Rollback attempt on a closed anonymous election with votes — the
refusal message]**

> "Closed the election, someone wants it reopened — and the system says no.
> Here's why that's protecting you."

**[SCREEN: Diagram callout: salt → voter hashes; salt destroyed at close]**

> "In an anonymous election, double-voting is blocked by voter hashes built
> from a secret per-election salt — and that salt is destroyed at close.
> That's what makes your members' votes permanently secret. But it also
> means a reopened election couldn't recognize who already voted. Everyone
> could vote twice, undetectably."

**[SCREEN: Show rollback succeeding on a closed election with zero votes]**

> "So: closed with votes — permanent; run a new election, it takes two
> minutes. Closed by accident with _no_ votes — rollback works fine, with a
> written reason, and leadership gets notified either way."

> "One thing a voter will notice if you do roll back after sending ballot
> links: the old link now says the election was closed and reopened, rather
> than claiming it had expired. A link replaced by a reminder still says it was
> replaced by a newer ballot email."

**[PRODUCTION NOTE — 2026-10-06. New line, about 15 seconds (5b4c798b). Before
this, a link retired by a zero-vote rollback read "Voting token has expired"
even days before the end. Also: the election list's card for an election closed
early now shows the close date, not the scheduled end; the help popover on
/elections is a readable width. Retake any older /elections [SCREEN] showing a
narrow help popover.]**

**[CALLOUT: "Vote secrecy and reopening can't coexist. Secrecy wins."]**

---

## SHORT 12i: Investigating a Disputed Election

**Length:** 120 seconds
**Audience:** Leadership, election admins

**[SCREEN: The Integrity & Audit section]**

**[PRODUCTION NOTE — 2026-11-17. RE-RECORD the shot: Forensics is now the
**Integrity & Audit** section, see chapter 13.]**

> "'The count is wrong.' 'Someone voted twice.' Don't argue — investigate.
> One report answers it."

**[SCREEN: Integrity section — PASS]**

> "Step one, integrity: every vote's cryptographic signature re-verified,
> the vote chain walked end to end. PASS means nothing was altered, deleted,
> or reordered since casting. A FAIL names the exact votes."

**[SCREEN: Audit trail — vote_double_attempt entries; deleted votes section;
timeline chart]**

> "Step two, the audit trail. Double-vote attempts? Already blocked at the
> database — and logged. Removed votes? Soft-deleted only, with who and why.
> The voting timeline exposes stuffing bursts; IP anomalies get flagged —
> just remember a shared station computer looks 'anomalous' and isn't."

**[SCREEN: Receipt verification — valid]**

> "Step three, the voter's receipt: valid proves their vote was recorded —
> content still secret."

> "Save the report, keep it with the minutes. Every step you just took was
> itself audit-logged — including you pulling the report."

**[CALLOUT: "Integrity check → audit trail → receipts. Then decide."]**

---

## SHORT 12j: Choosing a Voting Method

**Length:** 90 seconds
**Audience:** Leadership, bylaw committees

**[SCREEN: The "How is the Winner Determined?" dropdown]**

> "Three ways to count a vote, and one higher bar — pick by the race, not by
> habit."

**[SCREEN: Quick visual for each — one mark; ranked list; multiple checks;
2/3 bar]**

> "**One choice per voter**: one member, one mark. Two-candidate races, routine
> officer elections. That's what the election page calls it afterwards, with
> who wins on its own **Winner** row."

> "**Ranked choice**: rank your preferences; last place is eliminated round
> by round until someone has a true majority. Three-plus candidates, no
> spoiler effect, no runoff night — usually."

> "**Approval**: check everyone you'd accept; most approvals wins. Board
> seats, 'any of these is fine' votes."

> "**Two-thirds**: one choice, higher bar — the bylaw amendment. Pick
> **Two-Thirds Required**, not a percentage: sixty-seven percent fails two
> votes in three. **Supermajority** is for any other percentage your bylaws
> name."

> "Whatever you pick, ballots submit atomically, duplicates are blocked at
> the database, and results show the math — including every ranked-choice
> elimination round."

**[CALLOUT: "2 candidates → simple. 3+ → ranked. 'Any of these' → approval. Bylaws → two-thirds."]**

---

## SHORT 12k: The Pre-Meeting Package

**Length:** 90 seconds
**Audience:** Secretaries

**[SCREEN: Election detail page, Communication section — click Pre-Meeting Package]**

> "Annual meeting in two weeks? Send the package. One click builds a
> print-ready PDF: the meeting agenda, every ballot item with its candidates
> and statements, the election rules — quorum, voting method, proxies — and
> the eligible-voter list."

**[SCREEN: The modal — prefill Leadership, remove one chip, add an outside address]**

> "Prefill the recipients from leadership or all eligible voters, then edit
> freely — drop anyone, add outside addresses like board counsel. Everyone's
> BCC'd."

**[SCREEN: Toggle the full-roster checkbox; show the two PDF variants side by side]**

> "Two versions: members get names and counts. Leadership's version adds who's
> _not_ eligible and why — tier and attendance details that shouldn't go
> department-wide."

**[SCREEN: The Preview PDF download links]**

> "Or skip sending entirely — download the PDF and attach it to your own
> email, print it for the meeting, file it with the minutes. Either way, it's
> audit-logged."

**[CALLOUT: "One click: agenda + ballot + voter roster, ready to mail"]**

---

## SHORT 12l: "Why Isn't My Paper Batch Counting?" — Attestation

**Length:** 75 seconds
**Audience:** Election admins

**[SCREEN: A recorded paper batch in Pending status — results unchanged]**

> "You entered the paper tally, and the results didn't move. That's not a
> bug — that's the four-eyes rule."

**[SCREEN: The Paper-Ballot Batches panel — "1 of 2 attestations"]**

> "A paper batch starts _pending_ until enough officers — two by default,
> and never the person who recorded it — attest that the entered numbers
> match the physical count. Pending votes are stored, signed, and chained;
> they just don't count yet."

**[SCREEN: A second officer clicks Attest; batch flips to Confirmed]**

> "Get your attesting officers to the batch panel, they click Attest, the
> batch confirms, the results update. Mis-keyed? Void with a reason and
> re-record. And do it before close — a batch still pending when the
> election closes stays out of the certified results, permanently."

**[CALLOUT: "Pending batch = needs officer attestations. Attest before close."]**

---

## SHORT 12m: Nominated? You Have to Accept

**Length:** 60 seconds
**Audience:** All members

**[SCREEN: Phone — the "You've been nominated" email]**

> "A member nominated you for office. You're not on the ballot yet — and
> that's on purpose."

**[SCREEN: The accept / decline choice]**

> "Third-party nominations wait for _you_: accept, and you're on the ballot
> when nominations close. Decline, and the entry is removed — no hard
> feelings, and the audit log keeps the paperwork. Nominate yourself and
> you've accepted implicitly."

> "Answer before nominations close — unanswered nominations never reach the
> ballot. Changed your mind after accepting? Decline from the Nominations tab
> while nominations are still open."

**[CALLOUT: "No one gets drafted onto a ballot — accept or it doesn't count"]**

---

## SHORT 12n: The Election That Runs Itself

**Length:** 75 seconds
**Audience:** Election admins

**[SCREEN: Election form — auto-open toggle + reminder window select]**

> "Three timers, zero calendar reminders. One: flag a draft to open itself
> at start time — through the real open path, so a broken draft is skipped,
> never force-opened. Two: set a reminder window and every non-voter gets a
> fresh ballot link, once, before close — the system recomputes who hasn't
> voted at send time, and it never double-sends."

**[SCREEN: An overdue open election closing itself; audit entries appear]**

> "Three — and this one's not optional: an election past its end date closes
> itself. Closing is what finalizes results, evaluates runoffs, and destroys
> the anonymity salt, so leaving one open overnight isn't a convenience,
> it's a privacy hole. Every automatic action lands in the audit log."

**[CALLOUT: "Auto-open: opt-in. Auto-remind: opt-in. Auto-close: always."]**

---

## SHORT 12o: Ties — Decide the Rule Before the Vote

**Length:** 60 seconds
**Audience:** Leadership, bylaw committees

**[SCREEN: The tie-policy selector on the election form]**

> "Two candidates at nineteen votes each. What happens next should be in
> your bylaws — not decided at 9 PM by whoever argues loudest."

**[SCREEN: Results showing a flagged tie, no winner declared]**

> "Set the tie policy when you create the election: co-winners, runoff,
> revote, or chair-decides. Anything but co-winners means a tie declares
> _no_ winner — it's flagged in the results, logged in the audit trail, and
> routed to the process you chose in advance."

**[PRODUCTION NOTE — 2026-12-16. Since #5368 co-winners applies to candidate
races only; a tied motion fails. Keep the nineteen-all example a candidate
race.]**

**[CALLOUT: "Pick the tie-break rule before anyone sees a tally"]**

---

## SHORT 12p: Three Spellings, One Candidate — Merging Write-Ins

**Length:** 60 seconds
**Audience:** Election admins

**[SCREEN: Results with "J. Smith", "John Smith", "Jon Smith" as separate
write-in rows]**

> "Your write-in favorite got fifteen votes — split across three spellings.
> Don't certify that."

**[SCREEN: Merge Write-Ins — select variants, pick the target, confirm]**

> "Merge Write-Ins consolidates the variants under one candidate. And here's
> why auditors love it: the merge is an _alias_. The signed vote rows are
> never edited — the integrity check still passes — results just re-count
> every variant under the real name. The merge itself is audit-logged."

**[CALLOUT: "Merge is an audited alias — signed votes are never touched"]**

---

## SHORT 12q: The Certified Results Package

**Length:** 75 seconds
**Audience:** Secretaries, leadership

**[SCREEN: A closed election — Download Certified Results; page through the
PDF]**

> "The election's closed. Now make it official. One download builds the
> certification package: final tallies with winners — or flagged ties —
> turnout and quorum against the frozen voter roll, every paper batch with
> its recorder and attesting officers, and an integrity verification run
> the moment the PDF was generated."

**[SCREEN: The officer signature lines at the end of the PDF]**

> "Last page: signature lines. Sign it at the meeting, file it with the
> minutes. Next time someone asks 'are we sure about that count?' — you
> hand them a document, not an argument."

**[CALLOUT: "Tallies + attestations + integrity check + signatures = done"]**

**[PRODUCTION NOTE — 2026-11-23. As in Chapter 16's certified-results beat:
the PDF now carries the department's identity line and a report number on
every page. Narration holds; re-shoot the page-through if it was recorded
before 2026-11-23.]**

---

## Production Notes (Shorts Pack)

- Record all shorts against the **same demo election** used for Script 12 —
  reuse captures where timecodes overlap.
- 12a, 12c, and 12h resolve the three highest-frequency support questions —
  prioritize these if producing incrementally. Expect 12l (pending paper
  batches) to join that tier once departments adopt paper-ballot entry.
- 12d, 12j, 12m, and 12o are evergreen and member/leadership-facing — good
  candidates for department onboarding playlists.
- 12l–12q (added 2026-07-29) pair with Chapters 14–16 and share their demo
  captures — record them in the same session.
- Each short's `[CALLOUT]` doubles as its YouTube thumbnail text.

## AUGUST 14 RELEASE INSERTS — SAVED BALLOTS, PAPER COUNTS, AND FROZEN ROLLS

### Add to “BALLOT ITEMS & TEMPLATES” — 1:30

**[SCREEN: Your saved ballots shows name, item count, replacement warning and a trash icon; selecting one arms a Replace / Cancel confirmation. Then before/apply/after election settings.]**

> "A saved ballot stores structure and election settings—not candidates, voters,
> tokens, votes, attendance, or results. The picker only shows its name, item
> count, warning, and actions, so verify restored voting method and write-in
> setting in Preview Ballot after applying. Applying creates fresh item IDs.
> Names are case-insensitively unique; replace and delete require confirmation."

### Add to “OPEN & SEND” and “TOKEN VOTING” — 0:50

> "Opening freezes the eligible roll. The server checks it when issuing ballot
> email and again when redeeming the token, so an old link cannot bypass the
> snapshot. Use a voter override, on the Overrides tab, for an approved late
> change. Null snapshots
> exist only on legacy elections and keep their former live-roll behavior."

### Add to “RECORDING THE TALLY” — 0:40

> "Record the attested physical-paper count as turnout evidence. Combined paper
> counts cannot exceed the eligible roster. This is separate from entering each
> position's tally and from electronic vote records."

**EDITOR:** Add 3:00, update runtime and all later timestamps, and add saved-template/frozen-roll clips to the extraction table.
