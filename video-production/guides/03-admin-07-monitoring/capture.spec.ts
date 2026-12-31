import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
  dayKey,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 8 — "Platform Analytics & Monitoring", on a
 * landscape tablet.
 *
 * Oakville Fire Department as 03-admin-06-integrations left it, a few weeks
 * into use. Dana Whitfield, the System Owner, holds IT Manager (`*`).
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Platform Analytics (GET /platform-analytics, settings.manage) counts
 *   current members only (ACTIVE_ACCOUNT_STATUSES). There is no per-sign-in
 *   history: the trend is each member's latest sign-in, counted once on that
 *   day. "Module usage" is a record count and the newest record's date for
 *   eight fixed modules, not page use. There is no storage figure at all.
 *   Every 30-day figure is whole organization-local days ending today.
 * - The Error Monitor route is settings.manage, but GET /errors and
 *   /errors/stats need audit.view, export audit.export plus a step-up, and
 *   clear audit.manage (KNOWN_LIMITATIONS SEC2-13).
 * - Server rows (persist_error_log) carry a reference and the endpoint; their
 *   traceback is None in production (format_traceback), so none is shown.
 *   Scheduled-task rows (persist_task_error_log) are SCHEDULED_TASK_FAILED,
 *   source "scheduled_task", the task named in the message. The script's
 *   later callout that background jobs never report here is out of date.
 * - Browser reports: 5xx, 403, timeouts, network failures, uncaught errors,
 *   unhandled rejections, chunk-load failures; not 401, 404 or other 4xx
 *   (classifyApiError). Repeats carry `occurrences`; a rate-capped burst
 *   files REPORTING_THROTTLED. Text is scrubbed (scrubSensitive); rows are
 *   kept 180 days by default (retention_service).
 * - Department Setup (GET /organization/setup-checklist) is done or not done
 *   per step, never a traffic light. "auto" steps count records; the two
 *   "review" steps are acknowledged (POST …/{key}/acknowledge?acknowledged=).
 *
 * Every write is asserted, and any write this capture does not expect, and
 * any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, hosts at .invalid. Error messages,
 * references and ids are invented.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** Where the app appears to live, in the browser-side error context. */
const SHOWN_ORIGIN = 'https://logbook.oakville-fire.invalid';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** The calendar day in ZONE an instant falls on. */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });

// ── Modules, as 03-admin-06-integrations left them ──

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
  integrations: true,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── Members named on screen ──

const MEMBERS = {
  jordan: { id: 'member-jordan', name: 'Jordan Ellis', username: 'jellis' },
  priya: { id: 'member-priya', name: 'Priya Natarajan', username: 'pnatarajan' },
  sam: { id: 'member-sam', name: 'Sam Ortega', username: 'sortega' },
  riley: { id: 'member-riley', name: 'Riley Chen', username: 'rchen' },
};

// ── Error reports, newest first, as GET /errors serializes them ──

interface ErrorRecord {
  id: string;
  error_type: string;
  error_message: string;
  user_message: string;
  troubleshooting_steps: string[];
  context: Record<string, unknown>;
  user_id: string | null;
  user_name: string | null;
  user_username: string | null;
  event_id: string | null;
  created_at: string;
}

type Member = (typeof MEMBERS)[keyof typeof MEMBERS];

const report = (
  id: string,
  created_at: string,
  member: Member | null,
  fields: Pick<ErrorRecord, 'error_type' | 'error_message' | 'user_message' | 'troubleshooting_steps' | 'context'>
): ErrorRecord => ({
  id,
  ...fields,
  user_id: member?.id ?? null,
  user_name: member?.name ?? null,
  user_username: member?.username ?? null,
  event_id: null,
  created_at,
});

/** BACKEND_TROUBLESHOOTING_STEPS in main.py. */
const BACKEND_STEPS = [
  'This error has been automatically logged',
  'Check the Error Monitoring page for details',
  'Contact your system administrator if the issue persists',
];

/** The request id the member's message quoted (uuid4().hex[:16]). */
const REFERENCE = '3f9a1c7e5b2d4086';

const JORDAN_FAILED_AT = ago(25 * MINUTE);
const SAM_BURST_AT = zoned(zoneDay(-2), 14, 12).toISOString();

const SERVER_ROW = report('b7d2e914-0c51-4d3a-9e70-5a1f2c3b4d02', JORDAN_FAILED_AT, MEMBERS.jordan, {
  error_type: 'BACKEND_KEYERROR',
  error_message: "'platoon'",
  user_message: 'An internal server error occurred: KeyError',
  troubleshooting_steps: BACKEND_STEPS,
  context: {
    method: 'GET',
    path: '/api/v1/scheduling/shifts',
    query: '',
    source: 'backend',
    // format_traceback() returns None in production.
    traceback: null,
    reference: REFERENCE,
  },
});

const CLIENT_ROW = report('a41c7e20-6f3b-4c8e-8d21-0b9e7a6c5d01', JORDAN_FAILED_AT, MEMBERS.jordan, {
  error_type: 'API_SERVER_ERROR',
  error_message: 'HTTP 500: Internal server error',
  user_message: 'The server could not complete this request.',
  troubleshooting_steps: [
    'Try the action again in a moment',
    'Check the Error Monitoring page for related backend errors',
    'Contact your system administrator if it keeps happening',
  ],
  context: {
    source: 'frontend',
    page: '/scheduling',
    method: 'GET',
    action: 'Loading scheduling',
    path: '/scheduling/shifts',
    status: 500,
    error_code: 'LB-SYS-001',
  },
});

const REJECTION_ROW = report('c90e3b57-2a14-4f6d-b8c3-7e1d0a9f8e03', ago(3 * HOUR), MEMBERS.priya, {
  error_type: 'UNHANDLED_REJECTION',
  // Scrubbed in the browser before it was sent (scrubSensitive).
  error_message: 'Could not send the invitation to [email]',
  user_message: 'A background operation failed.',
  troubleshooting_steps: [
    'Reload the page and try again',
    'Report what you were doing when this happened to your administrator',
  ],
  context: { source: 'frontend', page: '/members/admin' },
});

