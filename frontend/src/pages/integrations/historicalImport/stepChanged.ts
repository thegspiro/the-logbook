/**
 * One step of a historical import changes what the others may undo: the
 * drills, once made, block undoing the training they are built on, and
 * undoing them frees it again. Every section's "Undo this step" control reads
 * its step when it mounts, so each commit and each undo is announced here and
 * every control on the page reads its step again.
 */

const STEP_CHANGED_EVENT = 'historical-import-step-changed';

/** Called after a step is committed or undone. */
export const announceStepChanged = (): void => {
  window.dispatchEvent(new Event(STEP_CHANGED_EVENT));
};

/** Runs `listener` after every announcement; returns the unsubscribe. */
export const onStepChanged = (listener: () => void): (() => void) => {
  window.addEventListener(STEP_CHANGED_EVENT, listener);
  return () => window.removeEventListener(STEP_CHANGED_EVENT, listener);
};
