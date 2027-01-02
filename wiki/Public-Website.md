# Public Website

_Added 2026-11-26 (#4732); Events, Join us and the website address
2026-11-30 (#4791); News posts 2026-11-30 (#4802); Minutes and Support
2026-12-02 (#4868); History 2026-12-02 and 2026-12-03 (#4872, #4878)._ A website your department publishes for its
community, drawn and served by your own installation of The Logbook. The full
reference, including the server steps, is
[`docs/PUBLIC_WEBSITE.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/PUBLIC_WEBSITE.md).

It is not the **Public Portal**. The portal is a keyed data feed for a website
the department hosts somewhere else; the Public Website is a website The
Logbook serves itself. Both live under **Administration → Organization
Settings**, and both need the **Public Information** module.

## What is on it

<!-- video: 8ek-public-minutes-page-vertical.mp4 -->

> **Short:** [Put Your Minutes on the Website](https://www.youtube.com/shorts/zoqdgDnBv7E)

<!-- /video -->

<!-- video: 8fg-website-events-page-vertical.mp4 -->

> **Short:** [Your Events on the Public Website](https://www.youtube.com/shorts/T4qHDp8sO04)

<!-- /video -->

Nine pages, in menu order: **Home**, **About**, **History**, **Events**,
**News**, **Minutes**, **Join us**, **Support us** and **Contact**. Every page
but Home has its own switch. There are no custom pages or formatted text:
the owner chose fixed sections with switches.

- _(2026-12-26)_ **Photos.** One each for the home page, Join us, the visit
  request, Support us and About, and one for each news post. Any look shows
  them.
- _(2026-12-26)_ **Fire station** is a fourth look: the home page is the front
  of a station, with an engine and bay doors drawn in the department's own
  **apparatus colors** and its name on the cab.

- **Events** lists the next upcoming events (up to 50) of four types: public
  education, fundraiser, ceremony and social. An event is public by its type;
  there is no per-event switch, so drafts and cancelled events are the only
  ones of those types held back. The home page shows the next three.
  _(2026-12-07, #5010)_ An event linked to an outreach request, or whose
  description still begins "Public outreach event request from " (a copy of
  one), is listed as **Community outreach event** with no description,
  location or location details, on the Events page, the home preview and
  the anonymous calendar API (`public_events.private_outreach_event`).
  Scheduling copies the requester's name and intake text into that event, and
  the public site was showing them. Nothing is stored differently, so no
  migration; admin and member views are unchanged. **Duplicate Event** on
  such an event now gives a draft titled `Community outreach event` with no
  description or location (`EventService.duplicate_event`), since a copy is
  not linked to the request.
  _(2026-12-16, #5378)_ One rule now serves every anonymous reader
  (`app/services/public_events.py`): the website, the public calendar API
  and the Public Portal's `GET /api/public/v1/events/public`. The portal
  kept its own query until then, listed **Public Education** only, and
  published an outreach request's title and description verbatim; it now
  lists all four types and the **Community outreach event** form, with its
  `limit`/`offset` paging. A place picked from the department's locations
  is now published by its name on all three; before, only the free-text
  **Other** box was read, so an open house at a station showed no place.
  A public event stays listed until it ends, not until it
  starts _(2026-12-22, PP2-11)_.
- **News** lists published posts newest first, ten to a page, each with a page
  of its own at `/news/<address>`. The home page shows the latest three.
- **Join us** shows the department's join text and, optionally, a button to a
  public membership interest form.
- **Minutes** _(2026-12-02)_ lists the minutes the department **posts
  publicly** (the Minutes module's own public posting setting), newest
  first, twenty to a page, each on a page of its own. The website's switch
  can hide them; it cannot show minutes that were not posted publicly. A
  withdrawn copy, or public posting switched off, takes effect at once.
  Motion results and action-item statuses print in words ("Passed",
  "In progress"), not as the stored values, since 2026-12-20.
- **History** _(2026-12-02, completed 2026-12-03)_ shows whatever the
  [History](Module-History) module has made public, under its own **public
  website settings**: Today in history, the timeline, the honor roll, people,
  articles, events, photos, documents, apparatus and _(2026-12-07)_ stations. One website switch
  covers them all; which parts and which records is decided in History, and
  only each record's cleared public copy is shown. Photos, document copies
  and article PDFs are served through History's day-long signed links;
  originals never are, and recordings and films are listed but not played.
- **Support us** _(2026-12-02)_ shows the department's **Support text** and a
  **Give with PayPal** / **Give with Venmo** / **Give with Zeffy** button for
  each donation page linked. The website takes no payment. Each link must be
  `https` on that provider's own domain (`paypal.com` or `paypal.me`,
  `venmo.com`, `zeffy.com`), or it is refused when saved.
  _(2026-12-05)_ With **List fundraising goals** on, it also lists **What we
  are raising for**: the department's **Active** fundraising campaigns marked
  for the website on their own card in Grants & Fundraising, each with its
  name and description and only the figures chosen for it (goal, amount
  raised, progress bar). _(2026-12-06)_ Each campaign also chooses what is
  said about donors: nothing (the default), "42 gifts so far", or **With
  thanks to** and the names a `fundraising.manage` holder approved one by one,
  alphabetically and never with an amount or a gift marked anonymous.
  _(2026-12-09)_ Each listed campaign has a page of its own
  (`/support/<address>`, cut from its name once and never changed), linked
  from its card; the approved names are printed there and no longer on the
  Support page. The page is gone the moment the campaign stops being listed. Needs the Grants &
  Fundraising module on. See
  [PUBLIC_WEBSITE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/PUBLIC_WEBSITE.md#fundraising-goals).

## Setting it up (officers)

<!-- video: 8ck-support-page-vertical.mp4 -->

> **Short:** [Turn On the Support Page](https://www.youtube.com/shorts/vzyK5yAjEAI)

<!-- /video -->

<!-- video: 8cn-preview-website-vertical.mp4 -->

> **Short:** [Preview Your Website Before It Goes Live](https://www.youtube.com/shorts/xsGVuW0_Bww)

<!-- /video -->

<!-- video: 8fl-website-join-page-vertical.mp4 -->

> **Short:** [A Join Page on Your Public Website](https://www.youtube.com/shorts/iyIc8wONjpI)

<!-- /video -->

Open **Administration → Organization Settings → Public Website**
(`/admin/public-website`). It needs **settings.manage**.

_(2026-12-28)_ Each page of the website is edited on a screen of its own, with
its photo. The screens share one **Save changes**: edits are kept while moving
between them, and a bar at the bottom names the screens with unsaved changes.
A photo is saved as it is added.

**See your changes as you make them.** Beside the boxes is the page as visitors
will see it, with the changes you have not saved. It catches up when you stop
typing. **Phone** and **Computer** switch between the two widths. On a phone,
select **See the page with your changes**. The public sees none of it until you
save.

| Where                     | Setting                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview**              | **Publish the website**: the master switch. Off, every page answers "Not found"                                                           |
| **Overview**              | A picture of each page as visitors will see it, with its switch and an **Edit** button                                                    |
| **Overview**              | **Website address** (optional): the public address, used for canonical links and the sitemap                                              |
| **Look**                  | **Classic**, **Modern**, **Heritage** or **Fire station**. Fire station also asks for **Your apparatus colors** and a **Name on the cab** |
| **Pages**, **Home**       | **Tagline**, **Welcome text** and a photo                                                                                                 |
| **Pages**, **About**      | **Show the About page**, its text and a photo                                                                                             |
| **Pages**, **History**    | **Show the History pages**. A warning shows while History has no part switched on for the public                                          |
| **Pages**, **Events**     | **Show the Events page**, an optional **Program request form** and a photo                                                                |
| **Pages**, **News**       | **Show the News page**, and **Write and manage posts**                                                                                    |
| **Pages**, **Minutes**    | **Show the Minutes page**. A warning shows while the department does not post minutes publicly                                            |
| **Pages**, **Join**       | **Show the Join page**, **Join text**, an optional **Membership interest form** and a photo                                               |
| **Pages**, **Support**    | **Show the Support page**, **Support text**, three donation links, **List fundraising goals** and a photo                                 |
| **Pages**, **Contact**    | **Show the Contact page**, **Contact text**, and a box each for **Phone number**, **Email address**, **Address**                          |
| **Pages**, **Every page** | **Emergency notice**, and **Member sign-in link**: a footer link to the members' address, off by default                                  |

Everything starts off. Publishing asks **Publish the website?**; switching it
off asks **Take the website down?**. Text is kept either way, and each save is
audited (which fields changed, not the text).

- **Contact details come from the department's record** under Organization
  Settings, not from this page. Each switch shows what the record holds.
- **Text is plain.** A blank line starts a new paragraph.
- **One department only.** On an installation holding more than one
  department, the website is not served and the page says so.
- **Preview website** at the top of the editor opens the whole website in its own tab,
  published or not, as it was last saved. On the screen of a page that is on
  the website it is **Preview this page**, and opens that page. A band across the top says it is a
  preview. A draft or scheduled news post has its own **Preview** button on
  the News posts screen. If a preview tab says "Could not validate credentials", open the
  preview again from the settings screen.
- **Linked forms.** The two form pickers offer only published, public forms
  (Forms module). A public form opens at the members' address, so linking one
  makes that address public. The button disappears by itself if the form is
  later unpublished or made private. A form with the **Membership Interest**
  integration turns each submission into an applicant in
  [Prospective Members](Module-Prospective-Members).
- **Forms, photos and buttons in the text** _(2026-12-28)_. **Insert a form, photo or button**,
  under each text box and under a news post, places one where the cursor is, up to
  20 in one text. A
  photo is shown whole and needs a description. It goes on the website when the
  text is saved. A
  form is filled in on the website itself. It needs a **Website address** that
  starts with `https://`; without one, or when the form needs a sign-in, the
  page has a button that opens the form. The form does not need **Allow
  embedding** and the website does not need listing under Settings → Forms.
- **Website address.** Type the public address (for example
  `https://www.yourdepartment.org`, nothing after the domain name) once the
  server points it at the website. Each page then carries its canonical
  address and the website publishes `/sitemap.xml`, named in `robots.txt`,
  and the news feed (`/news/feed.xml`) while the News page is on.
  Empty, the website still works without them. It does not change where the
  website is served.

### News posts

<!-- video: 8fj-website-news-posts-vertical.mp4 -->

> **Short:** [News Posts on Your Public Website](https://www.youtube.com/shorts/w9PTjfgpqKw)

<!-- /video -->

**Write and manage posts** opens **Website News**
(`/admin/public-website/news`, **settings.manage**).

1. **New post**: a **Title** (up to 200 characters) and **Text** (plain, up
   to 20,000), **Status** **Draft** or **Published**, then **Save**.
2. Each listed post has **Edit**, **Publish** / **Take back to draft**, and
   **Delete** (asks first; removes it for good). _(2026-12-10)_ A draft or
   scheduled post also has **Preview**, which opens that one post in a new
   tab as its page will look.

- A post's address is made from its title when first saved and **never
  changes**; a second post with the same title gets `-2`.
- Its date is the first time it was published; republishing keeps it.
- It is on the website only while published **and** the News page is on.
- _(2026-12-09)_ With **Status** **Published**, **Appears on the website**
  takes a date and time; the post is listed as **Scheduled for …** and stays
  off the website until then. **Publish now** takes the time off. A post that
  has already been on the website keeps its date.
- _(2026-12-09)_ The newest twenty posts are also an RSS feed at
  `/news/feed.xml`, once **Website address** is set. The News page links to
  it.
- _(2026-12-26)_ **Add photo** on a listed post gives it one photo, with a
  description for people who cannot see it. No formatting.
- The screen lists the 50 most recently written posts, and **Load more** brings
  the older ones _(2026-12-22)_.
- Creating, editing and deleting are audited by post id, address and state,
  not the text.

## Serving it (operators)

<!-- video: 8fp-website-address-vertical.mp4 -->

> **Short:** [Your Public Website's Address](https://www.youtube.com/shorts/evDUwbP6TkE)

<!-- /video -->

The website is served on a port of its own, never at the members' address:

| Deployment                                  | Setting            | Default host port | Container port |
| ------------------------------------------- | ------------------ | ----------------- | -------------- |
| Docker Compose                              | `PUBLIC_SITE_PORT` | 3002              | 8080           |
| Unraid (compose or template)                | `PUBLIC_SITE_PORT` | 7882              | 8080           |
| Host install (`setup-ssl.sh --traditional`) | none               | 127.0.0.1:3002    | n/a            |

Point the public hostname (for example `www.yourdepartment.org`) at that port
from whatever already fronts the installation: Nginx Proxy Manager, SWAG,
Traefik, Caddy, a Cloudflare Tunnel or a load balancer. A host-installed nginx
or the Compose `production` profile uses
`infrastructure/nginx/public-site.conf.example`, added by hand; `setup-ssl.sh`
does not request a certificate for the second hostname. The owner accepted
this for 1.0 on 2026-12-16; [Installation → After Installing](Installation#after-installing)
gives the steps.

The listener accepts only `GET` and `HEAD` and reaches nothing but the
website: not the API, not the members' application, and no shared cookie. Its
pages send a Content-Security-Policy with no script source. A page with a form
in its text is the exception: it may run the website's own small script, which
fits the form to its height, and may frame the members' address.
Until the website is published every path answers a bare 404. If the
department does not want a public website, leave the port unpublished or
firewalled.

**Upgrading:** the port is published by default. If 3002 (7882 on Unraid) is
already taken on the host, set `PUBLIC_SITE_PORT` before upgrading; see
[`docs/UPGRADING.md`](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md#the-web-container-publishes-a-second-port-for-the-public-website-2026-11-26).

## Related

- [Environment variables](Configuration-Environment#port-configuration)
- [History](Module-History) — the "Today in history" widget, which a
  department can embed in a website it hosts elsewhere
