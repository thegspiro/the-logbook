/**
 * App-wide configuration constants.
 *
 * Centralises magic numbers that were previously scattered across components
 * so they can be tuned in one place.
 */

// ============================================
// Network / API
// ============================================
export const API_TIMEOUT_MS = 30_000; // 30 seconds

/** How often the "No signal" screen checks whether the server can be reached again. */
export const SESSION_CHECK_RETRY_MS = 10_000;

/** The wait after a rate limit whose reply names none; the refresh limit counts over a minute. */
export const SESSION_CHECK_BUSY_WAIT_MS = 60_000;

/**
 * How often the election page asks whether a background ballot send has
 * finished. A send runs at roughly a second per member, so polling faster
 * buys nothing but requests.
 */
export const BALLOT_SEND_POLL_INTERVAL_MS = 2_000;

/**
 * Consecutive failed status checks tolerated before the page stops waiting.
 * One dropped request on a flaky connection must not read as a failed send:
 * the send itself is on the server and carries on regardless.
 */
export const BALLOT_SEND_POLL_MAX_FAILURES = 5;

// ============================================
// Pagination defaults
// ============================================
export const DEFAULT_PAGE_SIZE = 25;
/** How many past events the Events list and Past Events tab fetch at a time, newest first. */
export const PAST_EVENTS_PAGE_SIZE = 100;
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

// ============================================
// Auto-save
// ============================================
export const AUTO_SAVE_INTERVAL_MS = 30_000; // 30 seconds

/** Longest a cohort's remaining classes may be moved, either way; mirrors the API's limit. */
export const MAX_COHORT_SHIFT_DAYS = 14;

/**
 * How long a settings field waits after the last keystroke before it writes.
 * Long enough that typing a department name is one save rather than twenty,
 * short enough that a member who types and immediately navigates away has
 * still had the write dispatched.
 */
export const SETTINGS_AUTOSAVE_DEBOUNCE_MS = 600;

/**
 * Minimum time the settings autosave pill stays on "Saving…". A write that
 * resolves in 40ms would otherwise flash the pill through two states too fast
 * to read, which looks like a glitch rather than a save.
 */
export const SETTINGS_SAVE_MIN_VISIBLE_MS = 700;

// ============================================
// File uploads
// ============================================
export const MAX_AVATAR_SIZE = 5 * 1024 * 1024; // 5 MB
// 10 MB

// ============================================
// Member lookup (skills testing)
// ============================================
// The member picker is a *search*, never a listing: GET
// /training/skills-testing/candidates requires a fragment and caps its results,
// so no request returns the roster. These mirror the server's own limits and
// are shared by every picker that uses it — a client floor below the server's
// would send searches the API refuses.

/** Must not be below the endpoint's CANDIDATE_SEARCH_MIN_CHARS. */
export const MEMBER_SEARCH_MIN_CHARS = 2;
/** Mirrors CANDIDATE_SEARCH_MAX_RESULTS — used only to tell the user their
 *  search was truncated, never to trim results client-side. */
export const MEMBER_SEARCH_MAX_RESULTS = 15;
/** Long enough that typing a name is one request, not one per keystroke. */
export const MEMBER_SEARCH_DEBOUNCE_MS = 300;

/** Long enough that typing an amount is one shortfall check, not one per digit. */
export const GRANT_SHORTFALL_DEBOUNCE_MS = 400;

/** The same, for the check that tells a requester a restricted fund is short. */
export const FUND_SHORTFALL_DEBOUNCE_MS = 400;

/** Mirrors MAX_BULK_ELIGIBILITY_SHIFTS in the scheduling endpoints; a longer
 *  list is refused outright, not truncated. */
export const MAX_BULK_ELIGIBILITY_SHIFTS = 50;

/** Mirrors MAX_TRAINING_RECORDS_PAGE in the training endpoints: the most
 *  records GET /training/records returns in one request. */
export const TRAINING_RECORDS_PAGE_SIZE = 500;

// ============================================
// Events list urgency
// ============================================
// How the /events list decides an event is close enough to need the member's
// attention now. Both windows are deliberately the same length so a card can
// never say "Tomorrow" while the band stays silent about its RSVP deadline.

/** Inside this window an event's time reads as "Tonight" / "Tomorrow". */
export const EVENT_RELATIVE_LABEL_WINDOW_MS = 48 * 60 * 60 * 1000; // 48 hours
/** An unanswered RSVP whose deadline falls inside this window is urgent. */
export const EVENT_RSVP_DEADLINE_SOON_MS = 48 * 60 * 60 * 1000; // 48 hours
/**
 * How far ahead an unanswered mandatory event asks the member for a response,
 * when the organization has not set its own (`mandatory_rsvp_window_days` in
 * Events settings). A recurring mandatory series otherwise flags every future
 * occurrence at once. Bounds mirror `MANDATORY_RSVP_WINDOW_DAYS_*` in
 * backend/app/schemas/event.py.
 */
export const EVENT_MANDATORY_RSVP_WINDOW_DAYS = 60;
export const EVENT_MANDATORY_RSVP_WINDOW_MIN_DAYS = 1;
export const EVENT_MANDATORY_RSVP_WINDOW_MAX_DAYS = 365;
/**
 * Bounds and defaults for the outreach reminders' timing (Events settings →
 * Outreach Reminders). Mirror `DAYS_MIN`, `DAYS_MAX` and `DEFAULTS` in
 * backend/app/utils/outreach_reminders.py.
 */
export const OUTREACH_REMINDER_DAYS_MIN = 1;
export const OUTREACH_REMINDER_DAYS_MAX = 30;
export const OUTREACH_UNFILLED_ROLES_DEFAULT_DAYS_BEFORE = 3;
export const OUTREACH_CLOSEOUT_DEFAULT_DAYS_AFTER = 1;
/** How far back the list looks for mandatory events with no check-in. */
export const EVENT_MISSED_LOOKBACK_DAYS = 30;
/** Rows the "Needs You" band shows before collapsing the rest into a link. */
export const NEEDS_YOU_MAX_ROWS = 5;

// ============================================
// Training compliance
// ============================================

/**
 * A certification still valid but expiring inside this window reads as "Due
 * soon" rather than "Met" on the compliance matrix.
 *
 * Sixty days is a renewal lead time, not a display preference: it is roughly
 * how long a member needs to book a class and get the paperwork filed, so a
 * cert flagged here is still recoverable without a lapse in coverage.
 */
export const COMPLIANCE_EXPIRING_SOON_DAYS = 60;

/**
 * Days after an event ends before the dietary and accessibility answers on
 * its RSVPs are cleared. The backend job enforces RSVP_NEEDS_RETENTION_DAYS in
 * event_service.py; backend/tests/test_rsvp_needs_followup.py holds the two
 * equal, so what members are told is what happens.
 */
export const RSVP_NEEDS_RETENTION_DAYS = 30;

/** How long closing the dashboard's "Install The Logbook" banner hides it. */
export const INSTALL_BANNER_SNOOZE_DAYS = 30;

/**
 * An address a Wi-Fi network's sign-in page can answer in place of. Debian's
 * own connectivity check, which Raspberry Pi OS is built on; opened only when
 * somebody at a shared station taps "Connect to Wi-Fi".
 */
export const CAPTIVE_PORTAL_CHECK_URL = 'http://network-test.debian.org/nm';

/**
 * The paper setup checklist, a static file in `public/`. Printed from
 * `docs/print/department-setup-checklist.html`; see that file to rebuild it.
 */
export const SETUP_CHECKLIST_PDF_PATH = '/department-setup-checklist.pdf';
