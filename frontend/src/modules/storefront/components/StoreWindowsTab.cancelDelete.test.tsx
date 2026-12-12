/**
 * Cancel window and Delete on the Windows tab. Both endpoints existed with no
 * button, so a window could only run to fulfilment. A window with orders is
 * cancelled (its open orders are cancelled and members told); one that never
 * took an order is deleted. Each asks first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { StoreOrderWindow } from '../types';

const mockGetWindows = vi.fn();
const mockCancelWindow = vi.fn();
const mockDeleteWindow = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: {
    getWindows: (...args: unknown[]) => mockGetWindows(...args) as unknown,
    getProducts: () => Promise.resolve([]),
    cancelWindow: (...args: unknown[]) => mockCancelWindow(...args) as unknown,
    deleteWindow: (...args: unknown[]) => mockDeleteWindow(...args) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({
  default: { error: (...a: unknown[]) => mockToastError(...a) as unknown, success: vi.fn() },
}));

import { StoreWindowsTab } from './StoreWindowsTab';

const base = {
  organizationId: 'org-1',
  opensAt: '2026-10-16T08:00:00Z',
  closesAt: '2026-10-30T20:00:00Z',
  autoOpen: false,
  autoClose: false,
  includeAllProducts: true,
  notifyOnOpen: false,
  totalSales: '0',
  outstandingBalance: '0',
  offerings: [],
};
const withOrders = {
  ...base,
  id: 'window-1',
  name: 'Fall shirt order',
  status: 'open',
  orderCount: 3,
  hasOrders: true,
} as unknown as StoreOrderWindow;
const empty = {
  ...base,
  id: 'window-2',
  name: 'Spring hats',
  status: 'scheduled',
  orderCount: 0,
  hasOrders: false,
} as unknown as StoreOrderWindow;

const renderTab = () => {
  const onChanged = vi.fn();
  render(<StoreWindowsTab onChanged={onChanged} />, { wrapper: ConfirmProvider });
  return { user: userEvent.setup(), onChanged };
};

describe('StoreWindowsTab — cancelling and deleting a window', () => {
  beforeEach(() => {
    mockGetWindows.mockReset();
    mockGetWindows.mockResolvedValue([withOrders, empty]);
    mockCancelWindow.mockReset();
    mockCancelWindow.mockResolvedValue({ ...withOrders, status: 'cancelled' });
    mockDeleteWindow.mockReset();
    mockDeleteWindow.mockResolvedValue(undefined);
    mockToastError.mockReset();
  });

  it('offers Cancel on a window with orders and Delete only on one without', async () => {
    renderTab();
    await screen.findByText('Fall shirt order');
    expect(screen.getAllByRole('button', { name: /Cancel window/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Delete$/ })).toHaveLength(1);
  });

  it('offers Cancel, not Delete, on a window whose orders were all cancelled', async () => {
    // orderCount leaves cancelled orders out, but the delete still refuses
    // such a window, so it is Cancel that has to be offered.
    mockGetWindows.mockResolvedValue([{ ...withOrders, orderCount: 0 }]);
    renderTab();
    await screen.findByText('Fall shirt order');
    expect(screen.getByRole('button', { name: /Cancel window/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete$/ })).not.toBeInTheDocument();
  });

  it('cancels the window once confirmed and reloads the list', async () => {
    const { user, onChanged } = renderTab();
    await user.click(await screen.findByRole('button', { name: /Cancel window/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Fall shirt order?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel window' }));

    await waitFor(() => expect(mockCancelWindow).toHaveBeenCalledWith('window-1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mockGetWindows.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows the refusal when a window still holds money', async () => {
    mockCancelWindow.mockRejectedValue(new Error('FS-0002 has money recorded'));
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /Cancel window/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Fall shirt order?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel window' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('FS-0002 has money recorded'));
  });

  it('deletes an empty window once confirmed', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /^Delete$/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete window' }));

    await waitFor(() => expect(mockDeleteWindow).toHaveBeenCalledWith('window-2'));
  });

  it('does nothing when the officer keeps the window', async () => {
    const { user } = renderTab();
    await user.click(await screen.findByRole('button', { name: /^Delete$/ }));
    await user.click(await screen.findByRole('button', { name: 'Keep window' }));

    expect(mockDeleteWindow).not.toHaveBeenCalled();
  });
});
