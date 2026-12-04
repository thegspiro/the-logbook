/**
 * Link shortener rules the screens share. The checks mirror
 * `backend/app/services/short_link_service.py`, which is the authority: these
 * only save a round trip, and the server's answer is what is shown when the
 * two disagree.
 */

import type { ShortLink } from '../types';

export const MAX_DESTINATION_LENGTH = 2048;
export const MAX_TITLE_LENGTH = 200;
export const MIN_CODE_LENGTH = 3;
export const MAX_CODE_LENGTH = 64;

const CODE_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** The address to hand out: the server's path on the address in use now. */
export const shortUrl = (link: Pick<ShortLink, 'short_path'>, origin: string = window.location.origin): string =>
  `${origin}${link.short_path}`;

/** What is wrong with a destination, or null. */
export const destinationProblem = (value: string): string | null => {
  const text = value.trim();
  if (!text) return 'Enter the address the link goes to.';
  if (text.length > MAX_DESTINATION_LENGTH) return 'That address is too long.';
  if (/\s/.test(text)) return 'An address cannot contain spaces.';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'Enter a full address, starting with https://';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'The address must start with http:// or https://';
  if (url.username || url.password) return 'An address cannot contain a username or password.';
  return null;
};

/** What is wrong with a custom short name, or null. Blank is fine: one is generated. */
export const codeProblem = (value: string): string | null => {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (text.length < MIN_CODE_LENGTH) return `Use at least ${MIN_CODE_LENGTH} characters.`;
  if (text.length > MAX_CODE_LENGTH) return `Use at most ${MAX_CODE_LENGTH} characters.`;
  if (!CODE_PATTERN.test(text)) return 'Use letters, numbers and hyphens only, not starting or ending with a hyphen.';
  return null;
};

export type LinkState = 'live' | 'off' | 'expired';

export const linkState = (link: Pick<ShortLink, 'is_active' | 'is_live'>): LinkState =>
  link.is_live ? 'live' : link.is_active ? 'expired' : 'off';

export const LINK_STATE_LABELS: Record<LinkState, string> = {
  live: 'On',
  off: 'Off',
  expired: 'Expired',
};

export const LINK_STATE_BADGES: Record<LinkState, string> = {
  live: 'bg-green-100 text-green-900 dark:bg-green-900/50 dark:text-green-100',
  off: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
  expired: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
};

/** The windows the statistics screen offers, in days. */
export const STATS_RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 12 months' },
] as const;
