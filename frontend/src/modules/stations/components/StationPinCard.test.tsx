import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { MyStationPin } from '../types';

const service = vi.hoisted(() => ({ pin: vi.fn(), setPin: vi.fn(), removePin: vi.fn() }));
vi.mock('../services/api', () => ({ stationSignInService: service }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import { StationPinCard } from './StationPinCard';

const mine = (over: Partial<MyStationPin> = {}): MyStationPin => ({
  state: 'none',
  set_at: null,
  stations_take_cards: true,
  ...over,
});
const ON = mine({ state: 'on', set_at: '2026-12-31T15:00:00Z' });

const choose = async (pin: string, again = pin) => {
  await userEvent.type(screen.getByLabelText(/^New PIN(?! again)/), pin);
  await userEvent.type(screen.getByLabelText(/^New PIN again/), again);
  await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
};

beforeEach(() => {
  service.pin.mockReset().mockResolvedValue(mine());
  service.setPin.mockReset().mockResolvedValue(ON);
  service.removePin.mockReset().mockResolvedValue(undefined);
});

describe('StationPinCard', () => {
  it('sets a PIN once both entries match', async () => {
    renderWithRouter(<StationPinCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'Set a PIN' }));
    await choose('482913', '482914');
    expect(screen.getByRole('alert')).toHaveTextContent('The two PINs are not the same.');
    expect(service.setPin).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText(/^New PIN again/));
    await userEvent.type(screen.getByLabelText(/^New PIN again/), '48-2913');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(service.setPin).toHaveBeenCalledExactlyOnceWith('482913');
    expect(await screen.findByText(/Your PIN is on\. Set/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^New PIN/)).toBeNull();
  });

  it('shows the reason a PIN was turned down', async () => {
    service.setPin.mockRejectedValue({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'That PIN is too easy to guess.' } },
    });
    renderWithRouter(<StationPinCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'Set a PIN' }));
    await choose('12345');
    expect(screen.getByRole('alert')).toHaveTextContent('A PIN is six digits.');
    await userEvent.clear(screen.getByLabelText(/^New PIN again/));
    await userEvent.type(screen.getByLabelText(/^New PIN(?! again)/), '6');
    await userEvent.type(screen.getByLabelText(/^New PIN again/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByText('That PIN is too easy to guess.')).toBeInTheDocument();
  });

  it('explains a PIN that was turned off', async () => {
    service.pin.mockResolvedValue({ ...ON, state: 'off' });
    renderWithRouter(<StationPinCard />);
    expect(await screen.findByText(/turned off after five wrong tries/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a new PIN' })).toBeInTheDocument();
  });

  it('removes a PIN after asking', async () => {
    service.pin.mockResolvedValue(ON);
    renderWithRouter(<StationPinCard />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove PIN' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(service.removePin).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Remove PIN' }));
    const [, confirmButton] = await screen.findAllByRole('button', { name: 'Remove PIN' });
    await userEvent.click(confirmButton as HTMLElement);
    expect(service.removePin).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Set a PIN' })).toBeInTheDocument();
  });

  it('stays out of the way where no station takes cards, unless a PIN is already set', async () => {
    service.pin.mockResolvedValue(mine({ stations_take_cards: false }));
    const { unmount } = renderWithRouter(<StationPinCard />);
    await vi.waitFor(() => expect(service.pin).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(screen.queryByText('Station PIN')).toBeNull();
    unmount();

    service.pin.mockResolvedValue({ ...ON, stations_take_cards: false });
    renderWithRouter(<StationPinCard />);
    expect(await screen.findByRole('button', { name: 'Remove PIN' })).toBeInTheDocument();
  });
});
