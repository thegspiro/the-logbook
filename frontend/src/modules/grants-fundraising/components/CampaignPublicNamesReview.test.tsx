/**
 * Deciding several donor names for the public website at once.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockListNames = vi.fn();
const mockDecide = vi.fn();
const mockDecideSeveral = vi.fn();
vi.mock('../services/api', () => ({
  fundraisingService: {
    listCampaignPublicNames: (...args: unknown[]) => mockListNames(...args) as unknown,
    decideCampaignPublicName: (...args: unknown[]) => mockDecide(...args) as unknown,
    decideCampaignPublicNames: (...args: unknown[]) => mockDecideSeveral(...args) as unknown,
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
import { CampaignPublicNamesReview } from './CampaignPublicNamesReview';
import type { CampaignPublicName } from '../types';

const row = (donationId: string, name: string, status: CampaignPublicName['status'] = 'pending') => ({
  donationId,
  name,
  donationDate: '2026-11-02T15:00:00Z',
  status,
});

const ann = row('d-1', 'Ann Lee');
const bo = row('d-2', 'Bo Diaz');
const zoe = row('d-3', 'Zoe Amos', 'approved');

beforeEach(() => {
  mockListNames.mockReset();
  mockListNames.mockResolvedValue([ann, bo, zoe]);
  mockDecide.mockReset();
  mockDecideSeveral.mockReset();
  mockDecideSeveral.mockResolvedValue({ decided: [], skipped: [] });
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
});

const open = async () => {
  renderWithRouter(<CampaignPublicNamesReview campaignId="c-1" />);
  await screen.findByText('2 names are waiting for review.');
  return userEvent.setup();
};

describe('CampaignPublicNamesReview, several names at once', () => {
  it('offers no batch buttons until a name is ticked', async () => {
    const user = await open();
    expect(screen.queryByRole('button', { name: 'Approve selected' })).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Select Ann Lee'));
    expect(screen.getByRole('button', { name: 'Approve selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline selected' })).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('sends each ticked name with the text that was shown', async () => {
    mockDecideSeveral.mockResolvedValue({
      decided: [
        { ...ann, status: 'approved' },
        { ...bo, status: 'approved' },
      ],
      skipped: [],
    });
    const user = await open();
    await user.click(screen.getByLabelText('Select Ann Lee'));
    await user.click(screen.getByLabelText('Select Bo Diaz'));
    await user.click(screen.getByRole('button', { name: 'Approve selected' }));

    await waitFor(() =>
      expect(mockDecideSeveral).toHaveBeenCalledWith(
        'c-1',
        [
          { donationId: 'd-1', name: 'Ann Lee' },
          { donationId: 'd-2', name: 'Bo Diaz' },
        ],
        'approved'
      )
    );
    expect(await screen.findByText('Every name has been reviewed.')).toBeInTheDocument();
    expect(mockToastSuccess).toHaveBeenCalledWith('2 names approved');
    expect(screen.getByLabelText('Select Ann Lee')).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Approve selected' })).not.toBeInTheDocument();
    expect(mockDecide).not.toHaveBeenCalled();
  });

  it('ticks only the waiting names with Select all waiting, and unticks them again', async () => {
    const user = await open();
    await user.click(screen.getByLabelText('Select all waiting'));
    expect(screen.getByLabelText('Select Ann Lee')).toBeChecked();
    expect(screen.getByLabelText('Select Bo Diaz')).toBeChecked();
    expect(screen.getByLabelText('Select Zoe Amos')).not.toBeChecked();
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Select all waiting'));
    expect(screen.getByLabelText('Select Ann Lee')).not.toBeChecked();
    expect(screen.getByLabelText('Select Bo Diaz')).not.toBeChecked();
  });

  it('declines the ticked names', async () => {
    mockDecideSeveral.mockResolvedValue({ decided: [{ ...zoe, status: 'declined' }], skipped: [] });
    const user = await open();
    await user.click(screen.getByLabelText('Select Zoe Amos'));
    await user.click(screen.getByRole('button', { name: 'Decline selected' }));

    await waitFor(() =>
      expect(mockDecideSeveral).toHaveBeenCalledWith('c-1', [{ donationId: 'd-3', name: 'Zoe Amos' }], 'declined')
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('1 name declined');
    expect(await screen.findByRole('button', { name: 'Approve Zoe Amos' })).toBeInTheDocument();
  });

  it('says when a name was left alone, and reloads the list', async () => {
    mockDecideSeveral.mockResolvedValue({ decided: [{ ...ann, status: 'approved' }], skipped: ['d-2'] });
    const user = await open();
    await user.click(screen.getByLabelText('Select all waiting'));
    mockListNames.mockResolvedValue([{ ...ann, status: 'approved' }, row('d-2', 'Seymour Butts'), zoe]);
    await user.click(screen.getByRole('button', { name: 'Approve selected' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('1 name was left as it was'))
    );
    expect(await screen.findByText('Seymour Butts')).toBeInTheDocument();
    expect(mockListNames).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Select Seymour Butts')).not.toBeChecked();
  });

  it('drops the tick from a gift that comes back from a reload under another name', async () => {
    mockDecide.mockRejectedValue(new Error('The name has changed'));
    mockDecideSeveral.mockResolvedValue({ decided: [{ ...ann, status: 'approved' }], skipped: [] });
    const user = await open();
    await user.click(screen.getByLabelText('Select Ann Lee'));
    await user.click(screen.getByLabelText('Select Bo Diaz'));
    mockListNames.mockResolvedValue([ann, row('d-2', 'Please keep me private'), zoe]);
    await user.click(screen.getByRole('button', { name: 'Decline Bo Diaz' }));

    expect(await screen.findByLabelText('Select Please keep me private')).not.toBeChecked();
    expect(screen.getByLabelText('Select Ann Lee')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Approve selected' }));

    await waitFor(() =>
      expect(mockDecideSeveral).toHaveBeenCalledWith('c-1', [{ donationId: 'd-1', name: 'Ann Lee' }], 'approved')
    );
  });

  it('keeps nothing ticked and reloads when the batch fails', async () => {
    mockDecideSeveral.mockRejectedValue(new Error('down'));
    const user = await open();
    await user.click(screen.getByLabelText('Select Ann Lee'));
    await user.click(screen.getByRole('button', { name: 'Approve selected' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    await waitFor(() => expect(mockListNames).toHaveBeenCalledTimes(2));
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });
});
