/**
 * What the walk has to say about itself, above the stop.
 *
 * The list view draws the same two facts as cards in the page. The sweep fills
 * the screen and drew neither: a crew whose saved answers were dropped because
 * the checklist changed was not told which items to do again, and photos left
 * waiting after a submit were mentioned only in a toast that had gone.
 */

import React from 'react';

export interface SweepNoticesProps {
  revision: { restored: number; changed: string[] } | null;
  onDismissRevision: () => void;
  outcome:
    | { status: 'complete'; photoCount: number }
    | { status: 'evidence_pending'; photoCount: number }
    | { status: 'evidence_failed' | 'failed'; message: string }
    | null;
  onRetry: () => void;
  syncing: boolean;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function outcomeText(outcome: NonNullable<SweepNoticesProps['outcome']>): string {
  switch (outcome.status) {
    case 'complete':
      return `Check submitted. ${count(outcome.photoCount, 'photo', 'photos')} attached.`;
    case 'evidence_pending':
      return `Check submitted. ${count(outcome.photoCount, 'photo is', 'photos are')} saved here and will be sent when connected.`;
    case 'evidence_failed':
      return `Check submitted. ${outcome.message}`;
    case 'failed':
      return `The check was not submitted. ${outcome.message}`;
  }
}

export const SweepNotices: React.FC<SweepNoticesProps> = ({
  revision,
  onDismissRevision,
  outcome,
  onRetry,
  syncing,
}) => {
  if (!revision && !outcome) return null;
  const tone =
    outcome?.status === 'failed' || outcome?.status === 'evidence_failed'
      ? 'alert-danger'
      : outcome?.status === 'complete'
        ? 'alert-success'
        : 'alert-warning';
  return (
    <div className="bg-theme-surface border-theme-surface-border max-h-[40dvh] space-y-2 overflow-y-auto border-b px-3.5 py-2 text-sm">
      {revision && (
        <section className="alert-warning" aria-label="Checklist updated">
          <p className="font-semibold">This checklist was updated</p>
          <p>
            {count(revision.restored, 'answer was', 'answers were')} kept.{' '}
            {count(revision.changed.length, 'changed item', 'changed items')} must be checked again
            {revision.changed.length > 0 ? `: ${revision.changed.join(', ')}` : ''}.
          </p>
          <button
            type="button"
            onClick={onDismissRevision}
            className="touch-target-phone font-semibold underline underline-offset-2"
          >
            Got it
          </button>
        </section>
      )}
      {outcome && (
        <div className={tone} role="status">
          <p>{outcomeText(outcome)}</p>
          {outcome.status === 'evidence_pending' && (
            <button
              type="button"
              onClick={onRetry}
              disabled={syncing}
              className="touch-target-phone font-semibold underline underline-offset-2 disabled:opacity-50"
            >
              Retry now
            </button>
          )}
        </div>
      )}
    </div>
  );
};
