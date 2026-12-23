/** The Chief allows a first annual more than 13 months after entry, or undoes it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ScreeningLongGap } from '../types';

const listLongGaps = vi.fn();
const decideLongGap = vi.fn();
vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listLongGaps: (...a: unknown[]) => listLongGaps(...a) as unknown,
    decideLongGap: (...a: unknown[]) => decideLongGap(...a) as unknown,
  },
}));

import { FirstAnnualApprovalsPage } from './FirstAnnualApprovalsPage';

const gap = (overrides: Partial<ScreeningLongGap> = {}): ScreeningLongGap => ({
  record_id: 'gap-1',
  member_name: 'Alex Morgan',
  requirement_name: 'Annual Physical',
  entry_date: '2026-01-10',
  standard_due_date: '2027-02-10',
  extended_due_date: '2027-06-30',
  approved: false,
  approved_by_name: null,
  approved_at: null,
  ...overrides,
});

describe('FirstAnnualApprovalsPage', () => {
  beforeEach(() => {
    listLongGaps.mockReset();
    decideLongGap.mockReset();
    listLongGaps.mockResolvedValue([gap()]);
  });

  it('shows both dates and allows the later one', async () => {
    const user = userEvent.setup();
    decideLongGap.mockResolvedValue([
      gap({ approved: true, approved_by_name: 'Robin Avery', approved_at: '2026-02-01T15:00:00Z' }),
    ]);
    renderWithRouter(<FirstAnnualApprovalsPage />);

    expect(await screen.findByText(/Due Feb 10, 2027/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Allow Jun 30, 2027 for Alex Morgan' }));

    expect(decideLongGap).toHaveBeenCalledWith('gap-1', true);
    expect(await screen.findByText(/Due Jun 30, 2027, allowed by Robin Avery on Feb 1, 2026/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go back to 13 months for Alex Morgan' })).toBeInTheDocument();
  });

  it('withdraws one already allowed', async () => {
    const user = userEvent.setup();
    listLongGaps.mockResolvedValue([gap({ approved: true })]);
    decideLongGap.mockResolvedValue([gap()]);
    renderWithRouter(<FirstAnnualApprovalsPage />);

    await user.click(await screen.findByRole('button', { name: 'Go back to 13 months for Alex Morgan' }));
    expect(decideLongGap).toHaveBeenCalledWith('gap-1', false);
  });

  it('says so when nobody is waiting, and never on a failed load', async () => {
    listLongGaps.mockResolvedValue([]);
    const { unmount } = renderWithRouter(<FirstAnnualApprovalsPage />);
    expect(await screen.findByText('Nobody needs a longer gap right now.')).toBeInTheDocument();
    unmount();

    listLongGaps.mockRejectedValue(new Error('down'));
    renderWithRouter(<FirstAnnualApprovalsPage />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Nobody needs a longer gap right now.')).not.toBeInTheDocument();
  });
});
