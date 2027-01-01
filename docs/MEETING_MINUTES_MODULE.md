# Meeting Minutes & Documents Module

Comprehensive meeting minutes management with templates, dynamic sections, and document publishing.

## Overview

The Meeting Minutes module enables organizations to create, manage, and publish official meeting minutes. It includes a template system with meeting-type-specific default sections, a dynamic section editor, and a publish workflow that generates styled HTML documents in the Documents module.

### Key Capabilities

- **8 Minutes Types**: Business, special, committee, board, trustee, executive, annual, other — with a built-in order of business per type. A **meeting** record takes the same eight types — see [Meetings and minutes are two records](#meetings-and-minutes-are-two-records-2026-10-03)
- **Template System**: Configurable templates with default sections, header/footer configs, and meeting type defaults
- **Dynamic Sections**: Add, remove, reorder, and edit sections within minutes
- **Approval Workflow**: Draft → submitted → approved (or rejected back for changes), with separation of duties — the submitter cannot approve
- **Publish Workflow**: Approved minutes are published as styled HTML to the Documents module
- **Event Linking**: Minutes can be linked to events for context
- **Full-Text Search**: Search across minutes titles and section content
- **Roll Call**: Six attendance statuses with notes (a seventh, represented by proxy, where the department uses proxies), a suggested roll from event check-ins or the member list, and a quorum derived from it _(2026-10-14)_
- **Election Results**: A closed election's certified tally frozen into the minutes _(2026-10-14)_
- **Attachments**: Reports, handouts and the signed copy, scanned and stored encrypted _(2026-10-14)_
- **Approved Versions**: An immutable, SHA-256-hashed snapshot per approval, with verification _(2026-10-14)_
- **Action-Item Follow-Through**: Carry-forward between meetings, an "assigned to me" list, and an email to each assignee on approval _(2026-10-14)_
- **Printable PDF**: With signature lines and, once approved, the version and hash _(2026-10-14)_; a diagonal DRAFT on every page until adopted, and a per-download report number _(2026-11-23)_

---

## Architecture

### Database Models

| Model                   | Description                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `MeetingMinutes`        | Minutes record with title, meeting type, status, sections (JSON), event link, and publish reference                            |
| `MinutesTemplate`       | Template definition with name, meeting type, default sections, header/footer config, and `is_default` flag                     |
| `Motion`                | A motion with mover, seconder, result and vote counts                                                                          |
| `ActionItem`            | `minutes_action_items`; `carried_from_id` / `carried_forward_at` link an item to the one it continues                          |
| `MinutesElectionResult` | `minutes_election_results`; a frozen `ElectionResults` dump, one per (minutes, election)                                       |
| `MinutesAttachment`     | `minutes_attachments`; file metadata, category and SHA-256 (bytes live under `minutes-attachments/`)                           |
| `MinutesRevision`       | `minutes_revisions`; one row per approval: snapshot, content hash, who approved, and — once replaced — who reopened it and why |
| `DocumentFolder`        | Folder hierarchy for organizing documents with system/custom distinction                                                       |
| `Document`              | Document record with file metadata, content HTML, source tracking, and folder assignment                                       |

### Enums

| Enum            | Values                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| `MeetingType`   | `business`, `special`, `committee`, `board`, `trustee`, `executive`, `annual`, `other`                         |
| `MinutesStatus` | `draft`, `submitted`, `approved`, `rejected` (UI: Draft, Circulated for review, Adopted, Returned for changes) |
| `DocumentType`  | `uploaded`, `generated`                                                                                        |

### Key Files

| File                                                       | Purpose                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `backend/app/models/minute.py`                             | SQLAlchemy models, MeetingType/MinuteStatus enums, default section presets                             |
| `backend/app/models/document.py`                           | Document and DocumentFolder models                                                                     |
| `backend/app/schemas/minute.py`                            | Pydantic schemas for minutes and templates                                                             |
| `backend/app/schemas/documents.py`                         | Pydantic schemas for documents and folders                                                             |
| `backend/app/services/minute_service.py`                   | Minutes CRUD, search, section management                                                               |
| `backend/app/services/minutes_record_service.py`           | Roll-call suggestions, election results, attachments, revisions, carry-forward, "assigned to me"       |
| `backend/app/services/minutes_notifications.py`            | Assignment email, decided by `EmailKind.MINUTES_ACTION_ITEMS`                                          |
| `backend/app/api/v1/endpoints/minutes_records.py`          | Record-keeping endpoints, mounted beside `minutes.py` at the same prefix                               |
| `backend/app/utils/minutes_attendance.py`                  | The one canonical attendee shape and the statuses quorum can count                                     |
| `backend/app/utils/minutes_snapshot.py`                    | What an approval covers, and its hash                                                                  |
| `backend/app/utils/minutes_pdf.py`                         | The printable minutes                                                                                  |
| `backend/app/services/template_service.py`                 | Template CRUD, default template creation                                                               |
| `backend/app/services/document_service.py`                 | Document/folder CRUD, system folder initialization, publish target                                     |
| `backend/app/api/v1/endpoints/minutes.py`                  | Minutes and template API endpoints                                                                     |
| `backend/app/api/v1/endpoints/documents.py`                | Document and folder API endpoints                                                                      |
| `frontend/src/modules/minutes/pages/MinutesPage.tsx`       | Meetings list with each meeting's minutes linked beneath it; Record Minutes dialog (creates a meeting) |
| `frontend/src/modules/minutes/pages/MinutesDetailPage.tsx` | Section editor, reorder, publish                                                                       |
| `frontend/src/modules/minutes/index.ts`                    | Module barrel export                                                                                   |
| `frontend/src/modules/minutes/routes.tsx`                  | Route definitions                                                                                      |
| `frontend/src/modules/minutes/services/api.ts`             | Module axios instance with auth interceptors                                                           |
| `frontend/src/modules/minutes/store/minutesStore.ts`       | Zustand store for minutes CRUD                                                                         |
| `frontend/src/modules/minutes/types/minutes.ts`            | TypeScript types and interfaces                                                                        |
| `frontend/src/pages/MinutesPage.tsx`                       | Re-export from module (backward compatibility)                                                         |
| `frontend/src/pages/DocumentsPage.tsx`                     | Folder browsing, document viewer                                                                       |

---

## Minutes Lifecycle

_(Corrected 2026-10-04. This section described a `review` status that does
not exist and an approved record that could be sent back to review; neither
matches the service.)_

```
Draft ──(Circulate for Review)──> Submitted ──(Adopt Minutes)──> Approved ──(publish)──> Document
  ^  ^                             |   |                            |                  in Documents
  |  +──────(Recall to Draft)──────+   |                            |
  |                                    v                            |
  +──(any edit)── Rejected <──(Return for Changes, reason required) |
  +──────────────(Reopen for Correction, reason required)───────────+
```

### Status Rules

| Status      | Can edit sections                                                 | Next                                                                                     | Can publish | Can delete |
| ----------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------- | ---------- |
| `draft`     | Yes                                                               | → `submitted`                                                                            | No          | Yes        |
| `submitted` | No                                                                | → `approved` (by someone other than the submitter), → `rejected`, or recalled to `draft` | No          | No         |
| `rejected`  | Yes — an edit returns it to `draft` and clears the rejection      | → `submitted`                                                                            | No          | No         |
| `approved`  | No (locked; action items accept status and completion notes only) | reopened to `draft`, with a reason                                                       | Yes         | No         |

**Separation of duties.** `approve_minutes` calls `assert_different_person`, so
the officer who submitted a record cannot approve it ("You cannot approve your
own meeting minutes…"). Since 2026-10-03 the detail page does not offer the
submitter **Adopt Minutes**; it reads _"Waiting for another officer to adopt
them. You circulated these minutes, so you cannot record their adoption."_
**Recall to Draft** and **Return for Changes** stay available to them.

**Who sees what.** Callers without `minutes.manage` see circulated (`submitted`)
and approved, non-executive minutes; drafts and executive sessions are hidden.
The list endpoint decides this server-side (updated 2026-10-14, see
[Review, adoption and outlines](#review-adoption-and-outlines-2026-10-14); the
screens now say _Circulated for review_ and _Adopted_ for `submitted` and
`approved`).

---

## Meeting Types & Default Sections

Six meeting types have a built-in order of business, defined as
`DEFAULT_*_SECTIONS` in `backend/app/models/minute.py`. New minutes start from
it when the department has no default outline for the type.

### Business Meeting (11 sections)

1. Call to Order
2. Roll Call / Attendance
3. Approval of Previous Minutes
4. Treasurer's Report
5. Chief's Report
6. Committee Reports
7. Old Business
8. New Business
9. Announcements
10. Public Comment
11. Adjournment

### Special Meeting (5 sections)

1. Call to Order
2. Roll Call / Attendance
3. Purpose of Special Meeting
4. Discussion
5. Adjournment

### Committee Meeting (6 sections)

1. Call to Order
2. Roll Call / Attendance
3. Old Business
4. New Business
5. Recommendations to Full Body
6. Adjournment

### Trustee Meeting (11 sections)

1. Call to Order
2. Roll Call / Attendance
3. Approval of Previous Minutes
4. Treasurer's Report
5. Financial Review & Budget
6. Trust Fund Report
7. Audit Report
8. Old Business
9. New Business
10. Legal Matters
11. Adjournment

### Executive Meeting (11 sections)

1. Call to Order
2. Roll Call / Attendance
3. Approval of Previous Minutes
4. Officers' Reports
5. Chief's Report
6. Strategic Planning & Goals
7. Personnel Matters
8. Old Business
9. New Business
10. Executive Session
11. Adjournment

### Annual Meeting (12 sections)

1. Call to Order
2. Roll Call / Attendance
3. Approval of Previous Annual Minutes
4. Annual Report
5. Treasurer's Annual Report
6. Chief's Annual Report
7. Committee Reports
8. Election Results
9. Awards & Recognition
10. Old Business
11. New Business
12. Adjournment

### Board / Other

These use the business meeting order.

---

## Template System

### How Templates Work

1. **Default templates** are auto-created for each meeting type on first access
2. Each template defines a set of **default sections** (order, key, title)
3. When creating new minutes, selecting a template pre-populates the sections
4. Templates can include **header config** (organization name, subtitle) and **footer config** (confidentiality notices)

### Template Fields

| Field           | Type        | Description                                             |
| --------------- | ----------- | ------------------------------------------------------- |
| `name`          | string      | Template display name                                   |
| `meeting_type`  | MeetingType | Which meeting type this template is for                 |
| `is_default`    | boolean     | Whether this is the auto-selected template for its type |
| `sections`      | JSON array  | Default sections (`order`, `key`, `title`)              |
| `header_config` | JSON        | Header settings (organization name, subtitle, logo)     |
| `footer_config` | JSON        | Footer settings (confidentiality notice, page numbers)  |

### Creating Custom Templates

Use the templates API to create custom templates:

```
POST /api/v1/minutes-records/templates
{
  "name": "Special Budget Meeting",
  "meeting_type": "special",
  "is_default": false,
  "sections": [
    {"order": 0, "key": "call_to_order", "title": "Call to Order"},
    {"order": 1, "key": "budget_review", "title": "Budget Review"},
    {"order": 2, "key": "line_items", "title": "Line Item Discussion"},
    {"order": 3, "key": "vote", "title": "Budget Vote"},
    {"order": 4, "key": "adjournment", "title": "Adjournment"}
  ]
}
```

---

## Dynamic Sections

Sections are stored as a JSON array on the minutes record. Each section has:

| Field     | Type    | Description                                               |
| --------- | ------- | --------------------------------------------------------- |
| `order`   | integer | Display position (0-indexed)                              |
| `key`     | string  | Unique identifier (e.g., `call_to_order`, `new_business`) |
| `title`   | string  | Section heading displayed in the editor                   |
| `content` | string  | Section body text (rich text supported)                   |

### Section Operations

- **Add**: New sections are appended with the next available order number
- **Remove**: Section is filtered out and remaining sections are renumbered
- **Reorder**: Sections swap positions and all order values are reassigned sequentially
- **Edit**: Section content is updated in place; the full sections array is saved

---

## Publish Workflow

When approved minutes are published:

1. **HTML generation**: Sections are rendered into styled HTML with organization branding
2. **Content escaping**: All user content is passed through `html.escape()` to prevent XSS
3. **Document creation**: A new `Document` record is created in the "Meeting Minutes" system folder
4. **Link back**: The minutes record stores the `published_document_id` for cross-reference
5. **Re-publish**: If the document already exists, it is updated in place with new content (same document id, so links stay valid) and its `under_correction_since` flag, set when the minutes were reopened for correction, is cleared. The new copy opens with a note saying which version it replaced and when that one was published
6. **Public copy**: if the department allows it, a public copy is posted as well — see [Publishing](#publishing-2026-10-17)

### Published Document Structure

The generated HTML includes:

- Organization name header (from template or minutes config)
- Meeting title and date
- Each section as a titled block with content
- Footer with confidentiality notice (if configured in template)

_(2026-12-06)_ The library copy is a `Document` with `document_type`
`generated`, `file_type` `text/html`, `content_html` and no `file_path`.
`GET /documents/{id}/download` now serves that HTML (UTF-8 with a BOM, as an
attachment named like any other download with a `.html` extension, and with
`Content-Security-Policy: sandbox`), under the same `documents.view` and folder
checks as an uploaded file; before, it answered 404 "Document has no
downloadable file". `has_file` is true for such a row, and the reported
`file_size` and the Documents summary's total size count its download bytes
(`Document.download_size`) instead of 0. In Documents, the name of a
`text/html` document opens it in a sandboxed preview (`DocumentPreview`) whose
links open in a new tab. Property return reports are filed the same way and
gain the same.

---

## Documents Module

### System Folders

System folders are created for each department (`SYSTEM_FOLDERS` in
`app/models/document.py`). _(2026-11-16)_ This table listed seven, with slugs
that had drifted; it now follows the model.

| Folder             | Slug                 | Description                                    |
| ------------------ | -------------------- | ---------------------------------------------- |
| Meeting Minutes    | `meeting-minutes`    | Published meeting minutes                      |
| SOPs & Procedures  | `sops`               | Standard Operating Procedures                  |
| Policies           | `policies`           | Department policies and guidelines             |
| Forms & Templates  | `forms`              | Blank forms and document templates             |
| Reports            | `reports`            | Monthly, quarterly, and annual reports         |
| Training Materials | `training`           | Training manuals and reference materials       |
| General Documents  | `general`            | Miscellaneous department files                 |
| Member Files       | `members`            | Per-member folders, access-controlled          |
| Apparatus Files    | `apparatus`          | Per-vehicle folders with sub-folders           |
| Facility Files     | `facilities`         | Per-facility folders with sub-folders          |
| Event Attachments  | `events`             | Per-event attachment folders                   |
| Member Separations | `member-separations` | Property-return reports for departed members   |
| Finance            | `finance`            | Receipts and finance records                   |
| History            | `history`            | The archive's documents, catalogued in History |

_(2026-11-14)_ **History** opens to `history.manage` only. A document with
`source_type = "history_document"` is owned by the History module: the
Documents endpoints may download it but refuse to rename, move or delete it
(409), and nothing may be uploaded or moved into the History tree from here.

### Custom Folders

Users with `documents.manage` permission can:

- Create custom folders with name, description, icon, and color
- Delete custom folders, with their sub-folders and every document in them
- System folders cannot be deleted

**Stored files go after the delete commits** _(2026-12-06)_. Deleting a
document or a folder queues each stored file on `pending_file_deletions`
(reason `document_deleted`) in the same transaction, then removes the files
once the delete has committed. A file the store cannot remove at that moment
(storage unreachable, a crash) stays queued and the hourly
`pending_file_deletions` task retries it. Before, a failed removal was only
logged, and the file stayed on disk with no record pointing at it. A file
still named by another document row is kept, and a path outside the
department's documents area is never queued.

---

## API Reference

### Minutes Endpoints

The router is mounted at `/api/v1/minutes-records` and is gated on
`minutes.view` / `minutes.manage`.

| Method   | Path                                                | Permission       | Description                                                                                                   |
| -------- | --------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/minutes-records`                           | `minutes.view`   | List minutes (non-managers get circulated or adopted, non-executive only); each item carries its `meeting_id` |
| `GET`    | `/api/v1/minutes-records/stats`                     | `minutes.view`   | Counts, including minutes awaiting approval                                                                   |
| `GET`    | `/api/v1/minutes-records/search`                    | `minutes.view`   | Search minutes by title/content                                                                               |
| `GET`    | `/api/v1/minutes-records/archive-search`            | `minutes.view`   | Search the words of titles, sections, motions and action items, grouped by minutes                            |
| `GET`    | `/api/v1/minutes-records/{id}`                      | `minutes.view`   | Minutes detail with sections                                                                                  |
| `POST`   | `/api/v1/minutes-records`                           | `minutes.manage` | Create minutes                                                                                                |
| `POST`   | `/api/v1/minutes-records/from-meeting/{meeting_id}` | `minutes.manage` | Create minutes from a meeting record (title, date, type, location, attendees)                                 |
| `PUT`    | `/api/v1/minutes-records/{id}`                      | `minutes.manage` | Update a draft or rejected record                                                                             |
| `DELETE` | `/api/v1/minutes-records/{id}`                      | `minutes.manage` | Delete a draft                                                                                                |
| `POST`   | `/api/v1/minutes-records/{id}/submit`               | `minutes.manage` | Submit a draft or rejected record for approval                                                                |
| `POST`   | `/api/v1/minutes-records/{id}/approve`              | `minutes.manage` | Approve (not by the submitter)                                                                                |
| `POST`   | `/api/v1/minutes-records/{id}/reject`               | `minutes.manage` | Reject with a reason                                                                                          |
| `POST`   | `/api/v1/minutes-records/{id}/reopen`               | `minutes.manage` | Return approved minutes, and the meeting they approved, for correction, with a reason (audit-logged)          |
| `POST`   | `/api/v1/minutes-records/{id}/publish`              | `minutes.manage` | Publish approved minutes to Documents                                                                         |
| `GET`    | `/api/v1/minutes-records/templates`                 | `minutes.view`   | List templates                                                                                                |
| `POST`   | `/api/v1/minutes-records/templates`                 | `minutes.manage` | Create template                                                                                               |
| `PUT`    | `/api/v1/minutes-records/templates/{id}`            | `minutes.manage` | Update template                                                                                               |
| `DELETE` | `/api/v1/minutes-records/templates/{id}`            | `minutes.manage` | Delete template                                                                                               |

Motions, action items and quorum have their own sub-routes under
`/{id}/motions`, `/{id}/action-items` and `/{id}/quorum`, all `minutes.manage`
— with one exception: `PUT /{id}/action-items/{item_id}` also accepts the
item's assignee (matched on `assignee_id`), who may change only `status` and
`completion_notes`; any other field is a 403, and someone else's item a 404
_(2026-10-11, W52-7)_. `GET /api/v1/minutes-records/action-item-assignees`
(`minutes.manage`, or `meetings.manage` since 2026-11-05 for the Action
Items screen's meeting items) lists every active member as `{id, name}` for
the assignee picker; an action item's `assignee_id` must name an active member of the
department, and the server stores that member's name beside it _(W52-6)_.

**Approved minutes are locked, including their quorum settings** _(2026-10-11,
MM-17)_. `PATCH` and `DELETE /{id}/quorum-config` refuse approved minutes (400), as every
content, motion and action-item edit already did, and `GET /{id}/quorum` on
approved minutes reports the stored `quorum_met` / `quorum_count` instead of
recalculating and overwriting them. A correction goes through
`POST /{id}/reopen` (`{"reason": "..."}`, 10–500 characters): the minutes
return to draft with their approval and submission cleared, the prior approver
and approval time are written to the `minutes_reopened` audit event, and the
record must be submitted and approved again — by someone other than the new
submitter. A document already published from the approved version stays
readable in Documents, but the reopen stamps its `under_correction_since`
(resolved in-org through `published_document_id`) and the Documents screen
shows a "Being corrected" notice on it until the minutes are re-approved and
re-published over it _(2026-10-12, owner decision)_.

**An approved meeting's attendance is locked too** _(#5568, MM6-19)_. Adding,
changing or removing an attendee of an approved meeting is refused. Reopening
its minutes returns the meeting to pending approval, so the roll can be
corrected; approving them again approves it anew. A meeting approved without
minutes is reopened by `POST /api/v1/meetings/{id}/reopen` (`meetings.manage`,
the same `reason`, audited as `meeting_reopened`). A meeting under correction
still cannot be deleted. Attendance waivers are still accepted. Adding an
action item to approved minutes is also refused _(MM6-18)_.

Meeting records themselves are a separate router at `/api/v1/meetings`.

### List Response Counts _(2026-08-17)_

`MeetingResponse` declares `attendee_count` and `action_item_count`, and the
Minutes page renders them on every card. The list query loaded no children, so
**every card read "0 attendees · 0 action items"** over meetings whose detail
view showed real numbers.

`MeetingsService.attach_child_counts(meetings)` now populates both, using two
grouped `COUNT()` queries keyed on `meeting_id` rather than loading the rows —
only the totals are rendered here. It is attached the same way `creator_name`
is, and a meeting with no children reports `0` rather than being absent from
the result map.

> **Same shape of gap, worth checking for elsewhere:** a response schema that
> declares a derived field the list query never populates fails silently and
> plausibly. `0` is a legitimate value, so nothing errors and nothing looks
> broken — it just quietly misreports.

The demo seeder was also rebuilt for this page: the Minutes UI moved onto
`/meetings` while the seeder still populated the older `/minutes-records`
model, so a seeded department showed a "No Meeting Minutes" empty state over
real data. It now seeds an approved business meeting (attendees, motions, open
action items), a draft board meeting, and a pending public event request for
the Requests tab — each guarded per title, so a run that dies midway adds what
is missing rather than deciding the step is done.

### Document Endpoints

| Method   | Path                                                              | Permission         | Description                                       |
| -------- | ----------------------------------------------------------------- | ------------------ | ------------------------------------------------- |
| `GET`    | `/api/v1/documents/folders`                                       | `documents.view`   | List folders (auto-creates system folders)        |
| `POST`   | `/api/v1/documents/folders`                                       | `documents.manage` | Create custom folder                              |
| `GET`    | `/api/v1/documents/folders/role-options`                          | `documents.manage` | Positions a folder can be limited to              |
| `GET`    | `/api/v1/documents/folders/admin-only`                            | `documents.manage` | Folders only administrators can open              |
| `POST`   | `/api/v1/documents/folders/{id}/confirm-admin-only`               | `documents.manage` | Confirm a folder should stay administrators-only  |
| `PATCH`  | `/api/v1/documents/folders/{id}`                                  | `documents.manage` | Update a folder                                   |
| `DELETE` | `/api/v1/documents/folders/{id}`                                  | `documents.manage` | Delete custom folder                              |
| `GET`    | `/api/v1/documents`                                               | `documents.view`   | List documents with filtering                     |
| `POST`   | `/api/v1/documents/upload`                                        | `documents.manage` | Upload a document                                 |
| `GET`    | `/api/v1/documents/my-folder`                                     | `documents.view`   | The caller's own folder                           |
| `GET`    | `/api/v1/documents/stats/summary`                                 | `documents.view`   | Counts and total size                             |
| `GET`    | `/api/v1/documents/{id}`                                          | `documents.view`   | Get document detail with content                  |
| `GET`    | `/api/v1/documents/{id}/download`                                 | `documents.view`   | Download the file                                 |
| `GET`    | `/api/v1/documents/{id}/minutes-attachments`                      | `documents.view`   | Attachments listed on a published copy of minutes |
| `GET`    | `/api/v1/documents/{id}/minutes-attachments/{attachment_id}/file` | `documents.view`   | Open one of those attachments                     |
| `PATCH`  | `/api/v1/documents/{id}`                                          | `documents.manage` | Update a document                                 |
| `DELETE` | `/api/v1/documents/{id}`                                          | `documents.manage` | Delete document                                   |

---

## Security

### Multi-Tenancy

All queries are scoped to `organization_id`. Users can only access minutes and documents belonging to their organization.

### Permission Model

- **`minutes.view`**: Read access to minutes and templates (circulated or adopted, non-executive minutes only without `minutes.manage`)
- **`minutes.manage`**: Write access — create, update, delete, submit, approve, reject, publish
- **`meetings.view` / `meetings.manage`**: the meeting records at `/api/v1/meetings`
- **`documents.view` / `documents.manage`**: folders and documents, including published minutes

### Input Sanitization

- All published HTML content uses `html.escape()` to prevent XSS
- Search queries escape SQL wildcards (`%`, `_`, `\`) to prevent LIKE pattern injection
- Pydantic validation on all request schemas enforces field types and constraints

### Edit Protection

Only `draft` and `rejected` minutes can be edited. Submitted and approved minutes are locked; on approved minutes an action item accepts only its status and completion notes.

### Audit Logging

Writes, and the reads worth recording, are logged to the tamper-evident audit
trail:

- The record: `minutes_created`, `minutes_created_from_meeting`,
  `minutes_updated`, `minutes_deleted`, `minutes_outline_applied`,
  `minutes_agenda_synced`, `minutes_quorum_config_changed`
- Review and adoption: `minutes_submitted`, `minutes_recalled`,
  `minutes_suggestion_made`, `minutes_suggestion_applied`,
  `minutes_approved`, `minutes_rejected`, `minutes_signed`,
  `minutes_reopened`
- Publishing: `minutes_published`, `minutes_public_withdrawn`,
  `minutes_pdf_exported`
- Contents: `motion_added` / `_updated` / `_deleted`, `action_item_added` /
  `_updated` / `_deleted`, `minutes_action_items_carried_forward`,
  `minutes_attachment_uploaded` / `_downloaded` / `_deleted`,
  `minutes_closed_session_recorded` / `_updated` / `_removed`,
  `minutes_election_result_filed` / `_removed`
- Outlines: `template_created`, `template_updated`, `template_deleted`
- Documents: `folder_created`, `folder_updated`, `folder_deleted`,
  `folder_admin_only_confirmed`, `document_uploaded`, `document_updated`,
  `document_downloaded`, `document_deleted`

---

## Record keeping _(2026-10-14)_

### Roll call

`meeting_minutes.attendees` stays a JSON list; its entries now have one stored
shape (`app/utils/minutes_attendance.py`):

```json
{
  "user_id": "…|null",
  "name": "…",
  "role": "…|null",
  "status": "present|late|left_early|proxy|excused|absent|guest",
  "present": true,
  "note": "…|null"
}
```

`status` is the record; `present` is derived from it and means "in the room":
present, late or left early. A client that sends only `present` (the old
contract) gets the matching status, so existing callers keep working. A member
can be listed once. A migration rewrote every stored entry; a legacy entry that
was present stays `present`, so a quorum already recorded does not change.

#### Who counts toward quorum _(2026-11-05, owner decision 2026-11-01)_

The department chooses, under **Minutes → Settings → Quorum**
(`settings.minutes`, `settings.manage`):

| Key                        | Unset reads as | Effect                                                                                    |
| -------------------------- | -------------- | ----------------------------------------------------------------------------------------- |
| `quorum_counts_late`       | on             | A member marked Late counts toward quorum                                                 |
| `quorum_counts_left_early` | on             | A member marked Left early counts toward quorum                                           |
| `proxy_attendance`         | off            | The roll call offers **Represented by proxy** (`proxy`), and a proxy counts toward quorum |

Present always counts; excused, absent and guests never do. Unset is the rule
every department had before the setting, so an upgrade changes no count.
`QuorumService.calculate_quorum` is the only place the rule is applied
(`quorum_counting_in` in `app/utils/minutes_settings.py` resolves it), and its
description names anything that differs from the default. A proxy is not
`present`: it does not vote in a roll call and is not counted toward a
"majority of members present" threshold. A line already recorded as a proxy
stays editable after proxies are switched off, and then no longer counts.
Adopted minutes keep the quorum they were adopted with; a draft is recounted
the next time its quorum is checked. `GET /settings` returns the three values.

#### Who the minutes name _(2026-10-18)_

The roll is always recorded in full: quorum, the attendance dashboard and the
carry-forward read it. What a **reader** is shown is a separate, display-only
choice, because some departments denote only who was present.

| Listing           | Names                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| `all`             | Every status (what minutes have always shown)                             |
| `present_excused` | Present, late, left early, proxies, guests, and excused members           |
| `present`         | Present, late, left early, proxies and guests; excused and absent are not |

A guest was in the room, so every listing names guests; a proxy may have made
the quorum, so every listing names who was represented (the public copy counts
proxies separately, and only when there is one). The department sets the
default under **Minutes → Settings → Attendance** (`settings.minutes.attendance_listing`,
`settings.manage`); unset, or any unrecognised value, reads as `all`, so an
upgrade changes no printed or published copy. A department created by setup
from 2026-11-05 has `present` written there when it is created (owner decision
2026-11-01, present only for new installs); that is a stored value, not a
change to how unset reads. One set of minutes can choose for
itself (`meeting_minutes.attendance_listing`, draft or rejected minutes only;
`null` follows the department). The choice applies at display time to the
minutes page, the PDF, the library copy and the public copy; the public copy
leaves out the excused/absent **counts** too when they are not listed, rather
than reporting a misleading zero. Editing the roll still shows everyone.
`GET /{id}` returns `attendance_listing` (the override) and
`attendance_listing_effective` (what is in force); `GET /settings` returns the
department's value.

`GET /{id}/attendance-suggestions` builds a starting roll without saving it:
the active members, with those who checked in to the linked event marked
present and checked-in outside guests added as guests; with no event, everyone
starts absent. Whatever the minutes already record for a member wins.

### Election results

`GET /{id}/importable-elections` lists the department's closed elections;
`POST /{id}/election-results {"election_id"}` copies that election's results
into `minutes_election_results`. Only a **closed** election in the caller's own
department can be filed (a foreign id and a missing one answer identically),
and each election once per set of minutes. The copy is the record: renaming or
annotating the election later does not change what the minutes say. While the
minutes are a draft or rejected, a filed result can be removed.

**Elections that run past the meeting.** A result can also be filed once the
minutes have been circulated or adopted. It is then stored with
`is_addendum = true`: permanent (it cannot be removed), dated by its filing
time, outside the approved version's hash (so `verify` still matches what the
body adopted), and labelled as an addendum on the screen, the PDF and the
published copy. `importable-elections` lists the elections held at this meeting
(through a motion's ballot link) first, flagged `linked_to_meeting`.

**Filing happens by itself** _(2026-10-20)_. An election tied to a meeting — its
calendar event (`event_id`) or its meeting record (`meeting_id`), the same link
`importable-elections` uses — files its result without anyone importing it, at
the two moments it becomes possible:

- **The election closes** and minutes for that meeting already exist: the result
  is filed with them (the newest set, if a meeting has more than one), recorded
  as filed by the officer who closed it (nobody, for an automatic close).
- **Minutes are made** (created, or drafted from a meeting) after an election
  held at that meeting has closed: every such closed election is filed into
  them, recorded as filed by whoever made the minutes.

Circulated or adopted minutes take it as an addendum, exactly as a manual late
filing does. It goes through the same method as the manual import, so a result
is never filed twice with the same minutes. An election held at no meeting files
nothing, and neither does one in another department. The filing runs after the
close or the creation has committed and can never fail it: a problem is logged
and the result is left to import by hand. **Minutes → Settings → Elections**
switches it off per department (on unless set to a literal `false`); the manual
import works either way. Code: `app/services/minutes_election_filing.py`.

### Attachments

`POST /{id}/attachments` (multipart: `file`, `title`, `category`) stores a
file through `FileStorageService` — 25 MB cap, content-type detection, malware
scan, encrypted at rest — under `<org>/minutes-attachments/<minutes id>/` on
the uploads volume, so it is covered by the same backup as every other upload.
Allowed: PDF, Word, Excel, text, JPEG/PNG/GIF/WebP, and HEIC (stored as a
JPEG since 2026-12-09). They are **not** filed as
shared Documents: that folder's rights reach every `documents.view` holder and
would expose an executive session's files. Instead they are served only through
`GET /{id}/attachments/{attachment_id}/file`, with the minutes' own visibility —
a member sees them once the minutes are approved, and never for executive
minutes. Categories: `signed_copy`, `report`, `agenda`, `handout`,
`correspondence`, `other`.

**In the published copy and the PDF _(owner decision 2026-11-01, built
2026-11-05)_.** Publishing lists the files in the library copy and stamps each
`minutes_attachments.published_at`. Whoever can read that document opens them
through it — `GET /documents/{id}/minutes-attachments` and
`GET /documents/{id}/minutes-attachments/{attachment_id}/file`, `documents.view`
plus the document's own folder rules (`can_access_document`), so an executive
copy's files stay in its leadership-only folder. Only stamped files are served:
a signed copy filed after publishing waits for the next publish. The Documents
screen shows a paperclip on published minutes that opens the list. The bytes
are not copied into Documents; they stay in `minutes-attachments/`. The public
copy still carries no attachments. `GET /{id}/pdf` embeds them — see
"Printable minutes".

### Locking and approved versions

Everything above follows the MM-17 lock: roll call, election results and
attachments change only while the minutes are a draft or rejected. **Two
deliberate exceptions:** a `signed_copy` attachment can be filed on approved
minutes (it is the scanned signature page and cannot exist before approval) and
can never be deleted from them; and an election result can be filed as an
addendum (see above). Anything else attached before approval is part
of what was approved.

Every approval writes a `minutes_revisions` row: a snapshot of the minutes
(heading, roll, quorum, sections, motions, action items _as assigned_, filed
election results, and a manifest of attachments by hash) and its SHA-256.
Action-item progress and the signed copy are outside the snapshot on purpose —
assignees update progress on approved minutes by design. `GET /{id}/verify`
rebuilds the snapshot from the live record and compares; a mismatch names the
parts that differ. Reopening supersedes the current revision (who, when, why)
and keeps it; the corrected minutes are approved as the next version.
`GET /{id}/revisions` lists them and `GET /{id}/revisions/{revision_id}` returns
one with its snapshot. Minutes approved before this change have no revision;
`verify` says so, and reopening and re-approving establishes one.

_(2026-11-30, MM7-7)_ A restricted caller (`minutes.view` without
`minutes.manage`) never sees a revision sealed while the minutes were
executive, whatever the minutes' type is now: the list leaves it out and the
single read answers 404 (`MinutesRecordService._sealed_as_executive`, which
reads the snapshot's `meeting_type` and fails closed on a snapshot it cannot
read). Before, executive minutes reopened, retyped and approved again exposed
version 1's closed-session record to every member. _(2026-12-22, MM7-8)_ The meeting type
is locked once any version of the minutes has been approved.

### Action items between meetings

`GET /{id}/open-action-items` offers the open items of earlier **approved**
minutes of the same meeting type (`?include_other_types=true` widens it;
executive-session items are never offered to another kind of meeting).
`POST /{id}/carry-forward {"item_ids": [...]}` copies them into draft minutes
and stamps the originals `carried_forward_at`, so an item is open in exactly one
place — in the stats, the list counts and the due-date reminders. It is all or
nothing, and the same item cannot be carried twice. Items from a restricted
event's minutes are offered only to the minutes of another restricted event
_(2026-12-23)_.

`GET /action-items/mine` lists the caller's own items from approved minutes
(`?include_closed=true` for finished ones); it needs no permission beyond being
signed in, and shows no one else's.

_(2026-12-10, app review B6 pass 9)_ Writes to an action item or motion:

- `update_action_item` stamps `completed_at` only on the transition to
  `completed` (or when it has none yet). `ActionItemsPage` sends the status on
  every save, so editing a done item's notes used to move its completion date,
  on approved minutes too (MM9-1). Dates already moved are not rewritten.
- `assignee_id: null` clears `assignee_name` when a member id is actually
  removed, unless a name is sent with it; an item assigned by free text alone
  keeps its name (MM9-4).
- `add_motion`, `update_motion`, `delete_motion`, `add_action_item`,
  `update_action_item` and `delete_action_item` go through `_locked_minutes`,
  then read the child row with a locking read by primary key: minutes row
  first, child second, the order submit and approve use (MM9-2). The locked
  minutes row is held until `get_minutes` returns, so the status read is the
  current one. Still open (LOW): the children an approval snapshots are a plain
  read after the lock.
- `MyActionItemsPanel` keeps its list and applies the saved change when the
  reload after an update fails; a failed first load still renders nothing
  (MM9-6).

When minutes are approved each assignee is emailed their items, once. This is
`EmailKind.MINUTES_ACTION_ITEMS` in `email_policy.py`: on by default, a member
can turn it off, and a department can make it required. An item added to
already-approved minutes is emailed when it is added. A failed send is logged
and never fails the approval.

### Action item reminders _(2026-10-15)_

**Meeting-record items are emailed too _(owner decision 2026-11-01, built
2026-11-05)_.** Action items on a meeting record (`meeting_action_items`) were
reminded only on the bell. `run_action_item_reminders` now also emails the
assignee on the same days (3 and 1 days before, the due date, the day after),
one email per member per run, under `EmailKind.MINUTES_ACTION_ITEMS` — now
labelled "Action items from meetings and minutes" — so the member's existing
switch turns it off and a department can make it required. The bell entry is
unchanged and is sent either way. `meeting_action_items.reminder_emailed_on`
holds the department-local day the email went out; a second run that day sends
nothing (send, then stamp: a crash between the two sends again, which for a
reminder is a nuisance, not harm). A failed send leaves the item unstamped for
the next run. Items on minutes are still emailed only by the task below, so no
item is mailed on two schedules. Code:
`app/services/meeting_action_item_reminder_service.py`.

Before this, an assignee was reminded only by a bell notification
(`run_action_item_reminders`, 3, 1 and 0 days out and once overdue) and never by
email, so a member who reads only their inbox heard nothing. The
`minutes_action_item_reminders` task (daily, `07:20`) adds the email, in the
same order of channels as everything else here: email first, bell as an
addition. The bell task is unchanged.

- **To the assignee**, one email per member per run, listing their items that
  are due soon and overdue, only for items on **adopted** minutes that are open
  (pending, in progress or overdue), have a due date and have not been carried
  forward. The first reminder goes out _N_ days before the due date, the first
  overdue one the day after, and later ones every _R_ days until the item is
  completed or cancelled. An item more than 90 days overdue is no longer chased
  by email, so the first run after an upgrade does not mail a member about
  work from years ago; it still appears in the weekly list. `last_reminded_at`
  on the item records the last reminder, and an item is marked only after the
  email was accepted, so a refused or failed send is tried again next run.
- **To the people who manage minutes**, a weekly list of every open item with
  its owner and due date, overdue first, whether or not it has a due date. It
  goes to active members holding `minutes.manage` who have not turned it off
  (`EmailKind.MINUTES_DUTIES`, "Secretary duties"), at most once in seven days;
  the day it last went out is kept in the `minutes` section of the organization
  settings (`last_open_items_digest_on`). Nothing is sent when nothing is open.
- Assignee reminders follow the member's existing choice under
  `EmailKind.MINUTES_ACTION_ITEMS`, so turning off the assignment email turns
  off the reminders with it.
- **Settings** live in the organization settings' `minutes` section and are read
  by `app/utils/minutes_settings.py`: `action_item_reminders` (on),
  `reminder_days_before_due` (3; 0 to 30; 0 is the due date itself),
  `overdue_repeat_days` (7; 0 to 90; 0 is one overdue reminder only) and
  `open_items_digest` (on). Anything missing or malformed reads as its default.
  **Minutes → Settings → Reminders** shows the server's reading to anyone who manages
  minutes (`GET /minutes-records/settings`) and lets a settings administrator
  change it (`PATCH /organization/settings`).
- **Upgrading:** the reminders are on by default, so a department that has open
  items on adopted minutes will start receiving these emails the day after the
  upgrade. They can be switched off in **Minutes → Settings → Reminders** before or after.
- **Editable wording** _(2026-11-14)_: the five minutes and action-item
  emails — circulated (`minutes_circulated`), items assigned
  (`minutes_action_items`), the minutes reminder
  (`minutes_action_item_reminder`), the weekly digest
  (`minutes_open_items_digest`) and the meeting-record reminder
  (`meeting_action_item_reminder`) — are email templates. Migration
  `c4e81b7a2d95` adds the template types; `ensure_default_templates` creates
  each department's rows with the text that used to be built in code
  (`app/services/email_templates_minutes.py`). Each `template_type` is the name
  the sender already logged under, so the send log is unbroken. Item lists are
  built and escaped by the sender and passed as `action_items_html` /
  `open_items_html`, which render unescaped. They are listed under
  **Communications → Email Templates → Meetings & Minutes**.

### Printable minutes

`GET /{id}/pdf` renders the minutes with attendance by status, quorum, sections,
motions, action items, filed election results, the attachment list, signature
lines for the recording secretary and presiding officer, and — for approved
minutes — the approver, version and SHA-256 in the footer. It follows the same
visibility as the minutes.

Since 2026-11-05 (owner decision 2026-11-01) it also embeds the attachments
(`app/utils/minutes_pdf_attachments.py`): images are drawn after the signature
block, scaled down to 1800 px; PDFs are appended after the minutes page for
page, each bookmarked; Word, Excel and text files are listed by name. The
attachment table says, per file, which happened. Budgets keep one export
bounded: 40 MB of attachment files read (by the size recorded at upload, so
nothing past it is read), 300 appended pages, 40 megapixels per image. A file
over a budget, missing, password-protected or unreadable is listed with the
reason and the PDF is still produced. The rendering runs off the event loop.
Appended pages carry no minutes footer.

Since 2026-11-23 (owner decisions 2026-11-21, #4588):

- **Unapproved minutes are marked DRAFT.** When `build_print_data` passes no
  `approval` — every status but approved — `render_minutes_pdf` hands
  `HeadedDocTemplate` an `overlay` (`_draw_draft_mark`) that draws a pale
  diagonal "DRAFT" over each page, after its content and at 18% fill opacity.
  It cannot go beneath: an opaque table-row fill painted over the first
  attempt on the attendance page. PDF/A-2b permits the transparency. Appended
  PDF attachments are merged after rendering and carry no mark.
  `tests/test_minutes_draft_watermark.py` holds it.
- **Provenance.** Page 1 sets the department's identity line
  (`department_identity`) under its name and appends "Report No. …" to the
  subtitle; later pages carry the number at the right of the running header.
  The number (`report_number_for`, `RPT-YYYYMMDD-XXXX`) is new per download
  and stored only in the `minutes_pdf_exported` audit row's `report_number`.
- **Handling banner.** The outline's `footer_config.confidentiality_notice`
  (the **Footer notice**) is also set at the top of every page
  (`HeadedDocTemplate(banner=...)`).

The rules shared by every PDF are in [PDF_REPORTS.md](./PDF_REPORTS.md).

### Record-keeping endpoints

| Method   | Path                                               | Permission       | Description                                                      |
| -------- | -------------------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| `GET`    | `/{id}/attendance-suggestions`                     | `minutes.manage` | Starting roll from event check-ins or the roster (not saved)     |
| `GET`    | `/{id}/importable-elections`                       | `minutes.manage` | Closed elections that can be filed                               |
| `GET`    | `/{id}/election-results`                           | `minutes.view`   | Results filed with the minutes                                   |
| `POST`   | `/{id}/election-results`                           | `minutes.manage` | File a closed election's result (draft/rejected)                 |
| `DELETE` | `/{id}/election-results/{result_id}`               | `minutes.manage` | Remove a filed result (draft/rejected)                           |
| `GET`    | `/{id}/attachments`                                | `minutes.view`   | List files                                                       |
| `POST`   | `/{id}/attachments`                                | `minutes.manage` | Attach a file (draft/rejected; `signed_copy` only once approved) |
| `GET`    | `/{id}/attachments/{attachment_id}/file`           | `minutes.view`   | Download                                                         |
| `DELETE` | `/{id}/attachments/{attachment_id}`                | `minutes.manage` | Delete (draft/rejected)                                          |
| `GET`    | `/{id}/revisions`, `/{id}/revisions/{revision_id}` | `minutes.view`   | Approved versions                                                |
| `GET`    | `/{id}/verify`                                     | `minutes.view`   | Does the record still match the version in force                 |
| `GET`    | `/{id}/open-action-items`                          | `minutes.manage` | Open items from earlier approved minutes                         |
| `POST`   | `/{id}/carry-forward`                              | `minutes.manage` | Carry items into draft minutes                                   |
| `GET`    | `/action-items/mine`                               | signed in        | The caller's own items                                           |
| `GET`    | `/{id}/pdf`                                        | `minutes.view`   | Printable minutes                                                |

Every `{id}` route resolves the minutes in the caller's own department first;
without `minutes.manage`, drafts and executive-session minutes answer 404.

### Not built

What record keeping still does not do is recorded in
[KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md#meeting-minutes--what-record-keeping-does-not-do-2026-10-14).
Filing election results is no longer on that list: it happens automatically
(see Election results above).

---

### Minutes settings page _(2026-10-19)_

Every department-wide choice about minutes is on one screen, **Minutes →
Settings** (`/minutes/settings`, `minutes.manage`), in six sections addressed by
`?tab=`: **Attendance** (who the minutes name), **Quorum** (who counts toward
quorum, 2026-11-05), **Signatures** (who signs adopted
minutes), **Reminders** (action item follow-up), **Publishing** (the library
and the public page) and **Elections** (whether a closed election files its result
with the minutes). They replace four buttons on the Minutes page that each
opened a dialog.

- One read, `GET /minutes-records/settings` (what the server applies), serves all
  six sections; a save writes through the organization settings
  (`settings.manage`) and the page re-reads, so a section shows what the server
  now holds rather than what was sent.
- Anyone who manages minutes can read every section; without `settings.manage`
  the controls are disabled and there is no Save, and each section says a
  settings administrator changes it. Save is disabled until something changed.
- **Outlines stay where they are** (`/minutes/outlines`): they are a working tool
  edited meeting by meeting, not a department setting.

## Review, adoption and outlines _(2026-10-14)_

### Review and adoption

Most departments circulate draft minutes, take corrections, and adopt them at
the next meeting. The API statuses are unchanged (`draft`, `submitted`,
`approved`, `rejected`); the screens say **Circulated for review** and
**Adopted**.

```
Draft ──Circulate──> Circulated ──Adopt──> Adopted ──Reopen──> Draft
  ^                      |  |
  |                      |  +──Return for changes──> Rejected
  +──────Recall──────────+
```

- **Members read circulated minutes.** `member_visible_conditions()` in
  `minute_service.py` is the one definition of what a caller without
  `minutes.manage` may read: status `submitted` or `approved`, and never an
  executive session. Drafts stay hidden.
- **Required sections.** A section marked `required` in its outline must have
  text before the minutes can be circulated (`missing_required_sections`); the
  roll-call section is satisfied by a recorded roll.
- **Circulation email.** Circulating minutes emails every active member with
  an address except the officer who circulated them, linking to the minutes
  (`EmailKind.MINUTES_CIRCULATED`, in `minutes_notifications.py`). It is
  optional and on by default: a member can switch it off, and a department can
  make it required. Executive-session minutes are never announced, and a failed
  send is logged without failing the circulation. Circulating again after a
  return or recall emails again.
- **Suggestions.** While the minutes circulate, anyone who can view them may
  suggest a change. A member does it **from the section it is about** — each
  section card has a _Suggest a change_ button that opens the section's own text
  in the editor under it. The reviewer **edits a copy**; a comment is optional.
  For the minutes as a whole there is no text to edit, so it is a comment with
  optional suggested wording. A member sees only their own suggestions;
  `minutes.manage` sees all, with a count of open suggestions on each section,
  and is offered the review actions instead of a form (the secretary corrects
  the minutes, not suggests to them).
- **Tracked changes.** The server turns a reviewer's edit into a list of
  discrete changes (`app/utils/redline.py`: Python's `difflib` over tags, words
  and whitespace, so a change is a few words, not a paragraph). The secretary
  sees each as struck-out and added words with a little context, and **accepts
  or rejects each one** (`POST /{id}/suggestions/{id}/apply {accepted: [...]}`).
  Applying writes the accepted changes into the section (which becomes rich
  text), rejects the rest, and marks the suggestion accepted, or declined if
  nothing was accepted. Only **draft or rejected** minutes take it: on circulated
  minutes the screen asks to recall them first. It is all or nothing. If the
  section has been edited since the reviewer saw it, the suggestion says so and
  each change is placed by its surrounding text, only where that text matches
  exactly once; if any accepted change cannot be placed the answer is `409`
  naming it, nothing is written, and the secretary rejects it or makes it by
  hand. A plain-text section is compared as the paragraphs the editor opens it
  in, and list items and quotes the editor wraps in a paragraph compare equal to
  bare ones, so untouched text never shows as a change. A tracked suggestion is
  never accepted without applying (`PUT … {status: accepted}` is refused);
  declining it rejects every change.
  Suggestions never edit the minutes by themselves. After **Recall to Draft**
  (`POST /{id}/recall`, circulated → draft; suggestions are kept) the secretary
  works accepted comment-only suggestions in by hand and circulates again.
- **Adoption.** `POST /{id}/approve` takes an optional body
  `{adopted_on, adopting_minutes_id, as_amended}`. `adopted_on` defaults to now;
  `adopting_minutes_id` is the minutes of the meeting at which the body voted
  (resolved inside the caller's department); `as_amended` defaults to true when
  any suggestion was accepted. The same separation of duties applies. Reopening
  clears the adoption details and keeps the superseded version.
- **Closed sessions.** `meeting_minutes` is joined by `minutes_closed_sessions`:
  reason, legal basis, start and end, participants (`{user_id, name, joined_at,
left_at}`, so someone who stepped out is recorded), a summary, and the motion
  that moved into it. Draft/rejected only, like the rest of the record.
- **Motion → ballot.** A motion can name the `election_id` (and optionally the
  `ballot_item_id`) that decided it, so the minutes link to the tally. A ballot
  item must belong to that election; the election must be in the department.

The approved version's snapshot now also holds the adoption details, closed
sessions and each motion's ballot link. It still excludes action-item progress,
signed copies and election addenda.

### Outlines

An **outline** is the department's standard order of business. It is stored as a
minutes template (`/minutes-records/templates`), edited at **Minutes → Outlines**
(`/minutes/outlines`, `minutes.manage`). Each outline has a meeting type, a
sequence of sections (`key`, `title`, prefilled text, `required`) and header and
footer settings, and one outline per meeting type is the default.

- New minutes start from `TemplateService.resolve_outline`: the outline chosen
  on the Minutes page; else the department's default for that meeting type; else
  any outline of that type; else the built-in order of business. The page asks
  only when a meeting type has more than one outline.
- **Apply an outline** (`POST /{id}/apply-outline {template_id}`) on a draft lays
  an outline over it: its sections in its order, keeping every section that
  already has text and any section the outline lacks. An agenda-born section
  and one marked _not taken up_ are kept even while empty.
- Changing a default outline's meeting type clears the default flag on the new
  type's other outlines, whether or not `is_default` is resent, so a type never
  has two defaults for `resolve_outline` to choose between (MM9-5,
  2026-12-10). The editor always sends `is_default`; this reached API callers
  only.
- Outline sections are validated on save: unique lowercase keys, order
  renumbered. The editor will not save an outline with no sections; the API
  still accepts an empty list, as it always has.

### Motions on sections _(2026-10-15)_

Some business is only done by a motion and a second: approving the previous
minutes and adjourning, in the built-in outlines. An outline marks such a
section **Needs a motion and a second** and carries the wording the motion
starts with (`needs_motion`, `motion_text` on each outline and minutes section,
inside the sections' JSON — no column). The built-in outlines mark
`approval_of_previous` and `adjournment`; an outline a department already saved
is not changed, and the flag is set on the Outlines screen.

- On the minutes, a flagged section shows a **Motion** card with the wording
  written, **Moved by** and **Seconded by** drop-downs, and a result. Recording
  it creates an ordinary motion with `section_key` set to the section
  (`meeting_motions.section_key`, nullable, validated against the minutes' own
  sections). A section with no motion shows a reminder; nothing is blocked,
  because a body sometimes acts by consent.
- The drop-downs list the people recorded **present, late or left early** on the
  roll, each name once. **Someone else (type a name)** is always offered, so a
  guest can move or second as an honorary act. The value is the name as typed
  (up to 200 characters), not a user id. The seconder list leaves out the
  mover, and the form refuses the same name twice.
- The same pickers are used on the general **Add Motion** form and in the
  **Adopt** dialog. The adoption motion's mover and seconder are stored on the
  minutes (`adoption_moved_by`, `adoption_seconded_by`), sent in
  `POST /{id}/approve`, cleared when the minutes are reopened, printed on the
  PDF's approval block and included in the sealed snapshot **only when
  recorded**, so a snapshot sealed earlier verifies exactly as it did.

#### Prepared motions, and accepting the previous minutes _(2026-10-18)_

A section marked **Needs a motion and a second** now has its motion from the day
the minutes are made, so the secretary records who moved and the vote instead of
building the motion. By default that is the built-in **Approval of Previous
Minutes** and **Adjournment**; a department marks others in its outlines. An
outline a department already saved is not changed — tick the box on the Outlines
screen.

- **Pending.** A prepared motion has the result `pending` (`meeting_motions.status`
  gains the value): wording only, no mover, no vote. It is created with the
  minutes (new, from a meeting, an outline applied, an agenda synced, or sections
  saved), never twice for one section, and removed again if its section stops
  needing a motion **and the meeting has not acted on it**. Recording it — from
  the section's Motion card, `PUT …/motions/{id}`, or `POST …/motions` naming the
  section, which fills the prepared one in rather than adding a second — gives it
  a real result. A client cannot set `pending`.
- **Not part of the record.** A pending motion is not printed, published, posted
  on the public page, counted in `motions_count`, or sealed into an adopted
  version (`recorded_motions()` in `app/utils/motion_votes.py` is the one filter),
  so a sealed hash is unchanged by motions nobody moved.
- **Accepting the previous minutes.** The `approval_of_previous` motion is worded
  with, and linked to (`previous_minutes_id`, set by the server and never by a
  client), the latest earlier minutes of the **same kind of meeting** in this
  department that have been circulated or adopted: "Motion to accept the minutes
  of the September 3, 2026 business meeting." A department's own wording in the
  outline is kept; with no earlier minutes it reads as the generic wording.
- **As submitted or as revised.** The motion carries `acceptance`
  (`as_submitted` | `as_revised`), asked for when the motion passes, printed and
  published ("Accepted as revised") and sealed only when recorded. Only that
  motion may carry one.
- **Adoption is pre-filled, not automatic.** `GET /{id}/adoption-proposal`
  (`minutes.manage`) returns, for circulated minutes a later meeting accepted, the
  adoption that motion implies: the meeting, its date, as presented or as
  amended, and the mover and seconder. **Adopt Minutes** opens already filled in
  from it. The separation-of-duties rule is unchanged: the officer who circulated
  the minutes still cannot adopt them, and passing the motion does not adopt
  anything by itself.

### Votes on motions _(2026-10-15)_

A motion's vote is recorded as **totals** or as a **roll call**, and carries the
**threshold** it needed.

- **Threshold** (`meeting_motions.threshold`, NULL reads as the first):
  `majority_cast` — more for than against, with abstentions and recusals not
  counted and a tie failing; `majority_present` — more than half of the members
  recorded present vote for, so abstentions and recusals count against;
  `two_thirds` — at least two thirds of the votes cast. The rules live in
  `app/utils/motion_votes.py`.
- **Totals**: for, against, abstain and, new, **recused** (`votes_recused`).
- **Roll call** (`roll_call`, JSON): the members recorded **present, late or
  left early** vote yes, no, abstain or recuse. The server settles it against
  the minutes' own roll — only those present, each once, the member id taken
  from the roll and not the request — and **counts the totals from it**, so any
  totals sent with a roll call are ignored and the two cannot disagree. Clearing
  a roll call leaves the totals it produced. Entering the roll call before the
  roll is taken, or for someone not on it, is refused with a 400.
- **Suggested result**: every motion response carries `suggested_status`
  (`passed`/`failed`, or null with no for-count), from the threshold and the
  counts. Under `majority_present` it is also null while nobody is recorded
  present _(2026-12-10, MM9-3)_: `votes_for * 2 > 0` made any yes vote a
  majority, so a motion recorded failed 1–10 was offered "Change it to passed".
  It is computed for the response only and is not in the approval snapshot. It is a suggestion only: the recorded status is still the
  secretary's, because a motion carried by voice or consent has no count. The
  screen shows the server's reading, says so when it differs from the recorded
  result, and offers to change it (CLAUDE.md pitfall #29: one definition, not
  one on the screen).
- **Who sees names**: how each member voted is shown in the app and sealed in the
  adopted record (included in the snapshot only when recorded, so earlier
  records verify unchanged). The **PDF and the published copy show totals, the
  threshold when it is not the usual one, and the result — never names.**
- It is recorded from the **Add Motion** form and from a section's **Motion**
  card, which share one set of fields.

### Signatures _(2026-10-16)_

Once minutes are adopted, the people the department names sign them, in the app.

- **Slots**: the `minutes` organization setting `signature_slots` lists them in
  order as `{key, title, position_slug}`. A slot with a `position_slug` is signed
  by a member holding that position; one without is signed by anyone who holds
  `minutes.manage`. Unset, it reads as a **Recording Secretary** and a
  **Presiding Officer**, both open to anyone who manages minutes, so an upgrade
  changes nothing. Up to six; an entry that is malformed or repeats a key is
  dropped rather than failing the rest. **Minutes → Settings → Signatures** shows the server's
  reading to anyone who manages minutes and lets a settings administrator
  change it.
- **Signing** (`POST /{id}/signatures {slot_key, signed_name, password}`): the
  signer types their name **as it stands on their account** (legal name or the
  name they go by, ignoring case and spacing) and **confirms their password**, so
  the act is tied to a person at the keyboard and not to a session someone left
  open. The password is checked and never stored or echoed; an account with no
  password (single sign-on only) cannot sign. The endpoint has its own rate
  limit (10 a minute, five minutes' lockout) since it is a place a password can
  be guessed from a signed-in session.
- **Who may sign**: anyone the slot allows, including the person who circulated
  or adopted the minutes, since signing is a separate attestation from adopting.
  A slot is signed once; a person may sign more than one slot.
- **What a signature is tied to**: the adopted version current when it was given.
  It records that revision's SHA-256 and the panel flags a signature whose
  stored hash no longer matches the revision row it was given on (`intact`):
  that catches a signature or revision record being altered, not a recomputation
  of the live text, which the revision's own integrity check covers. **Reopening the minutes supersedes the revision
  and leaves its signatures on file against the text they were given for; the
  corrected version starts unsigned** and must be signed again.
- **Printed**: the PDF's approval block lists each signature with the name and
  the time. The published copy does not carry them yet.
- Signatures can only be added; there is no way to withdraw one except reopening
  the minutes.

### Agenda becomes the outline _(2026-10-16)_

A meeting's agenda can be kept as structured items, and the minutes drafted from
the meeting are laid out as those items.

- **Items** (`meetings.agenda_items`, JSON): `{key, title, presenter, notes,
needs_motion, motion_text, documents[{id, name}]}`, at most 60. They are edited
  from **Minutes → Meetings → (clipboard icon) Agenda** by someone with
  `meetings.manage`. `key` is assigned once and kept; it is what makes an item the
  same item after a rename. The free-text `agenda` is untouched and is still what
  the older screens and the pre-meeting package read; a meeting with no items
  behaves exactly as before.
- **Drafting** (`POST /minutes-records/from-meeting/{id}`): with items, the minutes'
  sections are the items in order (`agenda-<key>`), each carrying the presenter,
  the item's notes as starting text, the prepared motion wording and flag, and the
  linked documents. **They replace the outline's sections**; the outline still
  supplies the header, footer and template link. Call to Order and Adjournment are
  therefore agenda items like any other when a department wants them. A meeting
  with agenda items skips the "choose an outline" question.
- **Linked documents**: a library file may be linked only if it is in the
  caller's organization **and in a folder the caller could open themselves**, and
  the stored name comes from the library, never from the request. The name is
  then **narrowed again for each reader**: every meeting and minutes response
  shows a viewer only the links to files _they_ could open, so a title in a
  leadership-only folder never reaches a member who could not open the file. The
  stored copy is not changed. An editor who cannot see some links does not
  unlink them by saving: on an update, links the editor could not have seen are
  kept, and only a link they could see and removed is removed. The section links
  to the Documents page; opening a file is still governed by the folder's own
  rules.
- **Sections cannot be forged**: `agenda_key` and `documents` on a section are
  set by the server. A client saving sections gets them taken back from the
  stored section by key, and a section the record does not already hold as
  agenda-born carries neither.
- **Not taken up**: a section left blank can be ticked "The meeting did not take
  this up". It stays in the record, shown (and printed, published and sealed) as
  _Not taken up_ rather than disappearing as an empty section. The section's
  presenter and this flag are part of the sealed snapshot **only when set**, so
  earlier records verify unchanged; linked documents are reference, not record,
  and are not sealed.
- **Sync from agenda** (`GET/POST /{id}/agenda-sync`, `minutes.manage`, draft or
  rejected minutes drafted from a meeting): the preview lists what changed since
  the minutes were started, as `add`, `update` (title, presenter, motion,
  documents), `remove` and `reorder`, and the secretary applies the ones they
  choose. **Text written in a section is never touched.** Removing an item whose
  section holds text detaches the section (it becomes an ordinary one) instead of
  deleting it; an empty one is deleted. A change id that no longer names a
  difference (the agenda moved again) is ignored. Saving the agenda never changes
  minutes already drafted.

### Searching the archive _(2026-10-19)_

The search box on the Minutes page also searches the **words inside the
minutes**, not only meeting titles. Typing two or more characters shows a
"Found in the minutes" card under the box: one entry per set of minutes, newest
meeting first, with each place it matched (a section, a motion and its
discussion, an action item and its notes or assignee) and a snippet around the
match with the found words highlighted. The meeting-type filter beside the box
narrows it. Endpoint: `GET /minutes-records/archive-search?q=&meeting_type=&limit=`.

- **Every word, anywhere.** All the words typed must appear somewhere in the
  minutes — not necessarily in the same section — so `budget hose` finds minutes
  that discuss both. A word matches where a word starts (`hose` finds `hoses`,
  not `purchase`). A phrase in double quotes must appear as typed, whatever
  line breaks separate its words.
- **Who sees what.** The same rule as the listing: a caller without
  `minutes.manage` searches only circulated or adopted, non-executive minutes,
  so a member is never searched into — or quoted from — a draft or an executive
  session. A manager searches everything and each result shows its status.
  Prepared motions nobody has acted on are not part of the record and are not
  searched. Always scoped to the caller's organization.
- **Rich text is searched as words.** A section stored as HTML is turned into
  text first, so `strong` does not find bold text. A snippet is returned as
  plain and highlighted parts and drawn as text, never as markup.
- **No schema change, no index.** Section text lives in a JSON column MySQL
  cannot full-text index, so the matching is done in the application over the
  newest 500 sets of minutes the caller may see. A department's archive of
  several hundred is searched whole; past 500, the response reports
  `truncated: true` and the screen says only the newest were searched (narrow by
  meeting type to reach older ones). A search index would lift the limit at the
  cost of a table that must be kept in step with every save — not built.
- The older `GET /search` (title and legacy columns, one snippet per set of
  minutes) is unchanged and no longer used by the page.

### Publishing _(2026-10-17)_

Publishing files the library copy and, if the department's settings allow it,
posts a public copy beside it. Two department-wide switches under **Minutes →
Settings → Publishing** (written through the organization settings, `settings.manage`;
anyone who manages minutes can read them) decide what happens. Everything is
**off by default** and every switch reads as off unless it is literally `true`.

| Setting (`settings.minutes.*`) | Effect                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `public_posting`               | Also post a public copy of published minutes on `/public/minutes`            |
| `executive_library_publishing` | Executive-session minutes may be published to the library                    |
| `executive_public_posting`     | Executive-session minutes may be posted publicly (needs both switches above) |

`GET /minutes-records/settings` reports what the server applies, including
`executive_effective_library` and `executive_effective_public`, so the screen
states the outcome rather than echoing the switches.

- **Replace, with a note.** Publishing again replaces the library document in
  place and the public copy in place. Each says which version it replaced and
  when that one was posted ("This version replaces version 1, posted October 3,
  2026."). Minutes published before this change carry no recorded version, so
  their next republish has no note rather than a wrong one.
- **The public copy is a snapshot, narrower than the PDF.** It is built by
  naming each field that may go out (`app/utils/minutes_public.py`), never by
  deleting from the printed copy, so a field added to the PDF later stays
  private until it is added there. It carries the meeting facts, attendance as
  counts plus the officers present with their titles, printed sections, motions
  with who moved and seconded and the result, action items, closed sessions as
  reason, authority and times, election eligible-voter and vote counts, and the adoption
  line and signatures. It leaves out the attendance roll, individual votes,
  discussion notes, closed-session participants and summaries, attachments and
  library links. Editing or reopening the minutes does not change what the
  public sees until the corrected version is published.
- **Minutes of a private meeting** _(2026-12-24)_. Minutes linked to a
  restricted event, directly or through their meeting record, publish only where
  that event's **When final minutes are approved, publish to**
  (`events.minutes_publish_target`) says:

  | Choice                                  | Value     | Library copy opens to                    | Public copy |
  | --------------------------------------- | --------- | ---------------------------------------- | ----------- |
  | Nowhere: they stay with the audience    | `none`    | Publishing is refused (the default)      | No          |
  | The members' document library           | `library` | Every member who can open the folder     | No          |
  | The public minutes page                 | `public`  | Filed, but only the audience can open it | Yes         |
  | The library and the public minutes page | `both`    | Every member who can open the folder     | Yes         |

  The department switches above still apply on top. Only the published copy, and
  the files it lists, open beyond the audience; the minutes, revisions, action
  items and closed sessions do not. The choice is read on every read
  (`minutes_open_in_library`, `minutes_open_on_public_page` in
  `app/core/event_audience.py`), so going back to `none` closes both copies at
  once. Minutes belonging to two restricted events open only where both allow.
  `GET /{id}/publishing` returns `private_meeting_places` (null for any other
  minutes), and the note on the minutes says which applies. Choosing the value is
  described in `wiki/Module-Events.md`, "Where its minutes publish".

- **Checked twice.** The settings are checked when posting and again on every
  read of the public page, so switching public posting off, or withdrawing a
  copy, takes effect at once. Responses are `no-store`.
- **Taking it down.** `DELETE /minutes-records/{id}/public-posting` withdraws
  the public copy and leaves the library copy alone. Posting again afterwards is
  a fresh posting, not a replacement. Reopening minutes marks a standing public
  copy "being corrected" until the corrected version replaces it or it is
  withdrawn, the same rule the library copy follows.
- **Executive sessions.** Refused unless the department allows it. A library
  copy goes to a separate "Executive Session Minutes" folder visible to library
  managers only; publishing refuses outright if someone has loosened that
  folder's visibility. Posting one publicly needs all three switches, and the
  settings screen asks for confirmation before turning the last one on.
- **The hosted page.** `/public/minutes` (list) and `/public/minutes/{id}` are
  served by The Logbook itself, with no sign-in, from
  `GET /api/public/v1/minutes[/{id}]`. Like the legal pages they answer only on a
  deployment with exactly one organization (otherwise 404) and only while the
  Minutes module is enabled. 60 requests a minute per address.
- **Partial failure.** If posting the public copy fails after the library copy
  was filed, the library copy stays; publishing again repeats both and is safe
  to repeat.

### Start and end times _(2026-10-15)_

`called_to_order_at` and `adjourned_at` are recorded from the **Call to Order**
and **Adjournment** sections (keys `call_to_order` and `adjournment`), on draft
or rejected minutes, by someone with `minutes.manage`:

- **Record now** stamps the current minute in one tap; **Use scheduled time**
  (start only) takes the meeting's scheduled time; **Set a time…** and
  **Change** open a date and time picker in the department's timezone. **Clear**
  sends an explicit `null`.
- The times travel with `PUT /{id}` like any other field. The server refuses an
  end at or before the start whichever one is being changed — judged against
  the value the minutes will hold, so moving only the end is checked against the
  saved start — with a 400, and the same rule is applied on create. A naive
  timestamp is read as UTC.
- Circulating without the times is not warned about and not blocked.

### Page layout _(2026-10-15)_

The detail page opens on the minutes themselves. Motions, closed sessions,
election results, action items, attachments and approved versions are panels
(`PanelDisclosure`) that start folded with their count in the heading ("Motions
(3)"); a panel's buttons appear when it is open, and what was typed in a folded
panel is kept. The approved-versions panel unfolds itself and says "Needs
attention" when the record no longer matches the approved version, so a failed
integrity check cannot be hidden behind a fold. Attendance, the suggestions
panel and the sections stay open. A panel whose list could not be read says so
and offers **Try again**, rather than reading as empty. _(2026-12-23)_

### The Meeting Minutes page _(2026-12-23)_

The page lists every meeting the reader may see, a page at a time. Minutes
appear under their meeting. Minutes whose meeting is not in the list are linked
on their own above it, so nothing readable is reachable by search alone:
**Minutes circulated for review**, and **Minutes with no meeting in the list
below** for the rest (the meeting was deleted, there never was one, or a member
may not see it yet).

### Rich text sections _(2026-10-14)_

A section's text can be written in a rich-text editor (TipTap). The editor
offers bold, italic, underline, two heading levels, bulleted and numbered
lists, block quotes and links — the set the server stores and the PDF can print
— and nothing else (no tables, images, colors or code blocks).

- **Format marker.** A section carries `format`: `"text"` (the default, what
  every section was before the editor) or `"html"`. Nothing was converted:
  existing sections stay plain text, shown exactly as typed with `<` and `&`
  untouched, until someone edits them. Editing opens the text as paragraphs and
  saves it as `html`. The same marker is on an outline section's
  `default_content`.
- **Sanitized on write, and again on output.** `app/utils/rich_text.py` is the
  one definition of the allowed subset. The schemas clean `html` content with
  `nh3` (an allowlist sanitizer) on every write path; links keep only
  `http`, `https` and `mailto` and get `rel="noopener noreferrer"`; `script` and
  `style` lose their content too. The published Documents copy cleans it again,
  and the browser cleans it with DOMPurify before rendering. A section may hold
  up to 100,000 characters of HTML. The allowlists in
  `app/utils/rich_text.py`, `frontend/src/utils/richText.ts` and the editor's
  extension list are one decision; change them together.
- **Blank means no words.** An empty `<p></p>` does not satisfy a required
  section: the circulation check, outline merging and the PDF all measure the
  text, not the markup.
- **Approved versions.** The snapshot records `format` only for rich sections,
  so a version approved before the editor existed still verifies byte for byte.
  A rich section is hashed as stored (already cleaned).
- **Outputs.** The PDF prints headings, lists, quotes, bold, italic, underline
  and links; the published Documents copy renders the cleaned HTML; the MCP
  minutes tools return rich sections as plain text.
- **Not rich text:** members' suggestions (comment and suggested wording),
  closed-session summaries, motion text and action items stay plain text.

### Endpoints added

| Method   | Path                                      | Permission       | Description                                                                            |
| -------- | ----------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `GET`    | `/settings`                               | `minutes.manage` | Every minutes setting, as the server applies it                                        |
| `POST`   | `/{id}/approve`                           | `minutes.manage` | Adopt; optional `{adopted_on, adopting_minutes_id, as_amended, moved_by, seconded_by}` |
| `POST`   | `/{id}/suggestions/{suggestion_id}/apply` | `minutes.manage` | Apply the accepted tracked changes `{accepted: [...], note}`                           |
| `POST`   | `/{id}/recall`                            | `minutes.manage` | Circulated → draft                                                                     |
| `GET`    | `/{id}/adoption-proposal`                 | `minutes.manage` | The adoption a later meeting's passed acceptance motion implies, or null               |
| `POST`   | `/{id}/publish`                           | `minutes.manage` | File the library copy and, where allowed, the public copy; returns `public_posted`     |
| `GET`    | `/{id}/publishing`                        | `minutes.manage` | Where these minutes stand: library, public, and what the settings allow                |
| `DELETE` | `/{id}/public-posting`                    | `minutes.manage` | Take the public copy down (library copy untouched)                                     |
| `GET`    | `/{id}/suggestions`                       | `minutes.view`   | All for a manager; the caller's own otherwise                                          |
| `POST`   | `/{id}/suggestions`                       | `minutes.view`   | Suggest a change (circulated minutes only)                                             |
| `PUT`    | `/{id}/suggestions/{suggestion_id}`       | `minutes.manage` | Accept or decline, with a note                                                         |
| `GET`    | `/{id}/closed-sessions`                   | `minutes.view`   | Closed sessions                                                                        |
| `POST`   | `/{id}/closed-sessions`                   | `minutes.manage` | Record one (draft/rejected)                                                            |
| `PUT`    | `/{id}/closed-sessions/{session_id}`      | `minutes.manage` | Edit                                                                                   |
| `DELETE` | `/{id}/closed-sessions/{session_id}`      | `minutes.manage` | Remove                                                                                 |
| `POST`   | `/{id}/apply-outline`                     | `minutes.manage` | Lay an outline over a draft                                                            |
| `GET`    | `/{id}/agenda-sync`                       | `minutes.manage` | What the meeting's agenda now asks of these minutes' sections                          |
| `POST`   | `/{id}/agenda-sync`                       | `minutes.manage` | Apply the chosen agenda changes to draft minutes                                       |
| `POST`   | `/from-meeting/{meeting_id}?template_id=` | `minutes.manage` | Create minutes from a meeting, optionally from an outline                              |
| `GET`    | `/templates`, `/templates/{id}`           | `minutes.view`   | Outlines                                                                               |
| `POST`   | `/templates`                              | `minutes.manage` | Create an outline                                                                      |
| `PUT`    | `/templates/{id}`                         | `minutes.manage` | Edit an outline, or make it the default                                                |
| `DELETE` | `/templates/{id}`                         | `minutes.manage` | Delete an outline (minutes already written are unchanged)                              |

---

## Database Migrations

| Migration                                                             | Revision              | Description                                                                                                                                                       |
| --------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260212_1200_add_meeting_minutes_tables.py`                         | `add_meeting_minutes` | Creates `meeting_minutes` table                                                                                                                                   |
| `20260213_0800_add_templates_documents_dynamic_sections.py`           | `20260213_0800`       | Creates `minutes_templates`, `document_folders`, `documents` tables                                                                                               |
| `20260213_1400_add_trustee_executive_annual_meeting_types.py`         | `a7f3e2d91b04`        | Extends MeetingType ENUM with `trustee`, `executive`, `annual`                                                                                                    |
| `20261014_1719_8efc77d4c0c3_minutes_record_keeping_*.py`              | `8efc77d4c0c3`        | Attendance backfill; carry-forward columns; election results, attachments and revisions tables (idempotent; the downgrade drops them)                             |
| `20261014_1830_f2c5e55e7dda_minutes_adoption_suggestions_*.py`        | `f2c5e55e7dda`        | Adoption columns; motion ballot link; `is_addendum`; closed-session and suggestion tables (idempotent; the downgrade drops them)                                  |
| `20261015_0910_48f403b2631f_minutes_suggestions_tracked_changes.py`   | `48f403b2631f`        | Tracked-change columns on `minutes_suggestions` (idempotent; the downgrade drops them)                                                                            |
| `20261016_2141_38a57d984653_meeting_agenda_items.py`                  | `38a57d984653`        | `meetings.agenda_items` JSON column (idempotent; the downgrade drops it and the items with it)                                                                    |
| `20261016_1101_f236c56b1b49_minutes_signatures.py`                    | `f236c56b1b49`        | `minutes_signatures` table (idempotent; the downgrade drops it)                                                                                                   |
| `20261015_1652_9ce470b513ae_minutes_motions_vote_detail.py`           | `9ce470b513ae`        | `meeting_motions.votes_recused` / `threshold` / `roll_call` (idempotent; the downgrade drops them)                                                                |
| `20261015_1441_b90813f63e25_minutes_action_items_last_reminded.py`    | `b90813f63e25`        | `minutes_action_items.last_reminded_at` (idempotent; the downgrade drops it)                                                                                      |
| `20261017_2305_89723c04ae94_minutes_public_copies.py`                 | `89723c04ae94`        | `minutes_public_copies` table; `meeting_minutes.published_revision_version` / `published_at` (idempotent; the downgrade drops them)                               |
| `20261105_0532_a42466630e74_minutes_attachments_in_the_published_.py` | `a42466630e74`        | `minutes_attachments.published_at`; `meeting_action_items.reminder_emailed_on` (idempotent; each step skipped when its table is absent; the downgrade drops both) |
| `20261018_2152_751a14709cc4_minutes_section_motions.py`               | `751a14709cc4`        | `meeting_motions` status `pending`, `previous_minutes_id`, `acceptance`; merges the two heads (idempotent; the downgrade deletes pending motions)                 |
| `20261018_1723_6dc58d6997df_minutes_attendance_listing.py`            | `6dc58d6997df`        | `meeting_minutes.attendance_listing` (idempotent; the downgrade drops it)                                                                                         |
| `20261015_1126_bb60bd43bede_minutes_motions_on_sections_and_.py`      | `bb60bd43bede`        | `meeting_motions.section_key`; `meeting_minutes.adoption_moved_by` / `adoption_seconded_by` (idempotent; the downgrade drops them)                                |

### Migration Chain

```
20260212_0400 (elections attendees)
    → add_meeting_minutes (minutes table)
        → 20260213_0800 (templates, documents, dynamic sections)
            → a7f3e2d91b04 (new meeting types)
                → 20260312_0200 (rename meeting_action_items table)
                    → … → 8efc77d4c0c3 (record keeping)
                        → f2c5e55e7dda (adoption, suggestions, closed sessions)
```

---

## Troubleshooting

See [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-minutes-module-issues) for common issues including:

- Minutes sections not loading
- Cannot edit approved minutes
- Publish button not appearing
- Template not auto-selected
- System folders not appearing
- Cannot delete a folder

---

---

## Module Refactoring (2026-03-12)

The minutes module was refactored to follow the standard module conventions used by other modules in the application:

### Changes

- **Module extraction**: Pages moved from `frontend/src/pages/` to `frontend/src/modules/minutes/pages/`. `frontend/src/pages/MinutesPage.tsx` re-exports the module page for backward compatibility; there is no top-level `MinutesDetailPage.tsx`
- **Dedicated Zustand store**: `minutesStore.ts` manages loading/error states for all minutes CRUD operations, replacing ad-hoc state management in page components
- **Module API service**: `services/api.ts` provides a dedicated axios instance with auth interceptors (CSRF, `withCredentials: true`), matching the pattern used by other modules
- **TypeScript types**: All minutes-related interfaces and types extracted to `types/minutes.ts`
- **Table name migration**: `20260312_0200_rename_meeting_action_items_table.py` renames the table to match the expected SQLAlchemy model table name. Handles index recreation

### Backend Tests

- `backend/tests/test_minute_service.py` — comprehensive test suite covering:
  - Minutes CRUD (create, read, update, delete)
  - Section operations (add, remove, reorder, edit content)
  - Full-text search across titles and section content
  - Template management (create, list, delete, defaults)
  - Publish workflow (draft → submitted → approved → publish)
  - Edge cases: empty sections, duplicate keys, publish without approval, re-publish

### Edge Cases

- Existing deployments must run `alembic upgrade head` for the table rename migration
- Deep links to `/minutes/:id` work through the module's own route (`modules/minutes/routes.tsx`)
- The old `meetingsServices.ts` API methods remain functional alongside the new module API service

---

## Meeting attendance records _(2026-11-11 – 2026-11-13)_

Written up from the merged changes; the rules themselves are in
`backend/app/docs/TRAINING_WAIVERS.md` (the waiver engine both workflows share)
and `docs/UPGRADING.md`.

- **One row per member per meeting.** Migration `7b6db9dd8e4f` adds a unique
  `(meeting_id, user_id)` index on `meeting_attendees`, after deleting extra
  rows (it keeps a row carrying a waiver, else the newest, and carries
  "present" and "excused" over). The downgrade cannot restore them. Adding a
  member who is already on a meeting is refused ("already an attendee").
- **Check-in wins.** A member marked present counts as attending even when they
  also hold a waiver for that meeting. A waiver excuses only a missed meeting.
  This applies to the voting check, the attendance dashboard and the
  evaluation's business-meeting figure.
- **Secretary's grant** — `POST /meetings/{id}/attendance-waiver` reads
  `user_id` and `reason` from a JSON body. An officer who names themselves gets
  a 403, except a holder of the President's office _(owner decision,
  2026-12-26)_. _(2026-12-05, #4939, MM8-5)_ The
  reason may be medical, so reading another member's is audited:
  `GET /meetings/{id}/attendance-waivers` and
  `GET /elections/{id}/attendance/{user_id}/meetings` write
  `meeting_attendance_waivers_read` with ids only. A member's own waiver is
  not logged.
- **Declining with a request** _(2026-12-05, #4958)_ — the RSVP form at Not
  going carries the request (ticked by default); unticked, it calls
  `POST /meetings/waiver-requests/declined-without-asking` so no decline
  reminder follows, and a going or waitlisted RSVP withdraws a pending
  request (`EventService._withdraw_excuse_requests`).
- **Series and the roster** _(2026-12-05, #4973)_ — declining a series with
  the request ticked sends one request per future meeting the member may ask
  about, from `GET /meetings/waiver-requests/series-eligibility` (each
  occurrence's eligibility, oldest first, with `beyond_cap` as a warning).
  `GET /events/{id}/rsvps` carries `excuse_request_status` (`pending`,
  `approved`, `denied`, `expired`; withdrawn and voided requests are left
  out), shown beside Not going lines as **Excuse pending**, **Excused**,
  **Excuse denied** or **Excuse expired**. The reason is never included.
- **Member requests** — `/api/v1/meetings/waiver-requests` (policy, eligibility,
  `mine`, the queue, and per-request withdraw, confirm, approve, deny, override
  and respond). The router is registered ahead of `/meetings` so its paths are
  not read as a meeting id. An approved request writes the waiver onto the
  attendee row, "Excused: approved request" plus the category, never the
  member's reason, and links it by `meeting_attendees.waiver_request_id`. The
  policy screen is a page of Events settings
  (`/events/admin?tab=settings&section=attendance&page=meeting_waivers`, moved
  2026-12-26). `/minutes/attendance/waiver-settings` forwards there, or draws
  the screen itself for an officer with `meetings.manage` but not
  `events.manage`. The queue is `/meetings/waiver-requests`.
- **Waiver rules of 2026-11-23** (#4608, #4619). Cancelling or deleting the
  meeting's event voids an approved request too, and `_unapply_meeting_waiver`
  takes its row off the minutes (only a row the request wrote, by
  `waiver_request_id`). A start moved after the meeting began, or kept on the
  same local date, leaves an approved request and its row in place
  (`_correction_keeps_decision`). The expiry, moved-meeting and
  decider-question emails are mandatory (`TRAINING_RECORD_CHANGES`). Migration
  `b37218495d33` drops the redundant `idx_meeting_attendees_meeting` index.
  The member guide is `docs/training/04-events-meetings.md`.
- **Where a row came from** — migration `7d4374ffee39` adds `checked_in_at`,
  `recorded_by` (SET NULL) and `recorded_via` to `meeting_attendees`:
  `manual`, `event_check_in`, `event_rsvp`, `waiver`, `waiver_request` or
  `historical_import`
  (`AttendanceRecordedVia` in `app/models/meeting.py`). All three are NULL on
  older rows.
- **The dashboard's Voting column** — `AttendanceDashboardService` asks
  `ElectionService.voting_reason_under_rules` with the department's regular
  business meeting voter rules (`election_defaults._defaults_for_kind`), the
  gate a ballot applies, rather than reading tier benefits. The **Period**
  filter changes only the attendance columns.

## Meetings and minutes are two records _(2026-10-03)_

The **Minutes** page (`/minutes`) lists **meeting** records (`/api/v1/meetings`)
and, since 2026-10-03, each meeting's **minutes** (`/api/v1/minutes-records`)
as links beneath its card. **Record Minutes** creates a meeting; the book icon
on its card creates minutes from it (`POST …/from-meeting/{meeting_id}`) or,
when it already has some, opens the newest. On an event page, **More → Create
Meeting** creates a meeting from a business meeting event, with attendees from
its check-ins.

Found driving workflow review W51 (`docs/workflow-review/W51-minutes.md`):

| Finding                                                                     | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W51-1 (HIGH) Minutes from a meeting carried the wrong date and time         | `MinuteService.create_from_meeting` combined the meeting's date and start time with `tzinfo=timezone.utc`; both are the department's wall clock. It now reads them in the organization's scheduling timezone (`resolve_scheduling_timezone`) and converts to UTC. A meeting dated 1 Oct with no time no longer reads "September 30 at 7:00 PM"; a 7:00 PM meeting no longer reads 2:00 PM. **Existing rows are not corrected** — see W51-8                       |
| W51-2 (HIGH) The Minutes page never led back to minutes                     | `MinutesListItem` carries `meeting_id` (additive). The page loads every set of minutes the caller may see, all pages, and links them under their meeting with their state (Draft / Awaiting approval / Approved / Returned for changes). **Pending Approval** reads the minutes stats endpoint rather than the meeting records' own status, which nothing advances (it read 0 while minutes waited)                                                              |
| W51-3 The book icon wrote a second set of minutes                           | It opens the newest existing set ("Open the minutes of …"); only a meeting with none gets new minutes; double-clicks are guarded. The API still accepts a second set (e.g. from another tab)                                                                                                                                                                                                                                                                     |
| W51-4 Executive, Trustee and Annual meetings could not be recorded          | `meetings.meeting_type` is a database ENUM of five types and the dialog offered all eight minutes types, so those three were refused with a 422 the dialog explained as a missing title or date. The dialog and the type filter now offer the five; a refused create shows the server's reason. Recording a closed (executive) session as its own meeting type needs a migration on `meetings.meeting_type` and a mapping in `create_from_meeting` — **flagged** |
| W51-5 An action item's due date read a day early                            | Rendered with `formatCalendarDate` (a calendar day stored at UTC midnight was being converted to Chicago time)                                                                                                                                                                                                                                                                                                                                                   |
| W51-6 The submitter was offered Approve                                     | Replaced by the "Waiting for another officer to approve" notice; Reject stays as a withdraw                                                                                                                                                                                                                                                                                                                                                                      |
| W51-7 Meetings list                                                         | Dates read "Thu, Oct 1, 2026 at 7:00 PM" instead of `2026-10-01` / `19:00`; the create dialog is a named modal dialog; **Start Recording** stays disabled without the required date; the card's icon buttons have `aria-label`s naming the meeting and are 44px on phones                                                                                                                                                                                        |
| W51-8 (flagged) Minutes already created from meetings keep the shifted date | A backfill could recompute from `meeting_id`, but cannot tell a date a secretary corrected by hand from a shifted one — owner decision, `docs/KNOWN_LIMITATIONS.md`                                                                                                                                                                                                                                                                                              |
| W51-9 A meeting's own status badge never moved                              | **Fixed 2026-11-03.** Approving minutes now approves the meeting they record (`MinuteService._approve_linked_meeting`): same approver and moment; an already-approved meeting keeps its stamp; reopening the minutes returns the meeting to pending approval (#5568). Migration `6b81e95d4157` approves meetings whose minutes were already approved                                                                                                             |

Related, 2026-09-26: a meeting created from an event copied its date and times
from the event's UTC timestamp, so a 7 PM Eastern meeting read 11 PM and one
after 8 PM landed on the next day; it now uses the department's date and time.

**Copy pass** _(2026-09-29)_: the page reads "Record meetings, write up their
minutes, and track action items"; the first tile is **Total Meetings**; the
empty state is **No Meetings Recorded** / "Record your first meeting to start
keeping minutes."; deleting a meeting warns "Delete this meeting with its
attendees and action items? Minutes already created from it are kept."; the
detail page's status badge reads Draft / Submitted / Approved / Rejected
instead of the raw value; and an unlinked record reads "No event linked. Link
the business meeting event these minutes record."

---

**Document Version**: 1.2
**Last Updated**: 2026-10-04
**Maintainer**: Development Team
