import { isOverlaySurfaceOpen } from '../hooks/useOverlaySurface';

/**
 * Whether leaving this page now could lose something a member entered.
 *
 * Every page that guards its entries already answers the browser's
 * `beforeunload`, so the same question is put to those listeners instead of
 * keeping a second list of them. A cancelled event means "ask first". An open
 * dialog counts too: most dialog forms have no guard of their own.
 */
export function mayHaveUnsavedEntries(): boolean {
  if (isOverlaySurfaceOpen()) return true;
  const question = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(question);
  return question.defaultPrevented;
}
