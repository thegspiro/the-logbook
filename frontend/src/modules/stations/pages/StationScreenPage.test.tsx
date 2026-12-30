import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isStationDevice } from '../../../utils/stationDevice';
import { setStationDevice } from '../setStationDevice';
import type { DeviceStatus } from '../types';

const device = vi.hoisted(() => ({
  status: vi.fn(),
  startSetup: vi.fn(),
  checkSetup: vi.fn(),
  newSignInCode: vi.fn(),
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

const is = (state: DeviceStatus['state'], station_name: string | null = 'Bay desk') =>
  device.status.mockResolvedValue({ state, station_name });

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
    auth.state.openStation.mockImplementation(() => {
      auth.state.user = { station: { id: 's', name: 'Bay desk', areas: ['inventory'] } };
      return Promise.resolve(returnPath);
    });
    is('approved');
    await show();
    expect(screen.getByText(page)).toBeInTheDocument();
    expect(auth.state.openStation).toHaveBeenCalledTimes(1);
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
