import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { Station } from '../types';

const service = vi.hoisted(() => ({
  list: vi.fn(),
  listAreas: vi.fn(),
  register: vi.fn(),
  update: vi.fn(),
  connect: vi.fn(),
  turnOff: vi.fn(),
  turnOn: vi.fn(),
  remove: vi.fn(),
}));
const getLocations = vi.hoisted(() => vi.fn());
vi.mock('../services/api', () => ({ stationService: service }));
vi.mock('../../../services/facilitiesServices', () => ({ locationsService: { getLocations } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import StationsAdminPage from './StationsAdminPage';

const station = (over: Partial<Station> = {}): Station => ({
  id: 'st-1',
  name: 'Bay desk',
  areas: ['inventory'],
  location_id: 'loc-1',
  location_name: 'Bay 2',
  is_active: true,
  card_sign_in: true,
  show_check_in: false,
  device_connected: true,
  last_seen_at: null,
  last_used_at: null,
  signed_in_name: null,
  signed_in_since: null,
  ...over,
});
const show = (hash = '') => {
  window.history.replaceState(null, '', `/admin/stations${hash}`);
  return renderWithRouter(<StationsAdminPage />);
};

beforeEach(() => {
  Object.values(service).forEach((call) => call.mockReset().mockResolvedValue(undefined));
  service.list.mockResolvedValue([station()]);
  service.listAreas.mockResolvedValue([
    { key: 'inventory', label: 'Inventory', description: 'Items', available: true },
    { key: 'events', label: 'Events', description: 'Calendar', available: true },
  ]);
  getLocations.mockReset().mockResolvedValue([{ id: 'loc-1', name: 'Bay 2' }]);
});

describe('StationsAdminPage refreshing itself', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not count as somebody using the page', async () => {
    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(service.list).toHaveBeenLastCalledWith({ background: false });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(service.list).toHaveBeenCalledTimes(2);
    expect(service.list).toHaveBeenLastCalledWith({ background: true });
    expect(service.listAreas).toHaveBeenLastCalledWith({ background: true });
  });
});

describe('StationsAdminPage', () => {
  it('takes the code of the next station scanned with this page still open', async () => {
    show('#setup=ABCD-2345');
    const open = within(await screen.findByRole('dialog', { name: 'Add a station' }));
    await userEvent.type(open.getByLabelText(/^Name/), 'Bay desk');
    await userEvent.click(await open.findByRole('checkbox', { name: /Events/ }));
    window.history.replaceState(null, '', '/admin/stations#setup=WXYZ-6789');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    const form = within(await screen.findByRole('dialog', { name: 'Add a station' }));
    expect(form.getByLabelText(/Setup code/)).toHaveValue('WXYZ-6789');
    // A code runs out in minutes, so the second scan is often for the same station.
    expect(form.getByLabelText(/^Name/)).toHaveValue('Bay desk');
    expect(form.getByRole('checkbox', { name: /Events/ })).toBeChecked();
    expect(window.location.hash).toBe('');
  });

  it('opens the form with the code a scan brought, once', async () => {
    show('#setup=ABCD-2345');
    const form = within(await screen.findByRole('dialog', { name: 'Add a station' }));
    expect(window.location.hash).toBe('');
    expect(form.getByLabelText(/Setup code/)).toHaveValue('ABCD-2345');
    await userEvent.click(form.getByRole('button', { name: 'Add station' }));
    expect(form.getByRole('alert')).toHaveTextContent('Give the station a name.');

    await userEvent.type(form.getByLabelText(/^Name/), ' Meeting hall ');
    await userEvent.click(await form.findByRole('checkbox', { name: /Events/ }));
    await userEvent.click(form.getByRole('button', { name: 'Add station' }));
    expect(service.register).toHaveBeenCalledWith({
      setup_code: 'ABCD-2345',
      name: 'Meeting hall',
      areas: ['events'],
      location_id: undefined,
      card_sign_in: true,
      show_check_in: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sends an explicit null when the room is cleared', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Bay desk' }));
    const form = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(form.getByLabelText(/Room/), '');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(service.update).toHaveBeenCalledWith('st-1', {
      name: 'Bay desk',
      areas: ['inventory'],
      location_id: null,
      card_sign_in: true,
      show_check_in: false,
    });
  });

  it('switches the ID card off for one station', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Bay desk' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Also take an ID card and PIN/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(service.update).toHaveBeenCalledWith('st-1', {
      name: 'Bay desk',
      areas: ['inventory'],
      location_id: 'loc-1',
      card_sign_in: false,
      show_check_in: false,
    });
  });

  it('shows the event check-in only for a station with a room', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Bay desk' }));
    const form = within(screen.getByRole('dialog'));
    const checkIn = form.getByRole('checkbox', { name: /Show the room's event check-in/ });
    await userEvent.click(checkIn);
    await userEvent.selectOptions(form.getByLabelText(/^Room/), '');
    expect(checkIn).toBeDisabled();
    expect(checkIn).not.toBeChecked();
    expect(checkIn).toHaveAccessibleName(/Choose a room first/);

    await userEvent.selectOptions(form.getByLabelText(/^Room/), 'loc-1');
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(service.update).toHaveBeenCalledWith('st-1', {
      name: 'Bay desk',
      areas: ['inventory'],
      location_id: 'loc-1',
      card_sign_in: true,
      show_check_in: true,
    });
  });

  it('keeps the form and what was typed when the server refuses', async () => {
    service.update.mockRejectedValue({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'Another station already has that name.' } },
    });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Bay desk' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Another station already has that name.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Bay desk');
  });

  it('says who will be signed out before switching a station off', async () => {
    service.list.mockResolvedValue([station({ signed_in_name: 'Sam Ortiz', signed_in_since: '2026-12-29T18:00:00Z' })]);
    show();
    expect(await screen.findByText('In use')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch off Bay desk' }));
    const asked = within(await screen.findByRole('dialog'));
    expect(asked.getByText(/Sam Ortiz is signed in there and will be signed out now/)).toBeInTheDocument();
    expect(service.turnOff).not.toHaveBeenCalled();
    await userEvent.click(asked.getByRole('button', { name: 'Switch off' }));
    expect(service.turnOff).toHaveBeenCalledWith('st-1');
  });

  it('moves a station to a new screen', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Replace screen of Bay desk' }));
    await userEvent.type(screen.getByLabelText(/Setup code/), 'WXYZ-6789');
    await userEvent.click(screen.getByRole('button', { name: 'Use the new screen' }));
    expect(service.connect).toHaveBeenCalledWith('st-1', 'WXYZ-6789');
  });
});
