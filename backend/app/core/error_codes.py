"""
Application Error Codes

Single source of truth for The Logbook's support-facing error codes.

Every JSON error response carries a stable ``code`` field (e.g.
``LB-AUTH-001``) alongside the human-readable ``detail``. Members can read
the code off a toast or error page and quote it to IT; IT looks it up in the
in-app reference (Error Monitoring page), the ``GET /api/v1/errors/codes``
endpoint, or ``docs/ERROR_CODES.md``.

Two families of codes exist:

* **Curated codes** (``LB-<CATEGORY>-0NN``) are attached explicitly at raise
  sites via :class:`CodedHTTPException` for conditions IT is asked about most
  often (sessions, permissions, CSRF, MFA, outages). Their sequence numbers
  stay below 100 so they can never collide with the fallback family.
* **Fallback codes** (``LB-API-<HTTP status>``) are derived automatically by
  the global exception handlers for any error that was not given a curated
  code, so *every* error response has a code without touching hundreds of
  raise sites.

Codes are a support contract: once published, a code's meaning must not
change. Add new codes rather than repurposing old ones, and update
``docs/ERROR_CODES.md`` (a test asserts the doc lists every curated code).
"""

from dataclasses import dataclass
from enum import Enum
from typing import Any, Optional

from fastapi import HTTPException


class ErrorCode(str, Enum):
    """Curated, stable error codes attached at specific raise sites."""

    # --- Authentication & session -------------------------------------
    AUTH_NOT_SIGNED_IN = "LB-AUTH-001"
    AUTH_SESSION_INVALID = "LB-AUTH-002"
    AUTH_ACCOUNT_INACTIVE = "LB-AUTH-003"
    AUTH_PASSWORD_CHANGE_REQUIRED = "LB-AUTH-004"
    AUTH_MFA_ENROLLMENT_REQUIRED = "LB-AUTH-005"
    AUTH_INVALID_CREDENTIALS = "LB-AUTH-006"
    AUTH_MFA_CODE_INVALID = "LB-AUTH-007"
    AUTH_CSRF_MISSING = "LB-AUTH-008"
    AUTH_CSRF_INVALID = "LB-AUTH-009"
    AUTH_REGISTRATION_DISABLED = "LB-AUTH-010"
    AUTH_MFA_CHALLENGE_EXPIRED = "LB-AUTH-011"
    AUTH_REFRESH_SUPERSEDED = "LB-AUTH-012"
    AUTH_STEPUP_REQUIRED = "LB-AUTH-013"
    AUTH_STATION_RESTRICTED = "LB-AUTH-014"

    # --- Permissions ---------------------------------------------------
    PERM_INSUFFICIENT = "LB-PERM-001"

    # --- Validation ----------------------------------------------------
    VALIDATION_FAILED = "LB-VAL-001"

    # --- Organization / tenancy ---------------------------------------
    ORG_NOT_FOUND = "LB-ORG-001"
    ORG_MODULE_DISABLED = "LB-ORG-002"

    # --- System --------------------------------------------------------
    SYS_INTERNAL_ERROR = "LB-SYS-001"
    SYS_DB_UNAVAILABLE = "LB-SYS-002"
    SYS_RATE_LIMITED = "LB-SYS-003"

    # --- Events & check-in ---------------------------------------------
    EVT_SIGNIN_UNAVAILABLE = "LB-EVT-001"
    EVT_CHECKIN_WINDOW_CLOSED = "LB-EVT-002"
    EVT_SIGNIN_DAILY_LIMIT = "LB-EVT-003"
    EVT_DISPLAY_NOT_FOUND = "LB-EVT-004"
    EVT_BADGE_CHECKIN_UNAVAILABLE = "LB-EVT-005"
    EVT_GUEST_STAFF_REQUIRED = "LB-EVT-006"

    # --- File uploads ---------------------------------------------------
    UPLD_TOO_LARGE = "LB-UPLD-001"
    UPLD_TYPE_NOT_ALLOWED = "LB-UPLD-002"
    UPLD_VALIDATION_UNAVAILABLE = "LB-UPLD-003"
    UPLD_MALWARE_DETECTED = "LB-UPLD-004"
    UPLD_SCAN_UNAVAILABLE = "LB-UPLD-005"
    UPLD_STORAGE_UNAVAILABLE = "LB-UPLD-006"

    # --- Onboarding ------------------------------------------------------
    ONBD_ALREADY_COMPLETED = "LB-ONBD-001"
    ONBD_SESSION_INVALID = "LB-ONBD-002"

    # --- Messaging (email / SMS / push) ----------------------------------
    MSG_NOT_CONFIGURED = "LB-MSG-001"

    # --- Integrations ----------------------------------------------------
    INT_NOT_CONFIGURED = "LB-INT-001"

    # --- Scheduling ------------------------------------------------------
    SCHED_DRIVER_NOT_QUALIFIED = "LB-SCHED-001"
    SCHED_EXCHANGE_NOT_QUALIFIED = "LB-SCHED-002"
    SCHED_UNKNOWN_SEAT = "LB-SCHED-003"
    SCHED_SEAT_NOT_GRANTED = "LB-SCHED-004"
    SCHED_SEAT_REQUIREMENT_NOT_MET = "LB-SCHED-005"

    # --- Documents -------------------------------------------------------
    DOC_FOLDER_ADMIN_ONLY = "LB-DOC-001"
    DOC_FILE_UNREADABLE = "LB-DOC-002"

    # --- Finance ---------------------------------------------------------
    FIN_REIMPORT_CONFIRMATION_REQUIRED = "LB-FIN-001"


