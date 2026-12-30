/**
 * The Zeffy page: who sees what, and what a link sends.
 *
 * The start date is the guard against counting money twice, so the payload
 * is asserted exactly: a blank date omits `applyFrom` (the backend reads that
 * as "from now on"), a chosen date sends the department's local midnight, and
 * re-saving an existing link without touching the date leaves it alone.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '@/test/utils';
import type { ZeffyCampaign, ZeffyDuesMatch, ZeffyPayment, ZeffyStatus } from '../types';

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
}));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

let granted = new Set<string>();
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p) => granted.has(p) }),
}));

const getStatus = vi.fn();
const listZeffyCampaigns = vi.fn();
const listLinks = vi.fn();
const saveLink = vi.fn();
const deleteLink = vi.fn();
const listPayments = vi.fn();
const syncNow = vi.fn();
const listDuesSchedules = vi.fn();
const listCampaigns = vi.fn();
const listEvents = vi.fn();
const getDuesMatch = vi.fn();
const confirmDues = vi.fn();
const markHandled = vi.fn();
vi.mock('../services/api', () => ({
  zeffyService: {
    getStatus: (...args: unknown[]) => getStatus(...args) as unknown,
    listCampaigns: (...args: unknown[]) => listZeffyCampaigns(...args) as unknown,
    listLinks: (...args: unknown[]) => listLinks(...args) as unknown,
    saveLink: (...args: unknown[]) => saveLink(...args) as unknown,
    deleteLink: (...args: unknown[]) => deleteLink(...args) as unknown,
    listPayments: (...args: unknown[]) => listPayments(...args) as unknown,
    syncNow: (...args: unknown[]) => syncNow(...args) as unknown,
    listDuesSchedules: (...args: unknown[]) => listDuesSchedules(...args) as unknown,
    getDuesMatch: (...args: unknown[]) => getDuesMatch(...args) as unknown,
    confirmDues: (...args: unknown[]) => confirmDues(...args) as unknown,
    markHandled: (...args: unknown[]) => markHandled(...args) as unknown,
  },
  fundraisingService: {
    listCampaigns: (...args: unknown[]) => listCampaigns(...args) as unknown,
    listFundraisingEvents: (...args: unknown[]) => listEvents(...args) as unknown,
  },
}));

import ZeffyPage from './ZeffyPage';

const connected: ZeffyStatus = {
  connected: true,
  integrationId: 'int-1',
  webhookConfigured: false,
  lastSyncAt: null,
  stateCounts: { needs_review: 1, unmatched: 2 },
};

const zeffyCampaign = (overrides: Partial<ZeffyCampaign> = {}): ZeffyCampaign => ({
  id: 'zc-1',
  title: 'Engine Fund Drive',
  campaignType: 'donation_form',
  category: 'donation',
  status: 'active',
  url: 'https://zeffy.example/c/1',
  isArchived: false,
  raised: '1250.00',
  currency: 'usd',
  link: null,
  ...overrides,
});

const payment = (overrides: Partial<ZeffyPayment> = {}): ZeffyPayment => ({
  id: 'row-1',
  zeffyPaymentId: 'pay_1',
  zeffyCampaignId: 'zc-1',
  campaignTitle: 'Engine Fund Drive',
  campaignCategory: 'donation',
  paymentType: 'online',
  zeffyStatus: 'succeeded',
  refundStatus: 'none',
  amount: '50.00',
  refundedAmount: '0.00',
  currency: 'USD',
  ticketCount: 0,
  paidAt: '2026-10-01T12:00:00Z',
  payerName: 'Pat Donor',
  receiptUrl: null,
  state: 'unmatched',
  stateDetail: 'No member has the email address the payer used.',
  appliedTargetType: null,
  donationId: null,
  fundraisingEventId: null,
  memberDuesId: null,
  appliedAmount: '0.00',
  updatedAt: '2026-10-01T12:00:00Z',
  ...overrides,
});

const heldDues = (overrides: Partial<ZeffyPayment> = {}): ZeffyPayment =>
  payment({
    zeffyPaymentId: 'pay_m',
    campaignTitle: 'Membership 2027',
    payerName: 'Dana Parent',
    amount: '120.00',
    stateDetail: 'Waiting for a treasurer to confirm which member’s dues it pays.',
    awaitingDuesConfirmation: true,
    ...overrides,
  });

const duesMatch = (overrides: Partial<ZeffyDuesMatch> = {}): ZeffyDuesMatch => ({
  zeffyPaymentId: 'pay_m',
  netAmount: '120.00',
  currency: 'USD',
  payerName: 'Dana Parent',
  suggestedUserId: 'u-dana',
  candidates: [
    { userId: 'u-dana', name: 'Dana Member', memberDuesId: 'md-1', balance: '120.00' },
    { userId: 'u-junior', name: 'Jo Junior', memberDuesId: 'md-2', balance: '60.00' },
  ],
  ...overrides,
});

const resetMocks = () => {
  for (const mock of [
    getStatus,
    listZeffyCampaigns,
    listLinks,
    saveLink,
    deleteLink,
    listPayments,
    syncNow,
    listDuesSchedules,
    listCampaigns,
    listEvents,
    getDuesMatch,
    confirmDues,
    markHandled,
    toastError,
    toastSuccess,
  ]) {
    mock.mockReset();
  }
  getStatus.mockResolvedValue(connected);
  listZeffyCampaigns.mockResolvedValue([zeffyCampaign()]);
  listLinks.mockResolvedValue([]);
  saveLink.mockResolvedValue({});
  deleteLink.mockResolvedValue(undefined);
  listPayments.mockResolvedValue({ items: [payment()], total: 1 });
  syncNow.mockResolvedValue({ links: 1, paymentsRead: 3, retriedApplied: 0, complete: true, rateLimited: false });
  listDuesSchedules.mockResolvedValue([{ id: 'ds-1', name: 'Annual dues', isActive: true }]);
  listCampaigns.mockResolvedValue([{ id: 'fc-1', name: 'Engine fund' }]);
  listEvents.mockResolvedValue([{ id: 'fe-1', name: 'Pancake breakfast' }]);
  getDuesMatch.mockResolvedValue(duesMatch());
  confirmDues.mockResolvedValue(payment({ state: 'applied' }));
  markHandled.mockResolvedValue(payment({ state: 'handled' }));
};

describe('ZeffyPage — a fundraising manager', () => {
  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view', 'fundraising.manage']);
  });

  it('links a campaign from now on when no start date is chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Fundraising campaign/), 'fc-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() =>
      expect(saveLink).toHaveBeenCalledWith('zc-1', {
        targetType: 'fundraising_campaign',
        targetId: 'fc-1',
        zeffyCampaignTitle: 'Engine Fund Drive',
        applyFrom: undefined,
      })
    );
  });

  it('sends a chosen start date as local midnight', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Fundraising campaign/), 'fc-1');
    await user.type(within(dialog).getByLabelText(/Apply payments made on or after/), '2026-09-01');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() => expect(saveLink).toHaveBeenCalledTimes(1));
    expect(saveLink.mock.calls[0]?.[1]).toMatchObject({ applyFrom: '2026-09-01T00:00:00.000Z' });
  });

  it('does not move an existing link’s start when the date is untouched', async () => {
    listZeffyCampaigns.mockResolvedValue([
      zeffyCampaign({
        link: {
          id: 'l-1',
          zeffyCampaignId: 'zc-1',
          targetType: 'fundraising_campaign',
          targetId: 'fc-1',
          targetName: 'Engine fund',
          applyFrom: '2026-10-15T14:30:00Z',
          createdAt: '2026-10-15T14:30:00Z',
          updatedAt: '2026-10-15T14:30:00Z',
        },
      }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Change link for Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() => expect(saveLink).toHaveBeenCalledTimes(1));
    expect(saveLink.mock.calls[0]?.[1]).toMatchObject({ targetId: 'fc-1', applyFrom: undefined });
  });

  it('refuses to save without a record chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    // Said on the record picker itself now, not in a banner above the form (forms review F-4).
    expect(within(dialog).getByLabelText(/^Fundraising campaign/)).toHaveAccessibleDescription(
      'Choose the fundraising campaign to link.'
    );
    expect(saveLink).not.toHaveBeenCalled();
  });

  it('puts a refused start date on its field', async () => {
    saveLink.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'apply_from', message: 'Invalid date format' }] } },
    });
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Fundraising campaign/), 'fc-1');
    await user.type(within(dialog).getByLabelText(/Apply payments made on or after/), '2026-09-01');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Apply payments made on or after/)).toHaveAccessibleDescription(
        expect.stringContaining('Start date needs a valid date.') as string
      )
    );
  });

  it('asks before Cancel throws a chosen record away', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link Zeffy campaign' });
    await user.selectOptions(within(dialog).getByLabelText(/^Fundraising campaign/), 'fc-1');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText(/^Fundraising campaign/)).toHaveValue('fc-1');
  });

  it('does not offer member dues without finance.manage', async () => {
    listZeffyCampaigns.mockResolvedValue([zeffyCampaign({ category: 'membership', title: 'Memberships' })]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Memberships' }));
    const dialog = await screen.findByRole('dialog');
    const kinds = within(dialog).getByLabelText('Record payments as');
    expect(within(kinds).queryByRole('option', { name: 'Member dues' })).not.toBeInTheDocument();
    expect(listDuesSchedules).not.toHaveBeenCalled();
  });

  it('defaults a membership campaign to member dues for a finance manager', async () => {
    granted.add('finance.manage');
    granted.add('finance.view');
    listZeffyCampaigns.mockResolvedValue([zeffyCampaign({ category: 'membership', title: 'Memberships' })]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Memberships' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Record payments as')).toHaveValue('dues_schedule');
    await user.selectOptions(within(dialog).getByLabelText(/^Member dues/), 'ds-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() => expect(saveLink).toHaveBeenCalledTimes(1));
    expect(saveLink.mock.calls[0]?.[1]).toMatchObject({ targetType: 'dues_schedule', targetId: 'ds-1' });
  });

  const duesLinked = () =>
    zeffyCampaign({
      category: 'membership',
      title: 'Memberships',
      link: {
        id: 'l-2',
        zeffyCampaignId: 'zc-1',
        targetType: 'dues_schedule',
        targetId: 'ds-1',
        targetName: 'Annual dues',
        applyFrom: '2026-10-15T14:30:00Z',
        createdAt: '2026-10-15T14:30:00Z',
        updatedAt: '2026-10-15T14:30:00Z',
      },
    });

  it('does not offer to change or unlink a dues link without finance.manage', async () => {
    listZeffyCampaigns.mockResolvedValue([duesLinked()]);
    renderWithRouter(<ZeffyPage />);

    expect(await screen.findByText('Changing a member dues link needs finance access.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change link for Memberships' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlink Memberships' })).not.toBeInTheDocument();
  });

  it('lets a finance manager change a dues link', async () => {
    granted.add('finance.manage');
    granted.add('finance.view');
    listZeffyCampaigns.mockResolvedValue([duesLinked()]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Change link for Memberships' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Record payments as')).toHaveValue('dues_schedule');
    expect(within(dialog).getByLabelText(/^Member dues/)).toHaveValue('ds-1');
    expect(screen.queryByText('Changing a member dues link needs finance access.')).not.toBeInTheDocument();
  });

  it('does not offer member dues to a finance manager who cannot read the schedules', async () => {
    granted.add('finance.manage');
    listZeffyCampaigns.mockResolvedValue([zeffyCampaign({ category: 'membership', title: 'Memberships' })]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Link Memberships' }));
    const kinds = within(await screen.findByRole('dialog')).getByLabelText('Record payments as');
    expect(within(kinds).queryByRole('option', { name: 'Member dues' })).not.toBeInTheDocument();
    expect(listDuesSchedules).not.toHaveBeenCalled();
  });

  it('sends the current time when an existing start date is cleared', async () => {
    listZeffyCampaigns.mockResolvedValue([
      zeffyCampaign({
        link: {
          id: 'l-1',
          zeffyCampaignId: 'zc-1',
          targetType: 'fundraising_campaign',
          targetId: 'fc-1',
          targetName: 'Engine fund',
          applyFrom: '2025-01-01T00:00:00Z',
          createdAt: '2026-10-15T14:30:00Z',
          updatedAt: '2026-10-15T14:30:00Z',
        },
      }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Change link for Engine Fund Drive' }));
    const dialog = await screen.findByRole('dialog');
    const before = Date.now();
    await user.clear(within(dialog).getByLabelText(/Apply payments made on or after/));
    await user.click(within(dialog).getByRole('button', { name: 'Save link' }));

    await waitFor(() => expect(saveLink).toHaveBeenCalledTimes(1));
    const sent = (saveLink.mock.calls[0]?.[1] as { applyFrom?: string }).applyFrom;
    expect(sent).toBeDefined();
    expect(Date.parse(sent ?? '')).toBeGreaterThanOrEqual(before - 1000);
  });

  it('shows a failure to load the linkable records, with a retry', async () => {
    listCampaigns.mockRejectedValueOnce(new Error('Service unavailable'));
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    const retry = await screen.findByRole('button', { name: 'Retry' });
    await user.click(retry);

    await waitFor(() => expect(listCampaigns).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument());
  });

  it('labels an amount that is not in US dollars', async () => {
    listPayments.mockResolvedValue({ items: [payment({ currency: 'CAD', amount: '50.00' })], total: 1 });
    listZeffyCampaigns.mockResolvedValue([zeffyCampaign({ currency: 'cad' })]);
    renderWithRouter(<ZeffyPage />);

    expect(await within(await screen.findByRole('table')).findByText('$50.00 CAD')).toBeInTheDocument();
    expect(await screen.findByText(/Raised \$1,250\.00 CAD/)).toBeInTheDocument();
  });

  it('names no payer and links no receipt for a gift shown as anonymous', async () => {
    listPayments.mockResolvedValue({
      items: [payment({ payerName: null, payerHidden: true, receiptUrl: 'https://zeffy.example/r/1' })],
      total: 1,
    });
    renderWithRouter(<ZeffyPage />);

    expect(await within(await screen.findByRole('table')).findByText('Anonymous')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /receipt/i })).not.toBeInTheDocument();
  });

  it('links to the receipt Zeffy issued', async () => {
    listPayments.mockResolvedValue({ items: [payment({ receiptUrl: 'https://zeffy.example/r/1' })], total: 1 });
    renderWithRouter(<ZeffyPage />);

    const link = await screen.findByRole('link', { name: /^receipt\s*\(opens in a new tab\)$/i });
    expect(link).toHaveAttribute('href', 'https://zeffy.example/r/1');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('does not link a receipt address that is not a web address', async () => {
    listPayments.mockResolvedValue({ items: [payment({ receiptUrl: 'javascript:alert(1)' })], total: 1 });
    renderWithRouter(<ZeffyPage />);

    expect(await within(await screen.findByRole('table')).findByText('Pat Donor')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /receipt/i })).not.toBeInTheDocument();
  });

  it('asks before unlinking', async () => {
    listZeffyCampaigns.mockResolvedValue([
      zeffyCampaign({
        link: {
          id: 'l-1',
          zeffyCampaignId: 'zc-1',
          targetType: 'fundraising_event',
          targetId: 'fe-1',
          targetName: 'Pancake breakfast',
          applyFrom: '2026-10-15T14:30:00Z',
          createdAt: '2026-10-15T14:30:00Z',
          updatedAt: '2026-10-15T14:30:00Z',
        },
      }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: 'Unlink Engine Fund Drive' }));
    await user.click(await screen.findByRole('button', { name: 'Unlink' }));

    await waitFor(() => expect(deleteLink).toHaveBeenCalledWith('zc-1'));
  });

  it('runs a sync and reloads the payments', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);

    await user.click(await screen.findByRole('button', { name: /Sync now/ }));

    await waitFor(() => expect(syncNow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Read 3 payments from Zeffy'));
    expect(listPayments.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('points to the Integrations page when Zeffy is not connected', async () => {
    getStatus.mockResolvedValue({ ...connected, connected: false });
    renderWithRouter(<ZeffyPage />);

    expect(await screen.findByRole('link', { name: 'Integrations page' })).toHaveAttribute('href', '/integrations');
    expect(screen.queryByRole('button', { name: /Sync now/ })).not.toBeInTheDocument();
    expect(listZeffyCampaigns).not.toHaveBeenCalled();
  });
});

describe('ZeffyPage — a member who can only view fundraising', () => {
  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view']);
    listLinks.mockResolvedValue([
      {
        id: 'l-1',
        zeffyCampaignId: 'zc-1',
        zeffyCampaignTitle: 'Engine Fund Drive',
        targetType: 'fundraising_campaign',
        targetId: 'fc-1',
        targetName: 'Engine fund',
        applyFrom: '2026-10-15T14:30:00Z',
        createdAt: '2026-10-15T14:30:00Z',
        updatedAt: '2026-10-15T14:30:00Z',
      },
    ]);
  });

  it('sees the links and payments but nothing that calls Zeffy or changes a link', async () => {
    renderWithRouter(<ZeffyPage />);

    expect(await screen.findByText('Linked campaigns')).toBeInTheDocument();
    expect(screen.getByText(/Fundraising campaign: Engine fund/)).toBeInTheDocument();
    expect(await screen.findByText('Pat Donor')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Awaiting confirmation')).toBeInTheDocument();
    expect(within(table).getByText('No member has the email address the payer used.')).toBeInTheDocument();
    expect(listZeffyCampaigns).not.toHaveBeenCalled();
    expect(listCampaigns).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Sync now/ })).not.toBeInTheDocument();
  });

  it('filters payments by state and starts from the first page', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Pat Donor');

    await user.click(screen.getByRole('button', { name: 'Needs review' }));

    await waitFor(() => expect(listPayments).toHaveBeenLastCalledWith({ state: 'needs_review', limit: 50, offset: 0 }));
  });
});

describe('ZeffyPage — confirming a held membership payment (ADV2-11)', () => {
  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view', 'finance.manage']);
    listPayments.mockResolvedValue({ items: [heldDues(), payment({ id: 'row-2', payerName: 'Pat Donor' })], total: 2 });
  });

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<ZeffyPage />);
    await user.click(await screen.findByRole('button', { name: 'Confirm member dues for Dana Parent' }));
    return screen.findByRole('dialog', { name: 'Confirm member dues' });
  };

  it('offers Confirm only on a payment held for dues', async () => {
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Pat Donor');

    expect(screen.getAllByRole('button', { name: /^Confirm member dues for/ })).toHaveLength(1);
  });

  it('is not offered without finance.manage', async () => {
    granted = new Set(['fundraising.view']);
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Dana Parent');

    expect(screen.queryByRole('button', { name: /^Confirm member dues for/ })).not.toBeInTheDocument();
  });

  it('pre-selects the email match and credits that member', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    expect(await within(dialog).findByRole('combobox', { name: /Member/ })).toHaveValue('u-dana');
    expect(getDuesMatch).toHaveBeenCalledWith('pay_m');
    await user.click(within(dialog).getByRole('button', { name: 'Credit dues' }));

    await waitFor(() =>
      expect(confirmDues).toHaveBeenCalledWith('pay_m', { userId: 'u-dana', excessAsDonation: false })
    );
    expect(toastSuccess).toHaveBeenCalledWith('Payment credited to member dues');
    await waitFor(() => expect(listPayments).toHaveBeenCalledTimes(2));
  });

  it('holds an overpayment until the treasurer records the extra as a donation', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.selectOptions(await within(dialog).findByRole('combobox', { name: /Member/ }), 'u-junior');

    expect(within(dialog).getByText(/more than the \$60\.00 Jo Junior still owes/)).toBeInTheDocument();
    const credit = within(dialog).getByRole('button', { name: 'Credit dues' });
    expect(credit).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /Record the extra \$60\.00 as a donation/ }));
    expect(credit).toBeEnabled();
    await user.click(credit);

    await waitFor(() =>
      expect(confirmDues).toHaveBeenCalledWith('pay_m', { userId: 'u-junior', excessAsDonation: true })
    );
  });

  it('pre-selects nobody when the email matches no member with open dues', async () => {
    getDuesMatch.mockResolvedValue(duesMatch({ suggestedUserId: null }));
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    expect(await within(dialog).findByRole('combobox', { name: /Member/ })).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Credit dues' }));

    expect(await within(dialog).findByText('Choose the member whose dues this payment pays.')).toBeInTheDocument();
    expect(confirmDues).not.toHaveBeenCalled();
  });

  it('says so when nobody has open dues to credit', async () => {
    getDuesMatch.mockResolvedValue(duesMatch({ candidates: [] }));
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    expect(await within(dialog).findByText(/No current member has open dues/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Credit dues' })).toBeDisabled();
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('shows a refusal in the dialog and keeps it open', async () => {
    confirmDues.mockRejectedValue(new Error('You cannot record a payment on your own dues.'));
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await within(dialog).findByRole('combobox', { name: /Member/ });

    await user.click(within(dialog).getByRole('button', { name: 'Credit dues' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('You cannot record a payment on your own dues.');
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe('ZeffyPage — a held membership payment recorded by hand', () => {
  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view', 'finance.manage']);
    listPayments.mockResolvedValue({ items: [heldDues()], total: 1 });
  });

  it('offers Mark as handled beside Confirm member, and says what it does', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);
    expect(await screen.findByRole('button', { name: 'Confirm member dues for Dana Parent' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as handled: payment from Dana Parent' }));

    const dialog = await screen.findByRole('dialog', { name: 'Mark as handled' });
    expect(within(dialog).getByText(/no member can be credited from this payment/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /What was done/ }), 'Recorded on her dues.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    await waitFor(() =>
      expect(markHandled).toHaveBeenCalledWith('pay_m', {
        note: 'Recorded on her dues.',
        reviewedDetail: heldDues().stateDetail,
        reviewedRefundedAmount: '0.00',
      })
    );
    expect(toastSuccess).toHaveBeenCalledWith('Payment marked as handled');
  });

  it('shows a refund that arrived while the window was open before sending it', async () => {
    const user = userEvent.setup();
    listPayments.mockResolvedValue({ items: [heldDues({ amount: '120.00' })], total: 1 });
    renderWithRouter(<ZeffyPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark as handled: payment from Dana Parent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark as handled' });
    expect(within(dialog).queryByText(/refunded/)).not.toBeInTheDocument();

    markHandled.mockRejectedValueOnce(new Error('This payment changed after you opened it.'));
    listPayments.mockResolvedValue({ items: [heldDues({ amount: '120.00', refundedAmount: '20.00' })], total: 1 });
    await user.type(within(dialog).getByRole('textbox', { name: /What was done/ }), 'Recorded on her dues.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    expect(await within(dialog).findByText('$20.00 of it has been refunded, leaving $100.00.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));
    await waitFor(() =>
      expect(markHandled).toHaveBeenLastCalledWith('pay_m', {
        note: 'Recorded on her dues.',
        reviewedDetail: heldDues().stateDetail,
        reviewedRefundedAmount: '20.00',
      })
    );
  });

  it('is not offered without finance.manage', async () => {
    granted = new Set(['fundraising.view', 'fundraising.manage']);
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Dana Parent');

    expect(screen.queryByRole('button', { name: /^Mark as handled:/ })).not.toBeInTheDocument();
  });
});

describe('ZeffyPage — a payment that needs review', () => {
  const REASON =
    'Changed in Zeffy after $120.00 was credited to dues; it now stands at $0.00. Reverse the payment in Finance Administration > Dues, then mark this as handled.';
  const forReview = (overrides: Partial<ZeffyPayment> = {}): ZeffyPayment =>
    payment({
      zeffyPaymentId: 'pay_r',
      payerName: 'Dana Parent',
      state: 'needs_review',
      stateDetail: REASON,
      appliedTargetType: 'dues_schedule',
      ...overrides,
    });

  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view', 'finance.manage']);
    listPayments.mockResolvedValue({ items: [forReview(), payment({ id: 'row-2' })], total: 2 });
  });

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<ZeffyPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark as handled: payment from Dana Parent' }));
    return screen.findByRole('dialog', { name: 'Mark as handled' });
  };

  it('offers the button to a treasurer, only on a payment that needs review', async () => {
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Pat Donor');

    expect(screen.getAllByRole('button', { name: /^Mark as handled:/ })).toHaveLength(1);
  });

  it('does not offer it to a fundraising manager without finance.manage', async () => {
    granted = new Set(['fundraising.view', 'fundraising.manage']);
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Dana Parent');

    expect(screen.queryByRole('button', { name: /^Mark as handled:/ })).not.toBeInTheDocument();
  });

  it('sends the note with the reason that was on screen, then reloads the count', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    expect(within(dialog).getByText(REASON)).toBeInTheDocument();

    await user.type(within(dialog).getByRole('textbox', { name: /What was done/ }), '  Set the dues back.  ');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    await waitFor(() =>
      expect(markHandled).toHaveBeenCalledWith('pay_r', {
        note: 'Set the dues back.',
        reviewedDetail: REASON,
        reviewedRefundedAmount: '0.00',
      })
    );
    expect(toastSuccess).toHaveBeenCalledWith('Payment marked as handled');
    await waitFor(() => expect(listPayments).toHaveBeenCalledTimes(2));
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks for the note before sending anything', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByRole('textbox', { name: /What was done/ }), '   ');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    expect(await within(dialog).findByText('Say what was done about this payment.')).toBeInTheDocument();
    expect(markHandled).not.toHaveBeenCalled();
  });

  it('keeps the window and the note open when it is refused', async () => {
    markHandled.mockRejectedValue(new Error('This payment changed after you opened it.'));
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const note = within(dialog).getByRole('textbox', { name: /What was done/ });
    await user.type(note, 'Set back.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This payment changed after you opened it.');
    expect(note).toHaveValue('Set back.');
    expect(toastSuccess).not.toHaveBeenCalled();
    // The new reason is behind the window: closing it must show it.
    await waitFor(() => expect(listPayments).toHaveBeenCalledTimes(2));
  });

  it('shows and sends the new reason when the payment changed meanwhile', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const changed = 'The donation it created was deleted in the Logbook.';
    markHandled.mockRejectedValueOnce(new Error('This payment changed after you opened it.'));
    listPayments.mockResolvedValue({ items: [forReview({ stateDetail: changed })], total: 1 });
    await user.type(within(dialog).getByRole('textbox', { name: /What was done/ }), 'Set back.');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));

    expect(await within(dialog).findByText(changed)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as handled' }));
    await waitFor(() =>
      expect(markHandled).toHaveBeenLastCalledWith('pay_r', {
        note: 'Set back.',
        reviewedDetail: changed,
        reviewedRefundedAmount: '0.00',
      })
    );
  });

  // A deleted payment or a lost dispute keeps its refund figure while its
  // reason says it now stands at $0.00.
  it('states a refund without working out a balance the reason may contradict', async () => {
    listPayments.mockResolvedValue({ items: [forReview({ amount: '120.00', refundedAmount: '20.00' })], total: 1 });
    const dialog = await openDialog(userEvent.setup());

    expect(within(dialog).getByText('$20.00 of it has been refunded.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/leaving/)).not.toBeInTheDocument();
  });

  it('shows who handled a payment, when and why', async () => {
    listPayments.mockResolvedValue({
      items: [
        forReview({
          state: 'handled',
          handledAt: '2026-10-05T12:00:00Z',
          handledByName: 'Terry Treasurer',
          handledNote: 'Set the dues back.',
        }),
      ],
      total: 1,
    });
    renderWithRouter(<ZeffyPage />);

    const row = await screen.findByRole('row', { name: /Dana Parent/ });
    expect(within(row).getByText('Handled')).toBeInTheDocument();
    expect(within(row).getByText(/Handled by Terry Treasurer on 10\/5\/2026: Set the dues back\./)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Mark as handled:/ })).not.toBeInTheDocument();
  });
});

// App review B14 pass 8: a payments load that failed could be wiped by the
// connection load succeeding after it, leaving "No Zeffy payments"; a failed
// reload kept the previous filter's rows; and an earlier filter's slower
// answer could replace a later one.
describe('ZeffyPage — loading the payments (pass 8)', () => {
  beforeEach(() => {
    resetMocks();
    granted = new Set(['fundraising.view']);
  });

  it('says the payments could not be loaded, even once the connection has loaded', async () => {
    let releaseStatus: (value: ZeffyStatus) => void = () => undefined;
    getStatus.mockReturnValue(new Promise<ZeffyStatus>((resolve) => (releaseStatus = resolve)));
    listPayments.mockRejectedValue(new Error('offline'));
    renderWithRouter(<ZeffyPage />);
    await waitFor(() => expect(listPayments).toHaveBeenCalledTimes(1));

    await act(async () => releaseStatus(connected));

    expect(await screen.findByText('The Zeffy payments could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('No Zeffy payments')).not.toBeInTheDocument();
  });

  it("does not keep the last filter's payments when a reload fails", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Pat Donor');

    listPayments.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: 'Needs review' }));

    expect(await screen.findByText('The Zeffy payments could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('Pat Donor')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Pat Donor')).toBeInTheDocument();
  });

  it('shows the newest filter when an earlier answer lands last', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ZeffyPage />);
    await screen.findByText('Pat Donor');

    let releaseFirst: (value: { items: ZeffyPayment[]; total: number }) => void = () => undefined;
    const first = new Promise<{ items: ZeffyPayment[]; total: number }>((resolve) => (releaseFirst = resolve));
    listPayments.mockReturnValueOnce(first).mockResolvedValueOnce({ items: [], total: 0 });
    await user.click(screen.getByRole('button', { name: 'Needs review' }));
    await user.click(screen.getByRole('button', { name: 'Applied' }));
    expect(await screen.findByText('No Zeffy payments')).toBeInTheDocument();

    await act(async () => {
      releaseFirst({ items: [payment()], total: 1 });
      await first;
    });
    expect(screen.queryByText('Pat Donor')).not.toBeInTheDocument();
  });
});
