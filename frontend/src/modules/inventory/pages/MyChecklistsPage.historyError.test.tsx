/**
 * EC2-50: a history that failed to load read "No check history found.", which
 * tells a member their checks were never filed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { MyChecklistsPage } from './MyChecklistsPage';

const mockGetHistory = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: vi.fn().mockResolvedValue([]),
    getMyChecklistHistory: (...a: unknown[]) => mockGetHistory(...a) as unknown,
    getEquipmentCheckTemplate: vi.fn(),
    getEquipmentCheckTemplates: vi.fn().mockResolvedValue([]),
    getEquipmentCheck: vi.fn(),
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const record = {
  id: 'chk-1',
  shiftId: 'shift-1',
  templateId: 'tmpl-1',
  checkTiming: 'start_of_shift',
  checkedBy: 'user-1',
  checkedAt: '2026-11-20T14:00:00Z',
  overallStatus: 'pass',
  totalItems: 4,
  completedItems: 4,
  failedItems: 0,
  items: [],
};

describe('MyChecklistsPage history load failure', () => {
  beforeEach(() => {
    mockGetHistory.mockReset();
    mockGetHistory.mockRejectedValue(new Error('Network Error'));
  });

  it('says the history could not be loaded, and retries', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyChecklistsPage />);

    await user.click(await screen.findByRole('button', { name: /Completed checklists/ }));

    expect(await screen.findByText(/history could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No check history found.')).not.toBeInTheDocument();

    mockGetHistory.mockResolvedValue([record]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('4 of 4 items')).toBeInTheDocument();
    expect(screen.queryByText(/history could not be loaded/i)).not.toBeInTheDocument();
  });
});
