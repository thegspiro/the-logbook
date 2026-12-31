# Shared stations

_Added 2026-12-29._ A shared station is a touchscreen the department owns, in
the quartermaster's office, an inventory room or the meeting hall. It waits
signed out, showing a QR code. A member scans the code with their phone, confirms
it is them, and the station opens as that member. Nobody types a password on it,
and members who would rather not use The Logbook on their own phone can do the
work on the department's screen instead.

> **Not yet tried on a real Raspberry Pi.** The sign-in and the screens are
> tested in Chromium and WebKit, and the setup script against a stand-in for
> Raspberry Pi OS. Go through [What to test first](#what-to-test-first) before
> relying on a station.

## Using a station

1. Point your phone's camera at the code and open the link, or use **Scan a
   station** in The Logbook on your phone. The code changes about every 30
   seconds and works once.
2. Sign in on your phone if you are not already signed in.
3. Your phone asks whether to sign in to that station **by name**. Check that it
   is the one in front of you, then confirm with your passkey or authenticator
   code. A password is asked for only if you have neither.
4. The station opens. It shows only the pages it was set up for, and only what
   you are allowed to do anyway.
5. Press **Done** when you finish. That signs you out at once.

If you walk away, the station warns you after four and a half minutes and signs
you out at five. Sign in to the same station again within 30 minutes and it opens
the page you were on. Pressing **Done** clears that, so the next sign-in starts at
the station's home page.

### Scanning an item

At a station that opens Inventory, scan an item's label from any page. You do not
have to tap a box first.

- From the home screen or an item's page, the item opens at once.
- From any other page, the station shows what you scanned, with a button to open it,
  so nothing you were filling in is lost.
- A page or window that takes codes, such as issuing, putting away or counting a shelf,
  gets the scan itself. A search box you have tapped gets it too.
- While any other window is open on the screen, scans do nothing. Close it first.
- A shelf label names its storage area.

You need to be allowed to see inventory. Scanning is off during a knowledge test.

### Without your phone: ID card and PIN

You can also sign in with your ID card and a six-digit station PIN. Set the PIN
beforehand, on your own phone or computer, under **your account settings →
Security → Station PIN**. The Logbook asks you to confirm it is you first.

1. Scan the code on your ID card with the station's reader, or tap your NFC card.
   You can press **Use my card instead** first, but you do not have to.
2. Enter your PIN on the screen. The station opens as soon as the sixth digit is
   right.

- The PIN works only at shared stations, together with your card. It never replaces
  your password.
- PINs that repeat, count up or down, or match your membership number are refused.
- **Five wrong PINs turn it off**, and The Logbook tells you. Choose a new PIN under
  the same settings to turn it on again. You can always sign in with your phone.
- An ID card printed before cards carried their own random code holds only a
  membership number, which other members can see. It is not accepted: ask for a new card.
- A card that is replaced, or an NFC card marked lost or suspended, stops working at
  once.
- Changing or resetting your password removes your PIN, and so does an administrator
  resetting your two-factor or provider sign-in, or removing the passkey of a phone you
  lost. Set a new one afterwards.

A station that is not connected does not ask for a card or a PIN. It goes back to
its code after a minute if nobody finishes.

Your phone stays signed in to The Logbook throughout, and the page you confirmed on can sign
the station out for you. The station's screen clears within a few seconds.
A station that loses its connection closes your page once the idle limit has passed (five minutes by default).

Actions that ask you to confirm it is you, such as changing security settings,
are not available at a station. Use your own device for those.

### Checking in to an event in the room

A station can also show the check-in code of an event in its room, beside the
sign-in code, as the room's own display does. An IT Manager turns this on for
each station: **Edit**, choose its **Room**, then tick **Show the room's event
check-in**. It is off to begin with.

- The code is there only while check-in is open for an event in that room. The
  rest of the time the screen shows the sign-in code alone.
- **Check in to the event** and **Use this station** are separate codes. The
  first checks a member in on their own phone and leaves the station signed out.
- If the event lets guests sign themselves in, **I am a guest** shows their code
  for a minute.
- When two events share the room, they take turns, ten seconds each.
- Drafts, called-off events and events only some members can see never appear.
- An ID card read here signs the member in to the station. It does not check
  them in to the event.

## What you need

- A Raspberry Pi 4 (2 GB works; 4 GB is more comfortable) or a Raspberry Pi 5,
  with its own power supply and a memory card.
- A touchscreen. **The 10-inch Raspberry Pi Touch Display 2 needs a Pi 5.** Any
  HDMI touchscreen with a USB touch connection suits either.
- Raspberry Pi OS **with desktop**. The Lite version has no desktop to show the
  station on.
- A keyboard, for the setup only.
- For ID cards, a reader that types what it reads, as nearly all USB and wireless
  readers do, and ends with Enter. A card printed with a barcode needs any barcode
  reader; one printed with a QR code needs a reader for **2D codes**. A USB NFC reader works for NFC cards while
  the NFC ID Cards integration is on. It types only the chip's serial number, so a card
  registered by the code written on it does not work there: register it by its serial
  number, or use the code on the ID card.
- The Logbook on an `https://` address. Phones refuse passkeys on any other.

Any other computer with a browser can be a station too: open
`https://<your address>/station` on it and keep the browser full screen. The
setup script and its protections are for the Raspberry Pi only.

## Setting one up

1. Install Raspberry Pi OS with desktop, connect it to the Wi-Fi, and install its
   updates.
2. Open a terminal on the Pi and run, with your own address:

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/station/setup-station.sh
   sudo sh setup-station.sh https://logbook.example.org
   ```

3. Write down the Wi-Fi **hardware address** it prints, then restart the Pi with
   `sudo reboot`. The Pi now starts by itself into a screen with a setup code.
4. Signed in as an IT Manager, scan that code with your phone, or open
   **Administration → Shared Stations → Add a station** and type it in.
5. Give the station a name members will recognize, choose its room, and tick the
   areas it opens. The screen changes to the sign-in code by itself, and anybody who
   was signed in to that browser is signed out. The screen warns them first, because
   work they have not sent is cleared.
   From then on that browser is signed in to only by phone, or by card and PIN: the server refuses a
   password, Google, Microsoft or Authentik sign-in there until the station is removed.

Run the script again to change the address. `sudo sh setup-station.sh --remove`
takes the station off the Pi.

### Areas

A station opens only the areas you tick, whoever signs in:

| Area             | What it holds                                            |
| ---------------- | -------------------------------------------------------- |
| Inventory        | Items, issuing, checkouts, storage areas and checklists  |
| Medical supplies | Medical stock, lots, expiry dates and recalls            |
| Events           | The calendar, sign-ups, attendance and outreach events   |
| Scheduling       | Shifts, sign-ups, time off, trades and shift reports     |
| Apparatus        | Vehicle records, maintenance, fuel and operators         |
| Training         | Courses, records, programs, skills tests and submissions |

The server enforces this for every request, so a hidden page cannot be reached
by typing its address. An area never gives a member more than their own positions
do. A module switched off for the department does not open at a station either.
Department settings, such as scheduling rules and compliance thresholds, can only
be changed from your own phone or computer, so a station leaves those pages out.
Checklists work the same way: you can do a check, count items and print a check
sheet at an Inventory station, but not create, edit or delete a checklist. You can
ask for a driver exception at a station, but a chief sees and decides the requests
from their own phone or computer. The EVOC level a rig requires of its driver is
also left to your own device.
Member lists at a station show names, numbers and ranks, without phone numbers,
email addresses, hire dates or former members. The list of former members
still holding property and the history of ID card taps are not shown, and a leaving
member's clearance does not say why they left. An event's guest list leaves out
guests' contact details and notes. A community risk reduction activity leaves out
the resident's address, contact details and notes; you can type them in when you
record a visit, and see them from your own phone or computer. Room display codes, mail and
storage server settings, your private calendar link, connections to outside
training providers and the shift history import stay off it too. So do links and
tags that keep working after you leave: an outside preceptor's evaluation link and
writing an event's NFC tag.

Nothing is saved to a file at a station, because the file would still be there after
you sign out. That covers exports, calendar downloads and attached files, such as a
training certificate, an event's attachment or a vehicle's document. Use your own
phone or computer for them. Labels and check sheets still print, and vehicle photos
still show.

A knowledge test can be taken at a station, but its answers never show there, even to
a training officer or after the test is handed in. See them, and write or grade
tests, on your own phone or computer.

An officer can write shift reports at a station and see the ones they wrote.
Reviewing other officers' reports, reading a member's shift evaluations, approving or
turning down training or outside shifts that members logged, signing a compliance
attestation and sending compliance reports wait for the officer's own phone or
computer. So does the NFC tag register: at an Inventory station you can tap a tag,
put things away and add a tag to an item, but not move, unlink or mark one lost.

Some decisions also wait for your own phone or computer, because the next person at
the screen could make them in your name:

- Approving a write-off, setting or waiving a member's charge, and forgiving gear a
  leaving member did not bring back. You can report a loss and take returns.
- Lifting a medical recall, which puts the held stock back into use. You can record a
  recall.
- Giving a lot in stock a later expiry date, or clearing the date, which would let
  expired stock be handed out. An earlier date can still be entered, and so can the
  date on a new delivery.
- Saying who took part in a community risk reduction activity, and deleting one that
  named members, because each changes their Admin Hours. You can still log an activity
  with nobody named, or one done at an event.
- Writing to members about an event: a notification, a reminder, a message to the crew,
  or an email asking for help or for open seats. It would go out in your name. Reminders
  scheduled for the event still go out by themselves.
- Creating, publishing, editing, copying or handing over an event or a training
  session, and what goes with it: event templates, attached files, training details,
  the vehicles planned for it and a meeting made from it. Members are told about a new
  or changed event in your name, and whoever an event is handed to keeps running it.
  Replies, sign-ups, seats, check-in, guests and closing out still work.
- Cancelling, postponing or deleting an event, and cancelling or deleting a shift. The
  reason you type goes to everybody who was coming, in your name. You can still change
  a shift and who is on it.
- Seating a member who does not meet a seat's medical clearance or qualifications, and
  approving a trade that would. The station shows why the member was refused.
- Putting a vehicle that is out of service back in service, and archiving a vehicle.
  Taking one out of service still works.
- Who may drive a vehicle, who may teach, and what the department's qualifications
  are. The lists still show.
- Outreach requests from the community, which show the requester's name, contact
  details and address. Outreach events and their sign-ups still work.
- Adding or changing a course, and giving a member credit for one: adding, editing or
  voiding a training record, closing out a training event or correcting its times,
  approving a class's attendance and crediting a missed class. A course can certify a
  qualification, such as driver or EMT. Members can still be checked in to a training
  event, and send in training for review.
- What members must complete and an officer's decisions about them: requirements,
  categories, course cohorts and training programs, including enrolling a member,
  marking a step done, finishing a program and leaving one. A member's own progress
  still shows, but not the list of everybody in a program. A skills test can be run
  and scored at a station, but its result does not count until an officer accepts it
  on their own device, even when an officer ran it. Releasing or voiding a result and
  signing off a skill from a shift report wait too.
- What shapes many shifts at once: platoon assignments, shift patterns, shift
  templates and the list of vehicles. One shift can still be added, staffed, changed
  and closed out.
- Approving time a member logged before a shift, and crediting past outreach
  sheets. Members can still start and end their own time.
- Deciding a member's request to be marked present at an event, and settling
  imported sign-ups. Members can still ask at a station, attendance can still be taken
  there, and any event but a training one can be closed out there.
- What changes a whole list at once: importing items, supplies or events from a file,
  pasting a list of new items, adding every size and style of a product in one go,
  issuing to several members in one go, retiring several medical supplies together, the
  impact planner and merging vendors. Adding one item, receiving a delivery and handing
  gear out to one member at a time or taking it back still work.
- Item allowances, the inventory setup and importing past training.

Lists of how every member stands stay off the screen too: the training dashboard, the
compliance matrix, expiring certifications, monthly status, the compliance reports and
the scheduling reports. So do course evaluations, which list members' ratings, scores
and comments, and skill sign-offs waiting for an officer. Program progress leaves out
the notes officers wrote on it. An officer opens these on their own device. One member's record,
a class list and a shift's crew still open.

Reasons that may be medical stay off a shared screen as well. Training waivers,
other members' requests to be excused, Chief overrides and leaves of absence do
not open there. Time off lists only your own requests, without their
reasons or notes, and your own leave shows only as days you are away. An officer or
supervisor decides other members' requests from their own phone or computer. An event's
roster leaves out dietary and accessibility answers and says so. A reply sent at a
station carries the needs saved on your profile without showing them. A member can
still ask to be excused and follow their own requests.

What a piece of protective gear was exposed to, and its decontamination, is recorded
and read from an officer's own phone or computer. The rest of the item's page opens.

## Wi-Fi with a sign-in page

Some guest networks make every device accept terms on a web page first. A station
meets that page like any other device.

- **The lasting fix** is to give the hardware address from step 3 to whoever runs
  the network, and ask them to let it through without the page. The script stops
  the Pi from changing that address.
- **Otherwise**, the station says it is not connected and offers **Connect to
  Wi-Fi**. That opens the network's own page; accept it, and the station returns
  by itself. It shows no sign-in code while it is disconnected. Many networks ask
  again every day or so.

## Managing stations

**Administration → Shared Stations** needs `system.manage_stations`, which the IT
Manager has. Each station shows who is signed in now, when it was last used and
when its screen was last seen.

- **Edit** changes its name, room and areas. New areas apply at once.
- **Also take an ID card and PIN**, on the same form, is on to begin with. Untick it for
  a station that should open only by phone.
- **Show the room's event check-in** puts an open event's code on the waiting
  screen. See [Checking in to an event in the room](#checking-in-to-an-event-in-the-room).
- **Switch off** signs out whoever is there and stops the station. **Switch on**
  brings it back.
- **Replace screen** moves the station to another Pi. The old screen stops
  working at once.
- **Remove** deletes the station and signs out whoever is there. The audit log
  keeps its history.

**If a Pi is stolen**, press **Switch off** or **Remove**. The Pi holds no password: it holds
the key that says which station it is, and that key stops working at once. A copy
of the key cannot take a sign-in that a member makes at the real screen. Change
the Wi-Fi password too, because the Pi remembers it.

The audit log records each sign-in at a station with the member, the method and
the station, each card or PIN that was refused, and each change to a station.

### Time limits

| Setting                                | Default | What it does                                                            |
| -------------------------------------- | ------- | ----------------------------------------------------------------------- |
| `SESSION_STATION_IDLE_TIMEOUT_MINUTES` | `5`     | Minutes without a touch before the member is signed out                 |
| `SESSION_STATION_ABSOLUTE_MAX_HOURS`   | `4`     | The longest one sign-in at a station can last; `0` turns this limit off |

Both go in `.env`. See [Environment](Configuration-Environment).

## What to test first

These depend on the real screen, reader and network:

- The Pi starts into the station by itself after its power is pulled.
- The on-screen keyboard appears over the full-screen browser when a box is
  touched, and does not cover the box.
- Touch lands where the finger is, in the way the screen is mounted.
- A USB barcode reader types into the inventory search box, and opens an item from the
  home screen with no box selected.
- The reader reads the code on a member's ID card from the waiting screen, and the
  station asks for the PIN.
- **Connect to Wi-Fi** opens the network's page, and the station returns
  afterwards.
- Buttons that print. The setup script stops files from being saved on the Pi, so
  print from another device if the station refuses.

## When something is wrong

| What you see                                | What to do                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| "Not connected"                             | See [Wi-Fi with a sign-in page](#wi-fi-with-a-sign-in-page). If the Wi-Fi is fine, check The Logbook itself |
| "This station is switched off"              | Switch it on under **Administration → Shared Stations**                                                     |
| The setup code again, on a station in use   | It was removed, or its browser data was erased. Add it, or use **Replace screen** to keep its settings      |
| "Not available at this station"             | The page is outside the station's areas. **Edit** the station to add its area                               |
| "That card and PIN did not match"           | Try the PIN again, or sign in with your phone and check **Station PIN** under your account settings         |
| "Your PIN is right, but you need to…"       | Sign in to The Logbook on your own phone or computer and do what it says, then use the card again           |
| "That code has expired or was already used" | It changed or was already used. Scan the one on the screen now                                              |
