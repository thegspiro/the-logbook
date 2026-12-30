# Medical Screening Module

Track and manage medical screenings, physicals, drug tests, fitness assessments, and psychological evaluations for members and prospective members.

## Overview

The Medical Screening module provides a centralized system for managing regulatory and organizational health screening requirements. It tracks individual screening records, monitors compliance status, and alerts administrators to upcoming expirations.

### Key Capabilities

- **Screening Requirements**: Define organization-level requirements with configurable frequency, role applicability, and grace periods
- **Screening Records**: Track individual screening history with scheduled/completed dates, provider info, results, and reviewer chain
- **Dual-Entity Support**: Records can be linked to active members or prospective members
- **Compliance Tracking**: Per-user and per-prospect compliance summaries showing current, expiring, and overdue screenings
- **Expiring Alerts**: Query screenings expiring within a configurable window (1-365 days)
- **Review Workflow**: Screenings can be reviewed by authorized personnel with timestamp tracking
- **Physicals Information Page** _(2026-12-02)_: one page per department, read by every member at `/medical-screening/info` — the office, how to schedule, what to bring, an FAQ and the blank forms in the Medical Screening documents folder
- **Scheduled-Screening Email** _(2026-12-02)_: a member is emailed when an officer schedules their screening for today or later, or moves it
- **Duty Clearance** _(2026-12-14)_: requirements marked `required_for_duty` decide whether a member is cleared for duty (`duty_clearance`), which Scheduling reads for seats that need medical clearance
- **Standards Library** _(2026-12-14)_: NFPA 1582's annual-evaluation components, adopted per component as ordinary requirements
- **Member View Setting** _(2026-12-14)_: the department chooses whether members see only their determination, their requirements and due dates (default), or their full record

---

## Architecture

### Frontend Module Structure

```
frontend/src/modules/medical-screening/
├── index.ts                    # Module barrel export
├── routes.tsx                  # Route definitions (/medical-screening, /medical-screening/info; public /physicals/:token)
├── paths.ts                    # SCREENING_INFO_PATH, kept out of types/ for the first-load bundle
├── utils/
│   └── infoPagePayload.ts      # Info page form values -> PUT payload (blanks to null)
├── types/
│   └── index.ts                # TypeScript types and enums
├── services/
│   └── api.ts                  # API service layer; publicScreeningInfoService (no session) for the applicant page
├── store/
│   ├── medicalScreeningStore.ts     # Zustand store: a loading flag and error per list; only the latest request for a list may write it
│   └── medicalScreeningStore.test.ts # Store tests
├── components/
│   ├── ComplianceDashboard.tsx      # Compliance overview dashboard
│   ├── PhysicalsInfoContent.tsx     # The Physicals page body, shared by the members' and the applicant's page
│   ├── ScreeningInfoPageForm.tsx    # The Info Page tab's editor
│   ├── ScreeningChargeSection.tsx   # A recorded visit's cost and payer, saved apart from the record
│   ├── ScreeningRecordForm.tsx      # Create/edit screening records
│   └── ScreeningRequirementForm.tsx # Create/edit requirements
└── pages/
    ├── ApplicantPhysicalsPage.tsx   # The same page for an applicant, by private link (/physicals/:token)
    ├── MedicalScreeningPage.tsx     # Main module page
    └── PhysicalsInfoPage.tsx        # The Physicals page every member reads
```

### Enums

| Enum              | Values                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `ScreeningType`   | `PHYSICAL_EXAM`, `MEDICAL_CLEARANCE`, `DRUG_SCREENING`, `VISION_HEARING`, `FITNESS_ASSESSMENT`, `PSYCHOLOGICAL` |
| `ScreeningStatus` | `SCHEDULED`, `COMPLETED`, `PASSED`, `FAILED`, `PENDING_REVIEW`, `WAIVED`, `EXPIRED`                             |

### Key Interfaces

| Interface              | Description                                                                     |
| ---------------------- | ------------------------------------------------------------------------------- |
| `ScreeningRequirement` | Organization-level requirement definition with frequency and role applicability |
| `ScreeningRecord`      | Individual screening record with dates, results, and review chain               |
| `ComplianceSummary`    | Aggregated compliance status for a user or prospect                             |

---

## Data Models

### `screening_requirements` Table

| Column                   | Type            | Description                                                                                                                                     |
| ------------------------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | `String(36)`    | UUID primary key                                                                                                                                |
| `organization_id`        | `String(36)`    | FK to organizations                                                                                                                             |
| `name`                   | `String(200)`   | Requirement name (e.g., "Annual Physical Exam")                                                                                                 |
| `screening_type`         | `ScreeningType` | Type of screening                                                                                                                               |
| `description`            | `Text`          | Detailed description                                                                                                                            |
| `frequency_months`       | `Integer`       | Months between required screenings (NULL = one-time)                                                                                            |
| `due_basis`              | enum            | _(2026-12-22)_ `after_visit` (default), `calendar` or `birth_month`                                                                             |
| `due_month`, `due_day`   | `Integer`       | _(2026-12-22)_ The `calendar` date; a NULL day is the last day of the month                                                                     |
| `applies_to_roles`       | `JSON`          | Array of position slugs (see below). A member is graded on the requirement only if they hold one; blank = everyone; prospects are always graded |
| `is_active`              | `Boolean`       | Whether requirement is currently enforced                                                                                                       |
| `grace_period_days`      | `Integer`       | Days after expiration before marking non-compliant (default: 30)                                                                                |
| `hard_limit_months`      | `Integer`       | _(2026-12-30)_ Months after the last clearance when it stops counting. Nullable (no limit); never below `frequency_months`                      |
| `required_for_duty`      | `Boolean`       | _(2026-12-14)_ Decides duty clearance. NOT NULL, server default false, so existing rows are unmarked                                            |
| `standard_reference`     | `String(120)`   | _(2026-12-14)_ Where the requirement comes from ("NFPA 1582", a state code section). Nullable                                                   |
| `standard_component_key` | `String(64)`    | _(2026-12-14)_ The library component it was adopted from. Unique per organization (`uq_screening_req_org_component`); NULL for hand-made rows   |
| `standard_cost`          | `Numeric(10,2)` | _(2026-12-17)_ Price of one visit for a member no position price applies to; 0 to 99,999,999.99. Nullable (unpriced)                            |
| `position_costs`         | `JSON`          | _(2026-12-17)_ `[{"position_id", "position", "cost": "125.00"}]`, at most 50; written by `app/services/screening_costs.py`, read defensively    |
| `billing_cadence`        | enum            | _(2026-12-17)_ `per_visit`, `monthly` or `quarterly`. NOT NULL, server default `per_visit`                                                      |
| `created_at`             | `DateTime`      | Creation timestamp                                                                                                                              |
| `updated_at`             | `DateTime`      | Last update timestamp                                                                                                                           |

**`applies_to_roles`** _(2026-12-22)_ is written by
`MedicalScreeningService._settle_applies_to`. A create or update may name a
position by slug or by name; the slug is what is stored, because it never
changes, so renaming a position does not drop its members from the requirement.
An entry no position of the caller's organization answers to, or that two
answer to, is a 422 on `applies_to_roles`. Grading also still matches a stored
name. Responses add `applies_to_positions`, `[{"slug", "name", "removed"}]`:
the current names, with `removed` true for an entry no position answers to.

