# Error Codes

Every JSON error response from the API carries a stable, support-facing
`code` field alongside the human-readable message:

```json
{ "detail": "Could not validate credentials", "code": "LB-AUTH-002" }
```

The frontend appends the code to the message shown to the member — e.g.
_"Could not validate credentials **(Error code: LB-AUTH-002)**"_ — so a member
can quote it to IT, and IT can look it up here without needing a screenshot or
a reproduction.

An unhandled server error (`LB-SYS-001`) also carries a `reference`: the id
of the request that failed.

```json
{
  "detail": "Internal server error",
  "code": "LB-SYS-001",
  "reference": "3f2a9c1e44aa0b12"
}
```

The member sees _"Internal server error **(Error code: LB-SYS-001, reference
3f2a9c1e44aa0b12)**"_. The code says what kind of error it was; the reference
says which one. Search the backend log for it (the `Unhandled …` line names
it, and every JSON log line of that request carries it as `request_id`), or
find it on the Error Monitoring entry's context as `reference`.

Where to look codes up:

- **In the app:** Admin → Error Monitoring → _Error Code Reference_
  (searchable; any signed-in member can also fetch `GET /api/v1/errors/codes`).
- **This document.**

## How codes are structured

`LB-<CATEGORY>-<NNN>`

- **Curated codes** (`NNN` below 100) are attached explicitly at the places
  that generate the questions IT actually gets: sessions, permissions, CSRF,
  MFA, outages. They come from `backend/app/core/error_codes.py`
  (`ErrorCode` + `ERROR_CODE_CATALOG`), the single source of truth.
- **Fallback codes** (`LB-API-<HTTP status>`, e.g. `LB-API-404`) are attached
  automatically by the global exception handlers to any error that has no
  curated code, so every error is identifiable without hand-tagging hundreds
  of raise sites. The number is simply the HTTP status of the failure.

Codes are a support contract: **never repurpose a published code**. Add a new
one instead. To add a curated code: add the `ErrorCode` member and its
`ERROR_CODE_CATALOG` entry, raise `CodedHTTPException(..., error_code=...)` at
the site, and list it in this document (`backend/tests/test_error_codes.py`
fails if this document misses a curated code).

## Authentication & session (LB-AUTH)

| Code        | Meaning                                                                                                       | What to do                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| LB-AUTH-001 | Not signed in — the request carried no session cookie or token.                                               | Sign in again. If it recurs right after login, check the browser accepts cookies and the site is accessed via the expected domain.                    |
| LB-AUTH-002 | Session expired or invalid — a token was presented but rejected.                                              | Sign in again. If every user is affected at once, check whether `SECRET_KEY` was rotated (that invalidates all sessions).                             |
| LB-AUTH-003 | Account inactive.                                                                                             | An administrator can reactivate the account from the Members page.                                                                                    |
| LB-AUTH-004 | Password change required (flagged after an admin reset).                                                      | Complete the password-change prompt shown after login.                                                                                                |
| LB-AUTH-005 | MFA enrollment required by the organization; account not enrolled yet.                                        | Finish MFA setup under My Account → Security, or an admin can lift the org-wide requirement temporarily under Settings → Authentication → MFA Policy. |
| LB-AUTH-006 | Incorrect username or password at login.                                                                      | Check spelling; use password reset. Repeated failures are rate limited (see LB-SYS-003).                                                              |
| LB-AUTH-007 | Invalid MFA verification code.                                                                                | Re-enter the current code (they rotate every 30s). Persistent failures usually mean the phone's clock is skewed. An admin can reset MFA.              |
| LB-AUTH-008 | Missing CSRF token on a logged-in request.                                                                    | Reload the page and retry; sign out/in if it persists; check for cookie-stripping extensions.                                                         |
| LB-AUTH-009 | Invalid CSRF token (usually a stale tab after a newer login).                                                 | Reload the page; close duplicate tabs.                                                                                                                |
| LB-AUTH-010 | Self-registration attempted while disabled.                                                                   | An administrator creates accounts from the Members page, or enables `REGISTRATION_ENABLED`.                                                           |
| LB-AUTH-011 | MFA challenge expired (too long between password and code entry).                                             | Start the login again and enter the code promptly.                                                                                                    |
| LB-AUTH-012 | Session refreshed by another tab at the same moment (not token theft).                                        | Nothing — the app retries with the new session. A reload picks it up if one ever shows.                                                               |
| LB-AUTH-013 | Re-verification required before a sensitive action (export, security change, recovery or destructive action). | Confirm with an authenticator code (or password without MFA); the app prompts and repeats the action. API callers `POST /auth/step-up` first.         |

## Permissions (LB-PERM)