@dataclass(frozen=True)
class ErrorCodeInfo:
    """Support-facing documentation for one error code."""

    title: str
    description: str
    resolution: tuple[str, ...]


ERROR_CODE_CATALOG: dict[ErrorCode, ErrorCodeInfo] = {
    ErrorCode.AUTH_NOT_SIGNED_IN: ErrorCodeInfo(
        title="Not signed in",
        description=(
            "The request carried no session cookie or bearer token. The "
            "member is not logged in, or their browser did not send the "
            "session cookie."
        ),
        resolution=(
            "Have the member sign in again.",
            "If it recurs immediately after login, check that the browser "
            "accepts cookies and that the site is accessed over the "
            "expected domain (cookies do not cross domains).",
        ),
    ),
    ErrorCode.AUTH_SESSION_INVALID: ErrorCodeInfo(
        title="Session expired or invalid",
        description=(
            "A session token was presented but could not be validated — "
            "it has expired, was revoked (e.g. by a password change or "
            "logout on another device), or is malformed."
        ),
        resolution=(
            "Have the member sign in again.",
            "If every user is affected at once, check whether SECRET_KEY "
            "was rotated — that invalidates all outstanding sessions.",
        ),
    ),
    ErrorCode.AUTH_ACCOUNT_INACTIVE: ErrorCodeInfo(
        title="Account may not sign in",
        description=(
            "The credentials were correct, but the member is suspended or no "
            "longer in the department."
        ),
        resolution=(
            "Whoever manages the membership can change the member's status on "
            "their profile if that is not right.",
        ),
    ),
    ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED: ErrorCodeInfo(
        title="Password change required",
        description=(
            "The account is flagged to change its password (usually after "
            "an admin reset). Until the member changes it, every other "
            "action is blocked."
        ),
        resolution=(
            "Have the member complete the password-change prompt shown " "after login.",
        ),
    ),
    ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED: ErrorCodeInfo(
        title="MFA enrollment required",
        description=(
            "The organization requires multi-factor authentication and "
            "this account has not enrolled yet. Only the MFA setup pages "
            "are reachable until enrollment completes."
        ),
        resolution=(
            "Have the member finish MFA setup under My Account → Security.",
            "An administrator can temporarily lift the org-wide MFA "
            "requirement in Settings → Authentication → MFA Policy if needed.",
        ),
    ),
    ErrorCode.AUTH_INVALID_CREDENTIALS: ErrorCodeInfo(
        title="Incorrect username or password",
        description="Login failed because the credentials did not match.",
        resolution=(
            "Verify the username/email spelling.",
            "Use the password reset flow, or have an administrator reset "
            "the password.",
            "Repeated failures are rate limited — wait a minute before "
            "retrying (see LB-SYS-003).",
        ),
    ),
    ErrorCode.AUTH_MFA_CODE_INVALID: ErrorCodeInfo(
        title="Invalid MFA verification code",
        description=("The 6-digit authenticator code (or backup code) was wrong."),
        resolution=(
            "Codes rotate every 30 seconds — have the member re-enter the "
            "current code.",
            "If codes never work, the phone's clock is likely skewed; "
            "enable automatic time on the device.",
            "An administrator can reset MFA for the account so it can be "
            "re-enrolled.",
        ),
    ),
    ErrorCode.AUTH_CSRF_MISSING: ErrorCodeInfo(
        title="Missing security (CSRF) token",
        description=(
            "A logged-in browser sent a state-changing request without its "
            "CSRF cookie. Usually a stale tab from before a new deployment, "
            "or a browser/extension stripping cookies."
        ),
        resolution=(
            "Reload the page and retry the action.",
            "If it persists, sign out and back in.",
            "Check for browser extensions or privacy settings that block "
            "or strip cookies.",
        ),
    ),
    ErrorCode.AUTH_CSRF_INVALID: ErrorCodeInfo(
        title="Invalid security (CSRF) token",
        description=(
            "The CSRF token sent by the browser did not match the one "
            "issued with the session — typically a stale tab whose session "
            "was replaced by a newer login."
        ),
        resolution=(
            "Reload the page and retry the action.",
            "Close duplicate tabs of the app and sign in again if it " "persists.",
        ),
    ),
    ErrorCode.AUTH_REGISTRATION_DISABLED: ErrorCodeInfo(
        title="Self-registration disabled",
        description=(
            "Someone attempted to self-register while registration is "
            "turned off (the default). Accounts are created by "
            "administrators."
        ),
        resolution=(
            "An administrator should create the account from the Members "
            "page, or enable REGISTRATION_ENABLED if self-registration is "
            "intended.",
        ),
    ),
    ErrorCode.AUTH_MFA_CHALLENGE_EXPIRED: ErrorCodeInfo(
        title="MFA challenge expired",
        description=(
            "Too much time passed between entering the password and "
            "entering the MFA code, so the login attempt was discarded."
        ),
        resolution=(
            "Have the member start the login again and enter the MFA code " "promptly.",
        ),
    ),
    ErrorCode.AUTH_REFRESH_SUPERSEDED: ErrorCodeInfo(
        title="Session refreshed by another tab",
        description=(
            "Two requests refreshed the same session at once, usually two "
            "open tabs. One rotated the session's tokens first; the other "
            "is answered with this code instead of being treated as token "
            "theft. The browser already holds the new tokens."
        ),
        resolution=(
            "Nothing to do: the app retries with the new session cookies.",
            "If a member sees it as an error, a reload picks up the new " "session.",
        ),
    ),
    ErrorCode.AUTH_STEPUP_REQUIRED: ErrorCodeInfo(
        title="Re-verification required",
        description=(
            "This action (an export, a security or policy change, an "
            "account-recovery change or a destructive member action) needs "
            "a recent re-verification on the current session. The member "
            "is signed in; they have not confirmed their identity again "
            "within the step-up window."
        ),
        resolution=(
            "The app prompts for an authenticator code (or the password, "
            "for a member without MFA) and retries the action.",
            "Calling the API directly: POST /auth/step-up, then repeat the "
            "request within STEPUP_WINDOW_MINUTES.",
        ),
    ),
    ErrorCode.AUTH_STATION_RESTRICTED: ErrorCodeInfo(
        title="Not available on a shared station",
        description=(
            "The member is signed in at a shared station, and the page or "
            "action is outside the areas chosen for that station, or needs "
            "them to confirm it is them. Their own permissions are unchanged."
        ),
        resolution=(
            "Do it on the member's own phone or computer.",
            "If the station should open it, somebody who manages stations can "
            "add the area under Administration > Stations.",
        ),
    ),
    ErrorCode.PERM_INSUFFICIENT: ErrorCodeInfo(
        title="Insufficient permissions",
        description=(
            "The member is signed in but their positions/rank do not grant "
            "the permission this action requires."
        ),
        resolution=(
            "Confirm the member should have access.",
            "An administrator can review the permissions attached to the "
            "member's positions under Administration → Role Management.",
        ),
    ),
    ErrorCode.VALIDATION_FAILED: ErrorCodeInfo(
        title="Request validation failed",
        description=(
            "The submitted data was rejected — a required field is "
            "missing, a value is out of range, or a format is wrong. The "
            "message lists the offending field(s)."
        ),
        resolution=(
            "Correct the highlighted fields and resubmit.",
            "If a seemingly valid form is rejected, note the exact field "
            "and message for the development team — the form and the "
            "server may disagree about what is required.",
        ),
    ),
    ErrorCode.ORG_NOT_FOUND: ErrorCodeInfo(
        title="Organization not found",
        description=(
            "The member's account references an organization record that "
            "no longer exists. This indicates a data problem, not user "
            "error."
        ),
        resolution=(
            "Escalate to the system administrator — the account's "
            "organization link needs to be repaired in the database.",
        ),
    ),
    ErrorCode.ORG_MODULE_DISABLED: ErrorCodeInfo(
        title="Module not enabled",
        description=(
            "The request targeted a feature the department has switched "
            "off under Settings > Modules. This is a configuration "
            "choice, not a permission problem: the member may well hold "
            "the permission, and would regain access the moment the "
            "module is switched back on."
        ),
        resolution=(
            "If the feature is wanted, an administrator turns it on "
            "under Settings > Modules.",
            "If it is not wanted, the request came from a stale browser "
            "tab, a bookmark, or a client that has not reloaded since "
            "the module was switched off — reload the page.",
        ),
    ),
    ErrorCode.SYS_INTERNAL_ERROR: ErrorCodeInfo(
        title="Internal server error",
        # A production server leaves tracebacks off the Error Monitor entry
        # (error_reporting.format_traceback); the server log keeps them.
        description=(
            "An unexpected failure occurred on the server. Its traceback is in "
            "the server log, and outside production on the Error Monitor entry "
            "as well."
        ),
        resolution=(
            "Retry once; if it recurs, find the matching server-side entry on "
            "the Error Monitoring page, then the traceback in the server log at "
            "that time.",
            "Report the code, the time, and what the member was doing.",
        ),
    ),
    ErrorCode.SYS_DB_UNAVAILABLE: ErrorCodeInfo(
        title="Database temporarily unavailable",
        description=(
            "The server could not reach its database — typically during a "
            "restart, failover, or an outage. The request was not "
            "processed."
        ),
        resolution=(
            "Wait a moment and retry — restarts clear in under a minute.",
            "If it persists, check that the MySQL container/service is "
            "running and reachable from the backend.",
        ),
    ),
    ErrorCode.SYS_RATE_LIMITED: ErrorCodeInfo(
        title="Too many requests",
        description=(
            "The client exceeded a rate limit (e.g. repeated login "
            "attempts). Requests are temporarily rejected."
        ),
        resolution=(
            "Wait a minute and try again.",
            "Many members behind one shared IP (station wifi) can trip "
            "IP-based limits together; note the time and affected users "
            "if this happens routinely.",
        ),
    ),
    ErrorCode.EVT_SIGNIN_UNAVAILABLE: ErrorCodeInfo(
        title="Event sign-in not available",
        description=(
            "The kiosk/QR sign-in link could not be matched to an event "
            "that accepts sign-ins — the event doesn't exist, isn't held "
            "at that display's location, or doesn't have guest sign-in "
            "enabled. All of these answer identically on purpose, so the "
            "public endpoint can't be used to probe which events exist."
        ),
        resolution=(
            "Confirm the kiosk/QR code belongs to the room the event is "
            "actually held in.",
            "Check the event has guest sign-in enabled and hasn't been "
            "deleted or moved.",
        ),
    ),
    ErrorCode.EVT_CHECKIN_WINDOW_CLOSED: ErrorCodeInfo(
        title="Check-in window closed",
        description=(
            "The event exists, but check-in is not open right now — it "
            "opens shortly before the event starts and closes when the "
            "event ends. The message states which side was missed."
        ),
        resolution=(
            "Verify the current time against the event's schedule.",
            "If the event ran long or started early, an event officer can "
            "record the attendance manually.",
        ),
    ),
    ErrorCode.EVT_SIGNIN_DAILY_LIMIT: ErrorCodeInfo(
        title="Event sign-in daily limit reached",
        description=(
            "This event hit its per-day ceiling on public sign-ins — a "
            "flood-protection cap, not a capacity setting on the event."
        ),
        resolution=(
            "Record remaining attendees manually from the event page.",
            "If a genuinely large event hits this routinely, raise "
            "GUEST_CHECK_IN_DAILY_LIMIT.",
        ),
    ),
    ErrorCode.EVT_DISPLAY_NOT_FOUND: ErrorCodeInfo(
        title="Kiosk display not found",
        description=(
            "The public display/kiosk code in the URL does not match any "
            "configured display — mistyped, or the display was deleted "
            "and its code regenerated."
        ),
        resolution=(
            "Open Check-In QR Codes from the Locations page or a "
            "facility's Rooms section, get the room's current link or QR "
            "code there, and update the kiosk bookmark.",
        ),
    ),
    ErrorCode.EVT_BADGE_CHECKIN_UNAVAILABLE: ErrorCodeInfo(
        title="Badge check-in not turned on for this room",
        description=(
            "A member ID card was tapped at a room kiosk that does not accept "
            "card taps — badge check-in is off for that room, or the "
            "department's NFC ID Cards integration is off."
        ),
        resolution=(
            "Turn on badge check-in for the room on Check-In QR Codes, and "
            "NFC ID Cards under Administration → Integrations.",
            "Until then, members check in by tapping the room's NFC tag or "
            "scanning its QR code with their phone.",
        ),
    ),
    ErrorCode.EVT_GUEST_STAFF_REQUIRED: ErrorCodeInfo(
        title="Guest must be signed in by staff",
        description=(
            "The event adds its guests to the prospective members pipeline, "
            "so the kiosk only signs in visitors it recognises as active "
            "applicants (by the email they type). A visitor it does not "
            "recognise is asked to see a member of staff instead of being "
            "added to the pipeline from an anonymous form."
        ),
        resolution=(
            "Sign the visitor in from the event page, or add them as an "
            "applicant first and have them scan again.",
            'If walk-ins should sign themselves in, turn off "Add guests to '
            'the prospective members pipeline" on the event.',
        ),
    ),
    ErrorCode.UPLD_TOO_LARGE: ErrorCodeInfo(
        title="File too large",
        description=(
            "The uploaded file exceeds the size limit for this upload "
            "type; the message states the limit."
        ),
        resolution=(
            "Compress or resize the file (photos and PDFs usually "
            "shrink well) and retry.",
            "For document archives, split the upload into parts.",
        ),
    ),
    ErrorCode.UPLD_TYPE_NOT_ALLOWED: ErrorCodeInfo(
        title="File type not allowed",
        description=(
            "The file's type (checked by content, not just extension) is "
            "not accepted for this upload. A renamed file keeps its real "
            "type and is still rejected."
        ),
        resolution=(
            "Convert the file to one of the types the message lists and " "retry.",
            "If the file looks like the right type, it may be corrupted — "
            "re-export it from the source application.",
        ),
    ),
    ErrorCode.UPLD_VALIDATION_UNAVAILABLE: ErrorCodeInfo(
        title="Upload validation unavailable",
        description=(
            "The server-side file inspection used to vet uploads is "
            "temporarily unavailable, so the upload was refused rather "
            "than accepted unchecked."
        ),
        resolution=(
            "Retry in a few minutes.",
            "If it persists, check the backend logs — the file-type "
            "inspection dependency (libmagic) may be missing or failing.",
        ),
    ),
    ErrorCode.UPLD_MALWARE_DETECTED: ErrorCodeInfo(
        title="File rejected by malware scan",
        description=(
            "The department scans uploaded files with ClamAV and the scanner "
            "identified this one as malicious. Nothing was stored, and the "
            "rejection was recorded in the audit log with the signature name."
        ),
        resolution=(
            "Do not retry with the same file. Obtain a fresh copy from its "
            "source (re-download the certificate, or take a new photo).",
            "If the file is believed clean, an administrator can find the "
            "signature in the audit log (upload_malware_detected) and report "
            "a false positive to ClamAV.",
        ),
    ),
    ErrorCode.UPLD_SCAN_UNAVAILABLE: ErrorCodeInfo(
        title="Malware scan unavailable",
        description=(
            "Malware scanning is enabled for this upload but the ClamAV "
            "daemon could not be reached or did not answer in time, so the "
            "file was refused rather than stored unscanned."
        ),
        resolution=(
            "Retry in a few minutes.",
            "If it persists, check the clamav container is running and "
            "healthy (it can take several minutes to load signatures after "
            "a restart) and that CLAMAV_HOST / CLAMAV_PORT point at it.",
        ),
    ),
    ErrorCode.UPLD_STORAGE_UNAVAILABLE: ErrorCodeInfo(
        title="File storage unavailable",
        description=(
            "The department keeps its files in its own S3 or MinIO bucket or "
            "Google Shared Drive, and that could not be reached or refused "
            "the request, so the file was not stored or read. Files are never "
            "written anywhere else instead."
        ),
        resolution=(
            "Retry in a few minutes.",
            "If it persists, an administrator should check the bucket or "
            "drive and its credentials under Organization Settings → Storage "
            "and run the connection test there again.",
        ),
    ),
    ErrorCode.ONBD_ALREADY_COMPLETED: ErrorCodeInfo(
        title="Onboarding already completed",
        description=(
            "Someone opened the first-run onboarding flow on a system "
            "that has already been set up. Onboarding runs once; the "
            "endpoints lock afterwards."
        ),
        resolution=(
            "Use the normal login page — the system is already set up.",
            "Settings changed since setup are managed under Organization "
            "Settings, not by re-running onboarding.",
        ),
    ),
    ErrorCode.ONBD_SESSION_INVALID: ErrorCodeInfo(
        title="Onboarding session invalid or expired",
        description=(
            "The onboarding wizard's session is missing, invalid, or "
            "idle past its 30-minute limit. Saved progress is retained."
        ),
        resolution=(
            "Refresh the page to start a new session and continue from "
            "the saved step.",
        ),
    ),
    ErrorCode.MSG_NOT_CONFIGURED: ErrorCodeInfo(
        title="Messaging service not configured",
        description=(
            "The requested delivery channel (email, SMS, or push "
            "notifications) is not configured on this server, so nothing "
            "could be sent."
        ),
        resolution=(
            "Enable and configure the channel in the deployment "
            "environment (EMAIL_ENABLED / TWILIO_ENABLED / PUSH_ENABLED "
            "plus their credentials — see .env.example.full).",
        ),
    ),
    ErrorCode.INT_NOT_CONFIGURED: ErrorCodeInfo(
        title="Integration not configured",
        description=(
            "The requested third-party integration (e.g. Cal.com, "
            "Salesforce) has no credentials configured, so the sync or "
            "lookup could not run."
        ),
        resolution=(
            "Add the integration's API credentials under Administration → "
            "Integrations (or the deployment environment) and retry.",
        ),
    ),
    ErrorCode.SCHED_DRIVER_NOT_QUALIFIED: ErrorCodeInfo(
        title="Driver not qualified for this apparatus",
        description=(
            "The member does not hold the EVOC certification the shift's "
            "apparatus requires, so they cannot be seated as its driver. "
            "This is a safety block, not a permissions problem — it applies "
            "to officer assignment and member self-signup alike."
        ),
        resolution=(
            "Record the member's EVOC certification on the apparatus's "
            "Operators tab, or link the certifying training program to the "
            "EVOC level under Members Administration → Settings → EVOC "
            "Levels so completion adds it automatically.",
            "For a parade or special event where an uncertified member may "
            "legitimately drive, request a driver qualification exception "
            "(Scheduling Administration → Who Can Fill What → Driver "
            "exceptions); a chief other than the requester must approve it.",
            "To make the check advisory rather than blocking for the whole "
            "department, turn off 'Enforce EVOC for drivers' in Scheduling "
            "Administration → Settings → General.",
        ),
    ),
    ErrorCode.SCHED_EXCHANGE_NOT_QUALIFIED: ErrorCodeInfo(
        title="Shift exchange partner not qualified for the seat",
        description=(
            "In a two-way shift exchange each member takes the other's seat, "
            "so each must be cleared for that seat's position — the same rule "
            "as signing up for it. One of the two is not, so the exchange "
            "would put an unqualified member in the seat."
        ),
        resolution=(
            "Exchange with a member who is cleared for the seat: the exchange "
            "picker on My Shifts lists only qualifying pairs.",
            "If the member should be cleared, record the rank, qualification "
            "or completed training that grants the position.",
            "For a deliberate one-off, a duty officer can approve the request "
            "with the qualification override; the override is recorded on the "
            "request and in the audit log.",
        ),
    ),
    ErrorCode.DOC_FOLDER_ADMIN_ONLY: ErrorCodeInfo(
        title="Folder would open to full administrators only",
        description=(
            "The folder's access settings, together with those of the folders "
            "above it, admit no active member except full administrators: "
            "nobody holds the permission it requires, or the positions it "
            "names are vacant. Nothing was saved."
        ),
        resolution=(
            "Choose a permission or position that members actually hold, or "
            "loosen a restriction on a folder above it.",
            "If the folder is meant for full administrators only, confirm "
            "when the Documents screen asks, and it is saved as it is.",
        ),
    ),
    ErrorCode.DOC_FILE_UNREADABLE: ErrorCodeInfo(
        title="Stored file cannot be decrypted",
        description=(
            "A stored file was found, but it could not be decrypted: either "
            "the encryption key it was saved under is not configured, or the "
            "file is damaged. Nothing was sent. The backend log names the "
            "document."
        ),
        resolution=(
            "Check whether ENCRYPTION_KEY or ENCRYPTION_SALT was changed, and "
            "that a replaced key is still listed as a retired key.",
            "If other files open, the one file is damaged: restore it from a "
            "backup, or have someone upload it again.",
        ),
    ),
    ErrorCode.FIN_REIMPORT_CONFIRMATION_REQUIRED: ErrorCodeInfo(
        title="QuickBooks export would resend imported payments",
        description=(
            "A QuickBooks export asked to include payments already sent, and "
            "some of them went out in a file the Treasurer confirmed was "
            "imported into QuickBooks. Importing them again would post them "
            "twice. No file was produced."
        ),
        resolution=(
            "Leave out payments already sent, unless the earlier entries were "
            "deleted in QuickBooks.",
            "If they were, confirm when the QuickBooks Export screen asks, "
            "and the file is produced with them.",
        ),
    ),
    ErrorCode.SCHED_UNKNOWN_SEAT: ErrorCodeInfo(
        title="Seat is not on this shift",
        description=(
            "A member can only be placed in a seat the shift itself names. A "
            "department's own seats (Position Names, under Scheduling "
            "Administration → Settings → General) are accepted "
            "wherever a shift, template or apparatus carries them; this one is "
            "not among the shift's seats, so there is nothing to put the member "
            "in. Built-in seats on a shift that names no seats are unaffected."
        ),
        resolution=(
            "Pick one of the seats the shift lists, or add the seat to the "
            "shift (or to the template or apparatus it is built from) first.",
            "For a standing shift, the seat must be a built-in seat or one the "
            "department has defined under Position Names or on a template or "
            "apparatus.",
        ),
    ),
    ErrorCode.SCHED_SEAT_NOT_GRANTED: ErrorCodeInfo(
        title="Nothing grants this custom seat",
        description=(
            "The seat is one of the department's own, and no rank, "
            "certification, training program or open position grants it, so "
            "no member is eligible for it. A member cannot sign up for it; a "
            "scheduling manager may seat somebody in it with an override."
        ),
        resolution=(
            "Grant the seat: add it to a rank's eligible positions, map a "
            "certification to it under Position Names (Scheduling "
            "Administration → Settings → General), or add it to Open "
            "Positions (Settings → Eligibility).",
            "For a one-off, a member holding scheduling.manage can assign the "
            "member anyway with the officer override and a reason; the "
            "override is recorded on the assignment and in the audit log.",
        ),
    ),
    # Worded without naming the requirement on purpose: the refusal reaches
    # schedulers who may not see members' medical status, and the code's text
    # is published (owner decisions, 2026-12-14).
    ErrorCode.SCHED_SEAT_REQUIREMENT_NOT_MET: ErrorCodeInfo(
        title="The member does not meet this seat's requirement",
        description=(
            "The department requires something of every member in this seat "
            "(Scheduling Administration → Settings → General), and this member does not "
            "currently meet it on the shift's date."
        ),
        resolution=(
            "Seat a member who meets it.",
            "For a one-off, a member holding scheduling.manage can assign the "
            "member anyway with the officer override and a reason. The "
            "override is recorded in the audit log only, never on the "
            "assignment, so the reason stays off the roster.",
        ),
    ),
}


