/**
 * Marking a fundraising campaign for the department's public website and
 * choosing which of its figures the public may see.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockUpdate = vi.fn();
vi.mock('../services/api', () => ({
  fundraisingService: { updateCampaign: (...args: unknown[]) => mockUpdate(...args) as unknown },
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

import { renderWithRouter } from '@/test/utils';
import { CampaignPublicWebsiteControl } from './CampaignPublicWebsiteControl';
import type { FundraisingCampaign } from '../types';

const campaign = (extra: Partial<FundraisingCampaign> = {}): FundraisingCampaign =>
  ({
    id: 'c-1',
    name: 'Engine drive',
    status: 'active',
    publicPageEnabled: false,
    publicShowGoal: false,
    publicShowRaised: false,
    publicShowProgress: false,
    ...extra,
  }) as FundraisingCampaign;

const onChanged = vi.fn();

beforeEach(() => {
  mockUpdate.mockReset();
  mockUpdate.mockResolvedValue({});
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
  onChanged.mockReset();
});

describe('CampaignPublicWebsiteControl', () => {
  it('marks a campaign for the website with only the figures chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    await user.click(within(dialog).getByLabelText('Show the goal'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c-1', {
        publicPageEnabled: true,
        publicShowGoal: true,
        publicShowRaised: false,
        publicShowProgress: false,
      })
    );
    expect(onChanged).toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('Campaign is marked for the public website');
  });

  it('offers no figure until the campaign is marked for the website', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByLabelText('Show the amount raised')).toBeDisabled();
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    expect(within(dialog).getByLabelText('Show the amount raised')).toBeEnabled();
  });

  it('sends an unticked figure as off, so it stops being public', async () => {
    const user = userEvent.setup();
    const marked = campaign({ publicPageEnabled: true, publicShowGoal: true, publicShowRaised: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show the amount raised'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c-1', {
        publicPageEnabled: true,
        publicShowGoal: true,
        publicShowRaised: false,
        publicShowProgress: false,
      })
    );
  });

  it('takes a campaign off the website', async () => {
    const user = userEvent.setup();
    const marked = campaign({ publicPageEnabled: true, publicShowGoal: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    expect(screen.getByText('Marked for the public website')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Public website' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c-1', expect.objectContaining({ publicPageEnabled: false }))
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Campaign is not on the public website');
  });

  it('says a marked campaign that is not Active is not listed yet', () => {
    const paused = campaign({ publicPageEnabled: true, status: 'paused' });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={paused} canManage onChanged={onChanged} />);

    expect(screen.getByText('Listed there only while the campaign is Active.')).toBeInTheDocument();
  });

  it('shows a view-only member the mark and no way to change it', () => {
    const marked = campaign({ publicPageEnabled: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage={false} onChanged={onChanged} />);

    expect(screen.getByText('Marked for the public website')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Public website' })).not.toBeInTheDocument();
  });

  it('keeps the dialog open and says so when the save is refused', async () => {
    mockUpdate.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });
});
