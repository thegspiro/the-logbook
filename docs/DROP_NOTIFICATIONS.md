# Drop Notifications & Email Template Configuration

**Version**: 1.0
**Last Updated**: 2026-12-23
**Module**: Member Management / Email Templates

---

## Overview

When a member's status changes to `dropped_voluntary` or `dropped_involuntary`, the system can send a formal property return notification. This document covers how to configure:

- **Who receives the notification** (the member, CC'd leadership, personal email)
- **What the message says** (editable email template with variable substitution)
- **How recipients are determined** (role-based CC, static CC list, personal email toggle)

The recipients are stored in the organization's settings and are changed through
the API: no screen edits them yet. The wording is an email template with its own
screen.

---

## Quick Start

1. Go to **Communications → Email Templates** and customize the **Member Dropped** template
2. If the default recipients do not suit, set `member_drop_notifications` through the API (below)
3. Change the member's status to one of the two dropped statuses. The email goes out unless the request sets `send_property_return_email` to `false`

---

## Organization Settings

Drop notification behavior is controlled by the `member_drop_notifications` key in your organization settings JSON. Update it via:

```
PATCH /api/v1/organization/settings
```

### Configuration Fields

| Field                    | Type       | Default                                    | Description                                                                                             |
| ------------------------ | ---------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `cc_roles`               | `string[]` | `["quartermaster", "fire_chief", "chief"]` | Position slugs whose holders are copied on every drop notification                                      |
| `cc_emails`              | `string[]` | `[]`                                       | Additional static email addresses always CC'd (e.g., a shared HR mailbox)                               |
| `include_personal_email` | `boolean`  | `true`                                     | Also send the notification to the member's `personal_email` if one is on file                           |
| `use_custom_template`    | `boolean`  | `false`                                    | Stored but has no effect: the department's **Member Dropped** template is always used when there is one |

### Example: Update Drop Notification Settings

```json
PATCH /api/v1/organization/settings
{
  "member_drop_notifications": {
    "cc_roles": ["quartermaster", "fire_chief", "secretary"],
    "cc_emails": ["hr@example.com", "records@example.com"],
    "include_personal_email": true
  }
}
```

### How CC Recipients Are Resolved

When a drop notification is sent, the system:

1. Loads `cc_roles` from organization settings (default: `["quartermaster", "fire_chief", "chief"]`)
2. Finds every current member (Active or Probationary) who holds any of those positions
3. Collects their email addresses (excluding the dropped member themselves)
4. Merges in any addresses from the `cc_emails` static list
5. Passes the combined list as the `Cc` header on the outbound email

CC recipients can see each other in the email headers. If you need invisible recipients, the system also supports BCC at the API level.

### Permissions Required

| Action                       | Required Permission                                                    |
| ---------------------------- | ---------------------------------------------------------------------- |
| Read organization settings   | Any authenticated user                                                 |
| Update organization settings | `settings.manage_contact_visibility` or `organization.update_settings` |
| Manage email templates       | `settings.manage_email_templates` or `organization.edit_settings`      |

---

## Personal Email

### What It Is

Each member's record has an optional `personal_email` field, separate from the primary `email` (which is typically the department/organization email). This allows the department to reach a separated member at their personal address after their department email is deactivated.

### Setting a Member's Personal Email

Fill in **Personal Email** on the member's edit page before changing the status, or
use the API:

```json
PATCH /api/v1/users/{user_id}
{
  "personal_email": "jane.doe.personal@gmail.com"
}
```

### Behavior During Drop

When `include_personal_email` is `true` (the default) and the member has a `personal_email` on file:

- The notification is sent to **both** the primary `email` and the `personal_email`
- Both addresses appear in the `To` field
- CC recipients are the same for both

When `include_personal_email` is `false` or no personal email is on file:

- The notification is sent only to the primary `email`

### Database

| Column           | Table   | Type           | Nullable | Migration       |
| ---------------- | ------- | -------------- | -------- | --------------- |
| `personal_email` | `users` | `VARCHAR(255)` | Yes      | `20260214_0800` |

---

## Email Template Management

### Default Template

A default **Member Dropped** email template is automatically created for every organization. It includes:

- A formal property return notice in the standard email shell: a red **Property
  return** tab with "Due {{return_deadline}}", and the return deadline and total
  assessed value in the summary card
- Item count and the list of outstanding items
- Reason for separation and effective date
- Officer name and title, and the closing line that a copy has been placed in
  the member file

> **Reset to the new design on upgrade** _(2026-09-27)_. Migration
> `15c5bc7700aa` reset every stored template of a shipped type, **including a
> Member Dropped template your department edited**, to the solid-tab design.
> The previous subject, bodies, stylesheet, footer and colour were copied to
> `email_template_backups` first; open the template on **Email Templates** and
> use **Previous version (before the redesign)** → **Load this wording** to
> bring your wording back into the new design, then **Save**. Per-template CSS
> is no longer honoured. When no stored template exists, the code fallback now
> renders through the same default (`EmailTemplateService.render_default`) and
> escapes member-controlled text it previously left raw. See
> [UPGRADING.md](./UPGRADING.md#every-email-template-is-reset-to-the-new-design-2026-09-27).

> **Always sent** _(2026-09-28)_. In the member email policy this notice and
> the property-return reminders are the required kind **Leaving the
> department** (`EmailKind.DEPARTURE_NOTICES`), so a member's **Email
> Notifications** switch does not stop them.

### Editing the Template

Use **Communications → Email Templates** (`settings.manage`) or the API:

```
GET  /api/v1/email-templates              — List all templates
GET  /api/v1/email-templates/{id}         — Get a specific template
PUT  /api/v1/email-templates/{id}         — Update template content
POST /api/v1/email-templates/{id}/preview — Preview with sample data
```

### Template Variables

The `MEMBER_DROPPED` template type declares these variables, all using `{{variable_name}}` syntax. Every `{{organization_*}}` variable and the officer signature variables are available as well, as in any template:

| Variable                 | Description                                | Example Value                                 |
| ------------------------ | ------------------------------------------ | --------------------------------------------- |
| `{{member_name}}`        | Full name of the dropped member            | Jane Doe                                      |
| `{{organization_name}}`  | Organization/department name               | Springfield Fire Department                   |
| `{{drop_type_display}}`  | Type of separation                         | Dropped - Voluntary                           |
| `{{reason}}`             | Reason provided by leadership              | Relocated out of district                     |
| `{{effective_date}}`     | Date the drop takes effect                 | February 14, 2026                             |
| `{{return_deadline}}`    | Deadline to return all property            | February 28, 2026                             |
| `{{item_count}}`         | Number of outstanding items                | 5                                             |
| `{{total_value}}`        | Total dollar value of outstanding items    | 2,340.00                                      |
| `{{items_list_html}}`    | HTML table of the outstanding items        | (name, serial #, asset tag, condition, value) |
| `{{items_list_text}}`    | Plain-text list of the outstanding items   | (same, for the text body)                     |
| `{{performed_by_name}}`  | Name of the officer who performed the drop | Chief John Smith                              |
| `{{performed_by_title}}` | Title/rank of the officer                  | Chief                                         |

### Attachments

Templates with `allow_attachments: true` (the default for MEMBER_DROPPED) can have file attachments:

```
POST   /api/v1/email-templates/{id}/attachments          — Upload attachment
DELETE /api/v1/email-templates/{id}/attachments/{att_id}  — Remove attachment
```

**Allowed file types**: .pdf, .doc, .docx, .xls, .xlsx, .ppt, .pptx, .txt, .csv, .png, .jpg, .jpeg, .gif, .bmp, .svg, .heic, .heif, .zip, .ics
**Max file size**: 10 MB

They go out with every property-return email sent while the template allows
attachments, under the name they were uploaded with, except that a HEIC photo
is converted to a JPEG on upload and goes out with its extension changed to
`.jpg` (`IMG_1234.HEIC` goes out as `IMG_1234.jpg`). Until 2026-10-28 the
sender ignored them, so a department that uploaded a return form before then
was mailing the email without it.

---

## CC/BCC Support (EmailService)

The `EmailService.send_email()` method supports CC and BCC for all outbound emails, not just drop notifications:

| Parameter    | Type                  | Description                                    |
| ------------ | --------------------- | ---------------------------------------------- |
| `to_emails`  | `List[str]`           | Primary recipients                             |
| `cc_emails`  | `Optional[List[str]]` | CC recipients (visible in headers)             |
| `bcc_emails` | `Optional[List[str]]` | BCC recipients (invisible to other recipients) |

CC addresses are included in the `Cc` header of the email. BCC addresses receive the email but do not appear in any header.

---

## Notification Flow

When `PATCH /api/v1/users/{user_id}/status` sets a dropped status:

```
1. Member status updated to dropped_voluntary / dropped_involuntary
2. Property return report generated and saved to the Documents module
3. A departure clearance is opened for the member's outstanding items
4. Unless send_property_return_email is false:
   a. cc_roles → current members holding those positions → their emails
   b. cc_emails → added to the Cc list
   c. include_personal_email → the member's personal_email added to To
5. The email is sent in the background from the Member Dropped template
```

---

`return_deadline_days` (1 to 90, default 14) sets the deadline. If the **Member
Dropped** template is switched off, no email is sent; the report is still in
Documents. `email_sent: true` in the response means the email was queued, not
that it was delivered.

## Troubleshooting

### CC Recipients Not Receiving Email

| Check                             | How                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------- |
| CC roles configured?              | `GET /api/v1/organization/settings` — check `member_drop_notifications.cc_roles` |
| Does anyone hold those positions? | Check positions on the member's profile                                          |
| Users have email addresses?       | Check member profiles for populated email field                                  |
| Email service enabled?            | `organization.settings.email_service.enabled` must be `true`                     |

### Personal Email Not Included

| Check                   | How                                                               |
| ----------------------- | ----------------------------------------------------------------- |
| Personal email on file? | Check member profile for `personal_email` field                   |
| Setting enabled?        | `member_drop_notifications.include_personal_email` must be `true` |

### Template Not Rendering Variables

| Check                | How                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Correct syntax?      | Variables must use double curly braces: `{{variable_name}}`                                         |
| Valid variable name? | Only the variables listed above, plus the `{{organization_*}}` and officer variables, are supported |
| Template active?     | Check `is_active` field on the template                                                             |

### Email Not Sending At All

| Check                   | How                                                            |
| ----------------------- | -------------------------------------------------------------- |
| Email enabled globally? | Check `EMAIL_ENABLED` environment variable                     |
| Org email enabled?      | `organization.settings.email_service.enabled`                  |
| Email configured?       | Run the test under **Organization Settings → Email**           |
| Check logs              | `docker logs the-logbook-backend-1 --tail 100` for SMTP errors |

---

## Related Documentation

- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Drop notification troubleshooting entries
- [CHANGELOG.md](../CHANGELOG.md) — Feature changelog
- [COMMUNICATIONS_MODULE.md](./COMMUNICATIONS_MODULE.md#member-email-policy-2026-09-28) — Member email policy (which emails members can turn off)
- [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md) — Training module (separate notification system)

---

**Maintained by**: Development Team
**Migration**: `20260214_0800` (adds `personal_email` column to users table)
