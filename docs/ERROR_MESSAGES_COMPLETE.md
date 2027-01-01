# The Logbook - Error Messages and What to Do

What the common error messages mean and how to fix the cause. Messages are
listed as they appear on the screen. For the code in brackets after a message,
such as _(Error code: LB-AUTH-002)_, see [ERROR_CODES.md](./ERROR_CODES.md).
Problems that show no message are in [TROUBLESHOOTING.md](./TROUBLESHOOTING.md).

## Table of Contents

1. [Any Screen](#any-screen)
2. [Signing In and Sessions](#signing-in-and-sessions)
3. [Passwords](#passwords)
4. [Accounts](#accounts)
5. [Email Settings](#email-settings)
6. [Setup Wizard](#setup-wizard)
7. [Logo Uploads](#logo-uploads)
8. [Inventory](#inventory)
9. [Reports](#reports)
10. [Writing an Error Message](#writing-an-error-message)

---

## Any Screen

Most screens build their messages from the same few sentences, filled in with
what was being loaded or done. The wording tells you where to look.

| Message                                                                                                                 | What it means                                            | What to do                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Could not load … . Check your connection and refresh the page.` / `Could not … . Check your connection and try again.` | The request got no answer                                | Check the network, then that the backend is running. A certificate or CORS problem looks the same: check `ALLOWED_ORIGINS` |
| `You do not have permission to see … .` / `You do not have permission to … .`                                           | The member's positions and rank do not grant this action | An administrator reviews the positions under **Administration → Role Management**                                          |
| `… the server hit a problem on its end.`                                                                                | The server failed. This is not something the member did  | Try again. If it continues, look up the entry under **Error Monitor** and the reference shown with the message             |
| `… not found`                                                                                                           | The record was deleted, or the member may not see it     | Refresh the list. A link saved some time ago may point at a deleted record                                                 |
| A message about one field, shown under it                                                                               | The value was refused                                    | Correct the field. The form keeps everything else that was typed                                                           |
| `… module is not enabled for this organization`                                                                         | The department switched the module off                   | Turn it on under **Organization Settings → Modules**, or reload a page left open from before                               |

An error notice stays on the screen until it is closed. Other notices close by
themselves after a few seconds.

---

## Signing In and Sessions

| Message                                                                                            | What it means                                                                                                           | What to do                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Incorrect username or password`                                                                   | The details did not match. A **locked** account gets the same message unless `ACCOUNT_LOCKOUT_REVEAL` is on             | Check the spelling, then use **Forgot password**. An account locks after 5 failures in a row (`MAX_LOGIN_ATTEMPTS`), wrong two-factor codes included, for 15 minutes (`ACCOUNT_LOCKOUT_DURATION_MINUTES`). A reset clears the lock |
| `Your membership is suspended, so you cannot sign in. Contact your department with any questions.` | The member is suspended, and the department does not let suspended members sign in. Shown only after the right password | An administrator checks the member's status                                                                                                                                                                                        |
| `Your membership has ended, so you cannot sign in. Contact your department with any questions.`    | The member was dropped or archived                                                                                      | An administrator brings them back if that was a mistake                                                                                                                                                                            |
| `This account is closed. Contact your department.`                                                 | The member is recorded as deceased                                                                                      | An administrator selects **Undo it** on the profile if that was a mistake                                                                                                                                                          |
| `That card and PIN did not match. After five wrong PINs a card stops working here. …`              | At a shared station, the card was not accepted, the PIN was wrong, or the PIN is off. All of them read the same         | Sign in with a phone, then check **Station PIN** under **My Account → Security**                                                                                                                                                   |
| `Your PIN is right, but you need to … first.`                                                      | The account needs a new password or two-factor authentication before a card can open a station                          | Do it on the member's own phone or computer                                                                                                                                                                                        |
| `You were signed out after a period of inactivity. Sign in again.`                                 | Nothing was clicked or typed for the session timeout. A warning appears 60 seconds before                               | Sign in again. Saved work is kept                                                                                                                                                                                                  |
| `Your session has expired. Please log in again.`                                                   | The session ended or was signed out elsewhere                                                                           | Sign in again                                                                                                                                                                                                                      |
| `Unable to end your session. Please close your browser and log in again.`                          | The server could not end the session                                                                                    | Close the browser. The session ends by itself when it times out                                                                                                                                                                    |
| `Unable to process logout. Please clear your browser data and log in again.`                       | The request to sign out was malformed                                                                                   | Clear the site's data in the browser                                                                                                                                                                                               |

See [Account Lockout](./TROUBLESHOOTING.md#account-lockout) for finding and
clearing a lock.

---

## Passwords

A refused password lists everything wrong with it at once:
`Password requirements not met (3 issues): …`.

| Message                                                                              | What to do                                           |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `Password must be at least 12 characters long`                                       | Use 12 or more. The minimum is `PASSWORD_MIN_LENGTH` |
| `Password must be no more than 128 characters long`                                  | Shorten it                                           |
| `Password must contain at least one uppercase letter`                                | Add a capital letter                                 |
| `Password must contain at least one lowercase letter`                                | Add a small letter                                   |
| `Password must contain at least one number`                                          | Add a digit                                          |
| `Password must contain at least one special character`                               | Add a symbol such as `!` or `#`                      |
| `Password cannot contain sequential characters (e.g., '123', 'abc')`                 | Break up the run                                     |
| `Password cannot contain 3 or more repeated characters`                              | Break up the repeat                                  |
| `Password cannot contain keyboard patterns`                                          | Avoid runs of neighboring keys such as `qwerty`      |
| `Password is too common. Please choose a stronger password`                          | Combine unrelated words with numbers and symbols     |
| `Current password is incorrect. Please verify your existing password and try again.` | Type the password you signed in with                 |

### Reset links

| Message                                                                               | What it means                                                                     | What to do                                      |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------- |
| `This password reset link is invalid or has expired. …`                               | The link is unknown or older than 30 minutes                                      | Request a new one from the sign-in page         |
| `This password reset link is invalid or has already been used. …`                     | A link works once                                                                 | Request a new one                               |
| `This link is incomplete. Open the full link from your email, or request a new one.`  | The address was cut off, often by an email program                                | Copy the whole link                             |
| **Too Many Attempts**: `This connection has made too many password-reset attempts. …` | Requesting a link is limited to 3 in 5 minutes; opening and submitting one, to 10 | Wait the time shown. An unused link still works |
| **No Reset Link Was Sent**: `Password reset emails are turned off …`                  | The department's email is off                                                     | Ask an administrator to reset your password     |

---

## Accounts

| Message                                                                                                | What it means                   | What to do                                                       |
| ------------------------------------------------------------------------------------------------------ | ------------------------------- | ---------------------------------------------------------------- |
| `Username already exists`                                                                              | Another member has it           | Choose another                                                   |
| `This username belongs to a deactivated member record. Choose another.`                                | It is held by a former record   | Choose another                                                   |
| `Email already exists`                                                                                 | Another member has this address | Use a different address, or find the existing member             |
| `An archived member with this email already exists: …`                                                 | The person was a member before  | Reactivate the archived member instead of adding a second record |
| `This email address belongs to a deactivated member record, so it cannot be used for a new account. …` | It is held by a former record   | Use a different address                                          |

---

## Email Settings

**Test Connection** in the setup wizard and under **Settings → Email** reports
these.

### Before connecting

| Message                                                                                            | What to do                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Enter the From email address` / `Enter a valid email address`                                     | Enter the address mail is sent from                                                                                                    |
| `Enter the SMTP server address` / `Enter the SMTP port` / `Enter a valid port number (1-65535)`    | Use 587 with STARTTLS or 465 with SSL/TLS. Your provider lists the server name                                                         |
| `Enter the password for this username, or clear the username if the server needs no sign-in`       | A username needs a password. A relay that accepts mail without signing in needs neither                                                |
| `Enter your Google App Password` / `Gmail App Password is required`                                | Turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords. The account's normal password does not work         |
| `Enter your Microsoft 365 App Password`                                                            | Turn on Authenticated SMTP for the mailbox, then create an App Password. Microsoft is retiring this method: prefer an app registration |
| `Enter your Microsoft 365 directory (tenant) ID` / `… application (client) ID` / `… client secret` | Copy them from the app registration in Entra ID                                                                                        |
| `Missing required Cloudflare fields: …`                                                            | Fill in the fields named                                                                                                               |

### From the mail server

| Message                                                                           | What it means                                              | What to do                                                                                                                                                                     |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SMTP authentication failed. …`                                                   | The username or password was refused                       | Use an App Password for Gmail or Outlook. Some servers want the full address as the username. Changing a Google account's password cancels its App Passwords: create a new one |
| `Authentication method not supported. …`                                          | The server only accepts sign-in on an encrypted connection | Choose STARTTLS or SSL/TLS                                                                                                                                                     |
| `Cannot connect to mail server at …` / `Connection error: Unable to connect to …` | Nothing answered at that address and port                  | Check both. A firewall or hosting provider may block outgoing mail ports                                                                                                       |
| `Connection to … timed out. …`                                                    | The server did not answer in time                          | Check the address, and that the port is not blocked                                                                                                                            |
| `Server address '…' could not be found. Check for typos in the hostname.`         | The name does not exist                                    | Correct the name                                                                                                                                                               |
| `SSL/TLS version mismatch. …` / `SSL handshake failed. …`                         | The encryption does not match the port                     | STARTTLS on 587, SSL/TLS on 465                                                                                                                                                |
| `SSL certificate error. …`                                                        | The mail server's certificate is invalid or expired        | Use the server's real name rather than an IP address, or have its certificate renewed                                                                                          |

### Microsoft 365 app registration

| Message                                                                | What to do                                                                          |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `Microsoft 365 OAuth needs the … from your Entra ID app registration.` | Enter what is named                                                                 |
| `Entra ID issued an access token but Exchange Online refused it. …`    | Give the application SendAs permission on the mailbox, and turn on SMTP AUTH for it |

### Gmail service account

**Test Connection** asks Google for permission to send as the From address and
sends nothing. The same messages appear when saving a key that cannot be used.

| Message (starts with)                                                                                | Cause                                                                             | Fix                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `A Google service account key is required`                                                           | Method is service account and no key was uploaded                                 | Upload the JSON key downloaded from Google Cloud                                                                                                                  |
| `The service account key is not valid JSON` / `must be a service account key` / `is missing …`       | The file is not a service-account key                                             | Download a new **JSON** key for the service account (not an OAuth client file)                                                                                    |
| `Google refused delegation for this service account`                                                 | The client ID is not authorized for `gmail.send`                                  | Google Admin console > Security > API controls > Domain-wide delegation: add the client ID named in the message with `https://www.googleapis.com/auth/gmail.send` |
| `Google refused the key or the sending account`                                                      | The From address is not an active user in the domain, or the key was deleted      | Use an active Workspace user as the From address; create a new key if it was deleted                                                                              |
| `Could not reach Google to obtain an access token`                                                   | No outbound HTTPS to `oauth2.googleapis.com`                                      | Allow outbound HTTPS to `oauth2.googleapis.com` and `gmail.googleapis.com`                                                                                        |
| `The saved service account key could not be read`                                                    | The stored key cannot be decrypted (for example after `ENCRYPTION_KEY` changed)   | Upload the key again                                                                                                                                              |
| `Only the IT Manager can change the mail server or account that sends the department's email` (403)  | The caller has `settings.manage` but not `system.manage_mail_server` (2026-12-27) | Ask the IT Manager, or add that permission to the position                                                                                                        |
| `Only an organization administrator can set up or change Gmail sending with a service account` (403) | The caller has `settings.manage` but not `admin.access`                           | Ask a Fire Chief, President or IT Manager, or anyone holding `admin.access`                                                                                       |

---

## Setup Wizard

| Message                                                                                                       | What it means                                          | What to do                                                                |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------- |
| `Fix 2 errors: …` (one line for each)                                                                         | Fields on the Organization step are missing or wrong   | Correct each one listed                                                   |
| `Enter a valid ZIP code (e.g., 12345 or 12345-6789)`                                                          | Not five digits, or ZIP+4                              | Correct it                                                                |
| `Enter a phone number with 10 to 15 digits`                                                                   | Too few or too many digits                             | Include the area code                                                     |
| `Enter your FDID, or choose a different identifier` / `Enter your State ID, or choose a different identifier` | That kind of identifier is chosen and its box is empty | Fill it in, or choose another kind                                        |
| `Session ID required. Please start onboarding first.` / `Invalid session. Please restart onboarding.`         | The wizard's session is missing or was not recognized  | Reload the page. Allow cookies for the site                               |
| `CSRF validation failed. Please refresh and try again.`                                                       | The page is out of date                                | Reload the page                                                           |
| `Cannot connect to server. Check your internet connection and try again.`                                     | The request got no answer                              | Check that the backend is running                                         |
| `Request timed out. The server took too long to respond. Try again.`                                          | The backend is slow, often still starting              | Wait a minute and try again                                               |
| `Connection blocked by security policy. Ask whoever installed The Logbook to check its allowed origins.`      | The address in the browser is not in `ALLOWED_ORIGINS` | Add it, for example `http://192.168.1.100:3000`, then restart the backend |

### Onboarding Session

#### 69. Onboarding Session Expired

**Message**: `"Your onboarding session has expired due to inactivity (30-minute limit). Please refresh the page to start a new session. Your previously saved progress will be retained."`

**Quality**: ✅ **GOOD** - Shows the time limit and the way back. The reassurance
is true since 2026-12-22 (ONB2-11): every step already saved reaches the new
session.

**Current Behavior**:

- Location: `backend/app/api/v1/onboarding.py:432`
- Triggered when: Onboarding session exceeds 30-minute inactivity window

---

#### Out of order

| Message                                                                                                                           | What to do                                   |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `Organization must be created before adding an admin user. Please complete the organization setup step first.`                    | Go back and finish the Organization step     |
| `Organization not found. The organization setup may not have completed. Please go back and complete the organization setup step.` | Go back and save the Organization step again |

#### The backend will not start

`ENCRYPTION_SALT must be set in production. …` in the backend log means the
variable is missing. Generate one with
`python3 -c "import secrets; print(secrets.token_hex(16))"` and set it before
anything is saved: changing it later makes encrypted data unreadable.

---

## Logo Uploads

Logo messages name the limit that was missed: PNG or JPEG only, up to 5 MB, and
between 16 and 4096 pixels on each side. Each is described in
[ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md).

---

## Inventory

| Message                                                                                                 | What it means                                                                  | What to do                                                                                 |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `Item not found`                                                                                        | The item was deleted, or the scanned code matches nothing                      | Check the code. Search by name if the label is damaged                                     |
| `Item is not available (status: …)` / `Item is not available for checkout (status: …)`                  | Somebody holds it, or it is in maintenance, lost or retired                    | Return or unassign it first, or change its status                                          |
| `Item is not assigned to the expected user`                                                             | It changed hands while the page was open                                       | Refresh and try again                                                                      |
| `Item is not assigned to, checked out by, or issued to this member`                                     | The scanned item is not one this member holds                                  | Check whose it is on the item's page                                                       |
| `Insufficient stock: 2 available, 5 requested`                                                          | Fewer are on the shelf than were asked for                                     | Issue fewer, or correct the count                                                          |
| `Pool items are issued from stock, not checked out or assigned whole. …`                                | The item is tracked by count                                                   | Issue a quantity instead                                                                   |
| `Pool item quantity cannot be negative`                                                                 | A count below zero was entered                                                 | Enter 0 or more                                                                            |
| `Barcode '…' is already in use by another item in this organization` (also asset tag and serial number) | Another item, possibly a retired one, has it                                   | Change one of them. Retired items keep their codes                                         |
| `This receipt has already been recorded`                                                                | The same delivery was submitted twice                                          | Nothing. The first one counted                                                             |
| `Select at least one size.`                                                                             | Creating one item for each size with no size chosen                            | Choose the sizes                                                                           |
| `Row 4: Quantity cannot be negative: '-3'` / `Purchase price cannot be negative: …` (CSV import)        | That row was skipped. The rest of the file imported                            | Correct the value and import that row again                                                |
| `Row 4: Category '…' not found — item imported without category` (CSV import)                           | The item was imported                                                          | Set its category on the item                                                               |
| **No item found for this NFC tag**                                                                      | The tag is not linked to an active item, or its item is marked lost or retired | Link it again, or **Mark found** (see [Inventory NFC Tags](../wiki/Inventory-NFC-Tags.md)) |
| `This does not look like one of this department’s equipment tags.`                                      | The code on the tag is not one The Logbook wrote                               | Write the tag again from the item's page                                                   |
| `No storage area has the barcode SA-….`                                                                 | The shelf label matches no storage area                                        | Check the label, or reprint it from **Storage Areas → Print labels**                       |

Live updates stop, with nothing on the screen, when Inventory is switched off or
the member loses the permission to manage it (WebSocket close code 4003). Reload
the page once that is put right.

---

## Reports

| Message                                                    | What it means                 | What to do                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Failed to generate report`, or the reason the server gave | The report could not be built | Most reports need the permission of the module they read as well as `reports.view`: the roster needs `members.view`, the training reports `training.manage`. See [Available Report Types](./TROUBLESHOOTING.md#available-report-types) |

---

## Writing an Error Message

For anyone changing the application:

- Say what failed, why, and what to do next, in that order.
- Give the limit and the value: `Insufficient stock: 2 available, 5 requested`.
- List every problem at once, not only the first.
- Do not show an exception, a file path, SQL or a status code. Pass server errors
  through `safe_error_detail()`.
- Do not send the reader to a log they cannot open, and do not blame the
  connection unless the request got no answer.
- Use `getLoadFailureMessage`, `getActionFailureMessage` and `getErrorMessage`
  from `frontend/src/utils/errorHandling.ts` rather than writing the sentence
  again.
- Give a condition that IT is asked about often its own code
  ([ERROR_CODES.md](./ERROR_CODES.md#for-developers)).
- Update this page when a message listed here changes.

## Related Documentation

- [ERROR_CODES.md](./ERROR_CODES.md): what each `LB-` code means
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md): problems by symptom
- [ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md): logo messages in detail
- [EMAIL_DELIVERABILITY.md](./EMAIL_DELIVERABILITY.md): mail that sends but does not arrive
