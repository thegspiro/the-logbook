# Short Links Module

The department's own link shortener (added 2026-12-04, #4924). A member with
`links.manage` turns a long address into `/go/<code>` on the installation's
own host, for a flyer, a sign or a social post, and the department sees how
often it is used. Nothing is sent to an outside shortening service, and no
visitor's IP address is stored.

The module is **off by default** (`links` in `enabled_modules`, category
_optional_). The member-facing walkthrough is in
[Administration → Short Links](training/08-admin-reports.md#short-links-2026-12-04);
the wiki page is [Module-Short-Links](../wiki/Module-Short-Links.md). The
upgrade note (the nginx location) is in
[UPGRADING.md](UPGRADING.md#short-links-a-new-module-a-go-location-and-a-daily-clean-up-task-2026-12-04).

---

## Where it lives

| Part            | Path                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Models          | `backend/app/models/short_link.py` (`ShortLink`, `ShortLinkClick`)                                                                                          |
| Schemas         | `backend/app/schemas/short_link.py` (snake_case; no alias generator)                                                                                        |
| Service         | `backend/app/services/short_link_service.py`: validation, create/update/delete, resolve, click recording, statistics, CSV export, retention sweep           |
| User-Agent      | `backend/app/utils/user_agent.py`: device, browser and system family, and bot detection, with no third-party parser                                         |
| API             | `backend/app/api/v1/endpoints/short_links.py`, registered at `/api/v1/links` behind `module_gate("links", "Link Shortener")`                                |
| Public redirect | `backend/app/api/public/short_links.py`, mounted at the app root as `GET`/`HEAD /go/{code}`                                                                 |
| Frontend        | `frontend/src/modules/links/`: `LinksPage` (`/links`), `LinkStatsPage` (`/links/:linkId`), `ShortLinkFormModal`, `ShortLinkQrDialog`, `utils/shortLinks.ts` |
| Routing         | `location ^~ /go/` in `frontend/nginx.conf`; `^/go/` in the Vite dev proxy; `/go/` in the service worker's navigation-fallback deny list                    |
| Migrations      | `1aceddf708f9` (both tables), `d4e371e0032e` (grants to seeded positions)                                                                                   |
| Scheduled task  | `prune_short_link_clicks`, daily                                                                                                                            |

---

## Data

### `short_links`

| Column            | Notes                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `organization_id` | Owning department; every by-id query filters it                                                      |
| `code`            | The part after `/go/`. **Unique across the installation** (`uq_short_links_code`), stored lower case |
| `destination_url` | Where the redirect goes. Changeable; the code is not                                                 |
| `title`           | Optional label, up to 200 characters, shown only inside the app                                      |
| `is_active`       | The **Link is on** switch                                                                            |
| `expires_at`      | Optional; after it the link no longer redirects                                                      |
| `click_count`     | Lifetime count of human clicks, incremented in one `UPDATE` so concurrent clicks both count          |
| `last_clicked_at` | Time of the last human click                                                                         |
| `created_by`      | `SET NULL` on user delete (nullable)                                                                 |

### `short_link_clicks`

One row per stored click: `clicked_at`, `referrer_host` (host name only),
`device_type` (`desktop`, `mobile`, `tablet`, `other`, or `bot` for crawlers
and link previews), `browser` and `os` (families), and `visitor_hash`.

There is no column for an IP address, a full referrer or a raw User-Agent.
`visitor_hash` is an HMAC, keyed from `SECRET_KEY`, over the day, the link,
the client address and the User-Agent. It counts a day's distinct visitors per
link and cannot follow a person across days or links.

**Retention.** `prune_short_link_clicks` deletes rows older than 365 days
(`CLICK_RETENTION_DAYS`) in committed batches. Lifetime `click_count` is kept.
The period is fixed, not a records-retention class.

---

## Rules

### Codes

- 3 to 64 characters: lower-case letters, digits and hyphens, starting and
  ending with a letter or digit. Input is lower-cased first, so `Open-House`
  and `open-house` are one code.
- A blank code is generated: six characters from
  `abcdefghjkmnpqrstuvwxyz23456789`, which leaves out `0`, `o`, `1`, `i` and
  `l`. Up to eight attempts are made before giving up.
- A taken code is refused with "That short name is already in use".
- The code cannot be changed after creation, so anything already printed
  keeps working.

### Destinations

- `http://` or `https://` only, up to 2,048 characters.
- No whitespace, control characters or backslash, and no username or
  password in the address.
- Only a `links.manage` holder can store one, so nothing in a visitor's
  request chooses where they are sent.

### The redirect

- A live link answers `302` to `destination_url` with
  `Cache-Control: no-store`, so a changed destination takes effect at once.
- An unknown code, a link switched off, an expired link and a department with
  the module off all answer the same `404` page ("Link not available"), so the
  response does not say which applies.
- 120 requests a minute per client address (`public_rate_limit`), then a
  `429` "Too many requests" page. The client address comes from
  `get_client_ip`, so a proxy that does not forward it puts every visitor
  behind one limit.
- `HEAD` is not counted. A click that cannot be written is logged and the
  visitor is still redirected.
- The by-code lookup is deliberately not organization-scoped: an anonymous
  visitor carries no organization, which is why codes are unique across the
  installation. Every other query filters `organization_id`.

---

## API

Responses are snake_case.

| Method and path                             | Purpose                                                   | Permission                     |
| ------------------------------------------- | --------------------------------------------------------- | ------------------------------ |
| `GET /api/v1/links`                         | List, newest first; `search`, `skip`, `limit` (up to 500) | `links.view` or `links.manage` |
| `POST /api/v1/links`                        | Create                                                    | `links.manage`                 |
| `GET /api/v1/links/{link_id}`               | One link                                                  | `links.view` or `links.manage` |
| `PATCH /api/v1/links/{link_id}`             | Update; an omitted field is unchanged, `null` clears it   | `links.manage`                 |
| `DELETE /api/v1/links/{link_id}`            | Delete the link and its clicks                            | `links.manage`                 |
| `GET /api/v1/links/{link_id}/stats`         | Click report; `days` 1 to 365, default 30                 | `links.view` or `links.manage` |
| `GET /api/v1/links/{link_id}/clicks/export` | CSV of stored clicks, bots included (`SafeCsvWriter`)     | `links.view` or `links.manage` |
| `GET` / `HEAD /go/{code}`                   | `302` to the destination, `404` otherwise                 | None                           |

- `search` builds its pattern with `like_pattern` and matches the code, the
  title and the destination.
- The update applies `apply_updates`; the edit dialog sends `blankToNull` for
  a cleared label or expiry, and `|| undefined` only on create.
- Statistics: human clicks, distinct `visitor_hash` values and bot hits over
  the period; a daily series in the department's timezone; the ten top
  referrer hosts with the rest as "Other sites" and no referrer as "Direct or
  unknown"; device, browser and system breakdowns. Bots are left out of every
  figure but their own.
- Every create, update and delete is audited as `short_link.created`,
  `short_link.updated` or `short_link.deleted`, with the link id, code and the
  destination's host name.

---

## Permissions

| Permission     | Description (as Role Management lists it)                |
| -------------- | -------------------------------------------------------- |
| `links.view`   | View the department's short links and their click counts |
| `links.manage` | Create, change and delete short links                    |

Both are seeded on the Chief, Deputy Chief, Assistant Chief, President,
Community Outreach Manager and Communications Officer / PIO positions. The
IT Manager's `*` covers them. Migration `d4e371e0032e` adds both to those
seeded positions in existing installations (`is_system` rows only, only where
absent); positions a department created itself get neither until granted.

Pointing a link somewhere is its own grant and is not given to every member,
because a short link on the department's own address is trusted by whoever
receives it.

---

## Frontend notes

- The navigation item **Short Links** (in the Administration section of the
  side and top navigation, and in the command palette) shows while the module is on and the member holds either
  permission.
- The QR code is drawn in the browser with `qrcode.react`; **Download PNG**
  saves it. No new dependency was added.
- The click chart is hand-drawn SVG, with the same figures as a table in a
  collapsed section beneath it.
- Device labels on the report are **Phone**, **Tablet** and **Computer** for
  `mobile`, `tablet` and `desktop`.

---

## Limits and open items

- Click detail retention is fixed at 365 days for every department.
- A short name is unique across the installation rather than per
  department, because the redirect has no department to scope by.
- A self-managed web server that does not pass `/go/` to the backend shows the
  app's "page not found" screen for a short address. A member's installed app
  can do the same until it updates itself.
