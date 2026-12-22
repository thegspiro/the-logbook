/**
 * Marking a fundraising campaign for the department's public website and
 * choosing which of its figures the public may see.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockUpdate = vi.fn();
const mockListNames = vi.fn();
const mockDecide = vi.fn();
vi.mock('../services/api', () => ({
  fundraisingService: {
    updateCampaign: (...args: unknown[]) => mockUpdate(...args) as unknown,
    listCampaignPublicNames: (...args: unknown[]) => mockListNames(...args) as unknown,
    decideCampaignPublicName: (...args: unknown[]) => mockDecide(...args) as unknown,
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

import { renderWithRouter } from '@/test/utils';
import { CampaignPublicWebsiteControl } from './CampaignPublicWebsiteControl';
import type { CampaignPublicName, FundraisingCampaign } from '../types';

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
  mockListNames.mockReset();
  mockListNames.mockResolvedValue([]);
  mockDecide.mockReset();
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
  onChanged.mockReset();
});

describe('CampaignPublicWebsiteControl', () => {
  it("names the campaign in its button, so a screen reader's list of buttons can tell the cards apart", () => {
    renderWithRouter(
      <>
        <CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />
        <CampaignPublicWebsiteControl
          campaign={campaign({ id: 'c-2', name: 'Station roof' })}
          canManage
          onChanged={onChanged}
        />
      </>
    );

    expect(screen.getByRole('button', { name: 'Public website for Engine drive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Public website for Station roof' })).toBeInTheDocument();
  });

  it('marks a campaign for the website with only the figures chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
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
        publicDonorDisplay: 'off',
      })
    );
    expect(onChanged).toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('Campaign is marked for the public website');
  });

  it('offers no figure until the campaign is marked for the website', async () => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByLabelText('Show the amount raised')).toBeDisabled();
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    expect(within(dialog).getByLabelText('Show the amount raised')).toBeEnabled();
  });

  it('sends an unticked figure as off, so it stops being public', async () => {
    const user = userEvent.setup();
    const marked = campaign({ publicPageEnabled: true, publicShowGoal: true, publicShowRaised: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show the amount raised'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c-1', {
        publicPageEnabled: true,
        publicShowGoal: true,
        publicShowRaised: false,
        publicShowProgress: false,
        publicDonorDisplay: 'off',
      })
    );
  });

  it('offers the progress bar only with the goal, and turns it off with it', async () => {
    const user = userEvent.setup();
    const marked = campaign({ publicPageEnabled: true, publicShowGoal: true, publicShowProgress: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
    const dialog = await screen.findByRole('dialog');
    const bar = within(dialog).getByLabelText('Show a progress bar');
    expect(bar).toBeChecked();
    await user.click(within(dialog).getByLabelText('Show the goal'));
    expect(bar).toBeDisabled();
    expect(bar).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith(
        'c-1',
        expect.objectContaining({ publicShowGoal: false, publicShowProgress: false })
      )
    );
  });

  it('takes a campaign off the website', async () => {
    const user = userEvent.setup();
    const marked = campaign({ publicPageEnabled: true, publicShowGoal: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    expect(screen.getByText('Marked for the public website')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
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

    expect(
      screen.getByText('Listed there only while the campaign is Active and within its dates.')
    ).toBeInTheDocument();
  });

  it('names the page a marked campaign has on the website', () => {
    const marked = campaign({ publicPageEnabled: true, publicSlug: 'engine-drive' });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage onChanged={onChanged} />);

    expect(screen.getByText('/support/engine-drive')).toBeInTheDocument();
  });

  it('names no page for a campaign that is not marked', () => {
    renderWithRouter(
      <CampaignPublicWebsiteControl
        campaign={campaign({ publicSlug: 'engine-drive' })}
        canManage
        onChanged={onChanged}
      />
    );

    expect(screen.queryByText('/support/engine-drive')).not.toBeInTheDocument();
  });

  it('shows a view-only member the mark and no way to change it', () => {
    const marked = campaign({ publicPageEnabled: true });
    renderWithRouter(<CampaignPublicWebsiteControl campaign={marked} canManage={false} onChanged={onChanged} />);

    expect(screen.getByText('Marked for the public website')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Public website for Engine drive' })).not.toBeInTheDocument();
  });

  it('keeps the dialog open and says so when the save is refused', async () => {
    mockUpdate.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign()} canManage onChanged={onChanged} />);

    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Show this campaign on the public website'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  describe('donors', () => {
    const marked = (extra: Partial<FundraisingCampaign> = {}) => campaign({ publicPageEnabled: true, ...extra });
    const waiting: CampaignPublicName = {
      donationId: 'd-1',
      name: 'Margaret Okafor',
      donationDate: '2026-11-02T15:00:00Z',
      status: 'pending',
    };

    it('sends the donor choice with every save', async () => {
      const user = userEvent.setup();
      renderWithRouter(<CampaignPublicWebsiteControl campaign={marked()} canManage onChanged={onChanged} />);

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByLabelText('Say nothing about donors')).toBeChecked();
      await user.click(within(dialog).getByLabelText('Show the number of gifts'));
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith('c-1', expect.objectContaining({ publicDonorDisplay: 'count' }))
      );
    });

    it('does not load or show the names until names are chosen', async () => {
      const user = userEvent.setup();
      renderWithRouter(<CampaignPublicWebsiteControl campaign={marked()} canManage onChanged={onChanged} />);

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText('Names to review')).not.toBeInTheDocument();
      expect(mockListNames).not.toHaveBeenCalled();

      await user.click(within(dialog).getByLabelText('Show the names you have approved'));
      expect(await within(dialog).findByText('Names to review')).toBeInTheDocument();
      expect(mockListNames).toHaveBeenCalledWith('c-1');
    });

    it('approves a name with the text that was shown, and says how many are left', async () => {
      mockListNames.mockResolvedValue([waiting]);
      mockDecide.mockResolvedValue({ ...waiting, status: 'approved' });
      const user = userEvent.setup();
      renderWithRouter(
        <CampaignPublicWebsiteControl
          campaign={marked({ publicDonorDisplay: 'names' })}
          canManage
          onChanged={onChanged}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      expect(await within(dialog).findByText('1 name is waiting for review.')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Approve Margaret Okafor' }));

      await waitFor(() => expect(mockDecide).toHaveBeenCalledWith('c-1', 'd-1', 'Margaret Okafor', 'approved'));
      expect(await within(dialog).findByText('Every name has been reviewed.')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Stop showing Margaret Okafor' })).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Approve Margaret Okafor' })).not.toBeInTheDocument();
    });

    it('declines a name', async () => {
      mockListNames.mockResolvedValue([waiting]);
      mockDecide.mockResolvedValue({ ...waiting, status: 'declined' });
      const user = userEvent.setup();
      renderWithRouter(
        <CampaignPublicWebsiteControl
          campaign={marked({ publicDonorDisplay: 'names' })}
          canManage
          onChanged={onChanged}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(await within(dialog).findByRole('button', { name: 'Decline Margaret Okafor' }));

      await waitFor(() => expect(mockDecide).toHaveBeenCalledWith('c-1', 'd-1', 'Margaret Okafor', 'declined'));
      expect(await within(dialog).findByText('Declined')).toBeInTheDocument();
    });

    it('reloads the list when a decision is refused, so a changed name is read afresh', async () => {
      mockListNames.mockResolvedValueOnce([waiting]);
      mockListNames.mockResolvedValue([{ ...waiting, name: 'Seymour Butts' }]);
      mockDecide.mockRejectedValue(new Error('This name has changed'));
      const user = userEvent.setup();
      renderWithRouter(
        <CampaignPublicWebsiteControl
          campaign={marked({ publicDonorDisplay: 'names' })}
          canManage
          onChanged={onChanged}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(await within(dialog).findByRole('button', { name: 'Approve Margaret Okafor' }));

      expect(await within(dialog).findByText('Seymour Butts')).toBeInTheDocument();
      expect(mockToastError).toHaveBeenCalled();
      expect(within(dialog).getByText('Waiting for review')).toBeInTheDocument();
    });

    it('says so when no gift carries a name that can be shown', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <CampaignPublicWebsiteControl
          campaign={marked({ publicDonorDisplay: 'names' })}
          canManage
          onChanged={onChanged}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      expect(
        await within(dialog).findByText('No completed gift to this campaign carries a name that can be shown.')
      ).toBeInTheDocument();
    });

    it('offers to try again when the names cannot be loaded', async () => {
      mockListNames.mockRejectedValueOnce(new Error('offline'));
      mockListNames.mockResolvedValue([waiting]);
      const user = userEvent.setup();
      renderWithRouter(
        <CampaignPublicWebsiteControl
          campaign={marked({ publicDonorDisplay: 'names' })}
          canManage
          onChanged={onChanged}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(await within(dialog).findByRole('button', { name: 'Try again' }));
      expect(await within(dialog).findByText('Margaret Okafor')).toBeInTheDocument();
    });
  });
});

describe('the campaign address (GF2-49)', () => {
  const open = async (extra: Partial<FundraisingCampaign>) => {
    const user = userEvent.setup();
    renderWithRouter(<CampaignPublicWebsiteControl campaign={campaign(extra)} canManage onChanged={onChanged} />);
    await user.click(screen.getByRole('button', { name: 'Public website for Engine drive' }));
    return { user, dialog: await screen.findByRole('dialog') };
  };

  it('can be changed before the campaign is first listed', async () => {
    const { user, dialog } = await open({ publicSlug: 'working-title', publicAddressFixed: false });

    const address = within(dialog).getByLabelText('Web address');
    expect(address).toHaveValue('working-title');
    await user.clear(address);
    await user.type(address, 'Ladder-Truck');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c-1', expect.objectContaining({ publicSlug: 'ladder-truck' }))
    );
  });

  it('is left out of a save that did not change it', async () => {
    const { user, dialog } = await open({ publicSlug: 'working-title', publicAddressFixed: false });

    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0]?.[1]).not.toHaveProperty('publicSlug');
  });

  it('flags one the website could not use, and saves nothing', async () => {
    const { user, dialog } = await open({ publicSlug: 'working-title', publicAddressFixed: false });

    const address = within(dialog).getByLabelText('Web address');
    await user.clear(address);
    await user.type(address, 'ladder truck');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(address).toHaveAccessibleDescription(/lowercase letters, numbers and single hyphens/);
    expect(address).toHaveFocus();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('is shown but fixed once the campaign has been listed', async () => {
    const { dialog } = await open({ publicSlug: 'engine-drive', publicAddressFixed: true });

    expect(within(dialog).queryByLabelText('Web address')).not.toBeInTheDocument();
    expect(within(dialog).getByText(/address no longer changes/)).toHaveTextContent('/support/engine-drive');
  });
});
