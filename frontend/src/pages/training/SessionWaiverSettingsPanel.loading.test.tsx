/**
 * Saving before the position list has loaded must keep who decides and who
 * is copied. The list used to start empty, which read every chosen position
 * as deleted: the screen said so, Save lit up with nothing changed, and a
 * save cleared both lists (reproduced in a live run, 2026-11-30).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverPolicy } from '../../types/attendanceWaiver';

const mockGetPolicy = vi.fn();
const mockPositions = vi.fn();
const mockSavePolicy = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    getPolicy: (...args: unknown[]) => mockGetPolicy(...args) as unknown,
    savePolicy: (...args: unknown[]) => mockSavePolicy(...args) as unknown,
    getPositions: (...args: unknown[]) => mockPositions(...args) as unknown,
    getAlternateOptions: () => Promise.resolve({ alternate: null, members: [] }),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import SessionWaiverSettingsPanel from './SessionWaiverSettingsPanel';

const stored: AttendanceWaiverPolicy = {
  enabled: true,
  deadline: 'before_start',
  cap: null,
  cap_period: 'calendar_year',
  categories: [],
  category_required: false,
  reason_text: 'required',
  attachment: 'off',
  attachment_retention_days: 365,
  approver_position_ids: ['pos-to'],
  cc_position_ids: ['pos-capt'],
  chief_alternate_user_id: null,
};

describe('SessionWaiverSettingsPanel while positions load', () => {
  beforeEach(() => {
    mockGetPolicy.mockReset();
    mockSavePolicy.mockReset();
    mockPositions.mockReset();
    mockGetPolicy.mockResolvedValue(stored);
    // Never resolves: the list is still loading for the whole test.
    mockPositions.mockReturnValue(new Promise(() => undefined));
    mockSavePolicy.mockImplementation((p: AttendanceWaiverPolicy) => Promise.resolve(p));
  });

  it('does not call the chosen positions deleted, and offers no save with nothing changed', async () => {
    renderWithRouter(<SessionWaiverSettingsPanel />);
    expect(await screen.findAllByText('Loading positions…')).toHaveLength(2);
    expect(screen.queryByText(/no longer exists?/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Save$/ })).toBeDisabled();
  });

  it('keeps who decides and who is copied when saved meanwhile', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SessionWaiverSettingsPanel />);
    await user.click(await screen.findByLabelText('Up to 24 hours after it ends'));
    await user.click(screen.getByRole('button', { name: /^Save$/ }));

    expect(mockSavePolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        deadline: '24h_after_end',
        approver_position_ids: ['pos-to'],
        cc_position_ids: ['pos-capt'],
      })
    );
  });
});
