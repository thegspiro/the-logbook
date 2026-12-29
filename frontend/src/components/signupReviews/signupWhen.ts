import type { SignupReviewItem } from '../../types/signupReview';
import { formatDate, formatTime } from '../../utils/dateFormatting';

/** The date a sign-up was for, with its times when the import gave them. */
export const signupWhen = (item: SignupReviewItem, tz: string): string =>
  item.has_times
    ? `${formatDate(item.starts_at, tz)}, ${formatTime(item.starts_at, tz)} to ${formatTime(item.ends_at, tz)}`
    : formatDate(item.starts_at, tz);
