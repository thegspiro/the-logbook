import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/utils';
import type { PendingApproval } from '../types';

const mockGetPending = vi.fn();
const mockApprove = vi.fn();
const mockDeny = vi.fn();
const mockGetUnrouted = vi.fn();
const mockResendEmail = vi.fn();
const mockPendingCovers = vi.fn();

vi.mock('../services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  grantCoverService: { pendingCovers: (...args: unknown[]) => mockPendingCovers(...args) as unknown },
  approvalService: {
    getPending: (...args: unknown[]) => mockGetPending(...args) as unknown,
    approve: (...args: unknown[]) => mockApprove(...args) as unknown,
    deny: (...args: unknown[]) => mockDeny(...args) as unknown,
    getUnrouted: (...args: unknown[]) => mockGetUnrouted(...args) as unknown,
    resendEmail: (...args: unknown[]) => mockResendEmail(...args) as unknown,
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

vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
const mockCheckPermission = vi.fn();
// subscribe too: the real finance store this file renders subscribes to
// sign-in changes when it loads.
vi.mock('@/stores/authStore', () => ({
  useAuthStore: Object.assign(
    (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
      selector({ checkPermission: (p) => mockCheckPermission(p) as boolean }),
    { subscribe: () => () => {} }
  ),
}));

import { useFinanceStore } from '../store/financeStore';
import ApprovalsPage from './ApprovalsPage';

const hosePurchase: PendingApproval = {
  stepRecordId: 'sr-1',
  entityType: 'purchase_request',
  entityId: 'pr-1',
  entityTitle: 'New supply hose',
  entityAmount: '1250.50',
  requesterName: 'Jamie Rivera',
  stepName: 'Treasurer review',
  stepOrder: 1,
  submittedAt: '2026-09-20T15:00:00Z',
  approverType: 'position',
  approverValue: 'treasurer',
  assigneeLabel: 'Treasurer position',
  canAct: true,
  requiresOverride: false,
};

const mileageClaim: PendingApproval = {
  stepRecordId: 'sr-2',
  entityType: 'expense_report',
  entityId: 'er-9',
  entityTitle: 'Conference mileage',
  entityAmount: '88.00',
  requesterName: 'Sam Lee',
  stepName: 'Chief sign-off',
  stepOrder: 2,
  submittedAt: '2026-09-21T15:00:00Z',
  approverType: 'specific_user',
  approverValue: 'u-chief',
  assigneeLabel: 'Jordan Chief',
  canAct: true,
  requiresOverride: false,
};

// What an approvals admin sees for a step assigned to someone else.
const radioRepair: PendingApproval = {
  stepRecordId: 'sr-3',
  entityType: 'check_request',
  entityId: 'cr-4',
  entityTitle: 'Radio repair',
  entityAmount: '310.00',
  requesterName: 'Alex Kim',
  stepName: 'Trustee review',
  stepOrder: 1,
  submittedAt: '2026-09-22T15:00:00Z',
  approverType: 'position',
  approverValue: 'trustee',
  assigneeLabel: 'Trustee position',
  canAct: false,
  requiresOverride: true,
};

const rowFor = (title: string) => {
  const row = screen.getAllByRole('row').find((r) => within(r).queryByRole('link', { name: title }));
  expect(row).toBeDefined();
  return within(row as HTMLElement);
};

const renderPage = () => {
  window.history.replaceState({}, '', '/finance/approvals');
  return renderWithRouter(<ApprovalsPage />);
};

const dialog = () => screen.getByRole('dialog');

describe('ApprovalsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Implementations are reset, not just calls: a one-shot rejection left
    // queued by one test must not answer the next (CLAUDE.md pitfall #28).
    mockGetPending.mockReset();
    mockApprove.mockReset();
    mockDeny.mockReset();
    mockGetUnrouted.mockReset();
    mockGetUnrouted.mockResolvedValue([]);
    mockResendEmail.mockReset();
    mockPendingCovers.mockReset();
    mockPendingCovers.mockResolvedValue([]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((p: string) => p === 'finance.approve');
    mockGetPending.mockResolvedValue([hosePurchase, mileageClaim]);
    mockApprove.mockResolvedValue({ id: 'sr-1', status: 'approved' });
    mockDeny.mockResolvedValue({ id: 'sr-1', status: 'denied' });
    useFinanceStore.setState({ pendingApprovals: [], error: null, isLoading: false });
  });

  it('offers no decision on your own request, only the link to re-send', async () => {
    mockGetPending.mockResolvedValue([
      {
        ...hosePurchase,
        approverType: 'email',
        assigneeLabel: 'cpa@example.com',
        canAct: false,
        requiresOverride: false,
        isOwnRequest: true,
        emailDelivery: 'failed',
        canResendEmail: true,
      },
    ]);
    renderPage();
    await screen.findByRole('link', { name: 'New supply hose' });
    expect(rowFor('New supply hose').getByText('Your own request')).toBeInTheDocument();
    const buttons = rowFor('New supply hose').getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Re-send link']);
  });

  it('shows a finance.approve-only approver the step lists and the covers they may override', async () => {
    // The cover routes open to finance.approve as well, so an approvals
    // administrator without finance.request can still override a cover.
    renderPage();

    expect(await screen.findByRole('link', { name: 'New supply hose' })).toBeInTheDocument();
    await waitFor(() => expect(mockPendingCovers).toHaveBeenCalled());
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('tells a cover line owner with only finance.request that nothing is waiting', async () => {
    mockCheckPermission.mockImplementation((p: string) => p === 'finance.request');
    renderPage();

    expect(await screen.findByText('Nothing is waiting on you.')).toBeInTheDocument();
    expect(mockGetPending).not.toHaveBeenCalled();
  });

  it('lists each pending step with a link to its request', async () => {
    renderPage();

    const link = await screen.findByRole('link', { name: 'New supply hose' });
    expect(link).toHaveAttribute('href', '/finance/purchase-requests/pr-1');
    expect(screen.getByRole('link', { name: 'Conference mileage' })).toHaveAttribute('href', '/finance/expenses/er-9');

    const row = screen.getAllByRole('row').find((r) => within(r).queryByRole('link', { name: 'New supply hose' }));
    expect(row).toBeDefined();
    const cells = within(row as HTMLElement);
    expect(cells.getByText('Purchase request')).toBeInTheDocument();
    expect(cells.getByText('Jamie Rivera')).toBeInTheDocument();
    expect(cells.getByText('$1,250.50')).toBeInTheDocument();
    expect(cells.getByText('Treasurer review')).toBeInTheDocument();
    expect(cells.getByText('Treasurer position')).toBeInTheDocument();
    expect(cells.queryByText('Not assigned to you')).not.toBeInTheDocument();
    expect(cells.getByRole('button', { name: 'Approve New supply hose' })).toBeInTheDocument();
    expect(cells.getByRole('button', { name: 'Deny New supply hose' })).toBeInTheDocument();
  });

  it('says so when nothing is waiting', async () => {
    mockGetPending.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText('No approval step is waiting on you.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // Reimbursement requests reach this list too, so the hint names them.
    expect(
      screen.getByText(
        'Purchase requests, expense reports, check requests and reimbursement requests show up here when they reach an approval step assigned to you.'
      )
    ).toBeInTheDocument();
  });

  it('does not claim nothing is waiting when the list failed to load', async () => {
    mockGetPending.mockRejectedValue({ response: { status: 500, data: { detail: 'Database unavailable' } } });
    renderPage();

    expect(await screen.findByText(/Database unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('No approval step is waiting on you.')).not.toBeInTheDocument();
  });

  it('approves the row’s step with the notes typed, then refreshes the list', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve New supply hose' }));
    await user.type(within(dialog()).getByLabelText(/Notes/), 'Quote attached, within budget');
    mockGetPending.mockResolvedValue([mileageClaim]);
    await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith('sr-1', 'Quote attached, within budget', undefined));
    expect(mockDeny).not.toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('Approved');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'New supply hose' })).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('approves without notes when none are typed', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve Conference mileage' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(mockApprove).toHaveBeenCalledWith('sr-2', undefined, undefined));
  });

  it('will not deny without a reason', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Deny New supply hose' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Deny' }));

    expect(within(dialog()).getByText('Reason is required.')).toBeInTheDocument();
    expect(mockDeny).not.toHaveBeenCalled();

    await user.type(within(dialog()).getByLabelText(/Reason/), 'Over this year’s equipment budget');
    await user.click(within(dialog()).getByRole('button', { name: 'Deny' }));

    await waitFor(() => expect(mockDeny).toHaveBeenCalledWith('sr-1', 'Over this year’s equipment budget', undefined));
    expect(mockApprove).not.toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('Denied');
  });

  it('shows the API’s reason when an approval is refused, and keeps the dialog open', async () => {
    const detail =
      'You cannot approve your own purchase request. Separation of duties requires a different person to approve it.';
    mockApprove.mockRejectedValue({ response: { status: 403, data: { detail } } });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve New supply hose' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining(detail)));
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(dialog()).toBeInTheDocument();
    // The refusal is reported by the dialog, not written into the page banner.
    expect(useFinanceStore.getState().error).toBeNull();
  });

  it('shows a "Waiting on" column naming who each step is assigned to', async () => {
    renderPage();
    await screen.findByRole('link', { name: 'New supply hose' });

    expect(screen.getByRole('columnheader', { name: 'Waiting on' })).toBeInTheDocument();
    expect(rowFor('Conference mileage').getByText('Jordan Chief')).toBeInTheDocument();
  });

  it('describes the list as the viewer’s own, without the old organization-wide claim', async () => {
    renderPage();
    await screen.findByRole('link', { name: 'New supply hose' });

    expect(screen.getByText('Requests waiting on you.')).toBeInTheDocument();
    expect(screen.queryByText(/Anyone with finance approval permission/)).not.toBeInTheDocument();
    expect(screen.queryByText(/approvals administrator/)).not.toBeInTheDocument();
  });

  it('tells an approvals admin they also see steps assigned to others', async () => {
    mockCheckPermission.mockImplementation(
      (p: string) => p === 'finance.approve' || p === 'finance.configure_approvals'
    );
    renderPage();
    await screen.findByRole('link', { name: 'New supply hose' });

    expect(screen.getByText('Requests waiting on you.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'As an approvals administrator you also see steps assigned to other people. To approve or deny one of those, you must give a reason, which is recorded in the audit log.'
      )
    ).toBeInTheDocument();
  });

  it('marks a row that is not assigned to the viewer and offers only the admin actions', async () => {
    mockGetPending.mockResolvedValue([hosePurchase, radioRepair]);
    renderPage();
    await screen.findByRole('link', { name: 'Radio repair' });

    const cells = rowFor('Radio repair');
    expect(cells.getByText('Not assigned to you')).toBeInTheDocument();
    expect(cells.getByText('Trustee position')).toBeInTheDocument();
    expect(cells.getByRole('button', { name: 'Approve as admin: Radio repair' })).toBeInTheDocument();
    expect(cells.getByRole('button', { name: 'Deny as admin: Radio repair' })).toBeInTheDocument();
    expect(cells.queryByRole('button', { name: 'Approve Radio repair' })).not.toBeInTheDocument();
  });

  it('will not approve a row not assigned to the viewer without an override reason, then sends it', async () => {
    mockGetPending.mockResolvedValue([radioRepair]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve as admin: Radio repair' }));
    expect(within(dialog()).getByRole('heading', { name: 'Approve as approvals admin' })).toBeInTheDocument();
    expect(within(dialog()).getByText(/This step is assigned to/)).toHaveTextContent(
      'This step is assigned to Trustee position.'
    );

    await user.click(within(dialog()).getByRole('button', { name: 'Approve as approvals admin' }));
    expect(within(dialog()).getByText('Override reason is required.')).toBeInTheDocument();
    expect(mockApprove).not.toHaveBeenCalled();

    await user.type(within(dialog()).getByLabelText(/Override reason/), 'Trustees have not met this month');
    await user.click(within(dialog()).getByRole('button', { name: 'Approve as approvals admin' }));

    await waitFor(() =>
      expect(mockApprove).toHaveBeenCalledWith('sr-3', undefined, 'Trustees have not met this month')
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Approved');
  });

  it('needs both a denial reason and an override reason to deny a row not assigned to the viewer', async () => {
    mockGetPending.mockResolvedValue([radioRepair]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Deny as admin: Radio repair' }));
    await user.type(within(dialog()).getByLabelText(/Override reason/), 'Trustee position is vacant');
    await user.click(within(dialog()).getByRole('button', { name: 'Deny as approvals admin' }));
    expect(within(dialog()).getByText('Reason is required.')).toBeInTheDocument();
    expect(mockDeny).not.toHaveBeenCalled();

    await user.type(within(dialog()).getByLabelText(/^Reason/), 'Duplicate of CR-3');
    await user.click(within(dialog()).getByRole('button', { name: 'Deny as approvals admin' }));

    await waitFor(() =>
      expect(mockDeny).toHaveBeenCalledWith('sr-3', 'Duplicate of CR-3', 'Trustee position is vacant')
    );
  });

  it('holds an override reason to 2000 characters', async () => {
    mockGetPending.mockResolvedValue([radioRepair]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve as admin: Radio repair' }));
    const field = within(dialog()).getByLabelText(/Override reason/);
    await user.click(field);
    await user.paste('x'.repeat(2001));

    // The field takes the schema's limit, so the 2,001st character never lands.
    expect(field).toHaveAttribute('maxlength', '2000');
    expect(field).toHaveValue('x'.repeat(2000));
  });

  it('shows the API’s refusal when the step is assigned to someone else', async () => {
    const detail = 'This step is waiting on Treasurer position.';
    mockApprove.mockRejectedValue({ response: { status: 403, data: { detail } } });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Approve New supply hose' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining(detail)));
    expect(dialog()).toBeInTheDocument();
  });
});

describe('ApprovalsPage requests decided on their own page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPending.mockReset();
    mockGetPending.mockResolvedValue([]);
    mockGetUnrouted.mockReset();
    mockGetUnrouted.mockResolvedValue([
      {
        entityType: 'check_request',
        entityId: 'cr-9',
        entityTitle: 'Check to Hose Supply Co',
        entityAmount: '1500.00',
        requesterName: 'Alice Member',
        submittedAt: '2026-10-01T15:00:00Z',
        awaitingSecondApproval: true,
        firstApprovedBy: 'u-chief',
        fundShortfall: '75.50',
      },
      {
        entityType: 'purchase_request',
        entityId: 'pr-9',
        entityTitle: 'Radio batteries',
        entityAmount: '80.00',
        requesterName: 'Bob Member',
        submittedAt: '2026-10-02T15:00:00Z',
        awaitingSecondApproval: false,
        firstApprovedBy: null,
      },
    ]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((p: string) => p === 'finance.approve');
    useFinanceStore.setState({ pendingApprovals: [], error: null, isLoading: false });
  });

  it('lists them with what each needs, linked to its page', async () => {
    renderPage();

    const section = await screen.findByRole('region', { name: 'Waiting for a decision on their own page' });
    expect(within(section).getByRole('link', { name: 'Check to Hose Supply Co' })).toHaveAttribute(
      'href',
      '/finance/check-requests/cr-9'
    );
    expect(within(section).getByText('A second approver')).toBeInTheDocument();
    expect(within(section).getByText('An approver (no chain applies)')).toBeInTheDocument();
    expect(mockGetUnrouted).toHaveBeenCalled();
  });

  it('marks one that would overspend its restricted fund', async () => {
    renderPage();

    const section = await screen.findByRole('region', { name: 'Waiting for a decision on their own page' });
    expect(within(section).getByText('Over fund by $75.50')).toBeInTheDocument();
  });

  it('is not shown to someone without finance.approve', async () => {
    mockCheckPermission.mockImplementation(() => false);
    renderPage();

    await waitFor(() => expect(screen.queryByText('No approval step is waiting on you.')).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Waiting for a decision on their own page' })).not.toBeInTheDocument();
    expect(mockGetUnrouted).not.toHaveBeenCalled();
    expect(mockGetPending).not.toHaveBeenCalled();
  });

  it('shows a cover line owner with only finance.request their cover approvals, and no step list', async () => {
    mockCheckPermission.mockImplementation((p: string) => p === 'finance.request');
    mockPendingCovers.mockResolvedValue([
      { id: 'ca-1', status: 'pending', entityType: 'purchase_request', entityId: 'pr-1', coverBudgetId: 'b-1' },
    ]);
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Cover approvals' })).toBeInTheDocument();
    expect(mockGetPending).not.toHaveBeenCalled();
    expect(mockGetUnrouted).not.toHaveBeenCalled();
  });

  it('marks a request that would overspend its restricted fund', async () => {
    mockGetPending.mockResolvedValue([{ ...mileageClaim, fundShortfall: '20.00' }]);
    renderPage();

    expect(await screen.findByText('Over fund by $20.00')).toBeInTheDocument();
  });

  it('marks nothing when the charge fits its fund', async () => {
    mockGetPending.mockResolvedValue([{ ...mileageClaim, fundShortfall: null }]);
    renderPage();

    const row = await screen.findByRole('row', { name: new RegExp(mileageClaim.entityTitle) });
    expect(row).not.toHaveTextContent(/Over fund by/);
  });

  describe('an expense report with late lines', () => {
    beforeEach(() => {
      mockGetPending.mockResolvedValue([{ ...mileageClaim, lateLineCount: 1 }]);
    });

    it('marks the row', async () => {
      renderPage();

      expect(await screen.findByText('1 late line')).toBeInTheDocument();
    });

    it('confirms the late line before approving, and says so to the API', async () => {
      const user = userEvent.setup();
      renderPage();

      await user.click(await screen.findByRole('button', { name: 'Approve Conference mileage' }));
      await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));
      await user.click(await screen.findByRole('button', { name: "I've reviewed it, approve" }));

      await waitFor(() => expect(mockApprove).toHaveBeenCalledWith('sr-2', undefined, undefined, true));
    });
  });
});

