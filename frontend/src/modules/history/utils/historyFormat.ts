/**
 * Display helpers for archive dates and the archive's own HTML.
 */

import DOMPurify from 'dompurify';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import type { DatePrecision } from '../types';

/**
 * A partial date as the archive knows it: "1962", "July 1962", "Jul 14, 1962",
 * each with "c." when the date is approximate. Calendar dates, so no timezone
 * is involved (see `formatCalendarDate`).
 */
export const formatPartialDate = (
  value: string | null | undefined,
  precision: DatePrecision | null | undefined,
  circa?: boolean | null
): string => {
  if (!value) return '';
  let text: string;
  if (precision === 'year') {
    text = value.slice(0, 4);
  } else if (precision === 'month') {
    text = formatCalendarDate(value, { year: 'numeric', month: 'long' });
  } else {
    text = formatCalendarDate(value);
  }
  return circa ? `c. ${text}` : text;
};

/** "Jul 4, 1911", or "1908 – Jun 1911" for something that ran over time. */
export const formatDateSpan = (item: {
  start_date: string | null;
  start_precision: DatePrecision;
  start_circa: boolean;
  end_date: string | null;
  end_precision: DatePrecision | null;
  end_circa: boolean;
}): string => {
  const start = formatPartialDate(item.start_date, item.start_precision, item.start_circa);
  const end = formatPartialDate(item.end_date, item.end_precision, item.end_circa);
  return end && end !== start ? `${start} – ${end}` : start;
};

/** A recording's length as m:ss, or h:mm:ss from an hour up. */
export const formatDuration = (seconds: number | null | undefined): string => {
  // A payload from before the field existed carries no length at all.
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** "1951–1972", from one service period. */
export const formatPeriod = (period: {
  start_date: string | null;
  start_precision: DatePrecision;
  start_circa: boolean;
  end_date: string | null;
  end_precision: DatePrecision;
  end_circa: boolean;
  is_ongoing: boolean;
}): string => {
  const start = formatPartialDate(period.start_date, period.start_precision, period.start_circa) || '?';
  if (period.is_ongoing) return `${start} – present`;
  const end = formatPartialDate(period.end_date, period.end_precision, period.end_circa);
  return end ? `${start} – ${end}` : start;
};

// Mirrors ALLOWED_TAGS in backend/app/utils/markdown_render.py; change them
// together. The server is the authority and cleans what it renders; this is
// the second line, so HTML that somehow reached the page unclean cannot run.
const ALLOWED_TAGS = [
  'p',
  'br',
  'hr',
  'strong',
  'em',
  's',
  'h1',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'code',
  'pre',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];
const ALLOWED_ATTR = ['href'];
const ALLOWED_URI = /^(?:https?|mailto):/i;

let purifier: ReturnType<typeof DOMPurify> | null = null;

const getPurifier = () => {
  if (purifier) return purifier;
  const instance = DOMPurify(window);
  instance.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') node.setAttribute('rel', 'noopener noreferrer');
  });
  purifier = instance;
  return instance;
};

export const sanitizeArchiveHtml = (html: string): string =>
  getPurifier().sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOWED_URI_REGEXP: ALLOWED_URI });

/** "a station", "an event type": a list's noun with the article it is said with. */
export const withArticle = (noun: string): string => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