const TASK_ROW = report('d1f5a2c8-7b39-4e0a-a6d4-3c2b1e0f9a04', zoned(zoneDay(-1), 21, 0).toISOString(), null, {
  error_type: 'SCHEDULED_TASK_FAILED',
  error_message: "Event reminders: (2013, 'Lost connection to MySQL server during query')",
  user_message: "The scheduled task 'Event reminders' failed for this department",
  troubleshooting_steps: [
    'The task runs again on its next schedule; check whether the next run succeeds.',
    // Production stores no traceback on the entry, so the advice points to the server log.
    "If it keeps failing, the server log has the traceback, under this task's name and the time of this entry.",
  ],
  context: { source: 'scheduled_task', task: 'Event reminders' },
});

const CRASH_ROW = report('e6a8b0d3-4c27-4b91-9f5e-8a7d6c5b4e05', SAM_BURST_AT, MEMBERS.sam, {
  error_type: 'UNCAUGHT_EXCEPTION',
  error_message: "Cannot read properties of undefined (reading 'quantity')",
  user_message: 'Something went wrong on this page.',
  troubleshooting_steps: [
    'Reload the page and try again',
    'Report what you were doing when this happened to your administrator',
  ],
  context: {
    source: 'frontend',
    page: '/inventory',
    filename: `${SHOWN_ORIGIN}/assets/InventoryPage-0000.js`,
    line: 1,
    column: 4821,
    occurrences: 37,
  },
});

const THROTTLED_ROW = report(
  'f2c4e6a8-1b3d-4f5a-8c7e-9d0b2a4c6e06',
  new Date(new Date(SAM_BURST_AT).getTime() + MINUTE).toISOString(),
  MEMBERS.sam,
  {
    error_type: 'REPORTING_THROTTLED',
    error_message:
      '212 further error report(s) were discarded by this client (212 over the rate cap, 0 over the queue bound)',
    user_message: 'Further errors occurred but were not individually reported (client rate cap).',
    troubleshooting_steps: [
      'A burst of errors hit this member — the surrounding entries show what',
      'Treat the count as a floor, not a total',
      'Check for a failing background poll or a repeated retry loop',
    ],
    context: {
      source: 'frontend',
      page: '/inventory',
      dropped: 212,
      dropped_by_rate_cap: 212,
      dropped_by_queue_overflow: 0,
    },
  }
);

const FORBIDDEN_ROW = report(
  '0a1b2c3d-5e6f-4a7b-8c9d-0e1f2a3b4c07',
  zoned(zoneDay(-4), 19, 40).toISOString(),
  MEMBERS.riley,
  {
    error_type: 'API_FORBIDDEN',
    error_message: 'HTTP 403: Request failed with status code 403',
    user_message: 'You do not have permission to perform this action.',
    troubleshooting_steps: [
      'Verify you are signed in with the correct account',
      'Ask an administrator to review the permissions on your role',
    ],
    context: {
      source: 'frontend',
      page: '/training/admin',
      method: 'GET',
      action: 'Loading training',
      path: '/training/requirements',
      status: 403,
      error_code: 'LB-PERM-001',
    },
  }
);

const CHUNK_ROW = report(
  '1b2c3d4e-6f7a-4b8c-9d0e-1f2a3b4c5d08',
  zoned(zoneDay(-6), 8, 5).toISOString(),
  MEMBERS.priya,
  {
    error_type: 'CHUNK_LOAD_ERROR',
    error_message: `Failed to fetch dynamically imported module: ${SHOWN_ORIGIN}/assets/ElectionsPage-0000.js`,
    user_message: 'Part of the application failed to load.',
    troubleshooting_steps: [
      'Reload the page to pick up the latest version',
      'This usually follows a deployment and clears on reload',
      'Contact your administrator if reloading does not resolve it',
    ],
    context: { source: 'frontend', page: '/elections' },
  }
);

const ERRORS: ErrorRecord[] = [
  CLIENT_ROW,
  SERVER_ROW,
  REJECTION_ROW,
  TASK_ROW,
  THROTTLED_ROW,
  CRASH_ROW,
  FORBIDDEN_ROW,
  CHUNK_ROW,
].sort((a, b) => b.created_at.localeCompare(a.created_at));

const BY_TYPE = ERRORS.reduce<Record<string, number>>(
  (counts, e) => ({ ...counts, [e.error_type]: (counts[e.error_type] ?? 0) + 1 }),
  {}
);

const shortId = (row: ErrorRecord) => row.id.split('-')[0] ?? '';

