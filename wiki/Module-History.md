# History Module

<!-- video: 18-historian-14-routine.mp4 -->
<!-- /video -->

_(Phase 1 2026-11-03; roster import and merge, photos and media 2026-11-13;
documents 2026-11-14; events, apparatus, timelines and "Today in history"
2026-11-21; articles with PDF and Word export 2026-11-23; the public website
and widget 2026-11-24; station records 2026-12-07)_

> The full engineering reference is [docs/HISTORY_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/HISTORY_MODULE.md).
> The step-by-step guide to past members, the Honor Roll, titles and clearance
> is the History section of
> [Membership training guide 01](https://github.com/thegspiro/the-logbook/blob/main/docs/training/01-membership.md#history-2026-11-03).
> Decisions the owner made are in
> [docs/KNOWN_LIMITATIONS.md](https://github.com/thegspiro/the-logbook/blob/main/docs/KNOWN_LIMITATIONS.md#history--decisions-the-module-ships-with-2026-11-03).

The department archive: everyone who served, the Honor Roll, photos,
recordings and papers, the department's past events and apparatus, a timeline,
written articles, the department's stations, and a review list before anything goes public, which the
department's own website can then show. **Off by default.**

---

## Enabling it

<!-- video: 8gp-department-history-vertical.mp4 -->
<!-- /video -->

**Administration → Organization Settings → Organization → Modules**
(`/settings`, needs `settings.manage`). History is listed under **Additional
Modules**.

Once it is on, **History** appears in the menu with **Overview**, **Member
Records** and **Honor Roll**. The **Department History** overview has cards
for **Member records**, **Photos and media**, **Documents**, **Honor Roll**,
**Timeline**, **Events** and **Apparatus** _(2026-11-21)_, **Articles**
_(2026-11-23)_ and **Stations** _(2026-12-07)_, plus **Import a roster** for the historian and **Titles, lists and clearance** for anyone who
can configure the module. Below the cards is **Today in history** (see
[below](#today-in-history-2026-11-21)), and **Latest articles** lists up to
five published articles when there are any. The menu itself still lists only
Overview, Member Records and Honor Roll; reach the rest from the overview.

Every signed-in member can read what has been published. Nothing else needs a
permission.

| Permission        | What it lets you do                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `history.view`    | Read drafts, the research fields and each record's change history                                                                                                                                                           |
| `history.manage`  | Add and edit people, photos, documents, events, apparatus, stations and articles; import, merge, albums, titles, the managed lists (sources, document types, stations, apparatus types, event types) and **Public website** |
| `history.publish` | Publish to members or to the public                                                                                                                                                                                         |

The seeded **Historian** position holds all three. Officers with
`settings.manage` can also open **Titles and clearance** to edit the clearance
list and **Public website**.

Restricted fields — birth date, addresses, verification sources and research
notes (on people, events, apparatus, stations and articles) — are encrypted and never shown
outside the keepers.

## Past members

<!-- video: 18-historian-03-person.mp4 -->
<!-- /video -->

A record for each person who served: name, badge number, an optional link to
their member account, service periods with partial or approximate dates
("June 1952", "c. 1960", "1998–present"), the titles they held, a Markdown
biography, family links, and memorial and line-of-duty details, each with its
own visibility. Titles come from one managed list, so renaming a title
corrects every record. **Honor Roll** lists the line-of-duty deaths.

**Starting from the member list** _(2026-12-26)_ copies the name, badge number,
rank, dates of service and offices held, once. Enter a member's older offices
under **Earlier positions** on their profile first; holders of `history.manage`
can do that while the module is on. If the record changed after you opened the
service form, saving is refused and you are asked to reload.

**Members still serving** _(2026-12-31)_. **Member Records** (called **Past
Members** before) has tabs for **Everyone**, **Serving now** and **Past
members** for anyone with `history.manage`. **Serving now** lists the roster;
**Start record** begins a record so a biography can be written while the member
is still here. On their **Positions** tab, **Holds now** comes from the
membership record and cannot be edited in History. **Held before** is the
historian's to add to and correct.

**When a position changes hands** _(2026-12-31)_. If a tracked position passes
from one member to another, the overview shows **Position changes to confirm**
and the archive's keepers are notified. Each last day and first day starts as the
day the change was made. Correct it if the official day was different, then
select **Add to history**, or **Don't record this**. Nobody's access changes.
Choose what is tracked under **Titles, lists and clearance → Positions to
track**. Chief ranks and offices are on to start; other ranks and committees are
off.

**Members who leave** _(2026-12-21)_. When a member is dropped or recorded as deceased,
History starts a draft record for them, linked to their account, with their
name, badge number, rank and dates of service, and _(2026-12-26)_ the offices
and committees under **Earlier positions** on their profile, with the dates each
was held. A second spell in the same office is an entry of its own
_(2026-12-31)_; an office whose title you have retired goes in the period's notes. It never says why they left. The
Member Records list marks it **Added when they left** until you work on it, and
nobody but the archive's keepers sees it until you publish it. If a record is
already linked to that account, its service period is ended instead of a second
record being started. Members who left before this date, or while History was
off, are still added by hand with **Add person**.

**Members who come back** _(2026-12-21)_. Whoever manages the membership brings
them back from their profile: **Reactivate** for an archived member, **Change
status** for a dropped one, or **Undo drop** within a week of a drop
made by mistake. A death recorded by mistake can be undone at any time. With Reactivate and Change status, a member whose old rank and
roles had more access than the person bringing them back returns as a regular
member without them, and a chief gives back what they still need. Undo drop puts
them back as they were, so it is refused where the member's access goes beyond
the officer's own. Their history record stays and gains a new period of service.
Undoing a drop removes the record it started, unless somebody has already
worked on it.

**A person's page has tabs** _(2026-12-31)_: **Overview**, **Positions**,
**Events**, **Family**, **Photos and documents** and **Timeline**. **Edit
dates** on Overview changes when they joined and left. **Add a position** on
Positions records what they held and when, apart from those dates, and the same
position can be added again for a second spell in it. **Add to an event** on
Events puts them on an event, with what they did there, without opening the
event.

**Position dates** _(2026-11-21)_. Each position has optional **Held from** and
**Held to** dates (partial and approximate like any other date). A
title reaches the timeline only through its own "held from" date, never the
service period's start: someone who served 1950–1990 and was Chief from 1975
is not "Chief, 1950". Titles entered before 2026-11-21 have no dates until you
add them.

## Publication levels

<!-- video: 18-historian-01-job.mp4 -->
<!-- /video -->

People, photos, recordings, documents, events, apparatus, stations and
articles share one model:

| Level                    | Who can read it                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Draft**                | The historian, and anyone reviewing it for clearance                                                                                     |
| **Published to members** | Every signed-in member                                                                                                                   |
| **Public**               | Meant for the public, once cleared. The department's website shows it once its part is on ([Public website](#public-website-2026-11-24)) |

Every save asks for **Minor** or **Substantial**. A substantial edit to a
public item leaves the public copy as it was until it is cleared again. Only a
draft can be deleted. Publishing to members is direct. Publishing to the
public needs the department's **clearance list** — an ordered set of
positions — to clear the latest substantial change; with no list, it is
direct. The clearance list is set up under **Titles and clearance →
Clearance list**. A record sent through the list only for review still needs
clearing for the public before it can be published there.

## Importing a roster _(2026-11-13)_

<!-- video: 18-historian-04-import.mp4 -->
<!-- /video -->

**Member Records → Import**, or the **Import a roster** card (`history.manage`).

1. Select **Download template** for the columns, then **Choose CSV file**.
   The file can hold up to 5,000 people and 5 MB. Dates can be a year
   (`1952`), a month (`1952-06`, `June 1952`) or a day, with `c.` in front when
   approximate; `present` means still serving. Separate several titles with
   `;`.
2. The file becomes a draft under **In review**. Nothing reaches the archive
   yet. A draft left untouched for 30 days is deleted.
3. On **Review _file name_**, each line shows the server's suggestions, such
   as **Add to** an existing record or **Link to** a member account. Pick
   one, or select **New record**, **Skip**, **Another record…** or **Mark as**
   the same person as another line (someone who left and rejoined, or one
   person listed once for each title). Use
   **Correct values** to fix a cell, and **Undo decision** to start a row
   again.
4. **Accept clear suggestions** decides every row with exactly one
   suggestion and makes a new record of every row with none. Rows with
   several possible matches are left for you.
5. Under **Titles in this file**, answer each title your list does not hold,
   then select **Save title answers**. The answer is remembered next time.
6. Filter the rows with **All**, **Need a decision** and **With a problem**.
   **Import** stays greyed out until the **Still to do** list is empty.

New people start as drafts. On a finished import, **Remove this import's
records** deletes the records it created that nobody has edited, published,
linked or reviewed since, and lists the ones it kept and why.

## Merging two records _(2026-11-13)_

<!-- video: 18-historian-05-families.mp4 -->
<!-- /video -->

When one person was entered twice, open the record to keep and select
**Merge with…**. Find the other under **The other record**, choose what to
keep for each field that differs, and select **Merge**. Service periods,
family links, tags and the change history move to the kept record, and the
old address forwards to it. Two records linked to different member accounts
cannot be merged.

## Photos and media _(2026-11-13)_

<!-- video: 18-historian-07-photos.mp4 -->
<!-- /video -->

**Photos and Media** lists photos, audio and video. Filter by type, decade
and album.

- **Upload** (`history.manage`) takes up to 25 files at once with one
  catalogue (**Catalogue for every file**) and one set of tags (**People in
  every file**). A refused file is marked and the rest carry on. Every file
  becomes a draft.
- Photos are JPEG, PNG or WebP up to 20 MB. TIFF is refused; convert scans to
  JPEG or PNG. Audio is MP3, M4A, WAV or FLAC, and video MP4 or WebM, up to
  55 MB.
- Members see a copy with the location and camera details removed. Only the
  historian can download the **Original**.
- **Tags** point at past-member records. The item page shows each tagged
  person's **Photo-use consent**. Publishing an item that tags someone who
  declined or never answered asks first; it never blocks.

**Albums** group photos and documents in one order. Type a name under **New
album** and select **Create**. On the album, use **Add photos and
documents**, the arrows to reorder, **Edit name and description** to change
either, and **Show to members** to share it.

## Documents _(2026-11-14)_

<!-- video: 8fr-history-documents-vertical.mp4 -->

> **Short:** [Keep the Department's Papers](https://www.youtube.com/shorts/7AUx305DWco)

<!-- /video -->

<!-- video: 18-historian-08-papers.mp4 -->
<!-- /video -->

**Documents** holds letters, minutes, clippings and other papers. Each has a
**document type**, author or sender, recipient and an optional
transcription. Filter by type and decade, and search the text.

- **Upload** takes PDFs and scans (JPEG, PNG, WebP) up to 50 MB, 25 at a
  time. Word files and password-protected PDFs are refused; save them as a
  PDF first.
- **Catalogue for every file** and **People in every file** on the upload
  page apply to the whole batch. A file uploaded without a title is named
  after its file name.
- The file is also kept in a protected **History** folder in the Documents
  module, which only `history.manage` can open. It can be downloaded there
  but not renamed, moved or deleted, and
  nothing can be uploaded into that folder from Documents.
- **Open the PDF** (or **Open full size** for a scan) opens the members' copy
  in a new tab. That copy is rebuilt from the pages alone, so hidden
  metadata, scripts, attachments and photo location data never reach a
  reader. Only `history.manage` can download the original.
- **Search** covers the title, description, place, author, recipient,
  accession number, transcription and the text inside a PDF. A scan's words
  are found only through its transcription: there is no text recognition.

## Apparatus _(2026-11-21)_

<!-- video: 8fs-history-apparatus-timeline-vertical.mp4 -->

> **Short:** [The Trucks and Days That Made Us](https://www.youtube.com/shorts/VirncxlfgyM)

<!-- /video -->

**Apparatus** catalogues the department's engines and trucks, past and
present. These are History's own records, so the archive works with the
Apparatus module off and keeps a truck after the fleet deletes it. Filter by
**Type**, **Station**, **In service during** (a decade) and, for the keepers,
**Publication**.

**Add an apparatus** (`history.manage`): **Name** (the only required field),
**Type**, **Year built**, **Make**, **Model**, **Body builder**, **Pump
(GPM)**, **Tank (gallons)**, **Ladder (feet)**, **Into service** and **Out of
service** (partial or approximate dates), **What became of it**, **Where it is
now**, **Description**, **Source or donor**, **Accession number** and
**Research notes (Historian only)**. **Unit numbers** records each number it
carried, with its **Station**, **From** and **To**: Engine 1 from 1924,
Engine 3 from 1951. Changing anything a reader sees, unit numbers included, is
a substantial edit.

**Start from a truck in the fleet.** With the Apparatus module on, the new
apparatus form offers **Start from a truck in the fleet**: choose the
**Truck** and select **Start record**. Its name, type, year, make, model,
figures, unit number, in-service date and disposal are copied once, as a
draft. Nothing syncs afterwards, and no price, VIN, plate, financing or
maintenance figure is ever copied. A truck already in History is greyed out
(**already in History**): each truck can start one record.

The apparatus page shows its details, its unit numbers, a **Timeline** (into
and out of service, each change of unit number, its events) and the **Photos
and media** and **Documents** tagged with it. Photos and documents gain an
**Apparatus** section on their edit pages for that tagging; it asks no consent
question.

## Events _(2026-11-21)_

<!-- video: 18-historian-09-big-days.mp4 -->
<!-- /video -->

**Events** lists fires, openings, ceremonies and anything else worth keeping.
Filter by **Type**, **Station**, **Decade** and, for the keepers,
**Publication**.

**Add an event** (`history.manage`): **Title** and **Began** are required
(an undated event cannot go on the timeline); **Ended (if it ran over days or
years)**, **Type**, **Station**, **Place**, **What happened**, **Source or
donor** and **Research notes (Historian only)** are optional. **Type** and
**Station** each offer **Add a … to the list** for a missing entry. Then link:

- **People**: past-member records, each with an optional **Role** in your
  own words ("commanded", "injured").
- **Apparatus**: search by name, unit number or year.
- **Photos and documents**: **Add a photo, recording or film** and **Add a
  document** link items already in the archive.

There are **no fields for members of the public**. Name a civilian in **What
happened** only if the clearance list should check it before anything goes
public; otherwise keep the name in the research notes. A member reading an
event sees only the links they could open themselves: a draft person, truck,
photo or document is left out. Merging two person records moves their event
links.

## Timeline _(2026-11-21)_

<!-- video: 8fs-history-apparatus-timeline-vertical.mp4 -->

> **Short:** [The Trucks and Days That Made Us](https://www.youtube.com/shorts/VirncxlfgyM)

<!-- /video -->

<!-- video: 18-historian-10-timeline.mp4 -->
<!-- /video -->

**Timeline** shows events and milestones by decade, newest decade open; open
another to load it. Milestones are read from the records each time, so
correcting a record corrects the timeline:

| Milestone                                              | Shown to members when                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| **Apparatus into service** / **out of service**        | the apparatus is published to members                                                                            |
| **Line-of-duty death**                                 | the person is published **and** their **Date of death shown to** is Members or Public                            |
| **Title** (a title's start, e.g. a chief's term)       | the title is switched **On the timeline** in settings (off by default) and the held title has a "held from" date |
| **Station opened** / **Station closed** _(2026-12-07)_ | the station is published to members; a closing says what became of the building                                  |

Filters: **Event type** (narrows events only), **Show milestones as well as
events**, and a **Milestones** box for each kind. Your choices are remembered
in your browser. The archive's keepers also see drafts, badged.

## Today in history _(2026-11-21)_

<!-- video: 18-historian-10-timeline.mp4 -->
<!-- /video -->

A **Today in history** card lists entries dated to the exact day whose day and
month are today's (on the department's calendar), from earlier years, oldest
first: events, apparatus into and out of service, line-of-duty deaths and
switched-on title starts, under the same visibility rules as the timeline. A
date entered as a month or a year only never matches. An entry on 29 February
shows on 28 February in other years.

It is on the History overview, which says **Nothing in the archive happened on
this day.** when there is nothing, and on every member's **Dashboard** while
the module is on, where it hides itself on an empty day (or if it cannot
load).

## Articles _(2026-11-23)_

<!-- video: 8fq-articles-vertical.mp4 -->

> **Short:** [Write Your Department's History](https://www.youtube.com/shorts/343UuqWfCIA)

<!-- /video -->

<!-- video: 18-historian-11-article.mp4 -->
<!-- /video -->

**Articles** holds the archive's written pieces: a station's history, a past
chief's profile, the story of a fire. Every member reads the published ones;
**Write an article** needs `history.manage`. Search reads the title,
subtitle, summary and every word of the text and captions; **Order** is
**Recently updated** or **A to Z**, and the keepers also filter by
**Publication**.

An article has a **Title** (required), **Subtitle**, **Byline** (left blank
on a new article, it is the writer's name; a retired member with no account
can be named), **Summary** and a **Cover photo**. Its body, under **The
article**, is a list of blocks:

- **Add text**: the minutes' rich-text editor (two heading levels, bold,
  italic, underline, lists, quotes, links).
- **Add photo**: an archive photo, with its own **Caption** and a **Width**
  of **Full width** or **Half width**. A recording or film cannot be added,
  and there is no image inside the text. A photo deleted from the archive
  leaves its block reading **This photo is no longer in the archive** in the
  editor; readers skip it.

**In this article** links **People**, **Events**, **Apparatus**,
**Stations** _(2026-12-07)_ and **Documents**. **Sources** lists the linked documents and events and the
photos shown by itself; **Add a reference** adds a book, a newspaper of a
given date or an interview. **Research notes (Historian only)** are never
shown to readers and never printed.

Publication, minor and substantial edits, the change history and deleting a
draft work as for every record. The public copy only ever holds public
photos: while an article shows a photo that is not public, its page lists it
under **Photos not cleared for the public** and the article cannot be sent
for public clearance.

**PDF** and **Word** buttons on the article page download it for anyone who
can read it. The file holds that reader's page: the department's name and
logo, only the photos and links they may open, the sources, never the
research notes, and a footer of "Prepared by the department historian", the
date and the page number. Files are made on each request and not kept.

Person, event, apparatus, document and photo pages gain an **Articles**
section listing the articles that link to or show them. Articles are not on
the timeline or in "Today in history".

## Stations _(2026-12-07)_

<!-- video: 8ej-history-stations-vertical.mp4 -->

> **Short:** [Every Firehouse, Past and Present](https://www.youtube.com/shorts/JeNlEWlA0gk)

<!-- /video -->

**Stations** (`/history/stations`) holds the department's firehouses, past and
present. The old managed list of station names became these records in place:
every entry kept its id, so every event and unit number kept its station.
**Every existing station starts as a draft** after the upgrade, so members
cannot open its page until the Historian publishes it; its name keeps showing
on events and apparatus meanwhile. Stations publish like every other record
(draft, members, public through the clearance list), with no new permission.

**Browse.** **Search** (name, number, street, the names over time, the
description and current use), **Open during** (a decade) and, for the keepers,
**Publication**.

**Add a station** (`history.manage`): **Name** (required), **Number**,
**Address**, **Opened** and **Closed** (partial or approximate), **What became
of it** (**Still a fire station**, **Sold**, **Demolished**, **Put to another
use**, **A museum**, **Not known**), **In use today as**, **Description**,
**Source or donor** and **Research notes (Historian only)**. **Names over
time** holds each earlier or later name and number with **From** and **To**
(**Add a name**); search finds the station by any of them. Changing anything a
reader sees, names over time included, is substantial, and so is a rename
from the settings list, so a public station's new name waits for clearance.
_(2026-12-18, owner decision)_ The source and research notes are not: an edit
of only those, saved as Minor, reaches a public station's page at once, as for
photos, documents, apparatus and events. A station is made from its name first, then given its details: if the details
are refused (a closing before the opening), the draft exists with its name,
the form keeps what was typed, and the next save finishes it.

**From Facilities.** With the Facilities module on, **Start from a Facilities
record** copies a building's name, number and address once (**Start
record**); a building already used reads **already in History**. The edit
page's **Facilities record** section links an existing station to a building
(**Save link**, or **Not linked**). One station per building; nothing syncs;
only the keepers see the link, and it clears if the facility is deleted.

**The station page** shows the details and names over time, a **Timeline**
(opened, closed, the events held there), the **Apparatus** with a unit number
there, the **Photos and media** and **Documents** tagged with it, and the
**Articles** that link it, each as far as the reader may open them, a page at
a time (**Show more …**).

**Tags and links.** Photo and document edit pages gain a **Stations** section
and the article form a **Stations** picker under **In this article** (**Add a
station**); each change is substantial. An event's station and each unit
number's station link to the station page only for a reader who may open it;
anyone else sees the name as text.

**Delete and merge.** **Delete** works only on a draft nothing uses. Only a
draft can be merged away: its uses, tags, article links and names over time
move to the kept station, and its address, dates, description, notes and
change history are dropped.

**Public.** A **Stations** switch under **Public website**, off by default,
opens the portal's `/stations` routes and a Stations section on the built-in
public website. An event or apparatus made public before the upgrade names its
station as text until its public copy is refreshed: a minor edit does that
without new clearance.

## Public website _(2026-11-24)_

<!-- video: 8el-public-history-pages-vertical.mp4 -->

> **Short:** [Put Your History on the Website](https://www.youtube.com/shorts/40KRgVZ5hC0)

<!-- /video -->

<!-- video: 18-historian-13-share.mp4 -->
<!-- /video -->

The department's built-in website reads History directly
(`app/services/public_site_history.py`), and any other website reads it
through the **Public Portal** (`/api/public/v1/history`, with the portal's API
key in `X-API-Key`), so the portal's switch and key matter only to an outside
website _(2026-12-19)_. Only a record's cleared public copy is served, never
the live record.

**Titles, lists and clearance → Public website** (`history.manage` or
`settings.manage`):

- A note with **Open Public Portal settings** while the portal is off or
  has no active API key.
- **Show on the website**: **People**, **Honor Roll**, **Photos**,
  **Documents**, **Events**, **Apparatus**, **Stations** _(2026-12-07)_,
  **Articles**, **Timeline** and **Today in history**, all off to start. A part that is off answers 404.
- **What a website can call**: the feed, list and timeline addresses.

**"Today in history" widget**: one `<iframe>` line for the website, showing
today's entries, "This week in history" on a quiet day, or nothing. It may be
framed only by the websites listed under **Organization Settings → Forms**
(the list embedded forms use) and only while **Today in history** is on.
Choose a **Style** (**Follow the visitor's setting**, **Light**, **Dark**)
and **Show the department's name and logo**, then **Make a widget link** and
**Copy code**. The code is shown once; **Replace the link** stops the old one
at once, and **Remove the link** stops the widget.

A self-managed nginx in front of The Logbook needs the new
`/embed/history/` location; see
[UPGRADING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md).

## Settings

<!-- video: 18-historian-02-lists.mp4 -->
<!-- /video -->

**Titles, lists and clearance** (the page itself is headed **Titles and
Clearance**) holds the **Clearance list**, **Historical titles**, **Public
website** _(2026-11-24, see [above](#public-website-2026-11-24))_, **Sources
and donors** (shared by photos, documents, events and apparatus),
**Document types** and, since 2026-11-21, **Stations**, **Apparatus types**
and **Event types**. Each of the managed lists is kept like sources: typing over
an entry's name corrects every record, an entry in use is retired or merged, never
deleted, and each row shows how many records use it. A department starts
with a set of apparatus and event types; stations start empty. Since
2026-12-07 each station is also a record ([Stations](#stations-2026-12-07));
the **Stations** list gains **Open record** on each row and, beside
**Merge**, a warning that a merged draft's own details are dropped.

Each historical title has an **On the timeline** box, off for every title
until you tick it, which puts that title's start on the department timeline
for each person whose record dates it.

## Not yet

- No public pages inside the app: a website built on the Public Portal, or
  the built-in [Public Website](Public-Website) _(2026-12-03)_, shows the
  records. Website lists filter by decade only, with no text search and no
  RSS.
- Only the keepers write articles: no member submissions, no series.
- Apparatus and events cannot be merged: delete a duplicate while it is a
  draft.
- Stations do not record which members served there (owner decision, left
  for later).

---

**See also:** [Module Configuration](Configuration-Modules) | [Security & Audit Logging](Security-Audit-Logging)
