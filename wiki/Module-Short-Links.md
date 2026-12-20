# Short Links

The department's own link shortener. A long address becomes a short one on
the department's own site, such as `https://your-department.example/go/open-house`,
for a flyer, a sign or a social post, and the department sees how often it is
used.

**Why run your own?** Nothing is sent to an outside shortening service, there
is no subscription, and a link cannot be withdrawn or redirected by a company
the department has no contract with. The short address is on the department's
own domain, so members and the public can see who it belongs to.

The module is **off by default**. Switch it on under **Organization Settings →
Modules → Additional Modules**, where it is listed as **Short Links**. Added 2026-12-04.

---

## Before you start

- **The module must be on.** While it is off, the screens and the API are
  closed and every short address shows visitors "Link not available".
- **You need a permission.** `links.view` reads the links and their clicks;
  `links.manage` also creates, edits and deletes them. See
  [Permissions](#permissions).
- **A self-managed web server needs one rule.** The shipped Docker, Unraid and
  AWS images already pass `/go/` to the backend. An installation that serves
  the frontend from its own nginx must copy the `location ^~ /go/` block from
  `frontend/nginx.conf`; without it a short address opens the app's "page not
  found" screen instead of redirecting. Details are in
  [UPGRADING.md](https://github.com/thegspiro/the-logbook/blob/main/docs/UPGRADING.md#short-links-a-new-module-a-go-location-and-a-daily-clean-up-task-2026-12-04).

## Creating a link

<!-- video: 8cb-short-links-vertical.mp4 -->
<!-- /video -->

Open **Short Links** in the navigation (`/links`) and choose **New link**.
A member-facing walkthrough is in
[guide 08, Short Links](https://github.com/thegspiro/the-logbook/blob/main/docs/training/08-admin-reports.md#short-links-2026-12-04),
and the module reference in
[SHORT_LINKS_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/SHORT_LINKS_MODULE.md).

| Field          | Required | What it does                                                                                                                  |
| -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Goes to**    | Yes      | The full address visitors are sent to. It must start with `http://` or `https://`.                                            |
| **Label**      | No       | A name for the list, such as "Open house flyer". Only the department sees it. Up to 200 characters.                           |
| **Short name** | No       | The part after `/go/`. Leave it blank and a six-character one is made for you. **It cannot be changed once the link exists.** |
| **Expires**    | No       | A date and time after which the link stops redirecting. It must be in the future.                                             |

### Rules for a short name

- 3 to 64 characters: letters, numbers and hyphens, starting and ending with a
  letter or number.
- Stored in lower case, so `Open-House` and `open-house` are the same link.
- Unique across the whole installation. A name already in use is refused with
  _"That short name is already in use"_.
- A generated name leaves out `0`, `o`, `1`, `i` and `l`, which people misread
  when typing from paper.

### Rules for a destination

- Only `http://` and `https://` addresses, up to 2,048 characters.
- No spaces, and no username or password inside the address
  (`https://name@example.com/…` is refused).

## Using a link

Each link on the list has these controls:

| Control             | What it does                                                                                                                                                               | Needs          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **Copy short link** | Copies the full short address.                                                                                                                                             | `links.view`   |
| **QR code**         | Shows the link's QR code, with **Download PNG** for a flyer. It is drawn in your browser.                                                                                  | `links.view`   |
| **Clicks**          | Opens the link's [click report](#the-click-report).                                                                                                                        | `links.view`   |
| **Edit**            | Changes where the link goes, its label, its expiry, or switches it off.                                                                                                    | `links.manage` |
| **Delete**          | Removes the link and its click history. The address stops working at once, wherever it has been printed. It asks first: **Delete link** confirms, **Keep link** backs out. | `links.manage` |

The search box matches a short name, a label or a destination address.

A link shows one of three states:

| State       | Meaning                                                        |
| ----------- | -------------------------------------------------------------- |
| **On**      | Visitors are redirected.                                       |
| **Off**     | Switched off in **Edit**. Visitors see "Link not available".   |
| **Expired** | Its expiry time has passed. Visitors see "Link not available". |

- **To send a printed link somewhere new**, edit **Goes to**. The short
  address stays the same, so nothing needs reprinting.
- **To pause a link**, edit it and clear **Link is on**. Its clicks and
  settings are kept. Deleting it is permanent.
- **To bring back an expired link**, edit it and clear or move **Expires**.

## What a visitor sees

A visitor who opens a short address is sent straight to its destination. No
sign-in is needed and no page of the app is shown.

An unknown short name, a link switched off, an expired link and a department
with the module off all show the same plain **"Link not available"** page, so
the page does not reveal which of these applies.

More than 120 requests a minute from one network address get a "Too many
requests" page for a minute. A whole station or a room at an open house
shares one address and stays under that; a script guessing short names does
not.

## The click report

**Clicks** on a link opens `/links/<link id>`. Choose **Last 7 days**, **Last
30 days**, **Last 90 days** or **Last 12 months**.

| Figure               | What it counts                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| **Clicks**           | Visits by people in the period.                                                                         |
| **Visitors**         | An estimate of distinct people. The same person on the same device counts once a day.                   |
| **Automated visits** | Link previews from chat and social apps, crawlers and scripts. They are left out of every other figure. |

> **Some phones are counted as automated** _(known, 2026-12-05)_. The check reads
> the browser's identification string, and a phone whose model name ends in
> "bot" (for example a CUBOT phone) is taken for a crawler, so its clicks land in
> **Automated visits** and the other figures read slightly low. Whether to
> narrow the check is an open decision (CI2-9 in `docs/KNOWN_LIMITATIONS.md`).

Below the figures:

- **Clicks per day**, as a chart; **Show the figures** under it opens the
  same numbers as a table. Days are the department's own calendar days.
- **Where clicks came from**: the ten sites that sent the most visitors, with
  the rest added together as "Other sites". A visitor who typed the address,
  scanned a QR code or came from an app that sends no referrer is counted
  under "Direct or unknown".
- **Devices** (**Phone**, **Tablet**, **Computer**, and other), **Browsers**
  and **Systems**.

**Export clicks (CSV)** downloads every stored click on the link, automated
visits included, with these columns: `Clicked at (UTC)`, `Referring site`,
`Device`, `Browser`, `System`.

The click total shown on the list is a lifetime figure and counts people only.

## What is stored about a visitor

| Stored                                                           | Not stored                           |
| ---------------------------------------------------------------- | ------------------------------------ |
| The time of the click                                            | The visitor's IP address             |
| The referring site's host name, such as `facebook.com`           | The full referring address           |
| A device type, a browser family and a system family              | The browser's full User-Agent string |
| A one-way value used to count a day's distinct visitors per link | Location, name or any account        |

The one-way value is built from the day, the link, the visitor's address and
their browser, keyed with the installation's `SECRET_KEY`. It differs from day
to day and from link to link, so it cannot be used to follow a person across
days or links. No location lookup is done.

**Retention.** Click detail is kept for **365 days**. A daily task,
`prune_short_link_clicks`, deletes older rows. Each link's lifetime click
total is kept. The period is fixed and is not configurable per department.
See also [Privacy & Data Rights](Security-Privacy).

## Permissions

| Action                                        | Permission                     |
| --------------------------------------------- | ------------------------------ |
| See the list, a link's clicks and its QR code | `links.view` or `links.manage` |
| Export a link's clicks                        | `links.view` or `links.manage` |
| Create, edit, switch off or delete a link     | `links.manage`                 |
| Follow a short address (`/go/<short name>`)   | None; it is public             |

Both permissions are granted by default to these seeded positions: **Chief**,
**Deputy Chief**, **Assistant Chief**, **President**, **Community Outreach
Manager** and **Communications Officer / PIO**. The IT Manager's `*` covers
them too. A position the department created itself gets neither until someone
grants it under [roles and positions](Role-System).

Every create, edit and delete is written to the
[audit log](Security-Audit-Logging) as `short_link.created`,
`short_link.updated` or `short_link.deleted`, with the link's id, short name
and the destination's host name.

## Troubleshooting

| Symptom                                                      | Cause and fix                                                                                                                                                               |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Short Links** is not in the navigation                     | The module is off, or you hold neither permission.                                                                                                                          |
| A short address shows the app's "page not found" screen      | The web server is not passing `/go/` to the backend. Add the `location ^~ /go/` block from `frontend/nginx.conf`. A member's installed app also does this until it updates. |
| A short address shows "Link not available"                   | The short name is wrong, the link is **Off** or **Expired**, or the module is off.                                                                                          |
| Clicks are lower than expected after sharing in a chat app   | Link previews are counted as **Automated visits**, not clicks.                                                                                                              |
| Every visitor seems to share one address and is rate-limited | A proxy in front of the app is not forwarding the visitor's address. See [Production Deployment](Deployment-Production).                                                    |
| _"That short name is already in use"_                        | Short names are unique across the installation. Choose another.                                                                                                             |

---

## For developers

| Part            | Where                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| Screens         | `frontend/src/modules/links/` (`/links`, `/links/:linkId`)                                              |
| API             | `backend/app/api/v1/endpoints/short_links.py`, behind `module_gate("links")`                            |
| Public redirect | `backend/app/api/public/short_links.py`, mounted at the app root                                        |
| Rules and stats | `backend/app/services/short_link_service.py`, `backend/app/utils/user_agent.py`                         |
| Tables          | `short_links`, `short_link_clicks` (migration `1aceddf708f9`; grants in `d4e371e0032e`)                 |
| Routing         | `location ^~ /go/` in `frontend/nginx.conf`; `^/go/` in the Vite dev proxy; `/go/` in the PWA deny list |

### Endpoints

Responses are snake_case.

| Method and path                             | Purpose                                                   | Permission                     |
| ------------------------------------------- | --------------------------------------------------------- | ------------------------------ |
| `GET /api/v1/links`                         | List, newest first. `search`, `skip`, `limit` (up to 500) | `links.view` or `links.manage` |
| `POST /api/v1/links`                        | Create                                                    | `links.manage`                 |
| `GET /api/v1/links/{link_id}`               | One link                                                  | `links.view` or `links.manage` |
| `PATCH /api/v1/links/{link_id}`             | Update. An omitted field is unchanged; `null` clears it   | `links.manage`                 |
| `DELETE /api/v1/links/{link_id}`            | Delete the link and its clicks                            | `links.manage`                 |
| `GET /api/v1/links/{link_id}/stats`         | Click report. `days` from 1 to 365, default 30            | `links.view` or `links.manage` |
| `GET /api/v1/links/{link_id}/clicks/export` | CSV of stored clicks                                      | `links.view` or `links.manage` |
| `GET` / `HEAD /go/{code}`                   | `302` to the destination, `404` otherwise                 | None                           |

- The redirect answers with `Cache-Control: no-store`, so a browser asks again
  on every visit and a changed destination takes effect at once.
- A `HEAD` request is not counted as a click.
- A click that cannot be written is logged and the visitor is still
  redirected.
- A short name is looked up across all organizations, because an anonymous
  visitor carries none. Every other query is scoped to the caller's
  organization.
