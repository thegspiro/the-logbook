/**
 * What the sign-in page has to say about the sign-out that loaded it.
 *
 * Apart from `signedOutReload`, which needs the auth store: the API client
 * also signs a browser out, and the store imports the API client.
 */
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

/**
 * Leave a notice for the page that loads next. Call it only when a page load
 * follows.
 */
export function writeSignedOutNotice(notice: SignedOutNotice): void {
  leaving = true;
  try {
    sessionStorage.setItem(NOTICE_KEY, JSON.stringify(notice));
  } catch {
    // Storage unavailable: the sign-in page opens without the explanation.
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