# Documentation for the automatic LB-API-<status> fallback family. Keyed by
# HTTP status so the reference endpoint/doc can list the common ones; any
# other status still produces a code via fallback_error_code().
FALLBACK_STATUS_INFO: dict[int, ErrorCodeInfo] = {
    400: ErrorCodeInfo(
        title="Request rejected",
        description=(
            "The server rejected the request as invalid for this "
            "resource; the message explains why."
        ),
        resolution=("Follow the message; correct the input and retry.",),
    ),
    401: ErrorCodeInfo(
        title="Authentication required",
        description="The action requires being signed in.",
        resolution=("Have the member sign in and retry.",),
    ),
    403: ErrorCodeInfo(
        title="Access denied",
        description=(
            "The member is signed in but not allowed to perform this " "action."
        ),
        resolution=(
            "Review the member's positions and permissions if access is " "expected.",
        ),
    ),
    404: ErrorCodeInfo(
        title="Not found",
        description=(
            "The requested record does not exist or is not visible to "
            "this member's organization."
        ),
        resolution=(
            "Verify the record still exists (it may have been deleted).",
            "Check the member is signed in to the correct account.",
        ),
    ),
    409: ErrorCodeInfo(
        title="Conflict with current state",
        description=(
            "The action conflicts with the record's current state (e.g. "
            "already checked in, already exists)."
        ),
        resolution=("Refresh the page to load the current state.",),
    ),
    422: ErrorCodeInfo(
        title="Unprocessable request",
        description="The request body could not be validated.",
        resolution=("Correct the highlighted fields and resubmit.",),
    ),
    429: ErrorCodeInfo(
        title="Too many requests",
        description="A rate limit was exceeded.",
        resolution=("Wait a minute and retry.",),
    ),
    500: ErrorCodeInfo(
        title="Server error",
        description="The server failed while handling the request.",
        resolution=("Check the Error Monitoring page for the matching entry.",),
    ),
    502: ErrorCodeInfo(
        title="Bad gateway",
        description=(
            "The reverse proxy could not reach the backend — the backend "
            "is down or restarting."
        ),
        resolution=("Check that the backend container/service is running.",),
    ),
    503: ErrorCodeInfo(
        title="Service unavailable",
        description=(
            "The server (or a dependency such as the database) is "
            "temporarily unavailable."
        ),
        resolution=(
            "Wait a moment and retry; check service health if it " "persists.",
        ),
    ),
}

