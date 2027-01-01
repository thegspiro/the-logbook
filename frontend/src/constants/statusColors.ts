/**
 * Status colours that only pages loaded on demand read. enums.ts is downloaded
 * before the first page can draw, so these stay out of it.
 */
import { Standing } from './enums';
import type { ConsentStatus } from './enums';

export const ASSIGNMENT_STATUS_COLORS: Record<string, string> = {
  assigned: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  confirmed: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  declined: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
  pending: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  cancelled: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
  no_show: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
  // Synthetic status for past shifts derived from attendance records when no
  // ShiftAssignment row exists (e.g. walk-on attendance).
  completed: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/20',
};

export const REQUEST_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  denied: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  cancelled: 'bg-gray-500/10 text-gray-700 dark:text-gray-300 border-gray-500/20',
};

export const CONSENT_STATUS_COLORS: Record<ConsentStatus, string> = {
  granted: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  declined: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  not_answered: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border-amber-500/20',
};

/**
 * The text colour of a figure that carries a member's standing. One map for
 * every screen that colours by the server's classification (the compliance
 * matrix, both forecast tables), so the same member reads the same on each
 * (CLAUDE.md pitfall #29). AA contrast in both themes.
 */
export const STANDING_TEXT_COLORS: Record<Standing, string> = {
  [Standing.NON_COMPLIANT]: 'text-red-700 dark:text-red-300',
  [Standing.AT_RISK]: 'text-orange-700 dark:text-orange-300',
  [Standing.COMPLIANT]: 'text-green-700 dark:text-green-300',
  [Standing.NOT_APPLICABLE]: 'text-theme-text-muted',
  [Standing.EXEMPT]: 'text-theme-text-muted',
};

/** Badge classes per card status, matching the other maps here. */
export const NFC_CARD_STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400',
  suspended: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
  lost: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400',
  revoked: 'bg-theme-surface-secondary text-theme-text-secondary',
};

/** Shift history import: a draft under review, or committed to the schedule. */
export const HISTORY_IMPORT_STATUS_COLORS: Record<string, string> = {
  draft: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  committed: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
};

export const ATTENDANCE_WAIVER_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-900 dark:text-amber-300 border-amber-500/30',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/30',
  denied: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/30',
  withdrawn: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
  voided: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
  expired: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/30',
};
