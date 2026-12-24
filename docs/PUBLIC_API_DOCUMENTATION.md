# The Logbook Public API Documentation

Version 1.2.0

## Introduction

The Logbook Public API lets public-facing websites read selected data, such
as volunteer hours, public events and organization details. It also serves
specific public workflows, including form submissions and guest check-in.

**Base URL:** `https://your-logbook-instance.com/api/public/v1`

## Authentication

The organization endpoints — **Get Organization Information**, **Get Organization Statistics** and **Get Public Events** — and the published
[History data endpoints](HISTORY_MODULE.md#publishing-outward) require an API
key. Include it in the `X-API-Key` header:

```
X-API-Key: your-api-key-here
```

The following endpoints do **not** use an API key:

| Endpoint                                             | What protects it instead                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Health Check (`GET /health`)                         | Nothing — it reveals only that the service is running                              |
| Public forms (`/forms/{slug}`)                       | The form must be published as public; per-IP rate limits                           |
| Personal shift calendar (`/calendar/{token}.ics`)    | The unguessable token in the URL                                                   |
| Department events feed (`/calendar/org/{token}.ics`) | The unguessable token in the URL                                                   |
| Prospective member application status                | The token emailed to the applicant; per-IP rate limits                             |
| Guest event check-in                                 | Room display code or event guest token; guest sign-in must be enabled; rate limits |
| Location kiosk display (`/display/{code}`)           | The display code assigned to the location                                          |

### Getting an API Key

Contact your organization's administrator to obtain an API key. API keys are managed through the Public Portal admin interface.

## Rate Limiting

- Default limit: **1000 requests per hour** per API key, counted per clock
  hour. The department can change the default, or set a different limit on
  one key
- IP-based limit: **100 requests per minute** per IP address

When you exceed a limit, you'll receive a `429 Too Many Requests` response.
The rate-limit headers come only on that 429, not on successful responses:

- `X-RateLimit-Limit`: the limit you hit
- `X-RateLimit-Remaining`: `0`
- `X-RateLimit-Reset`: Unix timestamp when the hourly key limit resets (per-key 429 only)

## Response Format

Most endpoints return JSON. The calendar feeds return `text/calendar`
on success. Check the endpoint's description and the response's
`Content-Type` before parsing the body.

### Success Response (200 OK)

```json
{
  "field1": "value1",
  "field2": "value2"
}
```

### Error Response (4xx, 5xx)

```json
{
  "detail": "API key required. Include X-API-Key header.",
  "code": "LB-API-401"
}
```

Handled API errors normally have a human-readable `detail` and a support
`code`. The code is either a curated code or `LB-API-<status>`. An unhandled
server error also includes a request `reference`. See [Error Codes](ERROR_CODES.md).

For validation errors (**422**), `detail` is an array of per-field objects:

```json
{
  "detail": [{ "field": "slug", "message": "This field is required." }],
  "code": "LB-VAL-001"
}
```

## Common Error Codes

| Status Code | Description                                                         |
| ----------- | ------------------------------------------------------------------- |
| 400         | Malformed, expired, or already-acted-on request                     |
| 401         | Invalid or missing API key, or a form that needs a signed-in member |
| 403         | Insufficient permissions                                            |
| 404         | Unknown token, slug, or display code — or the record is not public  |
| 422         | Request failed validation (see the array form above)                |
| 429         | Rate limit exceeded                                                 |
| 500         | Internal server error                                               |
| 503         | Public portal is disabled                                           |

> These are now declared in the OpenAPI schema per route, so a client
> generated from `/openapi.json` handles them as real responses rather than
> protocol violations. An automated contract suite (`backend-test-contract`
> in CI) checks that the schema and the application stay in agreement.

### Token parameters declare their alphabet _(2026-08-17)_

Path/query parameters that carry an opaque access token — the application-status
token and the finance approval token — now declare a **base64url pattern**
(`A–Z a–z 0–9 - _`) in the published schema alongside their existing length
bounds. These are `secrets.token_urlsafe` values, so that is the truth about
them, and a generated client can validate before sending.

This was not cosmetic. The schema constrained length but not alphabet, so the
contract fuzzer generated arbitrary Unicode; percent-encoding is byte-oriented
and lossy for anything that will not round-trip through UTF-8, so a ten-character
string arrived as eight and tripped `min_length=10` — reported as the API
rejecting valid data.

> **The calendar feed token deliberately has no pattern.** It answers `404` for a
> malformed token rather than `422`, so it cannot trip that check — and adding a
> pattern would turn the 404 into a 422, which would leak "wrong format" apart
> from "not found" on a publicly reachable feed.

---

## Endpoints

### 1. Get Organization Information

Retrieve basic information about the organization.

**Endpoint:** `GET /organization/info`

**Rate Limit:** the API key's hourly limit (see [Rate Limiting](#rate-limiting))

**Example Request:**

```bash
curl -H "X-API-Key: your-api-key" \
  https://your-logbook-instance.com/api/public/v1/organization/info
```

**Example Response:**

```json
{
  "name": "Springfield Volunteer Fire Department",
  "organization_type": "fire_department",
  "logo": "https://...",
  "description": "Serving the Springfield community since 1920",
  "phone": "(555) 123-4567",
  "email": "contact@springfieldvfd.org",
  "website": "https://springfieldvfd.org",
  "mailing_address": {
    "line1": "123 Main Street",
    "city": "Springfield",
    "state": "IL",
    "zip_code": "62701",
    "country": "USA"
  }
}
```

**Notes:**

- Only whitelisted fields are returned
- Some fields may be null if not configured
- `logo` is the address of the department's logo, never the image itself. The
  address changes when a new logo is uploaded. It is null when no logo is set,
  and when an uploaded logo has no public address because `FRONTEND_URL` is
  unset or local

---

### 2. Get Organization Statistics

Retrieve aggregate statistics about the organization.

**Endpoint:** `GET /organization/stats`

**Rate Limit:** the API key's hourly limit (see [Rate Limiting](#rate-limiting))

**Example Request:**

```bash
curl -H "X-API-Key: your-api-key" \
  https://your-logbook-instance.com/api/public/v1/organization/stats
```

**Example Response:**

```json
{
  "total_volunteer_hours": 12500,
  "total_calls_ytd": 342,
  "total_members": 45,
  "stations": 2,
  "apparatus": 8,
  "founded_year": 1920
}
```

**Notes:**

- Statistics are aggregated for privacy
- Only enabled fields are returned
- Some fields may be null if not available

---

### 3. Get Public Events

Retrieve upcoming public events (community events, open houses, etc.).

**Endpoint:** `GET /events/public`

**Rate Limit:** the API key's hourly limit (see [Rate Limiting](#rate-limiting))

**Query Parameters:**

- `limit` (integer, 1-100): Number of events to return (default: 10)
- `offset` (integer, 0-100000): Pagination offset (default: 0). A larger
  value is refused with `422` _(2026-12-03)_

**Example Request:**

```bash
curl -H "X-API-Key: your-api-key" \
  "https://your-logbook-instance.com/api/public/v1/events/public?limit=5"
```

**Example Response:**

```json
[
  {
    "id": "123e4567-e89b-12d3-a456-426614174000",
    "title": "Community Open House",
    "description": "Join us for a tour of the fire station",
    "event_type": "public_education",
    "start_datetime": "2026-03-15T14:00:00Z",
    "end_datetime": "2026-03-15T17:00:00Z",
    "location": "Station 1"
  }
]
```

**Notes:**

- Only published, non-cancelled events of the four public types (`public_education`,
  `fundraiser`, `ceremony`, `social`) are returned, each until it ends
- Events are ordered by start_datetime (ascending)
- Use pagination for large result sets
- Only whitelisted fields are returned, and **a field that is not enabled is
  absent from the object entirely** rather than present as `null`. Every field
  above, `id` included, is controlled from Data Exposure Control, so write your
  client to tolerate any of them being missing
- An event whose every field is disabled is omitted from the list

> **Corrected 2026-09-24.** Before this date the example above named
> `start_time`, `end_time` and `is_public`, and gave an `event_type` of
> `community_event`. None of the four was ever served: the field names did not
> match what the endpoint produced, so it answered 500 for any non-empty
> result, and `community_event` is not a value this API emits. A client
> written against the old example was never able to receive a response.

---

### 4. Health Check

Check if the public API is operational.

**Endpoint:** `GET /health`

**Authentication:** Not required

**Example Request:**

```bash
curl https://your-logbook-instance.com/api/public/v1/health
```

**Example Response:**

```json
{
  "status": "healthy",
  "service": "public-portal-api",
  "version": "1.0.0",
  "timestamp": "2026-02-07T20:00:00Z"
}
```

---

### 5. Get Public Form

Retrieve a public form by its URL slug. Returns the form definition with all fields for rendering.

**Endpoint:** `GET /forms/{slug}`

**Authentication:** Not required

**Rate Limit:** 60 requests/minute per IP

**Example Request:**

```bash
curl https://your-logbook-instance.com/api/public/v1/forms/a1b2c3d4e5f6
```

**Example Response:**

```json
{
  "id": "123e4567-e89b-12d3-a456-426614174000",
  "name": "Membership Interest Form",
  "description": "Interested in joining? Fill out this form and we'll be in touch.",
  "category": "administration",
  "allow_multiple_submissions": true,
  "require_authentication": false,
  "organization_name": "Springfield Volunteer Fire Department",
  "fields": [
    {
      "id": "field-uuid-1",
      "label": "Full Name",
      "field_type": "text",
      "placeholder": "Your full name",
      "required": true,
      "min_length": 2,
      "max_length": 100,
      "sort_order": 0,
      "width": "full"
    },
    {
      "id": "field-uuid-2",
      "label": "Email Address",
      "field_type": "email",
      "placeholder": "your@email.com",
      "required": true,
      "sort_order": 1,
      "width": "half"
    },
    {
      "id": "field-uuid-3",
      "label": "Experience Level",
      "field_type": "select",
      "required": true,
      "options": [
        { "value": "none", "label": "No experience" },
        { "value": "some", "label": "Some training" },
        { "value": "experienced", "label": "Active/former firefighter" }
      ],
      "sort_order": 2,
      "width": "full"
    }
  ]
}
```

**Notes:**

- Only published forms with `is_public = true` are accessible
- `member_lookup` field types are excluded from public responses
- Slugs are 12-character hex strings (e.g., `a1b2c3d4e5f6`)
- Returns 404 if the form is not found, not published, or not public
- `require_authentication` and `allow_multiple_submissions` tell a client in
  advance whether a signed-out visitor can submit (see below)

---

### 6. Submit Public Form

Submit data to a public form. No API key is used.

**Endpoint:** `POST /forms/{slug}/submit`

**Authentication:** None **only** when the form allows submissions without
signing in — `require_authentication: false` on the GET response, which a form
manager sets with **Allow submissions without signing in** under **Share →
Public Access** — **and** allows multiple submissions. Otherwise the request
must carry a signed-in member session (the app's cookies) for the form's own
organization, or it is refused with **401** "Authentication is required to
submit this form." Forms require sign-in by default; the event-request form
generated from **Events Administration → Settings → Public Requests → Request form** is the one created
open. A session from a different organization gets **404**. When
`CAPTCHA_ENABLED` is on, the submission also needs a CAPTCHA token.

**Rate Limit:** 10 submissions/minute per IP (10-minute lockout if exceeded)

**Request Body:**

```json
{
  "data": {
    "field-uuid-1": "John Smith",
    "field-uuid-2": "john@example.com",
    "field-uuid-3": "some"
  },
  "submitter_name": "John Smith",
  "submitter_email": "john@example.com"
}
```

| Field             | Type   | Required | Description                                    |
| ----------------- | ------ | -------- | ---------------------------------------------- |
| `data`            | object | Yes      | Key-value pairs of field ID to submitted value |
| `submitter_name`  | string | No       | Name of the person submitting (max 255 chars)  |
| `submitter_email` | string | No       | Email of the person submitting (max 255 chars) |

**Example Request:**

```bash
curl -X POST \
  -H "Content-Type: application/json" \
  -d '{"data": {"field-uuid-1": "John Smith", "field-uuid-2": "john@example.com"}, "submitter_name": "John Smith"}' \
  https://your-logbook-instance.com/api/public/v1/forms/a1b2c3d4e5f6/submit
```

**Example Response (201 Created):**

```json
{
  "id": "submission-uuid",
  "form_name": "Membership Interest Form",
  "submitted_at": "2026-02-12T15:30:00Z",
  "message": "Thank you for your submission!"
}
```

**Security Notes:**

- Submitted values are validated and length-limited, then stored as typed. Escape them wherever you show them
- Required field validation is enforced server-side
- Email fields are validated for format and header injection
- Select/radio/checkbox values are validated against allowed options
- A honeypot field is used for bot detection (see [Security](#security-notes) below)
- IP address and user agent are captured for audit purposes

**Error Responses:**

| Status | Description                                                |
| ------ | ---------------------------------------------------------- |
| 400    | Validation error (missing required field, invalid format)  |
| 401    | The form needs a signed-in member and the request has none |
| 404    | Form not found or not available                            |
| 429    | Rate limit exceeded (try again in 10 minutes)              |

---

### 6a. Form Embed Policy _(2026-10-25)_

```
GET /api/public/v1/forms/{slug}/embed-policy
```

Which websites may show a form in an iframe. nginx asks this (`auth_request`)
each time it serves the embed page, `/embed/f/{slug}`, and copies the answer
into that page's `Content-Security-Policy: frame-ancestors`. Every other page of
the app sends `X-Frame-Options: DENY`.

**`200 OK`**, always, with the answer in both the header and the body:

```
X-Embed-Frame-Ancestors: https://www.oakvillefire.org https://join.oakvillefire.org
```

```json
{
  "frame_ancestors": "https://www.oakvillefire.org https://join.oakvillefire.org"
}
```

The answer is the department's own websites (**Organization Settings →
Forms**) only when the form is published, has Public Access on and has **Allow
embedding** on, and the department has listed at least one website. Anything
else, including a slug that matches no form, is `'none'`: the page still loads
when opened directly and simply cannot be framed. Each stored website is checked
again as an exact `https` origin before it is sent, because it is written into a
response header. Shares the 60-a-minute view limit of
[Get Public Form](#5-get-public-form).

---

### 7. Personal Shift Calendar (ICS Feed)

Return a member's own upcoming shifts as an RFC 5545 iCalendar feed, so they can
subscribe from Google Calendar, Apple Calendar, Outlook, etc. Calendar apps
cannot authenticate with cookies, so the feed is protected by an unguessable
per-user token embedded in the URL instead of a login.

**Endpoint:** `GET /calendar/{token}.ics`

**Authentication:** Not required (the token _is_ the credential)

**Content-Type:** `text/calendar`

The member obtains their personal feed URL from the authenticated app
(My Shifts → "Subscribe to my shifts"), which calls
`GET /api/v1/scheduling/calendar-feed` to mint the token on first use and
`POST /api/v1/scheduling/calendar-feed/rotate` to invalidate an old URL.

**Example Request:**

```bash
curl "https://your-logbook-instance.com/api/public/v1/calendar/${PERSONAL_FEED_TOKEN}.ics"
```

**Example Response (excerpt):**

```
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//The Logbook//EN
X-WR-CALNAME:Springfield Volunteer Fire Department Events
X-WR-TIMEZONE:America/New_York
CALSCALE:GREGORIAN
METHOD:PUBLISH
BEGIN:VEVENT
UID:8f1c...@thelogbook.app
SUMMARY:Duty Shift — Platoon A
DTSTART:20260718T110000Z
DTEND:20260718T230000Z
DTSTAMP:20260716T120000Z
END:VEVENT
END:VCALENDAR
```

**Notes:**

- The feed covers roughly the last 60 days through the next 365 days of the
  member's active (non-cancelled) shift assignments.
- Only the member's own shift times/notes are exposed — no other members' data.
- The token is a 64-character URL-safe string. Treat the feed URL as private;
  rotating the token immediately invalidates the previous URL.
- Returns 404 for an unknown or malformed token.

#### Department events feed

**Endpoint:** `GET /calendar/org/{token}.ics`

The department's published events and, if enabled, scheduled shifts, behind
the **iCalendar (ICS)** integration.
Connecting that integration issues the token; an integrations manager reads the
URL with `GET /api/v1/integrations/{integration_id}/ical-feed` and replaces it
with `POST /api/v1/integrations/{integration_id}/ical-feed/rotate` (both need
`integrations.manage`; a rotation is audited). Disconnecting the integration
invalidates the token.

- Covers events from 30 days ago through the next 365 days that are neither
  drafts nor cancelled, optionally narrowed by the integration's
  `included_event_types`.
- Each event carries only its title, start and end, location name, event type
  (`CATEGORIES`) and a link back to the event (`URL`). Descriptions, attendees,
  RSVP answers, custom fields, attachments, cancellation reasons and the
  organizer are never included.
- An event made from an outreach request is titled "Community outreach event"
  with no location, as on the public calendar, unless the integration's
  `include_outreach_details` is on.
- With `include_shifts` enabled, the feed also includes non-cancelled shifts
  from 30 days ago through the next 365 days. A shift shows its title (with
  platoon), times and the `Shift` category, not crew assignments or notes.
- The token has the same shape as the personal feed's. The server keeps it
  encrypted and looks it up by a SHA-256 digest compared in constant time.
- Returns 404 for an unknown, rotated or malformed token, and shares the
  personal feed's rate limit of 60 requests a minute per IP.

---

### 8. Guest Event Check-In _(2026-08-09; email-first sign-in 2026-10-25)_

Unauthenticated endpoints reached by scanning the **guest** QR code on a room
display. They exist so a non-member at an outreach event can record their own
attendance. **No API key.**

```
GET  /api/public/v1/display/{display_code}/events/{event_id}/guest
POST /api/public/v1/display/{display_code}/events/{event_id}/guest-check-in
POST /api/public/v1/display/{display_code}/events/{event_id}/guest-lookup
POST /api/public/v1/display/{display_code}/events/{event_id}/guest-confirm
```

They resolve only when the event has **opted in** (`allow_guest_check_in`) and is
**held in the room** the display code belongs to. Anything else is a `404`.

**Through the event's own guest QR code** _(2026-10-25)_. An event held where
there is no room kiosk — an outside venue, a parking-lot open house — has a
second entrance to the same four endpoints, addressed by a token instead of a
display code and event id:

```
GET  /api/public/v1/event-guest/{guest_token}/guest
POST /api/public/v1/event-guest/{guest_token}/guest-check-in
POST /api/public/v1/event-guest/{guest_token}/guest-lookup
POST /api/public/v1/event-guest/{guest_token}/guest-confirm
```

- The token is 43 URL-safe characters and names exactly one event; the
  organization is derived from that event. A malformed token is a `422`; an
  unknown or rotated one, or one whose event is cancelled, unpublished or has
  guest check-in switched off, is a `404`.
- An `events.manage` holder issues it from the event's QR code or detail page
  (`GET`/`POST /api/v1/events/{event_id}/guest-check-in-link`) and resets it
  with `POST …/guest-check-in-link/rotate`, which stops the old code at once.
  It is never included in the event detail any member can read. That
  response also reports `is_open`, `closed_reason`, `check_in_opens_at` and
  `check_in_closes_at` — whether a scan would be accepted now, by the same
  rule these endpoints enforce — and the manager's screen shows the code only
  while `is_open` is true, as the member QR code is hidden outside its window.
- Request and response bodies, the check-in window, the per-IP rate limits and
  the per-event daily ceilings are the kiosk endpoints' own — the ceilings are
  shared between the two entrances. A `guest-lookup` confirm token works only
  through the entrance that issued it.
- Sign-ins are recorded with `source: "event_qr"` rather than `"kiosk_qr"`.

**Which sign-in an event uses** depends on `guest_check_in_creates_prospect`
(reported as `collects_prospect_details`):

| Event                                   | Sign-in                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------ |
| Does **not** add guests to the pipeline | `guest-check-in` — the visitor types their name and contact details      |
| **Adds** guests to the pipeline         | `guest-lookup` then `guest-confirm` — only recognised applicants sign in |

**Why the display code is in the path.** The organization is derived from the
room's display code, never from the request body — an anonymous caller must not be
able to name the tenant it writes to.

Response bodies are **snake_case**, as below.

#### `GET …/guest` — event detail for the sign-in page

Returns only what a visitor standing in the room can already see. **The event
description is withheld**, matching the kiosk display.

```json
{
  "event_id": "…",
  "event_name": "Volunteer Interest Night",
  "event_type": "recruitment",
  "start_datetime": "2026-08-14T23:00:00+00:00",
  "end_datetime": "2026-08-15T01:00:00+00:00",
  "location_name": "Station 1 — Community Room",
  "organization_name": "Example Volunteer Fire Department",
  "is_open": true,
  "closed_reason": null,
  "collects_prospect_details": false,
  "timezone": "America/New_York"
}
```

`timezone` is returned so an unauthenticated tablet renders department-local times
rather than falling back to whatever zone the device is set to.

#### `POST …/guest-check-in` — record attendance (non-pipeline events)

| Field               | Type   | Required | Notes                                                          |
| ------------------- | ------ | -------- | -------------------------------------------------------------- |
| `first_name`        | string | yes      | 1–100, must contain a non-whitespace character (`\S`), trimmed |
| `last_name`         | string | yes      | Same                                                           |
| `email`             | string | no       |                                                                |
| `phone`             | string | no       | ≤ 50                                                           |
| `organization_name` | string | no       | ≤ 255                                                          |
| `interest_reason`   | string | no       | ≤ 2000                                                         |
| `hp_website`        | string | no       | **Honeypot** — hidden in the real form                         |

**`201 Created`:**

```json
{
  "status": "checked_in",
  "attendee_id": "…",
  "event_name": "Volunteer Interest Night",
  "checked_in_at": "2026-08-14T23:07:11+00:00",
  "message": "You're signed in to Volunteer Interest Night."
}
```

The response deliberately says nothing about whether a prospect was opened, so
sign-in cannot be used to probe pipeline membership.

| Condition                                                                              | Response                                                 |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Per-IP rate limit exceeded                                                             | `429`                                                    |
| Per-event daily cap exceeded (`GUEST_CHECK_IN_DAILY_LIMIT`, default 300; `0` disables) | `429`                                                    |
| Honeypot populated                                                                     | **`201` with a plausible success body**, nothing written |
| The event adds guests to the pipeline                                                  | `400` `LB-EVT-006` — "Please see a member of staff"      |
| Outside the check-in window                                                            | `400` with the reason                                    |
| Event not in that room, or guest check-in not enabled                                  | `404`                                                    |

**Notes:**

- **Guests do not get the member early-arrival grace.** A member checking in early
  is identifiable and correctable; an anonymous early write is neither, so guests
  are held to the window the organizer configured.
- **A repeat sign-in does not create a second row** — matched on email where one
  was given, on name where it was not.
- **A guest pre-registered by staff keeps the details staff entered**; a kiosk
  sign-in only fills blanks.

#### `POST …/guest-lookup` — recognise an applicant (pipeline events)

| Field        | Type   | Required | Notes                                  |
| ------------ | ------ | -------- | -------------------------------------- |
| `email`      | string | yes      | Matched case-insensitively             |
| `hp_website` | string | no       | **Honeypot** — hidden in the real form |

Writes no attendance. **`200 OK`**, one of:

| `status`    | When                                                      | Body carries                                                  |
| ----------- | --------------------------------------------------------- | ------------------------------------------------------------- |
| `prospect`  | An **active** applicant in this department has that email | `display_name` (first name and last initial), `confirm_token` |
| `member`    | An active or probationary member account has that email   | a message pointing at the member QR code                      |
| `not_found` | Anything else, including withdrawn or rejected applicants | a message asking the visitor to see a member of staff         |

```json
{
  "status": "prospect",
  "display_name": "Jane S.",
  "confirm_token": "…",
  "message": "Welcome back! Please confirm this is you."
}
```

An applicant is checked before a member account. A populated honeypot answers
`not_found` and looks nothing up. Outside the window, after attendance is
finalized, or at an event that does not add guests to the pipeline, the lookup is
refused (`400` / `404`) before anything is matched.

#### `POST …/guest-confirm` — sign in a recognised applicant

| Field           | Type   | Required | Notes                         |
| --------------- | ------ | -------- | ----------------------------- |
| `confirm_token` | string | yes      | As returned by `guest-lookup` |

**`200 OK`** with the same body as `guest-check-in`; `status` is `checked_in`, or
`already_checked_in` for an applicant already signed in to this event. The
attendance is recorded with the name, email and phone on the applicant's record
and linked to it.

The token is a signed, ten-minute credential naming the applicant, the event, the
room and the department; the request never names the applicant itself. A token
that has expired, was issued for another event or room, or is not a confirm token
answers `400` ("This confirmation has expired…"). An applicant who stopped being
active between the two calls is refused with `400`.

---

### 9. Prospective Member Application Status

These endpoints use the token emailed to the applicant, not an API key.
The shared public per-IP rate limit applies. Treat the URLs as private.

| Method and path                                    | Result                                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET /application-status/{token}`                  | The applicant's limited status view as JSON.                                                                                    |
| `GET /application-status/{token}/next-meeting.ics` | An iCalendar download for the meeting shown on the status page; 404 if there is no upcoming meeting to show.                    |
| `POST /application-status/{token}/withdraw`        | Withdraws an open application. Send a JSON object with an optional `reason`; an application that is no longer open returns 409. |
| `POST /application-status/{token}/documents`       | Uploads a document the applicant's current stage asks for.                                                                      |

The upload is `multipart/form-data` with `document_type`, `stage_id` (both from
the status view's action) and `file` (PDF, JPEG, PNG or HEIC, up to 20 MB). It
answers 201, 404 when that document is not being asked for now, and 409 when it
is already on file. Each address may send 20 uploads an hour, then gets 429. The
file cannot be read back here.

An unknown or expired token, or a status page that is not enabled for the
pipeline, returns 404. See [Prospective Members](PROSPECTIVE_MEMBERS_MODULE.md)
for the applicant workflow.

### 10. Other Public Endpoints

These serve The Logbook's own public pages and emailed links. None takes an API
key: a `{token}` in the path is the credential, so treat the URL as private.

| Method and path                                                   | What it serves                                                                    |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /legal`                                                      | The department's own Privacy and Terms wording, where it has published any        |
| `GET /minutes`, `GET /minutes/{copy_id}`                          | Minutes the department has posted publicly. 404 when posting is off               |
| `GET /branding/…`                                                 | The department's logo as an app icon, splash screen or email logo                 |
| `GET`, `POST /event-guest/{token}/…`                              | Guest sign-in from an event's own QR code: the same four calls as section 8 above |
| `GET /follow-up-forms/{token}`, `PUT …/draft`, `POST …/submit`    | An applicant's follow-up form: read it, save a draft, submit it                   |
| `GET /shift-evaluations/{token}`, `POST …/submit`                 | An outside preceptor's shift evaluation, submitted once                           |
| `GET /physicals/{token}`, `GET …/documents/{document_id}`         | The physicals information page for an applicant, and its forms                    |
| `GET /finance/approvals/{token}`, `POST …/approve`, `POST …/deny` | A finance request sent to an approver with no account                             |

### Security Notes

#### Guest Check-In Protection _(2026-08-09)_

1. **Tenant resolution from the display code**, never from the request — and the
   event must be held in that room
2. **Opt-in per event**, off by default, because enabling it exposes an
   unauthenticated write path
3. **Rate limiting**: per-IP on every endpoint, plus a per-event daily ceiling
   (`GUEST_CHECK_IN_DAILY_LIMIT`, default 300) on sign-ins and, separately, on
   email lookups
4. **Lookup disclosure kept small**: an applicant is named by first name and last
   initial only, nothing is returned about a member account beyond the fact that
   it is one, every lookup is audited (outcome and applicant id, never the
   email), and a lookup works only while the event's check-in window is open
5. **Honeypot detection**: a populated `hp_website` receives a plausible answer
   and writes or looks up nothing
6. **Window enforcement** without the member early-arrival grace
7. **Minimal disclosure**: the event description is never exposed

#### Public Form Protection

Public form endpoints include multiple layers of protection:

1. **Rate Limiting**: Separate rate limits for viewing (60/min) and submitting (10/min) per IP address, with automatic lockout periods
2. **Input Sanitization**: Null bytes are removed and every answer is validated and length-limited per field type. Answers are stored as typed and escaped where they are shown
3. **Type Validation**: Server-side validation of email formats, phone numbers, numeric ranges, and allowed options for select/radio/checkbox fields
4. **Honeypot Detection**: A hidden `website` field is included in the form. Bots that fill it in are silently rejected with a fake success response
5. **Slug Validation**: Form slugs are validated against a strict 12-character hex pattern before any database query

---

## Integration Examples

Every example runs on **your own server**. The API key must never reach a
browser.

### JavaScript (Node.js)

```javascript
const API_KEY = process.env.LOGBOOK_API_KEY;
const BASE_URL = "https://your-logbook-instance.com/api/public/v1";

async function getOrganizationInfo() {
  const response = await fetch(`${BASE_URL}/organization/info`, {
    headers: { "X-API-Key": API_KEY },
  });

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  return response.json();
}

// Usage
getOrganizationInfo()
  .then((org) => console.log("Organization:", org.name))
  .catch((err) => console.error(err));
```

To show the result on a web page, have the page call a route on your own
server that returns it, as in [Security](#4-security) below.

### Python Example

```python
import requests

API_KEY = 'your-api-key-here'
BASE_URL = 'https://your-logbook-instance.com/api/public/v1'

def get_organization_info():
    headers = {
        'X-API-Key': API_KEY
    }

    response = requests.get(
        f'{BASE_URL}/organization/info',
        headers=headers
    )

    if response.status_code == 200:
        return response.json()
    else:
        raise Exception(f'API error: {response.status_code}')

# Usage
try:
    org = get_organization_info()
    print(f"Organization: {org['name']}")
    print(f"Type: {org['organization_type']}")
except Exception as e:
    print(f"Error: {e}")
```

### PHP Example

```php
<?php

$apiKey = 'your-api-key-here';
$baseUrl = 'https://your-logbook-instance.com/api/public/v1';

function getOrganizationInfo($apiKey, $baseUrl) {
    $options = [
        'http' => [
            'header' => "X-API-Key: $apiKey\r\n"
        ]
    ];

    $context = stream_context_create($options);
    $response = file_get_contents("$baseUrl/organization/info", false, $context);

    if ($response === FALSE) {
        throw new Exception('Failed to fetch organization info');
    }

    return json_decode($response, true);
}

// Usage
try {
    $org = getOrganizationInfo($apiKey, $baseUrl);
    echo "Organization: " . $org['name'] . "\n";
} catch (Exception $e) {
    echo "Error: " . $e->getMessage() . "\n";
}
?>
```

---

## Best Practices

### 1. Cache Responses

Cache API responses on your server to reduce requests and improve performance:

```javascript
// Cache for 5 minutes
const CACHE_TTL = 5 * 60 * 1000;
let cache = { data: null, timestamp: 0 };

async function getCachedOrgInfo() {
  const now = Date.now();
  if (cache.data && now - cache.timestamp < CACHE_TTL) {
    return cache.data;
  }

  const data = await getOrganizationInfo();
  cache = { data, timestamp: now };
  return data;
}
```

### 2. Handle Rate Limits

Wait before trying again after a 429. The per-key limit says when it resets;
the per-IP limit clears within a minute:

```javascript
async function fetchWithRetry(url, options, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    const response = await fetch(url, options);

    if (response.status === 429) {
      const reset = Number(response.headers.get("X-RateLimit-Reset"));
      const waitMs = reset ? Math.max(0, reset * 1000 - Date.now()) : 60000;
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }

    return response;
  }
  throw new Error("Max retries exceeded");
}
```

### 3. Error Handling

Always handle errors gracefully:

```javascript
async function safeAPICall() {
  try {
    return await getOrganizationInfo();
  } catch (error) {
    // getOrganizationInfo throws on any status outside 200-299
    console.error("The Logbook API could not be read:", error);
    return null;
  }
}
```

### 4. Security

- Never expose your API key in client-side code
- Make API calls from your server, not directly from browsers
- Use environment variables to store API keys

```javascript
// ❌ BAD - API key exposed in browser
const API_KEY = "logbook_abc123...";

// ✅ GOOD - API call from server
// server.js
app.get("/api/org-info", async (req, res) => {
  // getOrganizationInfo reads LOGBOOK_API_KEY from the server's environment
  const data = await getOrganizationInfo();
  res.json(data);
});
```

---

## Location Kiosk Display Endpoint

The display endpoint is designed for tablets left in rooms. It uses a non-guessable display code instead of an API key.

**Base URL:** `https://your-logbook-instance.com/api/public/v1/display`

### Get Location Display

Retrieve current event information for a location kiosk display.

**Endpoint:** `GET /display/{display_code}`

**Authentication:** None required. The display code itself serves as the access token.

**Parameters:**

| Parameter      | Type          | Description                                                                                                                                                             |
| -------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display_code` | string (path) | Location's display code. The endpoint accepts 6–12 alphanumeric characters; new codes are normally 8 characters, with a 12-character fallback if shorter codes collide. |

**Example Request:**

```bash
curl https://your-logbook-instance.com/api/public/v1/display/x7k9m2p3
```

**Example Response (active event):**

```json
{
  "location_id": "uuid-string",
  "location_name": "Station 1 — Training Room A",
  "current_events": [
    {
      "event_id": "uuid-string",
      "event_name": "Monthly Business Meeting",
      "event_type": "business_meeting",
      "start_datetime": "2026-02-18T19:00:00",
      "end_datetime": "2026-02-18T21:00:00",
      "check_in_start": "2026-02-18T18:00:00",
      "check_in_end": "2026-02-18T21:00:00",
      "is_valid": true,
      "location_name": "Station 1 — Training Room A",
      "require_checkout": false
    }
  ],
  "has_overlap": false,
  "timezone": "America/New_York",
  "badge_check_in_enabled": false
}
```

**Example Response (no active events):**

```json
{
  "location_id": "uuid-string",
  "location_name": "Station 1 — Training Room A",
  "current_events": [],
  "has_overlap": false,
  "timezone": "America/New_York",
  "badge_check_in_enabled": false
}
```

**Error Responses:**

| Status | Description                                                   |
| ------ | ------------------------------------------------------------- |
| 404    | Display code invalid, not found, or location inactive         |
| 429    | Display lookup limit exceeded (60 requests per minute per IP) |

**Notes:**

- Events appear in `current_events` only while their configured check-in window
  is open. The default Flexible window opens 60 minutes before the event and
  Strict does not open before the event starts.
- Event descriptions are intentionally excluded from the public response
- The frontend kiosk page at `/display/{code}` polls this endpoint every 30 seconds
- Display codes are generated automatically when locations are created and can be found on the Locations management page

### Record an ID Card Tap

**Endpoint:** `POST /display/{display_code}/badge-tap`

Checks a member in to the event open in the room, or out if they are already
in. It answers only while the room's own card reader and the department's NFC
ID Cards integration are both on, which `badge_check_in_enabled` reports. Send
`tag_uid`, and `tag_payload` when the card carries one. An unknown card, or no
open event, is a 200 with a `status` and `message` for the kiosk to show. The
member is named by first name and last initial only.

**Finding Display Codes:**

- Navigate to **Locations** (or **Facilities**) in the admin interface
- Each room card shows its display code and kiosk URL
- Click the URL to copy it to clipboard, then bookmark it on the room's tablet

---

## Support

For API support:

- Contact your organization administrator
- Report issues at <https://github.com/thegspiro/the-logbook/issues>
- API Status: Check `/health` endpoint

## Changelog

### Version 1.2.0 (2026-02-18)

- Added location kiosk display endpoint (`GET /display/{code}`) — no API key required
- Returns current events with QR check-in data for tablet displays in rooms
- Display codes auto-generated for all locations (8-char, non-guessable)

### Version 1.1.0 (2026-02-12)

- Added public form retrieval endpoint (`GET /forms/{slug}`)
- Added public form submission endpoint (`POST /forms/{slug}/submit`)
- Rate limiting for public form endpoints (60 views/min, 10 submits/min per IP)
- Honeypot bot detection for form submissions
- Input sanitization and type validation on all submitted data

### Version 1.0.0 (2026-02-07)

- Initial release
- Organization info endpoint
- Organization stats endpoint
- Public events endpoint
- Health check endpoint
