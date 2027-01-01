import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressKeys } from '../../../test/readerKeys';
import { isStationDevice } from '../../../utils/stationDevice';
import { setStationDevice } from '../setStationDevice';
import type { DeviceStatus } from '../types';

const device = vi.hoisted(() => ({
  status: vi.fn(),
  startSetup: vi.fn(),
  checkSetup: vi.fn(),
  newSignInCode: vi.fn(),
  roomCheckIn: vi.fn(),
  open: vi.fn(),
  openWithCard: vi.fn(),
  cancel: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  state: {
    user: null as object | null,
    lastLogoutPurge: null,
    sessionCheckBlocked: null as string | null,
    loadUser: vi.fn(),
    openStation: vi.fn(),
    endSessionLocally: vi.fn(),
  },
}));

vi.mock('../services/api', () => ({ stationDeviceService: device }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: Object.assign((pick: (s: typeof auth.state) => unknown) => pick(auth.state), {
    getState: () => auth.state,
  }),
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, title }: { value: string; title: string }) => <img alt={title} data-value={value} />,
}));

const retrySessionCheck = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useSessionCheckRetry', () => ({ useSessionCheckRetry: retrySessionCheck }));

import StationScreenPage from './StationScreenPage';

const is = (state: DeviceStatus['state'], station_name: string | null = 'Bay desk', card_sign_in = false) =>
  device.status.mockResolvedValue({ state, station_name, card_sign_in, show_check_in: false });