/** GET /errors/codes: catalog_entries(), as this tree's backend serves it. */
const ERROR_CODES = [
  {
    code: 'LB-AUTH-001',
    category: 'AUTH',
    title: 'Not signed in',
    description:
      'The request carried no session cookie or bearer token. The member is not logged in, or their browser did not send the session cookie.',
    resolution: [
      'Have the member sign in again.',
      'If it recurs immediately after login, check that the browser accepts cookies and that the site is accessed over the expected domain (cookies do not cross domains).',
    ],
  },
  {
    code: 'LB-AUTH-002',
    category: 'AUTH',
    title: 'Session expired or invalid',
    description:
      'A session token was presented but could not be validated — it has expired, was revoked (e.g. by a password change or logout on another device), or is malformed.',
    resolution: [
      'Have the member sign in again.',
      'If every user is affected at once, check whether SECRET_KEY was rotated — that invalidates all outstanding sessions.',
    ],
  },
  {
    code: 'LB-AUTH-003',
    category: 'AUTH',
    title: 'Account inactive',
    description: 'The credentials were correct, but the account is deactivated.',
    resolution: [
      'An administrator can reactivate the account from the Members page if the deactivation was unintended.',
    ],
  },
  {
    code: 'LB-AUTH-004',
    category: 'AUTH',
    title: 'Password change required',
    description:
      'The account is flagged to change its password (usually after an admin reset). Until the member changes it, every other action is blocked.',
    resolution: ['Have the member complete the password-change prompt shown after login.'],
  },
  {
    code: 'LB-AUTH-005',
    category: 'AUTH',
    title: 'MFA enrollment required',
    description:
      'The organization requires multi-factor authentication and this account has not enrolled yet. Only the MFA setup pages are reachable until enrollment completes.',
    resolution: [
      'Have the member finish MFA setup under My Account → Security.',
      'An administrator can temporarily lift the org-wide MFA requirement in Settings → Authentication → MFA Policy if needed.',
    ],
  },
  {
    code: 'LB-AUTH-006',
    category: 'AUTH',
    title: 'Incorrect username or password',
    description: 'Login failed because the credentials did not match.',
    resolution: [
      'Verify the username/email spelling.',
      'Use the password reset flow, or have an administrator reset the password.',
      'Repeated failures are rate limited — wait a minute before retrying (see LB-SYS-003).',
    ],
  },
  {
    code: 'LB-AUTH-007',
    category: 'AUTH',
    title: 'Invalid MFA verification code',
    description: 'The 6-digit authenticator code (or backup code) was wrong.',
    resolution: [
      'Codes rotate every 30 seconds — have the member re-enter the current code.',
      "If codes never work, the phone's clock is likely skewed; enable automatic time on the device.",
      'An administrator can reset MFA for the account so it can be re-enrolled.',
    ],
  },
  {
    code: 'LB-AUTH-008',
    category: 'AUTH',
    title: 'Missing security (CSRF) token',
    description:
      'A logged-in browser sent a state-changing request without its CSRF cookie. Usually a stale tab from before a new deployment, or a browser/extension stripping cookies.',
    resolution: [
      'Reload the page and retry the action.',
      'If it persists, sign out and back in.',
      'Check for browser extensions or privacy settings that block or strip cookies.',
    ],
  },
  {
    code: 'LB-AUTH-009',
    category: 'AUTH',
    title: 'Invalid security (CSRF) token',
    description:
      'The CSRF token sent by the browser did not match the one issued with the session — typically a stale tab whose session was replaced by a newer login.',
    resolution: [
      'Reload the page and retry the action.',
      'Close duplicate tabs of the app and sign in again if it persists.',
    ],
  },
  {
    code: 'LB-AUTH-010',
    category: 'AUTH',
    title: 'Self-registration disabled',
    description:
      'Someone attempted to self-register while registration is turned off (the default). Accounts are created by administrators.',
    resolution: [
      'An administrator should create the account from the Members page, or enable REGISTRATION_ENABLED if self-registration is intended.',
    ],
  },
  {
    code: 'LB-AUTH-011',
    category: 'AUTH',
    title: 'MFA challenge expired',
    description:
      'Too much time passed between entering the password and entering the MFA code, so the login attempt was discarded.',
    resolution: ['Have the member start the login again and enter the MFA code promptly.'],
  },
  {
    code: 'LB-AUTH-012',
    category: 'AUTH',
    title: 'Session refreshed by another tab',
    description:
      "Two requests refreshed the same session at once, usually two open tabs. One rotated the session's tokens first; the other is answered with this code instead of being treated as token theft. The browser already holds the new tokens.",
    resolution: [
      'Nothing to do: the app retries with the new session cookies.',
      'If a member sees it as an error, a reload picks up the new session.',
    ],
  },
  {
    code: 'LB-AUTH-013',
    category: 'AUTH',
    title: 'Re-verification required',
    description:
      'This action (an export, a security or policy change, an account-recovery change or a destructive member action) needs a recent re-verification on the current session. The member is signed in; they have not confirmed their identity again within the step-up window.',
    resolution: [
      'The app prompts for an authenticator code (or the password, for a member without MFA) and retries the action.',
      'Calling the API directly: POST /auth/step-up, then repeat the request within STEPUP_WINDOW_MINUTES.',
    ],
  },
  {
    code: 'LB-PERM-001',
    category: 'PERM',
    title: 'Insufficient permissions',
    description: 'The member is signed in but their positions/rank do not grant the permission this action requires.',
    resolution: [
      'Confirm the member should have access.',
      "An administrator can review the permissions attached to the member's positions under Admin → Roles & Positions.",
    ],
  },
  {
    code: 'LB-VAL-001',
    category: 'VAL',
    title: 'Request validation failed',
    description:
      'The submitted data was rejected — a required field is missing, a value is out of range, or a format is wrong. The message lists the offending field(s).',
    resolution: [
      'Correct the highlighted fields and resubmit.',
      'If a seemingly valid form is rejected, note the exact field and message for the development team — the form and the server may disagree about what is required.',
    ],
  },
  {
    code: 'LB-ORG-001',
    category: 'ORG',
    title: 'Organization not found',
    description:
      "The member's account references an organization record that no longer exists. This indicates a data problem, not user error.",
    resolution: [
      "Escalate to the system administrator — the account's organization link needs to be repaired in the database.",
    ],
  },
  {
    code: 'LB-ORG-002',
    category: 'ORG',
    title: 'Module not enabled',
    description:
      'The request targeted a feature the department has switched off under Settings > Modules. This is a configuration choice, not a permission problem: the member may well hold the permission, and would regain access the moment the module is switched back on.',
    resolution: [
      'If the feature is wanted, an administrator turns it on under Settings > Modules.',
      'If it is not wanted, the request came from a stale browser tab, a bookmark, or a client that has not reloaded since the module was switched off — reload the page.',
    ],
  },
  {
    code: 'LB-SYS-001',
    category: 'SYS',
    title: 'Internal server error',
    description:
      'An unexpected failure occurred on the server. Its traceback is in the server log, and outside production on the Error Monitor entry as well.',
    resolution: [
      'Retry once; if it recurs, find the matching server-side entry on the Error Monitoring page, then the traceback in the server log at that time.',
      'Report the code, the time, and what the member was doing.',
    ],
  },
  {
    code: 'LB-SYS-002',
    category: 'SYS',
    title: 'Database temporarily unavailable',
    description:
      'The server could not reach its database — typically during a restart, failover, or an outage. The request was not processed.',
    resolution: [
      'Wait a moment and retry — restarts clear in under a minute.',
      'If it persists, check that the MySQL container/service is running and reachable from the backend.',
    ],
  },
  {
    code: 'LB-SYS-003',
    category: 'SYS',
    title: 'Too many requests',
    description: 'The client exceeded a rate limit (e.g. repeated login attempts). Requests are temporarily rejected.',
    resolution: [
      'Wait a minute and try again.',
      'Many members behind one shared IP (station wifi) can trip IP-based limits together; note the time and affected users if this happens routinely.',
    ],
  },
  {
    code: 'LB-EVT-001',
    category: 'EVT',
    title: 'Event sign-in not available',
    description:
      "The kiosk/QR sign-in link could not be matched to an event that accepts sign-ins — the event doesn't exist, isn't held at that display's location, or doesn't have guest sign-in enabled. All of these answer identically on purpose, so the public endpoint can't be used to probe which events exist.",
    resolution: [
      'Confirm the kiosk/QR code belongs to the room the event is actually held in.',
      "Check the event has guest sign-in enabled and hasn't been deleted or moved.",
    ],
  },
  {
    code: 'LB-EVT-002',
    category: 'EVT',
    title: 'Check-in window closed',
    description:
      'The event exists, but check-in is not open right now — it opens shortly before the event starts and closes when the event ends. The message states which side was missed.',
    resolution: [
      "Verify the current time against the event's schedule.",
      'If the event ran long or started early, an event officer can record the attendance manually.',
    ],
  },
  {
    code: 'LB-EVT-003',
    category: 'EVT',
    title: 'Event sign-in daily limit reached',
    description:
      'This event hit its per-day ceiling on public sign-ins — a flood-protection cap, not a capacity setting on the event.',
    resolution: [
      'Record remaining attendees manually from the event page.',
      'If a genuinely large event hits this routinely, raise GUEST_CHECK_IN_DAILY_LIMIT.',
    ],
  },
  {
    code: 'LB-EVT-004',
    category: 'EVT',
    title: 'Kiosk display not found',
    description:
      'The public display/kiosk code in the URL does not match any configured display — mistyped, or the display was deleted and its code regenerated.',
    resolution: [
      'Re-open the display from Locations → Displays to get its current link/QR code and update the kiosk bookmark.',
    ],
  },
  {
    code: 'LB-EVT-005',
    category: 'EVT',
    title: 'Badge check-in not turned on for this room',
    description:
      "A member ID card was tapped at a room kiosk that does not accept card taps — badge check-in is off for that room, or the department's NFC ID Cards integration is off.",
    resolution: [
      'Turn on badge check-in for the room on Check-In QR Codes, and NFC ID Cards under Settings → Integrations.',
      "Until then, members check in by tapping the room's NFC tag or scanning its QR code with their phone.",
    ],
  },
  {
    code: 'LB-EVT-006',
    category: 'EVT',
    title: 'Guest must be signed in by staff',
    description:
      'The event adds its guests to the prospective members pipeline, so the kiosk only signs in visitors it recognises as active applicants (by the email they type). A visitor it does not recognise is asked to see a member of staff instead of being added to the pipeline from an anonymous form.',
    resolution: [
      'Sign the visitor in from the event page, or add them as an applicant first and have them scan again.',
      'If walk-ins should sign themselves in, turn off "Add guests to the prospective members pipeline" on the event.',
    ],
  },
  {
    code: 'LB-UPLD-001',
    category: 'UPLD',
    title: 'File too large',
    description: 'The uploaded file exceeds the size limit for this upload type; the message states the limit.',
    resolution: [
      'Compress or resize the file (photos and PDFs usually shrink well) and retry.',
      'For document archives, split the upload into parts.',
    ],
  },
  {
    code: 'LB-UPLD-002',
    category: 'UPLD',
    title: 'File type not allowed',
    description:
      "The file's type (checked by content, not just extension) is not accepted for this upload. A renamed file keeps its real type and is still rejected.",
    resolution: [
      'Convert the file to one of the types the message lists and retry.',
      'If the file looks like the right type, it may be corrupted — re-export it from the source application.',
    ],
  },
  {
    code: 'LB-UPLD-003',
    category: 'UPLD',
    title: 'Upload validation unavailable',
    description:
      'The server-side file inspection used to vet uploads is temporarily unavailable, so the upload was refused rather than accepted unchecked.',
    resolution: [
      'Retry in a few minutes.',
      'If it persists, check the backend logs — the file-type inspection dependency (libmagic) may be missing or failing.',
    ],
  },
  {
    code: 'LB-UPLD-004',
    category: 'UPLD',
    title: 'File rejected by malware scan',
    description:
      'The department scans uploaded files with ClamAV and the scanner identified this one as malicious. Nothing was stored, and the rejection was recorded in the audit log with the signature name.',
    resolution: [
      'Do not retry with the same file. Obtain a fresh copy from its source (re-download the certificate, or take a new photo).',
      'If the file is believed clean, an administrator can find the signature in the audit log (upload_malware_detected) and report a false positive to ClamAV.',
    ],
  },
  {
    code: 'LB-UPLD-005',
    category: 'UPLD',
    title: 'Malware scan unavailable',
    description:
      'Malware scanning is enabled for this upload but the ClamAV daemon could not be reached or did not answer in time, so the file was refused rather than stored unscanned.',
    resolution: [
      'Retry in a few minutes.',
      'If it persists, check the clamav container is running and healthy (it can take several minutes to load signatures after a restart) and that CLAMAV_HOST / CLAMAV_PORT point at it.',
    ],
  },
  {
    code: 'LB-UPLD-006',
    category: 'UPLD',
    title: 'File storage unavailable',
    description:
      'The department keeps its files in its own S3 or MinIO bucket and the bucket could not be reached or refused the request, so the file was not stored or read. Files are never written anywhere else instead.',
    resolution: [
      'Retry in a few minutes.',
      'If it persists, an administrator should check the bucket, its credentials and its endpoint under Organization Settings > File Storage and run Test and switch to S3 again.',
    ],
  },
  {
    code: 'LB-ONBD-001',
    category: 'ONBD',
    title: 'Onboarding already completed',
    description:
      'Someone opened the first-run onboarding flow on a system that has already been set up. Onboarding runs once; the endpoints lock afterwards.',
    resolution: [
      'Use the normal login page — the system is already set up.',
      'Settings changed since setup are managed under Organization Settings, not by re-running onboarding.',
    ],
  },
  {
    code: 'LB-ONBD-002',
    category: 'ONBD',
    title: 'Onboarding session invalid or expired',
    description:
      "The onboarding wizard's session is missing, invalid, or idle past its 30-minute limit. Saved progress is retained.",
    resolution: ['Refresh the page to start a new session and continue from the saved step.'],
  },
  {
    code: 'LB-MSG-001',
    category: 'MSG',
    title: 'Messaging service not configured',
    description:
      'The requested delivery channel (email, SMS, or push notifications) is not configured on this server, so nothing could be sent.',
    resolution: [
      'Enable and configure the channel in the deployment environment (EMAIL_ENABLED / TWILIO_ENABLED / PUSH_ENABLED plus their credentials — see .env.example.full).',
    ],
  },
  {
    code: 'LB-INT-001',
    category: 'INT',
    title: 'Integration not configured',
    description:
      'The requested third-party integration (e.g. Cal.com, Salesforce) has no credentials configured, so the sync or lookup could not run.',
    resolution: [
      "Add the integration's API credentials under Admin → Integrations (or the deployment environment) and retry.",
    ],
  },
  {
    code: 'LB-SCHED-001',
    category: 'SCHED',
    title: 'Driver not qualified for this apparatus',
    description:
      "The member does not hold the EVOC certification the shift's apparatus requires, so they cannot be seated as its driver. This is a safety block, not a permissions problem — it applies to officer assignment and member self-signup alike.",
    resolution: [
      "Record the member's EVOC certification on the apparatus's Operators tab, or link the certifying training program to the EVOC level under Settings → EVOC Levels so completion adds it automatically.",
      'For a parade or special event where an uncertified member may legitimately drive, request a driver qualification exception (Scheduling → Qualifications → Driver exceptions); a chief other than the requester must approve it.',
      "To make the check advisory rather than blocking for the whole department, turn off 'Enforce EVOC for drivers' in Scheduling → Settings → General.",
    ],
  },
  {
    code: 'LB-SCHED-002',
    category: 'SCHED',
    title: 'Shift exchange partner not qualified for the seat',
    description:
      "In a two-way shift exchange each member takes the other's seat, so each must be cleared for that seat's position — the same rule as signing up for it. One of the two is not, so the exchange would put an unqualified member in the seat.",
    resolution: [
      'Exchange with a member who is cleared for the seat: the exchange picker on My Shifts lists only qualifying pairs.',
      'If the member should be cleared, record the rank, qualification or completed training that grants the position.',
      'For a deliberate one-off, a duty officer can approve the request with the qualification override; the override is recorded on the request and in the audit log.',
    ],
  },
  {
    code: 'LB-DOC-001',
    category: 'DOC',
    title: 'Folder would open to full administrators only',
    description:
      "The folder's access settings, together with those of the folders above it, admit no active member except full administrators: nobody holds the permission it requires, or the positions it names are vacant. Nothing was saved.",
    resolution: [
      'Choose a permission or position that members actually hold, or loosen a restriction on a folder above it.',
      'If the folder is meant for full administrators only, confirm when the Documents screen asks, and it is saved as it is.',
    ],
  },
  {
    code: 'LB-FIN-001',
    category: 'FIN',
    title: 'QuickBooks export would resend imported payments',
    description:
      'A QuickBooks export asked to include payments already sent, and some of them went out in a file the Treasurer confirmed was imported into QuickBooks. Importing them again would post them twice. No file was produced.',
    resolution: [
      'Leave out payments already sent, unless the earlier entries were deleted in QuickBooks.',
      'If they were, confirm when the QuickBooks Export screen asks, and the file is produced with them.',
    ],
  },
  {
    code: 'LB-SCHED-003',
    category: 'SCHED',
    title: 'Seat is not on this shift',
    description:
      "A member can only be placed in a seat the shift itself names. A department's own seats (Scheduling → Position Names) are accepted wherever a shift, template or apparatus carries them; this one is not among the shift's seats, so there is nothing to put the member in. Built-in seats on a shift that names no seats are unaffected.",
    resolution: [
      'Pick one of the seats the shift lists, or add the seat to the shift (or to the template or apparatus it is built from) first.',
      'For a standing shift, the seat must be a built-in seat or one the department has defined under Position Names or on a template or apparatus.',
    ],
  },
  {
    code: 'LB-SCHED-004',
    category: 'SCHED',
    title: 'Nothing grants this custom seat',
    description:
      "The seat is one of the department's own, and no rank, certification, training program or open position grants it, so no member is eligible for it. A member cannot sign up for it; a scheduling manager may seat somebody in it with an override.",
    resolution: [
      "Grant the seat: add it to a rank's eligible positions, map a certification to it under Scheduling → Position Names, or add it to the open positions list.",
      'For a one-off, a member holding scheduling.manage can assign the member anyway with the officer override and a reason; the override is recorded on the assignment and in the audit log.',
    ],
  },
  {
    code: 'LB-API-400',
    category: 'API',
    title: 'Request rejected',
    description: 'The server rejected the request as invalid for this resource; the message explains why.',
    resolution: ['Follow the message; correct the input and retry.'],
  },
  {
    code: 'LB-API-401',
    category: 'API',
    title: 'Authentication required',
    description: 'The action requires being signed in.',
    resolution: ['Have the member sign in and retry.'],
  },
  {
    code: 'LB-API-403',
    category: 'API',
    title: 'Access denied',
    description: 'The member is signed in but not allowed to perform this action.',
    resolution: ["Review the member's positions and permissions if access is expected."],
  },
  {
    code: 'LB-API-404',
    category: 'API',
    title: 'Not found',
    description: "The requested record does not exist or is not visible to this member's organization.",
    resolution: [
      'Verify the record still exists (it may have been deleted).',
      'Check the member is signed in to the correct account.',
    ],
  },
  {
    code: 'LB-API-409',
    category: 'API',
    title: 'Conflict with current state',
    description: "The action conflicts with the record's current state (e.g. already checked in, already exists).",
    resolution: ['Refresh the page to load the current state.'],
  },
  {
    code: 'LB-API-422',
    category: 'API',
    title: 'Unprocessable request',
    description: 'The request body could not be validated.',
    resolution: ['Correct the highlighted fields and resubmit.'],
  },
  {
    code: 'LB-API-429',
    category: 'API',
    title: 'Too many requests',
    description: 'A rate limit was exceeded.',
    resolution: ['Wait a minute and retry.'],
  },
  {
    code: 'LB-API-500',
    category: 'API',
    title: 'Server error',
    description: 'The server failed while handling the request.',
    resolution: ['Check the Error Monitoring page for the matching entry.'],
  },
  {
    code: 'LB-API-502',
    category: 'API',
    title: 'Bad gateway',
    description: 'The reverse proxy could not reach the backend — the backend is down or restarting.',
    resolution: ['Check that the backend container/service is running.'],
  },
  {
    code: 'LB-API-503',
    category: 'API',
    title: 'Service unavailable',
    description: 'The server (or a dependency such as the database) is temporarily unavailable.',
    resolution: ['Wait a moment and retry; check service health if it persists.'],
  },
];

