/**
 * IP security badge colours that only its own tables read. enums.ts is
 * downloaded before the first page can draw, so these stay out of it.
 */

export const IP_EXCEPTION_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-500/10 text-yellow-900 dark:text-yellow-300 border-yellow-500/20',
  approved: 'bg-green-500/10 text-green-900 dark:text-green-300 border-green-500/20',
  rejected: 'bg-red-500/10 text-red-900 dark:text-red-300 border-red-500/20',
  expired: 'bg-gray-500/10 text-gray-900 dark:text-gray-300 border-gray-500/20',
  revoked: 'bg-orange-500/10 text-orange-900 dark:text-orange-300 border-orange-500/20',
};

export const COUNTRY_RISK_LEVEL_COLORS: Record<string, string> = {
  low: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  medium: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  high: 'bg-orange-500/10 text-orange-800 dark:text-orange-400 border-orange-500/20',
  critical: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
};
