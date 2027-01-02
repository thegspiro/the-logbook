# Inventory NFC tags

_Added 2026-09-24._ Stick an NFC tag on a helmet, a radio, an SCBA case or a
shelf, link it to its item or storage area, and a phone tap finds it. Tags work
for these things:

- **Finding an item.** In the distribute and return scanner, or from a phone's
  home screen.
- **Putting things away.** Tap a shelf, then the items on it, to record where
  they are.
- **A "last seen" trail.** Every tap by a quartermaster is logged on the item.
- **Shelf audits.** Tap everything on a shelf to see what is missing and what
  does not belong there.
- **Identifying a member** by tapping their NFC ID card, where the department
  issues them.
- **A self-service kiosk** where members check loaner gear out and back in
  themselves by tapping their ID card, then the item.
- **Apparatus checks.** Tag a truck's compartments: during an equipment check,
  tapping a compartment jumps to it, and tapping a tool's tag answers it.
- **Working without signal.** Put-away and shelf audits keep going in a
  basement or a dead corner of the bay, and catch up when signal returns.

A **not-seen report** sits alongside: the items nobody has handled in months.
It uses assignments and checkouts as well as taps, so it also works without
tags.

> **Off until you turn it on.** The feature is gated by an organization
> setting, `inventory.nfc_tracking_enabled`, and the check is on the
> **server**. While it is off, every NFC tag endpoint answers 403 and the NFC
> controls are hidden. An installation that has never set it reads as off.

This is separate from [Member ID Cards](Member-ID-Cards), which identify
**people** at a check-in station and are switched on under Settings →
Integrations. The two share a hashing scheme and nothing else.

> **Other tags in the app, and who writes them** _(2026-10-03)_. Inventory tags
> are written by `inventory.manage` holders (compartment tags by
> `inventory.check_manage`). The app's other NFC tags have their own writer
> grants, decided by the owner on 2026-10-02: **apparatus** shift check-in tags
> need `apparatus.manage_nfc_tags` (leadership and the Apparatus Officer), and
> **room door** tags, which check a member into the event open in that room,
> need `locations.manage_nfc_tags` (leadership and the Facilities Manager). See
> [Apparatus → NFC Tags on the Fleet](Module-Apparatus#nfc-tags-on-the-fleet).
> On the event and admin-hours QR pages, a member now sees one line — "Have an
> NFC tag here? Tap it with your phone to check in" ("clock in or out" for
> admin hours) — and the tag writer sits
> closed behind **Set up an NFC tag**, offered only to `events.manage` /
> `admin_hours.manage` holders _(2026-10-03)_.

## Before you start

### What each device can do

Web NFC, the browser feature the app uses to read and write tags, exists only
in **Chrome on Android, over HTTPS**. That is a browser limit, not an app
setting. Plan around it:

| Device                          | Link tags         | Tap in the app (scanner, put-away) | Open an item by tapping a written tag |
| ------------------------------- | ----------------- | ---------------------------------- | ------------------------------------- |
| Android phone, Chrome, HTTPS    | Yes               | Yes                                | Yes                                   |
| iPhone (any browser)            | No                | No                                 | **Yes**: iOS opens the link natively  |
| Desktop with a USB NFC reader   | Yes, typed serial | Put-away only (typed serial)       | —                                     |
| Any device over plain `http://` | No                | No                                 | Opens, but the page is `http://`      |

At least one **Android phone with Chrome** is needed to write tags. The site
must be served over **HTTPS** with a valid certificate. A LAN address over
`http://`, common on Unraid, does not qualify, and the app says so on the
settings page.

### Which tags to buy

- **For item and shelf tags: blank, writable NTAG213, NTAG215 or NTAG216.** An
  NTAG213 (144 bytes) is enough; the link the app writes is under 100 bytes.
  These are the common round stickers, key fobs and hard tags.
- **For metal surfaces** (SCBA bottles, toolboxes, steel shelving), buy
  **on-metal / anti-metal** tags. An ordinary sticker on metal will not read.
