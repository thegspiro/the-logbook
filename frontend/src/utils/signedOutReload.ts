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
import { signedOutPath } from './stationDevice';
import type { PurgeResult } from './purgeLocalMemberData';

const NOTICE_KEY = 'signed_out_notice';

export interface SignedOutNotice {
  reason?: 'timeout' | 'password_changed' | undefined;
  /** How many unsent items the sign-out cleared from this device. */
  unsyncedDiscarded?: number | undefined;
}

let leaving = false;

/** What the sign-in page should say about the sign-out that led to it. */
export function readSignedOutNotice(): SignedOutNotice {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(NOTICE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    const { reason, unsyncedDiscarded } = parsed as Record<string, unknown>;
    return {
      reason: reason === 'timeout' || reason === 'password_changed' ? reason : undefined,
      unsyncedDiscarded: typeof unsyncedDiscarded === 'number' ? unsyncedDiscarded : undefined,
    };
  } catch {
    return {};
  }
}

/** Tells a member that signing out deleted work this device had not sent. */
export const unsyncedDiscardedMessage = (n: number): string =>
  `${n} unsent ${n === 1 ? 'item was' : 'items were'} cleared from this device at sign-out to protect your privacy ` +
  `on a shared computer. Re-enter ${n === 1 ? 'it' : 'them'} after signing back in.`;

/** Forget the notice once shown, so a later refresh does not repeat it. */
export function clearSignedOutNotice(): void {
  // The route guard can show the sign-in page for a moment before the page
  // load starts; the notice is for the page that load brings.
  if (leaving) return;
  try {
    sessionStorage.removeItem(NOTICE_KEY);
  } catch {
    // Storage unavailable, so there was no notice to forget.
  }
}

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
  try {
    const notice: SignedOutNotice = { reason, unsyncedDiscarded: purge?.unsyncedDiscarded };
    sessionStorage.setItem(NOTICE_KEY, JSON.stringify(notice));
  } catch {
    // Storage unavailable: the sign-in page opens without the explanation.
  }
  leaving = true;
  loadPage(signedOutPath());
}
