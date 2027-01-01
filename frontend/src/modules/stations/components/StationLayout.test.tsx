import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const finishSignOut = vi.hoisted(() => vi.fn());
const mayLogOut = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({
  state: { user: {}, logout: vi.fn(), checkPermission: vi.fn() },
}));
const isModuleOn = vi.hoisted(() => vi.fn());
const checkStationSession = vi.hoisted(() => vi.fn());
const idleLimit = vi.hoisted(() => ({ ms: 0 }));

const setState = vi.hoisted(() => vi.fn());
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: Object.assign((pick: (s: typeof auth.state) => unknown) => pick(auth.state), { setState }),
}));
vi.mock('../services/api', () => ({ checkStationSession }));
vi.mock('../../../utils/signedOutReload', () => ({ finishSignOut }));
vi.mock('../../../hooks/useSignOutGuard', () => ({ useSignOutGuard: () => mayLogOut }));
vi.mock('../../../hooks/useIdleTimer', () => ({ useIdleTimer: () => () => idleLimit.ms }));
vi.mock('../../../hooks/useOfflineSyncEngine', () => ({ useOfflineSyncEngine: vi.fn() }));
vi.mock('../../../hooks/useSessionCheckRetry', () => ({ useSessionCheckRetry: vi.fn() }));
vi.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));
vi.mock('../../../hooks/useEnabledModules', () => ({ useEnabledModules: () => ({ isModuleOn }) }));

vi.mock('./StationItemScan', () => ({ StationItemScan: () => <p>listening for items</p> }));

import { useFocusedTask } from '../../../hooks/useFocusedTask';
import { StationLayout } from './StationLayout';
import StationHomePage from '../pages/StationHomePage';

const station = { id: 's', name: 'Bay desk', areas: ['inventory', 'medical_supplies'] };
const OpenTest = () => {
  useFocusedTask(true);
  return <p>test questions</p>;
};
const show = (path: string, at = station) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<StationLayout station={at} />}>
          <Route path="/station/home" element={<StationHomePage />} />
          <Route path="/dashboard" element={<p>dashboard</p>} />
          <Route path="/inventory/items" element={<p>items page</p>} />
          <Route path="/inventory/test" element={<OpenTest />} />
          <Route path="/finance" element={<p>finance page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  finishSignOut.mockReset();
  idleLimit.ms = 5 * 60_000;
  checkStationSession.mockReset().mockResolvedValue({ station });
  setState.mockReset();
  mayLogOut.mockReset().mockResolvedValue(true);
  isModuleOn.mockReset().mockReturnValue(true);
  auth.state.user = { username: 'sam', first_name: 'Sam', display_name: 'Sam Ortiz', station };
  auth.state.logout.mockReset().mockResolvedValue({ kept: 0 });
  auth.state.checkPermission.mockReset().mockReturnValue(false);
});

