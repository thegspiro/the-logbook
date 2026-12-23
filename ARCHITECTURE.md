# The Logbook: Architecture Reference

> **Purpose:** how the parts of the application fit together, and where to look
> for the parts this page does not list.

This page describes structure and behavior that spans several files. It does not
repeat inventories that change with every release. Each of those has one home:

| You want                                          | Look in                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Every table, column and foreign key               | [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), generated from the models and checked in CI              |
| Every screen, its URL and the permission it needs | [APPLICATION_PAGES.md](APPLICATION_PAGES.md), checked in CI                                                  |
| Every API endpoint                                | `/docs` on a running backend with `ENABLE_DOCS=true`; the routers are mounted in `backend/app/api/v1/api.py` |
| Every permission and the default positions        | `backend/app/core/permissions.py`                                                                            |
| Every enum value                                  | the enum's class in `backend/app/models/`, mirrored in `frontend/src/constants/enums.ts`                     |
| Every scheduled task and how often it runs        | `TASK_INTERVALS_SECONDS` and `SCHEDULE` in `backend/app/services/scheduled_tasks.py`                         |
| Every setting                                     | `.env.example.full` and `backend/app/core/config.py`                                                         |
| Coding rules and conventions                      | [CLAUDE.md](CLAUDE.md)                                                                                       |

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Backend Structure](#2-backend-structure)
3. [Frontend Structure](#3-frontend-structure)
4. [Data Flows](#4-data-flows)
5. [Connections Between Modules](#5-connections-between-modules)
6. [Public and Unauthenticated Endpoints](#6-public-and-unauthenticated-endpoints)
7. [Navigation and Permission Gating](#7-navigation-and-permission-gating)
8. [Real-Time Updates](#8-real-time-updates)
9. [Scheduled Tasks](#9-scheduled-tasks)

---

## 1. System Overview

### Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                        Browser / PWA                             │
│  React 19 + TypeScript + Vite + Tailwind + Zustand + React Router│
└──────────────────────────┬──────────────────────────────────────┘
                           │ httpOnly cookies (auth)
                           │ CSRF double-submit
                           │ axios (withCredentials: true)
                           ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Nginx Reverse Proxy                           │
│              (production: port 80/443)                           │
└──────────────┬──────────────────────────────┬───────────────────┘
               │ /api/*                        │ /*
               ▼                               ▼
┌──────────────────────────┐    ┌──────────────────────────────┐
│   FastAPI + Uvicorn       │    │   Vite Static / Dev Server   │
│   (port 3001)             │    │   (port 3000)                │
│                           │    └──────────────────────────────┘
│  ┌─────────────────────┐  │
│  │  API v1 Router       │  │
│  │  (CSRF protected)    │  │
│  ├─────────────────────┤  │
│  │  Public API Router   │  │
│  │  (no CSRF, API key)  │  │
│  ├─────────────────────┤  │
│  │  WebSocket (/ws)     │  │
│  └─────────────────────┘  │
└────────┬──────────┬───────┘
         │          │
    ┌────▼───┐  ┌───▼────┐
    │ MySQL  │  │ Redis  │
    │  8.0   │  │  7     │
    └────────┘  └────────┘
```

### Request Flow

1. **Browser** sends the request with its httpOnly cookies, and a CSRF header on anything that changes data.
2. **Web server** passes `/api/*` to FastAPI and serves everything else from the built frontend. It also passes `/go/*` (short links) and `/.well-known/security.txt` to FastAPI.
3. **FastAPI** verifies the CSRF token, checks that the module is switched on, authenticates the session cookie and checks the permission.
4. **Service layer** applies the business rules and queries the database through SQLAlchemy async sessions.
5. **Response** is JSON. Its casing is chosen per schema module: those whose Pydantic models use `alias_generator=to_camel` answer in camelCase, and the rest answer in snake_case. Check `backend/app/schemas/<module>.py` before writing a frontend type.

### Services

`docker-compose.yml` runs MySQL, Redis, the backend, the frontend and ClamAV,
which scans uploads for malware. The Nginx reverse proxy, Elasticsearch, MinIO
and Mailhog are optional and sit behind Compose profiles.

### Organization Scoping

Each installation serves one department. Tables still carry `organization_id`,
or reach it through a parent row, and every query filters on it.

---

## 2. Backend Structure

```
backend/
├── main.py                 # App assembly, middleware, startup, background loops
├── alembic/versions/       # Migrations; the backend applies them when it starts
└── app/
    ├── api/
    │   ├── v1/api.py       # Mounts every signed-in router under /api/v1
    │   ├── v1/endpoints/   # One file per resource
    │   ├── public/         # Routers that need no session (section 6)
    │   └── dependencies.py # Session, permission, module and step-up checks
    ├── core/               # Config, database, security, permissions, audit, cache
    ├── models/             # SQLAlchemy models, one file per domain
    ├── schemas/            # Pydantic request and response models
    ├── services/           # Business rules, one class per feature
    └── utils/              # Shared helpers
```

Files in `core/` that other code depends on most:

| File                        | Purpose                                                                   |
| --------------------------- | ------------------------------------------------------------------------- |
| `config.py`                 | Settings read from the environment                                        |
| `database.py`               | Async engine and session factory                                          |
| `security.py`               | Tokens, password hashing, two-factor codes, AES-256-GCM encryption        |
| `security_middleware.py`    | CSRF check, rate limits, security headers, IP and country blocking        |
| `permissions.py`            | The permission registry and the default positions                         |
| `audit.py`                  | `log_audit_event()`, a tamper-evident hash chain                          |
| `encrypted_types.py`        | Column types that encrypt their value at rest                             |
| `suspicious_ip.py`          | Blocks an address after repeated failed sign-ins across accounts          |
| `captcha.py`                | Optional human check on sign-in and public forms                          |
| `breached_password.py`      | Refuses passwords found in known breaches                                 |
| `background_claim.py`       | Lets one worker at a time run the scheduled loops                         |
| `migration_lock.py`         | Keeps two backends from migrating one database at once                    |
| `cache.py`                  | Redis client                                                              |
| `websocket_manager.py`      | Inventory live updates (section 8)                                        |
| `geoip.py`, `geoip_sync.py` | Country lookup, and passing a rule change to every worker                 |
| `public_portal_security.py` | API keys and rate limits for the public portal                            |
| `utils.py`                  | `safe_error_detail()`, which removes internal details from error messages |

`require_permission()`, `require_all_permissions()`, `require_module()` and
`require_stepup()` are in `app/api/dependencies.py`, not in `core/`.

---

## 3. Frontend Structure

```
frontend/src/
├── App.tsx            # Routes, assembled from each module's get<Module>Routes()
├── pages/             # Screens that are not inside a module folder
├── modules/<module>/  # Feature modules: routes.tsx, and usually pages, components,
│                      #   services, store and types
├── components/        # Shared components; components/ux holds the building blocks
├── services/          # Shared API services, split by area
├── stores/            # Shared Zustand stores
├── contexts/          # Theme and the confirmation dialog
├── hooks/  utils/     # Shared hooks and helpers
├── constants/         # config.ts, enums.ts
└── types/             # Shared types
```

Some modules hold only `routes.tsx` (and sometimes components) and use screens
from `pages/` and services from `services/`: action items, admin, documents,
elections, events, forms, notifications, settings and training.

API requests go through one of two axios clients, which handle cookies, CSRF,
session refresh and the "confirm it is you" prompt the same way:

- `services/apiClient.ts` is the shared client. It also caches GET responses.
- `utils/createApiClient.ts` builds a client for one module's `services/api.ts`.

---

## 4. Data Flows

### Sign-In

```
LoginPage → POST /auth/login
  → backend sets httpOnly access and refresh cookies, and a readable csrf_token
  → frontend stores has_session in localStorage (a flag, never a token)
  → GET /auth/me returns the member and their permissions

On page refresh:
  → has_session present: GET /auth/me
  → 401: POST /auth/refresh once, shared by every waiting request, then retry
  → refresh refused: clear has_session and go to /login
  → database outage reported by the server: keep the session and retry later
```

Members with administrative permissions must use two-factor sign-in, with a
grace period to set it up. Sensitive actions also use `require_stepup()`, which
asks the member to confirm who they are again.

### Permissions

```
Backend:
  require_permission("a.view", "a.manage")      any one of them is enough
  require_all_permissions("a.view", "b.view")   every one is needed
  "*" grants everything; "module.*" grants everything in that module

Frontend:
  <ProtectedRoute requiredPermission="resource.action">
  authStore.checkPermission("resource.action")
```

A member's permissions come from their positions and their rank. The frontend
check decides what is shown. The backend check is what protects the data.

### Module Availability

Each department chooses its modules in **Settings**, and the choice is stored in
the organization's settings. There are no `MODULE_*_ENABLED` environment
variables.

```
Backend:  module_gate("finance") on the router in api/v1/api.py
            → 403 with the error code for a disabled module
Frontend: GET /organization/modules → navigation hides what is off
```

Routers that several modules share are left open on purpose, including events,
documents, forms, locations, labels, email templates and reports on compliance.
The reasons are in the docstring of `module_gate`.

### Partial-Update Flow _(2026-08-09)_

```
Edit form → blankToNull(value) / numberOrNull(value)   [utils/formValues.ts]
  → PATCH body carries: omitted key | null | value
  → Pydantic {Resource}Update, dumped model_dump(exclude_unset=True)
     (NOT exclude_none — that strips the clears a layer early)
  → service: apply_updates(instance, updates, skip={tenancy/identity columns})
       omitted  -> untouched
       value    -> written
       null     -> cleared, or ValueError -> 400 if the column is NOT NULL
       unknown  -> ValueError, rather than silently dropped
```

The three states are distinct end to end. On **create** the opposite coercion
applies — `|| undefined` omits blanks so `""` never reaches a validator. Getting
this backwards is what let a cleared field return after a reload behind a success
toast, and what left a requirement grading against a stale `required_hours` after
being switched from hours to shifts. See CLAUDE.md pitfall #1.

### Guest Check-In Flow

```
Visitor scans the guest QR on a room display
  → GET  /api/public/v1/display/{code}/events/{id}/guest        (no sign-in)
       organization comes from the display code, never from the request
       the event must allow guest check-in and be held in that room
  → POST /api/public/v1/display/{code}/events/{id}/guest-check-in
       per-address limit, per-event daily limit, hidden trap field for bots
       organizer's check-in window, without the early arrival members get
       → EventExternalAttendee (source = 'kiosk_qr')              always
       → ProspectiveMember + ProspectEventLink                    if they opted in
       → attendee.prospect_id (SET NULL, so removing an applicant
         never removes the attendance)
```

An event held where there is no room display uses its own link instead:
`/api/public/v1/event-guest/{token}/...` offers the same steps.

This is a path where **Events writes into Prospective Members**, which is why
`event_external_attendees` has a `prospect_id`.

### Shelf-to-Truck Supply Flow _(2026-08-10)_

The path an expiration date takes between Inventory and the Equipment Check
system. Before this existed the two records never spoke: the truck's contents
and the shelf stock behind them were separate ledgers.

```
Catalog                     Position on a truck              What a crew does
─────────────────────────   ──────────────────────────────   ───────────────────
InventoryItem
  └ InventoryLot (dated)    CheckTemplateItem
      quantity                inventory_item_id ────────────┐ link (quick-add
      expiration_date         required_quantity             │  search, or the
      │                       expected_quantity             │  reviewed bulk
      │                       quantity_on_truck  ◄── NULL = │  match pass)
      │                       restock_needed         never  │
      │                       lot_number / expiration_date  │  (legacy single-lot
      │                                                     │   columns; still
      │                       CheckItemDeployedLot[]  ◄─────┘   written, no longer
      └──── swap ──────────►    inventory_lot_id (SET NULL)     authoritative)
            −N on the lot       lot_number    ┐ snapshotted
            +N on the truck     expiration_date┘ so a deleted
                                quantity         shelf lot does not
                                                 erase the truck's record
```

**Derived, not stored.** A position's on-truck count is the **sum** of its
deployed lots; its expiration is the **earliest** of them. The supply worklist,
the apparatus inventory page, the equipment-check form and the item-to-apparatus
lookup all read those two derivations rather than `CheckTemplateItem`'s own
columns.

**Write paths into `quantity_on_truck` / `CheckItemDeployedLot`:**

| Entry point                   | Endpoint                                                 | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minus on the apparatus page   | `POST /equipment-checks/items/{id}/used`                 | Consumption — draws **first-expiring-first-out**, raises a restock report                                                                                                                                                                                                                                                                                                                                                                                           |
| Plus / recount                | `PUT /equipment-checks/items/{id}/quantity`              | Reconciles against the lots: short comes off soonest-first, over lands in an **undated** row                                                                                                                                                                                                                                                                                                                                                                        |
| Correct one lot               | `PUT /equipment-checks/items/{id}/deployed-lots/{lotId}` | Count, lot number and expiration together; zero quantity removes the lot                                                                                                                                                                                                                                                                                                                                                                                            |
| Swap fresh stock              | `POST /equipment-checks/items/{id}/swap`                 | `−N` on `inventory_lots.quantity`, `+N` as a deployed lot, `swap` changelog entry, clears the restock report                                                                                                                                                                                                                                                                                                                                                        |
| Withdraw a report             | `DELETE /equipment-checks/items/{id}/used`               | Clears the flag, reporter and note together                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Submitting an equipment check | `POST /equipment-checks/shifts/{id}/checks`              | A **recount** — a crew at the compartment outranks a running total that has drifted; `lot_found` / `serial_found` are written back onto the template item. `expiration_found` is recorded on the check but **not** written back _(2026-08-11)_ — a submitter asserting a fresh date must not be able to clear an expired-item auto-fail; authoritative expirations change only via the manage-level supply flows. Submitted items must belong to the named template |

**Permissions.** Everything in that table is crew work and sits behind
`inventory.check_submit` (the default member position) as well as the manage
permissions. Requiring an officer to record a replacement is what leaves the
bracket empty until morning. Reading — `GET .../apparatus/{id}/inventory`,
`GET .../items/{id}/deployed-lots` — additionally accepts `inventory.check_view`
or `inventory.view`.

**Guards worth knowing:**

- **Expired shelf stock is not ready stock.** Excluded from `ready_stock`, flagged
  in the payload, struck through in the UI and **refused by the swap** — putting
  it in service would fail the item on the next check.
- **Expiry is decided server-side**, recomputed from the soonest date aboard
  rather than from a client-supplied `is_expired` flag, because that flag is what
  force-fails a safety-critical item.
- **On-hand comes from in-date lots** for any item that has them and from
  `InventoryItem.quantity` for the rest. One shared helper backs the reorder
  alert, the items grid and the CSV export so the three cannot disagree.

### Data Caching

```
GET through the shared client → in-memory cache (utils/apiCache.ts)
  up to 30 seconds old: returned as is
  30 to 90 seconds old: returned, and refreshed in the background
  older: fetched again

A POST, PUT, PATCH or DELETE clears the cached entries it affects.
```

Endpoints that return personal or medical information are never cached. They are
listed in `UNCACHEABLE_PREFIXES` and `UNCACHEABLE_SUBSTRINGS` in
`utils/apiCache.ts`; add any new one there. The service worker does not cache
API responses at all.

---

## 5. Connections Between Modules

Most features write only to their own tables. These are the places where one
module reads or writes another's.

| From                | To                  | What happens                                                                | Where                                                             |
| ------------------- | ------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Events              | Meetings            | Create a meeting from an event                                              | `POST /meetings/from-event/{event_id}`                            |
| Meetings            | Minutes             | Create minutes from a meeting                                               | `POST /minutes-records/from-meeting/{meeting_id}`                 |
| Events              | Prospective Members | Guest check-in can create an applicant                                      | `guest_check_in_service.py`                                       |
| Elections           | Events              | Import an event's checked-in members as ballot recipients                   | Election screen, linked event                                     |
| Prospective Members | Elections           | A pipeline stage can hold a membership vote                                 | stage type `election_vote`                                        |
| Prospective Members | Forms               | The application is a published form                                         | `FormIntegration` with target `membership`                        |
| Forms               | Events, Inventory   | A submission can become a registration or an inventory record               | `FormIntegration` with target `events` or `inventory`             |
| Scheduling          | Training            | Finalizing a shift can create draft shift completion reports                | `POST /scheduling/shifts/{shift_id}/finalize`                     |
| Training            | Scheduling          | A shift completion report fills itself in from the shift                    | `GET /training/shift-reports/shift-preview/...`                   |
| Leave of absence    | Training            | Leave can create a training waiver                                          | `exempt_from_training_waiver` opts a leave out                    |
| Scheduling          | Equipment Checks    | A shift template names the checklists its shifts carry                      | `shift_template_equipment_checks`                                 |
| Equipment Checks    | Apparatus           | A failed check marks the vehicle deficient                                  | `apparatus.has_deficiency`                                        |
| Equipment Checks    | Inventory           | A checklist position points to a catalog item, and stock moves to the truck | `check_template_items.inventory_item_id`, and the flow above      |
| Inventory           | Members             | Issued property, and clearance when a member leaves                         | `/inventory/users/{user_id}/assignments`, `/inventory/clearances` |
| Locations           | Facilities          | A location can stand for a facility                                         | `locations.facility_id`                                           |
| Integrations        | Salesforce          | Push members, training and events; pull contacts                            | `/integrations/salesforce/...`                                    |
| Every module        | Audit log           | Sensitive actions are recorded                                              | `log_audit_event()`                                               |

### Action Items

Two tables hold action items, each with its own statuses:

| Table                  | Belongs to      | Statuses                                            |
| ---------------------- | --------------- | --------------------------------------------------- |
| `meeting_action_items` | a meeting       | open, in_progress, completed, cancelled             |
| `action_items`         | meeting minutes | pending, in_progress, completed, cancelled, overdue |

`GET /dashboard/action-items` merges them, and `/action-items` shows the merged list.

### Locations

A location is the shared "where" for events, training sessions, meetings and
shifts. When the Facilities module is on, a location can link to a facility. Its
`display_code` is what a room display uses to open `/display/{code}`.

---

## 6. Public and Unauthenticated Endpoints

These are mounted in `backend/main.py`, outside `/api/v1`, and do not use a session.

| Path under `/api/public/v1`                                                           | What authorizes the caller                                         | Purpose                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| `/organization/info`, `/organization/stats`                                           | public portal API key                                              | Department details for its own website       |
| `/events/public`                                                                      | public portal API key                                              | Public events                                |
| `/history/...`                                                                        | API key; `/history/files` and `/history/widget` use a signed token | Department history for its website           |
| `/application-status/{token}`                                                         | the applicant's link                                               | Application status, and withdrawing          |
| `/follow-up-forms/{token}`                                                            | the applicant's link                                               | A form requested during the application      |
| `/physicals/{token}`                                                                  | the applicant's link                                               | Information about the physical               |
| `/shift-evaluations/{token}`                                                          | the preceptor's link                                               | Evaluate a trainee's shift                   |
| `/finance/approvals/{token}`                                                          | the approver's link                                                | Approve or deny a request from outside       |
| `/calendar/{token}.ics`, `/calendar/org/{token}.ics`                                  | the token in the address                                           | Calendar feeds                               |
| `/display/{code}`                                                                     | the display code                                                   | Room displays and guest check-in             |
| `/event-guest/{token}`                                                                | the event's guest link                                             | Guest check-in without a room display        |
| `/forms/{slug}`                                                                       | none, rate limited                                                 | Published public forms                       |
| `/webhooks/salesforce/{integration_id}`, and `paypal`, `zeffy`, `documenso`, `calcom` | the provider's signature or secret                                 | Messages from connected services             |
| `/branding/...`, `/legal`, `/minutes`                                                 | none, rate limited                                                 | App icons, privacy and terms, posted minutes |
| `/health`                                                                             | none                                                               | Health of the public portal                  |

Outside that path:

- `GET /health` and `GET /health/detailed` report the backend's health.
- `/go/{code}` follows a short link.
- `/.well-known/security.txt` says where to report a security problem.
- `/api/mcp` is the Claude connector, which answers only a service key or an approved sign-in, and only when a department connects it.
- The department's public website is served on its own port. The members' address does not reach it.

A few `/api/v1` routes also accept a link's token instead of a session:
`/training/sessions/approve/{token}`, `/elections/ballot/...` (the token is in the
request body) and `/event-requests/status/{token}`.

---

## 7. Navigation and Permission Gating

The department's menu is either across the top or down the side. An
administrator picks one during setup and can change it in Settings. It is stored
with the department's branding, and each browser keeps a copy in
`localStorage` so the page draws correctly before the answer arrives.

A menu entry shows when its module is on and the member holds a permission it
needs. A screen checks again through `ProtectedRoute`, and the API checks a third
time. [APPLICATION_PAGES.md](APPLICATION_PAGES.md) lists the permission for each
screen.

---

## 8. Real-Time Updates

`WS /api/v1/inventory/ws` tells open inventory administration screens that
something changed. It accepts the session cookie only, checks that the page's
origin is allowed, and needs `inventory.manage`. `ConnectionManager` in
`core/websocket_manager.py` passes each event through Redis so that a change
handled by one worker reaches screens connected to another.

Everything else refreshes by asking again. The notification count, for example,
is polled once a minute while the page is visible.

---

## 9. Scheduled Tasks

The backend runs its own schedule. No cron job and no separate worker is needed,
and the application starts no Celery worker.

- `main.py` starts two loops: one sends scheduled emails every minute, and one checks every minute for tasks that are due.
- With several backend workers, `background_claim.py` gives each loop to one of them. Another takes over if that worker stops.
- Daily, weekly and monthly tasks run at a set time on the department's clock. The rest run at an interval.

| Endpoint                          | Permission                          | Purpose             |
| --------------------------------- | ----------------------------------- | ------------------- |
| `GET /api/v1/scheduled/tasks`     | `admin.access` or `settings.manage` | List the tasks      |
| `POST /api/v1/scheduled/run-task` | `system.run_tasks`                  | Run one immediately |
