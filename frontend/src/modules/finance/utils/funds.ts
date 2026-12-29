import { formatCurrency } from '@/utils/currencyFormatting';
import { FundOverspendMode } from '../types';

const consequence = (mode: FundOverspendMode): string =>
  mode === FundOverspendMode.BLOCK
    ? 'The department does not allow a fund to be overspent, so it cannot be approved until the fund has enough.'
    : 'It can still be approved, and the approvers will see the shortfall.';

/** The request form's warning for a charge `over` past what its restricted fund has left, or null. */
export const fundOverspendWarning = (mode: FundOverspendMode, over: number): string | null => {
  if (over <= 0 || mode === FundOverspendMode.OFF) return null;
  return `This is ${formatCurrency(over)} more than the fund has left. ${consequence(mode)}`;
};

/**
 * The same warning without the amount, for a requester who may not read the
 * fund's figures (owner decision of 2026-12-28): the shortfall is the fund's
 * balance read backwards.
 */
export const fundOverspendWarningWithoutFigure = (mode: FundOverspendMode, short: boolean): string | null => {
  if (!short || mode === FundOverspendMode.OFF) return null;
  return `This is more than the fund has left. ${consequence(mode)}`;
};
