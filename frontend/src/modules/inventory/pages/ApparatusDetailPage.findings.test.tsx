/**
 * App review B7 pass 7, EC2-34: when the supply list failed to load, the
 * Findings tab said "Nothing aboard this apparatus is expiring within 30 days
 * or reported short", an all-clear about expiring stock nobody had checked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetFleetReadiness = vi.fn();
const mockGetCheckLog = vi.fn();
const mockGetSupply = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getFleetReadiness: (...a: unknown[]) => mockGetFleetReadiness(...a) as unknown,
    getCheckLog: (...a: unknown[]) => mockGetCheckLog(...a) as unknown,
    getSupplyExpiringItems: (...a: unknown[]) => mockGetSupply(...a) as unknown,
  },
}));

vi.mock('../../../services/api', () => ({
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('./CheckLogPage', () => ({ default: () => <div /> }));
vi.mock('./ApparatusInventoryPage', () => ({ default: () => <div /> }));

import ApparatusDetailPage from './ApparatusDetailPage';
import { useAuthStore } from '../../../stores/authStore';

const unit = {
  apparatusId: 'a-1',
  unitLabel: 'E-1',
  apparatusType: 'engine',
  source: 'apparatus',
  readiness: 'in_service',
  readinessReason: 'Checks current, nothing outstanding.',
  failedItemCount: 0,
  outOfServiceItemCount: 0,
  expiringItemCount: 0,
  restockItemCount: 0,
  dueTodayCount: 0,
  overdueCount: 0,
  expected: 7,
  completed: 7,
  completionRate: 100,
  recent: [],
  asOf: '2026-08-16',
};

const renderFindings = () =>
  render(
    <MemoryRouter initialEntries={['/inventory/checklists/apparatus/a-1?tab=findings']}>
      <Routes>
        <Route path="/inventory/checklists/apparatus/:apparatusId" element={<ApparatusDetailPage />} />
      </Routes>
    </MemoryRouter>
  );

const initialAuth = useAuthStore.getState();

describe('ApparatusDetailPage findings', () => {
  afterEach(() => {
    // The auth store is global to the worker; hand it back as it was found.
    useAuthStore.setState(initialAuth, true);
  });

  beforeEach(() => {
    useAuthStore.setState({
      user: { permissions: ['inventory.check_view'] } as never,
      isAuthenticated: true,
    });
    mockGetFleetReadiness.mockReset();
    mockGetFleetReadiness.mockResolvedValue({ apparatus: [unit] });
    mockGetCheckLog.mockReset();
    mockGetCheckLog.mockResolvedValue({ entries: [] });
    mockGetSupply.mockReset();
  });

  it('says the supply list could not be loaded instead of giving an all-clear', async () => {
    mockGetSupply.mockRejectedValue(new Error('Server error'));
    renderFindings();

    expect(await screen.findByText(/supply list could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing aboard this apparatus is expiring/)).not.toBeInTheDocument();
  });

  it('still gives the all-clear when the list loads empty', async () => {
    mockGetSupply.mockResolvedValue({ items: [] });
    renderFindings();

    expect(await screen.findByText(/Nothing aboard this apparatus is expiring/)).toBeInTheDocument();
  });

  it('drops the old list when a later load fails', async () => {
    mockGetSupply.mockResolvedValueOnce({
      items: [{ templateItemId: 't-1', itemName: 'Narcan', apparatusId: 'a-1', isExpired: false }],
    });
    renderFindings();
    expect(await screen.findByText('Narcan')).toBeInTheDocument();

    mockGetSupply.mockRejectedValue(new Error('Server error'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Checks' }));
    await user.click(screen.getByRole('tab', { name: 'Findings' }));

    expect(await screen.findByText(/supply list could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText('Narcan')).not.toBeInTheDocument();
  });

  // While a revisit's load is in flight, the last visit's failure is not this
  // load's answer, and neither is an all-clear.
  it('shows the list as loading, not failed, while a revisit retries', async () => {
    let answer: (v: { items: unknown[] }) => void = () => undefined;
    mockGetSupply
      .mockRejectedValueOnce(new Error('Server error'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    renderFindings();
    expect(await screen.findByText(/supply list could not be loaded/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Checks' }));
    await user.click(screen.getByRole('tab', { name: 'Findings' }));

    expect(await screen.findByText(/Loading the supply list/)).toBeInTheDocument();
    expect(screen.queryByText(/supply list could not be loaded/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing aboard this apparatus is expiring/)).not.toBeInTheDocument();

    await act(async () => answer({ items: [] }));
    expect(await screen.findByText(/Nothing aboard this apparatus is expiring/)).toBeInTheDocument();
  });

  it('ignores a supply answer that lands after the tab was left', async () => {
    let answerOld: (v: { items: unknown[] }) => void = () => undefined;
    mockGetSupply
      .mockImplementationOnce(() => new Promise((resolve) => (answerOld = resolve)))
      .mockRejectedValueOnce(new Error('Server error'));
    renderFindings();
    await waitFor(() => expect(mockGetSupply).toHaveBeenCalledTimes(1));

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Checks' }));
    await user.click(screen.getByRole('tab', { name: 'Findings' }));
    expect(await screen.findByText(/supply list could not be loaded/)).toBeInTheDocument();

    await act(async () =>
      answerOld({ items: [{ templateItemId: 't-1', itemName: 'Narcan', apparatusId: 'a-1', isExpired: false }] })
    );

    expect(screen.queryByText('Narcan')).not.toBeInTheDocument();
    expect(screen.getByText(/supply list could not be loaded/)).toBeInTheDocument();
  });
});
