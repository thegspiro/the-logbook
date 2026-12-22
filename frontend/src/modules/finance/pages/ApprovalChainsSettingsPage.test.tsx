import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ApprovalChain, ApproverCoverageRow } from '../types';

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockAddStep = vi.fn();
const mockUpdateStep = vi.fn();
const mockDeleteStep = vi.fn();
const mockGetCoverage = vi.fn();
const mockCategoryList = vi.fn();
const mockGetRoles = vi.fn();
const mockGetPermissions = vi.fn();
const mockGetUsers = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  approvalChainService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    create: (...args: unknown[]) => mockCreate(...args) as unknown,
    update: (...args: unknown[]) => mockUpdate(...args) as unknown,
    delete: (...args: unknown[]) => mockDelete(...args) as unknown,
    addStep: (...args: unknown[]) => mockAddStep(...args) as unknown,
    updateStep: (...args: unknown[]) => mockUpdateStep(...args) as unknown,
    deleteStep: (...args: unknown[]) => mockDeleteStep(...args) as unknown,
    getApproverCoverage: (...args: unknown[]) => mockGetCoverage(...args) as unknown,
  },
  budgetCategoryService: {
    list: (...args: unknown[]) => mockCategoryList(...args) as unknown,
  },
  // The dual-approval card on this page; its behaviour has its own tests.
  financeSettingsService: {
    get: () => Promise.resolve({ dualApprovalThreshold: null }),
  },
}));

