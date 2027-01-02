# Elections & Voting

The Elections part of The Logbook runs department votes from start to finish.
It handles nominations, secret ballots, proxies, emailed ballots, paper
ballots counted in the room, runoffs and a record that proves the result. A
vote can happen at a meeting, by email, or both.

## Lesson at a Glance

|                     |                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| **Who this is for** | Every member, for voting. The secretary and other officers who run elections, for everything else |
| **What you need**   | The Elections module turned on. Running elections needs a role that can manage elections          |
| **Essential path**  | Members: about 10 minutes. Election officers: about 90 minutes                                    |
| **Full guide**      | About 2 hours                                                                                     |
| **Last verified**   | 2026-11-17                                                                                        |
| **Owner**           | Your department's secretary                                                                       |

**Members:** read [Elections Overview](#elections-overview),
[The Nomination Phase](#the-nomination-phase) and
[Casting Votes](#casting-votes). If you hold someone's proxy, read
[Proxy Voting](#proxy-voting).

**Election officers:** read the whole guide.

---

## Table of Contents

1. [Elections Overview](#elections-overview)
2. [Creating an Election](#creating-an-election)
3. [Configuring Ballot Items](#configuring-ballot-items)
4. [Saved Ballot Templates](#saved-ballot-templates)
5. [The Nomination Phase](#the-nomination-phase)
6. [Nominating Candidates](#nominating-candidates)
7. [Voter Eligibility & Overrides](#voter-eligibility--overrides)
8. [The Pre-Meeting Package](#the-pre-meeting-package)
9. [Opening an Election](#opening-an-election)
10. [Reminders & Lifecycle Automation](#reminders--lifecycle-automation)
11. [Casting Votes](#casting-votes)
12. [Paper Ballots & Attestation](#paper-ballots--attestation)
13. [Proxy Voting](#proxy-voting)
14. [Monitoring & Results](#monitoring--results)
15. [Tie Handling](#tie-handling)
16. [Write-In Consolidation](#write-in-consolidation)
17. [Runoff Elections](#runoff-elections)
18. [Vote Integrity & Forensics](#vote-integrity--forensics)
19. [The Certified Results Package](#the-certified-results-package)
20. [Election Settings](#election-settings)
21. [Cloning an Election](#cloning-an-election)
22. [Meeting Attendance Integration](#meeting-attendance-integration)
23. [Prospective Member Election Packages](#prospective-member-election-packages)
24. [Realistic Example: Annual Officer Election](#realistic-example-annual-officer-election)
25. [Troubleshooting](#troubleshooting)
26. [If You Learned an Older Version](#if-you-learned-an-older-version)

---

## Elections Overview

<!-- video: 04-chief-05-elections.mp4 -->
<!-- /video -->

<!-- video: 07-secretary-07-elections.mp4 -->

> **Video:** [Elections, Messages and the Public Portal](https://www.youtube.com/watch?v=1P4TIulu64Q)

<!-- /video -->

**Where to find it:** **Governance → Elections**.

**Turning it on:** Elections is an opt-in module. An administrator turns it on
under **Organization Settings → Modules → Additional Modules**.

You can use elections for:

- **Officer elections**: annual or special elections for department leaders.
- **Board elections**: a board of directors or other governing body.
- **General votes**: motions, bylaw amendments, budget approvals.
- **Membership approval**: voting on applicants from the prospective-member
  pipeline.

Two permissions control the module. Role Management lists them under Elections
as **View elections** and **Manage elections**.

| Page                    | What it is for                                                    | Who can open it                    |
| ----------------------- | ----------------------------------------------------------------- | ---------------------------------- |
| **Elections** list      | Every election in the department                                  | Roles that can view elections      |
| An election's page      | Details, ballot, voting and results                               | Roles that can view elections      |
| **Election Settings**   | Proxy voting, voter eligibility, features, defaults, test ballots | Roles that can manage elections    |
| **Meeting Attendance**  | Meetings each member attended, read against one election's rules  | Roles that can manage elections    |
| The emailed ballot page | Voting from the link in a ballot email                            | Anyone holding a valid ballot link |

**The Elections pages row** _(2026-11-15)_. Roles that can manage elections
see a row of links at the top of the Elections list, Meeting Attendance and
Election Settings: **All Elections**, **Meeting Attendance** and **Settings**.
On a phone they read **Elections**, **Attendance** and **Settings**, so all
three fit. The gear button and the Meeting Attendance button that used to sit
in the list's header are gone. Members do not see the row, because the other
two pages are for managers only. To reach **Election Settings**, select
**Settings** in that row.

![Elections list showing elections with status badges](./images/14-01-elections-list.png)

### An election's page: the header, the Overview and the sections _(2026-11-15)_

<!-- video: 8fd-an-elections-page-vertical.mp4 -->

> **Short:** [An Election's Page, Section by Section](https://www.youtube.com/shorts/1phQj1mxQlM)

<!-- /video -->

On a tablet or computer, every election's page opens with a **header** that
shows:

- the **stages** (Draft, Voting Open, Closed) with the current one marked
  (**Nominations** appears between Draft and Voting Open only while the
  election is taking nominations);
- when voting opens or closes, and the time left;
- **Turnout**, when it is available (while voting is open, members see it
  only if the election shows results as votes come in);
- the **Winner** rule (it is no longer repeated in the details card);
- the button that moves the election to its next stage, beside the status
  badge: **Open Election**, **Close Nominations**, **Close Election**, or
  **Certified Results (PDF)** once it is closed;
- for managers, links to the page's **sections**.

The election's own address opens the **Overview**: the details card with
every other control, the runoff chain, publishing, the **Live Turnout**
button and, once any have been entered, the paper-ballot batches. Each section has its own address, ending in its name
(for example `/elections/<id>/results`), so you can send a fellow officer, or
the membership after the vote, a link straight to it. The browser's Back
button steps back through the sections you opened. Old links ending in
`?tab=nominations` and the like, including the ones in emails already sent,
still open the right section.

| Section               | Address ends in | What it shows                                                                                      | Who sees it                                                                  |
| --------------------- | --------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **Overview**          | _(nothing)_     | The details, controls, runoff chain, publishing and paper batches                                  | Everyone                                                                     |
| **Ballot**            | `/ballot`       | The ballot items, in order                                                                         | Officers                                                                     |
| **Nominations**       | `/nominations`  | The nomination form and nominations so far                                                         | Everyone while nominations are open; officers on a draft                     |
| **Candidates**        | `/candidates`   | Every candidate, including pending nominations. The link shows the count                           | Officers                                                                     |
| **Eligibility**       | `/eligibility`  | The election's voter rules, and who will and will not get a ballot, and why                        | Officers                                                                     |
| **Attendance**        | `/attendance`   | Who is checked in at the linked meeting. Read-only after the election closes                       | Officers                                                                     |
| **Overrides**         | `/overrides`    | Members let in to vote despite the normal rules                                                    | Officers                                                                     |
| **Proxy Voting**      | `/proxies`      | Proxy authorizations                                                                               | Officers                                                                     |
| **Cast Vote**         | `/voting`       | Your ballot                                                                                        | Everyone, while voting is open                                               |
| **Results**           | `/results`      | The results                                                                                        | Everyone, once the election closes (or during voting if live results are on) |
| **Integrity & Audit** | `/integrity`    | The integrity check, voided votes and unusual patterns. See [Integrity & Audit](#integrity--audit) | Officers, while voting is open and after it closes                           |

"Officers" here means roles that can manage elections. Members get no section
links: their Overview shows whichever of nominations, voting and results
applies. A section you cannot open, or that does not exist, opens the
Overview instead. A closed election no longer jumps straight to Results;
managers land on the Overview, and members' Overview includes the results. A link to
the **Results** section shows the results alone.

### On a phone, at the meeting _(2026-11-16)_

<!-- video: 8dj-voting-on-a-phone-vertical.mp4 -->

> **Short:** [Run the Vote From Your Phone](https://www.youtube.com/shorts/-s8w82slEzw)

<!-- /video -->

On a phone, the **Overview** for an officer who can manage elections is a
dashboard for the meeting room. Setting an election up stays a tablet or
computer task. The dashboard shows:

- **The tally** while voting is open or after close, for example "48 / 62
  members have voted", with a turnout bar. It updates every 15 seconds while
  voting is open. It never shows how many votes each candidate has.
- **The time**: the time left while voting is open, or when voting opens or
  closed.
- **One full-width button** for the next step: **Open Election**, **Close
  Nominations**, **Close Election** or **Certified Results (PDF)**.
- **Live**, **Results** and **More** across the screen (**Now** instead of
  **Live** when voting is not open):
  - **Live** lists what is done on the night, as large rows: **Send ballot
    emails** (or **Resend ballot emails**), **Remind non-voters**, **Record
    paper ballots**, **Check members in** and **Extend voting**. Each appears
    only where the Overview would offer it. During nominations the list has
    **Review nominations**; after close, **Who attended**.
  - **Results** opens the **Results** section once there are results.
  - **More** lists every section, and **Details and all controls** opens the
    full Overview below the dashboard, so nothing on a larger screen is out of
    reach.

On a draft election the dashboard says _"Set up the ballot, candidates and
voters on a tablet or computer."_ A section's own address, and every page a
member sees, look the same on a phone as before.

---

## Creating an Election

<!-- video: 12-elections-01-setup.mp4 -->
<!-- /video -->

<!-- video: 8e-election-vertical.mp4 -->

> **Short:** [Run an Election](https://www.youtube.com/shorts/weSj0Ib9_kI)

<!-- /video -->

**Who can do this:** roles that can manage elections.

1. Open **Elections** and select **Create Election**.
2. Fill in the form:

| Field                                | What to enter                                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Title** (required)                 | For example, "2026 Annual Officer Election"                                                                                                                                                                                                                                                                                |
| **Description**                      | What the election is for                                                                                                                                                                                                                                                                                                   |
| **Linked Meeting**                   | The meeting or event the vote is held at, or **No linked meeting**. Choosing one sets the voting window to that meeting's start and end. Upcoming events are listed even when the Minutes module is off or you cannot view meeting records _(2026-11-17; before, the list showed only **No linked meeting** in that case)_ |
| **Who may vote** _(2026-11-13)_      | **Kind of vote**: **Regular business meeting**, **Annual meeting**, **Bylaws amendment** or **Special meeting**. Decides which voter rules from Election Settings the election starts with. See below                                                                                                                      |
| **Start Date & Time** (required)     | When voting opens                                                                                                                                                                                                                                                                                                          |
| **End Date & Time** (required)       | When voting closes. **Quick duration** buttons set it to 1, 2 or 4 hours after the start, or **End of Day**                                                                                                                                                                                                                |
| **Positions**                        | The offices being filled. Pick from the list or type one, then select **Add**                                                                                                                                                                                                                                              |
| **How is the Winner Determined?**    | The voting method and winning rule together (see below)                                                                                                                                                                                                                                                                    |
| **Enable Automatic Runoffs**         | Create a runoff when nobody meets the winning rule. Then choose **Runoff Type** and **Maximum Runoff Rounds** (1 to 10)                                                                                                                                                                                                    |
| **Anonymous Voting**                 | Votes are saved without the voter's name or address. On unless you untick it                                                                                                                                                                                                                                               |
| **Allow Write-in Candidates**        | Voters may type in someone not on the ballot. Off unless you tick it. Never offered on an Approve/Deny item                                                                                                                                                                                                                |
| **Show Results Immediately**         | Members see the running tally while voting is open. Cannot be changed once voting opens                                                                                                                                                                                                                                    |
| **Open Automatically at Start Time** | Voting opens by itself at the start time, and the ballots are emailed. Shown only when scheduled opening is on                                                                                                                                                                                                             |
| **Auto-Remind Non-Voters**           | One reminder email 2 hours to 3 days before close, or none. Shown only when reminders are on                                                                                                                                                                                                                               |
| **If the Top Candidates Tie**        | The tie rule. See [Tie Handling](#tie-handling)                                                                                                                                                                                                                                                                            |
| **Seats per Race**                   | How many people each race elects, from 1 to 50                                                                                                                                                                                                                                                                             |

3. Select **Create Election**. The election starts as a **Draft**.

**Things to know about the form:**

- The quick durations and **End of Day** use your department's time zone,
  not your computer's.
- **Seats per Race:** a two-seat board race elects the top two, and each voter
  may choose up to two. The winning rule decides who qualifies, and the seats
  go to the highest who qualify. A tie for the last seat follows the tie rule.
  Ranked choice elects one per race, so choosing it sets this back to 1.
  _(2026-11-24)_ A one-seat race works the same way: when two candidates
  both clear a majority, supermajority or threshold bar (possible on an
  approval ballot, or with a low threshold), the one with more votes takes
  the seat, and a tie for it follows the tie rule. Until then every candidate
  over the bar was marked elected to the one seat.
- **Quorum:** the form has no quorum box. A new election takes the
  department's quorum from [Election Settings → Defaults](#defaults).
- **Who may vote** _(2026-11-13)_. This section sits under **Linked
  Meeting**. Linking an annual or special meeting record picks that **Kind of
  vote**; you can still change it. The section lists the voter rules the
  election will start with, or says there are none, and counts how many
  active members would receive a ballot today.
- **Customize the rules for this election** opens the rules table from
  Election Settings for this election alone. When the rules differ from the
  defaults for that kind of vote, **Why do these rules differ?** is required.
  The reason is recorded in the audit log, shown on the election and printed
  in the minutes with the result. See
  [Voter Rules by Member Type](#voter-rules-by-member-type-2026-11-13).

The hint under **Open Automatically at Start Time** says that voting opens
without anyone selecting **Open Election**, and that the ballots are emailed
when it opens. See [Opening an Election](#opening-an-election).

If you pick a **Linked Meeting** after a save was refused for missing dates,
the dates it fills clear their own error messages.

### How is the Winner Determined?

<!-- video: 12j-voting-method-vertical.mp4 -->

> **Short:** [Choosing a Voting Method](https://www.youtube.com/shorts/bAv3WCk9dsw)

<!-- /video -->

This one menu sets both the **voting method** (how people vote) and the
**winning rule** (what it takes to win).

| Option                                      | How people vote                  | What it takes to win                                                  |
| ------------------------------------------- | -------------------------------- | --------------------------------------------------------------------- |
| **Most Votes Wins (Plurality)**             | One choice each                  | The most votes, even without a majority                               |
| **Majority Required (>50%)**                | One choice each                  | More than half of the votes                                           |
| **Two-Thirds Required (exactly 2/3)**       | One choice each                  | At least two-thirds of the votes cast: 2 of 3 carries, 65 of 99 not   |
| **Supermajority Required (set percentage)** | One choice each                  | The **Supermajority Percentage** (67 unless you change it, 51 to 100) |
| **Ranked Choice Voting**                    | Rank candidates in order         | A majority, with the lowest dropped round by round                    |
| **Approval Voting (Yes/No per candidate)**  | Approve any number of candidates | The most approvals                                                    |
| **Custom Threshold**                        | One choice each                  | A **Numerical Threshold** of votes or a **Percentage Threshold**      |

> **Tip.** For a bylaw amendment that needs two-thirds, choose
> **Two-Thirds Required (exactly 2/3)** _(2026-12-14)_. No whole percentage is
> two-thirds: a 67% bar fails a 2-to-1 vote, and a 66% bar passes 65 of 99.
> Until 2026-12-14 the menu offered only a percentage, labelled
> **Supermajority Required (2/3)**.

_(2026-11-24)_ An Approve/Deny item (a motion or a membership vote) is never
counted by ranked choice, even on a ballot whose method is **Ranked Choice
Voting**: it carries on its own winning rule, so a 67% motion needs 67%, and a
5–5 split does not carry. Until then such an item was put through the
round-by-round count, which ignored its winning rule and settled a tie
arbitrarily.

**A percentage bar is judged on the votes** _(2026-12-14)_. A
**Supermajority Percentage** or a **Percentage Threshold** is met when the
candidate's votes reach that share of the votes cast, counted exactly. Each
share is shown to two decimals and is cut, not rounded, so the figure on
screen never rounds up onto a bar the votes fall short of: 136 of 203 votes is
66.995%, shows as **66.99%**, and does not clear a 67% bar. Before, the share
was rounded to 67.00 and cleared it. A share exactly on the bar still wins.
The emailed results report prints the same two-decimal figure (for example
"7 votes (70%)" or "136 votes (66.99%)"); it used to print one decimal, which
turned 66.99 back into 67.0.

**A motion on an approval ballot is judged on its answers** _(2026-12-16)_.
An Approve or Deny item takes one answer from each voter, even on an
**Approval Voting** ballot, so its bar is measured over the Approve and Deny
answers it received. A member who left the motion blank is not counted
against it. Before, it was measured over every ballot handed in, so 4 Approve
to 2 Deny on 8 sheets failed a two-thirds bar it had met.

On approval and ranked-choice ballots, all of a voter's choices for a race are
saved together, or none are.

The election's details card shows what you chose:

- **Voting Method** reads **One choice per voter**, **Ranked choice** or
  **Approval**.
- **Winner** gives the rule: "Most Votes (Plurality)", "Majority (>50% of
  votes)", "Two-thirds of votes", "Supermajority (67% of votes)" or the
  threshold.

![Create Election form with title, dates, and voting method](./images/14-02-create-election.png)

---

## Configuring Ballot Items

<!-- video: 12-elections-02-ballot.mp4 -->
<!-- /video -->

A ballot item is one question or race on the ballot. You build them
in the **Ballot** section of a draft election.

1. Open the election and the **Ballot** section.
2. Choose how to add an item:
   - **Use Template**: pick a ready-made item, such as a probationary member's
     move to regular membership, or one of your saved ballots.
   - **Custom Item** (or **Add Item** once the ballot has items): build your
     own.
3. For a custom item, fill in:

| Field                                  | What it means                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Title** (required)                   | The question or race, as voters will see it                                                |
| **Description**                        | More detail for voters                                                                     |
| **Item Type**                          | **General Vote**, **Membership Approval** or **Officer Election**                          |
| **Vote Type**                          | **Approve / Deny** or **Candidate Selection**                                              |
| **Position**                           | For candidate selection: the position whose candidates appear on this item                 |
| **Who Can Vote**                       | All members, or a membership group. See [Voter Eligibility](#voter-eligibility--overrides) |
| **Require meeting attendance to vote** | Only members checked in at the linked meeting may vote on this item                        |

4. Select **Add to Ballot**.

_(2026-10-29)_ A custom item's **Who Can Vote** and **Require meeting
attendance to vote** start where
[Election Settings → Voter Eligibility](#voter-eligibility-2026-10-29) says.
If that section names who votes for the **Position** you pick, **Who Can
Vote** changes to match. You can still change both. The ready-made templates
keep their own settings.

**An item can follow other voter rules** _(2026-11-13)_. Each item on the
ballot has **Voter rules for this item**, under **Voter Rules**:

- **Same as the election**: the default.
- **Follow the bylaws amendment rules** (or the regular, annual or special
  meeting rules); the item takes that kind of vote's rules from Election
  Settings at once. Use it for a bylaws question on a regular ballot, so the
  officer races keep the election's rules.
- **Custom for this item**: set the item's own rules in the same table.
  **Why does this item follow different rules?** is required, and **Save item
  rules** stays greyed out until it is filled in. The reason is printed in the
  minutes with the result.

An item's own rules replace the election's rules for that item, on the
roster, the ballot send and the vote check alike.

**An item can have its own winning rule.** Tick **Override election default**
on the item and choose a **Victory Condition**: **Most Votes (Plurality)**,
**Majority (>50%)**, **Supermajority** (with a **Percentage**, 67 unless you
change it), **Two-thirds (exactly 2/3)** _(2026-12-15)_ or **Threshold**. Use
it for a bylaws question on a ballot whose races are decided by a majority.
Two-thirds needs no percentage; switching an item to it clears any percentage
the item had, so none prints beside it on the pre-meeting package.

**A ranked-choice race has no winning rule of its own** _(2026-12-16)_. A
**Candidate Selection** item counted by ranked choice (the election's method,
or the item's own) is decided by the round-by-round count: the candidate
holding a majority of the ballots still counted wins. Its card says so in
place of **Override election default**: "Decided by instant runoff: the
candidate holding a majority of the ballots still counted wins, so this race
cannot set its own victory condition." Saving a ranked race that carries its
own rule is refused: "(item): a ranked-choice race is decided by instant
runoff, which elects the candidate holding a majority of the ballots still
counted, so it cannot also set its own victory condition. Remove the item's
victory condition or give it another voting method." If a ranked race still
has a rule from earlier, its **Override election default** box still shows,
ticked, so you can untick it. Before, the ballot printed the rule (say 67%)
and the count ignored it. Approve / Deny items are never ranked and keep
their own rule.

**Nor can it inherit one** _(2026-12-20)_. A ranked race that sets no rule
takes the election's, and instant runoff ignores that too. So an election
whose winning rule is two-thirds, a supermajority or a threshold cannot hold
a ranked race: saving one is refused with "A ranked-choice race is decided by
instant runoff, which elects the candidate holding a majority of the ballots
still counted, so the election's victory condition must be Most votes or
Majority. Choose one of those, or give the ranked race another voting
method." This most often comes up when a ranked ballot template is applied to
such a draft (see [Applying one](#applying-one)). Choosing **Ranked Choice
Voting** under **How is the Winner Determined?** always sets **Majority**, so
an election set up that way is never refused. Approve / Deny items on the
ballot keep their own rule. The same check applies to **Election Settings →
Defaults**.

Changing an Approve / Deny item that has its own rule to **Candidate
Selection** on a ranked-choice ballot asks first: **Remove this item's
victory condition?** "A ranked candidate race is decided by instant runoff,
so the item's own rule (…) will be removed." **Switch and remove it**
changes the type and clears the rule in one save; **Keep Approve / Deny**
leaves the item as it was.

![The Ballot section of a ranked-choice election with the Fire Chief race expanded: under Approval Rules the note that the race is decided by instant runoff and cannot set its own victory condition, where Override election default would be](./images/14-41-ranked-race-no-override.png)

**A question turned into a race needs a position** _(2026-12-16)_. On an
election with positions, a **Candidate Selection** card has a **Position**
picker. Until one is chosen, and unless the item's title already names a
position, it reads "Candidates are nominated for a position. Pick the one
this race fills." The picker leaves out positions another item already
takes: by its **Position**, or by its title when it is a race with no
position.

![A draft election's Ballot section with a Candidate Selection item expanded: its Position picker on Select position... and, beneath it, Candidates are nominated for a position. Pick the one this race fills.](./images/14-42-race-position-picker.png)

**How the ballot saves** _(2026-12-16)_. Each change on the **Ballot**
section is saved as you make it, one save at a time and in the order you made
them:

- A new item shows at once and holds its place, so no other card's
  **Position** picker offers its position. Its card cannot be edited until the
  save lands.
- If a save is refused, the error shows and the ballot goes back to what was
  last saved: only the refused change is undone, and a refused new item
  disappears. Before, the screen kept showing a change that was never stored.
- While a saved template is replacing the ballot, the cards cannot be edited
  and **Replace** is greyed out, so a second click cannot start a second
  replacement.

You can drag items to change their order. Select **Preview Ballot** to see the
ballot as a voter will. An office on the election that no ballot item covers
is its own race: the preview lists it after the items, as the ballot does.

![Ballot item configuration with its position and candidate settings](./images/14-04-ballot-configuration.png)

> **Tip.** The ready-made templates cover common meeting items, such as
> membership approvals. Most of them require meeting attendance.

---

## Saved Ballot Templates

<!-- video: 8gz-ballot-templates-vertical.mp4 -->
<!-- /video -->

**Who can do this:** roles that can manage elections.

If your department runs the same officer slate every year, save this year's
ballot as a template and apply it next year.

### Saving a ballot

1. Build the ballot as usual on a draft election.
2. In the **Ballot** section, select **Save as Template**. It shows once the ballot
   has at least one item, and only before voting opens: it is gone once the
   election is open, closed or cancelled _(2026-12-21)_.
3. Type a **Template name**, such as "Annual officer election", and select
   **Save Template**.

A department can keep up to **200** saved templates. Saving a 201st is refused
with "This organization has reached the maximum of 200 saved ballot
templates". Delete one you no longer use first.

> **What is saved, and what is not.** A template saves the ballot's
> **structure only**: items, positions, voting method, winning rules,
> write-in setting and who can vote. It never saves candidates, voters, votes,
> ballot links or attendance. The form says so under the name field.
> Applying last year's template gives you last year's _questions_, with
> nobody nominated.

![The Save as Template form open in the Ballot Builder: the Template name field, the configuration-only note, and the Save Template / Cancel buttons](./images/14-21-save-ballot-template.png)

### Applying one

1. On a draft election, select **Use Template**. The picker opens below the
   button, or above it when there is more room there, and fits the screen
   at any width; on a long list, scroll inside the picker _(2026-11-21)_.
2. Your department's templates appear under **Your saved ballots**, above the
   built-in templates. Each shows its item count and the note "replaces
   current ballot".
3. Select one, then confirm with **Replace**. This replaces the whole current
   ballot, which is why it asks twice.
4. Add this year's candidates to the items.

![The ballot template picker: a saved "Annual officer election" under Your saved ballots with its Replace / Cancel confirmation armed, above the built-in templates](./images/14-22-ballot-template-picker.png)

> **Important: a template changes two settings without warning.** A template
> carries the **voting method** and the **write-in setting** of the election it
> was saved from. Applying it writes both over your election. The confirmation
> only mentions the ballot. Afterwards, select **Preview Ballot** and check its
> Election Details strip: it shows the method, the winning rule and
> percentage, Anonymous, Write-ins allowed and the quorum together.

Below is one draft before and after applying "Annual officer election", a
template saved from a ranked-choice officer ballot. One item becomes four,
which the confirmation warned about. The voting method changes from one choice
per voter to ranked choice, which nothing warned about. The draft's winning
rule is **Majority Required** in both.

Before, on the draft's **Ballot** page and on its **Overview**:

![The bylaw draft's Ballot page before a template is applied: Ballot Items (1), the Article VII Amendment](./images/19-25-ballot-template-settings-before.png)

![The same draft's Overview before the template: the details card reading Voting Method — One choice per voter](./images/19-44-voting-method-before.png)

After applying the template:

![The same draft's Ballot page immediately after applying the saved officer ballot: Ballot Items (4), the template's officer seats replacing the one item](./images/19-26-ballot-template-settings-after.png)

![The same draft's Overview after the template: the details card now reading Voting Method — Ranked choice](./images/19-45-voting-method-after.png)

The risk is in what does _not_ change. Applying the template overwrites the
method but leaves the winning rule alone. **Positions** still shows the
draft's old value, and write-ins went off because the officer template had
them off.

_(2026-12-20)_ A ranked template can no longer land on a draft whose winning
rule is two-thirds, a supermajority percentage or a threshold. Instant runoff
ignores such a bar, so the draft's bylaw amendment would have been decided by
ranked choice with its 67% rule still recorded underneath and never applied.
Applying the template is now refused with: "A ranked-choice race is decided
by instant runoff, which elects the candidate holding a majority of the
ballots still counted, so the election's victory condition must be Most votes
or Majority. Choose one of those, or give the ranked race another voting
method." The ballot is left as it was. Applying a ranked template to a draft
set to **Most Votes Wins** or **Majority Required** still goes through, and
the warning above still applies.

**Treat a saved ballot as a starting point for a new election**, not a change
to one you have already set up.

### What if …?

| What happened                                                  | What it means                                                                                                                                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You save "Annual Officers" when "annual officers" exists       | Refused: "A ballot template with this name already exists". Names are unique regardless of capitals                                                                                                         |
| You apply a template over a ballot you were editing            | The ballot is **replaced**, not merged                                                                                                                                                                      |
| The member who saved a template leaves                         | The template stays. It belongs to the department                                                                                                                                                            |
| You delete a template used by past elections                   | Safe. Each election keeps its own copy of its ballot                                                                                                                                                        |
| You apply a template to an election set up for a supermajority | The method is overwritten; the winning rule is not. Applying a template is the only thing that changes an election's method after it is created. To get a different pairing back, create the election again |
| You delete a saved template                                    | The picker asks you to confirm with **Delete** or **Cancel**                                                                                                                                                |
| An item says **All Members** plus another group                | Refused: "'all' cannot be combined with other voter types"                                                                                                                                                  |
| A template from another department                             | You cannot see it                                                                                                                                                                                           |

---

## The Nomination Phase

<!-- video: 12-elections-09-nominations.mp4 -->
<!-- /video -->

<!-- video: 12m-accept-nomination-vertical.mp4 -->

> **Short:** [Nominated? You Have to Accept](https://www.youtube.com/shorts/gEQcoUI4ClM)

<!-- /video -->

> **Note.** This needs the **Nomination phase** feature, which is on unless an
> officer turns it off in Election Settings.

Instead of the secretary entering every candidate, members can propose
candidates during a **nomination phase**.

1. On a **draft** election with positions, select **Open Nominations**.
2. Nominations stay open until you close them. No screen sets a nomination
   deadline. _(Corrected 2026-12-16: this step used to say you could set one.
   A deadline can be set only through the API; nominations then close by
   themselves when it passes, and the **Nominations** section shows
   "Nominations close (date and time)".)_
3. While nominations are open, **any member** can:
   - **Nominate themselves** for a position. This is accepted at once.
   - **Nominate another member**, with an optional supporting statement. The
     nominee is emailed and must **accept** before they reach the ballot. They
     also get a notice in the notification bell that opens the **Nominations**
     section directly. The bell notice does not depend on their email preferences,
     so a member who muted election email still sees a request only they can
     answer. Declining removes the nomination (the audit log keeps a record).
   - _(2026-12-15)_ **Decline** a nomination of their own that is already
     accepted (a self-nomination, or one an officer accepted for them)
     while nominations are open. Before, **Decline** showed only on a pending
     nomination, so the email sent after **Accept on their behalf** pointed
     to a row with nothing to press.
4. Select **Close Nominations**. The election goes
   back to **Draft**, where you order the ballot and open voting as usual.

**Closing freezes the slate.** A nomination still pending stays off the
ballot. The **Candidates** section marks it _"Not accepted before nominations
closed"_. After closing, neither the nominee nor an officer can accept or
decline. To change the slate, open nominations again.

**Accepting for a nominee.** While nominations are open, an officer can select
**Accept on their behalf** in the **Candidates** section. Use it for a member who
agreed in person or by phone. The candidate is labelled **Accepted by
manager**. The nominee is emailed that their nomination was accepted for them,
with how to decline before nominations close. If the nominee later accepts
themselves, the label goes away.

**Safeguards:**

- The nominee must be an active member of your department. Duplicates are
  refused.

  A member can be listed once for each position _(2026-12-22)_. A second
  nomination, or adding the same member by hand, is refused, even when two
  people do it at the same moment.

- One member may have at most **10** pending nominations of other people in
  one election.
- Opening nominations emails an announcement to every opted-in active member,
  **one message per member** (_2026-10-18_; it used to be one message with every
  address hidden in the copy line, which a provider with a recipient cap could
  refuse whole). It goes out just after nominations open, so a failed email never
  stops nominations opening, and it is skipped if nominations were closed again
  in the meantime. The **Nominations** section shows election managers how it went:
  _"Emailing members that nominations are open…"_ while it sends, then how many
  members were emailed and how many could not be reached. If anyone was missed,
  the election managers are also emailed, so the missed members can be told
  another way.
- Only candidates who **accepted** reach the ballot.
- **Members see pending nominations only while nominations are open**, so
  nominees can find and answer theirs. After closing, members see accepted
  candidates only. Officers always see the full list.
- **If the nominations cannot load** _(2026-12-10)_, the **Nominations**
  section says "We couldn't load the nominations." with the reason and **Try
  again**, in place of the form and the list. Before, it read "No nominations
  yet." with a form that offered only **Myself**, so a failure looked like an
  empty slate. If only the member list fails (it needs access to the member
  directory, which the nomination itself does not), the nominee picker says
  "We couldn't load the member list, so you can only nominate yourself." with
  **Try again**, and the rest of the section still works.
- **Closing the slate is final for answers that arrive late** _(2026-12-10)_.
  A nomination, or a nominee's decline, that arrives while an officer is
  closing nominations now waits for the close and is then refused. Before, it
  could land just after the close and change a slate that was already frozen.

![Nominations could not load, with the reason and a Try again button instead of the nomination form](./images/14-37-nominations-load-failed.png)

![Nominations tab with the nominate form and current nominations](./images/14-05-nominations-tab.png)

![The candidate list on an election past nominations, as an elections manager: the accepted candidate and the nominee who has not yet accepted](./images/14-25-candidates-as-manager.png)

![The same election as an ordinary member: the ballot offers only the candidate who accepted, the pending nomination withheld once nominations have closed](./images/14-26-candidates-as-member.png)

**Above: an officer. Below: an ordinary member, on the same election.** The
officer's **Candidates** section lists Sofia Marchetti as **Pending**, with an
accept button. The member's ballot offers Amara Osei alone. A member has no
Candidates section; the ballot _is_ their view of who is standing.

---

## Nominating Candidates

**Who can do this:** roles that can manage elections.

The **Candidates** link shows a count beside its name _(2026-11-14)_, as the
**Ballot** link does, so an empty slate shows from the section links. It counts
nominees only, not a ballot item's Approve/Deny options, and changes as you
add or remove one.

1. Open the election and the **Candidates** section.
2. Select **+ Add Candidate**.
3. Fill in:

| Field                  | What it means                                                         |
| ---------------------- | --------------------------------------------------------------------- |
| **Position**           | The position they are running for                                     |
| **Select Member**      | Search by name or membership number                                   |
| Name                   | Or type a name, for someone who is not a member                       |
| **Statement**          | Their statement or platform, shown to voters (up to 5,000 characters) |
| **Write-in candidate** | Adds them as a write-in rather than from the official slate           |

4. Select **Add Candidate**.

![Candidate nomination form with member, position and statement fields](./images/14-06-candidate-form.png)

### What if …?

| What happened                                                     | What it means                                                                                                               |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| You try to delete a candidate who has votes                       | Refused, to keep the record                                                                                                 |
| You change a candidate's name, position or acceptance after votes | Refused: "Cannot change a candidate's name, position or acceptance once votes have been cast". A statement edit still saves |
| You clear a candidate's statement                                 | It is cleared                                                                                                               |
| A candidate declines                                              | The nomination is removed. They can be nominated again                                                                      |
| A nominee declines after their votes were recorded                | Refused: "This nomination has recorded votes and can no longer be declined. Ask an election officer." _(2026-12-15)_        |
| A write-in name gets votes                                        | Saved exactly as typed and counted                                                                                          |

> **The slate is final once nominations close** _(#5568)_. **Add Candidate**
> is refused after **Close Nominations** and while voting is open, as removing
> a candidate is. To add a late name before voting opens, reopen nominations.

---

## Voter Eligibility & Overrides

<!-- video: 12-elections-03-voters.mp4 -->

> **Video:** [Who Can Vote, Test Ballots and Opening the Election](https://www.youtube.com/watch?v=ggghOhk67AM)

<!-- /video -->

<!-- video: 12a-why-cant-vote-vertical.mp4 -->

> **Short:** [Why Can't This Member Vote?](https://www.youtube.com/shorts/QZAH9A5XKaI)

<!-- /video -->

By default, every active member may vote. You can narrow that:

- **By membership group**, on each ballot item, with **Who Can Vote**.
- **By meeting attendance**, on each ballot item, with **Require meeting
  attendance to vote**.
- **By a specific list of voters.** An empty list means everyone.
- **By the election's voter rules** _(2026-11-13)_. One row for each member
  type: whether that type may vote, a waiting period, and up to four
  meeting-attendance rules. Every voter in the election must meet their row,
  whatever the item, unless the item follows rules of its own. See
  [Voter Rules by Member Type](#voter-rules-by-member-type-2026-11-13).
- **By membership tier, on older elections only.** Until 2026-11-13 a tier
  could bar its members from voting or require a share of meetings attended.
  Those settings are no longer edited on the tier: each tier now has its own
  row in the voter rules, which started from the tier's old settings. An
  election created before 2026-11-13 still uses the tier settings until it
  closes. The count starts at whichever is later: that cut-off, or the start
  of the member's current service (their latest service period, otherwise
  their hire date). It runs to today. Excused meetings and meetings during a
  leave of absence are left out.

### Membership groups

A member's standing has two parts: a **class** (operational, administrative or
social) and a **status** (prospective, probationary, regular, life, honorary or
junior, or one of your department's own tiers). A Life member can also be
marked [Retired](./01-membership.md#retired-life-members-2026-12-29).
The **Who Can Vote** groups combine them like this:

| Who Can Vote                                  | Who qualifies                                    |
| --------------------------------------------- | ------------------------------------------------ |
| **All Members**                               | Everyone eligible to vote                        |
| **Operational Members (Regular status only)** | Operational class **and** regular status         |
| **Regular Members (status)**                  | Operational class **and** regular or life status |
| **Life Members (status)**                     | Life status, whatever the class                  |
| **Regular + Life Members (status)**           | Either of the two rows above                     |
| **Probationary Members (status)**             | Operational class **and** probationary status    |
| **Administrative Members — any status**       | Administrative class                             |
| **Social / Associate Members — any status**   | Social class                                     |

**What if …?**

| Member                                                           | Result                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Life member, on an **Operational** item                          | **Not** eligible: that group needs regular status. They get Regular and Life items                                                                                                                                                                               |
| Life member, on a **Regular** item                               | **Eligible**                                                                                                                                                                                                                                                     |
| Probationary member, on an **Operational** item                  | **Not** eligible. They get Probationary items                                                                                                                                                                                                                    |
| Administrative member with regular status, on a **Regular** item | **Not** eligible: the status groups also need the operational class                                                                                                                                                                                              |
| Administrative or social member with life status                 | _(2026-12-26)_ **Eligible** for **Life** and **Regular + Life** items. **Not** eligible for **Regular** items, which need the operational class                                                                                                                  |
| Administrative member holding an operational role                | **Not** eligible for operational items. The class decides, not the role                                                                                                                                                                                          |
| Member on a department-made tier (for example "senior")          | _(2026-10-29)_ Counts as the status the tier's **Counts as** names. Senior set to Regular gets Regular items, if the member's class is operational. Left unset, the tier matches no status: the member gets **All Members** items and items for their class only |
| Member with **nothing** recorded                                 | Treated as operational and regular, so they get both those groups. Not the same as the row above                                                                                                                                                                 |

If your bylaws mean administrative members to vote on regular-member items,
use an override or a specific voter list.

**Counts as** is set for each tier under **Members Admin → Settings →
Membership Tiers** (see
[Membership Tiers](./01-membership.md#membership-tiers)). The Senior tier a
new department starts with counts as Regular _(2026-12-26)_. A ladder saved
before that date keeps Senior unset, so a Senior member there matches no
status-restricted item until someone sets it. A member whose class was never recorded matches no class-restricted
item either, until an officer sets their class.

### Voter Rules by Member Type _(2026-11-13)_

<!-- video: 8eb-voter-rules-by-member-type-vertical.mp4 -->

> **Short:** [Who May Vote, by Member Type](https://www.youtube.com/shorts/vIrUUapU72A)

<!-- /video -->

**Who can do this:** roles that can manage elections.

Each election carries its own voter rules. They decide who gets a ballot, who
can vote in the app and who counts in turnout. Who may vote is now set in one
place: these rules replace the voting settings membership tiers used to
carry.

**One row per member type.** There is a row for each built-in status
(Regular, Life, Probationary, Retired, Honorary, Junior and Prospective), one
for each of your department's tiers, and one each for the **Administrative**
and **Social** classes. The **Retired** row is for Life members marked
[Retired](./01-membership.md#retired-life-members-2026-12-29); they follow it
instead of the Life row. Each row has:

| Setting                | Choices                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **May vote**           | **Yes** or **No**                                                                                                                                                  |
| **Waiting period**     | **No waiting period**, or **Wait a number of months**: **Months** (1 to 600, starting at 12) **Counted from** **Joining the department** or **Becoming** that type |
| **Meeting attendance** | **Not required**, or up to four rules added with **Add attendance rule**. Every rule must be met                                                                   |

Each attendance rule is **Attended a number of recent meetings** or
**Attended a percentage of meetings**, with the same settings as in
[Meeting attendance](#meeting-attendance) below, and can be limited to
certain meeting types. A rule added with **Add attendance rule** starts with
**Business meeting** ticked _(2026-12-20)_, so board, trustee and committee
meetings most members are never invited to do not lower their figure. Tick
more types to count them too, or untick all of them to count every meeting.

- **A member is judged by the row for their status**, or for their tier when
  it has a row of its own.
- **Administrative and social members must meet two rows**: their status row
  and their class row. Before 2026-11-13 their class decided alone.
- **A tier row not set yet** reads _"Not set yet, so these members are judged
  by the (status) row"_. It follows the status the tier's **Counts as** names,
  and since 2026-12-19 it shows that row's rules. Change anything on it to give
  the tier its own rules, starting from those; before 2026-12-19 a first change
  started from a blank row and could drop the status row's wait.
- **May vote set to No** hides the rest of the row: a type that may not vote
  has no waiting period or attendance to meet.
- **Counted from** starts at **Joining the department** when you add a waiting
  period.
- **The election's own Eligibility section** _(2026-12-20)_ lists the same rows,
  in the same order and with your tiers' names, as Election Settings. Before
  that it listed only the types the election's rules already named, so a tier
  added later had no row there and the "Not set yet" note never appeared.

**Where they come from.** A new election copies the rules for its **Kind of
vote** from
[Election Settings → Voter Eligibility](#voter-eligibility-2026-10-29).
Changing the settings later never changes an election that already exists.

**To change them for one election:**

1. Open the election's **Eligibility** section.
2. Under **Voter rules by member type**, change the rules.
3. If they now differ from the defaults for that kind of vote, fill in **Why
   these rules differ from the defaults**. It is required, recorded in the
   audit log and printed in the minutes with the result.
4. Select **Save voter rules**. **Discard changes** puts back what is saved.

Changing **Kind of vote** in that section replaces the election's rules, and
who votes for each position, with that kind's defaults. It asks first:
select **Change and replace rules** or **Keep current rules**.

You can change the rules while the election is a draft or taking nominations.
Once voting opens they are fixed, and the section lists them instead, with the
reason if one was given. **Meeting attendance**, beside the heading, opens
the [Meeting Attendance page](#the-meeting-attendance-page-2026-11-13) for
this election.

**What changed for existing departments** _(2026-11-13)_:

- Nothing to migrate. The first time the rules are shown, each tier's old
  voting settings appear as that tier's row. A department that never opens
  the screen keeps the voters it had.
- **A tier's old attendance percentage counts business meetings only**
  _(2026-12-20)_. The row made from it has **Business meeting** ticked, so
  board, trustee and committee meetings no longer lower a member's
  percentage. Before, it counted every meeting, and a member who attended the
  one business meeting held could read 33% and be refused a ballot.
- **A tier's attendance threshold now also decides who gets a ballot.**
  Before, it was checked only when the member tried to vote, so a member who
  fell short could be sent a link that then refused them.
- **An administrative or social member is now held to their status row's
  waiting period** as well as their class's.
- Both changes can only take a vote away, never give one.

### Rules Every Voter Must Meet _(2026-10-29)_

<!-- video: 8gt-voter-rules-vertical.mp4 -->
<!-- /video -->

This is how an election created **before 2026-11-13** shows its rules. Its
**Eligibility** section reads **Rules every voter must meet**, the rules
apply on top of each membership tier's own voting rules, and it keeps working
this way until it closes.

To change them, edit them under **Rules every voter must meet** and select
**Save voter rules**, as above.

**A membership tier's own attendance rule counts business meetings only**
_(2026-12-20)_. On these elections a tier that requires a meeting attendance
percentage to vote judges it over business meetings, and a member who falls
short is told "Your business meeting attendance is …". Before, every meeting recorded in the Meetings module
counted, board and committee meetings included.

#### Meeting attendance

Choose a **Requirement**:

| Requirement                              | Settings                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **No attendance requirement**            | None. This is the default                                                                      |
| **Attended a number of recent meetings** | **Meetings attended** **Out of the last** meetings, each 1 to 60. Starts at 6 of 12            |
| **Attended a percentage of meetings**    | **Minimum attendance (%)**, 1 to 100, **Over the last (months)**, 1 to 60. Starts at 50% of 12 |

- **Meetings that count:** tick the meeting types to count. With none ticked,
  every meeting counts. Choosing a requirement other than **No attendance
  requirement** starts with **Business meeting** ticked _(2026-12-20)_;
  switching between the two kinds of requirement keeps the types you chose.
- Only meetings since the member's current period of membership began count.
  Waived meetings and meetings during a leave of absence are left out.
- A member who has had fewer meetings than the look-back is held to the same
  proportion. For example, 6 of 12 becomes 2 of 4.
- **In the recent-meetings rule, a waived meeting shortens the look-back**
  _(2026-11-13, owner decision)_. 6 of the last 12 with one waived means 6 of
  the other 11; it no longer reaches back to an older meeting. When waivers
  leave fewer meetings than required, the requirement is the meetings left. A
  meeting during a leave of absence still reaches back one more. See
  [A Waived Meeting and the Meeting-Count Voting Rule](./04-events-meetings.md#a-waived-meeting-and-the-meeting-count-voting-rule-2026-11-13).
- **Meetings attended** cannot be more than **Out of the last**. The screen
  says so and keeps the saved rule.

#### Waiting period before a member may vote

On an election created before 2026-11-13, each member type has one setting:
**No waiting period** (the default),
**Wait a number of months** (1 to 600, starting at 12) or **Never eligible to
vote**. The types are Regular, Life, Probationary, Junior, Retired, Honorary,
Administrative and Social.

- **Administrative and social members follow their class**, whatever their
  status. Every other member follows their status.
- A member on your own tier follows the status its **Counts as** names. With
  it unset, and for a prospective member, no waiting period applies.
- The wait counts from **when the member became that type**, and never from
  before their current period of membership.
- **Members who existed before the upgrade have a best guess:** their last
  tier change, or else their hire date. Check the members whose date matters
  before you set a waiting period.
- With no date recorded, the start of the member's current period of
  membership stands in. With neither, the wait does not hold them back.

#### Correcting one member's waiting period

Open the **Voting** tab on the member's profile, or the same tab when you edit
the member.
Roles that can manage elections see a **Voting eligibility** card. It shows the
member type and the date it started. Below that, each kind of meeting has its
own box with a label and the reason:

- **Cannot vote:** the voter rules give this member type no vote there.
- **Waiting:** the member may vote from the date shown.
- **Wait over**, **Wait waived** or **No wait:** no waiting period holds them
  back. Meeting attendance is still judged at each election.

Select **Election Settings** on the card to see the rules themselves. It opens in
a new tab, so an override you have not saved yet stays where it is.

![The Voting eligibility card on a member's profile: the member type and when it started, a box for each kind of meeting with its label and the reason, then Override for this member with Count the wait from, Waive the waiting period, Reason and Save override](./images/14-32-voting-eligibility-card.png)

1. Set **Count the wait from** to the date they really became that type. Or
   tick **Waive the waiting period**.
2. Enter a **Reason**. It is required.
3. Select **Save override**.

**Remove override** goes back to the recorded date. Every change is recorded
in the audit log.

- A waiver does not make a type set to **Never eligible to vote** eligible. It
  does not lift an attendance rule either.
- A later change to the member's class or status clears **Count the wait
  from**, because it described their old type.
- The change reaches every election whose voter roll is not frozen yet. An
  open election keeps its roll.

#### What a member sees on their own profile _(2026-12-15)_

<!-- video: 8cv-elections-on-your-profile-vertical.mp4 -->

> **Short:** [Can You Vote? Check Your Profile](https://www.youtube.com/shorts/BtDih094SC4)

<!-- /video -->

Every member sees an **Election eligibility** card on the **Voting** tab of their own profile while
the Elections module is on. Nobody sees it on someone else's profile. It
answers "could I usually vote?" from the rules under
[Election Settings → Voter Eligibility](#voter-eligibility-2026-10-29), judged
the same way a ballot judges them:

- **Member type** and **Since**: the type the rules read for them, and when
  they became it.
- One section per kind of meeting (**Regular business meeting**, **Annual
  meeting**, **Bylaws amendment**, **Special meeting**), each marked
  **Eligible** or **Not eligible**.
- Under each, the waiting period ("Waiting period ends (date)" or "Waiting
  period: complete"), each attendance rule with the member's own figures (for
  example _"Attendance: 3 of the last 6 business meetings. 4 are required."_),
  and _"You must check in at the meeting to vote."_ where an item needs it.
- When eligible, **Positions you can vote on**: each position the rules name,
  ticked or crossed, and **All other items**. When not, the reason, or _"You
  cannot vote on any position at this meeting."_ A type that does not vote at
  that meeting reads _"Your member type does not vote at this meeting."_

The card closes with _"This shows your typical eligibility under the rules the
secretary has set. A specific election may have different rules or
exceptions."_ and _"Questions? Reach out to the secretary."_ It is not about
any one election: an election's own rules, a per-item rule or an override can
still change the answer. A secretary looking at their own profile sees both
this card and the **Voting eligibility** card, and saving an override there
refreshes this one.

![The Election eligibility card on a member's own profile: Member type and Since, Regular business meeting marked Eligible with its attendance line and Positions you can vote on, and Bylaws amendment marked Not eligible](./images/14-40-my-election-eligibility.png)

### Voter Overrides

**Who can do this:** roles that can manage elections.

Use an override to let in a member the rules leave out. For example, a member
whose tier was set wrongly, or one who arrived after voting opened.

1. Open the election and the **Overrides** section.
2. Select **+ Add Override**.
3. Choose the **Member** from the list of active and probationary members.
   Members who already have an override are not listed.
4. Enter a **Reason** of at least 10 characters, and select **Add Override**.

The member may now vote whatever their member class, membership status,
attendance or group.
It also lifts the election-wide rules, including a waiting period.
The override is listed by name. _(2026-12-15)_ It covers every item, whether
the member votes from the emailed link or in the app. Before, voting in the
app still applied an item's or a position's voter types and attendance rule,
so a member the roster promised a ballot could be refused there.

The **Eligibility** section shows who needs one. Each member who will not get a
ballot is explained row by row, and the panel points you to **Overrides**.
The **Items** column counts each office that no ballot item covers as a race of
its own, so a member who may vote only for that office is shown as getting a
ballot. An election with offices only and no separate ballot items shows a
dash there instead of a count.

**An override extends a specific voter list.** On an election limited to a
named list, an override for someone not on it lets them in as if they were.
They can vote in the app, they get a ballot email, and they count in the
eligible total and turnout.

![Eligibility roster listing members with their eligibility status](./images/14-07-eligibility-roster.png)

> **What if a member's standing changes after the override?** The override
> still applies.

---

## The Pre-Meeting Package

<!-- video: 12k-pre-meeting-package-vertical.mp4 -->

> **Short:** [The Pre-Meeting Package](https://www.youtube.com/shorts/c97b1SxFc0s)

<!-- /video -->

**Who can do this:** roles that can manage elections.

Before an annual or special meeting, you can send a **pre-meeting package**: a
printable PDF the membership or leadership can review ahead of time. On a
draft or open election, select **Pre-Meeting Package** in the
**Communication** section.

The package contains:

- The linked meeting's details and **agenda**, when the election is linked to
  a meeting.
- The election setup: voting window, voting method, winning rule, quorum,
  whether proxy voting is available, and runoff settings.
- A **ballot preview**: every item in order with who may vote on it, plus the
  candidates and their statements.
- The **voter roster**: for each ballot item, how many may vote and why (for
  example "3 eligible (checked in / override), 17 not checked in"), and the
  list of eligible names.

### Two versions

| Version               | Contents                                                        | For                    |
| --------------------- | --------------------------------------------------------------- | ---------------------- |
| **Member version**    | Eligible voters' names and counts only                          | The general membership |
| **Full (leadership)** | Adds each member's reason for not being eligible, and overrides | Leadership and board   |

> **Important: keep the full version to leadership.** The reasons show
> individual members' tiers and attendance shortfalls. The member version
> exists so those details are not sent to everyone.

_(2026-12-18)_ **Long lists run on.** A long voter list now starts on the
page under the voter figures instead of jumping whole to the next page and
leaving a near-empty page behind. Each later page it reaches begins with
**Voter Eligibility (continued)**; a long ballot preview carries **Ballot
Preview (continued)**. A very long agenda, description or candidate
statement breaks across pages. Before, text longer than a page could stop the
package from being made.

### Sending it

1. Select **Pre-Meeting Package**. The **Email Pre-Meeting Package** window
   opens.
2. Fill the recipient list with **Leadership** or **All eligible voters**, then
   change it freely. Remove anyone, or add outside addresses (board counsel, a
   member's personal email). **Clear list** empties it.
3. Tick **Include full roster detail (ineligibility reasons)** for the full
   version. It is ticked for you when you fill the list from Leadership.
4. Add an optional **Message**, and select **Send to _n_ recipients**.
   Each person gets their own email, so recipients cannot see each other's
   addresses. _(2026-10-18)_ The send is queued and shows progress like the
   ballot emails (one package send at a time per election; a second is refused
   until it finishes). If some addresses could not be reached, an error message
   lists them so you can send again to just those people.

![The Email Pre-Meeting Package window while the send runs: the recipient list, the note that the package goes to each recipient separately and that a long list can take a few minutes, and the send button reading Sending](./images/14-29-package-sending.png)

![The message that stays on screen after a partly delivered pre-meeting package: how many recipients it reached and the addresses it could not be sent to](./images/14-30-package-unreached.png)

### Or just download it

Under **Preview the PDF**, select **Full (leadership)** or **Member version**
to download it without sending anything. Attach it to your own email, print it
for the meeting, or file it with the minutes. Sends and downloads are both
recorded in the audit log.

---

## Opening an Election

<!-- video: 12-elections-03-voters.mp4 -->

> **Video:** [Who Can Vote, Test Ballots and Opening the Election](https://www.youtube.com/watch?v=ggghOhk67AM)

<!-- /video -->

**Who can do this:** roles that can manage elections.

When the election is ready:

1. Check every ballot item and candidate. **Preview Ballot** shows the ballot
   as voters will see it.
2. Select **Open Election**, at the top of the page beside the status badge.
   The status changes from Draft to Open, and the
   voter roll is frozen (see below). Voting starts at once, even if the
   scheduled start has not arrived.
3. **Opening by hand sends no ballots.** Members can vote on the election's page
   straight away. The page reminds you: "Ballots have not been emailed
   yet." Select **Send Ballot Emails** to tell members voting is open and
   give each a ballot link.
4. **A scheduled opening does send them.** With **Open Automatically at Start
   Time**, the ballots go out as the election's creator, so replies go to
   them. If that send fails or reaches nobody, the election still opens. Every
   officer who can manage elections is then emailed _"Action needed: ballots
   for (election) were not sent"_. Open the election and select **Send Ballot
   Emails**. _(2026-12-15)_ The IT Manager is no longer emailed this just for
   having full access; they get it only when no other position can manage
   elections.

> **Tip: send yourself a test ballot first.** In **Election Settings → Test
> Ballot**, choose a draft election and select **Send Test Ballot**. The test
> link opens the draft's ballot. You can vote through it, see the **TEST
> BALLOT** banner and get a receipt saying the vote is not counted. Test votes
> are left out of results, figures and rosters, and never use up your real
> vote. _(2026-12-15)_ The test email appears in **Communications → Email
> History** with you as sender, and is not counted on the Recipients tab.

### Ballot Distribution

When you select **Send Ballot Emails**, The Logbook:

1. Works out who may vote, using the groups, attendance and override rules.
2. Creates a personal ballot link for each voter. The link only shows the
   items and positions that voter may vote on. This is checked again when the
   ballot is submitted.
3. Emails each voter their link.
4. Reports how many ballots were sent and which members were skipped, and why.

**The subject line.** The send window's **Custom Subject Line** is optional.
Left blank, the email uses the subject of the **Ballot Notification** email
template, "Ballot Available: (election title)" unless your department changed
it; the box shows that as its example and says _"Leave blank to use the
subject from the ballot email template."_ _(2026-12-15; before, the box
suggested "Vote Now: (title)", a subject no email ever carried.)_

**Who counts as reached** _(2026-12-15)_. If the mail server refuses a
voter's address but accepts their proxy holder's copy, that ballot is recorded
as **failed** for the voter, with the proxy holder named on the row in Message
History. Before, it was counted as sent to both. If the mail server refuses
the connection or the sign-in altogether (a wrong mail password, for example),
the send still fails as before, and every ballot in it is now recorded as
failed in Message History instead of leaving no record.

The ballot link is private. It does not reach the department's server logs,
and the ballot page removes it from the address bar once loaded.

![The banner after a ballot send, naming each member who was skipped and why](./images/14-24-ballot-send-skipped.png)

Two things report the result:

- A short message gives the counts: "Ballots sent to N voters", plus "M
  failed" and "M skipped (see banner below)" when either applies. It
  disappears.
- A **banner** stays on the page and names each skipped member with the
  reason. That is the part you act on.

**"Failed" can mean the email account's daily limit** _(2026-10-25)_. Gmail and
Microsoft 365 cap how many messages one account sends a day. When the
department's account reaches it partway through, the send stops there and
counts every remaining voter as failed, rather than trying each one in turn.
Send again once the limit resets; see
[Admin & Reports → Gmail and Microsoft 365](./08-admin-reports.md#gmail-and-microsoft-365).

After a send, the button reads **Resend Ballot Emails** and the page shows
**Ballots sent** with the time.

**Large rosters send in the background.** The send no longer runs inside your
browser request, so a roster of dozens of members no longer ends in a
"timeout of 30000ms exceeded" message. The dialog shows the send's progress and
then the same counts and skipped-member banner as before. It keeps going if you
leave the page; come back to the election to see the result.
**Remind Non-Voters** works the same way. Only one send can run for an election
at a time, because two overlapping sends would email members twice and overwrite
each other's record of who was sent a ballot. A second attempt while one is
running is refused with a message to wait. If the server restarted mid-send, the
job is reported as interrupted after 30 minutes and you can send again. Ballot
links are now saved before any mail goes out, so a restart can no longer leave
members holding a link that answers "Invalid voting token". Sending again does
not cancel the links already in inboxes.

![The Send Ballot Emails window while the send runs: the note that a large roster can take a few minutes and that the send carries on if you leave the page, and the button reading Sending](./images/14-33-ballot-send-progress.png)

![The Send Ballot Emails window refusing a second send: Ballot emails for this election are already being sent. Wait for that send to finish before sending again.](./images/14-34-ballot-send-refused.png)

**Things to know:**

- **Ballot emails carry every race.** The emailed ballot shows ballot items
  and plain positions. An election built from positions and candidates alone
  can be emailed. **Send Ballot Emails** is unavailable only when an election
  has neither, and the page says why.
- **A draft cannot be emailed**, except as a test ballot. Neither can a closed
  or cancelled election.
- **The summary emailed to you is reported truthfully.** If it could not be
  sent, the page says "The eligibility summary email could not be sent".
- **A test ballot looks like one.** Its subject starts **[TEST]**, the email
  carries a test stamp, and its receipt says _"This was a test vote. It was
  recorded but is not counted toward the election results."_ Sending a test
  ballot does not mark the election's ballots as sent.

**Changing the ballot after ballots went out.** A ballot link shows the ballot
as it was when the link was sent. So if you change the ballot items, the
positions or who may vote on which, every unused link already sent stops
working. This can happen after rolling an open election back to draft. The
page then shows **"Every ballot link already sent was invalidated because the
ballot changed"** until ballots go out again. A member who opens an old link
reads that the ballot changed and a new email is coming. Saving the ballot
without changing it stops nothing.

> **Important: check the link address before election night.** Ballot links
> use the web address your administrator set up for The Logbook, not the
> address you happen to be using. If it is wrong, members get links to the
> wrong place even though the send reports success. Ask your administrator to
> confirm it is the address members actually use.

### What if …?

| What happened                                               | What it means                                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A member has no email address                               | Skipped, with the reason shown                                                                                                                          |
| A member who already voted uses their link                  | The second vote is refused. Votes are never overwritten                                                                                                 |
| A member may vote on no items                               | Skipped, so nobody gets an empty ballot                                                                                                                 |
| The election has no ballot items and no accepted candidates | It cannot be opened                                                                                                                                     |
| The election has neither ballot items nor positions         | Ballots cannot be emailed. The **Open election** dialog warns you before you confirm                                                                    |
| A member checks in at the meeting after voting opened       | They are recorded as present but **cannot vote**, because the roll froze at opening. The **Attendance** section says so. Add an override to let them in |

### Voter-Roll Freeze

Opening an election **fixes the list of eligible voters**, like a printed
sign-in sheet. After that, changes to a member's status or tier do not change
who may vote or the turnout figures. **Overrides still let members in** after
opening; that is their purpose. The **Eligibility** section reads the frozen
list, so a member added after opening is not shown as getting a ballot.

_(2026-11-02)_ **A member left off the roll is told the rule they still fail.**
When they open the election in the app, the message names that rule first,
such as a waiting period, attendance or their tier, because it would keep them
out even without the freeze. Only a member who now passes every rule, such as
one waived after opening, reads _"You are not on the voter roll that was
frozen when this election opened. Contact the election administrator if you
believe this is an error."_ _(2026-11-13)_ The **Eligibility** section and the
ballot send's list of skipped members now give the same reason, naming the
frozen roll only for a member who passes every rule. Either way they cannot
vote without an override.

### Printable Ballot PDF

Running a paper vote in the room? Select **Print Blank Ballots**. It makes the
official blank paper ballot from the election setup:

- Positions in ballot order, with accepted candidates.
- Write-in lines where allowed.
- Instructions for the voting method.
- Every approval item as "☐ Approve ☐ Deny" under its title.
- The department logo in the letterhead, and a real mark box beside every choice.

**Each contest is printed under its own voting method.** A ballot item can
override the election's method, and the printed ballot now follows it: a ranked
item shows a rank box per choice instead of "Mark ONE box", and an approval item
says to mark any number. The certified results PDF and the pre-meeting package
use the same letterhead and style.

The button shows on elections that have positions or ballot items (so a ballot
made only of motions can be printed) and are not closed. Print
the ballots, hand them out, then enter the totals under
[Paper Ballots & Attestation](#paper-ballots--attestation).

---

## Reminders & Lifecycle Automation

<!-- video: 12-elections-11-automation.mp4 -->
<!-- /video -->

<!-- video: 12n-runs-itself-vertical.mp4 -->

> **Short:** [The Election That Runs Itself](https://www.youtube.com/shorts/7bwOwINfwbk)

<!-- /video -->

> **Note.** Reminders need the **Non-voter reminders** feature. Scheduled
> opening needs the **Scheduled opening** feature. Both are on unless an
> officer turns them off.

Every 15 minutes, The Logbook does the routine timing work:

| What happens            | When                                                                                         | Can you turn it off?                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Closing**             | An open election passes its end date                                                         | No. Closing works out the results, starts any runoff and erases private voting data on anonymous elections, so an election is never left open |
| **Opening**             | A draft with **Open Automatically at Start Time** reaches its start; the ballots are emailed | Yes; leave that box unticked on the election                                                                                                  |
| **Closing nominations** | A nomination deadline passes (set only through the API; no screen sets one)                  | Only by not setting a deadline                                                                                                                |
| **Reminder**            | The **Auto-Remind Non-Voters** time before close arrives                                     | Yes; choose **No automatic reminder** on the election                                                                                         |

So it can take up to 15 minutes after the set time for an election to open or
close by itself.

### Reminding Non-Voters Manually

On an open election whose ballots have been emailed, select **Remind
Non-Voters**. It sends a reminder email with a new ballot link to eligible
voters who have **not** voted. The list is worked out at the moment of
sending.

- **Paper voters are included.** Paper ballots are not matched to members, so
  anyone who voted on paper gets a reminder too.
- **One reminder an hour** per election, manual or automatic, so a double
  select cannot flood members' inboxes.
- **A reminder replaces the earlier link.** The email is titled "Reminder:
  vote in (election)". An older link opened afterwards says it was replaced by
  a newer ballot email.
- **Old links stop only once the new email is handed over for delivery.** If
  the new one bounces, the old link keeps working, so nobody is left without a
  ballot.
- **Only one automatic reminder** is ever sent, and a manual reminder cancels
  it.
- However many links a member holds, they can still vote only once.

The page shows **Reminder sent** with the time.

---

## Casting Votes

<!-- video: 12-elections-04-voting.mp4 -->

> **Video:** [The Voting Experience](https://www.youtube.com/watch?v=rRIihPM2NQA)

<!-- /video -->

### In the App

The ballot in the app is the same ballot as the emailed link: every ballot
item and race, answered the same way (Approve or Deny, one candidate, "Select
up to N", or a ranking).

1. Open **Governance → Elections** and open the election. Your ballot is on
   its page. An officer who can manage elections selects **Cast Vote** in
   the section links.
2. Make a selection (or choose **Abstain**) on every open item. Nothing is
   chosen for you. **Cast Ballot** stays greyed out until each item has an
   answer, and a line names the items still waiting.
3. Select **Cast Ballot**, check the summary and confirm. Everything you chose
   is saved together. If any choice is refused (for example, you may not vote
   on that item), nothing is saved and the message names the item.
   _(2026-12-05)_ The ballot then reads itself again under the message,
   keeping your selections: an item already voted on in the meantime (from
   another tab, or by your proxy holder) shows as done, so selecting **Cast Ballot** again sends only what is still open. If
   that re-read fails too, the message ends _"The ballot could not be
   refreshed; reload the page before trying again."_
4. The page shows a **receipt** for each vote: _"Save this receipt to verify
   your vote was counted. It cannot reveal how you voted."_ The check form
   under the ballot verifies a receipt later. See
   [Vote Receipt Verification](#vote-receipt-verification).
   _(2026-11-30)_ The receipt is shown only once, so it stays on screen even
   if the ballot then fails to reload. A red error box above it does not
   mean the vote was lost: copy the receipt, then reload the page.

**An item you abstain on stays open** in the app, so you can vote on it later.
An item you have already voted on is shown as done.

![Cast Vote after voting in the app: You have already voted in this election, then the Vote Receipt with its line about saving the receipt to verify the vote was counted without revealing how you voted, and the receipt code](./images/14-27-vote-receipt.png)

### From the Ballot Email

1. Open the ballot email from your department.
2. Select the voting link.
3. The ballot page shows only the items and candidates you may vote on.
4. Make your choices. Each item follows its own voting method, which can
   differ from the rest of the election _(2026-12-05: the link used to check
   every item against the election's method, so a ranked item on a
   one-choice election refused every rank)_:
   - one choice: round buttons;
   - approval or several seats: tick boxes. Tick every candidate you support,
     up to any limit;
   - ranked choice: a rank menu for each candidate (1 = first choice; each rank
     once).
5. Choose an answer or **Abstain** on every item, then select **Submit
   Ballot**. You do not need to sign in; the link identifies you.
6. The confirmation shows your receipts. Save them if you want to check your
   votes later.

**The emailed link works once.** After you submit, it cannot be used again,
even for items you abstained on. Opening it again shows **You've already
voted**, not an error. _(2026-11-30)_ The same card appears if you select
**Submit Ballot** a second time because the first try seemed to hang: the
first try got through and your vote is recorded. To check a receipt you saved,
sign in, open the election and use **Verify a vote receipt** _(2026-11-13)_.
The form stays on the **Results** section after the election closes.

**A motion takes one answer.** On an Approve or Deny item the link records
either **Approve** or **Deny**, never both, whatever voting method the rest of
the election uses _(2026-11-30)_.

> **A link checks who may vote right now** _(#5568)_, as the app does. A
> member checked in after the send can vote an attendance-required item by
> link, and one removed from the attendance cannot. A test ballot keeps the
> items it was sent with.

> **Why there is no picture of the emailed ballot.** Reaching it needs a live
> ballot link, and The Logbook keeps those out of everyone's reach, including
> the team that takes screenshots. That is what makes an emailed ballot safe
> to send.

### What if …?

| What happened                                            | What it means                                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| You try to vote twice in the same race                   | Refused. On approval ballots you can still approve _different_ candidates; on ranked ballots, one vote per rank |
| You try to vote on an item you may not vote on           | Refused when you submit, not just hidden                                                                        |
| Your link has expired                                    | Links expire at the election's end, or after 30 days, whichever is sooner. Ask the secretary to resend          |
| An old link says it was replaced                         | A reminder sent you a newer link. Use the newest email                                                          |
| The page says **This link has no voting token**          | The address was opened without the ballot link's code. Open the link from the email again, not a copied address |
| The link says **You've already voted**                   | _(2026-11-13)_ The ballot was submitted and your vote is recorded. Each link works once                         |
| **You've already voted** appears after **Submit Ballot** | _(2026-11-30)_ An earlier try got through before the page heard back. Your vote is recorded                     |
| An old link says **Voting has closed**                   | The election is closed                                                                                          |
| An old link says the election was closed and reopened    | Ask the secretary for a new link                                                                                |
| A write-in matches an existing candidate's name          | Saved as a separate write-in. The secretary can merge them                                                      |
| You rank only some candidates                            | Only the ranked candidates count                                                                                |
| One choice in your ballot is refused                     | Nothing is saved; no partial ballots                                                                            |

_(2026-12-11)_ Before this date a good ballot link could now and then show
**This link has no voting token** as the page first loaded, most often in
Safari on an iPhone or iPad. That is fixed; the link was never used up by it.

---

## Paper Ballots & Attestation

<!-- video: 12-elections-10-paper.mp4 -->
<!-- /video -->

> **Note.** This needs the **Paper-ballot entry** feature, which is on unless
> an officer turns it off.

For votes counted by hand in the room, an officer enters the paper totals.
Then a set number of _other_ officers confirm the counts before they count
toward results.

### Recording a Paper Tally

**Who can do this:** roles that can manage elections.

1. Print ballots with **Print Blank Ballots**, run the vote and count the
   papers.
2. On the open election, select **Record Paper Ballots**.
3. Enter the count for each candidate, and for **Approve** and **Deny** on
   each approval item. Optionally add **Physical ballots in this stack** and
   notes, such as "counted by Lt. Reyes and FF Park, 2 spoiled ballots
   discarded".
4. Select **Record N Votes**. Each mark is saved as a vote, marked as paper
   and credited to you as the recording officer.

_(2026-12-15)_ **The counts are votes, not ballots.** One sheet marked in
three races is three votes, so the dialog reads **Total: 11 votes** and
**Record 11 Votes** for four sheets over three offices. The **Paper-Ballot
Batches** card reads **4 ballots · 11 votes**, taking the ballots from
**Physical ballots in this stack** (just **11 votes** when that was left
blank), and the confirmation reads "Recorded 11 paper votes". Before, all of
these called the votes ballots.

_(2026-11-30)_ **Counts must be whole numbers.** A count such as "2.5" is no
longer read as 2. The dialog says _"Each count must be a whole number of
ballots."_ and the record button stays greyed out until it is fixed.
**Physical ballots in this stack** must be at least 1 or left blank; a 0 shows
_"Physical ballots in this stack must be at least 1, or left blank."_ The
**Identical ballots** count on a ranked race works the same way: **Add
ballot** stays greyed out until it is a whole number of at least 1.

**When the ballot count is required** _(2026-12-16)_. In an **Approval
Voting** race, or a race with more than one seat, a voter can mark several
names, so the votes do not tell you how many sheets there were. If that race
is won by **Majority**, **Two-thirds**, **Supermajority** or a **Percentage
Threshold**, the bar is a share of the sheets, and **Physical ballots in this
stack** must be filled in. Leaving it blank is refused: "(race) is decided by
a share of ballots cast: enter the number of physical ballots in this stack".
The note under the field says so. Races won by **Most Votes** or a vote-count
threshold, and one-choice, one-seat races, still work without it. Before, a
missing count was estimated from the largest tally, which made a bar easier
to clear than the room had made it.

![Record Paper Ballots on an approval-voting race decided by a majority: a count beside each candidate, Physical ballots in this stack left blank, and the refusal that the race is decided by a share of ballots cast, so the number of physical ballots in the stack must be entered](./images/14-43-paper-ballot-count-required.png)

**An Approve / Deny item's answers must fit the stack** _(2026-12-16)_. One
sheet answers a motion once, so a motion's Approve and Deny together cannot be
more than **Physical ballots in this stack**: "(item) has 6 answers in this
batch, which cannot come from 5 physical ballots. Double-check the tally."
Each motion is checked on its own, since one sheet can answer several. On a
ballot where voters can mark more than one name, when turnout or quorum is
worked out from paper sheets with no count, a motion's
Approve and Deny are added together (4 Approve and 2 Deny are at least six
voters); before, only the larger of the two was taken, which could fail a
quorum the room had met.

While the button reads **Recording…**, Escape does not close the dialog. If
the record fails, the message lands where you can see it, rather than in a
closed dialog that leaves you guessing whether the batch went in.

> **A retried batch is recorded once.** If the record seemed to fail because the
> connection dropped, select the button again in the same dialog: the first try
> is recognized and not counted twice. If you closed the dialog, look in the
> **Paper-Ballot Batches** panel before entering the stack again, because a new
> entry counts as a new batch.

Paper votes go into the ordinary counts, so the results show no separate
"paper" figure. The **Paper-Ballot Batches** panel (below) keeps the itemized
record: who recorded each batch, when, and who confirmed it.

Paper votes carry no voter's name, but they are sealed into the same
tamper-evident chain as electronic votes. The integrity check therefore covers
the whole ballot box, and a paper vote cannot be quietly relabelled as
electronic.

**The "too many votes" check.** A batch that would push a race past _eligible
voters × votes each voter may cast_ is refused before anything is saved. The
message spells out the total, the eligible count and the limit.

- Under approval voting, "votes each voter may cast" is the number of accepted
  candidates for the position. Otherwise it is the election's votes-per-race
  setting.
- **Physical ballots in this stack** is checked against the eligible count
  directly, because one member hands in one sheet.
- If the count really is right (for example, overrides let in extra voters),
  tick **The tally is correct — override the eligible-voter count check**.
  This is recorded in the audit log as a warning, naming who did it.
- The tick box only appears after the check has refused a batch. You cannot
  switch the check off in advance.

**Ranked-choice races are entered ballot by ballot.** Totals per candidate lose
each ballot's order, so a ranked race asks for one ballot at a time: its 1st,
2nd, 3rd choice and so on, with a copy count when several ballots are marked
identically. Submitting totals for a ranked race is refused. Each paper ballot
counts as its own ballot in the runoff (before this fix a stack of thirty was
counted as one).

![Record Paper Ballots on a ranked-choice race: one ballot already added with its choices in order, and the next ballot being entered with its 1st and 2nd choice menus and the Identical ballots count](./images/14-28-paper-ballots-ranked.png)

![Record Paper Ballots refusing a 24-ballot tally for Captain when only 8 members are eligible to vote in that race, with the override checkbox it offers instead](./images/19-27-paper-ballot-over-roster.png)

### Officer Attestation

<!-- video: 12l-paper-attest-vertical.mp4 -->

> **Short:** [Why Isn't My Paper Batch Counting? Attestation](https://www.youtube.com/shorts/HHgTA1nsQfk)

<!-- /video -->

Unless you change it, **2 officers other than the recorder** must confirm each
batch before its votes count. You can set 0 to 3 in **Election Settings →
Features**.

1. A recorded batch starts as **Pending**. Its votes are saved but left out of
   results, figures and the vote count on the Elections list.
2. Officers who can manage elections open the **Paper-Ballot Batches** panel.
   They check the entered counts against the papers, then select **Attest
   Count**.
3. The recorder can never confirm their own batch, and each officer counts
   once.
4. When enough officers have confirmed, the batch becomes **Confirmed** and its
   ballots count.

Things to know:

- Each batch keeps the number required **when it was recorded**. Changing the
  setting later never confirms or un-confirms old batches.
- A disputed batch can be **voided** with a reason. It stays on record, and
  the card shows who voided it, when and why.
- Confirming works only while voting is open. A batch still pending at close
  stays out of the certified results, and the close records a warning in the
  audit log.

  > Two officers who select **Attest Count** at the same moment are both
  > counted _(#5568)_. A batch left **Pending** with every confirmation on
  > file from before is confirmed when an officer next opens the list.

- **Void Batch** stays available after the close _(2026-11-24)_, so a
  mis-keyed batch can still be corrected. The correction is marked on the
  results (see [Corrections after close are marked](#what-the-results-the-report-and-the-certified-pdf-show)).
- The panel sits on the election's **Overview**, and appears once one batch
  exists.

![The Paper-Ballot Batches panel: a recorded in-room tally, who recorded it, and the officer attestations that confirmed it](./images/14-18-paper-batches.png)

After the close, a batch shows its record and **Void Batch** only; nobody
can confirm it any more.

### What if …?

| What happened                                         | What it means                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 40 votes typed for a 4-voter race                     | Refused by the "too many votes" check. The override tick box appears only then                                                                                                                                                                                                                                                      |
| The recorder selects Attest Count on their own batch  | Refused. A _different_ officer must confirm                                                                                                                                                                                                                                                                                         |
| The setting changes from 2 to 0 after batches exist   | Pending batches still need the 2 confirmations they started with                                                                                                                                                                                                                                                                    |
| The election closes with a batch still pending        | The batch is left out of the results, of who goes to a **runoff**, and of any **membership-approval** outcome. A warning is recorded                                                                                                                                                                                                |
| A batch is confirmed before close                     | Its votes count everywhere: results, runoffs and membership outcomes                                                                                                                                                                                                                                                                |
| A pending over-count batch exists                     | It does not count toward the "too many votes" limit for later batches                                                                                                                                                                                                                                                               |
| A confirmed batch was mistyped                        | Void it (reason required) and record it again                                                                                                                                                                                                                                                                                       |
| A share-bar race shows "No winner yet" _(2026-12-16)_ | A confirmed batch in an approval or multi-seat race has no ballot count. Nobody can clear a majority, two-thirds or percentage bar until every batch has one, and the results, emailed report and certified PDF say so. New batches cannot be recorded without the count, so only a batch recorded before 2026-12-16 can cause this |
| Confirmations required is set to 0                    | Batches count as soon as they are recorded (not recommended)                                                                                                                                                                                                                                                                        |

---

## Proxy Voting

<!-- video: 12-elections-05-proxy-monitor.mp4 -->

> **Video:** [Proxy Voting and Watching the Vote](https://www.youtube.com/watch?v=RT4-r2dU2-A)

<!-- /video -->

A proxy lets one member vote for another who cannot attend. An officer turns
it on in **Election Settings → Proxy Voting** first.

### Authorizing a Proxy

<!-- video: 12e-proxy-vertical.mp4 -->

> **Short:** [Proxy Voting in Under a Minute](https://www.youtube.com/shorts/rqz45pq1UVI)

<!-- /video -->

**Who can do this:** roles that can manage elections.

1. Open the election and the **Proxy Voting** section.
2. Select **+ Add Authorization**.
3. Fill in the **New Proxy Authorization** form:

| Field                               | What to enter                                                             |
| ----------------------------------- | ------------------------------------------------------------------------- |
| **Delegating Member (Absent)**      | Choose the absent member by name (**Select the absent member…**)          |
| **Proxy Member (Voting on behalf)** | Choose the member who will vote for them (**Select who votes for them…**) |
| **Type**                            | **Single Election** or **Standing Proxy**                                 |
| **Reason**                          | Why, for example medical leave or out of town                             |

4. Select **Add Authorization**.

Either type is recorded on this election only. Add a standing proxy again on
each later election.

Both lists show the department's active members by name. The member you pick
in one list is left out of the other. Two members who share a name show their
email beside it, so you can tell them apart.

![New Proxy Authorization form with an absent member and proxy member chosen by name, then Type and Reason](./images/14-39-proxy-authorization-form.png)

Nothing is sent to the proxy holder at this point. When ballots go out, the
proxy holder is copied on the absent member's ballot email (their own ballot
email is separate). The copied email says _"(holder) holds (member)'s
proxy"_. It explains that the link opens the absent member's ballot and works
once, whichever of the two submits it.

### Casting a Proxy Vote

A member who holds a proxy votes it from the ballot on the election's page:

1. Open the election. An officer who can manage elections selects **Cast
   Vote**.
2. In **Voting for**, choose _"(member) (as their proxy)"_ instead of
   **Myself**. The list shows only proxies you hold.
3. The ballot reloads as that member's. A **"Voting as proxy for: (member)"**
   banner shows, with their eligibility and the items they have already voted
   on.
4. Make the choices and select **Cast (member)'s Ballot**. The votes count as
   theirs (the one-vote rule applies to them, not you), marked as cast by you
   as their proxy.

The holder can also use the absent member's emailed link they were copied on.

### Proxies on anonymous elections

**A proxy ballot is not anonymous.** It records whom it was cast for, and the
proxy holder sees every choice. On a named election that changes nothing. On
an **anonymous** election it is allowed only if the absent member agrees:

- When authorizing on an anonymous election, the form warns: _"This is an
  anonymous election, but a proxy ballot is not anonymous: the proxy holder
  will see how the member votes, and the ballot cast for them is stored linked
  to their name."_ Tick _"The delegating member has been told this and accepts
  it. They will also be emailed this warning."_ **Add Authorization** stays
  greyed out until you do. Tick it only after the member has agreed.
- For every authorization, the **absent member is emailed** _"Proxy
  authorized — (election)"_, naming the holder. On an anonymous election the
  email carries the same warning.
- The **certified results PDF** of an anonymous election with proxy votes says
  the anonymity key was destroyed _"except for N proxy votes, which are
  recorded against the member they were cast for"_.

### What if …?

| What happened                                                               | What it means                                                                                                                                  |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A holder would exceed the limit                                             | Refused. The limit is 1 proxy per holder unless changed (1 to 10) in Election Settings                                                         |
| The absent member also votes directly                                       | Whichever vote comes first stands. The second is refused                                                                                       |
| The absent member has already voted                                         | The authorization is refused: "(member) has already voted in this election"                                                                    |
| A proxy is revoked after the vote was cast                                  | The vote stands. Revoking stops future proxy votes only                                                                                        |
| A proxy on an anonymous election was authorized without the acknowledgement | Its ballot is refused with _"Ask the secretary to revoke it and authorize the proxy again"_. Revoke it and authorize again with the box ticked |

---

## Monitoring & Results

<!-- video: 12-elections-06-results.mp4 -->

> **Video:** [Closing, Results and Quorum](https://www.youtube.com/watch?v=_mSMqeXZKQU)

<!-- /video -->

### While Voting Is Open

- **Officers** who can manage elections see how many votes have been cast and
  who was sent a ballot.
- **Everyone else** sees no vote count until the election closes, unless
  **Show Results Immediately** was set. Then the count and running tally
  show, but the list of who was sent a ballot still does not. _(2026-12-05)_
  The tally on your election page updates as soon as you cast your vote;
  before, it left your vote out until you reloaded the page.
- Ballots (the emailed link and the ballot in the app) show each candidate's
  name and statement only. They never show which member account a candidate
  is or who nominated them.

### Live Turnout Dashboard

On meeting night, select **Live Turnout** on an open election's **Overview**. It is a display
you can make full screen and project in the room:

- Ballots received against eligible voters, with quorum progress when the
  election has a quorum.
- It refreshes by itself.
- It **never shows candidate totals** before close: participation only, so
  projecting it cannot sway the vote.
- _(2026-11-24)_ Quorum reads **met** exactly when the results will say it
  is: against the number of voters for a quorum of a set number, or the
  unrounded share for a percentage. It could disagree near the line, for
  example reading met at 2 of 3 voters against a 66.67% quorum that the
  results reported as not met.

### Closing an Election

<!-- video: 12c-closed-early-vertical.mp4 -->

> **Short:** [Closed Early? Your Results Are Already Out](https://www.youtube.com/shorts/oYvrmJJ0DVU)

<!-- /video -->

<!-- video: 12h-no-reopen-vertical.mp4 -->

> **Short:** [Why You Can't Reopen a Closed Election](https://www.youtube.com/shorts/4iS0dmPawOI)

<!-- /video -->

**Who can do this:** roles that can manage elections.

1. Select **Close Election**, at the top of the page, and confirm. The buttons read **Close election**
   and **Keep it open**. The dialog warns that voting ends at once, and says
   what undoing it would take:
   - **Anonymous election:** closing is final once any vote is recorded; a
     recount needs a new election.
   - **Named election:** reopening takes a **Roll Back** with a reason. If the
     end time has passed, the dialog asks for a **New End Time**. If no votes
     were cast, every ballot link already sent stops working and the ballots
     must be sent again; otherwise the links of members who have not voted work
     until the new end. The dialog says which applies. _(2026-11-06)_ If the result was already filed in
     minutes, the rollback does not edit them: it adds a dated **correction**
     that supersedes the filed result, and the re-run's result is filed beside
     it as the corrected result.
2. The results are worked out and shown in the **Results** section:
   - each race's winner, or "No winner" if nobody met the winning rule;
   - the votes for each candidate;
   - write-in totals;
   - turnout. Turnout counts only members who may vote; tiers marked as not
     voting, and members who fail the election's voter rules, are left out.

Things to know:

- **Closing early is fine.** Runoffs are still worked out, and membership
  approval results still go back to the pipeline.
- **Closing releases the results.** An election closed early at the meeting
  shows its results straight away, to the officer who closed it and every
  member who can view elections.
- **The close is recorded** with the officer and the exact time. The certified
  PDF reads, for example, "Election closed 2026-09-30 06:53 CDT by Sam Ortiz".
  A close at the scheduled end reads as automatic. The Elections list shows
  the real close time.
- **Extend Time** on an open election moves its end time later instead.
  _(2026-12-23)_ Ballot links already emailed to members who have not voted move
  with it, so nothing needs resending. No link works more than 30 days after it
  was sent.
- **An ended election's voter records are locked** _(2026-12-23)_. Once it is
  closed or cancelled, its attendance list, overrides and candidates can no
  longer be changed, and no proxy can be authorized.

### The Results & Publishing panel

This panel appears once the election is open:

- On an open election it reads _"Results are hidden while voting is open"_ (or
  _"Live results are visible to members"_ if **Show Results Immediately** was
  set).
- On a closed election it reads _"Results are visible to members"_. There is
  no publish or hide switch; closing is what releases the results.
- **Results Report** appears only once the election is closed. It reads
  _"Emailed to the election's creator and leadership when it closed. Send
  yourself another copy."_ _(2026-11-13)_ The report goes out automatically at
  close to the election's creator and to the department's leadership (chief,
  president, vice president, secretary), counting only current members who
  have not turned off election-administration email. **Send Me a Copy** emails
  it to you, and the confirmation names the address it went to.

### What the results, the report and the certified PDF show

- **Every ballot item's outcome**, with its own label and percentages,
  including each motion's or membership vote's Approve and Deny totals.
- **One table per item.** On a ballot of several items, the **Results** section
  reads **Results by Ballot Item**. One motion's votes never compete with
  another's.
- **Ties are named**: "Tie — co-winners per policy" or "Tie — runoff round
  created". A tied motion reads "Tie — the motion fails; a tied question does
  not carry" _(2026-12-16)_. When quorum was not met, a tied race reads "Tie —
  quorum was not met, so no winner is declared and the tie is not resolved",
  and no runoff is created _(#5568)_.
- **Motions read as motions in the emailed report** _(2026-12-05)_. An
  Approve or Deny item's leading row reads **Winner**, as on the screen,
  rather than **Elected**, and a line under it says **Motion passed** or
  **Motion failed**: passed exactly when Approve won, the same rule that sets
  a membership applicant's pipeline status. A tie reads **Motion failed**
  under every tie rule. When quorum was not met the line reads **No valid vote
  (quorum not met)** _(#5568)_.
- **No winner yet** _(2026-12-16)_. A race waiting for a paper ballot count
  (see [When the ballot count is required](#recording-a-paper-tally)) reads
  "No winner yet — the number of paper ballots cast has not been entered for
  every paper batch, and the bar is graded over ballots" in the emailed report
  and the certified PDF, with no motion verdict. The **Results** section says
  the same in its own words.
- **An item saved without a title** reads **Untitled item** _(2026-12-05)_
  on the ballot, its confirmation, the results and the results table filed
  in minutes, rather than a blank or a string of letters and numbers.
- **Quorum** is reported only where there is one. Otherwise it reads "No
  quorum requirement".
- **Who closed it and when**: see above.
- **Who was sent ballots**, from the last send or reminder, or "Ballots were
  not emailed for this election" when none went.

![A closed election's results: vote counts per candidate, the winner, and turnout against the eligible roster](./images/14-17-election-results.png)

**Corrections after close are marked.** **Merge Write-Ins**, **Void this
vote** and voiding a paper batch still work after close — they are how a
result is corrected. Each leaves a mark. The **Results** section shows _"These
results were revised after the election closed"_ with a line per correction,
for example _"Revised (when) by (who): a vote was voided (reason)"_. The
certified PDF prints the same lines. Rolling the election back to open clears
the marks, and the next close certifies afresh. _(2026-11-24)_ After **Void
this vote** the notice shows at once; before, it waited for the page to be
reloaded.

**Results are worked out each time they are shown** _(2026-11-24)_, not
stored at close. Four counting faults were fixed on 2026-11-24: two winners
in a one-seat race, a motion on a ranked-choice ballot counted round by
round, a merged write-in splitting a ranked paper ballot into pieces (its
lower choices then counted as first choices), and a membership vote's
pipeline status that ignored the item's winning rule and quorum. A closed
election that met one of these cases now shows the corrected result, with no
"revised" mark, because no correction was made to its votes. At close, a
membership vote now sets the prospect's pipeline status from the result the
screen shows. _(#5568)_ Voiding a vote or a paper batch after close sets that
status again from the corrected result, and creates a runoff if the correction
leaves a tie or no majority. Merging a write-in after close does neither, so
check the prospect's pipeline by hand after one.

### Who voted

The **Eligibility** section marks each member who has voted with **Voted**. Its
filters are **All Members**, **Eligible**, **Ineligible**, **Already Voted**
and **Has Override**. **Remind Non-Voters** tells you how many eligible members
have not voted yet. Use them to follow up while the election is open.

On a **named** election, members who voted by emailed link count as voters,
and the record of who voted still names them after close. On an **anonymous**
election, nothing links a vote to a member.

---

## Tie Handling

<!-- video: 12o-tie-rule-vertical.mp4 -->

> **Short:** [Ties: Decide the Rule Before the Vote](https://www.youtube.com/shorts/5R7h5MfJapM)

<!-- /video -->

<!-- video: 12-elections-12-ties.mp4 -->
<!-- /video -->

Each election has a **tie rule**, set under **If the Top Candidates Tie** when
you create it:

| Option                                  | On a tie                                                          |
| --------------------------------------- | ----------------------------------------------------------------- |
| **Declare all tied candidates winners** | All tied candidates are marked as winners. This is the default    |
| **Hold a runoff round**                 | No winner; the tie is flagged for a runoff round                  |
| **Revote at the meeting**               | No winner; the race is flagged for a fresh vote                   |
| **Chair decides per bylaws**            | No winner; the presiding officer breaks the tie under your bylaws |

The rule is for candidate races; a tied motion always fails (below). With any
option except co-winners, the results flag the tie clearly, no
winner is declared, and the close records the tie in the audit log.

**Ranked-choice races tie too** _(2026-12-13)_. When the last two candidates
in a **Ranked Choice Voting** race finish the final round level, the race is
a tie and the tie rule decides it, as in any other race: under **Declare all
tied candidates winners** both win, and under the other three rules no winner
is declared. Before, the count quietly dropped one of the two, the other won,
and the results read 10–0 for a 5–5 race. A ranked race nobody voted in now
elects nobody; before, it named a winner.

![Ranked-choice results tied at five votes each, with a runoff required](./images/14-38-ranked-choice-final-round-tie.png)

**A tie for last place in an earlier round** _(2026-12-15)_. The department
chooses what happens when two or more candidates tie for the fewest votes in
a round that is not the last, under **Election Settings → Defaults → Ranked
choice: if candidates tie for last in a round**. Each new ranked-choice
election starts from that choice under **If Candidates Tie for Last in a
Round** (shown only for **Ranked Choice Voting**), and an officer can change it
for one election:

| Option                                | On a tie for last place                                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Look back at earlier rounds**       | The tied candidate with fewer votes in the most recent round that separated them drops out; if no round did, a fixed draw decides. This is the default |
| **Remove all of the tied candidates** | Every tied candidate drops out in that round together                                                                                                  |
| **Stop the count and hold a runoff**  | The count stops with no winner; the results read "Tie for last place", and the candidates still in the count run off                                   |

Under **Stop the count and hold a runoff**, nobody is seated from that race
whatever the tie rule. When the election allows no further runoff round, the
results say so: _"… A runoff is called for, but none was created: this
election allows no further runoff round."_

If every candidate still in the count is tied, that is a tie for the seat and
the tie rule above decides it. Before, the count dropped one of the tied
candidates by an internal id, so who won could turn on a random id.

_(2026-12-05)_ When the election's quorum was not met, no winner is declared
whatever the tie rule, and the results say so for a tied race: _"Tie for
(race) — quorum was not met, so no winner is declared and the tie is not
resolved."_ Before, the banner still announced co-winners or the tie rule
beside the notice that the results were not valid.

![Election results show that quorum was not met, so the tie is not resolved and no winner is declared](./images/14-36-tie-quorum-not-met.png)

**A tied motion fails** _(2026-12-16)_, whatever the tie rule _(#5568)_. An
Approve or Deny item that ties (5 to 5, say) has no winner: the results read
_"Tie for (item) — the motion fails; a tied question does not carry."_, the emailed report prints **Motion failed**, the certified PDF prints
a tie notice saying the motion fails, and a membership vote marks the applicant
not elected. The same goes for a motion
whose own bar is 50% or less, where Approve and Deny could both clear it on an
even split. Candidate races still seat co-winners. Before, both Approve and
Deny were marked winners, the report said **Motion passed** and the applicant
was marked elected.

![A closed election's results with a motion tied five votes to five: the notice that the motion fails because a tied question does not carry, and Approve and Deny each marked Tied with neither marked the winner](./images/14-44-tied-motion-fails.png)

> **Important.** Set the tie rule to match your bylaws **before** opening.
> Choosing a tie-breaking rule after seeing the totals is exactly the argument
> this setting prevents.

---

## Write-In Consolidation

<!-- video: 12p-merge-write-ins-vertical.mp4 -->

> **Short:** [Three Spellings, One Candidate: Merging Write-Ins](https://www.youtube.com/shorts/rkFwvX627r0)

<!-- /video -->

Write-in votes arrive spelled however the voter typed them. "J. Smith", "John
Smith" and "Jon Smith" count as three people. After voting, and before you
certify, combine them:

1. On the election's page, select **Merge Write-Ins**.
2. In **Merge Write-In Variants**, select the misspelled entries, then the
   candidate under **Count their votes for**.
3. Select **Merge _n_ Variants**. The results now count all of them for that
   candidate.

You can merge only within one position: a write-in cannot be counted for
another position's candidate, because neither contest would then count its
votes. The screen already kept you to one contest; since 2026-12-10 The
Logbook also refuses it with "… can only be merged into a candidate in the
same contest".

**Merging a write-in that already has variants** _(2026-12-10)_. If you merged
"bob" into "Bob B" and then merge "Bob B" into "Bob Baker", "bob" moves to
"Bob Baker" too, and all of their votes count for "Bob Baker". Before, the
second merge left "bob"'s votes counting for no one: they followed "bob" to
"Bob B", which had left the results.

> **Check it yourself (ELEC2-50):** a two-step merge made **before**
> 2026-12-10 still loses the first variant's votes. Its count is left as it
> was on purpose, because recounting would change a closed election's result,
> and perhaps its winner, after it was filed with the minutes. If you merged
> write-ins in two steps in an earlier election, compare the merged
> candidate's total with the paper or electronic record and raise any gap with
> your administrator. _(2026-12-16: the owner closed this with no change.
> No department had run The Logbook before the fix, so no such merge exists
> to check.)_

While a merge is being saved, Escape does not close the window. The same goes
for **Send Ballot Emails**, **Remind Non-Voters**, **Delete**, **Clone**,
**Roll Back** and **Pre-Meeting Package** while they are working
_(2026-12-10)_. Before, Escape closed them mid-request, so a failure landed in
a closed window and you could not tell whether the ballots, reminder or
package had gone; reopening and sending again could send it twice.

The merge never edits the votes themselves, so the integrity check still
passes. The merge is recorded in the audit log. _(2026-11-24)_ On a
ranked-choice race, a paper ballot carrying a merged write-in still counts as
one ballot in its order; it used to fall apart into single rankings.

---

## Runoff Elections

<!-- video: 12-elections-07-runoffs.mp4 -->
<!-- /video -->

<!-- video: 12f-runoffs-vertical.mp4 -->

> **Short:** [Nobody Won: Automatic Runoffs](https://www.youtube.com/shorts/nR9Mrga5W04)

<!-- /video -->

When **Enable Automatic Runoffs** is on and nobody meets the winning rule at
close (including an early close):

1. The Logbook picks who goes through, by the **Runoff Type**: **Top Two (top
   2 candidates advance)** or **Eliminate Lowest (remove lowest, others
   continue)**.
2. It creates a **runoff election** linked to the original, as a Draft, with
   write-ins off. The runoff keeps the original's tie rule, quorum, voter
   groups, meeting link, attendees and overrides, and copies its
   candidate-selection items so ballots can be emailed. Its description names
   the tie or shortfall that caused it. It gets its own anonymity key.
   A tie or a missing majority leads to a runoff. A failed quorum does not,
   and neither do unfilled seats _(#5568)_.
3. The election chain shows the order: Original → Runoff 1 → Runoff 2, up to
   **Maximum Runoff Rounds**. _(2026-11-24)_ Opening another round from the
   chain (or a clone) starts its page afresh. Before, the last election's
   integrity check, forensics report, paper batches and a half-finished batch
   void stayed on screen, and that void would have been sent against the new
   election.
4. Each runoff is run like any election. To vote on the spot, just open it:
   **opening starts voting at once**, even before the scheduled start (an hour
   ahead unless changed). To set a window first, such as a 15-minute floor
   vote, use **Edit Dates** on the draft.

> **Tip.** Every draft has **Edit Dates**, which opens **Edit Voting Window**
> with **Start Now** and **15 Min**, **30 Min** and **1 Hour** quick buttons.
> An election whose end date has passed cannot be opened until you change its
> dates.

![The Multi-Stage Election Chain on a Fire Chief election: Original, Runoff 1 and Runoff 2 as linked nodes with their status and vote counts, the current round ringed](./images/14-20-runoff-chain.png)

### What if …?

| What happened                                                                  | What it means                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The runoff ties too                                                            | Another runoff is created, up to the maximum rounds                                                                                                                                                                                                                                                                                                                                 |
| Every candidate is below the rule                                              | **Top Two** takes the two with the most votes; **Eliminate Lowest** drops only the last, and only while that leaves more candidates than seats: a two-way 3–3 under a majority rule runs off between both _(2026-12-15; before, one candidate was left on the runoff ballot alone)_                                                                                                 |
| The race was left without a winner by a tie                                    | The runoff is between the tied candidates and anyone who finished above them, whatever the **Runoff Type**                                                                                                                                                                                                                                                                          |
| Runoffs are off                                                                | The election closes with no winner. The secretary handles it                                                                                                                                                                                                                                                                                                                        |
| Write-ins were merged into a nomination that was never accepted _(2026-12-16)_ | That candidate's merged votes count in the results, so if they tie for the lead they go to the runoff too. The runoff takes every accepted candidate and every candidate the results credit with votes or mark tied, and leaves out a merged-away spelling. Before, only accepted candidates were taken, and the candidate whose tie caused the runoff could be left off its ballot |

---

## Vote Integrity & Forensics

<!-- video: 12-elections-08-auditing.mp4 -->
<!-- /video -->

Elections include safeguards that let you prove the result was not tampered
with.

### Vote Receipt Verification

<!-- video: 12d-vote-receipt-vertical.mp4 -->

> **Short:** [Your Vote Receipt: Proof Without Exposure](https://www.youtube.com/shorts/-H4fs4jA96c)

<!-- /video -->

Each vote gets a **receipt**, shown when the voter submits. A receipt:

- proves the vote was recorded;
- does **not** show which candidate was chosen;
- can be checked later by anyone holding it, with the check form under the
  ballot. The check shows only when the vote was cast and for which position.
  For an Approve/Deny question with no position it shows the question's title
  _(2026-12-15; before, an internal item id such as `item_3`)_.

If an officer voided the vote, the receipt reads "This vote was voided by an
officer".

**On an anonymous election the time is the hour, not the minute**
_(2026-12-05)_. For a vote cast in the app or from a ballot link, the check
reads, for example,
"Recorded Dec 5, 2:00 PM" for any vote cast between 2:00 and 2:59. The exact
second is no longer kept, so two members who voted a few seconds apart
cannot be told apart by time after the close. Votes cast before this change
keep their exact time and still verify. A vote in an election that is not
anonymous keeps its exact time.

**Voiding a vote from a member's receipt** _(2026-12-05)_. On an anonymous
election an officer cannot tell which vote is a member's. If a member hands
over their receipt (for example, they voted by mistake), the **Void a Vote**
form in **Integrity & Audit** takes it: paste it into **Vote ID or voter
receipt**, give a **Reason for voiding**, and select **Void Vote**. This
works only **while the election is open and results are hidden**, because
watching the tally change afterwards would show how that member voted.
Otherwise the message reads "A receipt can only be used to void a vote while
the election is open and results are hidden." A **Vote ID** works as before.

**What anonymity protects, and what it does not.** Members, officers and the
results and forensics screens cannot see who cast which anonymous ballot, and
the close erases the anonymity key and every vote's internet address. It
cannot reach copies made before the close. Whoever can read the server's
database, or a backup or snapshot taken while voting was open, may still be
able to link ballots to voters. In a small election even the hour can point
to a voter. Limit who holds those copies, and let your IT manager know.
_(2026-12-05)_ The server and the bundled web proxy no longer write an
access-log line for a ballot being submitted; a proxy or load balancer your
IT manager added in front needs the same change.

### Integrity & Audit

<!-- video: 12i-disputed-vertical.mp4 -->

> **Short:** [Investigating a Disputed Election](https://www.youtube.com/shorts/hBZpvj1rdf8)

<!-- /video -->

**Who can do this:** roles that can manage elections.

Open the election's **Integrity & Audit** section _(2026-11-15; it was the
**Forensics & Integrity** panel at the bottom of the page, opened by a
toggle)_. The report loads when you arrive, and the integrity alert banner
links to it:

- **Run Check** checks every vote's tamper-evident seal and reports PASS or a
  problem. It runs only when you select it. _(2026-12-15)_ It also checks that
  the chain ends where the last recorded vote left it, so deleting the last
  vote, or the last few, now reads **CHAIN_BROKEN**. Before, only a vote
  removed from the middle was caught. Removing a candidate from a draft also
  removes that candidate's test ballots and reseals the chain, so it does not
  read as tampering.
- **Voided votes**: any votes an officer removed, with the reason and who did
  it. On an anonymous election the removed vote's choice is not shown.
- **Rollback history**: if the election was ever rolled back, for example
  reopened after closing.
- **Unusual patterns**: internet addresses with suspiciously many votes, the
  number of different addresses, and a voting timeline that shows rapid-fire
  voting. A full list of every address's votes is deliberately not shown,
  because in a small department it could reveal who voted how.

> **Important: investigate during voting.** On anonymous elections, each
> vote's internet address and browser details are **erased at close**, along
> with the anonymity key. Run any address-based investigation while voting is
> open.

![The Integrity & Audit section: the signature check verdict over the ballot box, with Void a Vote, the voiding history, the voting timeline, ballot tokens and the audit log beneath](./images/14-19-forensics-report.png)

### What if …?

| What happened                       | What it means                                                                                                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A vote's seal does not match        | Flagged in the report. The vote is not deleted                                                                                                                                                                                                    |
| An officer voids a vote             | A reason is required and the record is kept. The member may vote again. **Run Check** still reads PASS and lists _"N votes voided by (officer): (reason)"_; the certified PDF prints the same line                                                |
| An election is reopened after close | Recorded in the rollback history, and leadership is notified. **Not allowed** for an anonymous election that already has votes: its anonymity key was destroyed at close, so reopening would let people vote twice. Create a new election instead |

---

## The Certified Results Package

<!-- video: 12-elections-11-automation.mp4 -->
<!-- /video -->

<!-- video: 12q-certified-results-vertical.mp4 -->

> **Short:** [The Certified Results Package](https://www.youtube.com/shorts/3t-lLKo92uI)

<!-- /video -->

**Who can do this:** roles that can manage elections.

Once an election is **closed**, select **Certified Results (PDF)** at the top
of the page. It is a
formal document for the minutes book and for anyone who asks you to prove the
result. It includes:

- final totals for each race and item, with winners or flagged ties;
- turnout and quorum against the frozen voter list;
- the **paper-batch record**: every batch, its recorder, the officers who
  confirmed it, and its status, with separate **Ballots** (the physical
  ballots recorded for the stack, or a dash) and **Votes** columns
  _(2026-12-15; before, one **Ballots** column held the vote count)_;
- the **integrity check** result, run when the PDF is made;
- any corrections made after close;
- **signature lines** for officers to sign by hand.

Every page after the first has a short header with the department's logo and
name and the election's title _(2026-11-16)_, so a loose page still says which
election it belongs to. The printable ballot and the pre-meeting package have
the same header.

_(2026-11-21)_ Every page's footer reads **Page 2 of 4**, not just **Page 2**,
so a missing page shows. The pre-meeting package is numbered the same way, and
the printable ballot already was.

_(2026-11-23)_ The certified results and the pre-meeting package also print the
department's mailing address, phone and FDID under its name, and a **Report
No.** such as `RPT-20261123-7K2Q` on page 1 and in every later page's header.
Each download gets its own number, recorded in the audit log, so a page found
loose can be traced to the copy it came from. The printable blank ballot has
no number on purpose: a serial on a voting paper, tied to who printed it, is
not something a ballot should carry.

_(2026-12-18)_ A section that runs onto another page names itself at the top
of that page, marked **(continued)**, for example **Results — Fire Chief (continued)**
or **Paper-Ballot Batches (continued)**, so a loose page still says which table it is part of. The
pre-meeting package does the same, including for its **Ballot Preview** and
**Voter Eligibility** lists.

File the signed copy with the meeting minutes. Together with the forensics
report, it is your full defence if the result is disputed.

---

## Election Settings

**Who can do this:** roles that can manage elections.

Open **Elections** and select **Settings** in the Elections pages row
_(2026-11-15; it was a gear button)_. Election Settings has six sections.

### Proxy Voting

| Setting                    | Default | What it does                                                |
| -------------------------- | ------- | ----------------------------------------------------------- |
| **Allow proxy voting**     | Off     | Lets the secretary authorize one member to vote for another |
| **Max Proxies Per Person** | 1       | How many members one person can vote for, from 1 to 10      |

### Voter Eligibility _(2026-10-29)_

<!-- video: 8gh-default-voter-rules-vertical.mp4 -->

> **Short:** [The Department's Default Voter Rules](https://www.youtube.com/shorts/HX-9s6TglDU)

<!-- /video -->

The department's default voter rules. Each new election copies them when it
is created, and can change its own copy until voting opens. Changing them here
never changes an election that already exists. Each change saves as you make
it.

A secretary's voter override still lets in a member who fails these rules.

**Four kinds of vote** _(2026-11-13)_. Choose **Regular business meeting**,
**Annual meeting**, **Bylaws amendment** or **Special meeting** at the top.

- **Regular business meeting** rules are used by every election held at a
  regular business meeting, and by every other kind of vote until it is given
  rules of its own.
- On any other kind, turn on its switch: **Use different rules at the annual
  meeting**, **Use different rules for bylaws amendments** or **Use different
  rules at special meetings**. The new set starts as a copy of the regular
  one, so change only what differs. Turning it off asks first: **Discard
  annual rules** (or bylaws or special-meeting rules) or **Keep them**.
  Elections already created keep their rules.
- An election linked to a special meeting record now starts as a
  **Special meeting** election.

![Election Settings on Voter Eligibility with Annual meeting chosen: the Use different rules at the annual meeting switch, off, and the line saying the annual meeting uses the regular business meeting rules, above the membership tier rules](./images/14-31-voter-eligibility-annual.png)

Each set has these settings:

| Setting                                        | Default                          | What it does                                                                                                                                     |
| ---------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Rules by member type**                       | Your tiers' old voting settings  | May vote, a waiting period and meeting attendance for each member type. See [Voter Rules by Member Type](#voter-rules-by-member-type-2026-11-13) |
| **Require voters to be checked in as present** | On                               | Whether a new custom ballot item counts only votes from members checked in at the meeting                                                        |
| **Who can vote on a new item**                 | **All Members**                  | Where **Who Can Vote** starts on a new custom ballot item                                                                                        |
| **Who votes for each position**                | **No positions are restricted.** | Select **Add position**, type the **Position** and choose **Who can vote**. A position not listed is open to every eligible voter                |

**Who votes for each position** applies when a new election lists that
position, or a custom ballot item picks it. Capitals do not matter, but each
name may be listed once. A blank or repeated name shows an error, and the list
is not saved until you fix it.

**Membership tiers no longer carry voting settings** _(2026-11-13)_. The tier
settings under **Members Admin → Settings → Membership Tiers** now say who may
vote is set for each member type in **Election Settings**, and link here. The
**Membership tier rules** table that used to sit below these settings is gone
now that each tier has its own row.

_(2026-11-04)_ A member's tier is their **Membership status**, whatever their
class: an administrative or social member on a tier is judged by that tier's
row as well as their class's.

**After an upgrade.** Elections that already exist keep their rules. For new
elections, see [what changed for existing departments](#voter-rules-by-member-type-2026-11-13). The defaults start from what was stored: the old
election-wide rules plus each tier's voting settings. New items require
check-in and start at **All Members**. The annual, bylaws and special kinds
use the regular rules.

### Features

Each department can turn the optional parts on or off. All are on unless you
turn them off, and turning one off blocks it, not just hides it.

| Setting                                                                                | Default | Controls                                                                  |
| -------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| **Nomination phase**                                                                   | On      | The nomination phase and member nominations                               |
| **Paper-ballot entry**                                                                 | On      | Officers entering paper totals                                            |
| **Officers who must confirm each paper batch before it counts (besides the recorder)** | 2       | 0 to 3. **None — counts immediately** skips confirmation                  |
| **Non-voter reminders**                                                                | On      | Manual **and** automatic reminders                                        |
| **Scheduled opening**                                                                  | On      | Elections opening themselves at their start time and emailing the ballots |

**Closing at the end date and closing nominations at the deadline cannot be
turned off.** Closing works out results and erases private voting data on
anonymous elections: a privacy promise, not a convenience.

### Defaults

<!-- video: 12g-quorum-vertical.mp4 -->

> **Short:** [Quorum: Making Elections Count](https://www.youtube.com/shorts/gN7hcO6h7gM)

<!-- /video -->

Where the **Create Election** form starts. An officer can still change any of
these for one election, and elections already created are not affected.

| Setting                          | Default         | What it does                                                          |
| -------------------------------- | --------------- | --------------------------------------------------------------------- |
| **How is the winner determined** | Most Votes Wins | The winner rule a new election starts with, and its percentage        |
| **Anonymous voting**             | On              | Whether a new election starts anonymous                               |
| **Allow write-in candidates**    | Off             | Whether a new election starts allowing write-ins                      |
| **Quorum**                       | No quorum       | A percentage of eligible voters, or a number of voters, who must vote |

The create form has no quorum box of its own. When the department sets a
quorum, the form shows it as a line, **Quorum: 51% of eligible voters must
vote**, and the new election takes it.

### Test Ballot

<!-- video: 12b-test-ballots-vertical.mp4 -->

> **Short:** [Test Ballots: Practice Without Polluting the Results](https://www.youtube.com/shorts/WBQJlUku6bQ)

<!-- /video -->

Choose a draft election and select **Send Test Ballot** to preview voting. See
[Opening an Election](#opening-an-election).

### Security

Shows the integrity safeguards in force, such as vote seals and the one-vote
rule.

![Election Settings open on Proxy Voting, with all six sections across the top: Proxy Voting, Voter Eligibility, Features, Defaults, Test Ballot and Security](./images/14-16-election-settings.png)

---

## Cloning an Election

**Who can do this:** roles that can manage elections.

Annual elections rarely change shape. **Clone Election** creates a new draft
with the same positions, voting method, quorum, voter rules and reminder
settings.

1. On any election, select **Clone Election**.
2. Set the **Title** and when **Voting opens** and **Voting closes**.
3. Optionally tick the box to copy the accepted candidates. This is useful for
   a re-run; leave it off for next year's election, where nominations start
   again.
4. The clone opens as a **Draft** in its **Ballot** section. Check it, then run it
   like any election.

**Never copied:** votes, ballot links, attendance, voter overrides and the
anonymity key. A clone gets a new key, so it can never be matched against the
original's voters. A clone starts with results **hidden**.

---

## Meeting Attendance Integration

You can link an election to a meeting or event. When it is linked:

1. Check-ins at the meeting are recorded in the **Attendance** section.
2. On ballot items with **Require meeting attendance to vote**, only members
   who are checked in may vote, unless they have an override. Other items are
   not affected.
3. **Import Attendees from Meeting** (or **from Event**) copies the check-ins
   from the linked meeting or event.

_(2026-11-13)_ The **Attendance** section stays after the election closes,
read-only, so the record of who was checked in can still be read.

### The Meeting Attendance page _(2026-11-13)_

<!-- video: 8ef-meeting-attendance-page-vertical.mp4 -->

> **Short:** [Who Came to Meetings, Before the Vote](https://www.youtube.com/shorts/KT7wJPXqLXw)

<!-- /video -->

**Who can do this:** roles that can manage elections.

**Where to find it:** **Meeting Attendance** in the Elections pages row, or
**Meeting attendance** beside an election's voter rules, which opens the page
on that election.

The page shows how many meetings each member attended, and whether they may
vote in the election you choose. It reads the same records as **Minutes →
Attendance**.

1. Choose the **Election**. The page opens on the first election that is a
   draft, taking nominations or open. Cancelled elections are not listed.
2. Choose the **Period**: **Last 3 months**, **Last 6 months**, **Last 12
   months** (the default), **Last 24 months**, or **Custom dates** with
   **From** and **To**. A custom period with a date missing, or with the start
   after the end, is held with a message and not loaded.
3. Under **Meeting types**, tick the types to count. With none ticked, every
   type counts.

Tiles at the top give the **Meetings in period** and how many members **May
vote in this election**. The **Voter rules** tile reminds you that the
election's rules count their own meetings, whatever period the page shows,
and links to them with **See this election's rules**.

Each member's row shows **Attended** (for example "8 of 10", with the
percentage), **Excused**, **On leave** and **May vote**: **Yes**, **No** with
the rule they fail, or **Not on the roster**. **May vote** is the same answer
the ballot send acts on. Select **Meetings** on a row to list the meetings
behind the count, newest first: how each one counted (**Attended**,
**Absent**, **Excused** or **On leave**), the check-in time, who recorded it,
and where the record came from (**Entered on the meeting**, **Event
check-in**, **Event RSVP**, **Waiver granted**, **Waiver request
approved** or **Historical Data Import**). Past meetings appear here once they
are [confirmed](#confirming-past-meetings-before-an-election-2026-12-28). Records made before 2026-11-13 have
no check-in time or recorder.

Excused meetings and meetings during a leave of absence are not counted
against a member, and meetings before a member joined are left out.
_(2026-12-23)_ [Restricted meetings](./04-events-meetings.md#restricted-events-who-can-see-an-event-2026-12-20),
such as a board meeting, are left out for everyone, here and in the voter rules.

- **Joined** means the start of the member's current period of membership:
  a member who left and rejoined is counted from the rejoining.
- **Excused** is a meeting with a waiver. A member who answered an event's
  RSVP as not going, with no waiver, shows **Absent**.
- **A waiver on a meeting the member attended** counts it as **Attended**.
- **Not applicable** under **Attended** means no meeting in the period counts
  for that member.

_(2026-11-13)_ The **Voting** column on **Minutes → Attendance**, and its two
voting tiles, now judge each member by the **Regular business meeting** rules
in Election Settings, the same check the ballot send uses. Those rules count
their own meetings, whatever period that page shows. Before, the column read
the membership tier's attendance look-back and could disagree with the
ballots once the voter rules were edited.

### Confirming past meetings before an election _(2026-12-28)_

> **Do this before your next election.** A past meeting counts toward voting
> only after someone confirms who was there. Leave it undone and your
> attendance rules judge members on fewer meetings than your department held,
> or on none, in which case a percentage rule passes everyone.

**Who can do this:** roles that can manage meetings, such as the Secretary.
You may confirm meetings you attended yourself; the audit log records that you
did.

**Where to find it:** **Governance → Elections → Meeting Attendance**, then
**Past meetings**. While any are waiting, a yellow notice on the Elections
list, on Meeting Attendance and on each election that has not closed says how
many, with a **Confirm past meetings** link.

**What is on the list:** meetings the
[Historical Data Import](./16-integrations.md#historical-data-import) worked
out from old hours, and past meetings you add. Meetings you hold in The
Logbook are not on it. They count without this step.

**Before you start,** have the minutes of each meeting ready.

1. Select **Check attendance** on a meeting. Members the import found are
   already ticked.
2. Copy the names of those present from the minutes, paste them into
   **Members present**, and select **Tick these names**. Put one name on each
   line, or separate them with commas.
3. Settle any **Names to check**. The app ticks a name only when it is
   certain. For the rest, select the right member, or **Skip**.
4. Read **Ticked, but not in the names you pasted**, if it appears. The import
   found these members and the minutes do not name them. Untick anyone who was
   not there.
5. If the minutes excuse someone, select **Excuse** beside their name and give
   the reason. An excused meeting does not count against the member. You
   cannot excuse yourself; another officer must. The President can.
6. Select **Confirm and next**. Everyone not ticked or excused is recorded
   absent.

When the import already agrees with the minutes, step 6 is all there is to do.

- **A meeting is missing:** select **Add a past meeting** and enter its date.
  It opens ready for you to paste the names.
- **It was not a meeting:** select **Not a meeting**. It never counts, and it
  stays under the **Not a meeting** filter, where **Restore** puts it back.
- **You find a mistake later:** open the meeting under **Confirmed**, select
  **Reopen to correct it** and give a reason. It stops counting until you
  confirm it again. If the meeting itself is approved, reopen it on the
  Minutes page instead.
- **Approving a meeting or its minutes does not confirm it.** The minutes keep
  their own list of who was there, so compare it here and confirm.
- **An election linked to one of these meetings** cannot copy its attendance
  as check-ins until the meeting is confirmed.
- **Joined after this meeting** lists members whose membership began later.
  They are left off the record unless you tick them. If the minutes name one,
  their join date may be wrong.
- **An election with meetings still waiting is not blocked.** Voter rules use
  the confirmed meetings only, and the notice stays up.

### How to Link an Election to a Meeting

1. When creating the election, choose it under **Linked Meeting**.
2. Or link one later from the election's page with **Link a meeting**.
   _(2026-11-19)_ Its list offers the next 100 upcoming events, the same as
   the create dialog. Before, it showed only the next ten of any type, which
   were often all trainings, so a business meeting a few weeks out could not
   be picked.

> **Tip.** For an annual business meeting: create the meeting first, take
> attendance with the QR check-in, then open the election. Checked-in members
> can vote on items that require attendance. Check in latecomers **before**
> opening, because the voter list freezes at opening.

---

## Prospective Member Election Packages

When an applicant reaches the **Election Vote** stage of the prospective-member
pipeline, an **election package** is created automatically. It contains:

- the applicant's details (name, email, phone, address, documents);
- the coordinator's notes;
- a supporting statement, shown to voters;
- a summary of their stage history.

### Workflow

1. The applicant reaches the Election Vote stage, and the package is created.
2. The coordinator reviews it and marks it **Ready for Ballot**.
3. The secretary adds the applicant to an election as a ballot item.
4. Members vote to approve or deny.
5. The result goes back to the pipeline as elected or not elected.

**The item carries the stage's winning rule** _(2026-12-16)_. When the
package is added to an election, its ballot item takes the **Victory
Condition** set on the pipeline's **Election Vote** stage: **Most Votes**,
**Majority (>50%)**, **Two-thirds (exactly 2/3)**, or **Supermajority** with
its **Required Percentage** (67 if none was typed). A stage with no rule set leaves the item
on the election's own rule. The stage's **Voting Method** is not copied, because a
membership item is always one Approve or Deny per voter. Before, every
membership item used the election's rule, so a stage set to two-thirds could
pass an applicant on a plurality. A tied membership vote fails: see
[Tie Handling](#tie-handling).

![The ballot preview's membership approval item: the applicant named in the title, the coordinator's supporting statement, and the Approve and Deny options](./images/14-23-membership-ballot-item.png)

**Preview Ballot** shows the item as a voter will see it: Approve, Deny, and
**Abstain (Do not vote on this item)**, which every approval item has. The
choices in the preview do nothing; it is a picture of the ballot.

See [Membership Management > Prospective Members](./01-membership.md#prospective-members-pipeline)
for the full pipeline.

---

## Realistic Example: Annual Officer Election

### Background

**Oakville Fire Department** holds its annual officer election at the December
business meeting. Secretary **Sarah Kim** runs it.

### Part 1: Setup (December 1)

Sarah creates the election:

- **Title:** "2026 Annual Officer Election"
- **Linked Meeting:** the December 15 business meeting
- **Start and end:** December 15, meeting night (same-day vote)
- **Positions:** Fire Chief, Assistant Chief, Secretary
- **How is the Winner Determined?:** Majority Required (>50%)
- **Anonymous Voting:** on
- **Allow Write-in Candidates:** on
- **Enable Automatic Runoffs:** on, Top Two

She adds the candidates:

- **Fire Chief**: Lt. Morrison, Capt. Davis
- **Assistant Chief**: Lt. Hernandez, FF Brooks, FF Kim
- **Secretary**: FF Nguyen (unopposed)

Each race requires meeting attendance.

### Part 2: Meeting Night (December 15)

1. Members arrive and check in with the QR code. 38 of 42 members are present.
2. Sarah selects **Import Attendees from Meeting**, then **Open Election**,
   then **Send Ballot Emails**:
   - 38 ballots go to members who are present.
   - 4 are skipped, because they are not checked in and hold no proxy.
3. Members vote on their phones from the ballot link in their email.

### Part 3: Results

After 30 minutes, Sarah closes the election:

| Position        | Candidate          | Votes    | Result      |
| --------------- | ------------------ | -------- | ----------- |
| Fire Chief      | Lt. Morrison       | 22 (58%) | **Elected** |
| Fire Chief      | Capt. Davis        | 16 (42%) | Not elected |
| Assistant Chief | Lt. Hernandez      | 14 (37%) | → Runoff    |
| Assistant Chief | FF Brooks          | 13 (34%) | → Runoff    |
| Assistant Chief | FF Kim             | 11 (29%) | Eliminated  |
| Secretary       | FF Nguyen          | 36 (95%) | **Elected** |
| Secretary       | Write-in: FF Walsh | 2 (5%)   | Not elected |

- **Fire Chief:** Lt. Morrison wins with a majority (58%).
- **Assistant Chief:** nobody reached a majority, so a runoff between Lt.
  Hernandez and FF Brooks is created. Sarah opens it at once. After a second
  vote, Lt. Hernandez wins 21 to 17.
- **Secretary:** FF Nguyen wins with 95%.

The results report is emailed to Sarah, as the election's creator, and to the
department's leadership when the election closes. **Send Me a Copy** on
the Results & Publishing panel sends it again, to whoever presses it. She
forwards it to the department herself.

---

## Troubleshooting

| Problem                                                  | What to do                                                                                                                                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elections is not in the menu                             | An administrator must turn it on under **Organization Settings → Modules → Additional Modules**. Look under **Governance**                                                                                        |
| A member did not get a ballot email                      | Check the banner for skipped members. Check their email address. Select **Resend Ballot Emails**                                                                                                                  |
| The ballot link goes to the wrong site                   | Ask your administrator to check the web address The Logbook uses for links, then resend the ballots                                                                                                               |
| A voter's link has expired                               | Links expire at the election's end, or after 30 days. Resend the ballots                                                                                                                                          |
| A voter is told they may not vote on an item             | Check the **Eligibility** section. If they should vote, add an override and resend their ballot; the new link includes the change                                                                                 |
| The election was closed by mistake                       | Select **Roll Back** and give a reason (leadership is told). An anonymous election that already has votes cannot be reopened; create a new one                                                                    |
| A candidate wants to withdraw                            | Remove them if nobody has voted for them. Once there are votes, they cannot be removed or renamed                                                                                                                 |
| A proxy holder cannot vote for the other member          | Check the authorization exists on **Proxy Voting** and the election is open. Then use **Voting for** on **Cast Vote**                                                                                             |
| Results do not show after closing                        | Reload the page. Another officer may have rolled the election back to open                                                                                                                                        |
| The vote count does not match attendance                 | Check for proxy votes and overrides (members not on the attendance list)                                                                                                                                          |
| **Run Check** shows a problem                            | Open the **Integrity & Audit** section, and contact your system administrator                                                                                                                                     |
| No runoff was created                                    | Check **Enable Automatic Runoffs** was on and the winning rule was right                                                                                                                                          |
| A paper batch does not change the results                | It is probably **Pending**. It needs the set number of other officers to select **Attest Count**                                                                                                                  |
| **Attest Count** is missing or refused                   | The recorder cannot confirm their own batch, each officer confirms once, and it works only while voting is open                                                                                                   |
| A paper tally is refused as too high                     | Recount. If it is right (for example, overrides let in extra voters), tick **The tally is correct — override the eligible-voter count check**                                                                     |
| There is no way to nominate                              | Check the **Nomination phase** feature is on, and that nominations are open                                                                                                                                       |
| A nominated member is not on the ballot                  | They must **accept** first. Check the **Candidates** section for pending nominations                                                                                                                              |
| **Remind Non-Voters** is missing or refused              | It shows only after ballots are emailed, needs the **Non-voter reminders** feature, and works once an hour                                                                                                        |
| The election did not open at its start time              | **Open Automatically at Start Time** must be ticked and **Scheduled opening** on. It can take up to 15 minutes. A draft with problems (for example, no accepted candidates) is skipped and tried again            |
| A member became active during voting but cannot vote     | The voter list froze at opening. Add an override                                                                                                                                                                  |
| A tie shows with no winner                               | Expected for any tie rule except co-winners. Follow your bylaws                                                                                                                                                   |
| Write-in spellings split the vote                        | Use **Merge Write-Ins** before certifying                                                                                                                                                                         |
| The Nominations section says it couldn't load            | Select **Try again**. If only the member list failed, you can still nominate yourself and answer your own nominations                                                                                             |
| You need a quorum                                        | Set **Quorum** under **Election Settings → Defaults** before you create the election. The create form has no quorum box of its own                                                                                |
| A member is held back by a waiting period they served    | Their date may be a best guess from the upgrade. On their profile, under **Voting eligibility**, set **Count the wait from** or tick **Waive the waiting period**, give a **Reason** and select **Save override** |
| **Past meetings are not confirmed** shows on an election | Imported meetings do not count toward voting yet. Follow [Confirming past meetings](#confirming-past-meetings-before-an-election-2026-12-28)                                                                      |
| A Senior member gets no Regular ballot                   | Set the tier's **Counts as** under **Members Admin → Settings → Membership Tiers**. Check the member's class is operational too                                                                                   |

---

## If You Learned an Older Version

If you are following older notes or an SOP, these things have moved or work
differently.

- **Elections is under Governance.** It is **Governance → Elections**, not
  under Events & Meetings.
- **There is no Election Type field** on the create form.
- **An election's tabs are sections with their own addresses**
  (2026-11-15). The tab bar is now a row of section links in a header card,
  starting with **Overview**. **Open Election**, **Close Nominations**,
  **Close Election** and **Certified Results (PDF)** moved from the Overview's
  controls to the top of the page, beside the status badge. **Forensics &
  Integrity** is now the **Integrity & Audit** section, and a closed election
  opens on its Overview rather than jumping to Results. The arrow keys no
  longer move between sections.
- **Election Settings and Meeting Attendance are links in a row** (2026-11-15)
  under the Elections title, not a gear button and a button in the list's
  header.
- **On a phone, an officer's Overview is a meeting-night dashboard**
  (2026-11-16). Select **More**, then **Details and all controls**, for the
  full Overview.
- **Election Settings has a Defaults section again** (2026-10-29). It sets
  where the create form starts; it was removed for a while because nothing
  read it.
- **There is no Publish Results or Hide Results switch.** Closing releases the
  results.
- **The details card reads One choice per voter** where it once read Simple
  Majority, and has a **Winner** row.
- **Nothing is pre-selected on a ballot.** Older emailed ballots chose Abstain
  for you; now every item needs an answer or an explicit Abstain.
- **Scheduled opening emails the ballots.** It once opened voting without
  sending them.
- **Closing nominations freezes the slate**, and officers can accept a
  nomination on a nominee's behalf.
- **Overrides pick a member from a list.** They once asked for a user ID.
- **Election Settings has a Voter Eligibility section** (2026-10-29). It
  sets the default attendance rule, waiting periods, check-in and voter group
  for new items, and who votes for each position. Elections created before it
  carry no election-wide rules.
- **Who may vote is set in one place** (2026-11-13). Voter rules are a row per
  member type in Election Settings, for four kinds of vote. A tier's **Can
  vote in elections** and attendance threshold are no longer edited on the
  tier. **Held at** on the create form is now **Kind of vote**.
- **A department's own tier can count as a built-in status** (2026-10-29).
  A tier with no **Counts as** matches no item limited to regular or life
  members. The Senior tier a new department starts with counts as Regular
  (2026-12-26).
- **Life members get Regular ballots, and administrative members do not.**
  When standing became a class plus a status, a life member started
  qualifying for Regular items, and an administrative member with regular
  status stopped qualifying for Regular, Life and Operational items.
- **Proxies on anonymous elections need the member's agreement.** A proxy
  authorized on an anonymous election before that rule is refused at the
  ballot. Revoke it and authorize it again with the box ticked.
- **The proxy limit is enforced.** **Max Proxies Per Person** was once shown
  but not checked.
- **Elections saved with an empty specific-voter list** before that list
  meant "everyone" may still refuse in-app votes until someone saves the
  election again.
- **On older anonymous elections**, the audit log may still name in-app voters
  beside their vote.
- **Minutes say "Votes cast", not "Ballots cast"** _(2026-11-14)_. The figure
  counts one vote per race a ballot marked, so in a multi-race election it was
  never the number of ballots. The minutes PDF, the generated minutes document
  and the filed-result panel now say **Votes cast**, as the certified results
  PDF already did. Older minutes still read "Ballots cast".
- **The election emails can be reworded** _(2026-11-14)_. **Nominations
  Open**, **You've Been Nominated**, **Nomination Accepted for You**, **Proxy
  Authorized** and **Pre-Meeting Package** are templates under
  **Communications → Email Templates → Elections & Voting**. See
  [Email Templates](./08-admin-reports.md#email-templates).
- **A tied motion fails** _(2026-12-16)_. Under **Declare all tied candidates
  winners**, a tied Approve or Deny item once marked both answers winners and
  read **Motion passed**. See [Tie Handling](#tie-handling).
- **A ranked-choice race cannot carry its own winning rule** _(2026-12-16)_,
  nor inherit a two-thirds, supermajority or threshold rule from the
  election _(2026-12-20)_: applying a ranked template to such a draft is
  refused instead of leaving a bar the count ignores. And a paper stack for an approval or multi-seat race decided by a share of
  ballots needs **Physical ballots in this stack**.
- **A membership vote follows its pipeline stage's rule** _(2026-12-16)_. The
  item added from an applicant's package now carries the **Victory Condition**
  set on the **Election Vote** stage. Before, it fell back to the election's
  rule. See [Prospective Member Election Packages](#prospective-member-election-packages).

---

**Previous:** [Medical Screening](./13-medical-screening.md) | **Next:** [Prospective Members Pipeline](./15-prospective-members.md)
