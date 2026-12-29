import { isOverlaySurfaceOpen } from '../hooks/useOverlaySurface';

/**
 * Whether a page that guards its entries would ask before being left.
 *
 * Every such page already answers the browser's `beforeunload`, so the same
 * question is put to those listeners instead of keeping a second list of them.
 * A cancelled event means "ask first".
 */
export function pageHasUnsavedEntries(): boolean {
  const question = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(question);
  return question.defaultPrevented;
}

/**
 * Whether leaving this page now could lose something a member entered. An open
 * dialog counts too: most dialog forms have no guard of their own.
 */
export function mayHaveUnsavedEntries(): boolean {
  return isOverlaySurfaceOpen() || pageHasUnsavedEntries();
}

/** Saves what is on screen; false when some of it is still unsaved. */
export type SignOutSaver = () => Promise<boolean>;

const signOutSavers = new Set<SignOutSaver>();

/**
 * Register a page that saves by itself, so a sign-out can wait for its last
 * save. Leaving the page is too late: by then the session has ended and the
 * server refuses it. Returns the function that removes it.
 */
export function onSignOut(saver: SignOutSaver): () => void {
  signOutSavers.add(saver);
  return () => {
    signOutSavers.delete(saver);
  };
}

/** Run every registered save. False when anything entered would be lost by signing out now. */
export async function saveBeforeSignOut(): Promise<boolean> {
  const saved = await Promise.all([...signOutSavers].map((saver) => saver().catch(() => false)));
  return saved.every(Boolean) && !pageHasUnsavedEntries();
}