// ── Platform analytics, as get_platform_analytics computes it ──

const TOTAL_MEMBERS = 40;
const ACTIVE_MEMBERS = 29;

/** Members by the local day of their latest sign-in, oldest day first. */
const LATEST_SIGN_IN = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 2, 1, 1, 2, 1, 3, 2, 4, 5];
if (LATEST_SIGN_IN.reduce((a, b) => a + b, 0) !== ACTIVE_MEMBERS) {
  throw new Error('each active member signs in on exactly one day of the trend');
}

const lastActivity = (daysAgo: number, hour: number) => zoned(zoneDay(-daysAgo), hour, 0).toISOString();

const ANALYTICS = {
  totalUsers: TOTAL_MEMBERS,
  activeUsers: ACTIVE_MEMBERS,
  inactiveUsers: TOTAL_MEMBERS - ACTIVE_MEMBERS,
  newUsersLast30Days: 3,
  adoptionRate: Math.round((ACTIVE_MEMBERS / TOTAL_MEMBERS) * 1000) / 10,
  loginTrend: LATEST_SIGN_IN.map((count, i) => ({ date: dayKey(zoneDay(i - 29)), count })),
  modules: [
    { name: 'Events', enabled: true, recordCount: 58, lastActivity: lastActivity(1, 16) },
    { name: 'Training', enabled: true, recordCount: 412, lastActivity: lastActivity(1, 20) },
    { name: 'Scheduling', enabled: true, recordCount: 236, lastActivity: lastActivity(2, 9) },
    { name: 'Inventory', enabled: true, recordCount: 318, lastActivity: lastActivity(2, 15) },
    { name: 'Meetings', enabled: true, recordCount: 14, lastActivity: lastActivity(6, 19) },
    { name: 'Elections', enabled: true, recordCount: 2, lastActivity: lastActivity(41, 10) },
    { name: 'Documents', enabled: true, recordCount: 12, lastActivity: lastActivity(9, 11) },
    { name: 'Forms', enabled: true, recordCount: 27, lastActivity: lastActivity(3, 7) },
  ],
  totalEvents: 56,
  eventsLast30Days: 7,
  totalCheckIns: 612,
  trainingHoursLast30Days: 186.5,
  formsSubmittedLast30Days: 9,
  errorsLast7Days: ERRORS.length,
  errorTrend: Array.from({ length: 7 }, (_, i) => {
    const date = dayKey(zoneDay(i - 6));
    return { date, count: ERRORS.filter((e) => localDay(e.created_at) === date).length };
  }),
  topErrorTypes: BY_TYPE,
  totalDocuments: 12,
  documentsLast30Days: 2,
  generatedAt: new Date().toISOString(),
};

