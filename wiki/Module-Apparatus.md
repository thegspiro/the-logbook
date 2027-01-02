# Apparatus Module

The Apparatus module manages department vehicles, their equipment, maintenance,
operators and crew positions. It offers both a full module and a lightweight
"Basic" alternative.

> **Structured reference:** data models, the full endpoint-and-permission
> tables, data flows, edge cases and troubleshooting live in
> [docs/APPARATUS_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/APPARATUS_MODULE.md). This page is the
> feature overview.

---

## Key Features

### Full Apparatus Module

<!-- video: 8hm-maintenance-due-vertical.mp4 -->
<!-- /video -->

- **Vehicle Management** — Complete CRUD for department apparatus (engines, ladders, rescues, ambulances, etc.), with configurable types and statuses. There are no per-department custom fields: the unused custom-field endpoints and stored values were removed on 2026-12-12 (#5182)
- **Crew Positions** — Define crew positions per vehicle with minimum staffing requirements
- **Maintenance Tracking** — Schedule and track vehicle maintenance, inspections, and repairs, with configurable maintenance types and service providers
- **Equipment, Components, Fuel, Photos and Documents** — Per-vehicle equipment lists, components and component notes, fuel logs, photos and documents
- **Operators and EVOC levels** — Record who may drive each vehicle and the EVOC level a driver needs (see [EVOC driver levels](#evoc-driver-levels))
- **Status Tracking** — In-service, out-of-service, maintenance, reserve statuses, with status history
- **NFPA Compliance** — A department-wide switch (default on for fire and combined departments, off for EMS-only); when on, each tracked apparatus gets an NFPA tab grading its required NFPA tests from maintenance records, plus a hand-kept list of compliance items (see [NFPA compliance](#nfpa-compliance))
- **Equipment Checks** — Structured checklists for shift-based and standalone vehicle and equipment inspections, part of the Inventory module (see [Equipment checks](#equipment-checks))
- **Deficiency Tracking** — Automatic deficiency flagging when equipment check items fail, cleared when a later check passes

### Apparatus Basic (Lightweight)

- **Simple Vehicle List** — Unit numbers, names, and types
- **Crew Positions** — Define crew positions per vehicle
- **Shift Integration** — Vehicles appear in the shift creation dropdown
- **No Full Module Required** — Available when the full Apparatus module is disabled

---

## Pages

Every `/apparatus*` page also requires the Apparatus module to be enabled.

| URL                       | Page             | Permission (any one)                                         |
| ------------------------- | ---------------- | ------------------------------------------------------------ |
| `/apparatus`              | Apparatus List   | `apparatus.view`, `apparatus.manage`                         |
| `/apparatus/new`          | Add Apparatus    | `apparatus.create`, `apparatus.manage`                       |
| `/apparatus/:id`          | Apparatus Detail | `apparatus.view`, `apparatus.manage`                         |
| `/apparatus/:id/edit`     | Edit Apparatus   | `apparatus.manage`, or `apparatus.view` and `apparatus.edit` |
| `/apparatus/print-labels` | Print Labels     | `apparatus.view`, `apparatus.manage`                         |
| `/apparatus-basic`        | Apparatus Basic  | Any signed-in member                                         |

Edit Apparatus needs read access as well as the edit grant because the form
loads the unit through the by-id read, which accepts `apparatus.view` or
`apparatus.manage` only. An edit-only position used to reach the form and get
a false "Not Found"; it now gets Access Denied.

`/apparatus-basic` is the lightweight alternative used when the full Apparatus
module is disabled. The side navigation shows the correct link, and the
Apparatus entry is gated on the same permissions as the route, so a member
without them does not see it.

### Who sees the fleet

The apparatus pages are a maintenance and compliance workspace — inspection
expirations, out-of-service status, deficiency flags and driver
qualifications — so `apparatus.view` is **not** part of the baseline Member,
Firefighter or EMT grants. Officers, chiefs and administrators hold it, as does
the **Engineer** (driver/operator) rank and position, beside
`apparatus.maintenance`. A department that wants every member to see the fleet
can add `apparatus.view` to its Member position on the positions screen.

The crew-level **Apparatus Inventory** page
(`/inventory/checklists/apparatus-inventory`) fills its apparatus picker from
the scheduling roster rather than the Apparatus module, so members without
`apparatus.view` can still record a used item.

---

## API Endpoints

### Full Module

All under `/api/v1/apparatus`, gated on the Apparatus module. Reads accept
`apparatus.view` or `apparatus.manage`; most writes need `apparatus.manage`,
and record edits accept `apparatus.edit`.

```
GET    /api/v1/apparatus                     # List apparatus
POST   /api/v1/apparatus                     # Create apparatus
GET    /api/v1/apparatus/summary             # Fleet summary
GET    /api/v1/apparatus/archived            # Archived apparatus
GET    /api/v1/apparatus/{id}                # Get details
PATCH  /api/v1/apparatus/{id}                # Update
DELETE /api/v1/apparatus/{id}                # Delete
POST   /api/v1/apparatus/{id}/status         # Change status
POST   /api/v1/apparatus/{id}/archive        # Archive with a disposal record
```

Sub-resources follow the same pattern: `/types`, `/statuses`,
`/maintenance-types`, `/maintenance` (and
`/maintenance/due`), `/fuel-logs`, `/operators`, `/equipment`, `/components`,
`/component-notes`, `/service-providers`,
`/{id}/photos`, `/{id}/documents`, `/{id}/folders`, `/{id}/service-report`,
`/nfpa-compliance`, `/nfpa-settings`, `/{id}/nfpa-summary`, `/evoc-levels`,
`/evoc-check/{apparatus_id}/{user_id}` and `/driver-exceptions`. The full
table, with each endpoint's permission, is in
[docs/APPARATUS_MODULE.md](https://github.com/thegspiro/the-logbook/blob/main/docs/APPARATUS_MODULE.md).

**Expirations on the list** _(2026-12-13)_. Each item from `GET /apparatus`
and `GET /apparatus/archived` carries its registration, inspection, insurance
and warranty dates plus `expirations`: one entry per recorded date, soonest
first, each with `kind`, `expiresOn`, `standing` (`expired`,
`expiring_soon`, `current`) and `daysRemaining`, graded on the server as of
the department's today (`grade_apparatus_expirations`). A date due today is
expiring soon; it is expired the day after. Archived units get no entries.
`APPARATUS_EXPIRING_SOON_DAYS = 60` is the one window, and the fleet summary's
`*_expiring_soon` counts moved from 30 to 60 days to match. The list's
**Expirations** column shows every non-current entry, or the next date due
when none needs attention.

### Basic (Scheduling Integration)

```
GET    /api/v1/scheduling/apparatus          # List basic apparatus
POST   /api/v1/scheduling/apparatus          # Create basic apparatus
PATCH  /api/v1/scheduling/apparatus/{id}     # Update basic apparatus
DELETE /api/v1/scheduling/apparatus/{id}     # Delete basic apparatus (deactivated instead if in use)
POST   /api/v1/scheduling/apparatus/{id}/reactivate  # Bring a deactivated one back
```

---

## Editing and archiving a unit

<!-- video: 8he-crew-seats-vertical.mp4 -->
<!-- /video -->

<!-- video: 8hj-fuel-log-vertical.mp4 -->
<!-- /video -->

- **Clearing a field on edit persists.** The update endpoint applies
  `exclude_unset`, so the form sends emptied text, dates and numbers as
  explicit `null`. The four `NOT NULL` columns (`unitNumber`,
  `apparatusTypeId`, `statusId`, `minStaffing`) are never sent empty.
- **`fuel_type` has no default.** A unit nobody chose a fuel for is stored with
  no fuel type.
- **Archiving takes a disposal record** — method (sold, traded, donated,
  scrapped), date, reason and notes, plus buyer details for a sale. Archive
  from the apparatus page; the list row has no Archive button. Before
  2026-11-19 (#4390) archiving answered 500 **after** committing — the
  response lazy-loaded the type and status on the async session — so a user
  who retried got "Apparatus is already archived". `archive_facility` and
  `restore_facility` had the same fault and the same fix: each returns the
  record through its own eager-loading `get_*`.
- **An archived unit stays on its apparatus nights** _(2026-11-30, #4810)_.
  `ApparatusEventService._assert_apparatus` refuses archived units, but takes
  `already_on_night` for the units the night already carries, so **Edit this
  night** on a night whose engine was archived afterwards saves instead of
  answering "Invalid apparatus". A unit newly added to a night must still be
  unarchived.
- **A night's units are matched by apparatus** _(2026-12-04, #4930, AP2-26)_.
  `update_night_plan` gives each unit in the request the row already holding
  its apparatus, so a save that swaps two units' apparatus, or replaces a unit
  with a new one on the same apparatus, saves instead of answering 500 (units
  are unique on night and apparatus). A seat moved onto another unit in the
  same save that drops its old unit keeps its seated member; before, it was
  deleted with the old unit. **Edit this night** now asks before only a save
  that changes something, and a save that removes a seat members have asked
  for first lists who is waiting (**Decline the requests for the removed
  seats?**), going ahead only on **Remove and decline**; **Go back** returns
  to the dialog. Every seat change is
  audited, self sign-ups and releases included _(2026-12-22, AP2-30)_; moving a
  member writes a row for each seat.
- **Field errors and the single-save rule** _(2026-11-20, forms batch 23)_.
  The add / edit form and the Documents tab's upload form use `FormField`, with
  an `ErrorSummary` on the form. Adding refuses until every flagged box is
  fixed; an edit leaves a refused key out of the payload (so the stored value
  stands), saves the rest and keeps the box flagged. A status that requires a
  reason is never saved without one. Numbers are checked against the
  server's bounds before sending; Cancel and leaving ask before discarding.
  The facility overview, files, settings lookup dialog and the six extended
  sections (one shared `ResourceSection`) follow the same rule (batches 22 and
  23). See `docs/FORMS_REVIEW_2026-11-05.md`.
- **Apparatus document sub-folders** (Maintenance, Manuals, Inspections) are
  gated on apparatus and document permissions, not facilities permissions.
- **Deleting a photo or document keeps a library document** _(2026-11-20,
  app review AP2-7)_. A photo or document row that references a library
  document (`document:<id>`) is unlinked and the document kept; deleting it is
  the library's decision (`documents.manage` and a write on its folder). The
  vehicle's own upload (`source_type` `apparatus_photo` / `apparatus_document`
  for this vehicle) is deleted with its row unless another photo or document
  row still links it. The delete's refusals answer 400/403 rather than 500.
- **Sub-resource updates use `apply_updates`** _(AP2-8)_. A `null` for a
  `NOT NULL` column on an equipment or operator update (and, until they were
  removed on 2026-12-12, a custom-field update) is a 400,
  not a 500. _(2026-12-09, AP2-31)_ The same now holds for types, statuses,
  maintenance types, service providers, components, component notes and the
  apparatus itself; a `null` on an optional field still clears it.
- **Pass 9 fixes** _(2026-12-09, app review B2 pass 9)_:
  - A service-provider update checks email and website with the same patterns
    as create (AP2-32); before, a bad value was stored and every later
    provider list answered 500. `?specialty=` on the provider list now
    filters (AP2-35).
  - A component note or maintenance record naming a component on another
    apparatus is refused: "That component is not on this apparatus." (AP2-34)
  - A maintenance record created already completed is stamped with who
    completed it and, if no date was given, today in the department's
    timezone (historic entries excepted); reopening a record or a note clears
    who completed or resolved it, and when (AP2-36).
  - **API change (AP2-48, owner decision 2026-12-10):** the provider and
    component PATCH routes refuse `isActive` with a 422 naming the archive
    and restore actions, which need `apparatus.manage`. Components gained
    `POST /apparatus/components/{id}/restore`. No screen sent the flag.
  - A failed load now says so, with a retry, on the Maintenance, Fuel Logs,
    Operators and Equipment tabs ("These records could not be loaded."), in
    the maintenance form's type list (**Load the types again**), on **Driver
    exceptions** and in the blocked-driver window's approver lookup (AP2-38,
    -39, -42, -47). An open record with no due date reads "Scheduled _date_"
    or **No due date**, not "Due N/A" (AP2-40). A label link to deleted
    records says they no longer exist (AP2-46).
  - AP2-49 is built _(2026-12-22)_: the report-config routes are gone, and
    _(2026-12-23)_ so is their table. So is AP2-51: the label preview returns each label's record id and the print page
    pairs by it. Deleting a maintenance record
    or a component note writes an audit row _(2026-12-22, AP2-50)_.
- **The edit page never saves one vehicle's form onto another** _(AP2-9)_. The
  store drops a fetched record whose id is not the one in the URL, and the
  detail and edit pages wait for a matching record, so a failed fetch no
  longer leaves the previously opened vehicle in the form.
- **Tabs offer only what the caller may do** _(AP2-10)_. Maintenance and fuel
  add/edit need `apparatus.maintenance`, `.edit` or `.manage`; equipment
  add/edit needs `.edit` or `.manage`; every delete (maintenance, equipment,
  photo, document) needs `.manage`, matching the backend.
- **Fuel logs move the readings forward only** _(2026-12-14, #5264; AP2-13)_:
  `create_fuel_log` takes `mileage_at_fill` / `hours_at_fill` as the
  apparatus's current reading only when it has none or the fill's reading is
  higher, compared inside the `UPDATE` against the row as it stands. The fill
  keeps its own reading. A late receipt at 48,000 no longer rolls a truck at
  50,000 back. A
  status change is held to the same rule. Lowering a reading takes the
  apparatus edit and a reason, which is audited (`apparatus_reading_lowered`,
  2026-12-22).
- Custom fields (AP2-15) were retired on 2026-12-12. See
  `docs/KNOWN_LIMITATIONS.md` → "Apparatus — Three Decisions From App Review
  B2 Pass 6".

---

## NFPA compliance

Whether a department wants NFPA tracking depends on what it is, so it is a
switch:

- **Stored** as `apparatus.nfpa_compliance_enabled` in the organization
  settings, written with `PATCH /organization/settings` (`settings.manage`).
  Unset, it follows `organization_type`: on for `fire_department` and
  `fire_ems_combined`, off otherwise. `app/utils/apparatus_nfpa.py` is the one
  reader.
- **Enforced on the server.** Every NFPA endpoint answers 403 while the switch
  is off. Nothing is deleted; turning it back on restores the records.
- **Graded on the server.** `GET /apparatus/{id}/nfpa-summary` returns the
  NFPA-required maintenance types that apply to the vehicle's type, each with
  its last completed test, next due date and status (`current`, `due_soon`
  within 30 days, `overdue`, `scheduled`, `never_performed`), and the
  compliance items with an effective status (a past next due date reads
  `overdue`).

| Endpoint                                  | Purpose                                |
| ----------------------------------------- | -------------------------------------- |
| `GET /api/v1/apparatus/nfpa-settings`     | Effective switch, type default, choice |
| `GET /api/v1/apparatus/{id}/nfpa-summary` | Required tests and items, graded       |

The NFPA tab appears when the switch is on **and** the apparatus has
`nfpa_tracking_enabled`; the edit form offers that checkbox only while the
switch is on, and it is off by default for each new vehicle.

---

## EVOC driver levels

<!-- video: 8hc-evoc-on-a-vehicle-vertical.mp4 -->
<!-- /video -->

EVOC (Emergency Vehicle Operator Course) levels are organization-configurable
rows in `evoc_levels` — a level number, name, code and description, cumulative
by default (a higher level implies the lower ones) and optionally tied to a
training program. They are managed through `/api/v1/apparatus/evoc-levels`.

- **`apparatus.required_evoc_level_id`** is a nullable foreign key to
  `evoc_levels` (`ON DELETE SET NULL`): the minimum level needed to drive that
  vehicle.
- **`apparatus_operators.evoc_level_id`** records the level an operator holds.
- **Only current members become operators** _(2026-11-16, #4340)_. Creating an
  operator requires an active (or probationary), non-deleted member of the
  caller's org (`User.is_active`); otherwise a 400, "Only current members can be
  added as operators". The Add Operator picker lists only
  `isActiveAccount()` members. Existing operator rows for members who have
  since left are untouched and stay editable. Setting one back
  to active or certified is refused for a member who is not current, as adding
  is (AP2-14, 2026-12-22).
- `GET /apparatus/evoc-check/{apparatus_id}/{user_id}` answers whether a member
  meets a vehicle's requirement (`apparatus.view` or `scheduling.view`).
- **Deleting a level members hold is refused** _(2026-12-09, AP2-33)_.
  `apparatus_operators.evoc_level_id` is `ON DELETE SET NULL`, so a delete
  used to erase each holder's certification and the driver check then refused
  them. `DELETE /evoc-levels/{id}` now answers 400 "Cannot delete an EVOC
  level that members hold. Deactivate it instead, so their records keep it."
  A deactivated level still counts for its holders. The settings screen no
  longer reports a save as failed when only the refresh after it failed
  (AP2-44).
- **Driver exceptions** — a member can request an exception to the EVOC
  requirement (`POST /apparatus/driver-exceptions`). It confers nothing until
  someone else holding `apparatus.approve_driver_exception` approves it, and it
  can be revoked. The requester or the driver, if they hold that permission,
  can turn a pending request down _(2026-12-28)_. _(2026-12-09, AP2-37)_ The **Request exception** form on
  **Who Can Fill What → Driver exceptions** lists the Apparatus module's
  vehicles; it used to list the scheduling rigs, whose ids the backend
  refuses, so only **Any apparatus** could be sent. The blocked-driver window
  asks before discarding a half-written request (AP2-43).
- **The settings screen does not depend on Training** _(2026-12-07,
  ORU2-48)_. **Members Admin → Settings → EVOC Levels** reads the certifying
  programs from the Training router, which answers 403 `LB-ORG-002` when that
  module is off. Only a failed load of the levels hides the ladder (an alert
  with **Try again**, and no **Add Level**). When the programs cannot be read,
  the ladder stays, a linked level reads "Linked to a training program, not
  shown because …", and the **Certifying training program** control is locked
  with the stored link sent back unchanged on save.

---

## Equipment checks

<!-- video: 8ak-seal-not-full-vertical.mp4 -->

> **Short:** [The Seal Says Nothing Was Touched — Not That It's Full](https://www.youtube.com/shorts/XEPGbCbuZPs)

<!-- /video -->

<!-- video: 8hb-rig-deficiency-vertical.mp4 -->
<!-- /video -->

Equipment checklists belong to the Inventory module (a checklist is a list of
inventory items) and are documented in full in
[Inventory → Authoring and performing a check](Module-Inventory#authoring-and-performing-a-check).
In brief:

- **Template Builder** — checklist templates with nested compartments and
  items, targeting a specific apparatus or every apparatus of a type, and
  optionally assigned to positions (e.g. Driver/Operator checks). Presets exist
  for common apparatus types.
- **Item types** — five kinds of answer: `level` (a number against a
  threshold), `function` (pass/fail), `count` (a quantity; short of par is a
  restock line, not a failure), `expiry` (a date) and `presence` (present or
  absent). `header` and `text` are
  layout. `app/utils/check_types.py` is the write-side authority; the request
  schema still accepts legacy type names and normalizes them before storing.
- **Sealed containers** — a compartment can carry a numbered tamper seal
  (`check_template_compartments.is_sealed`). Confirming an intact seal whose
  number matches the last check carries the previous counts forward and passes
  the `function` and `presence` items _(`presence` since 2026-12-23)_; it never
  clears expiry dates or readings, and it does not write counts up to par.
  Like the one-tap compartment buttons, it leaves an item the crew already
  failed or marked not on the truck as it is.
  Nested sealed containers get their own card.
- **Performing a check** — on a shift or standalone, with photos (up to 3 per
  item). Expired items and counts below their Min to Pass or Critical Min fail
  regardless of the submitted result.
- **Deficiency flag** — a failed check sets `has_deficiency` and
  `deficiency_since` on the apparatus. It clears only when the latest check of
  every checklist the truck's crews are given is free of open findings
  _(2026-12-22)_. Failures notify shift officers and configured roles in-app and,
  optionally, by email.
- **Catalog linking, on-truck counts, restock reports and deployed lots** —
  positions link to inventory items (`inventory_item_id`), record
  `quantity_on_truck` (NULL means never counted), take used-item reports at
  the time of use (`inventory.check_submit`), and track each lot aboard
  separately (`check_item_deployed_lots`) so the soonest expiry shows.
  Withdrawing a restock report or swapping lots needs `inventory.check_manage` /
  `inventory.manage`; a swap by a crew member without `inventory.manage` is
  capped at the deployed quantity it replaces and requires the replaced lot to
  be aboard.

### Repairs and out of service

The alert for a failed check links to the rig's **Findings** tab
(`/inventory/checklists/apparatus/{id}?tab=findings`), which offers **Open a
repair** (`apparatus.maintenance`, `.edit` or `.manage`) and **Take the rig out
of service** (`apparatus.edit` or `.manage`). Neither happens on its own, and
neither is offered for a unit from the basic apparatus list. A rig that is out
of service is flagged on its shifts and, if it has any in the next 14 days, the
schedulers are emailed. Details:
[Repairs from a failed equipment check](https://github.com/thegspiro/the-logbook/blob/main/docs/APPARATUS_MODULE.md#repairs-from-a-failed-equipment-check).

### Pages

| URL                                                 | Page                                    | Permission (any one)                                               |
| --------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| `/inventory/admin/checklists/templates/new`         | Template Builder                        | `inventory.check_manage`                                           |
| `/inventory/admin/checklists/templates/:templateId` | Edit Template                           | `inventory.check_manage`                                           |
| `/inventory/admin/checklists/reports`               | Reports Dashboard                       | `inventory.check_view`                                             |
| `/inventory/admin/checklists/supply`                | Expiring on Apparatus (supply worklist) | `inventory.check_view`, `inventory.manage`                         |
| `/inventory/checklists/apparatus-inventory`         | Apparatus Inventory                     | `inventory.check_submit`, `inventory.check_view`, `inventory.view` |

All require the Inventory module to be enabled.

### API

Under `/api/v1/equipment-checks`: templates (`/templates`, `/templates/{id}`,
`/templates/{id}/clone`, `/templates/{id}/last-results`,
`/templates/{id}/last-seals`, `/templates/{id}/inventory-matches`,
`/templates/{id}/inventory-links`), compartments and items, checks
(`/shifts/{shift_id}/checklists`, `/shifts/{shift_id}/checks`, `/checks`,
`/checks/{id}`, `/checks/{id}/complete`, photo upload), the member's own
checklists (`/my-checklists`), reports (`/reports/compliance`,
`/reports/failures`, `/reports/item-trends`, CSV and PDF export) and the
on-truck stock endpoints (`/apparatus/{id}/inventory`,
`/supply/expiring-items`, `/items/{id}/used`, `/items/{id}/quantity`,
`/items/{id}/swap`, `/items/{id}/deployed-lots`).

### Data Model

| Table                         | Description                                                               |
| ----------------------------- | ------------------------------------------------------------------------- |
| `equipment_check_templates`   | Master template (name, timing, type, assigned positions)                  |
| `check_template_compartments` | Named sections, nested via `parent_compartment_id`                        |
| `check_template_items`        | Items with check type, expiration, serial/lot, quantity                   |
| `check_item_deployed_lots`    | Each lot aboard a position                                                |
| `check_item_truck_stock`      | One truck's count, lot, date and restock on a shared checklist's position |
| `shift_equipment_checks`      | Submitted check records                                                   |
| `shift_equipment_check_items` | Individual item results                                                   |
| `shift_equipment_check_seals` | Seal readings recorded on a check                                         |

---

## NFC Tags on the Fleet

**Check-In QR Codes** (`/locations/qr-codes`) is the department's directory of
every check-in code, one card per apparatus, so it is where a box of tags gets
written for a fleet in one sitting. The apparatus cards load only when both
the Apparatus and Scheduling modules are on and the viewer holds
`apparatus.view` or `apparatus.manage`; a tag writer with
`apparatus.manage_nfc_tags` alone reaches the page but sees no vehicle cards. **Write NFC tag** sits beside Copy URL /
Download PNG / Regenerate in each card's action row.

**Prefer an apparatus-keyed tag for anything physically mounted.** The URL is
`/scheduling/checkin?apparatus=<id>`, which resolves to whichever shift is
running when the tag is tapped — the shift whose start and end times span the
tap, else one that ended within two hours, else the next upcoming. Cancelled and
finalized shifts are skipped. One tag on the truck therefore serves every
shift. A shift-keyed tag is dead the moment that shift ends.

The member lands on the shift check-in page, which names the unit, date and
hours on screen so they can see which truck they were matched to before they
confirm. Whether a non-rostered member may check in is the
`restrict_checkin_to_assigned` setting (off by default, under Scheduling →
Settings).

- **Who is offered the writer.** `apparatus.manage_nfc_tags` gates **Write NFC
  tag** on the apparatus cards and in the shift detail panel's QR block. It is
  seeded on the President, Vice President, Chief, Deputy Chief, Assistant Chief
  and the Apparatus Officer. It gates the client only: writing never reaches
  the server, and the tag carries no secret.
- **Room cards write a different link.** The room kiosk cards encode
  `/display/{code}`, a public unauthenticated screen keyed by a non-guessable
  code, and that code is never written to a tag. A room card's writer (gated on
  `locations.manage_nfc_tags`, seeded on the same leadership plus the
  Facilities Manager) writes `/locations/{id}/check-in` instead — a signed-in
  page that forwards to the event open in that room. One rule
  (`parseNfcTagPath` with the `TAG_TARGETS` spec) governs both what the button
  offers and what a scan will accept. See
  [Training 06 — Room door tags](https://github.com/thegspiro/the-logbook/blob/main/docs/training/06-apparatus-facilities.md#room-door-tags).
- **A failed write raises a toast, not a silent no-op.** A silent failure looks
  exactly like a tag that was written — the member finds out by tapping a dead
  sticker.
- **Chrome on Android, over HTTPS.** Web NFC exists nowhere else and browsers
  expose it only in a secure context, so the button renders nothing on iOS,
  desktop, or a plain-`http://` LAN deployment. QR remains the universal path.

---

**See also:** [Scheduling Module](Module-Scheduling) | [Inventory Module](Module-Inventory) | [Role System](Role-System)
