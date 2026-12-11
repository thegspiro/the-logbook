/**
 * The Campaigns page tells a fundraising manager when donor names are waiting
 * for review before a campaign can show them on the public website.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCheckPermission = vi.fn();
const mockListCampaigns = vi.fn();
const mockListWaiting = vi.fn();
const mockListNames = vi.fn();
const mockDecide = vi.fn();
const mockUpdateCampaign = vi.fn();

vi.mock('../../../stores/authStore', () => {
  const state = { checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../services/api', () => ({
  fundraisingService: {
    listCampaigns: (...args: unknown[]) => mockListCampaigns(...args) as unknown,
    listPublicNamesWaiting: (...args: unknown[]) => mockListWaiting(...args) as unknown,
    updateCampaign: (...args: unknown[]) => mockUpdateCampaign(...args) as unknown,
    listCampaignPublicNames: (...args: unknown[]) => mockListNames(...args) as unknown,
    decideCampaignPublicName: (...args: unknown[]) => mockDecide(...args) as unknown,
  },
}));

import { renderWithRouter } from '@/test/utils';
import CampaignsPage from './CampaignsPage';

const campaign = (id: string, name: string) => ({
  id,
  name,
  campaignType: 'equipment',
  status: 'active',
  goalAmount: 25000,
  currentAmount: 100,
  startDate: '2026-01-01',
  publicPageEnabled: true,
  publicShowGoal: false,
  publicShowRaised: false,
  publicShowProgress: false,
  publicDonorDisplay: 'names',
});

const waitingName = {
  donationId: 'd-1',
  name: 'Margaret Okafor',
  donationDate: '2026-11-02T15:00:00Z',
  status: 'pending',
};

beforeEach(() => {
  mockCheckPermission.mockReset();
  mockCheckPermission.mockReturnValue(true);
  mockListCampaigns.mockReset();
  mockListCampaigns.mockResolvedValue([campaign('c-1', 'Engine drive'), campaign('c-2', 'Memorial')]);
  mockListWaiting.mockReset();
  mockListWaiting.mockResolvedValue([{ campaignId: 'c-1', waiting: 2 }]);
  mockListNames.mockReset();
  mockListNames.mockResolvedValue([waitingName]);
  mockDecide.mockReset();
  mockUpdateCampaign.mockReset();
  mockUpdateCampaign.mockResolvedValue({});
});

describe('CampaignsPage, donor names waiting for review', () => {
  it('says how many are waiting and marks the campaign that has them', async () => {
    renderWithRouter(<CampaignsPage />);

    expect(await screen.findByText(/2 donor names are waiting for review in 1 campaign\./)).toBeInTheDocument();
    expect(screen.getAllByText('2 names to review')).toHaveLength(1);
  });

  it('reads one name and several campaigns correctly', async () => {
    mockListWaiting.mockResolvedValue([
      { campaignId: 'c-1', waiting: 1 },
      { campaignId: 'c-2', waiting: 3 },
    ]);
    renderWithRouter(<CampaignsPage />);

    expect(await screen.findByText(/4 donor names are waiting for review in 2 campaigns\./)).toBeInTheDocument();
    expect(screen.getByText('1 name to review')).toBeInTheDocument();
    expect(screen.getByText('3 names to review')).toBeInTheDocument();
  });

  it('says nothing when no name is waiting', async () => {
    mockListWaiting.mockResolvedValue([]);
    renderWithRouter(<CampaignsPage />);

    await screen.findByText('Engine drive');
    await waitFor(() => expect(mockListWaiting).toHaveBeenCalled());
    expect(screen.queryByText(/waiting for review/)).not.toBeInTheDocument();
    expect(screen.queryByText(/to review$/)).not.toBeInTheDocument();
  });

  it('does not ask for the count without fundraising.manage', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<CampaignsPage />);

    await screen.findByText('Engine drive');
    expect(mockListWaiting).not.toHaveBeenCalled();
    expect(screen.queryByText(/waiting for review/)).not.toBeInTheDocument();
  });

  it('still lists the campaigns when the count cannot be loaded', async () => {
    mockListWaiting.mockRejectedValue(new Error('down'));
    renderWithRouter(<CampaignsPage />);

    expect(await screen.findByText('Engine drive')).toBeInTheDocument();
    await waitFor(() => expect(mockListWaiting).toHaveBeenCalled());
    expect(screen.queryByText(/waiting for review/)).not.toBeInTheDocument();
  });

  it('reads the count again after a campaign changes status', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await screen.findByText('2 names to review');

    // A completed campaign no longer counts, so the server's answer changes.
    mockListWaiting.mockResolvedValue([]);
    const status = screen.getByLabelText('Status', { selector: '#campaign-status-c-1' });
    await user.selectOptions(status, 'completed');

    await waitFor(() => expect(mockUpdateCampaign).toHaveBeenCalledWith('c-1', { status: 'completed' }));
    await waitFor(() => expect(screen.queryByText('2 names to review')).not.toBeInTheDocument());
    expect(screen.queryByText(/waiting for review/)).not.toBeInTheDocument();
  });

  it('reads the count again after a name is decided', async () => {
    mockDecide.mockResolvedValue({ ...waitingName, status: 'approved' });
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await screen.findByText('2 names to review');

    await user.click(screen.getAllByRole('button', { name: /^Public website for / })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    mockListWaiting.mockResolvedValue([{ campaignId: 'c-1', waiting: 1 }]);
    await user.click(await within(dialog).findByRole('button', { name: 'Approve Margaret Okafor' }));

    expect(await screen.findByText('1 name to review')).toBeInTheDocument();
    expect(mockListWaiting).toHaveBeenCalledTimes(2);
  });

  it('keeps the newest count when an older one answers last', async () => {
    const secondName = { ...waitingName, donationId: 'd-2', name: 'Samuel Reyes' };
    mockListNames.mockResolvedValue([waitingName, secondName]);
    mockDecide.mockImplementation((_campaignId: string, donationId: string, name: string) =>
      Promise.resolve({ ...waitingName, donationId, name, status: 'approved' })
    );
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await screen.findByText('2 names to review');

    await user.click(screen.getAllByRole('button', { name: /^Public website for / })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');

    // The count read after the first decision answers only after the one
    // read after the second, which has nothing left waiting.
    let releaseFirst: (value: unknown) => void = () => undefined;
    mockListWaiting.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve;
        })
    );
    mockListWaiting.mockResolvedValueOnce([]);
    await user.click(await within(dialog).findByRole('button', { name: 'Approve Margaret Okafor' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Approve Samuel Reyes' }));
    await waitFor(() => expect(mockListWaiting).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText('2 names to review')).not.toBeInTheDocument());

    releaseFirst([{ campaignId: 'c-1', waiting: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByText(/^\d+ names? to review$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/waiting for review in/)).not.toBeInTheDocument();
  });
});
