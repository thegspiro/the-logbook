# Custom Forms Module

Comprehensive form builder with public-facing forms, cross-module integrations, and security hardening.

## Overview

The Forms module allows organizations to create custom forms for both internal workflows and public-facing data collection. Forms can be linked to other modules (Membership, Inventory, Events) to automatically process submissions.

### Key Capabilities

- **16 Field Types**: Text, textarea, email, phone, number, date, time, datetime, select, multiselect, checkbox, radio, file, signature, section_header, member_lookup
- **Public Forms**: Share forms via unique URLs or QR codes without requiring authentication
- **Cross-Module Integrations**: Route form submissions to the Membership, Inventory or Events module
- **Submission Management**: View, filter, and manage all submissions
- **Security**: Input sanitization, rate limiting, bot detection, and type validation

---

## Architecture

### Database Models

| Model             | Description                                                                      |
| ----------------- | -------------------------------------------------------------------------------- |
| `Form`            | Form definition with name, description, category, status, public access settings |
| `FormField`       | Individual fields within a form with type, validation rules, and display options |
| `FormSubmission`  | Submitted form data with metadata (submitter info, IP, timestamps)               |
| `FormIntegration` | Links a form to a target module with field mappings                              |

### Enums

| Enum                | Values                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FormStatus`        | `draft`, `published`, `archived`                                                                                                                                                 |
| `FormCategory`      | `safety`, `operations`, `administration`, `training`, `other`                                                                                                                    |
| `FieldType`         | `text`, `textarea`, `number`, `email`, `phone`, `date`, `time`, `datetime`, `select`, `multiselect`, `checkbox`, `radio`, `file`, `signature`, `section_header`, `member_lookup` |
| `IntegrationTarget` | `membership`, `inventory`, `events`                                                                                                                                              |
| `IntegrationType`   | `membership_interest`, `equipment_assignment`, `event_registration`, `event_request`                                                                                             |

### Key Files

| File                                    | Purpose                                              |
| --------------------------------------- | ---------------------------------------------------- |
| `backend/app/models/forms.py`           | SQLAlchemy models for all forms tables               |
| `backend/app/schemas/forms.py`          | Pydantic request/response schemas                    |
| `backend/app/services/forms_service.py` | Business logic, sanitization, integration processing |
| `backend/app/api/v1/endpoints/forms.py` | Authenticated API endpoints                          |
| `backend/app/api/public/forms.py`       | Public (no-auth) API endpoints                       |
| `frontend/src/pages/FormsPage.tsx`      | Admin interface for managing forms                   |
| `frontend/src/pages/PublicFormPage.tsx` | Public-facing form renderer                          |

---

## Form Lifecycle

```
Draft  ──(publish)──>  Published  ──(archive)──>  Archived
  ^                        |                          |
  |                        v                          |
  +────────────────── (unpublish) ────────────────────+
