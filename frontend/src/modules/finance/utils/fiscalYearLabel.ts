import { FiscalYearStatus, type FiscalYearOption } from '../types';

/**
 * A year's name on a request form, marked "(Closing)" while it is in its
 * year-end close: it still takes late requests until it is locked (owner
 * decision 2026-12-18), and the member should see it is the old year.
 */
export const fiscalYearOptionLabel = (year: FiscalYearOption): string =>
  year.status === FiscalYearStatus.CLOSED ? `${year.name} (Closing)` : year.name;