describe('StationLayout', () => {
  it('names the member and the station, and opens a page of its areas', () => {
    show('/inventory/items');
    expect(screen.getByText('Sam Ortiz')).toBeInTheDocument();
    expect(screen.getByText('signed in at Bay desk')).toBeInTheDocument();
    expect(screen.getByText('items page')).toBeInTheDocument();
  });

  it('listens for scanned items only where they can be opened', () => {
    const listens = (path: string, { may = true, on = true, areas = ['inventory'] } = {}) => {
      auth.state.checkPermission.mockImplementation((p: string) => may && p === 'inventory.view');
      isModuleOn.mockReturnValue(on);
      const { unmount } = show(path, { ...station, areas });
      const heard = screen.queryByText('listening for items') !== null;
      unmount();
      return heard;
    };
    expect(listens('/inventory/items')).toBe(true);
    expect(listens('/station/home')).toBe(true);
    // Leaving an open test may submit it.
    expect(listens('/inventory/test')).toBe(false);
    expect(listens('/station/home', { may: false })).toBe(false);
    expect(listens('/station/home', { on: false })).toBe(false);
    expect(listens('/station/home', { areas: ['events'] })).toBe(false);
  });

  it('offers no way home from an open test, which leaving may submit', () => {
    const { unmount } = show('/inventory/items');
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    unmount();
    show('/inventory/test');
    expect(screen.getByText('test questions')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('does not open a page of another area', () => {
    show('/finance');
    expect(screen.queryByText('finance page')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Not available at this station' })).toBeInTheDocument();
  });

  it('puts the station home in place of the dashboard', () => {
    show('/dashboard');
    expect(screen.queryByText('dashboard')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Welcome, Sam' })).toBeInTheDocument();
  });

  it('signs out at once on Done', async () => {
    show('/inventory/items');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(auth.state.logout).toHaveBeenCalledWith();
    expect(finishSignOut).toHaveBeenCalledWith(expect.any(Function), { purge: { kept: 0 } });
  });

  it('stays signed in when the member keeps an unsent evaluation', async () => {
    mayLogOut.mockResolvedValue(false);
    show('/inventory/items');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(auth.state.logout).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  });
});

describe('StationLayout session check', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps asking whether the session was ended elsewhere, until it closes', async () => {
    checkStationSession.mockRejectedValueOnce(new Error('Network Error'));
    const { unmount } = show('/inventory/items');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(checkStationSession).toHaveBeenCalledTimes(2);
    unmount();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(checkStationSession).toHaveBeenCalledTimes(2);
  });

  it('takes up a change to the station while somebody is signed in', async () => {
    show('/inventory/items');
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(setState).not.toHaveBeenCalled();
    const edited = { ...station, areas: ['inventory', 'finance'] };
    checkStationSession.mockResolvedValue({ station: edited });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    const [update] = setState.mock.calls[0] as [(s: typeof auth.state) => unknown];
    expect(update(auth.state)).toEqual({ user: { ...auth.state.user, station: edited } });
  });

  it('closes the page after the idle limit without an answer, however much it is touched', async () => {
    checkStationSession.mockRejectedValue(new Error('Network Error'));
    show('/inventory/items');
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(screen.getByText('items page')).toBeInTheDocument();
    fireEvent.click(document.body);
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    expect(screen.queryByText('items page')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Not connected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('closes the page on time when a check never finishes', async () => {
    checkStationSession.mockReturnValue(new Promise(() => {}));
    show('/inventory/items');
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(screen.getByText('items page')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    expect(screen.queryByText('items page')).toBeNull();
  });

  it('waits out a longer idle limit, while the session can still be live', async () => {
    idleLimit.ms = 10 * 60_000;
    checkStationSession.mockRejectedValue(new Error('Network Error'));
    show('/inventory/items');
    await act(() => vi.advanceTimersByTimeAsync(9 * 60_000));
    expect(screen.getByText('items page')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(70_000));
    expect(screen.queryByText('items page')).toBeNull();
  });

  it('keeps the page open through short gaps in the connection', async () => {
    show('/inventory/items');
    for (let gap = 0; gap < 3; gap += 1) {
      checkStationSession.mockRejectedValue(new Error('Network Error'));
      await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
      checkStationSession.mockResolvedValue({ station });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
    }
    expect(screen.getByText('items page')).toBeInTheDocument();
  });
});

describe('StationHomePage', () => {
  it('offers only what the member may open', () => {
    show('/station/home');
    expect(screen.getByRole('link', { name: /My equipment/ })).toHaveAttribute('href', '/inventory/my-equipment');
    expect(screen.queryByRole('link', { name: /Quartermaster/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Medical supplies' })).toBeNull();
  });

  it('adds what a permission opens', () => {
    auth.state.checkPermission.mockImplementation((permission: string) => permission === 'inventory.manage');
    show('/station/home');
    expect(screen.getByRole('link', { name: /Quartermaster/ })).toBeInTheDocument();
  });

  it('leaves out an area whose module is off', () => {
    isModuleOn.mockReturnValue(false);
    show('/station/home');
    expect(screen.getByText(/Nothing at this station is open to you/)).toBeInTheDocument();
  });
});