_FALLBACK_PREFIX = "LB-API-"

_GENERIC_FALLBACK_INFO = ErrorCodeInfo(
    title="Request failed",
    description=("The request failed with the HTTP status embedded in the code."),
    resolution=("Follow the message shown with the error.",),
)


def fallback_error_code(status_code: int) -> str:
    """Automatic code for an error that has no curated code."""
    return f"{_FALLBACK_PREFIX}{status_code}"


class CodedHTTPException(HTTPException):
    """HTTPException carrying a curated support code.

    The global exception handler reads ``error_code`` and includes it as
    the ``code`` field of the JSON error body.
    """

    def __init__(
        self,
        status_code: int,
        detail: Any = None,
        *,
        error_code: ErrorCode,
        headers: Optional[dict[str, str]] = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=detail, headers=headers)
        self.error_code = error_code


class CodedValueError(ValueError):
    """ValueError carrying a curated support code.

    Service-layer business rules raise ValueError and let the endpoint layer
    convert it to a 400 (``handle_service_errors`` / ``safe_error_detail``).
    Raising this subclass instead attaches a curated code without the service
    knowing anything about HTTP — the shared conversion in
    ``handle_service_errors`` reads ``error_code`` and carries it onto the
    response.
    """

    def __init__(self, message: str, *, error_code: ErrorCode) -> None:
        super().__init__(message)
        self.error_code = error_code