```

- **Draft**: Form is being built. Not accepting submissions.
- **Published**: Form is live and accepting submissions. If `is_public` is enabled, accessible via public URL.
- **Archived**: Form is no longer accepting submissions. Historical submissions are preserved.

The return arrow from Archived is an API transition only: `PATCH` with
`status: draft` is accepted from either state, but the Forms page offers
**Unpublish** only on a published card and has no control that restores an
archived form.

_(2026-12-06)_ The form card's **Unpublish** action (published forms,
`forms.manage`) is a PATCH of `status: draft` after an **Unpublish this
form?** confirmation; submissions are kept, and a public form's link stops
working until it is published again. Publishing it again is a fresh
transition onto its link, so `LINK_HIDES_REQUIRED_QUESTION_ERROR` (below)
applies to it even for a form that was on its link with a required Member
Lookup before 2026-12-07.

**Deleting a form a pipeline step uses is refused** with a 400 naming the
steps. `delete_form` checks a step's `config.form_id` (Form Submission stage)
and, since 2026-12-01, `config.follow_up_form_id` (Follow-up Form stage);
before, a Follow-up Form stage's form could be deleted and its emailed links
answered 404. Archiving, by the archive route or a PATCH of `status`, is refused
the same way _(#5568, FORM2-38)_, since an archived form takes no submissions.

---

## API Endpoints

### Authenticated Endpoints (require `forms.view` or `forms.manage`)

| Method   | Path                                    | Permission     | Description                      |
| -------- | --------------------------------------- | -------------- | -------------------------------- |
| `GET`    | `/api/v1/forms/`                        | `forms.view`   | List all forms (with filtering)  |
| `POST`   | `/api/v1/forms/`                        | `forms.manage` | Create a new form                |
| `GET`    | `/api/v1/forms/summary`                 | `forms.view`   | Get forms summary statistics     |
| `GET`    | `/api/v1/forms/member-lookup?q=`        | authenticated  | Search members for lookup fields |
| `GET`    | `/api/v1/forms/{id}`                    | `forms.view`   | Get form details with fields     |
| `PATCH`  | `/api/v1/forms/{id}`                    | `forms.manage` | Update a form                    |
| `DELETE` | `/api/v1/forms/{id}`                    | `forms.manage` | Delete a form                    |
| `POST`   | `/api/v1/forms/{id}/publish`            | `forms.manage` | Publish a form                   |
| `POST`   | `/api/v1/forms/{id}/archive`            | `forms.manage` | Archive a form                   |
| `POST`   | `/api/v1/forms/{id}/fields`             | `forms.manage` | Add a field                      |
| `PATCH`  | `/api/v1/forms/{id}/fields/{fid}`       | `forms.manage` | Update a field                   |
| `DELETE` | `/api/v1/forms/{id}/fields/{fid}`       | `forms.manage` | Delete a field                   |
| `POST`   | `/api/v1/forms/{id}/fields/reorder`     | `forms.manage` | Reorder fields                   |
| `POST`   | `/api/v1/forms/{id}/submit`             | authenticated  | Submit a form (internal)         |
| `GET`    | `/api/v1/forms/{id}/submissions`        | `forms.manage` | List submissions                 |
| `GET`    | `/api/v1/forms/{id}/submissions/{sid}`  | `forms.manage` | Get submission detail            |
| `DELETE` | `/api/v1/forms/{id}/submissions/{sid}`  | `forms.manage` | Delete a submission              |
| `POST`   | `/api/v1/forms/{id}/integrations`       | `forms.manage` | Add integration                  |
| `PATCH`  | `/api/v1/forms/{id}/integrations/{iid}` | `forms.manage` | Update integration               |
| `DELETE` | `/api/v1/forms/{id}/integrations/{iid}` | `forms.manage` | Delete integration               |

### Public Endpoints (no authentication required)

| Method | Path                                       | Rate Limit | Description                                     |
| ------ | ------------------------------------------ | ---------- | ----------------------------------------------- |
| `GET`  | `/api/public/v1/forms/{slug}`              | 60/min/IP  | Get public form by slug                         |
| `POST` | `/api/public/v1/forms/{slug}/submit`       | 10/min/IP  | Submit public form                              |
| `GET`  | `/api/public/v1/forms/{slug}/embed-policy` | 60/min/IP  | Websites that may frame the form _(2026-10-25)_ |

### Embedding on a department website _(2026-10-25)_

A public, published form with `forms.allow_embed` on (migration
`0a8d11fcada1`; the **Allow embedding on your website** tick in the Share
window, `FormEmbedShare.tsx`) can be shown in an iframe at `/embed/f/<slug>`,
on the sites listed in the organization setting `forms.embed_allowed_origins`
(**Settings → Forms**, `FormsEmbedSection.tsx`). nginx asks `embed-policy`
through `auth_request` each time it serves that page and copies the answer
(`X-Embed-Frame-Ancestors`) into the page's `frame-ancestors`. Anything else,
including an unknown slug, answers `'none'` with a 200, so the page renders
but cannot be framed. A host nginx needs the `auth_request` module — see
`docs/UPGRADING.md`. The member guide is `docs/training/07-documents-forms.md`.

---

## Public Forms

### How It Works

1. **Create a form** in the admin interface
2. **Enable public access** via the **Share Form** dialog (toggle "Public Access" on)
3. **Decide who may submit** — tick **Allow submissions without signing in** in
   the same dialog to accept anonymous submissions; leave it off to accept
   signed-in members only
4. **Publish the form** to make it live
5. **Share the URL** or **print the QR code** for physical distribution

### Who may submit _(2026-09-29, notice 2026-10-03)_

Opening a public form and submitting it are separate. `Form.require_authentication`
defaults to **true** (model default, unchanged), so a new form accepts
submissions only from a signed-in member of its organization even when
`is_public` is on: `POST /api/public/v1/forms/{slug}/submit` answers
`401 Authentication is required to submit this form.` without a session. A
form with `allow_multiple_submissions = false` needs a session whatever
`require_authentication` says, because "once each" needs a stable identity.

**"Once each" is one rule on both submit paths** _(2026-10-11, FORM-10)_.
`FormsService._already_submitted` — a `FOR UPDATE` lock on the form row and a
locking duplicate read (CLAUDE.md pitfall #27) — is called by the public path
and by the in-app `POST /forms/{id}/submit` alike, matching any prior
submission by `submitted_by` whichever path made it. The form editor and the
Create Form dialog set it with a **One submission per person** checkbox.

- **The Share dialog's "Allow submissions without signing in" checkbox** sends
  `require_authentication` through `PATCH /forms/{id}` (#2811). The backend had
  always accepted the field; only the control was missing, so before this every
  public form refused signed-out visitors while the dialog promised "no login
  required". The checkbox is disabled, with the reason shown, on a
  one-submission-per-person form. No default changed and no migration ran, so
  forms made public earlier still require a sign-in until a manager ticks it.
- **The public page says so before the visitor starts** (W60-11, #2887).
  `PublicFormPage` resolves the session the way `ProtectedRoute` does
  (`loadUser`, which calls the server only when `has_session` is set). When the
  form needs a signed-in member and the visitor is not one, a **Sign in to
  submit this form** notice sits above the questions with a **Sign in** link
  that returns to `/f/<slug>`. A 401 from the submit shows the same notice,
  which covers a stale `has_session` flag. Who may submit is unchanged; the
  owner chose the notice over changing the default.
- **Integrations still see anonymity, not the URL.** `submit_public_form`
  calls `_process_integrations(..., is_public=submitted_by is None)`, so a
  signed-in member submitting through `/f/<slug>` is treated as an internal
  submission by modules' public-intake gates.

### Public URL Format

```
https://your-instance.com/f/{12-char-hex-slug}
```

Each form is assigned a unique 12-character hex slug on creation (e.g., `a1b2c3d4e5f6`).

### QR Codes

The Share modal generates a QR code for any public form. Features:

- High error correction (Level H) for reliable scanning from printed materials
- Downloadable as PNG (for documents) or SVG (for scalable printing)
- Designed to be printed and placed in physical locations (inventory rooms, station entrances, bulletin boards)

### Public Form Page

The public form page (`/f/:slug`) is a standalone React page with:

- Light theme (white background, blue accents) distinct from the internal dark theme
- Organization name and form description header
- Field types rendered with HTML5 inputs, with one exception: `member_lookup`
  fields are left out of the public view (`api/public/forms.py`). `file` and
  `signature` use the same picker and pad as the internal form _(2026-12-22,
  FORM2-4)_; before that they fell through to a plain text box.
  `multiselect` renders as checkboxes since 2026-11-27 (it was a text box)
- A sign-in notice when the form needs a signed-in member (see above)
- Loading, error, and success states (**Response Submitted** — "Your response
  was saved."). A load failure shows **Form Not Available**: a 404 reads "It
  may have been removed, or it hasn't been published yet."; any other failure
  reads "The form could not be loaded. Check your connection and try again."
  with **Try again** _(2026-12-01)_. The submit error banner is
  `role="alert"`.
- "Submit Another Response" option for multi-submission forms; it restarts
  from the fields' default values _(2026-12-01)_, here and in the in-app
  renderer
- "Powered by The Logbook" footer

---

## Cross-Module Integrations

### Membership Interest

When a public form has a **Membership** integration:

- The mapped answers open an applicant in the Prospective Members pipeline, or
  match the applicant already there with the same email
- The submission itself stays available for review in the submissions list
- Marked with `integration_processed = true` and results stored in `integration_result`

### Equipment Assignment

When an internal form has an **Inventory** integration:

- Uses `member_lookup` fields to reference existing members
- On submission, calls `InventoryService.assign_item_to_user()` with mapped field values
- Automatically links equipment to the selected member
- The assignee must hold a current account status (`ACTIVE_ACCOUNT_STATUSES`)
  and not be deleted _(2026-11-27)_; otherwise the result is "Assigned member
  is not a current member of this organization"
- It is an inventory write that needs no `inventory.*` permission, so the form
  must be signed-in only; an older submission nobody signed in for cannot be
  reprocessed either _(2026-12-22, FORM2-9)_

### Event Request and Event Registration

- **Event Request**: a reprocess (`reprocessing=True` through
  `_process_integrations`) returns the request already filed for that
  `form_submission_id` instead of filing another and resending its emails
  _(2026-11-27)_. There is no unique index on `form_submission_id`.
- **Event Registration**: `_process_event_registration` registers a signed-in
  submitter through `EventService.create_or_update_rsvp`, so every RSVP rule
  applies _(FORM2-3, 2026-12-22)_. That method commits, so registrations run
  after the form's other integrations. A phase warning is stored as
  `warning_type: "phase_gate"`, and reprocessing with
  `override_phase_gate=true` (`forms.manage`) registers the member anyway.

### Field Mappings

Integrations use a JSON `field_mappings` object that maps form field IDs to target module field names:

```json
{
  "field-uuid-for-name": "first_name",
  "field-uuid-for-email": "email",
  "field-uuid-for-phone": "phone"
}
```

**Adding, renaming or deleting a field keeps stored mappings** _(2026-12-01,
FORM2-27)_. The rebuild keeps every stored entry whose field still exists, two
fields to one target included, and fills only unmapped targets from the
built-in label maps. Before, it rebuilt from the label maps alone, dropping
mappings set by hand, and later submissions failed "missing required
mapping(s)".

Reprocessing a submission whose **Equipment Assignment** succeeded is refused
with a 400 _(#5568, FORM2-39)_. It used to assign the item again, with another
notice, once the item had been returned.

---

## Security

### Input Sanitization

All form submissions (both public and authenticated) pass through `_sanitize_submission_data()`:

1. **Unknown field IDs rejected**: Values for field IDs not in the form definition are silently dropped
2. **Null byte removal**: `\x00` characters stripped
3. **Stored as typed** _(2026-12-22, FORM2-5)_: values are no longer HTML-escaped
   before storage; the screen, email or export that shows an answer escapes it
4. **Length limits**: Per-field-type maximums (5K text, 50K textarea, 254
   email), measured on the text as typed _(2026-11-27)_.
   `min_length` applies to any non-empty answer, required or not. `file` and
   `signature` answers are not measured as text _(2026-12-22, FORM2-4)_:
   `services/form_files.py` checks the size (10 MB, or 1 MB for a signature)
   and the type from the contents, stores the file as a document in **Form
   Uploads**, and keeps `{document_id, file_name, file_size, file_type}` as the
   answer. `GET /forms/{form_id}/submissions/{submission_id}/files/{field_id}`
   serves it (`forms.manage`, plus `sensitive_answers.view` for a sensitive
   field)
5. **Type validation**:
   - Email: Format regex + header injection check (no newlines)
   - Phone: Character whitelist (digits, +, -, (), spaces)
   - Number: Parsed as float, must be finite (`nan` and `inf` are refused),
     min/max range enforced
   - Select/Radio: Value must be in the field's allowed options
   - Checkbox: Each comma-separated value must be in allowed options.
     _(2026-12-05, FORM2-43)_ So a field write (add or update) refuses, with a
     400 naming the value, a new option value containing a comma on a
     `checkbox` or `multiselect` field, and two options sharing a value on
     any field with options. A field already stored that way can be saved
     unchanged
   - Date / time / datetime _(2026-12-05, FORM2-42)_: must be a real
     `YYYY-MM-DD`, `HH:MM[:SS]`, or the two joined by `T` or a space, with no
     zone (the shapes the pickers send); otherwise "Invalid date for '…'"
     (`time`, `date and time`). Stored answers are not re-checked.
6. **Validation patterns**: Custom regex patterns per field, matched against
   the **whole** answer as sent (`re.fullmatch`, untrimmed) since 2026-12-01;
   `re.match` had accepted `12345abc` for `\d{5}`. `FormFieldCreate` and
   `FormFieldUpdate` refuse a pattern that does not compile (`re.error`, or
   `OverflowError` for a huge repeat count) with a 422, and cap it at 500
   characters. A stored pattern that predates the check is skipped with a
   logged warning naming the field id. The in-app renderer tests
   `^(?:pattern)$` against the untrimmed answer on blur and submit; since
   2026-12-28 the public form, an applicant's follow-up form and outreach feedback
   are sent the pattern and check it too. All use `failsAnswerFormat`
   (`frontend/src/utils/answerFormat.ts`), which reports only what the server is
   sure to refuse and leaves costly or Python-only patterns, and signatures, to
   the server. Each match
   runs in a separate process that is stopped after two seconds, and the answer
   is then refused with "We couldn't check this answer" _(2026-12-22, FORM2-37)_
7. **Required fields need a real answer**: A field marked required is only
   satisfied by a non-empty value — an empty or whitespace-only text entry, or a
   multi-select with nothing chosen, is rejected as missing (not merely the key
   being present). Number and checkbox fields answered with `0` or "unchecked"
   still count as answered. A public submission is not asked for a field type
   the public view hides (`PUBLIC_HIDDEN_FIELD_TYPES`, today `member_lookup`).
   _(2026-12-07)_ New forms cannot reach that state: a form with a required
   hidden-type field is refused the change that would put it on its link
   (publish with `is_public`, `is_public` on while published, or adding or
   requiring such a field on a form already there), with
   `LINK_HIDES_REQUIRED_QUESTION_ERROR`. The excusal stays for forms that were
   already in it.

### Sensitive Fields _(2026-10-25)_

A field can be marked **Sensitive** in the field editor — for questions such as
criminal history, driving record or medical history.

| Where              | What happens to an answer to a Sensitive field                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storage            | Written to `form_submissions.sensitive_data`, an AES-256-GCM encrypted column (`EncryptedJSON`, keyed by `ENCRYPTION_KEY`). Never written to the plain `data` JSON.                                         |
| Submission screens | Returned in `sensitive_answers` only to holders of `sensitive_answers.view`; everyone else gets `sensitive_withheld: true` and sees "Restricted". Each reveal is audited (`form_sensitive_answers_viewed`). |
| CSV download       | Sensitive columns are left out of the browser CSV download, for every viewer.                                                                                                                               |
| Integrations       | Not passed to any integration. An applicant created from an interest form does not receive it, and the publish confirmation warns (`sensitive_not_integrated`).                                             |
| Public form        | The field shows a note that the answer is encrypted and visible only to authorized staff.                                                                                                                   |
| Anonymization      | Cleared with the rest of the submission.                                                                                                                                                                    |

**Marking an existing field Sensitive** moves the answers already received into
the encrypted column. It does not reach copies an integration already made — an
applicant record created from the form before it was marked keeps what it was
given. **Un-marking is refused** once any answer is stored encrypted, because it
would decrypt those answers into plain text.

`sensitive_answers.view` sits outside the `forms.` namespace on purpose: the
Forms "manage" checkbox grants `forms.*`, and a module wildcard covers every
action under its prefix. Out of the box only the System Owner (`*`) holds it.

### Pre-fill from Applicant _(2026-10-29)_

A field's **Pre-fill from applicant** setting (`form_fields.applicant_field`,
one of `APPLICANT_FIELDS` in `app/models/forms.py`) only matters when the form
is sent by a prospective-member **Follow-up Form** stage: the field then opens
with the applicant record's value, and a changed answer is written back. See
"Follow-up Form stages" in `docs/PROSPECTIVE_MEMBERS_MODULE.md`.

A field cannot be both Sensitive and pre-filled; adding, creating or updating a
field into that pair is refused with an explanation.

### Public Form Protection

| Layer           | Protection                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Rate Limiting   | 60 views/min, 10 submits/min per IP                                                                                     |
| Daily Cap       | Per-form daily limit (`PUBLIC_FORM_DAILY_LIMIT`) counted against **valid submissions only**; exceeding it returns `429` |
| Honeypot        | Hidden "website" field catches bots                                                                                     |
| Slug Validation | Strict `^[a-f0-9]{12}$` pattern prevents injection                                                                      |
| Sanitization    | HTML escape + type validation on all data                                                                               |
| DOMPurify       | Frontend strips all HTML from server text                                                                               |
| Data Isolation  | Public submissions flagged, IP/UA captured                                                                              |

> **Daily cap semantics** _(2026-08-16)_: the cap is enforced inside
> `FormsService.submit_public_form` (`enforce_daily_cap=True`), **after**
> authorization, honeypot, and validation. Bots tripping the honeypot and
> rejected payloads no longer consume the form's daily allowance, so an
> anonymous flood cannot exhaust the quota and deny service to legitimate
> submitters. Honeypot hits still receive a fake success response. The public
> rate limiter also falls back to an in-memory limiter when Redis errors
> _(2026-08-16)_ rather than failing open.

### Frontend Defense

- All server-provided text sanitized through DOMPurify before display
- Honeypot field positioned off-screen with `aria-hidden` and `tabIndex={-1}`
- Public form page has no access to authenticated application state or tokens

---

## Starter Templates

Seven templates are defined in `frontend/src/pages/formConstants.tsx`. Each
opens as an ordinary form to edit before it is published.

| Template                | Questions | Used for                                              |
| ----------------------- | --------- | ----------------------------------------------------- |
| Incident Report         | 15        | Internal                                              |
| Membership Interest     | 16        | Public; sends responses to Membership                 |
| Equipment Inspection    | 12        | Internal                                              |
| Equipment Assignment    | 10        | Internal; assigns the item to the member in Inventory |
| Apparatus Check-off     | 20        | Internal                                              |
| Member Feedback Survey  | 10        | Internal                                              |
| Community Event Request | 12        | Public; sends responses to Events                     |

---

## Database Migrations

| Migration                                              | Description                                                                                                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260212_0100_create_forms_tables`                    | Creates `forms`, `form_fields`, `form_submissions` tables with all enums                                                                        |
| `20260212_0200_add_public_forms_and_integrations`      | Adds `member_lookup` to fieldtype enum, public form columns, `form_integrations` table                                                          |
| `20261025_2309_ce541de8d3da_add_sensitive_form_fields` | Adds `form_fields.is_sensitive` and the encrypted `form_submissions.sensitive_data`; the downgrade refuses while any sensitive answer is stored |

