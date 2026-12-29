import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PurgeResult } from './purgeLocalMemberData';

const mockLoadPage = vi.fn();
let signOutUnconfirmed = false;

vi.mock('./browserNavigation', () => ({ loadPage: (path: string) => mockLoadPage(path) as unknown }));
vi.mock('../stores/authStore', () => ({
  useAuthStore: { getState: () => ({ signOutUnconfirmed }) },
}));

const PURGE = { drafts: 0, queuedChecks: 3, queuedReports: 0, unsyncedDiscarded: 3 } as PurgeResult;

type Module = typeof import('./signedOutReload') & typeof import('./signedOutNotice');

/** A fresh copy each time: the module remembers that this page is leaving. */
async function load(): Promise<Module> {
  vi.resetModules();
  return { ...(await import('./signedOutReload')), ...(await import('./signedOutNotice')) };
}

describe('signedOutReload', () => {
  const navigate = vi.fn();

  beforeEach(() => {
    mockLoadPage.mockReset();
    navigate.mockReset();
    sessionStorage.clear();
    signOutUnconfirmed = false;
  });

  it('loads the sign-in page rather than moving to it in the app', async () => {
    const { finishSignOut } = await load();

    finishSignOut(navigate);

    expect(mockLoadPage).toHaveBeenCalledExactlyOnceWith('/login');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('clears session storage and leaves only what the sign-in page has to say', async () => {
    sessionStorage.setItem('draft', 'the last member’s');
    const { finishSignOut } = await load();

    finishSignOut(navigate, { reason: 'timeout', purge: PURGE });

    expect(sessionStorage.getItem('draft')).toBeNull();
    // The page the load brings is a new copy of the module.
    const { readSignedOutNotice } = await load();
    expect(readSignedOutNotice()).toEqual({ reason: 'timeout', unsyncedDiscarded: 3 });
  });

  it('keeps the notice if this page shows sign-in before the load starts', async () => {
    const { finishSignOut, clearSignedOutNotice } = await load();
    finishSignOut(navigate, { reason: 'password_changed' });

    clearSignedOutNotice();

    const next = await load();
    expect(next.readSignedOutNotice().reason).toBe('password_changed');
    next.clearSignedOutNotice();
    expect(next.readSignedOutNotice()).toEqual({});
  });

  it('stays in the app while the server has not confirmed the sign-out', async () => {
    // Offline, a page load would replace the "close every window" notice with
    // the browser's own error page.
    signOutUnconfirmed = true;
    const { finishSignOut } = await load();

    finishSignOut(navigate, { reason: 'timeout' });

    expect(mockLoadPage).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/login', { replace: true, state: { reason: 'timeout' } });
  });

  it.each(['not json', 'null', '{"reason":"other","unsyncedDiscarded":"9"}'])(
    'ignores a notice it cannot use: %s',
    async (stored) => {
      sessionStorage.setItem('signed_out_notice', stored);
      const { readSignedOutNotice } = await load();

      expect(readSignedOutNotice()).toEqual({});
    }
  );
});