// ── Department setup, as get_setup_checklist builds it ──

interface ChecklistItem {
  key: string;
  title: string;
  description: string;
  path: string;
  category: string;
  is_complete: boolean;
  count: number;
  required: boolean;
  kind: 'auto' | 'review';
}

const auto = (
  key: string,
  title: string,
  description: string,
  path: string,
  category: string,
  count: number,
  isComplete: boolean,
  required: boolean
): ChecklistItem => ({
  key,
  title,
  description,
  path,
  category,
  is_complete: isComplete,
  count,
  required,
  kind: 'auto',
});

const checklist = (acknowledged: Set<string>) => {
  const items: ChecklistItem[] = [
    // Counts every account in the organization, the retired ones included.
    auto(
      'members',
      'Add Department Members',
      'Import or manually add your department roster. Members need accounts to use the system.',
      '/members/admin',
      'essential',
      47,
      true,
      true
    ),
    auto(
      'roles',
      'Review Roles & Permissions',
      'Verify role assignments and fine-tune permissions for each role in your department.',
      '/settings/roles',
      'essential',
      14,
      true,
      true
    ),
    auto(
      'apparatus',
      'Set Up Apparatus & Vehicles',
      'Define your apparatus with unit numbers, types, and crew positions for shift staffing.',
      '/apparatus',
      'essential',
      6,
      true,
      true
    ),
    auto(
      'locations',
      'Set Up Stations & Locations',
      'Add your stations and rooms for event check-in, scheduling, and resource management.',
      '/locations',
      'essential',
      3,
      true,
      true
    ),
    {
      key: 'org_settings',
      title: 'Review Organization Settings',
      description: 'Verify department contact info, membership ID format, and contact visibility preferences.',
      path: '/settings',
      category: 'essential',
      is_complete: acknowledged.has('org_settings'),
      count: 0,
      required: true,
      kind: 'review',
    },
    {
      key: 'modules',
      title: 'Review Enabled Modules',
      description: 'Enable the modules your department needs: training, scheduling, inventory, forms, and more.',
      path: '/settings?tab=modules',
      category: 'essential',
      is_complete: acknowledged.has('modules'),
      count: enabledModules().length,
      required: true,
      kind: 'review',
    },
    auto(
      'members_signed_in',
      'Get Members Signed In',
      'Send member logins and confirm they can sign in. Adding a member to the roster does not give them access on its own.',
      '/members/admin',
      'essential',
      40,
      true,
      true
    ),
    auto(
      'documents',
      'Upload SOPs & Policies',
      'Add your standard operating procedures, bylaws, and policy documents so members can find them in one place.',
      '/documents',
      'essential',
      12,
      true,
      true
    ),
    auto(
      'events',
      'Schedule Your First Event',
      'Create a drill, business meeting, or training so members have something to RSVP to and check in against.',
      '/events',
      'essential',
      58,
      true,
      true
    ),
    auto(
      'mfa',
      'Enable Multi-Factor Authentication',
      'Turn on MFA for administrators. This system holds protected health information, and admin accounts are the highest-value target.',
      '/account?tab=security',
      'essential',
      9,
      true,
      true
    ),
    auto(
      'scheduling',
      'Create Shift Templates',
      'Define reusable shift templates (Day Shift, Night Shift, etc.) for faster schedule building.',
      '/scheduling/admin/planning/templates',
      'scheduling',
      3,
      true,
      false
    ),
    auto(
      'training',
      'Set Up Training Courses & Requirements',
      'Create training courses, set certification requirements, and define expiration periods.',
      '/training/admin',
      'training',
      11,
      true,
      false
    ),
    auto(
      'training_requirements',
      'Add Training Requirements',
      'Define mandatory training requirements such as state certifications, NFPA standards, and department-specific courses.',
      '/training/admin?page=setup&tab=requirements',
      'training',
      0,
      false,
      false
    ),
    auto(
      'inventory',
      'Set Up Inventory Categories',
      'Create equipment categories (PPE, tools, uniforms, etc.) so items can be tracked and assigned to members.',
      '/inventory/admin',
      'inventory',
      7,
      true,
      false
    ),
    auto(
      'forms',
      'Create Custom Forms',
      'Build forms for shift checkouts, equipment inspections, surveys, and other data collection.',
      '/forms',
      'forms',
      4,
      true,
      false
    ),
    // Never complete: the backend hard-codes is_complete=False for this step.
    auto(
      'integrations',
      'Set Up Integrations',
      'Connect the outside services your department uses, such as a calendar feed, Slack or a webhook.',
      '/integrations',
      'integrations',
      0,
      false,
      false
    ),
  ];
  return {
    items,
    completed_count: items.filter((i) => i.is_complete).length,
    total_count: items.length,
    enabled_modules: enabledModules(),
  };
};