vi.mock('../../../services/api', () => ({
  roleService: {
    getRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
    getPermissions: (...args: unknown[]) => mockGetPermissions(...args) as unknown,
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

// Imported after the mocks so the store binds to the mocked services.
import ApprovalChainsSettingsPage from './ApprovalChainsSettingsPage';
import { useFinanceStore } from '../store/financeStore';

const chain: ApprovalChain = {
  id: 'c1',
  organizationId: 'org1',
  name: 'Large purchases',
  appliesTo: 'purchase_request',
  isDefault: false,
  isActive: true,
  createdBy: 'u1',
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-01T00:00:00Z',
  description: 'Over $1,000',
  steps: [
    {
      id: 's1',
      chainId: 'c1',
      stepOrder: 1,
      name: 'Treasurer review',
      stepType: 'approval',
      approverType: 'position',
      approverValue: 'treasurer',
      allowSelfApproval: false,
      required: true,
      createdAt: '2026-09-01T00:00:00Z',
    },
    {
      id: 's2',
      chainId: 'c1',
      stepOrder: 2,
      name: 'Trustee sign-off',
      stepType: 'approval',
      approverType: 'email',
      approverValue: 'trustee@example.org',
      allowSelfApproval: false,
      autoApproveUnder: '500.00',
      required: true,
      createdAt: '2026-09-01T00:00:00Z',
    },
  ],
};

const coverageRow = (overrides: Partial<ApproverCoverageRow>): ApproverCoverageRow => ({
  chainId: 'c1',
  chainName: 'Large purchases',
  chainIsActive: true,
  stepId: 's1',
  stepName: 'Treasurer review',
  stepOrder: 1,
  approverType: 'position',
  approverValue: 'treasurer',
  assigneeLabel: 'Treasurer position',
  eligibleActiveCount: 1,
  problem: null,
  pendingRequestCount: 0,
  ...overrides,
});

const healthyCoverage = [
  coverageRow({}),
  coverageRow({
    stepId: 's2',
    stepName: 'Trustee sign-off',
    stepOrder: 2,
    approverType: 'email',
    approverValue: 'trustee@example.org',
    assigneeLabel: 'trustee@example.org',
    eligibleActiveCount: 0,
  }),
];

async function openChainSteps() {
  const user = userEvent.setup();
  renderWithRouter(<ApprovalChainsSettingsPage />);
  await user.click(await screen.findByRole('button', { name: /^Large purchases/ }));
  return user;
}

describe('ApprovalChainsSettingsPage', () => {
  beforeEach(() => {
    for (const mock of [
      mockList,
      mockCreate,
      mockUpdate,
      mockDelete,
      mockAddStep,
      mockUpdateStep,
      mockDeleteStep,
      mockGetCoverage,
      mockCategoryList,
      mockGetRoles,
      mockGetPermissions,
      mockGetUsers,
      mockToastSuccess,
      mockToastError,
    ]) {
      mock.mockReset();
    }
    mockList.mockResolvedValue([structuredClone(chain)]);
    mockCategoryList.mockResolvedValue([]);
    mockCreate.mockResolvedValue({ ...structuredClone(chain), id: 'c2', steps: [] });
    mockUpdate.mockResolvedValue(structuredClone(chain));
    mockAddStep.mockResolvedValue({});
    mockUpdateStep.mockResolvedValue({});
    mockDeleteStep.mockResolvedValue(undefined);
    mockGetCoverage.mockResolvedValue(structuredClone(healthyCoverage));
    mockGetRoles.mockResolvedValue([{ id: 'r1', slug: 'treasurer', name: 'Treasurer' }]);
    mockGetPermissions.mockResolvedValue([{ name: 'finance.approve', description: '', category: 'finance' }]);
    mockGetUsers.mockResolvedValue([{ id: 'u9', username: 'jdoe', first_name: 'Jane', last_name: 'Doe' }]);
    useFinanceStore.setState({ approvalChains: [], budgetCategories: [], isLoading: false, error: null });
  });

  it('names every request type a chain can route in the page description', async () => {
    renderWithRouter(<ApprovalChainsSettingsPage />);
    expect(
      await screen.findByText(
        'Set who approves purchase requests, expense reports, check requests and reimbursement requests'
      )
    ).toBeInTheDocument();
  });

  it('adds a step at the end of the chain with a snake_case payload, then re-fetches', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Add step' }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText('Step name'), 'Board review');
    await user.selectOptions(within(dialog).getByLabelText('Approver type'), 'email');
    await user.type(within(dialog).getByLabelText('Approver email'), 'board@example.org');
    await user.type(within(dialog).getByLabelText('Auto-approve under ($)'), '250');
    const listCallsBefore = mockList.mock.calls.length;
    await user.click(within(dialog).getByRole('button', { name: 'Add step' }));

    await waitFor(() =>
      expect(mockAddStep).toHaveBeenCalledWith('c1', {
        step_order: 3,
        name: 'Board review',
        step_type: 'approval',
        approver_type: 'email',
        approver_value: 'board@example.org',
        allow_self_approval: false,
        auto_approve_under: '250',
      })
    );
    await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThan(listCallsBefore));
    expect(mockToastSuccess).toHaveBeenCalledWith('Step added');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('refuses an invalid approver email without calling the API', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Add step' }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText('Step name'), 'Board review');
    await user.selectOptions(within(dialog).getByLabelText('Approver type'), 'email');
    await user.type(within(dialog).getByLabelText('Approver email'), 'not-an-email');
    await user.click(within(dialog).getByRole('button', { name: 'Add step' }));

    expect(await within(dialog).findByText(/Enter one valid email address/)).toBeInTheDocument();
    expect(mockAddStep).not.toHaveBeenCalled();
  });

  it('offers positions from the positions list rather than a free-text box', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
    const dialog = screen.getByRole('dialog');
    const picker = within(dialog).getByLabelText('Position');
    expect(picker.tagName).toBe('SELECT');
    expect(picker).toHaveValue('treasurer');
  });

  it('sends null for an optional field the user cleared on edit', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Edit Trustee sign-off' }));
    const dialog = screen.getByRole('dialog');

    const autoApprove = within(dialog).getByLabelText('Auto-approve under ($)');
    expect(autoApprove).toHaveValue('500.00');
    await user.clear(autoApprove);
    await user.click(within(dialog).getByRole('button', { name: 'Save step' }));

    await waitFor(() =>
      expect(mockUpdateStep).toHaveBeenCalledWith('c1', 's2', {
        name: 'Trustee sign-off',
        step_type: 'approval',
        approver_type: 'email',
        approver_value: 'trustee@example.org',
        allow_self_approval: false,
        auto_approve_under: null,
      })
    );
  });

  it('clears approver fields when a step becomes a notification step', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
    const dialog = screen.getByRole('dialog');

    await user.selectOptions(within(dialog).getByLabelText('Step type'), 'notification');
    await user.click(within(dialog).getByRole('button', { name: 'Save step' }));

    await waitFor(() =>
      expect(mockUpdateStep).toHaveBeenCalledWith('c1', 's1', {
        name: 'Treasurer review',
        step_type: 'notification',
        approver_type: null,
        approver_value: null,
        allow_self_approval: false,
        auto_approve_under: null,
      })
    );
  });

  it('deletes a step only after confirmation, then renumbers the rest', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Delete Treasurer review' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/can be deleted only if no request has been routed through it yet/)
    ).toBeInTheDocument();
    expect(mockDeleteStep).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Delete step' }));

    await waitFor(() => expect(mockDeleteStep).toHaveBeenCalledWith('c1', 's1'));
    await waitFor(() => expect(mockUpdateStep).toHaveBeenCalledWith('c1', 's2', { step_order: 1 }));
    expect(mockUpdateStep).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).toHaveBeenCalledWith('Step deleted');
  });

  it('does not delete a step when the confirmation is declined', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Delete Treasurer review' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockDeleteStep).not.toHaveBeenCalled();
  });

  it('shows the refusal when a step requests have used cannot be deleted', async () => {
    mockDeleteStep.mockRejectedValue(new Error("This step can't be deleted: 1 request has been routed through it"));
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Delete Treasurer review' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete step' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("This step can't be deleted: 1 request has been routed through it")
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  // App review B20 pass 8 (FIN2-49): the delete is one request and the
  // renumbering after it is more. When only the renumbering failed, the step
  // was gone but the page reported the delete itself as failed.
  it('says the step was deleted when only the renumbering after it failed', async () => {
    mockUpdateStep.mockRejectedValue(new Error('Request failed with status code 500'));
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Delete Treasurer review' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete step' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(mockDeleteStep).toHaveBeenCalledWith('c1', 's1');
    expect(mockToastError).toHaveBeenCalledWith(
      'The step was deleted, but the steps after it could not be renumbered. Check the order below.'
    );
  });

  describe('deleting a chain', () => {
    beforeEach(() => {
      mockDelete.mockReset();
      mockDelete.mockResolvedValue(undefined);
    });

    it('says only an unused chain can be deleted and offers turning it off instead', async () => {
      const user = await openChainSteps();
      await user.click(screen.getByRole('button', { name: 'Delete chain Large purchases' }));

      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByText('Only a chain that no request has been routed through yet can be deleted.')
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/Turn the chain off instead: edit it and clear Active/)).toBeInTheDocument();
      expect(within(dialog).queryByText(/keep their approval history/)).not.toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('c1'));
      expect(mockToastSuccess).toHaveBeenCalledWith('Approval chain deleted');
    });

    it('shows the API’s refusal and keeps the chain listed', async () => {
      const refusal =
        "This approval chain can't be deleted: 2 requests have been routed through it, and deleting it would erase their approval history.";
      mockDelete.mockRejectedValue(new Error(refusal));
      const user = await openChainSteps();
      await user.click(screen.getByRole('button', { name: 'Delete chain Large purchases' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(refusal));
      expect(mockToastSuccess).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Delete chain Large purchases' })).toBeInTheDocument();
    });
  });

  it('moves a step up by swapping the two step_order values', async () => {
    const user = await openChainSteps();
    expect(screen.getByRole('button', { name: 'Move Treasurer review up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Trustee sign-off down' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Move Trustee sign-off up' }));

    await waitFor(() => expect(mockUpdateStep).toHaveBeenCalledTimes(2));
    expect(mockUpdateStep).toHaveBeenCalledWith('c1', 's2', { step_order: 1 });
    expect(mockUpdateStep).toHaveBeenCalledWith('c1', 's1', { step_order: 2 });
  });

  it('shows the server error and keeps the dialog open when saving a step fails', async () => {
    mockAddStep.mockRejectedValue(new Error('Approval chain not found'));
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Add step' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Step name'), 'Board review');
    await user.click(within(dialog).getByRole('button', { name: 'Add step' }));

    // In the dialog, which stays open, rather than a toast behind it.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Approval chain not found');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('shows the server error when a reorder fails', async () => {
    mockUpdateStep.mockRejectedValue(new Error('Approval chain step not found'));
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Move Trustee sign-off up' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Approval chain step not found'));
  });

  it('edits the chain name, description and active flag', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Edit chain Large purchases' }));
    const dialog = screen.getByRole('dialog');

    await user.clear(within(dialog).getByLabelText('Description'));
    await user.click(within(dialog).getByRole('checkbox', { name: /Active/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save chain' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c1', {
        name: 'Large purchases',
        description: null,
        is_active: false,
      })
    );
  });

  it('creates a chain with the snake_case fields the backend reads', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApprovalChainsSettingsPage />);
    await screen.findByRole('button', { name: /^Large purchases/ });

    await user.click(screen.getByRole('button', { name: 'New Chain' }));
    await user.type(screen.getByPlaceholderText('e.g., Large Purchase Approval'), 'Small purchases');
    await user.type(screen.getByPlaceholderText('No limit'), '1000');
    await user.click(screen.getByRole('button', { name: 'Create Chain' }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        name: 'Small purchases',
        description: undefined,
        applies_to: 'purchase_request',
        min_amount: undefined,
        max_amount: '1000',
        budget_category_id: undefined,
        is_default: false,
      })
    );
  });

  describe('approver coverage', () => {
    // The outer beforeEach resets every mock and installs a healthy report;
    // these tests override it per case.

    it('shows no warning when every approval step has someone who can act on it', async () => {
      await openChainSteps();

      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByText(/have no one who can act on them|has no one who can act on it/)
      ).not.toBeInTheDocument();
      expect(screen.queryByText('No active member can act on this step')).not.toBeInTheDocument();
    });

    it('flags each step nobody can act on, with how many requests are waiting, and says so at the top', async () => {
      mockGetCoverage.mockResolvedValue([
        coverageRow({ problem: 'not_found', eligibleActiveCount: 0, pendingRequestCount: 3 }),
        coverageRow({
          stepId: 's2',
          stepName: 'Trustee sign-off',
          stepOrder: 2,
          approverType: 'email',
          approverValue: 'trustee@',
          problem: 'invalid_email',
          eligibleActiveCount: 0,
        }),
      ]);
      await openChainSteps();

      expect(
        await screen.findByText(
          '2 approval steps have no one who can act on them. Requests waiting on them need an approvals admin to override, or fix the step.'
        )
      ).toBeInTheDocument();
      const steps = within(screen.getByRole('list', { name: 'Steps in Large purchases' }));
      const [first, second] = steps.getAllByRole('listitem');
      expect(within(first as HTMLElement).getByText('That position no longer exists')).toBeInTheDocument();
      expect(within(first as HTMLElement).getByText('3 requests waiting')).toBeInTheDocument();
      expect(within(second as HTMLElement).getByText('Not a valid email address')).toBeInTheDocument();
      expect(within(second as HTMLElement).queryByText(/requests? waiting/)).not.toBeInTheDocument();
    });

    it.each([
      ['no_value', 'position', 'No position chosen'],
      ['not_found', 'specific_user', 'That member no longer exists'],
      ['not_found', 'permission', 'That permission no longer exists'],
      ['no_active_members', 'position', 'No active member can act on this step'],
    ] as const)('words the %s problem for a %s approver plainly', async (problem, approverType, text) => {
      mockGetCoverage.mockResolvedValue([
        coverageRow({ problem, approverType, eligibleActiveCount: 0, pendingRequestCount: 1 }),
      ]);
      await openChainSteps();

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.getByText('1 request waiting')).toBeInTheDocument();
      expect(
        screen.getByText(
          '1 approval step has no one who can act on it. Requests waiting on it need an approvals admin to override, or fix the step.'
        )
      ).toBeInTheDocument();
    });

    it('re-checks coverage after a step is saved', async () => {
      const user = await openChainSteps();
      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(1));
      mockGetCoverage.mockResolvedValue([coverageRow({ problem: 'no_active_members', eligibleActiveCount: 0 })]);

      await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save step' }));

      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(2));
      expect(await screen.findByText('No active member can act on this step')).toBeInTheDocument();
    });

    it('re-checks coverage after a step is deleted and after a chain is edited', async () => {
      const user = await openChainSteps();
      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(1));

      await user.click(screen.getByRole('button', { name: 'Delete Treasurer review' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete step' }));
      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(2));

      await user.click(screen.getByRole('button', { name: 'Edit chain Large purchases' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save chain' }));
      await waitFor(() => expect(mockGetCoverage).toHaveBeenCalledTimes(3));
    });

    it('shows the API’s refusal of an approver value that does not resolve', async () => {
      mockUpdateStep.mockRejectedValue({
        response: {
          status: 400,
          data: { detail: 'Approver value "treasurer" is not a position in this organization.' },
        },
      });
      const user = await openChainSteps();
      await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save step' }));

      // Said inside the dialog, which stays open to correct it, rather than in
      // a toast behind it (forms review F-3).
      const dialog = screen.getByRole('dialog');
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Approver value "treasurer" is not a position in this organization.'
      );
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('puts a refused step field from the server on that field', async () => {
      mockUpdateStep.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
      });
      const user = await openChainSteps();
      await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Save step' }));

      expect(
        await within(dialog).findByRole('textbox', { name: /^Step name/, description: /Value is too long|too long/ })
      ).toHaveAttribute('aria-invalid', 'true');
    });

    it('says when coverage could not be checked rather than implying all is well', async () => {
      mockGetCoverage.mockRejectedValue(new Error('offline'));
      await openChainSteps();

      expect(
        await screen.findByText('Could not check whether every approval step has someone who can act on it.')
      ).toBeInTheDocument();
    });
  });

  it('explains in the step form that only the named approver can act, and that admins can override', async () => {
    const user = await openChainSteps();
    await user.click(screen.getByRole('button', { name: 'Edit Treasurer review' }));
    const dialog = within(screen.getByRole('dialog'));

    expect(
      dialog.getByText(/Only the approver chosen here can approve or deny this step in The Logbook/)
    ).toBeInTheDocument();
    expect(dialog.queryByText(/whatever you choose here/)).not.toBeInTheDocument();
    // Owner decision 2026-11-01: being named is the grant.
    expect(
      dialog.getByText(/A position or member chosen here can do so without the finance\.approve permission/)
    ).toBeInTheDocument();
  });

  it('names the budget category a chain is limited to on its card', async () => {
    mockList.mockResolvedValue([{ ...structuredClone(chain), budgetCategoryId: 'cat-1' }]);
    mockCategoryList.mockResolvedValue([{ id: 'cat-1', name: 'Training', isActive: true }]);
    renderWithRouter(<ApprovalChainsSettingsPage />);

    const card = await screen.findByRole('button', { name: /^Large purchases/ });
    expect(await within(card).findByText('Category: Training')).toBeInTheDocument();
  });

  it('offers no budget category for an expense report chain, and sends none', async () => {
    mockCategoryList.mockResolvedValue([{ id: 'cat-1', name: 'Training', isActive: true }]);
    const user = userEvent.setup();
    renderWithRouter(<ApprovalChainsSettingsPage />);
    await screen.findByRole('button', { name: /^Large purchases/ });

    await user.click(screen.getByRole('button', { name: 'New Chain' }));
    await user.type(screen.getByPlaceholderText('e.g., Large Purchase Approval'), 'Expenses');
    await user.selectOptions(await screen.findByLabelText(/Budget Category/), 'cat-1');
    await user.selectOptions(screen.getByLabelText(/Applies To/), 'expense_report');

    expect(screen.queryByLabelText(/Budget Category/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create Chain' }));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ applies_to: 'expense_report', budget_category_id: undefined })
      )
    );
  });

  it('says a new chain routes only the request type it applies to', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApprovalChainsSettingsPage />);
    await screen.findByRole('button', { name: /^Large purchases/ });

    await user.click(screen.getByRole('button', { name: 'New Chain' }));

    const appliesTo = screen.getByLabelText(/Applies To/);
    expect(appliesTo).toHaveAccessibleDescription(
      'A chain routes only this type of request. A type with no chain of its own is decided by hand by a finance approver.'
    );
  });

  // App review B20 pass 7: a failed load left the list empty, and the page
  // said "No approval chains configured" and offered New Chain, inviting a
  // second default chain beside the department's real ones.
  describe('when the chains cannot be loaded', () => {
    it('says so, instead of that none are configured', async () => {
      mockList.mockRejectedValueOnce(new Error('Server error'));
      const user = userEvent.setup();
      renderWithRouter(<ApprovalChainsSettingsPage />);

      expect(await screen.findByText(/approval chains could not be loaded/i)).toBeInTheDocument();
      expect(screen.queryByText('No approval chains configured')).not.toBeInTheDocument();
      // One alert for one failure: the page-wide banner said it again.
      expect(screen.queryByText('Server error')).not.toBeInTheDocument();
      // Nor a way to add a chain beside ones that cannot be seen.
      expect(screen.queryByRole('button', { name: 'New Chain' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByRole('button', { name: /^Large purchases/ })).toBeInTheDocument();
    });

    // The two loads shared one loading flag, so categories answering first
    // drew the empty state while the chains were still on their way.
    it('does not say none are configured while the chains are still loading', async () => {
      mockList.mockReturnValueOnce(new Promise(() => undefined));
      renderWithRouter(<ApprovalChainsSettingsPage />);

      await waitFor(() => expect(mockCategoryList).toHaveBeenCalled());
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByText('No approval chains configured')).not.toBeInTheDocument();
    });
  });
});