// What an approvals admin sees for a step that emails an outside approver.
const emailStep = (overrides: Partial<PendingApproval>): PendingApproval => ({
  stepRecordId: 'sr-9',
  entityType: 'purchase_request',
  entityId: 'pr-9',
  entityTitle: 'Thermal camera',
  entityAmount: '4200.00',
  requesterName: 'Jamie Rivera',
  stepName: 'CPA review',
  stepOrder: 1,
  submittedAt: '2026-10-28T15:00:00Z',
  approverType: 'email',
  approverValue: 'cpa@example.com',
  assigneeLabel: 'cpa@example.com',
  canAct: false,
  requiresOverride: true,
  emailDelivery: 'sent',
  emailStatusAt: '2026-11-03T15:00:00Z',
  emailLinkVersion: 1,
  canResendEmail: true,
  ...overrides,
});

describe('ApprovalsPage — emailed approval links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPending.mockReset();
    mockGetUnrouted.mockReset();
    mockGetUnrouted.mockResolvedValue([]);
    mockResendEmail.mockReset();
    mockResendEmail.mockResolvedValue({
      stepRecordId: 'sr-9',
      resent: true,
      emailDelivery: 'sent',
      emailStatusAt: '2026-11-04T15:00:00Z',
      emailLinkVersion: 2,
    });
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation(
      (p: string) => p === 'finance.approve' || p === 'finance.configure_approvals'
    );
    useFinanceStore.setState({ pendingApprovals: [], error: null, isLoading: false });
  });

  it('says when the link was sent', async () => {
    mockGetPending.mockResolvedValue([emailStep({})]);
    renderPage();
    await screen.findByRole('link', { name: 'Thermal camera' });
    expect(rowFor('Thermal camera').getByText('Email sent Nov 3')).toBeInTheDocument();
  });

  it('says when the link could not be sent', async () => {
    mockGetPending.mockResolvedValue([emailStep({ emailDelivery: 'failed' })]);
    renderPage();
    await screen.findByRole('link', { name: 'Thermal camera' });
    expect(rowFor('Thermal camera').getByText('Email could not be sent')).toBeInTheDocument();
  });

  it('says when the link has expired', async () => {
    mockGetPending.mockResolvedValue([emailStep({ emailDelivery: 'expired' })]);
    renderPage();
    await screen.findByRole('link', { name: 'Thermal camera' });
    expect(rowFor('Thermal camera').getByText('Link expired')).toBeInTheDocument();
  });

  it('shows no link status on a step that emails nobody', async () => {
    mockGetPending.mockResolvedValue([hosePurchase]);
    renderPage();
    await screen.findByRole('link', { name: 'New supply hose' });
    expect(screen.queryByText(/Email sent|Link expired|could not be sent/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Re-send/ })).not.toBeInTheDocument();
  });

  it('offers no re-send to someone who may not re-send', async () => {
    mockGetPending.mockResolvedValue([emailStep({ canResendEmail: false })]);
    renderPage();
    await screen.findByRole('link', { name: 'Thermal camera' });
    expect(screen.queryByRole('button', { name: /Re-send/ })).not.toBeInTheDocument();
  });

  it('re-sends after confirming, naming the link version it saw, then refreshes', async () => {
    const user = userEvent.setup();
    mockGetPending.mockResolvedValue([emailStep({ emailDelivery: 'expired', emailLinkVersion: 3 })]);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Re-send the approval link for Thermal camera' }));
    expect(within(dialog()).getByText(/The link already sent will stop working/)).toBeInTheDocument();
    mockGetPending.mockResolvedValue([emailStep({ emailLinkVersion: 4 })]);
    await user.click(within(dialog()).getByRole('button', { name: 'Re-send link' }));

    await waitFor(() => expect(mockResendEmail).toHaveBeenCalledWith('sr-9', 3));
    expect(mockToastSuccess).toHaveBeenCalledWith('A new link was emailed.');
    expect(await screen.findByText('Email sent Nov 3')).toBeInTheDocument();
    expect(mockGetPending).toHaveBeenCalledTimes(2);
  });

  it('sends nothing when the confirmation is declined', async () => {
    const user = userEvent.setup();
    mockGetPending.mockResolvedValue([emailStep({})]);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Re-send the approval link for Thermal camera' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Keep the current link' }));

    expect(mockResendEmail).not.toHaveBeenCalled();
  });

  it('reports a re-send whose email failed', async () => {
    const user = userEvent.setup();
    mockGetPending.mockResolvedValue([emailStep({})]);
    mockResendEmail.mockResolvedValue({
      stepRecordId: 'sr-9',
      resent: true,
      emailDelivery: 'failed',
      emailStatusAt: '2026-11-04T15:00:00Z',
      emailLinkVersion: 2,
    });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Re-send the approval link for Thermal camera' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Re-send link' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('The new link could not be emailed.'));
  });
});

