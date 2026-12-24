/**
 * IP Security admin page — app review B23 pass 6.
 *
 * A failed list load read as an empty queue, a cancelled dialog's text was
 * filed against the next request, lists stopped at the newest 50, and a failed
 * action was toasted twice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IPException } from '../types';
import { renderWithRouter } from '../../../test/utils';

const mockGetPending = vi.fn();
const mockGetAll = vi.fn();
const mockReject = vi.fn();

vi.mock('../services/api', () => ({
  ipSecurityService: {
    getPendingExceptions: (...a: unknown[]) => mockGetPending(...a) as unknown,
    getAllExceptions: (...a: unknown[]) => mockGetAll(...a) as unknown,
    rejectException: (...a: unknown[]) => mockReject(...a) as unknown,
  },
}));

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
    success: vi.fn(),
  },
}));

import IPSecurityAdminPage from './IPSecurityAdminPage';
import { useIPSecurityStore } from '../store/ipSecurityStore';

const request = (id: string, ipAddress: string): IPException => ({
  id,
  ipAddress,
  exceptionType: 'country_block',
  reason: 'Travelling',
  userId: `u-${id}`,
  organizationId: 'org-1',
  requestedDurationDays: 7,
  validUntil: '2026-12-24T00:00:00Z',
  approvalStatus: 'pending',
  requestedBy: `u-${id}`,
});

describe('IPSecurityAdminPage', () => {
  beforeEach(() => {
    mockGetPending.mockReset();
    mockGetAll.mockReset();
    mockReject.mockReset();
    mockToastError.mockReset();
    mockGetPending.mockResolvedValue([request('a', '203.0.113.1'), request('b', '203.0.113.2')]);
    mockGetAll.mockResolvedValue({ items: [], total: 0 });
    useIPSecurityStore.setState({ pendingExceptions: [], allExceptions: [], error: null, isSaving: false });
  });

  it('shows a failed load with a retry, not an empty queue', async () => {
    mockGetPending.mockReset();
    mockGetPending.mockRejectedValueOnce(new Error('503 unavailable'));
    mockGetPending.mockResolvedValue([request('a', '203.0.113.1')]);
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('This list could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('No requests are waiting for review.')).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('203.0.113.1')).toBeInTheDocument();
  });

  it('opens Reject empty after a cancelled one, and toasts a failure once', async () => {
    mockReject.mockRejectedValue(new Error('403 step-up required'));
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(await screen.findByRole('button', { name: /^Reject 203\.0\.113\.1/ }));
    await user.type(screen.getByLabelText('Reason for Rejection'), 'Not a member address');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: /^Reject 203\.0\.113\.2/ }));
    expect(screen.getByLabelText('Reason for Rejection')).toHaveValue('');

    await user.type(screen.getByLabelText('Reason for Rejection'), 'Unknown');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(mockToastError).toHaveBeenCalledTimes(1);
  });

  it('names each status in the filter as the badges do', async () => {
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(screen.getByRole('button', { name: 'All Exceptions' }));
    const filter = await screen.findByLabelText('Filter by status');
    expect(within(filter).getByRole('option', { name: 'Approved' })).toHaveValue('approved');

    await user.selectOptions(filter, 'expired');
    expect(await screen.findByText('No expired IP exceptions.')).toBeInTheDocument();
  });

  it('pages All Exceptions past the first 50', async () => {
    mockGetAll.mockResolvedValue({ items: [request('c', '198.51.100.7')], total: 120 });
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);

    await user.click(screen.getByRole('button', { name: 'All Exceptions' }));
    await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(undefined, 50, 0));
    await user.click(await screen.findByRole('button', { name: /next/i }));
    await waitFor(() => expect(mockGetAll).toHaveBeenLastCalledWith(undefined, 50, 50));
  });

  it('names the statuses in the filter the way the table does', async () => {
    const user = userEvent.setup();
    renderWithRouter(<IPSecurityAdminPage />);
    await user.click(await screen.findByRole('button', { name: 'All Exceptions' }));

    expect(await screen.findByRole('option', { name: 'Approved' })).toHaveValue('approved');
    expect(screen.queryByRole('option', { name: 'approved' })).not.toBeInTheDocument();
  });
});
