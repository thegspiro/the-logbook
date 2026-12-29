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
  entityTitle: 'Hose couplings',
  entityNumber: 'PR-2026-0007',
  entityAmount: '1200.00',
  requesterName: 'Jamie Rivera',
};
const cr: CoverApproval = {
  ...pr,
  id: 'ca-2',
  entityType: 'check_request',
  entityId: 'cr-1',
  entityTitle: 'Check to Acme Supply',
  entityNumber: 'CK-2026-0002',
  entityAmount: '450.00',
  requesterName: 'Sam Lee',
};

// The marked refusal the server sends when only the override reason is
// missing (error_type cover_reason_required).
const reasonNeeded = Object.assign(new Error('x'), {
  response: {
    status: 400,
    data: {
      detail: {
        error_type: 'cover_reason_required',
        message: 'An approvals administrator may decide this for the owner by giving a reason.',
      },
    },
  },
});

// Any other 400 a decision can meet: the owner must see the message, not an
// override prompt.
const yearClosed = Object.assign(new Error('x'), {
  response: { status: 400, data: { detail: 'Fiscal year FY2026 is closed.' } },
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

  it('says so when asked to and no cover is waiting', async () => {
    mockPending.mockResolvedValue([]);
    renderWithRouter(<CoverApprovalsSection showEmpty />);
    expect(await screen.findByText('Nothing is waiting on you.')).toBeInTheDocument();
  });

  it('links each cover to its document by title', async () => {
    renderWithRouter(<CoverApprovalsSection />);
    expect(await screen.findByRole('link', { name: 'Hose couplings' })).toHaveAttribute(
      'href',
      '/finance/purchase-requests/pr-1'
    );
    expect(screen.getByRole('link', { name: 'Check to Acme Supply' })).toHaveAttribute(
      'href',
      '/finance/check-requests/cr-1'
    );
  });

  it('says what each cover asks the owner to fund', async () => {
    renderWithRouter(<CoverApprovalsSection />);
    await screen.findByRole('link', { name: 'Hose couplings' });
    expect(screen.getByText('PR-2026-0007')).toBeInTheDocument();
    expect(screen.getByText('Requested by Jamie Rivera')).toBeInTheDocument();
    expect(screen.getByText('$1,200.00')).toBeInTheDocument();
    expect(screen.getByText('Requested by Sam Lee')).toBeInTheDocument();
  });

  it('shows no amount when the server withholds it from the owner', async () => {
    mockPending.mockResolvedValue([{ ...pr, entityAmount: null }]);
    renderWithRouter(<CoverApprovalsSection />);
    await screen.findByRole('link', { name: 'Hose couplings' });
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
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

  it('shows any other refusal as it is, without asking for a reason', async () => {
    const user = userEvent.setup();
    mockApprove.mockRejectedValueOnce(yearClosed);
    renderWithRouter(<CoverApprovalsSection />);
    await user.click((await screen.findAllByRole('button', { name: /^Approve/ }))[0] as HTMLElement);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Fiscal year FY2026 is closed.'));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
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
