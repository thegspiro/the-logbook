/**
 * EC2-13: opening an incomplete check from history titled it "Completed
 * checklist" beside an In Progress badge.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { MyChecklistsPage } from './MyChecklistsPage';

const mockGetHistory = vi.fn();
const mockGetCheck = vi.fn();
const auth = vi.hoisted(() => ({ userId: 'user-1', manages: false }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: auth.userId, organization_id: 'org-1' },
    checkPermission: (permission: string) => auth.manages && permission === 'inventory.check_manage',
  }),
}));

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: vi.fn().mockResolvedValue([]),
    getMyChecklistHistory: (...a: unknown[]) => mockGetHistory(...a) as unknown,
    getEquipmentCheckTemplate: vi.fn(),
    getEquipmentCheckTemplates: vi.fn().mockResolvedValue([]),
    getEquipmentCheck: (...a: unknown[]) => mockGetCheck(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

const record = {
  id: 'chk-1',
  shiftId: 'shift-1',
  templateId: 'tmpl-1',
  checkTiming: 'start_of_shift',
  checkedBy: 'user-1',
  checkedAt: '2026-11-20T14:00:00Z',
  overallStatus: 'incomplete',
  totalItems: 4,
  completedItems: 2,
  failedItems: 0,
  items: [],
};

describe('MyChecklistsPage opening an incomplete check', () => {
  beforeEach(() => {
    auth.userId = 'user-1';
    auth.manages = false;
    mockGetHistory.mockReset();
    mockGetHistory.mockResolvedValue([record]);
    mockGetCheck.mockReset();
    mockGetCheck.mockResolvedValue(record);
  });

  it('does not call it completed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyChecklistsPage />);

    await user.click(await screen.findByRole('button', { name: /Completed checklists/ }));
    await user.click(await screen.findByRole('button', { name: /Start of shift|Equipment check/i }));

    expect(await screen.findByRole('heading', { name: 'Checklist in progress' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Completed checklist' })).not.toBeInTheDocument();
  });

  // The server answers "not found" to anyone but the member who started the
  // check and the officers who manage checks.
  it.each([
    ['the member who started it', 'user-1', false, true],
    ['an officer who manages checks', 'user-2', true, true],
    ['another member', 'user-2', false, false],
  ])('offers to resume it to %s only when the server would accept it', async (_who, userId, manages, offered) => {
    auth.userId = userId;
    auth.manages = manages;
    const user = userEvent.setup();
    renderWithRouter(<MyChecklistsPage />);
    await user.click(await screen.findByRole('button', { name: /Completed checklists/ }));
    await user.click(await screen.findByRole('button', { name: /Start of shift|Equipment check/i }));
    await screen.findByRole('heading', { name: 'Checklist in progress' });

    expect(screen.queryAllByRole('button', { name: 'Resume Check' })).toHaveLength(offered ? 1 : 0);
    expect(screen.queryAllByText(/or an officer who manages checks can finish/)).toHaveLength(offered ? 0 : 1);
  });

  it('shows a failed item’s recorded reason in a completed checklist', async () => {
    const failedCheck = {
      ...record,
      overallStatus: 'fail',
      failedItems: 1,
      items: [{ id: 'result-1', itemName: 'Air cylinder', status: 'fail', notes: 'Valve will not hold pressure' }],
    };
    mockGetHistory.mockResolvedValue([failedCheck]);
    mockGetCheck.mockResolvedValue(failedCheck);
    const user = userEvent.setup();
    renderWithRouter(<MyChecklistsPage />);
    await user.click(await screen.findByRole('button', { name: /Completed checklists/ }));
    await user.click(await screen.findByRole('button', { name: /Start of shift|Equipment check/i }));
    expect(await screen.findByText('Valve will not hold pressure')).toBeInTheDocument();
  });
});