### Running Migrations

```bash
cd backend
alembic upgrade head
```

---

## Permissions

| Permission               | Grants                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms.view`             | View forms list, form details, submission data                                                                                                                 |
| `forms.manage`           | All view permissions + create/edit/delete forms, manage fields, publish/archive, configure public access, manage integrations, delete submissions              |
| `sensitive_answers.view` | Read answers to fields marked Sensitive in the submissions a `forms.manage` holder can already list. Not conferred by `forms.*`; granted to no seeded position |

Public form submission requires no permissions or authentication.

---

## Frontend Components

### FormsPage (Admin)

- **Stats Dashboard**: Total forms, published, draft, submissions, public forms
- **Form Cards**: Status badges, public URL with copy button, action buttons
- **Create Modal**: Form name, description, category (including **Other**
  since 2026-12-05, also in the list filter), public toggle, starter templates
- **Unpublish** _(2026-12-06)_ on a published form's card; see the lifecycle above
- **Share Modal** (**Share Form**): Public access toggle, **Allow submissions
  without signing in**, URL display, QR code with download (PNG/SVG). Responses
  through the public link carry a globe icon in the submissions list
- **Tabs**: **Forms** (every department form — renamed from "My Forms"
  2026-09-29), **Starter Templates**, **Submissions**
- **Integration Modal**: View/add/delete cross-module integrations with field mapping UI
- **Submissions View**: Paginated list with public/integrated badges, submitter info.
  _(2026-12-05)_ **Export CSV** fetches every submission in pages of 500
  (FORM2-44), with the year in **Submitted At**; a zoneless Date & Time answer
  is shown as written rather than converted (FORM2-45)
- **Integration Health Dashboard**: Shows integration processing status per submission with reprocess support for failed integrations
- **Survey Results Panel**: Per-field aggregation with distribution charts for select/radio/checkbox fields and response counts for text fields
- **Form Dropdown Selector**: Dropdown-based form selection for integration configuration

### PublicFormPage

- Standalone page at `/f/:slug` (outside authenticated routes)
- Light theme for public visitors
- Field rendering with HTML5 inputs; see [Public Form Page](#public-form-page)
  for the three types it does not render as the signed-in renderer does
- A submit guard held from before the reCAPTCHA challenge, so a second tap
  cannot send a second submission _(2026-11-27)_
- No contact section: the page collects only the form's own fields (name/email
  no longer forced — add them explicitly via the form builder). The Share dialog
  used to claim public submissions carry the submitter's name and email; that
  claim was removed 2026-09-29
- Sign-in notice for a form that needs a signed-in member
- Loading/error/success states

### FormBuilder

- **Drag-and-drop reordering**: Fields can be reordered via `@dnd-kit` drag-and-drop
- **Field duplication**: Duplicate existing fields with one click
- **Incomplete field highlighting**: Fields with missing required configuration are visually highlighted
- **Conditional visibility**: Fields can be shown/hidden based on other field values
  - **Enforced on the server too** _(2026-09-23)_, and **through every level**
    _(2026-10-02, W60-1)_. One frontend definition,
    `utils/formVisibility.ts` `getVisibleFieldIds`, serves both renderers
    (`pages/PublicFormPage.tsx`, `components/forms/FormRenderer.tsx`); its
    backend twin is `FormsService._visible_field_ids`. A field is shown only
    when its own rule passes **and** the field it branches from is shown, so a
    follow-up of a closed branch is hidden and not required — before, a
    leftover answer in a hidden parent kept its follow-up on screen and
    required (`400 Required field 'EMT card number' is missing`). Operators:
    `equals`, `not_equals`, `contains`, `not_empty`, `is_empty`. `submit_form`
    and `submit_public_form` skip the **required** check for a hidden field,
    `_sanitize_submission_data` **drops** any answer to one, and both renderers
    leave hidden answers out of the payload (they stay in state, so switching
    back restores them). An unrecognised operator counts as visible, so a bad
    rule fails closed. **Keep the two implementations identical** — if they
    disagree, the browser accepts a form the server rejects, or the reverse.
  - **`contains` on a checkbox or multi-select parent compares whole options**
    (comma-separated, case-insensitive), so "contains EMT" no longer matches
    "AEMT" (W60-2). A free-text parent still matches a substring.
  - **Rules are validated** (W60-4, W60-9): a field may not branch from itself,
    from anything that already branches from it, from a section header, or
    from a field on another form; an operator that takes a value needs one.
    The editor offers only valid parents and the API refuses the rest.
  - **Clearing saves** (W60-3): the builder sends every blank setting it owns as
    `null` on `PATCH /forms/{id}/fields/{id}` (`exclude_unset`), the service
    clears operator and value with the controlling field, and
    `FormFieldUpdate.condition_operator` has create's pattern validation.
  - **Delete confirms and releases follow-ups** (W60-6): the builder asks via
    `useConfirm`, naming the follow-ups that will be shown to everyone, and
    `FormsService.delete_field` clears their rules in the same transaction.
    Duplicate keeps the condition and number limits (W60-5); reopening a number
    field shows its limits (W60-7).
  - `_is_field_visible` survives as the **single-rule** check, used only by
    `clear_hidden_form_answers.py`, whose decisions must not move.
  - **Older submissions** can still hold hidden answers.
    `backend/scripts/clear_hidden_form_answers.py` removes them: dry run by
    default; `--apply` requires a `--backup-file` (written owner-only, never
    overwritten) before any row changes; `--restore` undoes without overwriting
    answers re-added since. It removes an answer only when the rule, applied to
    that submission's own answers, hides it **and** neither the field nor its
    controlling field was edited after the submission — no rule history is
    kept, so anything newer is skipped and listed for a person. Each change is
    audited without the answer values. See `backend/scripts/README.md`.

### FormResultsPanel

- **Per-field aggregation**: Aggregates submissions by field for survey-style analysis
- **Distribution charts**: Visual breakdowns for select, radio, and checkbox fields
- **Response counts**: Summary statistics for text and numeric fields; a text
  field lists its five most recent unique answers
- Requires at least one submission to display data

---

## Integration Health & Reprocessing

### Integration Health Dashboard

The integration modal on FormsPage summarizes integration health: total
submissions, how many were processed, and how many succeeded or failed. There is
no health endpoint — the page computes the counts from the form's submissions
(`GET /api/v1/forms/{id}/submissions`, up to 500), reading each submission's
`integration_processed` and `integration_result`. The submission viewer shows
each submission's result and offers **Reprocess** to retry it.

### API Endpoints

| Method | Path                                             | Permission     | Description                                 |
| ------ | ------------------------------------------------ | -------------- | ------------------------------------------- |
| `GET`  | `/api/v1/forms/{id}/submissions`                 | `forms.manage` | Submissions, with their integration results |
| `POST` | `/api/v1/forms/{id}/submissions/{sid}/reprocess` | `forms.manage` | Reprocess a submission's integrations       |

### Field Mapping UI

Integration configuration includes a visual field mapping interface:

1. Select the target module (Membership, Inventory or Events)
2. Choose the integration type
3. Map form fields to target module fields using dropdown selectors
4. Save the mapping — submissions are automatically processed against the mapping

---

## Recent Changes

### December 22, 2026 (owner decisions FORM2-9, FORM2-36, FORM2-37)

- A form that assigns equipment, by its type or by an attached integration,
  accepts signed-in members only (`needs_sign_in` in `forms_service.py`).
- Validation patterns are matched in a separate process that is stopped after
  two seconds (`app/utils/pattern_check.py`). An answer that could not be
  checked is refused with "We couldn't check this answer".
- nginx serves `/f/<slug>`, `/embed/f/<slug>` and `/forgot-password` with a
  Content-Security-Policy that allows the configured CAPTCHA provider. It reads
  the provider from the `X-Captcha-Origins` response header.

### December 1, 2026 (app review B13 pass 7, #4839)

- Whole-answer validation patterns, refused when they do not compile; field
  mappings survive field edits; a Follow-up Form stage's form cannot be
  deleted; duplicate-application log lines carry the prospect id, not the
  email.
- Screens: Preview shows a load failure with **Try again**; deleting the last
  submission on a later page steps back a page; the error summary counts its
  own errors and is focused once rendered; the public page says "removed"
  only for a 404; **Submit Another Response** keeps defaults.
- Four items flagged in `docs/KNOWN_LIMITATIONS.md`: FORM2-36 (nginx CSP vs
  the CAPTCHA widget, fixed 2026-12-22), FORM2-37 (no time limit on a pattern
  match, fixed 2026-12-22), FORM2-38 (archiving skips the pipeline check), FORM2-39 (equipment-assignment
  reprocess).

### November 27, 2026 (app review B13 pass 6, #4742)

- Submission pipeline: length limits measure the typed text; `min_length` on
  any answer; finite numbers only; hidden-on-public field types excused from
  `required`; event-request reprocess is idempotent; equipment assignment only
  to a current member; deleting a submission writes a
  `form_submission_deleted` audit event (ids only).
- Screens: the Submissions and Results views load the form now selected and
  drop late responses for the one just left; the Integrations dialog shows its
  own errors and opens fresh per form; a duplicated field is added and then
  moved under its original with `fields/reorder`, a new field is appended by
  the server, and moves are by position; the public page renders `multiselect`
  as checkboxes.
- Seven items were open in `docs/KNOWN_LIMITATIONS.md` (FORM2-3 to FORM2-9).
  FORM2-3, -6, -7 and -8 were built on 2026-12-22: `notify_on_submission` now
  emails `notification_emails` after each new submission
  (`FormsService._email_new_submission`), never with an answer in it.

### September 29 – October 3, 2026

- **Public submissions without signing in** (#2811): Share dialog checkbox for
  `require_authentication`; see [Who may submit](#who-may-submit-2026-09-29-notice-2026-10-03).
- **Sign-in notice on the public page** (#2887, W60-11).
- **Branching and builder fixes from workflow review W60** (#2866): multi-level
  visibility, whole-option `contains`, rule validation, explicit-null clears,
  confirmed delete, duplicate and number-limit fixes; the in-app renderer's
  fields are labelled and the field-type picker exposes its state. See
  `docs/workflow-review/W60-forms.md`.
- **Plain-language copy** (#2789): validation messages ("Enter a number",
  "Enter a valid email address", "Fix the errors below."), empty states,
  starter templates name what their integration does ("Sends responses to
  Membership"), the integrations dialog is **Integrations**.

### August 17, 2026

- **Auto-advance is bound to the submitting prospect**: `_auto_advance_pipeline_step` previously found _every_ `ACTIVE` prospect sitting on the matching stage and completed the step for all of them — so one applicant's submission advanced the whole cohort behind them. It now takes the `FormSubmission` as an argument and filters `ProspectiveMember.form_submission_id == submission.id`, and the audit `action_result` records `form_submission_id` alongside `form_id`. A form submission is not evidence that unrelated prospects on the same stage have completed the form

### March 14, 2026

- **Auto-advance integration with pipeline stages**: When a `form_submission` pipeline stage has `auto_advance: true` in its configuration, submitting the linked form automatically advances the prospect to the next pipeline stage. The `forms_service.py` now checks for auto-advance configuration after processing a submission linked to a pipeline stage
- **Auto-advance for document upload stages**: Similarly, `document_upload` pipeline stages with `auto_advance: true` auto-advance when all required documents are uploaded

### March 4, 2026

- **Form-to-pipeline integration hardening (13 improvements)**: Server-side validation, label-based fallback for all integration types, O(N) cleanup query optimization, field compatibility checks before save, step update lifecycle fix
- **Form data flow fix**: Fixed multiple issues where form submissions were not appearing in the prospective members pipeline — including field mapping failures on reprocessed submissions
- **Duplicate prospect detection**: Email-based duplicate detection with coordinator notification when a prospect with the same email already exists
- **Pipeline form validation**: Pre-save field compatibility check warns when form fields don't match expected pipeline field mappings
- **Form deletion protection**: Forms linked to active pipelines are protected from deletion with clear error messaging
- **form.integration_type**: Added direct label-mapping path for pipeline integrations, simplifying form-to-pipeline configuration
- **Modal click-through fix**: Modal backdrop no longer intercepts click events intended for dialog buttons (affected delete confirmations)

### March 3, 2026

- **Integration health dashboard**: Added integration health view with result display and reprocess support
- **Form dropdown selector**: New dropdown-based form selection for integration field mapping
- **Survey results panel**: New `FormResultsPanel` with per-field aggregation
- **Industry-standard form builder**: Drag-and-drop via `@dnd-kit`, field duplication, conditional visibility
- **Incomplete field highlighting**: Visual indicators for fields missing required configuration
- **Public form fixes**: Fixed doubled `/v1` in API URL path; removed forced name/email section
- **Permission fix**: Forms page now uses `forms.view` instead of `settings.manage`
- **Theme compatibility**: Fixed form editor background and tab text for light/dark themes

## August 12–14, 2026 event connection update

Event Settings now obtains its choices through the event-request forms
connection point rather than the general form catalog. Discovery requires event
administration, is organization-scoped, and returns public-outreach forms only.
A general form viewer therefore cannot enumerate the administrative catalog,
and a non-outreach or cross-organization form cannot be linked through this
flow. The user workflow and screenshot state are in
[Public Request Form](./training/04-events-meetings.md#public-request-form) section of the events training guide.