| Code        | Meaning                                                         | What to do                                                                               |
| ----------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| LB-PERM-001 | Signed in, but the member's positions/rank lack the permission. | Review the permissions on the member's positions under Administration → Role Management. |

## Validation (LB-VAL)

| Code       | Meaning                                                               | What to do                                                                                       |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| LB-VAL-001 | Submitted data rejected (missing/invalid fields); message names them. | Correct the fields. If a valid-looking form is rejected, report the exact field to the dev team. |

## Organization (LB-ORG)

| Code       | Meaning                                                               | What to do                                                                                                                     |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| LB-ORG-001 | The account references an organization record that is missing.        | Escalate to the system administrator — this is a data problem, not user error.                                                 |
| LB-ORG-002 | The department has switched this module off under Settings → Modules. | Not a permission fault. Turn the module on if it is wanted; otherwise the caller is a stale tab or bookmark and should reload. |

## System (LB-SYS)

| Code       | Meaning                                                      | What to do                                                                                                           |
| ---------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| LB-SYS-001 | Unhandled server error; traceback recorded in the error log. | Retry once; then check the Error Monitoring page for the matching server-side entry.                                 |
| LB-SYS-002 | Database temporarily unreachable (restart/failover/outage).  | Wait and retry; if persistent, check the MySQL service is running and reachable from the backend.                    |
| LB-SYS-003 | Rate limit exceeded.                                         | Wait a minute. Shared-IP stations can trip IP-based limits together — note the time and affected users if it recurs. |

## Events & check-in (LB-EVT)

| Code       | Meaning                                                                                                                                        | What to do                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| LB-EVT-001 | Kiosk/QR sign-in link doesn't match an event accepting sign-ins (deliberately identical for "doesn't exist", "wrong room", and "not enabled"). | Confirm the QR/kiosk code belongs to the room the event is held in, and that the event has guest sign-in enabled.                                |
| LB-EVT-002 | Check-in window closed — opens shortly before the event and closes when it ends.                                                               | Verify the current time against the event schedule; an event manager can record attendance manually.                                             |
| LB-EVT-003 | Event hit its per-day public sign-in ceiling (flood protection, not event capacity).                                                           | Record remaining attendees manually; raise `GUEST_CHECK_IN_DAILY_LIMIT` if a large event hits this routinely.                                    |
| LB-EVT-004 | Kiosk display code doesn't match any configured display (mistyped, or regenerated after deletion).                                             | Open Check-In QR Codes from the Locations page, get the current link and update the kiosk bookmark/QR.                                           |
| LB-EVT-005 | A member ID card was tapped at a room kiosk that doesn't accept card taps (room switch off, or the NFC ID Cards integration off).              | Turn on badge check-in for the room on Check-In QR Codes and NFC ID Cards under Administration → Integrations.                                   |
| LB-EVT-006 | A visitor the kiosk did not recognise tried to sign in at an event that adds guests to the prospective members pipeline.                       | Sign them in from the event page, or add them as an applicant first; or turn off the event's pipeline switch to let walk-ins sign themselves in. |

## File uploads (LB-UPLD)

| Code        | Meaning                                                                                                                  | What to do                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| LB-UPLD-001 | File exceeds the size limit for this upload type (limit stated in the message).                                          | Compress/resize the file, or split archives into parts.                                                                      |
| LB-UPLD-002 | File type not accepted — checked by content, so renaming the extension doesn't help.                                     | Convert to one of the listed types; re-export if the file may be corrupted.                                                  |
| LB-UPLD-003 | Server-side upload inspection temporarily unavailable; upload refused rather than unvetted.                              | Retry in a few minutes; if persistent, check backend logs for the libmagic dependency.                                       |
| LB-UPLD-004 | The file was identified as malicious by the ClamAV scan; nothing was stored and the rejection is audited.                | Get a fresh copy from the source; an admin can check the audit log (`upload_malware_detected`) for the signature.            |
| LB-UPLD-005 | Malware scanning is on but ClamAV was unreachable or timed out; upload refused rather than unscanned.                    | Retry in a few minutes; if persistent, check the `clamav` container is healthy and `CLAMAV_HOST`/`CLAMAV_PORT`.              |
| LB-UPLD-006 | The department's own bucket or Google Shared Drive was unreachable or refused the request; nothing was stored elsewhere. | Retry in a few minutes; if persistent, an administrator checks Organization Settings → Storage and runs the connection test. |

## Onboarding (LB-ONBD)

| Code        | Meaning                                                                        | What to do                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LB-ONBD-001 | First-run onboarding opened on a system that is already set up (it runs once). | Use the normal login page; settings live under Organization Settings.                                                                                                                  |
| LB-ONBD-002 | Onboarding wizard session missing/invalid/idle past 30 minutes.                | Refresh the page — a new session starts. Every step already saved carries over. |

