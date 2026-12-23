/**
 * One step of a historical import changes the others: the drills, once made,
 * block undoing the training they are built on, and the training once
 * imported is what the drills wait for. Every section reads the server when it
 * opens and would go on showing that answer, so each commit and each undo is
 * announced here and the rest of the page reads again.
 */

import type { HistoricalUndoStep } from '../../../modules/integrations/types/historicalImport';

const STEP_CHANGED_EVENT = 'historical-import-step-changed';

/** Called after `step` is committed or undone. */
export const announceStepChanged = (step: HistoricalUndoStep): void => {
  window.dispatchEvent(new CustomEvent<HistoricalUndoStep>(STEP_CHANGED_EVENT, { detail: step }));
};

/**
 * Runs `listener` after every announcement; returns the unsubscribe. A section
 * names its `own` step to skip it, having the answer to that one already.
 */
export const onStepChanged = (listener: () => void, own?: HistoricalUndoStep): (() => void) => {
  const handle = (event: Event) => {
    if (own && event instanceof CustomEvent && event.detail === own) return;
    listener();
  };
  window.addEventListener(STEP_CHANGED_EVENT, handle);
  return () => window.removeEventListener(STEP_CHANGED_EVENT, handle);
};