const show = async () => {
  render(
    <MemoryRouter initialEntries={['/station']}>
      <Routes>
        <Route path="/station" element={<StationScreenPage />} />
        <Route path="/station/home" element={<p>station home</p>} />
        <Route path="/inventory/items" element={<p>items page</p>} />
        <Route path="/finance" element={<p>finance page</p>} />
      </Routes>
    </MemoryRouter>
  );
  await wait(0);
};
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const codeShown = (label: string) => screen.getByRole('img', { name: label }).getAttribute('data-value');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  Object.values(device).forEach((call) => call.mockReset());
  auth.state.loadUser.mockReset();
  auth.state.openStation.mockReset();
  auth.state.endSessionLocally.mockReset().mockResolvedValue(null);
  auth.state.user = null;
  auth.state.sessionCheckBlocked = null;
  retrySessionCheck.mockReset();
  device.startSetup.mockResolvedValue({ code: 'ABCD-2345', expires_in: 600 });
  device.checkSetup.mockResolvedValue({ state: 'waiting', station_name: null });
  device.newSignInCode.mockResolvedValue({ code: 'first', refresh_in: 30 });
  device.cancel.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('StationScreenPage', () => {
  it('clears whoever was signed in to the browser once it is a station', async () => {
    localStorage.setItem('has_session', '1');
    auth.state.user = { username: 'chief' };
    is('unregistered', null);
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out and set up' }));
    await wait(2_000);
    expect(auth.state.endSessionLocally).not.toHaveBeenCalled();
    device.checkSetup.mockResolvedValue({ state: 'ready', station_name: 'Bay desk' });
    await wait(2_000);
    expect(auth.state.endSessionLocally).toHaveBeenCalledTimes(1);
  });

  it('warns whoever is signed in before it hands out a setup code', async () => {
    localStorage.setItem('has_session', '1');
    is('unregistered', null);
    await show();
    await wait(4_000);
    expect(device.startSetup).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Somebody is signed in here' })).toBeInTheDocument();
    expect(screen.getByText(/clears any work they have not sent/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to The Logbook' })).toHaveAttribute('href', '/');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out and set up' }));
    await wait(2_000);
    expect(codeShown('Station setup code')).toMatch(/ABCD-2345$/);
  });

  it('waits for a visit it could not check, instead of asking for another sign-in', async () => {
    auth.state.sessionCheckBlocked = 'offline';
    is('waiting');
    await show();
    expect(retrySessionCheck).toHaveBeenCalled();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Starting this station');
  });

  it('offers its setup code until somebody accepts it, then shows the sign-in code', async () => {
    is('unregistered', null);
    await show();
    expect(codeShown('Station setup code')).toBe(`${window.location.origin}/admin/stations#setup=ABCD-2345`);
    expect(isStationDevice()).toBe(false);

    device.checkSetup.mockResolvedValue({ state: 'ready', station_name: 'Bay desk' });
    is('unregistered', null);
    await wait(2_000);
    is('waiting');
    await wait(2_000);
    expect(codeShown('Sign-in code')).toBe(`${window.location.origin}/station-sign-in#first`);
    expect(isStationDevice()).toBe(true);
  });

  it('collects a setup accepted just before the page reloaded', async () => {
    is('unregistered', null);
    device.checkSetup.mockResolvedValue({ state: 'ready', station_name: 'Bay desk' });
    await show();
    is('waiting');
    await wait(2_000);
    expect(device.startSetup).not.toHaveBeenCalled();
    expect(codeShown('Sign-in code')).toMatch(/#first$/);
  });

  it('shows a new code after a reload when nobody had accepted the old one', async () => {
    is('unregistered', null);
    await show();
    await wait(4_000);
    expect(device.startSetup).toHaveBeenCalledTimes(1);
    expect(codeShown('Station setup code')).toMatch(/ABCD-2345$/);
  });

  it('replaces a setup code that ran out', async () => {
    is('unregistered', null);
    await show();
    device.checkSetup.mockResolvedValue({ state: 'expired', station_name: null });
    device.startSetup.mockResolvedValue({ code: 'WXYZ-6789', expires_in: 600 });
    await wait(2_000);
    expect(screen.getByText('WXYZ-6789')).toBeInTheDocument();
  });

  it('changes the sign-in code when the server says to', async () => {
    is('waiting');
    await show();
    device.newSignInCode.mockResolvedValue({ code: 'second', refresh_in: 30 });
    await wait(20_000);
    expect(codeShown('Sign-in code')).toMatch(/#first$/);
    await wait(12_000);
    expect(codeShown('Sign-in code')).toMatch(/#second$/);
    expect(device.newSignInCode).toHaveBeenCalledTimes(2);
  });

  it('says when signing out cleared work that was never sent', async () => {
    sessionStorage.setItem('signed_out_notice', JSON.stringify({ unsyncedDiscarded: 2 }));
    is('waiting');
    await show();
    expect(screen.getByText(/2 unsent items were cleared from this device/)).toBeInTheDocument();
    expect(sessionStorage.getItem('signed_out_notice')).toBeNull();
  });

  it('waits for the phone, and goes back to a new code when cancelled', async () => {
    is('waiting');
    await show();
    is('claimed');
    await wait(2_000);
    expect(screen.getByRole('heading', { name: 'Finish on your phone' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Sign-in code' })).toBeNull();

    is('waiting');
    device.newSignInCode.mockResolvedValue({ code: 'after-cancel', refresh_in: 30 });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await wait(0);
    expect(device.cancel).toHaveBeenCalledTimes(1);
    expect(codeShown('Sign-in code')).toMatch(/#after-cancel$/);
  });

  it.each([
    [null, 'station home'],
    ['/inventory/items?search=boots', 'items page'],
    ['/finance', 'station home'],
  ])('opens with return page %s at "%s"', async (returnPath, page) => {
    auth.state.openStation.mockImplementation((open: () => unknown) => {
      open();
      auth.state.user = { station: { id: 's', name: 'Bay desk', areas: ['inventory'] } };
      return Promise.resolve(returnPath);
    });
    is('approved');
    await show();
    expect(screen.getByText(page)).toBeInTheDocument();
    expect(auth.state.openStation).toHaveBeenCalledTimes(1);
    expect(device.open).toHaveBeenCalledTimes(1);
  });

  it('takes the code down when the network goes, and recovers by itself', async () => {
    const close = vi.fn();
    is('waiting');
    await show();
    device.status.mockRejectedValue(new Error('Network Error'));
    await wait(4_000);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Not connected' })).toBeInTheDocument();
    const frame = screen.getByTitle<HTMLIFrameElement>('Wi-Fi sign-in opener');
    expect(frame.getAttribute('sandbox')).not.toMatch(/top-navigation|escape-sandbox/);
    const open = vi.spyOn(frame.contentWindow as Window, 'open').mockReturnValue({ close } as unknown as Window);
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Wi-Fi' }));
    expect(open).toHaveBeenCalledWith('http://network-test.debian.org/nm', '_blank');
    await wait(2_000);
    expect(close).not.toHaveBeenCalled();

    is('waiting');
    await wait(2_000);
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('says so when it has been switched off', async () => {
    setStationDevice(true);
    is('off');
    await show();
    expect(screen.getByRole('heading', { name: 'This station is switched off' })).toBeInTheDocument();
    expect(device.newSignInCode).not.toHaveBeenCalled();
  });
});

describe('StationScreenPage with a card', () => {
  /** Whether the reader's Enter was left for the page to act on. */
  const read = (card: string) => {
    for (const key of card) fireEvent.keyDown(document.body, { key });
    return fireEvent.keyDown(document.body, { key: 'Enter' });
  };
  const enter = async (pin: string) => {
    for (const digit of pin) fireEvent.click(screen.getByRole('button', { name: digit }));
    await wait(0);
  };
  const digitsEntered = () => screen.getByRole('status').textContent;

  beforeEach(() => {
    is('waiting', 'Bay desk', true);
    // As the store does it: the call it is given decides who signs in.
    auth.state.openStation.mockImplementation(async (open: () => Promise<{ return_path: string | null }>) => {
      const { return_path } = await open();
      auth.state.user = { station: { id: 's', name: 'Bay desk', areas: ['inventory'] } };
      return return_path;
    });
    device.openWithCard.mockResolvedValue({ return_path: '/inventory/items' });
  });

  it('signs in with the card and the PIN together, and goes back to the page', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Use my card instead' }));
    expect(screen.getByRole('heading', { name: 'Scan or tap your ID card' })).toBeInTheDocument();
    read('MB-23456789AB');
    expect(screen.getByRole('heading', { name: 'Enter your PIN' })).toBeInTheDocument();
    await enter('48291');
    expect(device.openWithCard).not.toHaveBeenCalled();
    await enter('3');
    expect(device.openWithCard).toHaveBeenCalledExactlyOnceWith('MB-23456789AB', '482913');
    expect(screen.getByText('items page')).toBeInTheDocument();
  });

  it('takes a card shown to the code screen, without a tap first', async () => {
    await show();
    // Handled, so the reader's Enter cannot also press a button.
    expect(read('04A224B1C2D380')).toBe(false);
    expect(screen.getByRole('heading', { name: 'Enter your PIN' })).toBeInTheDocument();
  });

  it('says why it was refused and lets the member try the PIN again', async () => {
    device.openWithCard.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'That card and PIN did not match.' } },
    });
    await show();
    read('MB-23456789AB');
    await enter('000001');
    expect(screen.getByRole('alert')).toHaveTextContent('That card and PIN did not match.');
    expect(digitsEntered()).toBe('0 of 6 digits entered');
    await enter('482913');
    expect(device.openWithCard).toHaveBeenLastCalledWith('MB-23456789AB', '482913');
    expect(screen.getByText('items page')).toBeInTheDocument();
  });

  it('starts the PIN again for another card, and can delete a digit', async () => {
    await show();
    read('MB-23456789AB');
    await enter('123');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(digitsEntered()).toBe('2 of 6 digits entered');
    read('MB-ZZZZZZZZZZ');
    expect(digitsEntered()).toBe('0 of 6 digits entered');
    await enter('482913');
    expect(device.openWithCard).toHaveBeenCalledExactlyOnceWith('MB-ZZZZZZZZZZ', '482913');
  });

  it('goes back to the code when it is left alone, but not while in use', async () => {
    await show();
    read('MB-23456789AB');
    await wait(50_000);
    await enter('1');
    await wait(50_000);
    expect(screen.getByRole('heading', { name: 'Enter your PIN' })).toBeInTheDocument();
    await wait(10_000);
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
  });

  it('asks for nothing while disconnected', async () => {
    await show();
    read('MB-23456789AB');
    device.status.mockRejectedValue(new Error('Network Error'));
    await wait(4_000);
    expect(screen.getByRole('heading', { name: 'Not connected' })).toBeInTheDocument();
    read('MB-23456789AB');
    is('waiting', 'Bay desk', true);
    await wait(2_000);
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
  });

  it('makes way for a phone that scanned the code first', async () => {
    await show();
    read('MB-23456789AB');
    is('claimed', 'Bay desk', true);
    await wait(2_000);
    expect(screen.getByRole('heading', { name: 'Finish on your phone' })).toBeInTheDocument();
    is('waiting', 'Bay desk', true);
    await wait(2_000);
    expect(screen.queryByRole('heading', { name: 'Enter your PIN' })).toBeNull();
  });

  it('offers no card at a station that does not take them', async () => {
    is('waiting');
    await show();
    read('MB-23456789AB');
    expect(screen.queryByRole('button', { name: 'Use my card instead' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
  });

  it('ignores typing that is too slow or too short to be a card', async () => {
    await show();
    expect(pressKeys(document.body, 'MB-23456789AB', 200)).toBe(true);
    expect(read('12')).toBe(true);
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
  });
});

describe("the room's event check-in", () => {
  const drill = {
    event_id: 'ev-1',
    event_name: 'Monthly drill',
    start_datetime: '2026-11-20T00:00:00Z',
    end_datetime: '2026-11-20T02:00:00Z',
    check_in_code: 'abc123',
    guest_display_code: null as string | null,
  };
  const inRoom = (...events: (typeof drill)[]) =>
    device.roomCheckIn.mockResolvedValue({ events, timezone: 'America/New_York' });
  const on = (state: DeviceStatus['state'] = 'waiting') =>
    device.status.mockResolvedValue({ state, station_name: 'Meeting hall', card_sign_in: true, show_check_in: true });

  beforeEach(() => {
    device.roomCheckIn.mockReset();
    on();
    inRoom(drill);
  });

  it('is beside the sign-in code, in the department’s time', async () => {
    await show();
    expect(codeShown('Check-in code for Monthly drill')).toBe(
      `${window.location.origin}/events/ev-1/check-in?${new URLSearchParams({ code: 'abc123' }).toString()}`
    );
    expect(codeShown('Sign-in code')).toContain('/station-sign-in#');
    expect(screen.getByText('7:00 PM to 9:00 PM')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I am a guest' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Use my card instead' })).toBeInTheDocument();
  });

  it('leaves the ordinary screen when no event is on', async () => {
    inRoom();
    await show();
    expect(screen.getByRole('heading', { name: 'Scan with your phone to sign in' })).toBeInTheDocument();
    inRoom(drill);
    await wait(30_000);
    expect(screen.getByRole('img', { name: 'Check-in code for Monthly drill' })).toBeInTheDocument();
  });

  it('is not asked for at a station that does not show it', async () => {
    is('waiting');
    await show();
    await wait(60_000);
    expect(device.roomCheckIn).not.toHaveBeenCalled();
  });

  it('keeps a code through one failed check, and clears it after two', async () => {
    await show();
    device.roomCheckIn.mockRejectedValue(new Error('Network Error'));
    await wait(30_000);
    expect(screen.getByRole('img', { name: 'Check-in code for Monthly drill' })).toBeInTheDocument();
    await wait(5_000);
    expect(screen.queryByRole('img', { name: 'Check-in code for Monthly drill' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Sign-in code' })).toBeInTheDocument();
  });

  it('takes turns when two events share the room', async () => {
    inRoom(drill, { ...drill, event_id: 'ev-2', event_name: 'Budget meeting' });
    await show();
    expect(screen.getByRole('img', { name: 'Check-in code for Monthly drill' })).toBeInTheDocument();
    expect(screen.getByText(/event 1 of 2 here now/)).toBeInTheDocument();
    await wait(10_000);
    expect(screen.getByRole('img', { name: 'Check-in code for Budget meeting' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Check-in code for Monthly drill' })).toBeNull();
  });

  it('holds the guests’ code still for a minute, then goes back', async () => {
    inRoom({ ...drill, guest_display_code: 'HALL2345' }, { ...drill, event_id: 'ev-2', event_name: 'Budget meeting' });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'I am a guest' }));
    await wait(25_000);
    expect(codeShown('Guest sign-in code for Monthly drill')).toBe(
      `${window.location.origin}/display/HALL2345/events/ev-1/guest`
    );
    expect(screen.queryByRole('img', { name: /^Check-in code/ })).toBeNull();
    await wait(35_000);
    expect(screen.queryByRole('img', { name: /^Guest sign-in code/ })).toBeNull();
    expect(screen.getByRole('img', { name: /^Check-in code/ })).toBeInTheDocument();
  });
});
