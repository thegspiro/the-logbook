/**
 * A year in its year-end close still takes late requests until it is locked
 * (owner decision 2026-12-18), so the request forms offer it, named as closing.
 */

import { describe, it, expect } from 'vitest';
import { fiscalYearOptionLabel } from './fiscalYearLabel';
import type { FiscalYearOption } from '../types';

const year = (status: FiscalYearOption['status']): FiscalYearOption => ({ id: 'fy-1', name: 'FY 2026', status });

describe('fiscalYearOptionLabel', () => {
  it('names a year that is closing', () => {
    expect(fiscalYearOptionLabel(year('closed'))).toBe('FY 2026 (Closing)');
  });

  it('leaves an active or draft year as its name', () => {
    expect(fiscalYearOptionLabel(year('active'))).toBe('FY 2026');
    expect(fiscalYearOptionLabel(year('draft'))).toBe('FY 2026');
  });
});
