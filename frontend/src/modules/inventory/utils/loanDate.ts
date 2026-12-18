import { formatDateCustom } from '../../../utils/dateFormatting';

export const formatLoanDate = (date: string, timezone: string): string =>
  formatDateCustom(date, { month: 'short', day: 'numeric', year: 'numeric' }, timezone);
