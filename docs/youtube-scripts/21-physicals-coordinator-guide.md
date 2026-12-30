# Script 21: The Physicals Coordinator's Guide — Getting Everyone Seen, and Keeping It Private

**Video Type:** Role-Based Guide (Medium-Form series)
**Estimated Length:** 15–18 minutes across 12 episodes
**Target Audience:** Physicals coordinators, medical officers, health and safety officers, and whoever books the department's physicals
**Roles Covered:** physicals coordinator, plus what the chief, scheduling, the treasurer, members and applicants see of the same work
**Chapters:** 12 (each designed as a standalone video with its own clock starting at 0:00)

> **Companion material:** Training guide 13 (Medical Screening) is the written version
> of every episode. The seat settings in Episode 4 are in Training guide 3
> (Scheduling), and the Screening costs report in Episode 11 is in Training guide 11
> (Finance).

> **How the series is split.** Episodes 1–2 are the job and who can see what. Episodes
> 3–5 set it up. Episodes 6–10 are the work itself. Episode 11 is the money, and
> Episode 12 is the routine. A coordinator taking over a department that is already
> running should watch 1 and 2, then skip to 6.

> **What the app calls this person.** **Physicals Coordinator** is a built-in
> position (added 2026-12-21, migration `5d1a7c93e0b4`), and the only one besides the IT
> Manager that can open Medical Screening. The app's own messages say "your medical
> officer". Episode 2 gives somebody the position.

> **Filming notes for every episode.**
>
> - Sign in as a member holding the built-in **Physicals Coordinator** position, which has
>   `medical_screening.view`, `medical_screening.view_details` and
>   `medical_screening.manage`, unless the shot names somebody else. Medical Screening
>   is an optional module, so the demo department needs it enabled.
> - **Every name, clinic, date and result is invented.** Never film a real
>   department's screening records, and never show a diagnosis, a medication or a
>   reading, even an invented one.
> - The timings are estimated from the narration at about 150 words a minute.
>   Re-time from the recorded audio.

| Episode | Title                                                             | Length |
| ------- | ----------------------------------------------------------------- | ------ |
| 1       | Physicals Coordinator: Your Job in Medical Screening              | 1:20   |
| 2       | Physicals Coordinator: Who Can See the Results                    | 2:15   |
| 3       | Physicals Coordinator: Set Up What Your Department Requires       | 2:05   |
| 4       | Physicals Coordinator: Decide Who's Cleared for Duty              | 1:35   |
| 5       | Physicals Coordinator: Write the Page That Answers the Phone      | 1:20   |
| 6       | Physicals Coordinator: Let Members Book Their Own                 | 1:30   |
| 7       | Physicals Coordinator: Book a Physical and Let the Reminders Work | 1:20   |
| 8       | Physicals Coordinator: Record the Result                          | 1:35   |
| 9       | Physicals Coordinator: Find Out Who's Behind                      | 1:30   |
| 10      | Physicals Coordinator: Physicals for New Applicants               | 1:15   |
| 11      | Physicals Coordinator: What Physicals Cost                        | 1:15   |
| 12      | Physicals Coordinator: Your Weekly, Monthly and Yearly Routine    | 1:25   |

---

## EPISODE 1: Physicals Coordinator: Your Job in Medical Screening (0:00 – 1:20)

### HOOK (0:00 – 0:20)

**[SCREEN: A desk with a folder of clinic letters and a wall calendar with names crossed out. No readable names.]**

> "You're the one who gets everybody to the doctor. You book the physicals, you chase the late ones, and you know things about people that nobody else in the building should. The Logbook can help with all three. Here's where your job lives."

### FOUR TABS (0:20 – 0:55)

**[SCREEN: Administration → Members → Medical Screening. Highlight the four tabs, left to right.]**

> "Open Administration, then Members, then Medical Screening. There are four tabs. Requirements is what your department asks for, and how often. Records is each person's visits. Compliance shows who's up to date and who isn't. And Info Page is where you write the directions every member reads."

**[SCREEN: The amber line above the tabs: "3 screenings expiring in the next 30 days".]**

> "If anything runs out in the next thirty days, an amber line at the top tells you how many. On a busy morning, that might be the only thing you need to read."

### WHAT THE JOB IS (0:55 – 1:20)

