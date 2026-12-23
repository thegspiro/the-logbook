import React from 'react';
import { AlertTriangle, CheckCircle, Clock, XCircle } from 'lucide-react';
import type { BallotItem, ManualBallotBatch } from '../../types/election';
import { formatDateTime } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';
import { ballotItemTitlesById, candidateContestLabel } from '../../utils/electionHelpers';

interface PaperBallotBatchesPanelProps {
  batches: ManualBallotBatch[];
  /** Names an Approve/Deny contest by its question instead of its id. */
  ballotItems?: BallotItem[] | undefined;
  currentUserId: string | null;
  electionOpen: boolean;
  attestingBatchId: string | null;
  onAttest: (batchId: string) => void;
  onVoid: (batchId: string) => void;
}

/**
 * Paper-tally batches with their attestation trail. A pending batch is
 * excluded from results until the required number of officers (other than
 * the recorder) attest it; a mis-keyed batch can be voided with a reason.
 */
const PaperBallotBatchesPanel: React.FC<PaperBallotBatchesPanelProps> = ({
  batches,
  ballotItems,
  currentUserId,
  electionOpen,
  attestingBatchId,
  onAttest,
  onVoid,
}) => {
  const tz = useTimezone();

  if (batches.length === 0) return null;

  const itemTitles = ballotItemTitlesById(ballotItems);

  const statusBadge = (batch: ManualBallotBatch) => {
    if (batch.status === 'voided') {
      return (
        <span className="badge inline-flex items-center gap-1 bg-red-500/10 text-red-700 dark:text-red-300">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Voided
        </span>
      );
    }
    if (batch.status === 'confirmed') {
      return (
        <span className="badge inline-flex items-center gap-1 bg-green-500/10 text-green-800 dark:text-green-300">
          <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Confirmed
        </span>
      );
    }
    return (
      <span className="badge inline-flex items-center gap-1 bg-amber-500/10 text-amber-800 dark:text-amber-300">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Pending {batch.attestations.length}/
        {batch.required_attestations}
      </span>
    );
  };

  return (
    <div className="card mb-6">
      <h3 className="text-theme-text-primary mb-1 text-lg font-medium">Paper-Ballot Batches</h3>
      <p className="text-theme-text-secondary mb-4 text-sm">
        Pending batches do not count in results until the required officers confirm the tally. The recording officer
        cannot attest their own batch.
      </p>
      <ul className="space-y-4">
        {batches.map((batch) => {
          const alreadyAttested = batch.attestations.some((a) => a.user_id != null && a.user_id === currentUserId);
          const canAttest =
            electionOpen &&
            batch.status === 'pending' &&
            currentUserId !== null &&
            batch.recorded_by !== currentUserId &&
            !alreadyAttested;
          // Voiding stays available after close: the backend never gates it on
          // status, and a post-close correction is kept and marked as a results
          // revision (owner decision 2026-10-05, ELEC2-15).
          const canVoid = batch.status !== 'voided';
          return (
            <li key={batch.batch_id} className="border-theme-surface-border rounded-md border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {statusBadge(batch)}
                  <span className="text-theme-text-primary text-sm font-medium">
                    {/* total_ballots sums every race's tally — votes, not
                        sheets — so the sheet count is ballots_cast. */}
                    {batch.ballots_cast != null &&
                      `${batch.ballots_cast} ballot${batch.ballots_cast !== 1 ? 's' : ''} · `}
                    {batch.total_ballots} vote{batch.total_ballots !== 1 ? 's' : ''}
                  </span>
                  {/* Shown on pending and confirmed cards alike: the officers
                      attesting are confirming an implausible count (W50-66). */}
                  {batch.over_count_override && (
                    <span className="badge inline-flex items-center gap-1 bg-amber-500/10 text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Over-count override
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  {canAttest && (
                    <button
                      type="button"
                      onClick={() => onAttest(batch.batch_id)}
                      disabled={attestingBatchId === batch.batch_id}
                      className="rounded-md bg-teal-700 px-3 py-1.5 text-sm text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {attestingBatchId === batch.batch_id ? 'Attesting…' : 'Attest Count'}
                    </button>
                  )}
                  {canVoid && (
                    <button
                      type="button"
                      onClick={() => onVoid(batch.batch_id)}
                      className="rounded-md border border-red-500/50 px-3 py-1.5 text-sm text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      Void Batch
                    </button>
                  )}
                </div>
              </div>

              <div className="text-theme-text-secondary mt-2 text-sm">
                {batch.totals.map((t) => (
                  <span key={t.candidate_id} className="mr-3">
                    {t.candidate_name}
                    {t.position ? ` (${candidateContestLabel({ position: t.position }, itemTitles)})` : ''}: {t.count}
                  </span>
                ))}
              </div>

              <div className="text-theme-text-muted mt-2 text-xs">
                Recorded by {batch.recorded_by_name ?? 'unknown'}
                {batch.recorded_at ? ` on ${formatDateTime(batch.recorded_at, tz)}` : ''}
                {batch.notes ? ` — ${batch.notes}` : ''}
              </div>

              {batch.status === 'voided' && (
                <div className="mt-1 text-xs text-red-700 dark:text-red-300">
                  Voided by {batch.voided_by_name ?? 'unknown'}
                  {batch.voided_at ? ` (${formatDateTime(batch.voided_at, tz)})` : ''}
                  {batch.void_reason ? ` — ${batch.void_reason}` : ''}
                </div>
              )}

              {batch.attestations.length > 0 && (
                <div className="text-theme-text-muted mt-1 text-xs">
                  Attested by{' '}
                  {batch.attestations
                    .map(
                      (a) => `${a.name ?? 'unknown'}${a.attested_at ? ` (${formatDateTime(a.attested_at, tz)})` : ''}`
                    )
                    .join(', ')}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default PaperBallotBatchesPanel;