def resolve_error_code(exc: Exception) -> str:
    """Code for an exception: its curated code, else the status fallback.

    Accepts any exception because Starlette's handler signature is broad;
    non-HTTP exceptions resolve to the 500 fallback.
    """
    code = getattr(exc, "error_code", None)
    if isinstance(code, ErrorCode):
        return code.value
    # Tolerate plain-string codes so ad-hoc raisers (e.g. code that cannot
    # import this module) can still tag exceptions.
    if isinstance(code, str) and code:
        return code
    status_code = getattr(exc, "status_code", 500)
    return fallback_error_code(int(status_code))


def _category(code: ErrorCode) -> str:
    # "LB-AUTH-001" -> "AUTH"
    return code.value.split("-")[1]


def catalog_entries() -> list[dict[str, Any]]:
    """The full reference as JSON-serializable dicts (curated + fallback).

    Consumed by ``GET /api/v1/errors/codes`` and by the doc-sync test.
    """
    entries: list[dict[str, Any]] = [
        {
            "code": code.value,
            "category": _category(code),
            "title": info.title,
            "description": info.description,
            "resolution": list(info.resolution),
        }
        for code, info in ERROR_CODE_CATALOG.items()
    ]
    entries.extend(
        {
            "code": fallback_error_code(http_status),
            "category": "API",
            "title": info.title,
            "description": info.description,
            "resolution": list(info.resolution),
        }
        for http_status, info in FALLBACK_STATUS_INFO.items()
    )
    return entries