const PROFILE = {
  name: DEPARTMENT,
  short_name: 'OFD',
  timezone: ZONE,
  phone: '(217) 555-0140',
  email: 'contact@example.com',
  website: '',
  county: '',
  founded_year: null,
  logo: null,
  mailing_address: { line1: '400 Station Street', line2: '', city: 'Oakville', state: 'IL', zip: '62999' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
};

// ── State ──

interface State {
  acknowledged: Set<string>;
  acknowledgements: { key: string; acknowledged: string | null; body: unknown }[];
  errorQueries: string[];
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  acknowledged: new Set(['modules']),
  acknowledgements: [],
  errorQueries: [],
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

function errorsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/errors\/?/, '');
  if (request.method() !== 'GET') return refuse(route, request, `/errors/${path}`);
  if (path === '') {
    const type = url.searchParams.get('error_type');
    state.errorQueries.push(type ?? 'all');
    const rows = type ? ERRORS.filter((e) => e.error_type === type) : ERRORS;
    return json(route, { errors: rows.slice(0, 100), total: rows.length });
  }
  if (path === 'stats') {
    return json(route, { total: ERRORS.length, by_type: BY_TYPE, recent_errors: ERRORS.slice(0, 5) });
  }
  if (path === 'codes') return json(route, { codes: ERROR_CODES });
  state.unmocked.add(`GET /errors/${path}`);
  return route.fallback();
}