**[SCREEN: A member's Physicals page: Your physicals, then the clinic, forms and questions.]**

> "Your members don't see any of those tabs. They get one page of their own, called Physicals. It says what they need, when it's due, and where to go."

> "One thing to be clear about. You're not the doctor. The doctor decides who's fit. You keep the record straight, and you keep it private."

**[CALLOUT: "The doctor decides. You keep the record, and keep it private."]**

> "Private comes first, so that's the next video."

**[PRODUCTION NOTE — 2026-12-21. Medical Screening is an opt-in module, turned on
under Organization Settings → Modules → Additional Modules. While it is off, neither
the four tabs nor the members' Physicals page is in the menu.]**

---

## EPISODE 2: Physicals Coordinator: Who Can See the Results (0:00 – 2:15)

### THE HOOK (0:00 – 0:10)

**[SCREEN: A Records row that reads Physical Exam, Passed, with a member's name.]**

> "Before anybody hands you a medical form, they'll want to know one thing. Who's going to see this? You should be able to answer without guessing."

### WHO SEES THEM ON DAY ONE (0:10 – 0:40)

**[SCREEN: Role Management, the Chief position open, scrolled to the three medical screening permissions, unticked.]**

> "When a department first sets up The Logbook, only two positions can open Medical Screening. One is the IT manager, because that position can open everything. The other is yours, the physicals coordinator. The chief can't. The safety officer can't. If your department wants them to, it has to choose that."

**[SCREEN: Signed in as the chief: First Annual Approvals, with one new member on it.]**

> "The chief does get one small page, called First Annual Approvals. It lists names and dates, for new members whose first yearly physical would come late. It has no results on it."

### THREE PERMISSIONS (0:40 – 1:25)

**[SCREEN: Role Management, the Physicals Coordinator position open, scrolled to Compliance. Highlight medical_screening.view, medical_screening.view_details and medical_screening.manage in turn, all ticked.]**

> "Nobody holds the position until it's given to them, so ask your IT manager to assign it to you. It comes with three permissions, and it helps to know what each one does."

> "View shows who's due, the dates, and whether they passed. View details adds the provider, the result summary and the notes. Manage lets you add and change things, and it can read those details too."

**[CALLOUT: "View = status. Details = what the doctor wrote. Manage = your job."]**

> "If a scheduling officer only needs to know who's cleared, give them view, and stop there."

> "Anyone with even one of these has to sign in with a second step, like a code from their phone. If you haven't set that up, do it today."

### WHAT EVERYONE ELSE SEES (1:25 – 2:00)

**[SCREEN: Info Page tab, "What members see about their own screenings", the three choices.]**

> "No member ever sees anybody else's screenings. What they see of their own is up to your department. On the Info Page tab, you can show just whether they're cleared, or their requirements and due dates, or their full record. Requirements and due dates is where it starts."

> "Whichever you choose, a member can still download their own data, and their screening records are in it. So write every note as if they'll read it, because they can."

### IT'S WRITTEN DOWN (2:00 – 2:15)

**[SCREEN: The Audit Log, a row for screening records viewed.]**

> "And every time someone opens these records, The Logbook writes down who looked, and when. That includes you. So look when you need to, and not because you're curious."

**[CALLOUT: "Every look is logged"]**

**[PRODUCTION NOTE — 2026-12-21. Checked in `core/permissions.py`: only the seeded
Physicals Coordinator holds the `medical_screening` permissions; the IT Manager reaches
them through `*`, and no rank carries them. Whoever assigns the position must hold these
permissions themselves, or the save is refused, which is why this is the IT manager's
job. The three permissions make
two-step sign-in mandatory, with a grace period of 14 days by default. "Download my
data" is under My Account → Privacy and carries the provider, result and notes whatever
the member-view setting says. Short 8CL shows the three member views in full, so
this episode names them and moves on.]**

---

## EPISODE 3: Physicals Coordinator: Set Up What Your Department Requires (0:00 – 2:05)

### START FROM A STANDARD (0:00 – 0:30)

**[SCREEN: Requirements tab, empty: "No screening requirements yet." Tap Start from a standard.]**

> "Nothing gets tracked until you say what's required. If your department follows N F P A fifteen eighty-two, you don't have to start from a blank page. On the Requirements tab, choose Start from a standard."

**[SCREEN: The window's component list. Tick Physical examination and Hearing (audiometry), leave Chest X-ray. Add 2 requirements.]**

> "You'll see the parts of the yearly medical exam. Tick the ones your department uses, and add them. It's a summary, not the standard itself, so check each one with your physician and the edition you follow."

### ADD YOUR OWN (0:30 – 0:55)

**[SCREEN: Add Requirement. Name "Annual Physical", Screening Type Physical Exam, Frequency 12.]**

> "Or build your own. Choose Add Requirement. Name it the way your members say it. Pick the type, then how often. Twelve months is already filled in. For something people only do once, tick One-time requirement."

**[CALLOUT: "One appointment at your clinic? One requirement might be enough."]**

> "Keep the list short. If your clinic does everything in one visit, one requirement called Annual Physical is easier to keep up with than thirteen."

### WHEN IT'S DUE (0:55 – 1:20)

**[SCREEN: When it is due. Choose Same date or month for all, then June, with Day on Last day. Then End of their birth month.]**

> "Next, when it's due. You can count from each person's last visit. You can give everyone the same date, or the same month, like the end of June."

> "Or make it the end of their birth month. If someone has no birthday on file, the Compliance tab tells you, and you can add it there."

### WHO IT APPLIES TO (1:20 – 1:45)

**[SCREEN: Applies to Positions. Choose Firefighter from the list, then EMT.]**

> "Applies to Positions decides who's on the hook. Leave it empty, and it's everybody, including the member who only does the books. Choose positions from the list, and only people who hold one of them are counted. The list is your own department's positions. If you rename one later, the requirement still follows the people who hold it."

### THE GRACE PERIOD (1:45 – 2:05)

**[SCREEN: Grace Period (days past expiration), reading 30. Then the same field on a requirement from the standard, reading 0.]**

> "Last, the grace period. That's how many days someone still counts as current after their due date. One you type yourself starts at thirty days. One from the standard starts at zero. Pick a number your chief and your physician agree on, and make it the same for everyone."

**[CALLOUT: "Your own: 30 days. From the standard: 0."]**

**[PRODUCTION NOTE — 2026-12-30. The form has a new optional box, **Hard limit (months
since last clearance)**. The recording says "Last, the grace period", which is no longer
the last date rule. At the next recording add: "If your state says a physical is dead
after so many months, no matter what, put that number in Hard limit. Otherwise leave it
blank."]**

**[PRODUCTION NOTE — 2026-12-21. Short 8DB walks the standards window tick by tick. The standard's requirements
start as counted from the last visit too. Prospects hold no positions and are always graded.
Turning a requirement off (untick Active) keeps it; deleting it unlinks its records.
Required for duty is Episode 4 and the Cost section is Episode 11; do not linger on
either.]**

---

## EPISODE 4: Physicals Coordinator: Decide Who's Cleared for Duty (0:00 – 1:35)

### NOT EVERYTHING COUNTS (0:00 – 0:20)

**[SCREEN: Two requirements in the list, Annual Physical and Hearing. Neither has a red badge.]**

> "A member is a week late on a hearing test. Should that keep them off the engine? Maybe, maybe not. That's not a decision for you to make alone, and it's not one for the software to make either. Get your chief and your physician to answer it first."

### MARK THE ONES THAT DO (0:20 – 0:45)

**[SCREEN: Edit Annual Physical, tick Required for duty, Save Changes. The red Required for duty badge appears.]**

> "Then write their answer down. Edit the requirement, and tick Required for duty. Now a member is cleared only when every requirement marked that way, and that applies to them, is met. Someone still in their grace period is cleared."

> "The ones you leave unmarked still get tracked, and still get reminders. They just don't decide who rides."

**[CALLOUT: "Nothing marked? Then nobody is being checked."]**

### THE SCHEDULE (0:45 – 1:15)

**[SCREEN: Scheduling Settings → General → Medical clearance. Enforcement set to Warn, two seats ticked.]**

> "Marking it doesn't keep anyone out of a seat. That part belongs to whoever runs scheduling. In their settings, they choose which seats need clearance, and whether to warn or to block. Either way, The Logbook checks for the day of the shift, not for today."

**[SCREEN: Open Shifts, signed in as a member who isn't cleared. Block is on and only marked seats are open: "No open shifts available".]**

> "If they choose to block, a member who isn't cleared isn't offered those seats. The screen doesn't say it's medical. They may come and ask you why, so be ready for a quiet conversation."

### THE MORNING EMAIL (1:15 – 1:35)

**[SCREEN: The Medical Clearance Digest email: three names, each with a shift date and a seat.]**

> "Clearance can also run out after someone's already on the schedule. The Logbook doesn't take them off. What it does is email you in the morning, with anyone in those seats over the next two weeks who won't be cleared by their shift. Call them first. Then talk to scheduling."

**[CALLOUT: "It won't take anyone off a shift. It tells you, so you can."]**

**[PRODUCTION NOTE — 2026-12-21. The digest goes to everyone who can view medical
screening, and only when seats are marked and enforcement is Warn or Block. Under Warn
nothing is hidden and nobody is stopped. Under Block
a scheduling manager can still seat somebody with a written reason, kept in the audit
log. Shorts 8CJ, 8CE and 8CQ show these three screens closely. A Waived record counts as
met, so a waiver clears a member for duty too: Episode 8 says so.]**

---

## EPISODE 5: Physicals Coordinator: Write the Page That Answers the Phone (0:00 – 1:20)

### THE HOOK (0:00 – 0:15)

**[SCREEN: A phone with five texts: "where is it again?", "do I need to fast?", "is there a form?"]**

> "Where is it? Do I need to fast? Is there a form? You answer the same questions every year, one text at a time. Write it down once, and let the page do it."

### WHERE AND HOW (0:15 – 0:45)

**[SCREEN: Info Page tab. Where physicals take place: Office name, Address, Phone, Hours.]**

> "Open the Info Page tab. Start with the office: the name, the address, the phone and the hours. Do this before you book anybody, because it goes into the emails too."

**[SCREEN: Instructions: How to schedule, and What to bring and how to prepare, with a bulleted list.]**

> "Then the instructions. How do they schedule? What do they bring? Be specific. Bring your license. Bring your glasses. Ask the clinic whether to fast. Short lists are easier to read on a phone."

### QUESTIONS AND FORMS (0:45 – 1:05)

**[SCREEN: Frequently asked questions → Add question. Type a question and its answer.]**

> "Under Frequently asked questions, add the ones you're tired of answering."

**[SCREEN: Forms → Open Documents → the Medical Screening folder, with two blank PDFs.]**

> "Forms live in Documents, in a folder called Medical Screening. Put the blank ones there, and they show up on the page. Blank ones only. Your members can open that folder, so a filled-out form never goes in it."

**[CALLOUT: "Blank forms only. Never a completed one."]**

### SAVE AND CHECK (1:05 – 1:20)

**[SCREEN: Save page. "Information page saved". Then View as a member.]**

> "Choose Save page. Then choose View as a member, and read it the way a new recruit would. If you'd still have to call somebody, it isn't finished."

**[PRODUCTION NOTE — 2026-12-21. Uploading to the folder needs the Documents manage
permission, which the coordinator's position does not get from the three medical ones:
either add it or have the secretary upload. The page also holds Credit physicals to,
which is Short 8DL. Use an invented clinic with a 555 number.]**

---

## EPISODE 6: Physicals Coordinator: Let Members Book Their Own (0:00 – 1:30)

### LESS WORK FOR YOU (0:00 – 0:25)

**[SCREEN: A member's phone, Physicals page, Your physicals: Annual Physical, "Due by" a date, Set date and Mark done.]**

> "You don't have to type in every appointment. Unless your department shows members only whether they're cleared, they can do part of this themselves."

> "On their Physicals page, a member taps Set date when they've booked with the clinic, and Mark done when they've been. They still have to call the clinic. This doesn't do that for them."

### WHAT COMES BACK TO YOU (0:25 – 0:50)

**[SCREEN: Records tab: a Waiting on the Doctor record with the amber Self-recorded badge.]**

> "When a member marks one done, it waits on the doctor, just like one you enter. If they went on time, they stay compliant. It shows up on your Records tab with an amber badge that says Self-recorded. You won't get an email about it, so make a habit of looking."

**[CALLOUT: "Amber badge = nobody has checked this yet"]**

> "It doesn't clear them for duty. Not until someone who manages screenings checks it."

### CHECK IT, THEN SAVE IT (0:50 – 1:10)

**[SCREEN: Edit the record. Set Status to Passed, confirm Completed Date and Expiration Date. Save Changes. The badge is gone.]**

> "So get the paperwork from the clinic. Then edit the record. Fix the date if it's wrong, set the status to what the clinic said, and save. The badge goes away, and now it counts for duty. Don't save it just to clear the badge. Your save is the check."

### YOUR OWN PHYSICAL (1:10 – 1:30)

**[SCREEN: The coordinator's own record, with the Self-recorded badge. Cut to a second officer opening and saving it.]**

> "The same goes for you. If you record your own physical, it gets the badge too, and it won't clear you. You need a second person with the manage permission. Pick a backup now. They can cover for you when you're on vacation, and they can check yours."

**[CALLOUT: "You can't clear yourself. Have a backup."]**

**[PRODUCTION NOTE — 2026-12-21. Under Determination only, members have no Set date or
Mark done, and the coordinator books and records everything. The badge follows whoever
last saved the record's status, so any save by another manager clears it, which is why
the narration says not to save without the paperwork. Short 8CF is the member's side.]**

---

## EPISODE 7: Physicals Coordinator: Book a Physical and Let the Reminders Work (0:00 – 1:20)

### ADD THE APPOINTMENT (0:00 – 0:25)

**[SCREEN: Records → Add Record. Record is for: Member, and pick one. Linked Requirement: Annual Physical.]**

> "The clinic gave you a block of appointments, and you're filling them. On the Records tab, choose Add Record. Pick the member."

> "Now the step that matters most. Under Linked Requirement, choose Annual Physical. If you skip this, the visit counts toward nothing, and that member will look overdue all year."

**[CALLOUT: "No linked requirement? It counts for nothing."]**

**[SCREEN: Status stays Scheduled. Scheduled Date, then Appointment time 9:30 AM.]**

> "Leave the status on Scheduled. Enter the date, and the appointment time."

### THE EMAIL THEY GET (0:25 – 0:45)

**[SCREEN: "Email the member a confirmation" ticked. Add Record. Cut to the email on a phone, with its calendar attachment.]**

> "Leave the email box ticked, and save. The member gets a confirmation with the date, the time, the office, and an invite for their calendar. The invite just says Medical appointment, because families share calendars."

> "If they booked it themselves and already know, clear the box."

### THE REMINDERS (0:45 – 1:20)

**[SCREEN: The day-before email: "Reminder: your appointment is tomorrow".]**

> "They get a reminder the day before, too. And if they have to move it, change the date on the same record. A new confirmation goes out by itself."

**[SCREEN: The Medical Screening Due Reminder email: "A medical screening is due soon".]**

> "Long before any of that, The Logbook emails members when something's coming due: ninety days out, then sixty, thirty and seven. So by the time you call, it isn't news."

**[CALLOUT: "90, 60, 30 and 7 days before it's due"]**

> "None of it is guaranteed. An address can be wrong, and members can turn these emails off. If someone's quiet, pick up the phone."

**[PRODUCTION NOTE — 2026-12-21. Reminders go out between 6 a.m. and noon on the
department's clock. An appointment booked for tomorrow is reminded on the day instead,
since its confirmation has just gone. The choice that turns these off is Training and
certification reminders, unless the department has made it required. Shorts 8EC, 8EG and
8FE show the emails.]**

---

## EPISODE 8: Physicals Coordinator: Record the Result (0:00 – 1:35)

### OPEN THE SAME RECORD (0:00 – 0:10)

**[SCREEN: Records tab. The pencil on a Scheduled record from yesterday.]**

> "The clinic's letter came back. Don't add a new record. Find the appointment you already booked, and edit it."

### PASSED (0:10 – 0:25)

**[SCREEN: Status Passed. Completed Date. Expiration Date fills in a year later, with its hint.]**

> "Set the status to Passed, and enter the date they were seen. The expiration date fills itself in from the requirement. If the doctor gave a shorter date, use the doctor's."

### WRITE LESS (0:25 – 0:45)

**[SCREEN: Result Summary: "Cleared for full duty." Notes left empty.]**

> "Then the result summary. Write as little as you can. Cleared for full duty is plenty. You don't need the blood pressure, the medication, or the reason. If it isn't in here, it can't be seen by the wrong person."

**[CALLOUT: "Record the outcome, not the diagnosis"]**

### WHEN IT ISN'T A PASS (0:45 – 1:15)

**[SCREEN: Another record, Status Failed. Then that member's panel on the Compliance tab: "Failed — not cleared".]**

> "If the doctor says no, set it to Failed, with the date they were seen. That wins over last year's pass, right away. And The Logbook won't tell the member. You should, in person, and in private. And it won't take them off shifts they already have, so let scheduling know they're unavailable. You don't have to say why."

**[SCREEN: Status Waiting on the Doctor, with the visit's Completed Date.]**

> "They've been, but the doctor hasn't answered? Use Waiting on the Doctor, with the date of the visit. If they went on time, they stay compliant while you wait. After thirty days, you'll get an email reminding you to call."

### WAIVED IS NOT A SHORTCUT (1:15 – 1:35)

**[SCREEN: Status Waived, with a Completed Date and an Expiration Date set three months out and a note: "Approved by the chief, 12/4".]**

> "Waived means this person doesn't have to do it. It counts the same as a pass, and that includes clearing them for duty. So it takes a real decision from someone with the authority to make it. Put down who approved it and when, and always give it an end date."

**[CALLOUT: "A waiver clears someone for duty. Give it an end date."]**

**[PRODUCTION NOTE — 2026-12-30. "They stay compliant while you wait" is true unless
the requirement has a **Hard limit**, which ends it anyway. A record that is Waiting on
the Doctor or Failed also has **Follow-up needed from the member** and a due date. At
the next recording add: "If the doctor needs something from them, write it under
Follow-up needed. They'll see it on their Physicals page, and get an email that doesn't
say what it is." Saving a follow-up is the one time a save on this form emails the
member; a result still does not.]**

**[PRODUCTION NOTE — 2026-12-21. No email or notice goes out when a result is saved. A
Failed result fills in no expiration date. Give a Failed or a Waived record a Completed Date:
without one it ranks as the oldest, and an earlier dated result still decides. The next year's visit is a new record, not an
edit of this one, or the history is lost. All names, clinics and results are invented;
never film a real clinic letter.]**

---

## EPISODE 9: Physicals Coordinator: Find Out Who's Behind (0:00 – 1:30)

### THE NUMBERS (0:00 – 0:15)

**[SCREEN: Compliance tab: Requirements, Compliant, Not compliant, Expiring soon.]**

> "The chief stops you in the hallway and asks how we're doing on physicals. Open the Compliance tab, and you've got the answer. This many are current, this many are about to run out, and this many aren't current."

### WHO TO CALL (0:15 – 0:35)

**[SCREEN: Show → Not compliant (overdue or missing). Tap View on a row. The panel lists each requirement and its verdict.]**

> "Now change Show to Not compliant. That's your call list. Tap View on a name to see why. Expired means they're late. No qualifying record means nothing's on file, or something is and it isn't linked. Check that before you call. It's no fun chasing someone who already went."

**[CALLOUT: "Check for an unlinked record before you call"]**

### WHO'S NEXT (0:35 – 0:50)

**[SCREEN: Scroll to Screenings Expiring Within 60 Days: red, amber and blue rows.]**

> "Below that is everything expiring within sixty days, soonest first. Red is a week or less. Work from the top. If the clinic books three weeks out, the people in amber need to be on your list today."

### WHEN IT DOESN'T LOOK RIGHT (0:50 – 1:15)

**[SCREEN: A record that still reads Passed on the Records tab, beside the same member's Expired on Compliance.]**

> "Two things confuse people. First, a record still says Passed after it's run out. That's right. They did pass. Compliance is the tab that knows it's old."

**[SCREEN: A row reading "Past due — grace period until" a date, still compliant.]**

> "Second, someone can be past due and still count as current. They're in their grace period. Call them anyway. It has an end date, and it's written right there."

### WHAT TO TELL THE CHIEF (1:15 – 1:30)

**[SCREEN: Back to the four counts at the top.]**

> "When you report to the board, give them the numbers, not the names. Forty-one of forty-five is an answer. Who the other four are is between you, them, and whoever needs to know."

**[CALLOUT: "Numbers for the room. Names in private."]**

**[PRODUCTION NOTE — 2026-12-30. The Compliance tab now has a sixth count and a
**Show** choice, **Follow-up needed**. The narration is still true; the footage predates
it.]**

**[PRODUCTION NOTE — 2026-12-23. The Records tab opens on the newest 25 records. To show an older
visit, choose the member in the Person filter first. The four counts include open prospects as
well as members, so the board line should be spoken over a demo department with none.]**

---

## EPISODE 10: Physicals Coordinator: Physicals for New Applicants (0:00 – 1:15)

### THEY CAN'T SIGN IN (0:00 – 0:20)

**[SCREEN: Records → Add Record. Record is for: Prospect. Pick an invented applicant.]**

> "A new applicant needs a physical before they can join, and they don't have an account yet. You can still book them. Choose Add Record, and then Prospect instead of Member. The rest is the same: link the requirement, and set the date and time."

### WHAT THEY GET (0:20 – 0:40)

**[SCREEN: The applicant's phone: the confirmation email, then their private Physicals page with no Edit button.]**

> "They get the same email, at the address on their application. The link in it opens their own copy of your Physicals page: the clinic, the instructions, the forms. The link works for ninety days, and it stops if they leave the process."

**[CALLOUT: "One private link. 90 days."]**

### MOVING THEM ALONG (0:40 – 1:05)

**[SCREEN: Edit the record to Passed. Cut to the applicant's card moving past the Medical Screening stage.]**

> "If your membership pipeline has a Medical Screening stage, it's waiting on you. Record a pass, and the applicant can move on. If the stage is set to advance by itself, it does, once everything it asks for is done."

> "The membership committee needs to know that it's finished. They don't need to know what the doctor wrote."

### WHEN THEY JOIN (1:05 – 1:15)

**[SCREEN: The new member's compliance panel, with the physical from their application already counted.]**

> "And on the day they become a member, their screenings come with them. You don't type anything twice."

**[PRODUCTION NOTE — 2026-12-21. The picker lists prospects who are active or on hold. The stage
looks for a Passed or Completed record of each screening type it names. Every active
requirement is graded for a prospect, whatever its Applies to Positions says, because an
applicant holds no position. Shorts 8DY and 8EM show the applicant's side.]**

---

## EPISODE 11: Physicals Coordinator: What Physicals Cost (0:00 – 1:15)

### PUT A PRICE ON IT (0:00 – 0:30)

**[SCREEN: Edit Annual Physical, the Cost section. Cost per visit 150.00.]**

> "Your treasurer has to plan for physicals, and you're the one who knows what they cost. On the requirement, scroll to Cost, and enter what one visit runs."

**[SCREEN: Add a position price: choose Firefighter from the list, 425.50. Billing: Quarterly.]**

> "If some positions need a bigger exam, add a price for each of those. Someone who holds two of them is counted at the higher one. Then say how the clinic bills you: every visit, every month, or every quarter."

### WHEN THE BILL IS DIFFERENT (0:30 – 1:00)

**[SCREEN: Edit a Passed record. The Visit cost box: This visit's cost 175.00. Who paid the clinic. Save cost.]**

> "Once a visit has happened, its record gets a Visit cost box. If the invoice doesn't match the price, enter the real number. If the member paid out of pocket, say so there. Then choose Save cost. It has its own button. Saving the record doesn't save it."

**[CALLOUT: "Save cost is its own button"]**

> "Marking that the member paid doesn't send them any money. They still need to ask for it back through Finance."

### WHAT THE TREASURER SEES (1:00 – 1:15)

**[SCREEN: Finance → Reports → Screening costs, signed in as the Treasurer: Expected, Booked / due, Budget.]**

> "Here's what your treasurer gets: how many visits, in which months, and what they'll cost, next to the budget. No names, and no results. They can plan the money without learning anything about anyone's health."

**[CALLOUT: "The treasurer sees totals, not people"]**

**[PRODUCTION NOTE — 2026-12-21. The price is copied onto a visit when it is first recorded, so a
later price change does not alter past visits. The report leaves out visits with no
price and says how many. The Visit cost box says "Finance sees the member, the date and
the cost, never the result"; today no finance screen lists a visit by member, so narrate
the report as it is. Nothing is billed or paid from these prices. The Treasurer's own
videos are Script 17.]**

---

## EPISODE 12: Physicals Coordinator: Your Weekly, Monthly and Yearly Routine (0:00 – 1:25)

### EVERY WEEK (0:00 – 0:25)

**[SCREEN: Records tab with a Self-recorded badge, then a Scheduled record whose date has passed.]**

> "This job goes wrong slowly, one forgotten appointment at a time. A small routine fixes that."

> "Once a week, open Records. Check anything with a Self-recorded badge. Then find the appointments whose date has gone by and still say Scheduled. Either the result is in your inbox, or they didn't go. Find out which."

**[CALLOUT: "Weekly: check the badges, close out the visits"]**

### EVERY MONTH (0:25 – 0:40)

**[SCREEN: Compliance tab: Not compliant, then the 60-day list.]**

> "Once a month, open Compliance. Call the people who are overdue. Then work down the sixty-day list, and get the next group booked. Give the chief the numbers."

**[CALLOUT: "Monthly: call the overdue, book the next group"]**

### EVERY YEAR (0:40 – 1:05)

**[SCREEN: The Requirements tab, then the Info Page, then Role Management.]**

> "Once a year, sit down with your chief and your physician. Go through the requirements, the grace periods, and what's required for duty. Update your prices. Read your Physicals page, and call the phone number on it to see if it still works. Then look at who holds the medical permissions, and ask for anyone who doesn't need them to be taken off."

**[CALLOUT: "Yearly: review the rules, the page, and who can look"]**

### HANDING IT OVER (1:05 – 1:25)

**[SCREEN: The coordinator's desk from Episode 1, the folder gone. Then the Compliance tab.]**

> "One day somebody else will do this. They won't need your folder, or your calendar, or your memory. They'll need the position, and an hour with you."

> "People trusted you with something personal, and you took care of it. Thank you for doing this job."

**[SCREEN: End card: TheLogbook.us/help]**

**[PRODUCTION NOTE — 2026-12-21. The weekly, monthly and yearly timings are advice,
not something the application enforces. Hand-over is a change of who holds the position,
made by whoever assigns positions. When the outgoing coordinator loses the position,
their access ends with it.]**

---

## Where The Existing Videos Fit

| Topic                                            | Already covered in      |
| ------------------------------------------------ | ----------------------- |
| Creating a position and ticking its permissions  | Script 3                |
| Two-step sign-in                                 | Script 3                |
| What the treasurer does with a cost              | Script 17               |
| A member booking their own physical              | Short 8CF               |
| Which screenings decide who rides                | Short 8CJ               |
| How much members see of their own screenings     | Short 8CL               |
| Seats that need medical clearance                | Short 8CE               |
| The daily clearance email                        | Short 8CQ               |
| Starting from NFPA 1582                          | Short 8DB               |
| Admin hours for a member's physical              | Short 8DL               |
| The applicant's email, and when their link stops | Shorts 8DY and 8EM      |
| The appointment and due-date reminders           | Shorts 8EC, 8EG and 8FE |

## Shorts Extractable From This Script

| #   | Short Title                                    | Source     |
| --- | ---------------------------------------------- | ---------- |
| 21a | Who Can See My Physical?                       | Episode 2  |
| 21b | The Chief Can't See It Either                  | Episode 2  |
| 21c | One Visit, One Requirement                     | Episode 3  |
| 21d | Stop Answering "Where Is It Again?"            | Episode 5  |
| 21e | What the Amber Badge Means                     | Episode 6  |
| 21f | You Can't Clear Yourself                       | Episode 6  |
| 21g | The Box That Makes It Count                    | Episode 7  |
| 21h | Why the Invite Only Says "Medical Appointment" | Episode 7  |
| 21i | Write "Cleared for Full Duty" and Stop         | Episode 8  |
| 21j | A Waiver Clears Someone for Duty               | Episode 8  |
| 21k | It Says Passed, but It's Expired               | Episode 9  |
| 21l | Numbers for the Room, Names in Private         | Episode 9  |
| 21m | The Treasurer Sees Totals, Not People          | Episode 11 |