## Messaging (LB-MSG)

| Code       | Meaning                                                                 | What to do                                                                                                         |
| ---------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| LB-MSG-001 | The delivery channel (email/SMS/push) is not configured on this server. | Configure the channel (`EMAIL_ENABLED` / `TWILIO_ENABLED` / `PUSH_ENABLED` + credentials — see .env.example.full). |

## Integrations (LB-INT)

| Code       | Meaning                                                  | What to do                                                                 |
| ---------- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| LB-INT-001 | A third-party integration has no credentials configured. | Add the integration's API credentials under Administration → Integrations. |

## Scheduling (LB-SCHED)

| Code         | Meaning                                                                              | What to do                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| LB-SCHED-001 | The member lacks the EVOC certification the shift's apparatus requires to drive it.  | Record the certification on the apparatus's Operators tab, or request a driver qualification exception (Scheduling Administration → Who Can Fill What → Driver exceptions).                                              |
| LB-SCHED-002 | In a two-way shift exchange, one member is not cleared for the seat they would take. | Exchange with a member the picker offers, or record the rank/qualification that grants the position. A duty officer can approve with the qualification override, which is recorded.                                      |
| LB-SCHED-003 | The requested seat is not one the shift names (sent as a 422).                       | Choose a seat the shift lists, or add the seat to the shift, its template or its apparatus. A department's own seats are defined under Scheduling Administration → Settings → General → Position Names.                  |
| LB-SCHED-004 | No rank, certification, training program or open position grants this custom seat.   | Grant the seat (a rank, a certification mapped under Position Names, or open positions), or have a scheduling manager assign with the officer override, which is audited.                                                |
| LB-SCHED-005 | The member does not currently meet a requirement the department set for this seat.   | Seat a member who meets it, or have a scheduling manager assign with the officer override and a reason, which is audited. The seats are marked under Scheduling Administration → Settings → General → Medical clearance. |

`LB-SCHED-001` is a safety block, not a permissions problem — it applies to
officer assignment and member self-signup alike. Departments that want it
advisory rather than blocking can turn off **Enforce EVOC for drivers** in
Scheduling → Settings → General.

## Documents (LB-DOC)

| Code       | Meaning                                                                                                 | What to do                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LB-DOC-001 | A folder's access settings would admit no active member except full administrators (nothing was saved). | Choose a permission or position members hold, or loosen a folder above it. If it is meant for administrators only, confirm when asked.                                           |
| LB-DOC-002 | A stored file was found but could not be decrypted: its key is not configured, or the file is damaged.  | Check whether `ENCRYPTION_KEY` or `ENCRYPTION_SALT` was changed. If other files open, restore the one file from a backup or upload it again. The backend log names the document. |

## Finance (LB-FIN)

| Code       | Meaning                                                                                                                   | What to do                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| LB-FIN-001 | A QuickBooks export would resend payments from a file confirmed as imported into QuickBooks, which would post them twice. | Leave out payments already sent. If the earlier entries were deleted in QuickBooks, confirm when the QuickBooks Export screen asks. |

## Automatic fallback (LB-API-\<status\>)

Any error without a curated code gets `LB-API-<HTTP status>`:

| Code       | Meaning                                                                   |
| ---------- | ------------------------------------------------------------------------- |
| LB-API-400 | Request rejected as invalid; the message explains why.                    |
| LB-API-401 | Authentication required.                                                  |
| LB-API-403 | Access denied for this action.                                            |
| LB-API-404 | Record not found (deleted, or not visible to this member's organization). |
| LB-API-409 | Conflict with the record's current state (already exists / already done). |
| LB-API-422 | Request body failed validation.                                           |
| LB-API-429 | Too many requests.                                                        |
| LB-API-500 | Server error while handling the request.                                  |
| LB-API-502 | Reverse proxy could not reach the backend (backend down or restarting).   |
| LB-API-503 | Server or a dependency temporarily unavailable.                           |

Other statuses follow the same pattern (`LB-API-410`, `LB-API-507`, …).

## For developers

- Raise `CodedHTTPException` (from `app.core.error_codes`) with an
  `error_code=` wherever a condition deserves a curated code; plain
  `HTTPException` continues to work and gets the fallback code.
- In the **service layer**, raise `CodedValueError(message, error_code=...)`
  instead of a bare `ValueError` when the condition deserves a curated code —
  `handle_service_errors()` carries the code onto the 400/403 response.
  `ensure_found(...)` also accepts an optional `error_code=`.
- The `code` reaches the frontend on `AppError.code`
  (`utils/errorHandling.ts`); `getErrorMessage()` appends it to displayed
  messages automatically.
- Client-side error reports attach the code to the Error Monitoring row
  (`context.error_code`), so a member's quoted code can be matched to the
  logged failure.