describe('ApprovalsPage — grant overspend warnings', () => {
  const LINE_OVER = 'Budget line “SCBA packs” would be $20.00 over its $400.00 budget.';

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPending.mockReset();
    mockApprove.mockReset();
    mockApprove.mockResolvedValue({ id: 'sr-1', status: 'approved' });
    mockGetPending.mockResolvedValue([{ ...hosePurchase, grantWarnings: [LINE_OVER] }, mileageClaim]);
    mockGetUnrouted.mockReset();
    mockGetUnrouted.mockResolvedValue([
      {
        entityType: 'check_request',
        entityId: 'cr-9',
        entityTitle: 'Check to Hose Supply Co',
        entityAmount: '1500.00',
        requesterName: 'Alice Member',
        submittedAt: '2026-10-01T15:00:00Z',
        grantWarnings: [LINE_OVER],
      },
    ]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((p: string) => p === 'finance.approve');
    useFinanceStore.setState({ pendingApprovals: [], error: null, isLoading: false });
  });

  it('shows a row’s warnings on that row only', async () => {
    renderPage();

    await screen.findByRole('link', { name: hosePurchase.entityTitle });
    expect(rowFor(hosePurchase.entityTitle).getByText(LINE_OVER)).toBeInTheDocument();
    expect(rowFor(mileageClaim.entityTitle).queryByText(LINE_OVER)).not.toBeInTheDocument();
  });

  it('shows the warnings on a request decided on its own page', async () => {
    renderPage();

    const section = await screen.findByRole('region', { name: 'Waiting for a decision on their own page' });
    expect(within(section).getByText(LINE_OVER)).toBeInTheDocument();
  });

  it('heads the date column with what it holds: when the request was created', async () => {
    mockGetUnrouted.mockResolvedValue([
      {
        entityType: 'reimbursement_request',
        entityId: 'rr-1',
        entityTitle: 'EMT class',
        entityAmount: '900.00',
        requesterName: 'Sam Lee',
        submittedAt: '2026-09-21T15:00:00Z',
      },
    ]);
    renderPage();
    await screen.findByRole('link', { name: 'EMT class' });
    expect(screen.getAllByRole('columnheader', { name: 'Created' })).toHaveLength(2);
    expect(screen.queryByRole('columnheader', { name: 'Submitted' })).not.toBeInTheDocument();
  });

  it('speaks only of approval steps when requests below still wait for a decision', async () => {
    mockGetPending.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No approval step is waiting on you.')).toBeInTheDocument();
    expect(
      screen.getByText(/Purchase requests, expense reports, check requests and reimbursement requests show up here/)
    ).toBeInTheDocument();
  });

  it('re-reads the requests decided on their own page after a step is approved', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Approve New supply hose' }));
    expect(mockGetUnrouted).toHaveBeenCalledTimes(1);
    // The approval left the request held for a second approver.
    mockGetUnrouted.mockResolvedValue([
      {
        entityType: 'purchase_request',
        entityId: 'pr-1',
        entityTitle: 'Held for a second approver',
        entityAmount: '1250.50',
        requesterName: 'Jamie Rivera',
        submittedAt: '2026-09-20T15:00:00Z',
        awaitingSecondApproval: true,
      },
    ]);
    await user.click(within(dialog()).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('link', { name: 'Held for a second approver' })).toBeInTheDocument();
  });
});
