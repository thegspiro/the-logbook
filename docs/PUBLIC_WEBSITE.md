# Public Website

A website a department publishes for its own community, rendered by its
installation of The Logbook. It is separate from two things with similar names:

- The **Public Portal** ([PUBLIC_PORTAL_MODULE.md](./PUBLIC_PORTAL_MODULE.md))
  is a keyed JSON API for a website the department hosts somewhere else.
- **thelogbook.us** is the project's own documentation site and has nothing to
  do with any department.

It has nine pages: Home, About, History, Events, News, Minutes, Join us,
Support us and Contact. See
[What is not built yet](#what-is-not-built-yet).

## How it is served

The pages are plain HTML rendered by the backend
(`backend/app/api/public/site.py`, templates in
`backend/app/templates/public_site/`). They need no script, so search engines
and link previews read the same content a visitor does. The one script is on a
page with a form in its text, and only fits the form's frame to its height; see
[Forms, photos and buttons in the text](#forms-photos-and-buttons-in-the-text).

The website is served on **a port of its own**, not at the address members
sign in at:

| Deployment                                  | Setting            | Default host port | Container port |
| ------------------------------------------- | ------------------ | ----------------- | -------------- |
| Docker Compose                              | `PUBLIC_SITE_PORT` | 3002              | 8080           |
| Unraid (compose or image)                   | `PUBLIC_SITE_PORT` | 7882              | 8080           |
| Host install (`setup-ssl.sh --traditional`) | none               | 127.0.0.1:3002    | n/a            |

The web container's nginx has a second listener for it
(`frontend/nginx.conf`). That listener hands every path to the backend's
`/public-site` router and nothing else: the API and the members' application
are not reachable through it, and it accepts only `GET` and `HEAD`. Because
the website has its own address, it shares no origin and no cookie with the
members' application.

Until a department switches its website on, every path on the port answers a
bare `404 Not found` that names nobody.

## Switching it on

**Administration → Organization Settings → Public Website**
(`/admin/public-website`). It needs the
`settings.manage` permission and the Public Information module.

The editor has a screen for each page of the website (`?tab=pages&page=about`),
one for its **Look** and an **Overview** with the Publish switch, the address
and a picture of each page with its switch. Beside the boxes on a page's screen
is that page as it will look with the changes in them, saved or not; see
[Previewing it](#previewing-it). The screens share one form and one **Save
changes**; a page's photo is on that page's screen and is saved on its own.

| Setting             | What it does                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publish the website | The master switch. Off, nothing is served.                                                                                                       |
| Look                | One of four themes: Classic, Modern, Heritage or Fire station. See [The Fire station look](#the-fire-station-look).                              |
| Apparatus colors    | With the Fire station look: the colors of the engine and bay doors, and a name on the cab.                                                       |
| Photos              | One for each of five places, saved apart from the rest. See [Photos](#photos).                                                                   |
| Emergency notice    | A band at the top of every page, for example "In an emergency, call 911."                                                                        |
| Tagline             | One line under the department's name. Also the page description.                                                                                 |
| Welcome text        | Paragraphs on the home page.                                                                                                                     |
| About page          | Its own switch, and its text.                                                                                                                    |
| Contact page        | Its own switch, optional **Contact text**, and one switch each for phone, email and address.                                                     |
| Member sign-in link | A footer link to the members' address (`FRONTEND_URL`). Off by default.                                                                          |
| Website address     | Where the public reaches the website. See [The website's address](#the-websites-address).                                                        |
| Events page         | Its own switch, and an optional program request form to link.                                                                                    |
| Join page           | Its own switch, its text, and an optional membership interest form to link.                                                                      |
| News page           | Its own switch, and **Write and manage posts**. See [News](#news).                                                                               |
| Minutes page        | Its own switch. Shows only minutes the department posts publicly. See [Minutes](#minutes).                                                       |
| History pages       | One switch for every History page. Shows only what History made public. See [History](#history).                                                 |
| Support page        | Its own switch, **Support text**, a **PayPal link**, **Venmo link** and **Zeffy link**, and **List fundraising goals**. See [Support](#support). |

Everything is off until somebody turns it on. Publishing and taking the
website down each ask for confirmation, and each change is written to the
audit log (which fields changed and where the switches stand, not the text).

**Contact details are not typed here.** They are the department's own record
(Organization Settings: phone, email, and the physical address, or the mailing
address when no separate physical one is kept). The settings screen shows what
the record holds beside each switch.

**All text is plain text**, with [forms, photos and buttons](#forms-photos-and-buttons-in-the-text)
between its paragraphs. A blank line starts a new paragraph. Nothing a
department types is treated as markup: the templates escape every value.

The department's logo, when one is uploaded, appears in the header.

The menu lists the pages in this order: Home, About, History, Events, News,
Minutes, Join us, Support us, Contact. A page that is switched off (or, for
Minutes and History, has nothing it may show) is left out of the menu and
the sitemap and answers "Page not found". The home page adds a card for each
page that is on: **Our history** (**Explore our history**) and **Support
us** (**Ways to give**) joined the About, events, news, Join and Contact
cards on 2026-12-02.

### The Fire station look

The home page is drawn as the front of a station: a bay door standing open
above the department's name, then a bay for each of joining, a visit and
support. With no photo, a drawn engine, turnout coat, extinguisher and boot
fill the bays, so a department with nothing to upload still has a finished
page. The other pages share the header, footer and type.

**Colors.** Apparatus are not all red, so a department sets its own: engine
body, engine cab, stripe and bay door, starting from one of eight sets. Up
to 16 characters go across the cab as its name. A color left unset is the
first set's (red and white).

The department picks any color; the page keeps itself readable.
`app/services/public_site_station.py` darkens the door color until it reads
at 7:1 before using it for links and headings, picks black or white for the
cab name, and lifts a black engine enough to stand off the dark bay behind
it. The colors are served in a stylesheet of their own
(`/assets/station-look`), since the pages allow no inline style.

Its two typefaces (Sofia Sans and Sofia Sans Extra Condensed, SIL Open Font
License) are served by the website, so a visitor's browser asks nobody else
for them.

### Photos

A photo can go in five places: the home page, Join us, Ask us to visit (on
the Events page), Support us and About. Each news post can have one of its
own, added on the News posts screen. Every look shows them; the Fire station
look also uses the Join, visit and Support photos on its home page.

- JPEG, PNG or WebP, up to 15 MB. The file is scanned for malware, then
  redrawn as WebP in two sizes. The original is not kept, and neither is what
  a camera writes into it, such as where it was taken.
- Each needs a description, read aloud to a visitor who cannot see it.
- **Part to keep in view** says which side survives when a frame trims it.
- A photo is saved as it is added, apart from the settings form, and each
  change is written to the audit log.
- A photo is served only while something on the website shows it. It stops
  answering when its page is switched off, when its post is a draft or still
  scheduled, and at its old address once it is replaced.

Photos are stored in the database (`public_site_photos`), so they are in its
backup. A department should have the agreement of anyone who can be
recognized; the upload screen says so.

### Events

The Events page lists upcoming events of four types: public education,
fundraiser, ceremony and social. That is the same rule the anonymous
`GET /api/v1/events/public-calendar` endpoint uses, and both read it from
`app/services/public_events.py`. An event is public by its type; there is no
per-event switch. Drafts, cancelled events, events that have ended, and
every other type (training, business meetings and so on) are never shown.
The page lists at most the next 50.

Each event shows its title, its time in the department's timezone, its
location and location details, its type and its description. The home page
previews the next three.

**Except an event made from an outreach request** _(2026-12-07, #5010)_.
Scheduling a request writes the requester's name into the event's title and
their intake text into its description. An event linked to a request, or
whose description still begins "Public outreach event request from " (a
duplicate of one), is returned by `upcoming_public_events` as **Community
outreach event** with no description, location or location details, on the
page, the home preview and the anonymous calendar endpoint alike. The stored
event and every signed-in view are unchanged, so nothing was migrated.
`EventService.duplicate_event` applies the same rule to a copy: a duplicate of
such an event is a draft titled "Community outreach event" with no
description or location, because it is not linked to the request and could
otherwise be published with the intake text. With none coming up the page says "No public events
are scheduled right now." A linked program request form adds an **Ask us to
visit** box with a **Request a visit or program** button under the list.

### Join us

The Join page shows the **Join text** and, when a membership interest form is
linked, a **Tell us you are interested** button. With neither, it says
"Details about joining will be posted here soon."

The website itself records nothing about the visitor. Whether a submission
becomes an applicant is decided by the linked form: a form carrying the
**Membership Interest** integration creates a prospective member in the
pipeline one of whose stages names that form, or in the department's default
pipeline when none does (`FormsService._process_membership_interest`).

### News

**Administration → Organization Settings → Public Website → Write and manage
posts** opens **Website News** (`/admin/public-website/news`). A post is a
title (up to 200 characters) and plain text (up to 20,000), and is either a
draft or published. **New post** opens the editor, whose **Status** is
**Draft** or **Published**; each post in the list has **Edit**, **Publish** (or
**Take back to draft**) and **Delete**, which asks first. While the website is
unpublished or the News page is off, the screen says no post is on the website.

- A post is on the website only while it is **published** and the **News page
  switch** is on. A draft is never shown.
- The News page lists posts newest first, ten to a page. Each post has a page
  of its own, the home page previews the latest three, and the sitemap names
  each published post.
- **The news has an RSS feed** (2026-12-09) at `/news/feed.xml`: the twenty
  newest posts that are on the website, each with its title, date, address
  and opening lines. Every page names the feed for browsers and feed readers,
  and the News page links to it. A feed is read away from the website, so its
  links are full addresses: there is no feed, and no link to one, until
  **Website address** is filled in.
- A post's address (`/news/<slug>`) is made from its title when it is first
  saved and **never changes**, so a link that has been shared keeps working
  when the title is corrected. Two posts with the same title get `-2`, `-3`.
- A post is dated the first time it is published. Taking it back to draft and
  publishing it again keeps that date, so it does not jump to the top.
- **A published post can be given a time to appear** (2026-12-09). With
  **Status** set to **Published**, **Appears on the website** takes a date and
  time in the department's time zone; left empty, the post is published now.
  Until its time the post is listed in Website News as **Scheduled for …** and
  is on no public page, the home page or the sitemap. It appears by itself:
  the pages compare the time with the clock each time they are read, so no
  background task is involved and none can run late. A waiting post can be
  re-timed, published at once with **Publish now**, or taken back to draft,
  which forgets the time. A post that has already been on the website keeps
  its date and cannot be given a new time. `POST` and `PATCH
/api/v1/public-site/posts` take `publish_at` (UTC) and answer with
  `scheduled`.
- Deleting a post removes it for good; its address then answers "Page not
  found".
- **Website News lists the 50 most recently written posts** ("Showing the
  newest 50 of N posts"). **Load more** adds the next 50, so an older post can
  still be edited, unpublished or deleted.

Posts are written by holders of `settings.manage`, the same permission as the
rest of these settings. Creating, changing and deleting a post are written to
the audit log by post id, address and state, not by title or text.

### Minutes

The Minutes page shows the meeting minutes the department has **posted
publicly**, and nothing else. Two things must both be true:

1. the department posts its minutes publicly. That is its own decision, made
   in the Minutes module's settings (public posting), and it is the same
   setting that governs the existing `/public/minutes` page;
2. the website's **Minutes page** switch is on.

The website's switch can hide the minutes from the website. It cannot show
anything the department's setting holds back: with public posting off the page
answers "Page not found" and is left out of the menu and the sitemap, whatever
the switch says, and the settings screen says so.

What is shown is the **public copy** the Minutes module made when the minutes
were published, read through that module's own service on every request. So a
copy that is withdrawn, public posting being switched off, the Minutes module
being switched off, and the separate rules for executive-session minutes and
_(2026-12-24)_ for private meetings all take effect on the website at once. A
private meeting's minutes appear only while that meeting's **When final minutes
are approved, publish to** includes the public minutes page.

The page is headed **Meeting minutes** and lists the meetings newest first,
twenty to a page, with **Newer meetings** and **Older meetings** links. Each
line shows the meeting's title, its kind and date, and "These minutes are
being corrected." while a correction is under way. With nothing posted it
says "No minutes have been posted yet. Please check back soon." Each set of
minutes has a page of its own at `/minutes/<id>` showing what the public copy
holds: the meeting details, attendance and the officers present, sections,
motions, action items, closed sessions (their stated reason, authority and
times), election results and the adoption record. While a correction is under way that page says "These
minutes are being corrected. The corrected version will replace this one."

A motion's result and an action item's status are printed in words, as the
minutes PDF words them: a motion reads "Passed · Vote 19-2" and an action
item ends "— In progress" (`_status_words` in `app/api/public/site.py`).
Before 2026-12-20 the page printed the stored values, "passed" and
"in_progress".

The settings screen warns, while the department does not post minutes
publicly: "Your department does not post its minutes publicly, so this page
is not on the website whatever this switch says. That is decided in the
Minutes settings, under public posting."

A rich-text section of minutes is one of two places the website shows
formatting (a person's biography, under History, is the other). It is passed
through the Minutes module's allowlist sanitizer again when the page is drawn;
every other part of the minutes is shown as plain text.

### History

The History pages show what the department's **History** module has already
made public. The website decides nothing about History itself. Three things
must all be true for a History page to be served:

1. the History module is on;
2. History has that part switched on in its own public website settings
   (History → Settings), the same switches that govern the portal API;
3. the website's **History pages** switch is on.

The website's switch can hide History from the website. It cannot show a part
History has switched off, and the settings screen says so while History has
no part on.

| Page                   | History's own switch | Shows                                                                   |
| ---------------------- | -------------------- | ----------------------------------------------------------------------- |
| `/history`             | any of them          | "Today in history" (or this week's anniversaries) and links to the rest |
| `/history/timeline`    | Timeline             | Dated entries a decade at a time, oldest first (`?decade=1950`)         |
| `/history/honor-roll`  | Honor roll           | Members who died in the line of duty, in order of their deaths          |
| `/history/people`      | People               | People whose records are public, by surname, fifty to a page            |
| `/history/people/<id>` | People               | One person's public record                                              |
| `/history/articles`    | Articles             | Articles, newest first, and each article with its photos and a PDF      |
| `/history/events`      | Events               | Events, oldest first, and each event with the records it links          |
| `/history/photos`      | Photos               | Photos, recordings and films, oldest first, and each one's page         |
| `/history/documents`   | Documents            | Documents, oldest first, and each one's page with its readable copy     |
| `/history/apparatus`   | Apparatus            | Apparatus, by the date it entered service, and each one's page          |
| `/history/stations`    | Stations             | Stations, by the date each opened, and each one's page _(2026-12-07)_   |

The `/history` page is headed **Our history**. It shows "Today in history"
(or this week's anniversaries) when anything falls on the date, then a link
to each part that is on. With nothing for the week and no part on it says
"Nothing in our history falls on this week. Please check back soon."

The settings screen warns, while History has no part switched on: "History
has no part switched on for the public, so there is no History page on the
website whatever this switch says. That is decided in History, under its
public website settings."

The last six each list twenty-four records to a page and give every record
a page of its own at `/history/<part>/<id>`.

An article's date is the department's calendar date, in its own time zone
_(2026-12-03)_: an article published at 20:30 on 2 December in New York reads
2 December, not the UTC date. The timeline takes any decade (`?decade=1640`), so
an archive reaching back before 1700 links pages that open; a decade with no
entries is the website's Not Found page.

A mangled `?page=` or `?decade=` (`?page=abc`, `?page=0`, `?decade=1645`) on
`/news`, `/minutes` or the History list and timeline pages is the website's own
Not Found page too _(2026-12-05, PP8-1)_, not the app's JSON error; while the
website is switched off it is the bare 404, as for every other path.

Everything is read from each record's **cleared public copy**, through the
same service the portal API uses, so a draft, a withdrawn record, a
member-only field or an edit still waiting on the clearance list never reaches
a page, and a change in History takes effect on the next request. With the
Honor roll on and People off, the fallen are named and nobody has a page of
their own. The portal API does not need to be on.

A record links to another record (an event to its photos, an article to its
documents, a timeline line to its event) only when that record is itself
public and its part of History is on.

A biography is written in Markdown and is rendered by the archive's own
renderer, which allows no raw HTML and no images and cleans its output against
an allowlist. An article's text is cleaned against the archive's allowlist in
the same way. Every other value is shown as plain text.

#### Files

A photo, a document's readable copy and an article's PDF are served at
`/history/files/<token>`, where the token is the **signed link** History
already issues for the portal API: it names one copy of one record and expires
after a day. The signature only says the link was issued. On every request the
record is checked again by History's own rule (still public, its part still on)
and the website's History switch is checked on top, so withdrawing a photo or
switching a part off closes its file at once. Any failure is a 404.

Only the copies History makes for the public are ever served: a photo's
display copy and thumbnail, a document's cleaned copy. An original is never
served. Recordings and films are listed with their details but not played, as
on the portal API (owner decision, 2026-11-24). An article's own photos show
with the Photos part off, because they are part of the article.

### Support

The Support page shows the department's own text and a button for each
donation page it has linked: **PayPal**, **Venmo** and **Zeffy**. Each button
opens the department's page at that service. The website takes no payment and
holds no payment details.

The page is headed **Support** followed by the department's name. Each
button reads **Give with PayPal**, **Give with Venmo** or **Give with
Zeffy**, in that order, with "Each button opens the department's page at that
service. This website takes no payment itself." beneath. With no text and no
link it says "Ways to support the department will be posted here soon."

#### Fundraising goals

_(2026-12-05)_ The Support page can list the department's fundraising
campaigns under **What we are raising for**, above the buttons. A campaign is
listed only while all five of these are true:

| Where it is decided                        | What must be true                                  |
| ------------------------------------------ | -------------------------------------------------- |
| Organization settings                      | the Grants & Fundraising module is on              |
| Public website settings, **Support page**  | **List fundraising goals** is on                   |
| The campaign's card, **Public website**    | **Show this campaign on the public website** is on |
| The campaign's card, **Status**            | the campaign is **Active**                         |
| The campaign's **start** and **end dates** | today is within them, on the department's calendar |

A marked campaign shows its name and description. Its money is three separate
choices on the same dialog, all off until somebody with `fundraising.manage`
ticks them:

| Choice                     | What the page prints                                                  |
| -------------------------- | --------------------------------------------------------------------- |
| **Show the goal**          | "Goal: $25,000"                                                       |
| **Show the amount raised** | "$18,400 raised so far", or "$18,400 raised of $25,000" with the goal |
| **Show a progress bar**    | a bar and "73% of the goal", only while **Show the goal** is on       |

The bar needs the goal because it would give a hidden one away: the goal
follows from the amount raised and the percentage. A campaign's end date counts
in full, and the campaign leaves the website the day after without anybody
closing it.

The amount raised is the campaign's own total, the figure the Campaigns screen
shows: completed donations, plus what linked fundraising events made after
expenses _(2026-12-26)_. The percentage is rounded down, so a bar
reads 100% only once the goal is met; past the goal the bar is full and the
percentage is the true one. A campaign with no goal has no goal line and no
bar. Amounts are written in whole dollars where there are no cents. Campaigns
are listed soonest to end first, at most twenty-four.

_(2026-12-09)_ **Each listed campaign also has a page of its own**, at
`/support/<address>`, linked from its card on the Support page. It prints the
same name, description and chosen figures, the donation buttons, and the
approved donor names. The rule is the Support page's, with nothing added: the
page is there while the campaign is listed and answers "Page not found" the
moment it is not (completed, paused, outside its dates, unmarked, deleted, or
either switch off), and the sitemap names it only while it is there.

The address is cut from the campaign's name when the campaign is made
("A New Engine" becomes `/support/a-new-engine`) and **never changes**, so a
link on a flyer keeps working when the campaign is renamed. Two campaigns
with one name get `-2`, `-3`. A deleted campaign keeps its address, so the
address can never come to show a different campaign. The campaign's **Public
website** control shows the address once the campaign is marked. Campaigns
made before this was built were given theirs by the upgrade, oldest first.

What is said about donors is a fourth choice on the same dialog, and it starts
at nothing:

| Choice                               | What the page prints                                        |
| ------------------------------------ | ----------------------------------------------------------- |
| **Say nothing about donors**         | nothing                                                     |
| **Show the number of gifts**         | "42 gifts so far": completed gifts, anonymous ones included |
| **Show the names you have approved** | **With thanks to** and the approved names                   |

The number of gifts is printed on the Support page and on the campaign's own
page. The names are printed on the campaign's own page only (owner decision,
2026-12-09), so the Support page stays short however many people gave.

A name is shown only after somebody with `fundraising.manage` approves it, in
**Names to review** on the same dialog. A donor's name is free text, typed by
whoever recorded the gift or by the donor at a payment provider, so nothing
reaches the public unread. The list offers each completed gift that carries a
name: the name typed on the gift, or the linked donor's where the gift has
none. Where the donor asked to be named differently ("The Smith Family"), type
that under **Name to show publicly** on the gift; it is then the name offered
instead, and it waits for approval like any other. Changing or clearing it
after approval sends the gift back to review. So does moving the gift to a
different donor or campaign, or marking the gift or its donor anonymous and
later un-marking it, whatever name it then offers. Each can be approved or declined, and an approved one can be taken down
again with **Stop showing**. A decision is saved as it is made.

Several names can be decided together: tick them, or tick **Select all
waiting**, then **Approve selected** or **Decline selected**. Each name is sent
with the text shown in the list. A gift whose name changed after the list was
loaded, or that was marked anonymous or refunded meanwhile, is left as it was;
the others are saved, the dialog says how many were left, and the list reloads.

**When names are waiting.** For a campaign that is marked for the website, set
to show names and not completed or cancelled, the Campaigns page says how many
names are waiting for review, at the top and beside the campaign's **Public
website** button, to anyone holding `fundraising.manage`. Those members are
also sent one email a day giving the number waiting on each campaign. The
email carries no donor's name. A member is emailed only when something is
waiting that an earlier email to them did not cover: a new gift, or a name
edited since. It is part of **Grants and fundraising reminders** in each
member's email preferences, so a member can turn it off and a department can
make it required. It is sent by the daily `grant_reminders` scheduled task.

- A gift marked anonymous, or from a donor marked anonymous, is never offered
  for review and never named, including one approved before it was marked.
- The decision is kept against the exact text reviewed. A name edited after
  approval goes back to waiting and leaves the page until it is approved again.
- Names are printed alphabetically, each once, with no amount and no date, so
  the order says nothing about who gave what or when.
- A refunded or pending gift is neither counted nor named.
- _(2026-12-09)_ The newest 2,000 gifts of each campaign are read, for the
  review list and for the page alike (500 before), and one batch decision
  takes up to 2,000 names. Each campaign is read on its own, so a campaign
  with many recent gifts cannot push another campaign's approved names off.
  Older gifts beyond the 2,000 are not read.
- While a campaign has only a few gifts, the amount raised beside a count or a
  short list of names can tell a reader what one person gave. The dialog says
  so when both are chosen; the department decides.

The settings screen warns while there is
nothing to list: "No active campaign is marked for the public website, so no
goal is listed whatever this switch says. That is chosen on each campaign, in
Fundraising." The goals live on the Support page, so they appear only while
that page is on.

Each link is checked when it is saved: it must be an `https` address on that
provider's own domain (`paypal.com` or `paypal.me`; `venmo.com`; `zeffy.com`),
or a name beneath it such as `www.paypal.com`, so a button named for a
provider cannot lead anywhere else. A link left empty shows no button. A link
that fails is refused on its field and nothing is saved:

| Problem                                         | Message                                                                                              |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Wrong domain, not `https`, or not a web address | "Enter the address of your PayPal page, starting with https://paypal.com" (Venmo and Zeffy likewise) |
| A space or line break in it                     | "The PayPal link cannot contain spaces or line breaks"                                               |
| A user name, password or port in it             | "The PayPal link cannot include sign-in details or a port number"                                    |

**Support text** is plain text, up to 5,000 characters; each link up to 255.

### Forms, photos and buttons in the text

**Insert a form, photo or button**, under every text box in the editor and under a
news post's text (2026-12-28), places one of three things where the cursor is:

- **Form**: one of the department's published, public forms. Visitors fill it
  in on the page itself, and it is saved like any other answer to that form.
- **Photo**: a JPEG, PNG or WebP up to 15 MB, with a description for people who
  cannot see it. It is shown whole, never trimmed.
- **Button**: a link to another page of the website, or to a web address that
  starts with `https://`. Its words are up to 60 characters.

In the editor each is a card between two boxes of text, with buttons to move it
up or down, change it or remove it. In the stored text it is a paragraph of its
own, `[[form <form id>]]`, `[[photo <photo id> <description>]]` or `[[button <page or address> <words>]]`; a save
that would store a broken one, or a form the public cannot open, is refused. One
text holds up to 20 of them. The news feed and the opening lines of a post leave them out.

A photo is sent when **Insert** is pressed and goes on the website with **Save
changes**. Its address answers only while a text on the website has it: a page
that is switched on, or a post that is published. One that no saved text names is
deleted when another photo is inserted a day or more after it was sent.

A form is a page of the members' application, shown in a frame
(`/embed/f/<code>`). It is shown there only while the website is published, the
Public Information module is on, and both the **Website address** and
`FRONTEND_URL` start with `https://`. Otherwise, and for a form that needs a
sign-in, the page has a button that opens the form instead. A form that is
unpublished, deleted or no longer public is left out, and so is a button to a
page that is switched off. The preview says so where one is missing.

The department's own website needs no **Allow embedding** on the form and no
entry in Settings → Forms: placing the form is the permission. Its address may
frame a published, public form while it is placed on a page that is on, or in
a published news post, and no other form.

A visitor's browser must be able to reach the members' address to show a form,
which makes that address public, as a linked form does. Under each form is
**Open this form on a page of its own**, for a visitor whose browser does not
show it.

### Forms the website links to

The Join page and the Events page can each link to one of the department's
**published, public forms** (Forms module), for example a membership interest
form and a program request form. The settings screen offers only forms the
public can open.

A public form is a page of the members' application (`/f/<code>`), so the link
goes to the members' address and makes that address public. A link is written
only while all of these hold, checked on every page view: the form is still
published and public, the Forms module is on, and `FRONTEND_URL` is a web
address. Otherwise the page shows no button.

### The website's address

The application cannot tell what address the public uses: the proxy in front
decides that. Once **Website address** is filled in (for example
`https://www.example.org`, with nothing after the domain name):

- each page carries a canonical link and `og:url` for its own address;
- `/sitemap.xml` lists the pages that are switched on;
- `robots.txt` points to the sitemap;
- `/news/feed.xml` is served while the News page is on.

Left empty, none of the four is written.

## Pointing your public address at it

Point the public hostname (for example `www.yourdepartment.org`) at the public
website port, using whatever already sits in front of the installation.

- **Nginx Proxy Manager, SWAG, Traefik, Caddy:** add a proxy host for the
  public hostname that forwards to `http://<server>:<PUBLIC_SITE_PORT>`, with
  its own certificate.
- **Cloudflare Tunnel:** add a public hostname whose service is
  `http://<server>:<PUBLIC_SITE_PORT>`.
- **AWS Application Load Balancer:** add a target group on the public website
  port and a host-header rule that sends the public hostname to it.
- **Host-installed nginx, or the Compose `production` profile:** copy
  `infrastructure/nginx/public-site.conf.example`, set the hostname and
  certificate paths, and load it beside the main site configuration. The file's
  header says what to change for each layout. Under `docker-compose.proxy.yml`
  the web container publishes no ports, so the example's upstream must be
  `frontend:8080`.

The proxy in front should pass `X-Forwarded-For` and `X-Forwarded-Proto`, as
it does for the members' address. Leave the port unpublished, or firewalled,
if the department does not want a public website; with the website switched
off it serves nothing either way.

## Previewing it

The editor draws the page being edited beside its boxes, with the changes in
them, and redraws it when typing pauses. **Phone** and **Computer** choose the
width it is drawn at. On a narrow screen it opens from **See the page with your
changes**. The pictures on the Overview are drawn the same way. A page that is
switched off is still drawn on its own screen, so it can be written before it
is shown. A page with nothing public to show (Minutes, History) is not.

Nothing in it is saved: the browser sends the form to
`POST /api/v1/public-site/draft-page`, which answers with that one page as
HTML, and the editor shows it in a frame that runs no script and takes no
clicks. Settings a save would refuse are refused there too, and the last
picture stays with the reason above it.

**Preview website** on the settings screen opens the website in a browser tab
of its own, whether or not it is published. On the screen of a page that is
saved as on, the button is **Preview this page** and opens that page. It shows the settings as they
were last saved, with a band across the top saying it is a preview, and its
links stay inside the preview. It sets aside the Publish switch and nothing
else: a page that is switched off is not previewed, and a news post that is
not public is on no page of it.

A draft or a scheduled post has a **Preview** button of its own on the News
posts screen, which shows that one post as its page will look.

All of these need `settings.manage`, like the settings themselves. A preview is
served by the members' application (`/api/v1/public-site/preview/…` and
`/api/v1/public-site/post-preview/<post id>`), to a signed-in member, for that
member's own department. It never changes what the public address answers.

Things to know:

- The public pages are otherwise kept off the members' address altogether. A
  previewed page is the one exception, so it is sent with a policy that lets
  it load the website's own stylesheets, fonts and images and nothing else: no
  script, no form, no frame. A form in the page's text is therefore drawn there
  as a picture of its questions. It is also marked `noindex` and names no
  canonical address.
- A sign-in lasts 30 minutes between renewals, and a browser tab cannot renew
  it the way the application does. The button renews it before the tab opens.
  A preview tab left open past that answers "Could not validate credentials" on its next
  link; open the preview again from the settings screen.
- A preview links the stylesheet at `/assets/site-stylesheet`, the same file
  as `/assets/site.css`. The bundled web server answers any members' address
  ending in `.css` from its own files, ahead of the API, so the usual address
  would not reach the application there.
- The feed, the sitemap and `robots.txt` in a preview are what the public
  address would serve once the website is published, with the website's
  public address in them. While it is switched off the public address
  answers them as it does every other address: `robots.txt` keeps search
  engines out, and the feed and the sitemap are not found.

## Security notes

- Anonymous and read-only. Rate limited per address (900 requests a minute: a page brings its
  photos, fonts and stylesheets with it, and a whole household shares one
  address).
- Served only on a deployment with **exactly one** department. A visitor
  carries no department, so with two or more the website answers 404 rather
  than choose one. The settings screen says so when this applies.
- Pages are `Cache-Control: no-store`, so switching the website or a page off
  takes effect at once. The stylesheets, fonts, logo and photos are addressed by a digest of
  their content and cached for a long time.
- The listener sends its own Content-Security-Policy:
  `default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'`, with no script
  source at all. A page with a form in its text also gets `script-src 'self'`
  and a `frame-src` naming the members' address, and nothing else: the backend
  names that address in an `X-Public-Site-Frames` header, which nginx turns into
  the policy and does not pass on.
- That one script is `/assets/form-frames.js`. It listens for the form's height
  and accepts it only from the frame it placed, at the members' address.
- `robots.txt` allows crawling while the website is on and disallows it while
  it is off.

## What is not built yet

Every stage decided with the owner on 2026-11-26 is built; History was the
last.

Not built: custom pages or a page builder (the owner chose fixed sections
with switches), formatted text, a page for each event, a
per-event "show on the website" switch, a permission of its own for writing posts,
donations taken on the website itself, and more than one photo side by side.