// ── Dana's own record ──

const OWNER_ME = {
  ...TEST_USER,
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  last_name: OWNER.last,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
  permissions: ['*'],
  mfa_enabled: true,
  passkey_count: 0,
};

async function mockMonitoring(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: ['*'] });
  // Every read that reaches here was answered by no route of this guide's and
  // would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The routes below are registered later, so they win where they overlap.
  await page.route(
    (url) => url.pathname === '/api/v1/errors' || url.pathname.startsWith('/api/v1/errors/'),
    (route) => errorsRoute(route, route.request())
  );
  await page.route('**/api/v1/platform-analytics', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/platform-analytics');
    return json(route, ANALYTICS);
  });
  await page.route('**/api/v1/organization/setup-checklist', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/setup-checklist');
    return json(route, checklist(state.acknowledged));
  });
  await page.route('**/api/v1/organization/setup-checklist/*/acknowledge**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = url.pathname.split('/').at(-2) ?? '';
    if (request.method() !== 'POST') return refuse(route, request, url.pathname);
    const acknowledged = url.searchParams.get('acknowledged');
    state.acknowledgements.push({ key, acknowledged, body: request.postDataJSON() });
    if (acknowledged === 'true') state.acknowledged.add(key);
    else state.acknowledged.delete(key);
    return json(route, { item_key: key, acknowledged: acknowledged === 'true' });
  });
  // The shell's integration reads, as 03-admin-06-integrations left them: the
  // calendar feed and the webhook connected, no weather alerts.
  await page.route('**/api/v1/integrations/connected', (route) =>
    json(
      route,
      ['ical', 'generic-webhook'].map((type) => ({ integration_type: type, status: 'connected', enabled: true }))
    )
  );
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, OWNER_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours of its own. ──
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NOTHING_WAITING));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 0,
      totalEntries: 0,
      approvedHours: 0,
      approvedEntries: 0,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route(`**/api/v1/inventory/users/${OWNER.id}/inventory**`, (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/users/property-return-reminders/overdue', (route) =>
    json(route, { overdue_count: 0, members: [] })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: true, pending: 0 })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/scheduling/settings**', (route) =>
    json(route, {
      platoons_enabled: false,
      require_end_of_shift_checks: false,
      call_tracking: { mode: 'detailed', call_types: [] },
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      open_ended_shift_cushion_hours: 12,
    })
  );
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/** The plain round logo 02-setup-01-organization uploaded. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-07-monitoring', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockMonitoring(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
  const group = (label: string) =>
    nav.locator(`button[aria-controls="submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-')}"]`);
  const openGroup = async (label: string) => {
    const button = group(label);
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
  };
  const section = (name: string) => main.getByRole('heading', { name, level: 2, exact: true });
  const details = (row: ErrorRecord) =>
    main.getByRole('button', { name: `View details of ${row.error_type} ${shortId(row)}`, exact: true });
  const detailPanel = (row: ErrorRecord) => main.locator(`[id="error-details-${row.id}"]`);
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '03-admin-07-monitoring', async (shot) => {
    // ── Platform Analytics ──

    await shot('intro', async () => {
      await expect(navButton('Department Setup')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('analytics-adoption', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Platform Analytics'));
      await page.waitForURL('**/admin/platform-analytics');
      await main.getByRole('heading', { name: 'Platform Analytics', level: 1 }).waitFor();
      await expect(main.getByText('72.5%', { exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('analytics-trend', async () => {
      const chart = main.getByRole('heading', { name: 'Latest Sign-In by Day (30 Days)', level: 3 });
      await centre(page, chart);
    });

    await shot('analytics-modules', async () => {
      await centre(page, section('Module Usage'));
      await expect(main.getByText(/^Last activity:/)).toHaveCount(ANALYTICS.modules.length);
    });

    await shot('analytics-activity', async () => {
      await centre(page, section('Operational Activity'));
      await expect(main.getByText('186.5', { exact: true })).toBeVisible();
    });

    await shot('analytics-health', async () => {
      await centre(page, section('System Health'));
      await page.waitForTimeout(2500);
      await centre(page, section('Content & Documents'));
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: 'Platform Analytics', level: 1 }));
      await expect(main.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
    });

    // ── Error Monitor ──

    await shot('errors-open', async () => {
      await tap(page, navButton('Error Monitor'));
      await page.waitForURL('**/admin/errors');
      await main.getByRole('heading', { name: 'Error Monitor', level: 1 }).waitFor();
      await expect(details(CLIENT_ROW)).toBeVisible();
      await settle(page);
    });

    await shot('errors-sources', async () => {
      await centre(page, details(CRASH_ROW));
      await page.waitForTimeout(2000);
      await centre(page, details(CLIENT_ROW));
    });

    await shot('errors-pair', async () => {
      await tap(page, details(CLIENT_ROW));
      await expect(detailPanel(CLIENT_ROW)).toContainText('GET /scheduling/shifts → 500 [LB-SYS-001]');
      await page.waitForTimeout(1500);
      await tap(page, details(SERVER_ROW));
      await expect(detailPanel(SERVER_ROW)).toContainText(REFERENCE);
      await centre(page, detailPanel(SERVER_ROW));
    });

    await shot('errors-traceback', async () => {
      await expect(detailPanel(SERVER_ROW).getByText('Server traceback')).toHaveCount(0);
      await centre(page, detailPanel(SERVER_ROW).getByText(REFERENCE, { exact: true }));
    });

    const filter = main.getByLabel('Filter:');

    await shot('errors-task', async () => {
      await centre(page, filter);
      await choose(page, filter, 'SCHEDULED_TASK_FAILED');
      await expect.poll(() => state.errorQueries.at(-1)).toBe('SCHEDULED_TASK_FAILED');
      await expect(details(CLIENT_ROW)).toHaveCount(0);
      await tap(page, details(TASK_ROW));
      await expect(detailPanel(TASK_ROW)).toContainText(TASK_ROW.error_message);
      await expect(detailPanel(TASK_ROW)).toContainText('Scheduled task: Event reminders');
      await expect(main.getByText('Scheduled task', { exact: true })).toBeVisible();
      await centre(page, detailPanel(TASK_ROW));
    });

    await shot('errors-burst', async () => {
      await centre(page, filter);
      await choose(page, filter, 'all');
      await expect.poll(() => state.errorQueries.at(-1)).toBe('all');
      await expect(main.getByText('×37', { exact: true })).toBeVisible();
      await centre(page, details(CRASH_ROW));
      await page.waitForTimeout(2500);
      await tap(page, details(THROTTLED_ROW));
      await expect(detailPanel(THROTTLED_ROW)).toContainText(THROTTLED_ROW.error_message);
      await centre(page, detailPanel(THROTTLED_ROW));
    });

    await shot('errors-privacy', async () => {
      await centre(page, details(REJECTION_ROW));
      await tap(page, details(REJECTION_ROW));
      const scrubbed = detailPanel(REJECTION_ROW).getByText(REJECTION_ROW.error_message, { exact: true });
      await expect(scrubbed).toBeVisible();
    });

    await shot('errors-suggestions', async () => {
      await page.waitForTimeout(1000);
      await centre(page, main.getByRole('heading', { name: 'Error Monitor', level: 1 }));
    });

    await shot('errors-codes', async () => {
      await expect(main.getByRole('button', { name: 'Export Errors', exact: true })).toBeVisible();
      await page.waitForTimeout(2500);
      const reference = main.getByRole('button', { name: `Error Code Reference (${ERROR_CODES.length} codes)` });
      await centre(page, reference);
      await tap(page, reference);
      const search = main.getByRole('searchbox', { name: 'Search error codes', exact: true });
      await tap(page, search);
      await search.pressSequentially('LB-SYS-001', { delay: 60 });
      await expect(main.getByText('Internal server error', { exact: true })).toBeVisible();
      await centre(page, search);
      await noDevOrigin();
    });

    // ── Department Setup ──

    await shot('setup-open', async () => {
      await tap(page, navButton('Department Setup'));
      await page.waitForURL('**/setup');
      await main.getByRole('heading', { name: 'Department Setup', level: 1 }).waitFor();
      await expect(main.getByText(/^13 \/ 16 steps$/)).toBeVisible();
      await settle(page);
    });

    await shot('setup-auto', async () => {
      await centre(page, main.getByRole('button', { name: /^Get Members Signed In/ }));
      await page.waitForTimeout(2000);
      await centre(page, main.getByRole('heading', { name: 'Module Configuration', level: 2 }));
    });

    await shot('setup-review', async () => {
      const mark = main.getByRole('button', { name: 'Mark Review Organization Settings as reviewed', exact: true });
      await centre(page, mark);
      await page.waitForTimeout(800);
      await tap(page, mark);
      await expect
        .poll(() => state.acknowledgements)
        .toEqual([{ key: 'org_settings', acknowledged: 'true', body: null }]);
      await expect(page.getByText('“Review Organization Settings” marked reviewed')).toBeVisible();
      await centre(page, main.getByRole('heading', { name: 'Department Setup', level: 1 }));
      await expect(main.getByText(/^14 \/ 16 steps$/)).toBeVisible();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
