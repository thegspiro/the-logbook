/**
 * The last step of signing out: load the sign-in page afresh.
 *
 * Module stores keep what the last member opened (a profile, a screening
 * record, their filters) for as long as the page lives, so moving to the
 * sign-in page inside the app left it for the next member on a shared station
 * (FE2-26, owner decision 2026-12-16). A page load clears every store at once.
 *
 * A page load also drops the router state and the auth store, so what the
 * sign-in page has to say on arrival waits in sessionStorage.
 */
import type { NavigateFunction } from 'react-router';
import { useAuthStore } from '../stores/authStore';
import { loadPage } from './browserNavigation';
import { writeSignedOutNotice, type SignedOutNotice } from './signedOutNotice';
import { signedOutPath } from './stationDevice';
import type { PurgeResult } from './purgeLocalMemberData';

export function finishSignOut(
  navigate: NavigateFunction,
  { reason, purge }: { reason?: SignedOutNotice['reason']; purge?: PurgeResult | null | undefined } = {}
): void {
  try {
    sessionStorage.clear();
  } catch {
    // Storage unavailable, so there is nothing in it to clear.
  }
  if (useAuthStore.getState().signOutUnconfirmed) {
    // The server did not answer. A page load now could end at the browser's
    // own error page in place of the notice that says the session may still be
    // live. That notice covers the screen and reloads once its retry succeeds.
    void navigate(signedOutPath(), { replace: true, ...(reason ? { state: { reason } } : {}) });
    return;
  }
  writeSignedOutNotice({ reason, unsyncedDiscarded: purge?.unsyncedDiscarded });
  loadPage(signedOutPath());
}
