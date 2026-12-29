/**
 * Dues administration on the dues page.
 *
 * A `finance.manage` holder creates and edits schedules, generates member
 * dues, records payments, waives and reverses waivers, and reads a member's
 * payment ledger. Everyone else reads the list and nothing more. Every write
 * re-reads the list and the summary rather than adjusting them locally.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { DuesPayment, DuesPeriod, DuesSchedule, MemberDues } from '../types';

const fetchDuesSchedules = vi.fn();
const fetchMemberDues = vi.fn();
const fetchDuesSummary = vi.fn();
let storeState: Record<string, unknown> = {};
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(storeState) : storeState,
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

let granted = new Set<string>();
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p) => granted.has(p) }),
}));

const createSchedule = vi.fn();
const updateSchedule = vi.fn();
const generateDues = vi.fn();
const listPeriods = vi.fn();
const recordPayment = vi.fn();
const listPayments = vi.fn();
const reversePayment = vi.fn();
const waive = vi.fn();
const unwaive = vi.fn();
const exempt = vi.fn();
const unexempt = vi.fn();
vi.mock('../services/api', () => ({
  duesService: {
    createSchedule: (...args: unknown[]) => createSchedule(...args) as unknown,
    updateSchedule: (...args: unknown[]) => updateSchedule(...args) as unknown,
    periods: (...args: unknown[]) => listPeriods(...args) as unknown,
    generateDues: (...args: unknown[]) => generateDues(...args) as unknown,
    recordPayment: (...args: unknown[]) => recordPayment(...args) as unknown,
    listPayments: (...args: unknown[]) => listPayments(...args) as unknown,
    reversePayment: (...args: unknown[]) => reversePayment(...args) as unknown,
    waive: (...args: unknown[]) => waive(...args) as unknown,
    unwaive: (...args: unknown[]) => unwaive(...args) as unknown,
    exempt: (...args: unknown[]) => exempt(...args) as unknown,
    unexempt: (...args: unknown[]) => unexempt(...args) as unknown,
    // The schedule form's membership-type picker; none configured here.
    membershipTypeOptions: () => Promise.resolve([]),
  },
  // The schedule form's fiscal-year picker; none open here.
  fiscalYearService: { options: () => Promise.resolve([]) },
}));

import DuesManagementPage from './DuesManagementPage';

const schedule = (overrides: Partial<DuesSchedule> = {}): DuesSchedule => ({
  id: 'sch-2027',
  organizationId: 'org',
  name: '2027 annual dues',
  amount: '120.00',
  frequency: 'annual',
  dueDate: '2027-03-01T00:00:00Z',
  gracePeriodDays: 30,
  isActive: true,
  notes: 'Board vote 10/7',
  createdBy: 'u-t',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  ...overrides,
});

const dues = (overrides: Partial<MemberDues> = {}): MemberDues => ({
  id: 'd-terry',
  organizationId: 'org',
  duesScheduleId: 'sch-2027',
  userId: 'u-terry',
  billingPeriod: '2027',
  memberName: 'Terry Heather',
  amountDue: '120.00',
  amountPaid: '20.00',
  status: 'partial',
  dueDate: '2027-03-01T00:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  ...overrides,
});

const renderPage = () =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/finance/dues']}>
        <DuesManagementPage />
      </MemoryRouter>
    </ConfirmProvider>
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of [
    fetchDuesSchedules,
    fetchMemberDues,
    fetchDuesSummary,
    createSchedule,
    updateSchedule,
    generateDues,
    listPeriods,
    recordPayment,
    listPayments,
    reversePayment,
    waive,
    unwaive,
    exempt,
    unexempt,
  ]) {
    m.mockReset();
  }
  fetchDuesSchedules.mockResolvedValue(undefined);
  fetchMemberDues.mockResolvedValue(undefined);
  fetchDuesSummary.mockResolvedValue(undefined);
  granted = new Set(['finance.view', 'finance.manage']);
  storeState = {
    duesSchedules: [schedule()],
    memberDues: [
      dues(),
      dues({ id: 'd-ann', userId: 'u-ann', memberName: 'Ann Lee', status: 'waived', waiveReason: 'Hardship' }),
    ],
    duesSummary: null,
    isLoading: false,
    error: null,
    fetchDuesSchedules,
    fetchMemberDues,
    fetchDuesSummary,
  };
});

describe('reading', () => {
  it('names each member rather than showing their id', () => {
    renderPage();
    expect(screen.getByText('Terry Heather')).toBeInTheDocument();
    expect(screen.queryByText('u-terry')).not.toBeInTheDocument();
  });

  it('offers no administration to a member without finance.manage', () => {
    granted = new Set(['finance.view']);
    renderPage();
    expect(screen.queryByRole('button', { name: /new schedule/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record a payment/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /waive the dues/i })).not.toBeInTheDocument();
    // The ledger is still theirs to read.
    expect(screen.getByRole('button', { name: 'Payment history for Terry Heather' })).toBeInTheDocument();
  });

  // W66: the reflowed table hides a cell without data-label under 768px, so
  // on a phone the row's actions — Record payment included — were not there.
  it('keeps the row actions in the stacked phone layout', () => {
    renderPage();
    const actions = screen
      .getAllByRole('cell')
      .find((cell) => within(cell).queryByRole('button', { name: 'Payment history for Terry Heather' }));
    expect(actions).toHaveAttribute('data-label');
  });
});

describe('schedules', () => {
  it('creates a schedule with blanks omitted and the due date at midnight in the department zone', async () => {
    createSchedule.mockResolvedValue(schedule({ id: 'sch-new' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /new schedule/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), '2028 annual dues');
    await user.type(within(dialog).getByLabelText(/^Amount per member/), '150');
    await user.selectOptions(within(dialog).getByLabelText(/^Frequency/), 'quarterly');
    await user.type(within(dialog).getByLabelText(/^Due date/), '2028-03-01');
    await user.click(within(dialog).getByRole('button', { name: 'Create schedule' }));

    await waitFor(() => expect(createSchedule).toHaveBeenCalledTimes(1));
    expect(createSchedule).toHaveBeenCalledWith({
      name: '2028 annual dues',
      amount: '150.00',
      frequency: 'quarterly',
      dueDate: '2028-03-01T00:00:00.000Z',
      // The form's 2026-11-01 terms: the default grace period, no fee, no
      // fiscal year, every member.
      gracePeriodDays: 30,
      lateFeeAmount: undefined,
      fiscalYearId: undefined,
      appliesToMembershipTypes: undefined,
      notes: undefined,
    });
    await waitFor(() => expect(fetchDuesSchedules).toHaveBeenCalledTimes(2));
  });

  it('refuses to save without a name, an amount or a due date', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /new schedule/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create schedule' }));
    expect(screen.getByText(/give the schedule a name/i)).toBeInTheDocument();
    expect(screen.getByText(/enter an amount greater than zero/i)).toBeInTheDocument();
    expect(screen.getByText(/enter the date dues are due/i)).toBeInTheDocument();
    expect(createSchedule).not.toHaveBeenCalled();
  });

  it('edits a schedule sending every field, a cleared note as null', async () => {
    updateSchedule.mockResolvedValue(schedule({ isActive: false }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /2027 annual dues/ }));
    await user.click(screen.getByRole('button', { name: /edit schedule/i }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Due date/)).toHaveValue('2027-03-01');
    await user.clear(within(dialog).getByLabelText(/notes/i));
    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Save schedule' }));

    await waitFor(() =>
      expect(updateSchedule).toHaveBeenCalledWith('sch-2027', {
        name: '2027 annual dues',
        amount: '120.00',
        frequency: 'annual',
        dueDate: '2027-03-01T00:00:00.000Z',
        gracePeriodDays: 30,
        lateFeeAmount: null,
        fiscalYearId: null,
        appliesToMembershipTypes: null,
        isActive: false,
        notes: null,
        // Blank: the department's defaults apply.
        qbIncomeAccount: null,
        qbDepositAccount: null,
      })
    );
  });

  it("sends a schedule's own QuickBooks accounts, trimmed", async () => {
    createSchedule.mockResolvedValue(schedule({ id: 'sch-new' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /new schedule/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Fines');
    await user.type(within(dialog).getByLabelText(/^Amount per member/), '10');
    await user.type(within(dialog).getByLabelText(/^Due date/), '2028-03-01');
    await user.type(within(dialog).getByLabelText(/Income account/), ' Fines Income ');
    await user.click(within(dialog).getByRole('button', { name: 'Create schedule' }));

    await waitFor(() =>
      expect(createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ qbIncomeAccount: 'Fines Income', qbDepositAccount: undefined })
      )
    );
  });

  describe('generating dues', () => {
    const quarters: DuesPeriod[] = [
      {
        key: '2027-Q1',
        label: 'Quarter 1 of 2027',
        dueDate: '2027-02-01T00:00:00Z',
        membersBilled: 14,
        suggested: false,
      },
      {
        key: '2027-Q2',
        label: 'Quarter 2 of 2027',
        dueDate: '2027-05-01T00:00:00Z',
        membersBilled: 0,
        suggested: true,
      },
    ];

    const openDialog = async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole('button', { name: /2027 annual dues/ }));
      await user.click(screen.getByRole('button', { name: /generate dues/i }));
      await screen.findByRole('dialog');
      return user;
    };

    // The page has a button of the same name behind the dialog.
    const generateButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Generate dues' });

    beforeEach(() => {
      listPeriods.mockReset();
      listPeriods.mockResolvedValue(quarters);
      generateDues.mockReset();
      generateDues.mockResolvedValue({ generated: 14, exempt: 0 });
    });

    it('opens on the period being collected and bills it', async () => {
      const user = await openDialog();

      const picker = await screen.findByLabelText('Period to bill');
      expect(listPeriods).toHaveBeenCalledWith('sch-2027');
      expect(picker).toHaveValue('2027-Q2');
      expect(picker).toHaveAccessibleDescription('Due 5/1/2027, nobody billed yet.');
      await user.click(generateButton());

      await waitFor(() => expect(generateDues).toHaveBeenCalledWith('sch-2027', '2027-Q2'));
      expect(toastSuccess).toHaveBeenCalledWith('Dues for Quarter 2 of 2027 generated for 14 members');
      expect(fetchDuesSummary).toHaveBeenLastCalledWith('sch-2027');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('can bill an earlier period again for members who joined since', async () => {
      generateDues.mockResolvedValue({ generated: 1, exempt: 1 });
      const user = await openDialog();

      const picker = await screen.findByLabelText('Period to bill');
      await user.selectOptions(picker, 'Quarter 1 of 2027');
      expect(picker).toHaveAccessibleDescription('Due 2/1/2027, 14 members billed.');
      await user.click(generateButton());

      await waitFor(() => expect(generateDues).toHaveBeenCalledWith('sch-2027', '2027-Q1'));
      expect(toastSuccess).toHaveBeenCalledWith('Dues for Quarter 1 of 2027 generated for 1 member, 1 of them exempt');
    });

    it('says when everyone was already billed for the period', async () => {
      generateDues.mockResolvedValue({ generated: 0, exempt: 0 });
      const user = await openDialog();
      await screen.findByLabelText('Period to bill');
      await user.click(generateButton());

      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith('Everyone this schedule bills already has dues for Quarter 2 of 2027')
      );
    });

    it('bills nobody when declined', async () => {
      const user = await openDialog();
      await user.click(screen.getByRole('button', { name: 'Not now' }));
      expect(generateDues).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('cannot bill when the periods could not be loaded', async () => {
      listPeriods.mockRejectedValue(new Error('Server unavailable'));
      await openDialog();
      expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
      expect(generateButton()).toBeDisabled();
    });

    it('says why there is nothing to bill', async () => {
      listPeriods.mockResolvedValue([]);
      await openDialog();
      expect(await screen.findByText(/No period of this schedule falls due inside its fiscal year/)).toBeVisible();
      expect(generateButton()).toBeDisabled();
    });

    it('keeps the dialog open with the reason when the server refuses', async () => {
      generateDues.mockRejectedValue(new Error('This fiscal year is closed'));
      const user = await openDialog();
      const picker = await screen.findByLabelText('Period to bill');
      await user.click(generateButton());

      await waitFor(() => expect(picker).toHaveAccessibleDescription(/This fiscal year is closed/));
      expect(toastSuccess).not.toHaveBeenCalled();
    });
  });
});

describe('member dues', () => {
  it('records a payment, defaulting the amount to what is still owed', async () => {
    recordPayment.mockResolvedValue(dues({ amountPaid: '120.00', status: 'paid' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Record payment for Terry Heather' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Amount received')).toHaveValue(100);
    await user.selectOptions(within(dialog).getByLabelText(/method/i), 'check');
    await user.type(within(dialog).getByLabelText(/reference/i), '1042');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));

    await waitFor(() =>
      expect(recordPayment).toHaveBeenCalledWith('d-terry', {
        amountPaid: '100.00',
        paymentMethod: 'check',
        transactionReference: '1042',
        notes: undefined,
      })
    );
    await waitFor(() => expect(fetchMemberDues).toHaveBeenCalledTimes(2));
  });

  it('shows the backend refusal when a payment is rejected', async () => {
    recordPayment.mockRejectedValue(new Error('These dues are marked waived and are not owing.'));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Record payment for Terry Heather' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('These dues are marked waived and are not owing.'));
  });

  it('waives owing dues with a reason', async () => {
    waive.mockResolvedValue(dues({ status: 'waived' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Waive the dues for Terry Heather' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('will no longer owe the $100.00 still due on this schedule');
    await user.type(within(dialog).getByLabelText('Reason'), 'Hardship, board approved');
    await user.click(within(dialog).getByRole('button', { name: 'Waive dues' }));

    await waitFor(() => expect(waive).toHaveBeenCalledWith('d-terry', 'Hardship, board approved'));
    expect(toastSuccess).toHaveBeenCalledWith('Dues waived');
  });

  it('marks owing dues exempt with a reason', async () => {
    exempt.mockResolvedValue(dues({ status: 'exempt' }));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Mark exempt from these dues: Terry Heather' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^reason/i), 'Life member');
    await user.click(within(dialog).getByRole('button', { name: 'Mark exempt' }));

    await waitFor(() => expect(exempt).toHaveBeenCalledWith('d-terry', 'Life member'));
    expect(toastSuccess).toHaveBeenCalledWith('Terry Heather is exempt from these dues');
  });

  it('offers an exempt record only the removal of the exemption', async () => {
    storeState = {
      ...storeState,
      memberDues: [dues({ id: 'd-lee', memberName: 'Lee Life', status: 'exempt', waiveReason: 'Life member' })],
    };
    unexempt.mockResolvedValue(dues({ id: 'd-lee', status: 'pending' }));
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByRole('button', { name: /waive the dues|record payment/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove the exemption for Lee Life' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/why are you removing/i), 'Wrong member');
    await user.click(within(dialog).getByRole('button', { name: 'Remove exemption' }));

    await waitFor(() => expect(unexempt).toHaveBeenCalledWith('d-lee', 'Wrong member'));
    expect(toastSuccess).toHaveBeenCalledWith('Exemption removed — the dues are Pending again');
  });

  it('offers a waived record only a reversal, which needs a reason', async () => {
    unwaive.mockResolvedValue(dues({ id: 'd-ann', status: 'pending' }));
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByRole('button', { name: 'Record payment for Ann Lee' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Waive the dues for Ann Lee' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reverse waiver for Ann Lee' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/why are you reversing/i), 'Waived by mistake');
    await user.click(within(dialog).getByRole('button', { name: 'Reverse waiver' }));

    await waitFor(() => expect(unwaive).toHaveBeenCalledWith('d-ann', 'Waived by mistake'));
    expect(toastSuccess).toHaveBeenCalledWith('Waiver reversed — the dues are Pending again');
  });

  it('lists every payment in the ledger', async () => {
    listPayments.mockResolvedValue([
      {
        id: 'p1',
        organizationId: 'org',
        memberDuesId: 'd-terry',
        amount: '20.00',
        paymentMethod: 'cash',
        transactionReference: null,
        receivedAt: '2026-10-02T15:00:00Z',
        createdAt: '2026-10-02T15:00:00Z',
        updatedAt: '2026-10-02T15:00:00Z',
      },
    ]);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Payment history for Terry Heather' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('Cash')).toBeInTheDocument();
    expect(listPayments).toHaveBeenCalledWith('d-terry');
  });
});

describe('reversing a payment', () => {
  const payment = (overrides: Partial<DuesPayment> = {}): DuesPayment => ({
    id: 'p-1',
    organizationId: 'org',
    memberDuesId: 'd-terry',
    amount: '20.00',
    paymentMethod: 'check',
    receivedAt: '2026-10-02T15:00:00Z',
    recordedByName: 'Tess Treasurer',
    createdAt: '2026-10-02T15:00:00Z',
    updatedAt: '2026-10-02T15:00:00Z',
    ...overrides,
  });
  const reversed = payment({
    reversedAt: '2026-10-20T15:00:00Z',
    reversedByName: 'Tess Treasurer',
    reversalReason: 'Check returned unpaid',
  });

  const openReversal = async (user: ReturnType<typeof userEvent.setup>) => {
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Payment history for Terry Heather' }));
    await user.click(await screen.findByRole('button', { name: 'Reverse payment of $20.00' }));
  };

  beforeEach(() => {
    listPayments.mockResolvedValue([payment()]);
  });

  it('needs a reason, sends it, and returns to the history with the payment marked reversed', async () => {
    reversePayment.mockResolvedValue(dues({ amountPaid: '0.00', status: 'pending', memberName: null }));
    const user = userEvent.setup();
    await openReversal(user);

    const dialog = screen.getByRole('dialog', { name: 'Reverse payment' });
    expect(dialog).toHaveTextContent('They owe it again');
    await user.click(within(dialog).getByRole('button', { name: 'Reverse payment' }));
    expect(within(dialog).getByText('Reason is required.')).toBeInTheDocument();
    expect(reversePayment).not.toHaveBeenCalled();

    listPayments.mockResolvedValue([reversed]);
    fetchMemberDues.mockClear();
    await user.type(within(dialog).getByLabelText('Reason'), 'Check returned unpaid');
    await user.click(within(dialog).getByRole('button', { name: 'Reverse payment' }));

    expect(await screen.findByText(/Reversed .* by Tess Treasurer: Check returned unpaid/)).toBeInTheDocument();
    expect(reversePayment).toHaveBeenCalledWith('d-terry', 'p-1', 'Check returned unpaid');
    expect(screen.getByRole('dialog', { name: 'Payment history' })).toHaveTextContent('Terry Heather: $0.00 paid');
    expect(screen.queryByRole('button', { name: 'Reverse payment of $20.00' })).not.toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith('Payment reversed. The dues are now Pending.');
    expect(fetchMemberDues).toHaveBeenCalled();
  });

  it('keeps the reason and shows why when the server refuses', async () => {
    reversePayment.mockRejectedValue({
      response: { status: 400, data: { detail: 'You cannot reverse a payment on your own dues' } },
    });
    const user = userEvent.setup();
    await openReversal(user);
    await user.type(screen.getByLabelText('Reason'), 'Refunded');
    await user.click(screen.getByRole('button', { name: 'Reverse payment' }));
    expect(await screen.findByText('You cannot reverse a payment on your own dues')).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveValue('Refunded');
  });

  it('goes back to the history when the payment is kept', async () => {
    const user = userEvent.setup();
    await openReversal(user);
    await user.click(screen.getByRole('button', { name: 'Keep payment' }));
    expect(await screen.findByRole('button', { name: 'Reverse payment of $20.00' })).toBeInTheDocument();
    expect(reversePayment).not.toHaveBeenCalled();
  });

  it('does not say waived dues are owed again', async () => {
    storeState = { ...storeState, memberDues: [dues({ status: 'waived', waiveReason: 'Hardship' })] };
    const user = userEvent.setup();
    await openReversal(user);
    expect(screen.getByRole('dialog', { name: 'Reverse payment' })).not.toHaveTextContent('They owe it again');
  });

  it('is not offered to a member who may only read the ledger', async () => {
    granted = new Set(['finance.view']);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Payment history for Terry Heather' }));
    expect(await screen.findByText('Recorded by Tess Treasurer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reverse payment/ })).not.toBeInTheDocument();
  });

  it('names an exemption as one in the history, not as a waiver', async () => {
    storeState = { ...storeState, memberDues: [dues({ status: 'exempt', waiveReason: 'Life member' })] };
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Payment history for Terry Heather' }));
    expect(await screen.findByText('Exempt: Life member')).toBeInTheDocument();
    expect(screen.queryByText('Waived: Life member')).not.toBeInTheDocument();
  });
});
