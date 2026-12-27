# ADV-03 — Data Leaks, Storage and People on the Inside (2026-12-27)

A one-off review outside the feature rotation, like ADV-01 and ADV-02. The
owner asked four questions, and the application was read once for each:

- where can data leak, or sit unprotected at rest;
- what could a malicious person do: an outsider, a member, an officer;
- what could a careless member do;
- where could a script be injected.

Every finding below was traced in the code before it was accepted, and every
fix ships with a test seen to fail without it. The rotation's `PROGRESS.md` is
not edited by this pass.

## Findings

| ID      | Persona      | Severity | Finding                                                                                                                               | Status   |
| ------- | ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| ADV3-1  | Officer      | Med–High | An officer who can schedule email could queue a genuine password-reset, welcome or ballot email carrying a link they supplied         | Fixed    |
| ADV3-2  | Officer      | High     | An officer with settings access could point outgoing mail at their own server and read the IT Manager's password-reset link           | Fixed    |
| ADV3-3  | Backup thief | Medium   | The link that approves a purchase, expense or check request without a sign-in was stored in plain text                                | Fixed    |
| ADV3-4  | Backup thief | Medium   | Performance evaluations (answers, figures, signature comments, amendment and deletion reasons) were stored in plain text              | Fixed    |
| ADV3-5  | Backup thief | Medium   | Why a member left or was dropped, notes on members and applicants, interview notes and trainee comments were stored in plain text     | Fixed    |
| ADV3-6  | Backup thief | Low      | A member's calendar feed address and an event's guest sign-in link were stored in plain text                                          | Fixed    |
| ADV3-7  | Log reader   | Low      | A failed ballot send wrote the voter's email address to the server log                                                                | Fixed    |
| ADV3-10 | Officer      | Low      | A script address could be saved as an equipment checklist's reference picture; the content security policy already stopped it running | Fixed    |
| ADV3-8  | Backup thief | Low      | `scheduled_emails.context` is plain text                                                                                              | Accepted |
| ADV3-9  | Backup thief | Info     | `training_approvals.approval_token` is plain text                                                                                     | Accepted |

"Backup thief" is anyone holding a copy of the database without the encryption
key: a lost backup drive, a shared dump, a stolen disk.

## Fixes

- **ADV3-1**: `NEVER_SCHEDULED_TYPES` covers every email that carries a
  credential or a private link. Scheduling one is refused, one already queued is
  cancelled, values a template inserts as HTML are refused, and
  `scheduled_email_created` is audited. Tests:
  `tests/test_scheduled_email_never_scheduled_guard.py`.
- **ADV3-2**: Changing the mail server or sending account needs
  `system.manage_mail_server`, held by no seeded position (owner decision,
  2026-12-27). An account with a second sign-in step was never exposed. Tests:
  `tests/test_mail_server_change_permission.py`.
- **ADV3-3, ADV3-6**: The token is AES-256-GCM ciphertext and is looked up only
  by its SHA-256, as the applicant status token has been since PP-6. Links
  already handed out keep working. Migration `e839afc3b079`.
- **ADV3-4, ADV3-5**: 17 columns moved to `EncryptedText` / `EncryptedJSON` and
  into both key-rotation scripts. The one query that compared such a column
  (undoing a historical import) now compares in Python. Migration
  `87d438b7c5da`. Tests for both migrations, with rows present:
  `tests/test_encrypt_tokens_and_notes_migrations.py` and
  `tests/test_link_tokens_and_notes_at_rest.py`.
- **ADV3-7**: The log line carries the member's id and the error type.
- **ADV3-10**: `validate_picture_url` accepts only a web address or a path within
  the app. Tests: `tests/test_picture_url_schemes.py`.

## Accepted

- **ADV3-8**: The schedule form always sends an empty context, and the types
  that would carry a credential or a person's details cannot be scheduled.
- **ADV3-9**: That link only opens for a signed-in member who may approve the
  session, so the token alone gives nothing.
- **Backups taken before the upgrade** hold the old plain text. Replace them
  once the new release is running.

## Checked and clean

- **Script injection.** Every place that draws HTML sanitizes it, email previews
  are sandboxed, and the content security policy allows only the app's own
  scripts. Text placed in emails, PDFs and the public website is escaped; the
  three unescaped uses on the website are sanitized first. Exported
  spreadsheets neutralize formulas. No shell, `eval` or unsafe deserialization.
- **Storage.** Contact details, dates of birth, medical records, uploads, second
  sign-in secrets and outside service credentials are encrypted; passwords,
  sessions, reset links, ballots and service keys are hashed. Backups are
  encrypted when a key is set, and the app says so when it is not. Redis holds
  only short-lived names and hours, and sealed secrets.
- **Browser.** No tokens in local storage. Saved drafts are kept per member and
  removed at sign-out, session expiry or a change of member.
- **Outsiders.** Public pages are rate-limited and off by default. Webhooks check
  the signature, age and repeats. Links fetched by the server cannot reach the
  internal network.
- **Members.** The roughly 90 routes added since 2026-11-14 that need only a
  sign-in each check ownership or permission.
- **Officers.** Sign-in and file storage settings ask for the password again,
  and reports sent outside the department are audited.