- **For turnout gear and anything that gets washed**, use laundry-rated tags
  and put them where they will not be crushed.
- **Tags that cannot be written** (locked, pre-encoded or read-only cards) can
  still be linked by their **chip serial**. Only an Android phone inside the
  app can then read them; see
  [Written link or serial?](#written-link-or-serial) below.

### Who does what

| Task                                   | Permission                                            |
| -------------------------------------- | ----------------------------------------------------- |
| Turn the feature on or off             | `settings.manage` or `organization.update_settings`   |
| Link, relabel, mark lost/found, unlink | `inventory.manage`                                    |
| Put items away by tap                  | `inventory.manage`                                    |
| See an item's tap log (Last Seen)      | `inventory.manage`                                    |
| Shelf audits, schedules, bulk tagging  | `inventory.manage`                                    |
| Identify a member by ID card tap       | `inventory.manage`, plus the NFC ID Cards integration |
| Open the self-service kiosk            | `inventory.kiosk` (granted to no position by default) |
| Allow a category at the kiosk          | `inventory.manage`                                    |
| Tag a checklist compartment            | `inventory.check_manage`                              |
| Tap tags during an equipment check     | `inventory.check_submit` or `inventory.check_manage`  |
| Items Not Seen report                  | `inventory.manage` (works with NFC off)               |
| Tap a tag to open an item              | `inventory.view` (held by the seeded member roles)    |

## Step 1: turn it on

**Inventory → Administration → NFC Tags** (`/inventory/admin/nfc`). Tick
**Use NFC tags for inventory items**. The setting saves immediately.

Turning it off later hides the controls and stops tags resolving, but **keeps
every link**; turning it back on restores them. Nothing is deleted.

## Step 2: link tags to items

Open the item, then find the **NFC Tags** card on the item page. It is shown
to `inventory.manage` holders only while the setting is on.

1. Optionally type **where the tag is** ("Inside left cuff", "Case lid"). Two
   tags on one item are told apart by this label and by the last four
   characters of the tag.
2. Then choose one:
   - **Write a link to a blank tag** (recommended). Tap the button, then hold
     the tag against the back of the phone until it confirms. The tag now
     holds a link; the app links it to the item only after the write
     succeeds.
   - **Read a tag's serial.** For a tag that cannot be written. Tap the
     button, then hold the tag to the phone.
   - **Type the serial, or use a USB reader.** Put the cursor in the serial
     box and tap the tag on the reader, then press **Link serial**.

An item can carry **several tags**, for example one on the item and one on its
case. A tag can be linked to **one** item or shelf. Linking it somewhere else
is refused, and the message names where it is linked now. **Unlink** it there
first.

Pool (quantity-tracked) items take tags the same way. Put the tag on the bin
or the shelf edge, not on each unit.

### Written link or serial?

|                                     | Written link                              | Chip serial                        |
| ----------------------------------- | ----------------------------------------- | ---------------------------------- |
| Tag needed                          | Blank, writable NTAG21x                   | Any NFC tag, including locked ones |
| Opens on any phone from home screen | **Yes**, iPhones included                 | No                                 |
| Works in the app's scanner          | Yes (Android)                             | Yes (Android)                      |
| Can be reused on another item       | Yes: unlink, then write again             | Yes: unlink, then link again       |
| Stops working when unlinked         | Yes: the link names the tag, not the item | Yes                                |

The written link looks like `https://your-site/inventory/tag/INVT…`. It names
the **tag**, not the item, so unlinking a tag in the app stops its link
working even though nothing on the tag changes.

## Step 3: tag your shelves (optional)

**Inventory → Storage Areas**, open a shelf, bin or cabinet with its edit
button. The **NFC Tags** card in the dialog works exactly like the item's. A
shelf must exist before it can be tagged.

Tapping a shelf's written tag with a phone:

- **as an inventory manager** opens **Put Away by NFC** with that shelf already
  chosen;
- **as anyone else** shows which storage area the tag marks.

### Tagging many items at once

**Inventory → Administration → Tag Items in Bulk**
(`/inventory/admin/nfc/enroll`) lists the active items with no working tag. An
item whose only tag is marked lost counts as untagged. Narrow the list with
**Which items**, then:

- **Write links**: tap **Write a tag for** the item shown, and hold a blank
  tag to the phone. The item is linked once the write succeeds, and the page
  moves on. One press per item, so a write only lands on the tag you meant.
- **Read serials**: tap **Start reading tags**, then tap each item's tag in
  turn. The reader stays on and each tag links to the item shown, then moves
  on. A tag read twice while held still is ignored. A tag read while the
  previous link is still saving, or whose link failed, is not remembered, so
  tapping it again retries it _(2026-11-30)_.
- A typed or USB-read serial works in either mode. **Skip this item** passes
  one over.

Each item shows its barcode with its serial, asset tag, category and storage
area, so two items with the same name can be told apart.

With inventory NFC off, the page says "NFC tag tracking is turned off for your
department. An administrator can turn it on under NFC Tags." _(2026-09-29)_ —
the same wording as Put Away and Shelf Audit. It used to tell a quartermaster to
turn it on themselves, which their grant does not allow.

## Using the tags

<!-- video: 23-inventory-16-phone.mp4 -->
<!-- /video -->

### In the distribute and return scanner

Open **Distribute** or **Return** for a member as usual. Next to **Start
Camera**, tap **Tap NFC**, then tap each tag. Every tap adds the item to the
list, and the reader stays on until you tap **Stop NFC** or close the dialog.

A tap finds the item by **exact match only**. The scanner never falls back to
the partial search the barcode box uses, so a short serial cannot land on the
wrong item. A tag on a shelf is refused here with "This tag marks a storage
area, not an item."

### Put Away by NFC

**Inventory → Administration → Put Away by NFC**, or the **Put Away by NFC**
button on Storage Areas (`/inventory/put-away`). Tap **Start tapping tags**,
then work in either order:

- **Shelf first.** Tap the shelf's tag; the page says "Items tapped now go on
  _Shelf B_". Every item you tap afterwards is moved onto it, until you tap
  another shelf or **Close shelf**. Use this to stock a whole bin.
- **Item first.** Tap one item; the page asks you to tap its shelf. Tapping a
  shelf moves that one item and does **not** keep the shelf open, so the next
  item waits for its own shelf.

Without an Android phone, pick the shelf from **Or pick a shelf** and type or
USB-read the item's serial into the box.

A move uses the **same rule as the barcode Put away panel** on Storage Areas:

- The item takes the room of the shelf, or of the nearest area above it that
  has a room.
- An item that is **assigned to a member, checked out, lost, stolen or
  retired** is refused with the reason. Return it, check it in, or update its
  status first.

### Shelf audits

**Inventory → Administration → Shelf Audit** (`/inventory/shelf-audit`). Tap
**Start tapping tags**, tap the shelf (or pick it), tap every item on it, then
**Finish audit**. The audit is saved, and shows:

| List           | Means                                                                                                | What happens                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Missing**    | Recorded on this shelf, not tapped                                                                   | Listed only. **Never marked lost**: look for it, then update it yourself          |
| **Unexpected** | Tapped here, recorded somewhere else (or nowhere), or recorded here but signed out or out of service | Tick and **Move selected**: uses the put-away rule, so assigned items are refused |
| **Found**      | Recorded here, tapped                                                                                | Nothing                                                                           |

- The audit covers **exactly** the storage area tapped, not the bins inside
  it. Audit each bin on its own.
- Items that are assigned, checked out, lost, stolen or retired are not
  expected on a shelf, so they are never reported missing. Tapping one on a
  shelf shows it as unexpected, which is usually worth a look.
- Tapping a different shelf mid-audit is refused. Finish or cancel first.
- Every tapped item is logged in its **Last Seen** trail as found on that
  shelf. **Recent audits** keeps the last ten; **View** reopens one.

### Scheduling shelf audits

Give a storage area an audit schedule and the app tracks when it is due.

1. **Inventory → Storage Areas**, open the area with its edit button.
2. Under **Shelf audit schedule**, pick **Weekly**, **Monthly**, **Quarterly**
   or **Yearly**. It saves immediately. **Not scheduled** takes it off.

![The Top Shelf edit dialog with the NFC Tags card and a monthly audit schedule showing the last audit and next due dates](./images/inventory-nfc-shelf-audit-schedule.png)

Due dates count from the area's **latest saved audit**, in calendar periods: a
monthly shelf audited on 31 January is next due on 28 February. An area that
has never been audited is due now.

**Shelf Audit** lists every scheduled area under **Audit schedule**, due ones
first. **Audit now** chooses that shelf and starts an audit.

**Weekly reminder email.** Once a week, while any scheduled shelf is overdue,
everyone with `inventory.manage` gets one email listing them. Nothing is sent
in a week when nothing is overdue, or while NFC is turned off. The check runs
daily but counts the week from the last email actually sent, so restarting the
server does not send it twice.

### Self-service kiosk

A shared Android tablet where members borrow and return loaner gear without a
quartermaster present. It needs inventory NFC turned on **and** the NFC ID
Cards integration connected, because members identify themselves by tapping
their card.

**Setting it up**

1. Grant `inventory.kiosk` to the position(s) whose members will open the
   kiosk. No position has it by default; the
   `inventory.*` wildcard includes it.
2. For each category of loaner gear, open **Inventory → Categories**, edit the
   category, turn on **Allow self-checkout at the kiosk**, and optionally set a
   **Kiosk loan period (days)**. Categories are off by default, so nothing can
   be taken at the kiosk until you choose.
3. Tag the items (see [Tagging many items at once](#tagging-many-items-at-once)).
4. On the tablet, an officer with `inventory.kiosk` opens **Inventory →
   Administration → Self-Service Kiosk** (`/inventory/kiosk`) and presses
   **Start kiosk**.

![The Portable Radios category with kiosk self-checkout on and the loan period set to 14 days](./images/inventory-nfc-kiosk-loan-period.png)

**Using it** (members)

1. Tap your ID card. The kiosk greets you and lists what you have out.
2. Tap an item's tag.
   - If you don't have it, the kiosk offers **Borrow it**, with the date it is
     due back.
   - If you have it, the kiosk offers to take it back and asks whether it is
     damaged. **Yes, it's damaged** asks what is wrong and marks the item
     damaged, with your note, for the quartermaster.
3. Tap **Done**, or just walk away: after a minute without a tap the kiosk
   forgets you, so the next person cannot borrow in your name.

If the loan or return is recorded but the member's list cannot be re-read
afterwards, the confirmation ends "The list below could not be refreshed."
_(2026-11-30)_. The loan or return went through; it used to be reported as a
failure, and tapping again was refused.

**What it will refuse, and says so:** an item whose category doesn't allow
self-checkout; stock issued from a pool; an item that is assigned, checked out,
in maintenance, lost or retired; an item restricted to a rank or position the
member doesn't hold (the same rule as equipment requests); a card that is
unregistered, lost or belongs to an inactive member; and returning an item
checked out to somebody else.

A kiosk loan is an ordinary checkout. It appears under Active Checkouts, goes
overdue after the loan period and triggers the usual overdue emails, and counts
as the item being seen. The checkout records the member as the borrower and
the officer who opened the kiosk as the one who checked it out.

**The officer's session still times out.** Every tap counts as activity, so a
busy kiosk stays signed in; an idle one signs out after the department's
session timeout, and the officer signs in again.

**Fixed in workflow review W45** _(2026-09-29)_:

- **The next member can just tap their card.** A card tapped while the kiosk
  was still greeting the previous member went to the item lookup and read
  "This tag is not linked to anything" until that member pressed **Done** or a
  minute passed. A tap the item lookup refuses is now tried as a card, and the
  new member is greeted.
- **A suspended card says so** — "This card is suspended. Ask an officer." — rather
  than calling it lost or replaced; lost and revoked cards keep their own wording,
  as at the check-in station.
- **A refusal reads as the kiosk's answer**, in the server's words ("Radio is
  not available (checked out).") without the support code an error toast
  carries.
- **With inventory NFC off**, the kiosk's notice says "An administrator can turn
  it on under NFC Tags." It used to say "turn it on", sending a kiosk officer to
  a settings page their grant does not open.

### Apparatus compartment tags

Tag the compartments on a truck, and the crew can walk the morning check by
tapping: a compartment's tag opens that compartment on the check, and an
item's tag answers that item.

**Setting it up** (`inventory.check_manage`)

1. Open the checklist in **Inventory → Administration → Checklists** and save
   it if it is new.
2. On a compartment's **⋯** menu, choose **NFC tags**, then write or read a tag
   and stick it on that compartment on the truck. A compartment can carry more
   than one tag: a checklist shared by several trucks needs one tag per truck,
   all linked to the same compartment.
3. For an item to be answered by a tap, it needs its own inventory tag (see
   [Step 2](#step-2-link-tags-to-items)) **and** its checklist row must be
   linked to that inventory item in the builder.

**Using it** (crews, Chrome on Android)

1. Start the check and press **Tap NFC tags**. The phone keeps reading until
   you press it again.
2. Tap a compartment's tag to jump to that compartment.
3. Tap an item's tag. A pass/fail row nobody has answered yet is marked
   passed ("marked present"). A count, a reading or an expiry date is brought
   on screen for you to finish, since a tap cannot count stock or read a
   gauge. A tap never changes an answer already given.

**What it refuses, and says so:** a compartment tag from another checklist; an
item that is not on this checklist; a shelf tag; a lost tag. A member limited
to their assigned checklists can only tap against those.

**Keep in mind:**

- **Replacing a checklist's contents deletes its compartment tags.** Loading a
  vehicle preset, or importing JSON or CSV, recreates every compartment, and
  the tags go with the old ones. Re-link them afterwards. Editing a
  compartment, or adding and removing items, keeps its tags.
- **An iPhone cannot tap during a check.** Reading tags inside a page needs Web
  NFC, which only Chrome on Android has. Tapping a compartment tag from an
  iPhone's home screen shows "Tap it during an equipment check".
- **A tap on a pass/fail row marks it passed.** For rows that ask whether
  something _works_ (a radio, a light), the crew should still test it, and can
  change the answer to failed.

### Working without signal

Put-away and shelf audits keep working where the phone has no signal. Open
the screen **before** you go somewhere without signal: a screen opened with no
signal cannot check that NFC is turned on, and shows as off.

**Put Away.** Keep tapping. The screen says **No signal: keep tapping** and
counts the taps saved on the phone. When signal returns they are sent, in the
order you made them, and applied with the usual rules, starting from the shelf
that was open when signal went. A message then says how many items were put
away and names any that were not (an item assigned to a member, say). After
that the shelf is closed: tap it again to carry on.

- **Close shelf** and **Cancel** are hidden while taps are waiting, because
  they are not taps and cannot be sent with them. Tap the next shelf instead.
- If the phone thinks it has signal but the connection keeps dropping, press
  **Send now** when you are somewhere better.

**Shelf audits.** Keep tapping. Tags read without signal are counted rather
than named. Then either:

- signal returns before you finish, and they are identified and listed as
  usual; or
- you press **Finish audit** without signal, and the audit is kept on the
  phone and saved when there is signal. A message then gives the result, which
  also appears under recent audits.

Finish an audit before closing the screen. An unfinished audit is not kept,
because sending half an audit would report every item not yet tapped as
missing.

**What is kept on the phone:** the raw code or serial read off each tag, and
nothing about what the tag names, until it is sent. Signing out clears it, like
other unsent work. An audit is compared with the shelf's records when it is
saved, not when it was tapped, and its time is the time it was saved.

### Identifying a member by ID card

Where the department issues [Member ID Cards](Member-ID-Cards) (**Settings →
Integrations → NFC ID Cards** connected), the **Scan Member ID** window on the
inventory screens also shows **Or tap their ID card** to `inventory.manage`
holders on an Android phone. Hold the member's card to the phone. A card
marked lost, an unregistered card, or an inactive member is refused with the
reason. Card taps are not written to the equipment tap log.

The camera path of the same window reads a member's **printed badge**. Since
2026-10-05 a badge encodes a server-issued badge code and the scanner resolves it
through `POST /member-badges/resolve`; see
[Member ID Cards](Member-ID-Cards#badge-codes-and-printing-cr80-id-cards-2026-10-05).

### Items not seen

<!-- video: 8bg-not-seen-vertical.mp4 -->

> **Short:** [What Nobody Has Touched in Six Months](https://www.youtube.com/shorts/iKoVopCU3-0)

<!-- /video -->

**Inventory → Administration → Items Not Seen** (`/inventory/admin/not-seen`)
lists active items nobody has handled in 30, 90, 180 (the default) or 365
days, never-handled first. "Handled" is the latest of:

- a tap by a quartermaster (lookup, put-away or shelf audit);
- a barcode put-away, for each item filed or found already on the shelf;
- an assignment to a member, or its return;
- a checkout or check-in;
- a pool issuance, or its return;
- the item's creation or import.

Creation and barcode put-aways count since 2026-11-05 (owner decisions of
2026-11-01). Items created before then were not back-dated, so one never
handled still reads **Never**. Editing an item's record does **not** count.
Retired items are left out. The storage area column names an area only while it
exists: an item whose area was deleted shows none, as its own page does.
**Download CSV** exports up to 5,000 rows. The report works with NFC turned
off.

### Last Seen

The item page shows **Last Seen** below the NFC Tags card: the ten most
recent taps, with who tapped and where the item was put. The same list also
shows when the item was added and its barcode put-aways.

**Only taps by `inventory.manage` holders are logged.** That covers scanner
lookups, a quartermaster opening a written tag, and every put-away. A member
opening a written tag from their own phone finds the item but leaves **no
record**: the log tracks equipment, not where members were.

## Looking after tags

- **Mark lost** a tag that has gone missing. While lost it finds nothing,
  because whoever has it may have stuck it on something else. **Mark found**
  puts it back in service.
- **Unlink** a tag to free it for another item. The tap log keeps its rows.
- **A tag on a retired item finds nothing**, the same as the barcode lookup.
- **Anyone with an NFC app can rewrite an unlocked tag.** Inside the app this
  is harmless: a tag pointing anywhere but your own site is ignored. From a
  phone's home screen, though, a rewritten tag could open a different website.
  Tell members to check the address before signing in. For tags in public
  view, lock them with a third-party NFC app after writing (permanent: a
  locked tag cannot be rewritten or reused), or link them by serial instead.

## The NFC Tag Register _(2026-10-24)_

<!-- video: 8ge-nfc-tag-register-vertical.mp4 -->

> **Short:** [Every NFC Tag in One List](https://www.youtube.com/shorts/UpmxtAxCzuo)

<!-- /video -->

**Inventory Administration → NFC Tag Register** (`/inventory/admin/nfc/tags`)
lists every tag linked to an item, a storage area or an equipment-check
compartment, with what it names and, for item tags, the last staff tap. Mark
tags lost or found (one or a selection), move a tag onto another target **of
the same kind**, unlink one, and download the filtered register as a CSV
written with `SafeCsvWriter`. Moves and bulk changes are audited, and the
export is in `EXPORT_ENDPOINTS`.

| Permission               | Register                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `inventory.manage`       | Every tag. **New:** may now also relabel, mark lost/found, move and unlink compartment tags                     |
| `inventory.check_manage` | Compartment tags only. A request for item or shelf tags is a 403, and bulk status reports them as not permitted |
| `inventory.view`         | Refused                                                                                                         |

API: `GET /inventory/nfc-tags`, `/nfc-tags/export`, `/nfc-tags/move-targets`,
`POST /nfc-tags/bulk-status` and `/nfc-tags/{id}/move`, all behind the NFC
tracking switch. The move-target search exists because `inventory.manage` alone
cannot list equipment-check templates.
The **Move tag** button in the move dialog is disabled while a target search
is loading (2026-12-10, EC2-48), so it cannot send the tag to a pick from the
previous results.

## Troubleshooting

| Symptom                                                   | Cause and fix                                                                                                                                                                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No **Tap NFC** or write buttons anywhere                  | The setting is off, the viewer lacks `inventory.manage`, or the browser has no Web NFC. Use Chrome on Android over HTTPS                                                                                                                                     |
| "NFC requires a secure (HTTPS) connection"                | The site is being opened over `http://`. Serve it over HTTPS                                                                                                                                                                                                 |
| "NFC is switched off"                                     | Turn on NFC in the phone's settings                                                                                                                                                                                                                          |
| "NFC permission was denied"                               | Allow NFC for the site in Chrome's site settings                                                                                                                                                                                                             |
| The write never completes                                 | Hold the tag flat against the phone's NFC antenna (usually the upper back) and keep still. Metal behind an ordinary tag blocks it; use an on-metal tag                                                                                                       |
| "This tag is not linked to anything"                      | The tag was never linked, was unlinked, or was linked in another organization                                                                                                                                                                                |
| "This tag is marked lost"                                 | **Mark found** on the item or shelf it belongs to                                                                                                                                                                                                            |
| A tag linked on a phone does not match at the desk reader | Many USB readers type the serial as a **decimal** number, or with the bytes **reversed**. The app matches the hexadecimal serial a phone reads. Set the reader to hexadecimal, forward byte order, or link tags with the same reader you will read them with |
| An iPhone tap opens the login page                        | Expected: the member must be signed in. After signing in, the tag's page finds the item                                                                                                                                                                      |
| "This tag is on a compartment of another checklist"       | The tag is linked to a compartment on a different checklist. Link it to this checklist's compartment too, or use the right truck's tag                                                                                                                       |
| NFC shows as off after opening the screen without signal  | The screen could not check the setting. Open it again with signal, then go where there is none                                                                                                                                                               |
| An offline put-away left an item where it was             | The sync message names it and why (assigned, checked out, and so on). Fix the record, then put it away again                                                                                                                                                 |
| "... is not on this checklist"                            | The tapped item's checklist row is not linked to that inventory item. Link it in the checklist builder                                                                                                                                                       |
| Put-away refuses an item                                  | It is assigned, checked out, lost, stolen or retired. The message says which; fix the record first                                                                                                                                                           |
| A shelf audit lists an item as missing that is there      | Its tag was not read. Tap it again before **Finish audit**; an item on a shelf with no tag is always missing                                                                                                                                                 |
| "... An administrator can turn it on under NFC Tags"      | Inventory NFC is off. Only `settings.manage` / `organization.update_settings` can switch it on; ask an administrator                                                                                                                                         |
| **Or tap their ID card** does not appear                  | The NFC ID Cards integration is not connected, inventory NFC is off, or the phone has no Web NFC                                                                                                                                                             |

## Reference

- Endpoints and data model: [Inventory Developer Reference → NFC Tags](Module-Inventory-Developer#nfc-tags).
- Tables: `inventory_nfc_tags` (including `check_compartment_id`),
  `inventory_nfc_scans`, `inventory_nfc_audits`, `inventory_nfc_audit_items`,
  `inventory_nfc_audit_digests`, and `storage_areas.audit_frequency`. See
  [Database Schema](Database-Schema).
- Tag identifiers are stored as a **peppered SHA-256 hash** plus the last four
  characters, the same scheme as member ID cards. The phone that links
  equipment tags also reads ID cards, and a card tapped here by mistake must not
  leave its serial on record.