### Screening costs _(2026-12-17)_

Owner decisions of 2026-12-16 and 2026-12-17: finance learns that a
screening will happen and what it costs. Prices belong to the requirement and
are never written to a member's record; a visit that has taken place carries
its cost in a separate charge row (see [Visit charges](#visit-charges-2026-12-18)).

- **Columns** above, migration `7ae174f4c2a9` (three guarded `add_column`s;
  existing rows come out unpriced and billed per visit; downgrade drops them).
- **Position prices** (`MedicalScreeningService._settle_position_costs`)
  must name a position of the caller's organization, by name or slug, and
  each position once; a name and a slug for the same position count as one.
  A refusal is a 400 naming the entry: "No position named 'X'; price a
  position the department has.", "More than one position answers to 'X';
  type the position's full name.", "'X' is priced more than once.", or, for a
  saved price whose position was removed, "'X' is no longer a position;
  remove this price or choose a current position." Prices are matched to a
  member by `position_id`, so a renamed position keeps its price and a
  removed one's applies to nobody. An update replaces the whole list; null or
  `[]` clears it; a null `billing_cadence` is a 400.
- **Pricing a visit** (`visit_cost`): the highest price among the member's
  positions that the requirement lists, else `standard_cost`, else unpriced.
- **Expected visits** (`MedicalScreeningService.expected_visits`): booked
  (a scheduled record in the window, for a current member or an open
  applicant) and due (each current member's next due date by
  `screening_deadline`, and each renewal after it by the frequency, for every
  active requirement graded on them). A booking stands in for the earliest due
  visit of the same member and requirement. Applicants count only when
  booked. At most three years ahead.
- **Forecast** (`app/services/screening_cost_forecast.py`,
  `GET /finance/reports/screening-costs?fiscal_year_id=&format=json|csv`,
  `finance.view`): the window is the fiscal year from today. `billing_date`
  places a visit on its own day (per visit), the first of the next month
  (monthly) or the first of the month after its calendar quarter
  (quarterly). Bills before the year or before this month are dropped; bills
  after the year ends are listed as `after_year_end` and left out of the
  totals. Unpriced visits are counted, not priced. The budget figure is the
  chosen category's budget for the year. _(2026-12-18)_ A visit already held
  costs what its charge says (below), the officer's figure included, billed
  on the cadence the charge recorded; one with no charge yet is priced from
  its requirement as before. A held visit linked to no requirement but with
  a charged cost is a row of its own, **Not linked to a requirement**
  (`UNLINKED_NAME`, `requirement_id` `""`), one per billing cadence, so the
  rows still add up to the year's total. Before, such a visit was counted as
  unpriced. _(2026-12-21, #5511)_ `by_requirement` is keyed by requirement
  **and** effective cadence throughout, so a requirement whose cadence changed
  returns one row for visits held under the old one and one for the rest;
  `requirement_id` alone is not unique in the response.
- **Category setting**: `Organization.settings["finance"]["screening_cost_budget_category_id"]`,
  `GET /finance/settings/screening-costs` (`finance.view` or
  `finance.manage`) and `PUT` (`finance.manage`, audited). The category must be
  the caller's and active, with no inactive ancestor: "Choose one of the
  department's active budget categories."

### Visit charges _(2026-12-18)_

Owner decisions of 2026-12-16 to 2026-12-18: once a visit has taken place,
finance learns that it happened, on what day, and what it cost, never what
kind of screening it was or how it came out.

`screening_charges` (migration `bb6823ce1398`; a new, empty table, guarded for
`create_all`; downgrade drops it with every override and payer):

| Column                | Type            | Description                                                                                       |
| --------------------- | --------------- | ------------------------------------------------------------------------------------------------- |
| `screening_record_id` | `String(36)`    | FK to `screening_records`, `CASCADE`. Unique (`uq_screening_charge_record`): one charge per visit |
| `visit_date`          | `Date`          | The record's `completed_date`                                                                     |
| `standard_cost`       | `Numeric(10,2)` | The price when the visit was recorded (`visit_cost`); null when nothing priced it                 |
| `billing_cadence`     | enum            | The requirement's cadence when recorded; `per_visit` with no requirement                          |
| `cost_override`       | `Numeric(10,2)` | The officer's figure for this visit; wins when set. `cost` is the override, else the price        |
| `paid_by`             | enum            | `department` (default) or `member` (to be reimbursed)                                             |
| `override_set_by/_at` | FK / `DateTime` | Who last changed the override, and when (`users.id`, `SET NULL`)                                  |

No type, status, result or requirement is stored: the record's link to its
requirement is ciphertext (MS-18), and a plaintext copy here would undo it.

- **When a charge exists** (`visit_held_on`, mirrored by `recordsAVisit` in
  `utils/screeningCost.ts`): any status but `scheduled` or `waived`, with a
  `completed_date` on or before the department's today. The forecast uses
  the same rule. `sync_charge` runs after every record create and update and
  after a member's own **mark done** (`screening_self_service.py`); it locks
  the record before reading the charge so two saves of one visit cannot
  insert two. A record that stops recording a visit loses its charge.
  Relinking to another requirement reprices it; otherwise the price stays as
  first recorded. Records saved before this revision have no charge until
  next saved.
- **`GET /records/{id}/charge`** (`medical_screening.manage`): the charge, or
  null. Audited as a PHI read (`medical_screening.charge_viewed`, with the
  record's subject ids), since it says a named member had a visit on a day.
- **`PUT /records/{id}/charge`** (`medical_screening.manage`):
  `{cost_override, paid_by}`, both optional; an omitted field is left alone
  and `cost_override: null` returns the visit to its price. 0 to
  99,999,999.99, two decimals. 404 for a record outside the organization;
  400 "A cost can be set once the visit has taken place. Save the record with
  the date it was done, and set the cost on or after that day." for one that
  records no visit yet. Audited (`medical_screening.charge_updated`, with the
  override and payer).
- **Frontend**: `ScreeningChargeSection` (**Visit cost**) in
  `ScreeningRecordForm`, shown on a saved record that records a visit. It
  saves on its own; a record saved with an unsaved cost keeps the dialog open
  ("Record saved. The visit cost below is not saved yet: save it, or undo the
  change to it."), and the discard guard counts an unsaved cost.
- **Finance reads charges through the forecast's totals.** The section's note
  says "Finance counts this cost in its screening forecast. It never sees the
  result."

### `screening_records` Table

| Column                                         | Type                     | Description                                                                             |
| ---------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| `id`                                           | `String(36)`             | UUID primary key                                                                        |
| `organization_id`                              | `String(36)`             | FK to organizations                                                                     |
| `requirement_id`                               | `EncryptedReference` 🔒  | Link to screening_requirements; no foreign key (see below)                              |
| `user_id`                                      | `String(36)`             | FK to users (nullable — NULL if prospect)                                               |
| `prospect_id`                                  | `String(36)`             | FK to prospective_members (nullable — NULL if user)                                     |
| `screening_type`                               | `EncryptedEnum` 🔒       | Type of screening (`ScreeningType`)                                                     |
| `status`                                       | `EncryptedEnum` 🔒       | Current status (`ScreeningStatus`)                                                      |
| `scheduled_date`                               | `DateTime`               | When screening is scheduled                                                             |
| `completed_date`                               | `DateTime`               | When screening was completed                                                            |
| `expiration_date`                              | `DateTime`               | When this screening expires                                                             |
| `provider_name`                                | `EncryptedText` 🔒       | Name of medical provider                                                                |
| `result_summary`                               | `EncryptedText` 🔒       | Brief result description                                                                |
| `result_data`                                  | `EncryptedJSON` 🔒       | Structured result data (scores, measurements)                                           |
| `reviewed_by`                                  | `String(36)`             | FK to users (reviewer)                                                                  |
| `reviewed_at`                                  | `DateTime`               | When review occurred                                                                    |
| `self_recorded`                                | `Boolean`                | Status last set by the record's own subject (MS-7)                                      |
| `long_gap_approved_at`, `long_gap_approved_by` | `DateTime`, `String(36)` | _(2026-12-22)_ On an entry screening: the Chief allowed the first annual past 13 months |
| `notes`                                        | `EncryptedText` 🔒       | Additional notes                                                                        |

> **Deleting a requirement keeps its records** _(2026-09-29)_. `requirement_id`
> is `ondelete="SET NULL"`, but `ScreeningRequirement.records` was declared
> `cascade="all, delete-orphan"`, so the ORM deleted every record filed under a
> requirement before the database's `SET NULL` could apply. The relationship
> now uses `passive_deletes=True` with no delete cascade: a deleted
> requirement only unlinks its records, which stay in each member's history.
> Pinned by `tests/test_medical_screening_requirement_delete_keeps_records.py`.
> Records deleted that way before the fix are gone.
>
> **No foreign key since 2026-11-10** (MS-18). `requirement_id` is ciphertext,
> which the database cannot match, so migration `ac1687769b62` dropped the key
> and the ORM relationship. The link is checked in-org when it is written, and
> `delete_requirement` clears its records' links in code, over the deleting
> department's records only. It locks the requirement and scans with a locking
> read, and a save that links a record locks the requirement it links to, so a
> link cannot be committed between the scan and the delete.

> 🔒 **Encrypted at rest** _(2026-08-09, app-review MS-1)_. The marked columns
> carry the module's PHI and use the transparent `EncryptedText` /
> `EncryptedJSON` column types from `app/core/encrypted_types.py` — AES-256-GCM,
> decrypting on read and encrypting on write, so service and endpoint code did
> not change.
>
> **Legacy plaintext rows stay readable.** A stored value without the ciphertext
> marker is returned as-is, so no backfill is needed for correctness;
> `backend/scripts/reencrypt_to_aesgcm.py` re-encrypts them as a background task.
> A value that _is_ marked as ciphertext and fails to decrypt **raises** rather
> than being returned as ciphertext or as empty — it fails closed.
>
> **`status` is encrypted too** _(2026-11-05, MS-18, owner decision)_. The
> outcome is PHI in its own right: "failed" beside a member's name and a
> psychological evaluation says what the encrypted notes would. It uses
> `EncryptedEnum`, which reads back as `ScreeningStatus` and **refuses any SQL
> comparison** (`TypeError`), because the same status encrypts differently on
> every write and a forgotten `.where(status == …)` would otherwise match
> nothing in silence. Every reader that filtered on it in SQL now loads the
> rows and compares in Python: `list_records` (filters, then pages), the
> expiring list (`current_result` picks the latest result per subject and
> requirement, replacing the old `superseded_record_clause`), the Members
> hub's missed-appointment item, and the pipeline's screening stage gate.
> Migration `80fa2c83bf9d`.
>
> **The type and the requirement link are encrypted too** _(2026-11-10,
> MS-18, owner decision of 2026-11-06)_. A record's `screening_type` is
> `EncryptedEnum` and its `requirement_id` is `EncryptedReference`, which also
> refuses SQL comparison. Migration `ac1687769b62` encrypts existing rows in
> place (legacy upper-case types normalised) and **refuses to run without
> `ENCRYPTION_KEY` when rows exist**. The records list's type filter, the
> expiring list's requirement match and the pipeline gate's type lookup now
> compare in Python. New audit entries carry neither the type (record created)
> nor the type filter's value (the records list logs only
> `screening_type_filtered`). A requirement's own type stays plaintext: it
> describes the department's policy, not a person.
>
> Still plaintext: the dates and the member link, which queries filter and
> sort on, and the type in audit entries written before 2026-11-10; see
> `docs/KNOWN_LIMITATIONS.md` (MS-18). Cross-reference:
> [wiki/Security-Encryption](../wiki/Security-Encryption.md#what-is-encrypted).

> **Schema note.** [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) is the generated,
> authoritative column-level reference for `screening_requirements` and
> `screening_records`.

---

## API Endpoints

### Requirements

| Method   | Path                                          | Permission                 | Description                                               |
| -------- | --------------------------------------------- | -------------------------- | --------------------------------------------------------- |
| `GET`    | `/api/v1/medical-screening/requirements`      | `medical_screening.view`   | List requirements (filter: `is_active`, `screening_type`) |
| `GET`    | `/api/v1/medical-screening/requirements/{id}` | `medical_screening.view`   | Get single requirement                                    |
| `POST`   | `/api/v1/medical-screening/requirements`      | `medical_screening.manage` | Create requirement                                        |
| `PUT`    | `/api/v1/medical-screening/requirements/{id}` | `medical_screening.manage` | Update requirement                                        |
| `DELETE` | `/api/v1/medical-screening/requirements/{id}` | `medical_screening.manage` | Delete requirement                                        |

### Records

| Method   | Path                                                   | Permission                 | Description                                                                                                                                                                |
| -------- | ------------------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/medical-screening/records`                    | `medical_screening.view`   | List records (filter: `user_id`, `prospect_id`, `screening_type`, `status`); `skip`/`limit`, with the total in `X-Total-Count`                                             |
| `GET`    | `/api/v1/medical-screening/records/{id}`               | `medical_screening.view`   | Get single record                                                                                                                                                          |
| `POST`   | `/api/v1/medical-screening/records`                    | `medical_screening.manage` | Create record — exactly one of `user_id` / `prospect_id` (422 otherwise)                                                                                                   |
| `GET`    | `/api/v1/medical-screening/subjects`                   | `medical_screening.manage` | Members and open prospects a record can be filed against (Add Record picker)                                                                                               |
| `GET`    | `/api/v1/medical-screening/positions`                  | `medical_screening.manage` | The department's positions (id, name, slug) for the requirement form                                                                                                       |
| `PUT`    | `/api/v1/medical-screening/records/{id}`               | `medical_screening.manage` | Update record (sets `reviewed_by`, `reviewed_at`)                                                                                                                          |
| `DELETE` | `/api/v1/medical-screening/records/{id}`               | `medical_screening.manage` | Delete record                                                                                                                                                              |
| `POST`   | `/api/v1/medical-screening/records/{id}/resend-notice` | `medical_screening.manage` | _(2026-12-22)_ Send the appointment confirmation again. 204; 409 when nobody can be emailed, 502 when the send fails. Audited (`medical_screening.schedule_notice_resent`) |
| `GET`    | `/api/v1/medical-screening/records/{id}/charge`        | `medical_screening.manage` | _(2026-12-18)_ The visit's charge, or null. Audited (`medical_screening.charge_viewed`)                                                                                    |
| `PUT`    | `/api/v1/medical-screening/records/{id}/charge`        | `medical_screening.manage` | _(2026-12-18)_ Set `cost_override` / `paid_by`. 400 until the record records a visit. Audited (`medical_screening.charge_updated`)                                         |

### Compliance

| Method | Path                                                          | Permission               | Description                                                                                                                                       |
| ------ | ------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/medical-screening/compliance`                        | `medical_screening.view` | Department roster: every member and open prospect graded, with totals (query: `standing=not_compliant\|expiring_soon\|compliant`)                 |
| `GET`  | `/api/v1/medical-screening/compliance/{user_id}`              | `medical_screening.view` | User compliance summary; 404 "Member not found" for an id that is not a member of the caller's organization                                       |
| `GET`  | `/api/v1/medical-screening/compliance/prospect/{prospect_id}` | `medical_screening.view` | Prospect compliance summary; 404 "Prospect not found" for an id outside the caller's organization                                                 |
| `GET`  | `/api/v1/medical-screening/expiring`                          | `medical_screening.view` | Expiring screenings (query: `days=30`, range 1-365). Passed, completed and waived records, each with its `status` and `expiration_from_frequency` |

### Physicals Information Page _(2026-12-02)_

| Method | Path                             | Permission                 | Description                                                                                                                                                |
| ------ | -------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/medical-screening/info` | Authenticated              | The page, plus the files in the Medical Screening folder the caller may open (`documents.view` and the folder's rule). Not audited: it describes no person |
| `PUT`  | `/api/v1/medical-screening/info` | `medical_screening.manage` | Replace the whole page: an omitted or blank field is cleared. Audited (`medical_screening.info_page_updated`). 409 when two first saves race               |

The router's module gate applies to both.

### Member self-service _(2026-12-07)_

| Method | Path                                                                   | Permission    | Description                                                                                                                                                                                                                                                     |
| ------ | ---------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/medical-screening/my/screenings`                              | Authenticated | The caller's own applicable requirements, each with its grade, last done date and open appointment, plus `claims_admin_hours`. No result, provider or notes                                                                                                     |
| `PUT`  | `/api/v1/medical-screening/my/screenings/{requirement_id}/appointment` | Authenticated | Book or move the caller's own appointment (`scheduled_date`, optional `scheduled_time`, `notify`). 400 for a past date; 404 for a requirement that does not apply to the caller. Audited as a record create/update                                              |
| `POST` | `/api/v1/medical-screening/my/screenings/{requirement_id}/complete`    | Authenticated | Mark it done (`completed_date`, optional `hours_start` + `hours_end`, both or neither). 400 for a future date, a repeat on the same date, hours with no category set, hours not on the completion date (department time), or hours the admin-hours rules refuse |

Both writes act only on the caller's own records and set `self_recorded`.
The router's module gate applies to all three.

### Duty clearance, standards and member view _(2026-12-14)_

| Method | Path                                                    | Permission                      | Description                                                                                                                                                                                     |
| ------ | ------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/medical-screening/settings`                    | `medical_screening.view`        | `{member_view}`: `determination`, `standing` (default) or `full`                                                                                                                                |
| `PUT`  | `/api/v1/medical-screening/settings`                    | `medical_screening.manage`      | Set `member_view`. Locks the organization row, deep-copies the settings JSON. Audited                                                                                                           |
| `PUT`  | `/api/v1/medical-screening/birthdays`                   | `medical_screening.manage`      | _(2026-12-22)_ Add a birthday to a member or applicant who has none; a stored one is never replaced                                                                                             |
| `GET`  | `/api/v1/medical-screening/long-gaps`                   | `medical_screening.approve_gap` | _(2026-12-22)_ Entry screenings whose first annual would fall past 13 months                                                                                                                    |
| `PUT`  | `/api/v1/medical-screening/long-gaps/{record_id}`       | `medical_screening.approve_gap` | _(2026-12-22)_ Allow or withdraw the later date                                                                                                                                                 |
| `GET`  | `/api/v1/medical-screening/standards`                   | `medical_screening.view`        | The standards and their components, each with `adopted_requirement_id` when already adopted                                                                                                     |
| `POST` | `/api/v1/medical-screening/standards/{key}/adopt`       | `medical_screening.manage`      | `{components: [{key, required_for_duty}]}`. Creates a requirement per component not yet adopted; returns `created` and `skipped`. 400 unknown component, 409 concurrent adoption. Audited       |
| `GET`  | `/api/v1/medical-screening/my/records`                  | Authenticated                   | The caller's own records with their clinical narrative. 403 unless `member_view` is `full`. Audited (`medical_screening.my_records_viewed`)                                                     |
| `GET`  | `/api/v1/medical-screening/shifts/{shift_id}/clearance` | `medical_screening.view`        | Clearance of each member in a seat that needs it, on the shift's date. Empty while enforcement is off; 404 for another department's shift. Audited (`medical_screening.shift_clearance_viewed`) |

`/my/compliance` and `/my/screenings` also carry `member_view` and
`duty_clearance`. Under `determination` their counts are null and `items` is
empty, and the two self-service writes are refused (403, "Your department's
medical officer arranges your screenings. Contact them to book or record
one.").

`MedicalScreeningService.duty_clearance(org, user_ids, as_of)` returns
`cleared`, `not_cleared` or `not_applicable` per member of the organization
(others get no entry), grading the active `required_for_duty` requirements
that apply to the member with `_grade`, grace periods included, on `as_of` or
the department's today. A member no such requirement applies to is
`not_applicable`. Rows with `self_recorded` set are skipped, so a member's own
completion does not clear them until someone else saves it. Adopted
requirements start every 12 months (the component's frequency), applying to
everyone, with `grace_period_days` 0 and `standard_reference` "NFPA 1582"
(`services/screening_standards.py`). The component list is a summary written
from general knowledge of the standard, and says so.

### Physicals page by an applicant's private link _(2026-12-05)_

| Method | Path                                                       | Permission         | Description                                                                                                    |
| ------ | ---------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/public/v1/physicals/{token}`                         | None (token-based) | The same page for an applicant. `documents_folder_id` is always null. `Cache-Control: no-store`                |
| `GET`  | `/api/public/v1/physicals/{token}/documents/{document_id}` | None (token-based) | One form the page lists, from the department's own document storage. Anything the page would not list is a 404 |

Rate-limited per IP (60 a minute). Every failure is the same 404, whichever check failed.

---

## Permissions

| Permission                       | Description                                                                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `medical_screening.view`         | View requirements, records (without their clinical narrative) and compliance status                                                |
| `medical_screening.view_details` | Also read a record's clinical narrative: `provider_name`, `result_summary`, `result_data`, `notes` (MS-14). `.manage` reads it too |
| `medical_screening.manage`       | Full CRUD: create/update/delete requirements and records                                                                           |
| `medical_screening.approve_gap`  | _(2026-12-22)_ Allow a first annual more than 13 months after the entry screening. Names and dates only. Seeded to the Fire Chief  |

---

## Frontend Components

### MedicalScreeningPage

Main module page with:

- **Compliance Dashboard**: Overview of member screening compliance across all requirement types
- **Requirements tab**: List and configure screening requirements
- **Records tab**: `ScreeningRecordsPanel` _(2026-12-22)_: records newest first, paged on `X-Total-Count`, filtered by screening type and (managers) person; **Resend** on a scheduled record
- **Info Page tab** _(2026-12-02)_: `ScreeningInfoPageForm` for `medical_screening.manage`; a pointer to the page itself for anyone else. _(2026-12-09, MS2-30)_ While the admin-hours categories are loading or have failed, a saved **Credit physicals to** shows as "The saved category (loading the list)" / "(the list could not be loaded)" rather than falling back to the first option, "Don't offer admin hours"; the "could not be loaded" hint shows only after a real failure. _(MS2-31)_ Each formatted field's hint and error are tied to its editor through `RichTextEditor`'s `describedBy` / `invalid` props
- **30-day expiring banner** _(2026-12-09, MS2-32)_: a failed check shows "Screenings expiring in the next 30 days could not be checked." with **Check again** (which re-reads 60 days, since the Compliance tab shares the list), instead of no banner. Screenings past due but in their grace period are counted apart from those coming due _(2026-12-23)_

### PhysicalsInfoPage _(2026-12-02)_

`/medical-screening/info`, gated on the module only (`ProtectedRoute requiredModule`), with a **Physicals** entry in the side and top navigation for every member. Draws only the sections that hold text, links web addresses in the text sections and FAQ answers, and downloads each form through the Documents API.

Since 2026-12-07 it opens with `MyPhysicalsPanel` ("Your physicals"): each requirement that applies to the member, its standing as the backend graded it, the booked appointment, and **Set date / Change date** (`MyAppointmentDialog`) and **Mark done** (`MyScreeningDoneDialog`). The panel draws nothing for a member with no applicable requirement. _(2026-12-09, MS2-29)_ The panel makes its own request and stays mounted whatever happens to the page read, so a failed page load (the error and **Try again** replace only the page body) no longer hides booking and marking done. _(2026-12-14)_ The panel follows `member_view`: under `determination` it shows only the duty determination (nothing when it is `not_applicable`); otherwise it opens with the determination when a duty requirement applies, and under `full` it also lists **Your records** from `my/records`.

### ComplianceDashboard

The Compliance tab:

- `ComplianceRoster`: every member and open applicant, graded, with totals and a
  filter (not compliant, expiring within 30 days, compliant)
- `SubjectCompliancePanel`: one person's requirements, opened from their row
- **Screenings Expiring Within 60 Days**

### ScreeningRequirementForm

Create/edit form with:

- Name, description, screening type
- Frequency (months) — a new requirement starts recurring every 12 months
  with **One-time requirement (not recurring)** unticked _(2026-11-10,
  W71b-5)_; an existing one opens as saved
- **Applies to Positions** and each position price are chosen from the department's positions (`useScreeningPositions`, _2026-12-22_)
- Grace period configuration
- **Standard** (`standard_reference`, cleared with `blankToNull` on update) and **Required for duty** _(2026-12-14)_
- **Cost** _(2026-12-17)_: **Cost per visit**, **Prices for particular positions** (**Add a position price**) and **Billing**. A blank cost is omitted on create and sent as `null` on edit; costs are sent as decimal strings (`utils/screeningCost.ts` `parseCost`). The note reads "Each visit takes its price from here when it is recorded, and Finance uses the prices to forecast screening costs. No one is billed from them." The list shows `costSummary`, e.g. "Cost: $150.00 per visit, Interior Firefighter $425.50. Billed quarterly."
- Active/inactive toggle

`AdoptStandardDialog` _(2026-12-14)_ is opened by **Start from a standard** on the Requirements tab; `MemberViewSetting` sits at the top of the Info Page tab, editable with `.manage`.

### ScreeningRecordForm

Create/edit form with:

- Member or prospect selector
- Requirement and screening type
- Scheduled and completed dates
- "Email the member a confirmation", when the save schedules a member
- Provider name
- Result summary and structured data
- Notes field
- _(2026-12-18)_ **Visit cost** (`ScreeningChargeSection`), on a saved record
  that records a visit: **This visit's cost**, **Who paid the clinic**, **Save
  cost**. See [Visit charges](#visit-charges-2026-12-18)

---

## Data Flows

### Screening Lifecycle

```
Requirement Defined
  → Record Created (status: SCHEDULED)
  → Screening Completed (status: COMPLETED or PASSED/FAILED)
  → Waiting on the doctor (PENDING_REVIEW, until a result is saved)
  → Next due date (the record's expiration date, else the requirement's due rule)
  → Next Screening Due (new record created)
```

### Prospect-to-Member Conversion

Converting an applicant sets the new member's `user_id` on every record filed
against them and keeps `prospect_id`, so the records count for the member at
once (`_relink_screenings_to_member`). Nothing has to be linked by hand.

### Cross-Module Integration

| Module              | Integration                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prospective Members | Screening records can be linked to prospects; compliance status visible in pipeline                                                                                                           |
| Compliance          | None: medical screening is graded on its own and does not change a member's compliance percentage                                                                                             |
| Scheduling          | _(2026-12-14)_ Seats marked under Scheduling Settings → General → Medical clearance are gated on `duty_clearance` for the shift's date; see [Module-Scheduling](../wiki/Module-Scheduling.md) |
| Notifications       | Expiry reminder emails, behind the `medical_screening_expiry` rule; the scheduled-screening confirmation and the day-before reminder (see below)                                              |

### Physicals information page _(2026-12-02)_

`screening_info_page_service.py`. One `screening_info_pages` row per
organization (unique `organization_id`): the office (`office_name`,
`address_line1`/`2`, `city`, `state`, `zip_code`, `phone`, `email`, `hours`),
`scheduling_instructions`, `preparation_instructions`, `general_information`
and `faq_entries` (JSON list of `{question, answer}`, at most 50, assigned
whole, read defensively: a stored entry longer than the response limits is
left out rather than truncated, MS2-26). The save locks the row. The office
`email` refuses `?`, a space, `<`, `>` and `"`, and since 2026-12-05 accepts
`'` and `&` (`o'brien@…`, MS2-25).

The listed forms are the `ACTIVE` documents in the system root whose slug is
`medical-screening` (`MEDICAL_SCREENING_FOLDER_SLUG`, added to
`SYSTEM_FOLDERS`), by name, at most 100. Only system roots count, so a
member-made folder of the same name is not listed. The folder is created by
`DocumentService.initialize_system_folders`; no migration adds it to an
organization that already has its system roots.

**Formatting** _(2026-12-05)_. `content_format` (`text` | `html`, default
`text`, migration `c9558088051d`) says how the three instruction fields and
the FAQ answers are written. The officer's form edits them with
`RichTextEditor` and always saves `html`; a plain page is converted to
paragraphs as it loads, so opening one is not an unsaved change. With `html`,
`ScreeningInfoPageUpdate` cleans each of them through
`app/utils/rich_text.sanitize_html` (the minutes subset: paragraphs, bold,
italic, underline, two heading levels, lists, quotes, http/https/mailto
links), stores one with no words as NULL, and holds the words — not the
markup — to 5,000 characters; the stored HTML may reach 20,000. The page shows
`html` through `RichText`, which cleans it again, and `text` as typed with
links made clickable. The office fields stay plain: they are written into
emails.

The page shows **Last updated** with `updated_at` in the reader's timezone
once the page is configured _(2026-12-05)_; a never-saved page shows none.

### Member self-service _(2026-12-07)_

`screening_self_service.py`. A member books, moves and marks done their own
screenings from the physicals page (owner decision 2026-12-07).

- **Which requirements.** The ones `MedicalScreeningService.applicable_requirements`
  returns for the member, the same set the compliance roster grades against
  (pitfall #29). Any other id is a 404.
- **Booking.** Moves the member's open `scheduled` record for the requirement,
  or creates one. A past date is refused: that is "mark done". With `notify`
  (the default) the confirmation and its calendar invite go out exactly as when
  an officer books it; the day-before reminder runs either way.
- **Marking done.** Completes the open appointment booked for that date or
  earlier, or creates a record, as `pending_review` since 2026-12-22; a booking for a later date stays
  booked, with its reminder. It waits on the doctor like any other visit and carries `self_recorded`, so
  officers see the member recorded it. A future date, or a second completion
  on the same date, is refused. The user row is locked and the records read
  with `FOR UPDATE` (pitfall #27), so two taps make one record.
- **Admin hours.** `screening_info_pages.admin_hours_category_id` (migration
  `3aa46a733fcb`, nullable, `ON DELETE SET NULL`) names the category physicals
  are credited to, chosen on the officer's info page form ("Credit physicals
  to"). Only an active category in the organization is offered or accepted.
  When it is set, the member may enter when the visit started and ended; the
  service files a **pending** entry through `AdminHoursService.create_manual_entry`,
  with its overlap, 24-hour and no-future checks, described only as
  "Department physical". The record and the entry commit together, or neither
  does. The applicant's page never carries the category.
- **Scope.** Every applicable requirement type is offered, not only physicals
  (owner decision 2026-12-07): requirements differ between departments, and
  some combine the drug screening with the physical in one appointment.

### Scheduled-screening email _(2026-12-02)_

`screening_schedule_notice_service.py`, called by the record create and
update endpoints after the record commits. `schedule_notice_due` sends when
the record is for a member or an applicant (since 2026-12-05), its status is `scheduled`, its
`scheduled_date` is today or later in the organization's timezone, and the
save made it so (a new record, a status changed to scheduled, or a new date).

- **Template:** `screening_scheduled` ("Medical Screening Scheduled",
  `email_templates_medical_screening.py`). Variables: `recipient_name`,
  `screening_name`, `scheduled_date`, `office_name`, `office_address`,
  `office_phone`, `office_hours`, `office_details_html` (raw, built from
  escaped values), `office_details_text`, `info_url`. A department can switch
  it off. Since 2026-12-19 the shipped description and the `recipient_name`
  ("The member or applicant") and `info_url` ("…or an applicant's private
  page") hints say applicants receive it. Variable hints are re-synced to
  every stored copy whenever the templates list is read
  (`EmailTemplateService.list_templates`); the description is not, so a copy
  created earlier keeps "Sent to a member when an officer schedules…".
- **Email choice:** `EmailKind.TRAINING_REMINDERS`, through
  `member_receives_email` (the master email switch stops it; neither does
  when the kind is required). Since 2026-12-19 that kind's `includes` list in
  `email_policy.py` names the confirmation and the day-before and day-of
  reminders.
- **Never copied:** in `RECIPIENT_ONLY_TYPES`, so the send layer adds no
  template copies and saving CC, BCC or CC positions on it is refused ("This
  email names a member's medical screening, so it is sent to the member alone
  and cannot be copied to anyone"). Sent without `db`, so no message-history
  copy is kept.
- **Gates:** a current member with an address, and the member's
  `EmailKind.TRAINING_REMINDERS` choice; or, since 2026-12-05, an applicant
  with an address still in the pipeline (see below). Email only.
- **Runs twice, sends once:** the claim is a `screening_schedule_notices` row
  unique on `(screening_record_id, scheduled_date)`; inserted, sent, then
  committed. A failed send deletes the claim, but nothing re-tries until a
  later save changes the status or date (the module docstring's "the next save
  that schedules the record tries again" holds only for such a save).
- **One row per record** _(2026-12-05, MS2-23)_: claiming a new date deletes
  the record's rows for any other date, and a save that takes the record out of
  `scheduled` deletes them all. So A → B → A, or waived → rescheduled on the
  same date, sends again; before, the old row for A was still there and the
  member was left holding B.
- **A save that sent no email** _(2026-12-09, MS2-27)_: the officer's notify
  box unticked, a member's own booking with the email off, and marking done
  all skip `notify()`, so MS2-23's cleanup did not run for them.
  `ScreeningScheduleNotices.withheld()` now drops the record's rows after any
  such save that moved the date or time or took the record out of
  `scheduled`; a save that leaves the appointment alone keeps its row. Before,
  A (emailed) → B (no email) → A answered `ALREADY_SENT` and nothing went out.
- **Error path** _(2026-12-05, MS2-24)_: a send that raises releases only the
  claim this call made; any other failure rolls back what this call left
  uncommitted and never deletes a claim an earlier save committed.
- **Dashboard link** _(2026-12-05)_: `DashboardReadiness` shows **Physicals:
  where to go and what to bring** under the readiness card while
  `screeningsNeedAction` (an overdue or expiring-soon count) and the module is
  on. A member with no certifications on record who taps the card goes to
  `SCREENING_INFO_PATH` instead of the notifications inbox.

Migration `dc1577ba3a1d` adds the enum value and both tables; it touches no
existing row.

**Skipping the confirmation** _(2026-12-05)_. The record create and update
requests take `notify_member` (default `true`, never stored). `false` skips
that save's confirmation — for an appointment the member booked themselves.
The record form shows **Email the member a confirmation** (**the applicant**
on a prospect's record), ticked, only when the save would send one, and sends
`notify_member: false` only when it is cleared. The day-before reminder below
is for members only.

**Appointment time and calendar invite** _(2026-12-05)_.
`screening_records.scheduled_time` (`TIME NULL`, migration `dc867b3cb490`)
is the appointment's wall-clock time in the organization's scheduling
timezone; a time without a date is refused on create and on update. The form
offers it, with **Clear time**, once a scheduled date is set.

- `{{scheduled_date}}` reads "January 12, 2027 at 9:30 AM" when a time is set,
  so a template a department saved earlier shows it unedited;
  `{{scheduled_time}}` is the time alone.
- The confirmation attaches `appointment.ics`
  (`screening_calendar_invite.py`): a one-hour event at that time, converted
  to UTC, or an all-day event when there is no time. The title is always
  "Medical appointment" — calendars are shared, and the email body is where
  the screening is named. The office is the location; the description links
  to the information page. One UID per record, with a SEQUENCE that grows on
  each send, so a rescheduled appointment moves the event in most calendars.
  The file is written to a temporary directory for the send and removed.
- A new time, even on the same day, confirms again: the notice key is now
  `(screening_record_id, scheduled_date, scheduled_time_key)`, where
  `scheduled_time_key` is `HH:MM` or empty (empty for every row written
  before times existed).

### Day-before and day-of appointment reminders _(2026-12-05, day-of 2026-12-07)_

`screening_appointment_reminder_service.py`, run by the scheduled task
`medical_screening_appointment_reminders`. Since 2026-12-09 it is checked hourly
and sends only between 06:00 and 12:00 on the organization's clock
(`SEND_FROM_HOUR` / `SEND_UNTIL_HOUR`); repeat runs are no-ops through the
`(record, date)` claim. Before, the in-process scheduler ran it every 24 hours
from whenever the backend started, so the day-of reminder fired at that hour. A member whose screening is
`scheduled` for tomorrow, in the organization's timezone, is emailed once.
Since 2026-12-07 an applicant is too, at the address on their application,
with their private physicals link (below) as `{{info_url}}` in place of the
members' page.

- **Template:** `screening_appointment_reminder` ("Medical Screening
  Appointment Reminder"), with the same variables as the confirmation, so
  `{{scheduled_date}}` carries the time when one is set. It attaches no
  invite: the confirmation already did. Never
  copied (`RECIPIENT_ONLY_TYPES`), sent without `db`. Switched off, nothing is
  claimed: it only looks one day ahead, so there is no backlog.
- **Gates:** the module is on; a current member with an address; the member's
  `EmailKind.TRAINING_REMINDERS` choice. For an applicant's record: the
  applicant is in this department and in `OPEN_PROSPECT_STATUSES`, the test
  that also decides whether their link opens. A record carried across to
  membership reminds the member. Skipped when a confirmation for that
  date was sent in the last 24 hours (an appointment booked today for
  tomorrow).
- **Runs twice, sends once:** `(screening_record_id, scheduled_date)` is
  unique on `screening_appointment_reminder_sends`. A run claims, sends and
  commits one at a time; a failed send rolls its claim back, so a later run
  the same day retries.
- **On the day** _(2026-12-07)_: the same run then reminds, under
  `screening_appointment_day_of` ("Medical Screening Day-Of Reminder", same
  variables), each appointment **today** that has no claim: one booked after
  yesterday's run, or one yesterday's run skipped as just confirmed. It shares
  the claim key, so an appointment is reminded once. Skipped when the
  confirmation went out today (booked this morning) or its time is at or
  before the run's own time. Its template switches off on its own. Migration
  `bb4e71b335a0` adds the type.

Migration `b911b3aee4e7` adds the enum value and the table; it touches no
existing row.

### Applicants' private link _(2026-12-05)_

An applicant cannot sign in, so their copy of the scheduled-screening email
links to `/physicals/<token>` rather than `/medical-screening/info`. They are
emailed at the address on their application while they are in the pipeline
(`active`, `on_hold` or `approved`). The member-only gates (account status and
the `TRAINING_REMINDERS` preference) do not apply, because an applicant has
neither.

- **The token** (`screening_info_links.py`): an HMAC-SHA256 over the
  department, the applicant and an expiry 90 days out. The key is derived from
  `SECRET_KEY` for this purpose alone, so a History public link cannot open
  it. Rotating `SECRET_KEY` voids every outstanding link.
- **Not the status-page token:** an applicant's application-status token can
  also withdraw the application, and a physicals email is the kind people
  forward. This link opens one read-only page and its forms.
- **Checked on every request:** the applicant must still exist in the
  department the token names and still be in the pipeline, and the department
  must still run Medical Screening. A withdrawn, rejected, inactive or
  transferred applicant's link stops working at once.
- **Forms:** the page lists the folder's forms only while the folder is open
  to every member: organization visibility, no permission, role or owner
  restriction. A restricted folder shows no forms rather than leaking them to
  someone without an account. A download is held to exactly the listed set
  (`applicant_document`).

### Due dates and waiting on the doctor _(2026-12-22)_

Owner decisions of 2026-12-22. Two functions hold the rules, and every reader
(roster, member view, duty clearance, seats, digest, expiring list, expected
visits, MCP tools) goes through them:

- **`screening_due_rule.next_due`** works out the due date of a completed visit
  from the requirement's `due_basis`. For a yearly date, a visit up to
  `EARLY_VISIT_MONTHS` (6) before the date satisfies it. An entry screening's
  first annual is held to the frequency plus `ENTRY_GAP_EXTRA_MONTHS` (13
  months for a yearly one) until `long_gap_approved_at` is set.
- **`current_result`** grades one person on one requirement. A `PENDING_REVIEW`
  visit on or before the earlier clearance's last covered day (grace period
  included) keeps it going; a later visit, or one with no clearance behind it,
  does not clear. `awaiting_result_since` carries the visit date.

A `birth_month` requirement for a person with no birthday sets
`missing_birthday` and leaves the current clearance in place.

**Reminder** (`screening_awaiting_reminders.py`, daily task
`screening_awaiting_reminders`): holders of `medical_screening.manage` are
emailed at 30 days waiting and every 30 after. One row per record, recipient
and step on `screening_awaiting_reminder_sends` makes a second run a no-op; a
failed send releases its claim. Migration `8b2f6d1e94a7`.

### Hard limit and follow-up _(2026-12-30)_

Owner decisions of 2026-12-30. Migration `b7d2c49e61a8`.

- **Hard limit** (`screening_requirements.hard_limit_months`). `current_result`
  caps the last covered day at `screening_due_rule.hard_limit_day`, counted from
  the `completed_date` of the latest passed or completed record. It overrides
  the grace period and a waiting visit. A waiver exempts while it runs and does
  not restart the count. A result with no completed date has no limit. A limit
  shorter than the frequency is refused on `hard_limit_months`.
- **Follow-up** (`screening_records.follow_up_needed`, encrypted, and
  `follow_up_due`). Open while the record is `pending_review` or `failed`
  (`follow_up_open`). It never changes the grade. The text is a narrative field:
  read and written only with the clinical detail permission, and shown to the
  member it is about. Rosters carry `follow_up_record_id` and `follow_up_due`
  only. A date with no text is a 400.
- **Emails** (`screening_awaiting_reminders.py`): the send row's `topic` says
  which reminder it was. The member and coordinators hear 30 and 7 days before
  the limit; the member 7 days before the follow-up date and on it, coordinators
  on it. A new or changed follow-up emails the member at once unless
  `notify_follow_up` is false. No email names the screening or what is needed,
  and member copies are left out of email history.

### Expiry reminders _(2026-11-10, W71b-4)_

`screening_reminder_service.py`, run daily by the scheduled task
`medical_screening_expiry_reminders`. The member is emailed 90, 60, 30
and 7 days before a screening falls due, as for certifications. Only the most
urgent tier reached is sent, and the tiers skipped are marked spent.

- **Which screenings:** the Compliance tab's own expiring list
  (`get_reminder_candidates`), narrowed to current members and screenings not
  yet due. The list itself already applies the roster's position scope, so
  only requirements the member is graded on remain.
- **Gates:** the module is on; the **Medical Screening Expiry** notification
  rule is not disabled (with no rule, reminders are on); and the member's
  **Training and certification reminders** email choice
  (`EmailKind.TRAINING_REMINDERS`).
- **Email only.** No text and no bell entry, since a bell entry is stored in
  plaintext. The subject names nothing; the body names the requirement and
  the due date only.
- **Template** _(2026-12-05, migration `1a54c458c998`)_:
  `screening_expiry_reminder` ("Medical Screening Due Reminder",
  `RECIPIENT_ONLY_TYPES`), rendered through `render_stored_or_default`. The
  default keeps the old subject, links to `/medical-screening/info` (it
  linked to the dashboard) and carries the office from the information page,
  read once per run. A member with no name is greeted "Hello there,". Still
  sent without `db=`, so no plaintext copy is kept. Switched off, the tier is
  claimed and committed unsent (`skipped_switched_off`), so switching it back
  on sends no backlog.
- **Editing the medical templates** (owner decision, 2026-12-15): any
  template in `RECIPIENT_ONLY_TYPES` (`is_medical_template`) is edited, and
  its attachments changed, only by a holder of `medical_screening.view`
  (`_refuse_medical_edit_without_access` in `email_templates.py`), and its
  HTML passes `protected_template_link_problems`: own-host links, lone
  placeholders, `mailto:` and `tel:` only, and no markup-carrying raw
  variable inside a tag (`_RAW_VARIABLES_SAFE_IN_A_TAG` names the three that
  may be). Refusals are field errors (`TemplateFieldsRefusedError`). The
  digest re-checks its rendered HTML before each send, allowing only the
  logo's address beyond that.
- **Runs twice, sends once.** `(screening_record_id, tier_days, due_date)` is
  unique on `screening_reminder_sends` (migration `cf93f3b65274`). A run
  claims, sends and commits one screening at a time; a crash after the send
  sends again the next day.

### Clearance digest _(2026-12-15)_

`medical_clearance_digest_service.py`, run daily by the scheduled task
`medical_clearance_digest` (06:20). Everyone holding `medical_screening.view`
is emailed the members in seats marked as needing medical clearance
(Scheduling settings, seat gate on warn or block) over the next 14 days, today
included, who will not be cleared on the day of their shift.

- **Who is listed:** live assignments (not declined or cancelled) of current
  members in a marked seat, graded by `duty_clearance` on the shift's date —
  the seat gate's and the roster badges' own answer, so a member in a grace
  period is cleared.
- **Gates:** the module is on; the **Medical Clearance Digest** notification
  rule is not disabled (with no rule it is on); the seat gate is not off; the
  template is not switched off; and the recipient's **Scheduling officer
  duties** email choice (`EmailKind.SCHEDULING_DUTIES`).
- **Email only, and narrow.** The body names the member, the date and the
  seat; never the requirement or a result. The subject names nobody. No bell
  entry and no text; sent without `db=`, so no Message History copy.
- **Template** (migration `ff74d198ae14`): `medical_clearance_digest`
  ("Medical Clearance Digest", `RECIPIENT_ONLY_TYPES`). Never scheduled by
  hand (`NEVER_SCHEDULED_TYPES`), and its subject may not carry the list
  (`digest_subject_problems`; the sender also renders the subject with the
  list blanked, since `EmailService` logs subjects).
- **Runs twice, sends once.** `(organization_id, recipient_id, digest_date)`
  is unique on `medical_clearance_digest_sends`. A run claims, sends and
  commits one recipient at a time; a failed send releases the claim, so the
  next run tries again.

---

## Configuration

### Module Availability

Module availability is controlled per organization at runtime via the organization's `enabled_modules` setting. Enable it in **Organization/Admin Settings > Modules**. There is no deployment-level environment flag. While the module is off, the API refuses its requests with a 403.

---

## Edge Cases

| Scenario                                                | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record linked to both user_id and prospect_id           | Rejected with a 422 on create — a record names exactly one member or one prospect                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Prospect transferred to membership                      | The transfer sets the new member's `user_id` on the prospect's records and keeps `prospect_id`, so they count for the member (`_relink_screenings_to_member`). Migration `beedcad5b36a` does the same for prospects transferred earlier; both ids on one record mark exactly the records carried across (W71b-2, owner decision 2026-11-02)                                                                                                                                                                                                         |
| Record linked to neither                                | Rejected with a 422 on create; rows created before 2026-10-05 may still carry neither                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `frequency_months = NULL`                               | One-time screening that does not recur and has no automatic expiration                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Record saved with no `expiration_date`                  | Falls due `frequency_months` after `completed_date` — the frequency of the requirement it is linked to (`screening_deadline`), or on the yearly date its `due_basis` names. Its own date always wins; with no positive frequency or no completed date it stays compliant indefinitely. Responses mark such a date `expiration_from_frequency: true`                                                                                                                                                                                                 |
| Grace period after expiration                           | Applied (MS-16): compliant until the due date plus `grace_period_days`; meanwhile `in_grace_period: true`, `grace_period_ends`, a negative `days_until_expiration`, and counted as expiring soon (`screening_deadline`)                                                                                                                                                                                                                                                                                                                             |
| Record linked to no requirement                         | Counts toward no requirement and is not on the expiring list; a record satisfies only the requirement it is linked to. Link it from the Edit dialog (`requirement_id` on `PUT /records/{id}`)                                                                                                                                                                                                                                                                                                                                                       |
| Due date or grace period past the calendar              | A `9999-12-31` expiration date, or a frequency or grace period whose arithmetic overflows, reads as never falling due (`screening_deadline` catches the `OverflowError`/`ValueError`; MS2-16, 2026-11-30). Before, one such row returned 500 for the whole roster and failed the daily reminder run. Since 2026-12-22 the inputs are bounded: 1,200 months, 3,650 days, dates before 2200 (MS2-20)                                                                                                                                                  |
| Position-scoped requirement the member no longer holds  | Left off `/expiring` (and the reminders and MCP tool built on it): `_due_in_window` applies the roster's `_applicable_requirements` scope (MS2-17, 2026-11-30). Departed members and closed prospects are still listed (MS2-18)                                                                                                                                                                                                                                                                                                                     |
| Expiring query with days=0 or >365                      | Rejected with a 422 — `days` must be between 1 and 365 (default 30); it is not clamped                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Member, prospect or requirement from another department | Rejected with a 400 on create: "Invalid member", "Invalid prospect" or "Invalid screening requirement"                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Requirement deactivated                                 | Existing records preserved; requirement excluded from future compliance calculations                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A newer `FAILED` record for the requirement             | The latest result decides (`_DECIDING_STATUSES`: passed, completed, waived, failed): a failure leaves the requirement unmet, with no expiration, until a later satisfying record supersedes it, and the older pass leaves `/expiring`. Scheduled and expired records decide nothing; a pending-review visit is handled by `current_result` (see [Due dates and waiting on the doctor](#due-dates-and-waiting-on-the-doctor-2026-12-22)). Ties: latest `completed_date`, undated lowest, then later `created_at` (owner decision 2026-11-02, W71b-1) |
| Screening waived                                        | Status set to `WAIVED`; satisfies a requirement like `PASSED`/`COMPLETED` (`_SATISFYING_STATUSES`), and a lapsing waiver is listed by `/expiring`                                                                                                                                                                                                                                                                                                                                                                                                   |
| Provider name not provided                              | Optional field; no provider info displayed in compliance dashboard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

---

## Troubleshooting

| Issue                                       | Cause                                                | Fix                                                                                                |
| ------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Module not visible in navigation            | Module not enabled for the organization              | Enable Medical Screening in Organization/Admin Settings > Modules (`enabled_modules`)              |
| Compliance shows 0%                         | No requirements defined                              | Create at least one active screening requirement                                                   |
| Prospect screening missing after conversion | The record was filed against a different application | Conversion links the applicant's own records to the member; check which applicant the record names |
| Expiration dates not calculating            | Missing `frequency_months` or `completed_date`       | Ensure both are set for recurring screenings                                                       |

---

**Document Version**: 1.1
**Last Updated**: 2026-12-23
**Maintainer**: Development Team
