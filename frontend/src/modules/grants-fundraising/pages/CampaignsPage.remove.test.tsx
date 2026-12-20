/**
 * Remove on a campaign card: the backend's DELETE /grants/campaigns/{id}
 * existed with no button. It runs only after the officer confirms, and the
 * list is re-read so the campaign drops out of it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockListCampaigns = vi.fn();
const mockDeleteCampaign = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../../../stores/authStore', () => {
  const state = { checkPermission: (_permission: string) => true };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
  },
}));
vi.mock('../services/api', () => ({
  fundraisingService: {
    listCampaigns: (...args: unknown[]) => mockListCampaigns(...args) as unknown,
    listPublicNamesWaiting: () => Promise.resolve([]),
    deleteCampaign: (...args: unknown[]) => mockDeleteCampaign(...args) as unknown,
  },
}));

import CampaignsPage from './CampaignsPage';

const CAMPAIGN = {
  id: 'c1',
  organizationId: 'o1',
  name: 'Engine Fund',
  description: null,
  campaignType: 'equipment',
  goalAmount: 50000,
  currentAmount: 1000,
  startDate: '2026-09-01',
  endDate: null,
  status: 'active',
  isPublic: false,
  isRestricted: false,
  restrictionPurpose: null,
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-01T00:00:00Z',
};

describe('CampaignsPage remove', () => {
  beforeEach(() => {
    mockListCampaigns.mockReset();
    mockListCampaigns.mockResolvedValueOnce([CAMPAIGN]).mockResolvedValue([]);
    mockDeleteCampaign.mockReset();
    mockDeleteCampaign.mockResolvedValue(undefined);
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
  });

  it('removes the campaign after the officer confirms and drops it from the list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove Engine Fund' }));
    await user.click(await screen.findByRole('button', { name: 'Remove campaign' }));

    await waitFor(() => expect(mockDeleteCampaign).toHaveBeenCalledWith('c1'));
    expect(mockToastSuccess).toHaveBeenCalledWith('Engine Fund removed');
    await waitFor(() => expect(screen.queryByText('Engine Fund')).not.toBeInTheDocument());
  });

  it('shows why the server refused a campaign that is in use', async () => {
    mockDeleteCampaign.mockReset();
    mockDeleteCampaign.mockRejectedValue(
      new Error('This campaign has donations recorded against it, so it cannot be removed.')
    );
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove Engine Fund' }));
    await user.click(await screen.findByRole('button', { name: 'Remove campaign' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'This campaign has donations recorded against it, so it cannot be removed.'
      )
    );
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('warns of every record the server refuses a removal over', async () => {
    // FundraisingService._CAMPAIGN_REFERENCES: a warning that names only some of
    // them tells an officer a campaign tied to a grant or a purchase can go.
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove Engine Fund' }));

    const dialog = await screen.findByRole('dialog');
    for (const kind of [
      'donations',
      'pledges',
      'events',
      'Zeffy',
      'grant application',
      'purchase request',
      'expense',
      'check request',
    ]) {
      expect(dialog).toHaveTextContent(kind);
    }
  });

  it('leaves the campaign alone when the officer keeps it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignsPage />);
    await user.click(await screen.findByRole('button', { name: 'Remove Engine Fund' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    expect(mockDeleteCampaign).not.toHaveBeenCalled();
    expect(screen.getByText('Engine Fund')).toBeInTheDocument();
  });
});
