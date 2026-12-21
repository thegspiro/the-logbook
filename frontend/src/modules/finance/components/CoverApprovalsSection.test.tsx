import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/utils';
import type { CoverApproval } from '../types';

const mockPending = vi.fn();
const mockApprove = vi.fn();
const mockDeny = vi.fn();
vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  grantCoverService: {
    pendingCovers: (...args: unknown[]) => mockPending(...args) as unknown,
    approveCover: (...args: unknown[]) => mockApprove(...args) as unknown,
    denyCover: (...args: unknown[]) => mockDeny(...args) as unknown,
  },
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

import { CoverApprovalsSection } from './CoverApprovalsSection';

const pr: CoverApproval = {
  id: 'ca-1',
  status: 'pending',
  entityType: 'purchase_request',
  entityId: 'pr-1',
  coverBudgetId: 'b-1',
  overridden: false,
};
const cr: CoverApproval = { ...pr, id: 'ca-2', entityType: 'check_request', entityId: 'cr-1' };

const reasonNeeded = Object.assign(new Error('x'), {
  response: {
    status: 400,
    data: { detail: 'An approvals administrator may decide this for the owner by giving a reason.' },
  },
});

describe('CoverApprovalsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPending.mockReset();
    mockApprove.mockReset();
    mockDeny.mockReset();
    mockPending.mockResolvedValue([pr, cr]);
    mockApprove.mockResolvedValue({ ...pr, status: 'approved' });
    mockDeny.mockResolvedValue({ ...pr, status: 'denied' });
  });

  it('renders nothing when no cover is waiting', async () => {
    mockPending.mockResolvedValue([]);
    const { container } = renderWithRouter(<CoverApprovalsSection />);
    await waitFor(() => expect(mockPending).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('links each cover to its document', async () => {
    renderWithRouter(<CoverApprovalsSection />);
    expect(await screen.findByRole('link', { name: /Purchase request/ })).toHaveAttribute(
      'href',
      '/finance/purchase-requests/pr-1'
    );
    expect(screen.getByRole('link', { name: /Check request/ })).toHaveAttribute('href', '/finance/check-requests/cr-1');
  });

  it('approves in one click and refreshes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CoverApprovalsSection />);
    await user.click((await screen.findAllByRole('button', { name: /^Approve/ }))[0] as HTMLElement);
    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith('ca-1', undefined));
    expect(mockToastSuccess).toHaveBeenCalled();
    await waitFor(() => expect(mockPending).toHaveBeenCalledTimes(2));
  });

  it('asks for a reason when the server says one is needed, then retries with it', async () => {
    const user = userEvent.setup();
    mockApprove.mockRejectedValueOnce(reasonNeeded);
    renderWithRouter(<CoverApprovalsSection />);
    await user.click((await screen.findAllByRole('button', { name: /^Approve/ }))[0] as HTMLElement);
    await user.type(await screen.findByRole('textbox'), 'Owner is away');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockApprove).toHaveBeenLastCalledWith('ca-1', 'Owner is away'));
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('denies with a reason from the prompt', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CoverApprovalsSection />);
    await user.click((await screen.findAllByRole('button', { name: /^Deny/ }))[0] as HTMLElement);
    await user.type(await screen.findByRole('textbox'), 'No room');
    await user.click(screen.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(mockDeny).toHaveBeenCalledWith('ca-1', 'No room'));
    await waitFor(() => expect(mockPending).toHaveBeenCalledTimes(2));
  });

  it('reports a failure with a toast', async () => {
    const user = userEvent.setup();
    mockApprove.mockRejectedValueOnce(new Error('boom'));
    renderWithRouter(<CoverApprovalsSection />);
    await user.click((await screen.findAllByRole('button', { name: /^Approve/ }))[0] as HTMLElement);
    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
  });
});
