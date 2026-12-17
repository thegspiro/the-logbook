/**
 * The Grant accounts section of Finance's QuickBooks settings: each grant
 * line's posting accounts and class, set by finance.manage, and spending paid
 * outside Finance recorded against a line.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GrantAccountsGrant, GrantAccountsLine, GrantLinePostingPayload } from '../types';

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToast = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: Object.assign((...args: unknown[]) => mockToast(...args) as unknown, {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  }),
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const list = vi.fn<() => Promise<GrantAccountsGrant[]>>();
const updatePosting = vi.fn<(lineId: string, data: GrantLinePostingPayload) => Promise<GrantAccountsLine>>();
vi.mock('../services/api', () => ({
  grantAccountsService: {
    list: () => list(),
    updatePosting: (lineId: string, data: GrantLinePostingPayload) => updatePosting(lineId, data),
  },
}));

const createExpenditure = vi.fn<(applicationId: string, data: object) => Promise<{ warnings?: string[] }>>();
vi.mock('@/modules/grants-fundraising/services/api', () => ({
  grantsService: {
    createExpenditure: (applicationId: string, data: object) => createExpenditure(applicationId, data),
  },
}));

import { renderWithRouter } from '@/test/utils';
import { useAuthStore } from '@/stores/authStore';
import { GrantAccountsSection } from './GrantAccountsSection';

const signIn = (permissions: string[]) => {
  useAuthStore.setState({ user: { id: 'u-1', permissions } as never });
};

const READY_LINE: GrantAccountsLine = {
  id: 'line-1',
  name: 'Turnout gear',
  category: 'equipment',
  qbAccountName: 'Grant Expense:Equipment',
  qbOffsetAccountName: 'Operating Checking',
  functionalClass: 'program',
};
const MISSING_LINE: GrantAccountsLine = {
  id: 'line-2',
  name: 'Instructor fees',
  category: 'training',
  qbAccountName: 'Grant Expense:Training',
  qbOffsetAccountName: null,
  functionalClass: null,
};
const GRANTS: GrantAccountsGrant[] = [
  { grantId: 'grant-1', grantTitle: 'AFG 2026', status: 'active', lines: [READY_LINE, MISSING_LINE] },
];

const rowFor = async (lineName: string) => {
  await screen.findByText(lineName);
  const row = screen.getAllByRole('row').find((r) => within(r).queryByText(lineName));
  if (!row) throw new Error(`no row for ${lineName}`);
  return row;
};

beforeEach(() => {
  list.mockReset();
  list.mockResolvedValue(structuredClone(GRANTS));
  updatePosting.mockReset();
  updatePosting.mockImplementation((lineId, data) =>
    Promise.resolve({
      ...(lineId === READY_LINE.id ? READY_LINE : MISSING_LINE),
      ...data,
    })
  );
  createExpenditure.mockReset();
  createExpenditure.mockResolvedValue({});
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
  mockToast.mockReset();
  signIn(['finance.view', 'finance.manage']);
});

describe('GrantAccountsSection', () => {
  it('lists each grant line and flags one missing an account', async () => {
    renderWithRouter(<GrantAccountsSection />);

    const ready = await rowFor('Turnout gear');
    expect(within(ready).getByText('AFG 2026')).toBeInTheDocument();
    expect(within(ready).getByText('Grant Expense:Equipment')).toBeInTheDocument();
    expect(within(ready).getByText('Operating Checking')).toBeInTheDocument();
    expect(within(ready).queryByText('Missing account')).not.toBeInTheDocument();

    const missing = await rowFor('Instructor fees');
    expect(within(missing).getByText('Missing account')).toBeInTheDocument();
  });

  it('saves typed accounts, and a cleared one as null', async () => {
    const user = userEvent.setup();
    renderWithRouter(<GrantAccountsSection />);

    const ready = await rowFor('Turnout gear');
    await user.click(within(ready).getByRole('button', { name: 'Edit the accounts for Turnout gear' }));

    const dialog = await screen.findByRole('dialog');
    const account = within(dialog).getByLabelText(/^Posts to/);
    const offset = within(dialog).getByLabelText(/^Paid from/);
    await user.clear(account);
    await user.type(account, '  Grant Expense:PPE  ');
    await user.clear(offset);
    await user.click(within(dialog).getByRole('button', { name: 'Save accounts' }));

    await waitFor(() =>
      expect(updatePosting).toHaveBeenCalledWith('line-1', {
        qbAccountName: 'Grant Expense:PPE',
        qbOffsetAccountName: null,
      })
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Grant line accounts saved');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // The row shows what the server saved, and is now missing an account.
    const saved = await rowFor('Turnout gear');
    expect(within(saved).getByText('Grant Expense:PPE')).toBeInTheDocument();
    expect(within(saved).getByText('Missing account')).toBeInTheDocument();
  });

  it("saves a line's class as soon as it is chosen", async () => {
    const user = userEvent.setup();
    renderWithRouter(<GrantAccountsSection />);

    await rowFor('Instructor fees');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Expense classification for Instructor fees' }),
      'management_general'
    );

    await waitFor(() =>
      expect(updatePosting).toHaveBeenCalledWith('line-2', { functionalClass: 'management_general' })
    );
  });

  it('records spending paid outside Finance against the line', async () => {
    const user = userEvent.setup();
    renderWithRouter(<GrantAccountsSection />);

    const ready = await rowFor('Turnout gear');
    await user.click(within(ready).getByRole('button', { name: 'Record outside spending for Turnout gear' }));

    const dialog = await screen.findByRole('dialog');
    const date = within(dialog).getByLabelText(/^Date/);
    await user.clear(date);
    await user.type(date, '2026-11-30');
    await user.type(within(dialog).getByLabelText(/^Amount/), '1250.50');
    await user.type(within(dialog).getByLabelText(/^Description/), 'Helmets bought by the county');
    await user.type(within(dialog).getByLabelText(/^Vendor/), 'County Supply');
    await user.click(within(dialog).getByRole('button', { name: 'Record spending' }));

    await waitFor(() =>
      expect(createExpenditure).toHaveBeenCalledWith('grant-1', {
        budgetItemId: 'line-1',
        expenditureDate: '2026-11-30',
        amount: 1250.5,
        description: 'Helmets bought by the county',
        vendor: 'County Supply',
      })
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Spending recorded on Turnout gear');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reports an overspend warning but records the spending (GF-7)', async () => {
    createExpenditure.mockResolvedValue({ warnings: ['Turnout gear is $250.00 over its budget.'] });
    const user = userEvent.setup();
    renderWithRouter(<GrantAccountsSection />);

    const ready = await rowFor('Turnout gear');
    await user.click(within(ready).getByRole('button', { name: 'Record outside spending for Turnout gear' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Amount/), '10');
    await user.type(within(dialog).getByLabelText(/^Description/), 'Boots');
    await user.click(within(dialog).getByRole('button', { name: 'Record spending' }));

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith('Turnout gear is $250.00 over its budget.', expect.any(Object))
    );
  });

  it('refuses to record spending without an amount or description', async () => {
    const user = userEvent.setup();
    renderWithRouter(<GrantAccountsSection />);

    const ready = await rowFor('Turnout gear');
    await user.click(within(ready).getByRole('button', { name: 'Record outside spending for Turnout gear' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Record spending' }));

    expect(within(dialog).getByText('Enter the amount spent.')).toBeInTheDocument();
    expect(within(dialog).getByText('Describe what was bought.')).toBeInTheDocument();
    expect(createExpenditure).not.toHaveBeenCalled();
  });

  it('is absent for a member without finance.manage', () => {
    signIn(['finance.view']);
    renderWithRouter(<GrantAccountsSection />);

    expect(screen.queryByRole('heading', { name: 'Grant accounts' })).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});
