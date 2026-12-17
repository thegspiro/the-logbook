/**
 * Election Results Component
 *
 * Displays election results in a simple, anonymous manner.
 * Shows summary statistics, quorum status, and per-position/overall
 * candidate results with visual progress bars.
 */

import React, { useEffect, useState } from 'react';
import { electionService } from '../services/api';
import type { ElectionResults as ElectionResultsType, CandidateResult, Election } from '../types/election';
import { getErrorMessage } from '../utils/errorHandling';
import { formatDateTime } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { getVictoryDescription } from '../utils/electionHelpers';
import { contestName } from '../utils/ballotItemLabel';
import { StatGrid } from '@/components/ux/StatGrid';

interface ElectionResultsProps {
  electionId: string;
  election: Election;
  /** Bumped by the page after a vote is cast, so a tally shown beside the
   *  ballot (results visible immediately) re-reads and includes it. */
  refreshKey?: number;
}

/** Renders a single candidate's result row with vote count, percentage, and progress bar. */
const TIE_POLICY_LABELS: Record<string, string> = {
  co_winners: 'All tied candidates would be declared winners.',
  runoff: 'Resolution: a runoff round decides the seat.',
  revote: 'Resolution: the department re-votes at the meeting.',
  chair_decides: 'Resolution: the chair decides per the bylaws.',
};

const CandidateResultCard: React.FC<{ candidate: CandidateResult }> = ({ candidate }) => (
  <div
    className={`rounded-lg border-2 p-4 ${
      candidate.is_winner
        ? 'border-green-500 bg-green-500/10'
        : candidate.is_tied
          ? 'border-amber-500 bg-amber-500/10'
          : 'border-theme-surface-border bg-theme-surface-secondary'
    }`}
    aria-label={`${candidate.candidate_name}: ${candidate.vote_count} ${candidate.vote_count === 1 ? 'vote' : 'votes'}, ${candidate.percentage}%${candidate.is_winner ? ', winner' : ''}`}
  >
    {/* Wraps so a phone drops the numbers under the name rather than breaking
        a two-word name across lines; ml-auto keeps them right-aligned there. */}
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div className="flex items-center space-x-3">
        {candidate.is_winner && (
          <svg
            className="h-6 w-6 text-green-700 dark:text-green-400"
            fill="currentColor"
            viewBox="0 0 20 20"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
              clipRule="evenodd"
            />
          </svg>
        )}
        <div>
          <div className="text-theme-text-primary font-medium">{candidate.candidate_name}</div>
          {/* Under co_winners a tied candidate is also a winner; one label
              says both rather than stacking "Winner" over "Tied" (W50-32). */}
          {candidate.is_winner && candidate.is_tied ? (
            <div className="text-sm font-medium text-green-700 dark:text-green-400">Co-winner (tie)</div>
          ) : (
            <>
              {candidate.is_winner && (
                <div className="text-sm font-medium text-green-700 dark:text-green-400">Winner</div>
              )}
              {candidate.is_tied && <div className="text-sm font-medium text-amber-700 dark:text-amber-400">Tied</div>}
            </>
          )}
        </div>
      </div>

      <div className="ml-auto flex items-center space-x-4">
        <div className="text-right">
          <span className="text-theme-text-primary text-lg font-semibold">{candidate.vote_count}</span>
          <span className="text-theme-text-muted ml-1 text-sm">{candidate.vote_count === 1 ? 'vote' : 'votes'}</span>
        </div>
        <div className="text-right">
          <span className="text-theme-text-primary text-lg font-bold">{candidate.percentage}%</span>
        </div>
      </div>
    </div>
    {/* Vote percentage progress bar */}
    <div className="bg-theme-surface h-2.5 w-full overflow-hidden rounded-full">
      <div
        className={`h-2.5 rounded-full transition-all duration-500 ${
          candidate.is_winner ? 'bg-green-500' : 'bg-blue-500'
        }`}
        style={{ width: `${Math.min(100, candidate.percentage)}%` }}
        role="progressbar"
        aria-label={`${candidate.candidate_name} share of the votes`}
        aria-valuenow={candidate.percentage}
        aria-valuemin={0}
        aria-valuemax={100}
      />
    </div>
  </div>
);

// What each correction did, in the words the certified PDF uses.
const REVISION_LABELS: Record<string, string> = {
  vote_voided: 'a vote was voided',
  paper_batch_voided: 'a paper-ballot batch was voided',
  write_ins_merged: 'write-in candidates were merged',
};

/**
 * A ranked-choice count stopped on a tie for last place (rule "runoff").
 * Shared by the per-contest panels and the section for candidates no contest
 * claims, so both say the same thing the certified PDF does.
 */
const lastPlaceTieNotice = (name: string, runoffAllowed: boolean | undefined): string =>
  runoffAllowed
    ? `Tie for last place in ${name} — the count stopped with no winner, and the remaining candidates go to a runoff.`
    : `Tie for last place in ${name} — the count stopped with no winner. A runoff is called for, but none was created: this election allows no further runoff round.`;

export const ElectionResults: React.FC<ElectionResultsProps> = ({ electionId, election, refreshKey = 0 }) => {
  const tz = useTimezone();
  const [results, setResults] = useState<ElectionResultsType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchResults();
  }, [electionId, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchResults = async () => {
    try {
      // Only the first read shows the loading state; a refresh after a vote
      // updates the tally in place rather than blanking it.
      if (!results) setLoading(true);
      setError(null);
      const data = await electionService.getResults(electionId);
      setResults(data);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Results not available yet'));
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="text-theme-text-muted">Loading results...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4">
        <p className="text-sm text-yellow-700 dark:text-yellow-300">{error}</p>
      </div>
    );
  }

  if (!results) {
    return (
      <div className="card-secondary p-4">
        <p className="text-theme-text-secondary text-sm">No results available</p>
      </div>
    );
  }

  const revisions = election.results_revisions ?? [];

  return (
    <div className="space-y-6">
      {/* A correction after close is allowed but never silent (W50-9): the
          same "revised <when> by <who>" lines the certified PDF prints. */}
      {revisions.length > 0 && (
        <div role="status" className="alert-warning">
          <p className="text-sm font-semibold">These results were revised after the election closed</p>
          <ul className="mt-1 space-y-1 text-sm">
            {revisions.map((rev) => (
              <li key={`${rev.at}-${rev.action}`}>
                {`Revised ${formatDateTime(rev.at, tz)} by ${rev.by_name || 'an officer'}: ${
                  REVISION_LABELS[rev.action] ?? rev.action
                }${rev.detail ? ` (${rev.detail})` : ''}`}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Overall Stats */}
      <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
        <h3 className="text-theme-text-primary mb-4 text-lg font-medium">Election Summary</h3>
        <StatGrid columns={4} gap={4}>
          <div className="rounded-lg bg-blue-500/10 p-4">
            <div className="text-sm font-medium text-blue-700 dark:text-blue-400">Total Votes</div>
            <div
              className="mt-1 text-2xl font-semibold text-blue-700 dark:text-blue-200"
              aria-label={`Total votes: ${results.total_votes}`}
            >
              {results.total_votes}
            </div>
          </div>

          <div className="rounded-lg bg-green-500/10 p-4">
            <div className="text-sm font-medium text-green-700 dark:text-green-400">Eligible Voters</div>
            <div
              className="mt-1 text-2xl font-semibold text-green-700 dark:text-green-200"
              aria-label={`Eligible voters: ${results.total_eligible_voters}`}
            >
              {results.total_eligible_voters}
            </div>
          </div>

          <div className="rounded-lg bg-purple-500/10 p-4">
            <div className="text-sm font-medium text-purple-700 dark:text-purple-400">Turnout</div>
            <div
              className="mt-1 text-2xl font-semibold text-purple-700 dark:text-purple-200"
              aria-label={`Voter turnout: ${results.voter_turnout_percentage}%`}
            >
              {results.voter_turnout_percentage}%
            </div>
          </div>

          <div className="bg-theme-surface-secondary rounded-lg p-4">
            <div className="text-theme-text-muted text-sm font-medium">Victory Condition</div>
            <div className="text-theme-text-primary mt-1 text-sm font-semibold">{getVictoryDescription(election)}</div>
          </div>
        </StatGrid>
      </div>

      {/* Quorum Status — the backend decides (CLAUDE.md #29): `quorum_met`
          is null for an election with no quorum rule at all, and only a
          configured rule is reported met or not met (W50-48). */}
      {results.quorum_met == null ? (
        <div className="border-theme-surface-border bg-theme-surface-secondary rounded-lg border p-4">
          <span className="text-theme-text-secondary text-sm font-medium">No quorum requirement</span>
        </div>
      ) : (
        <div
          className={`rounded-lg border p-4 ${
            results.quorum_met ? 'border-green-500/30 bg-green-500/10' : 'border-red-500/30 bg-red-500/10'
          }`}
        >
          <div className="flex items-center space-x-2">
            {results.quorum_met ? (
              <svg
                className="h-5 w-5 text-green-700 dark:text-green-400"
                fill="currentColor"
                viewBox="0 0 20 20"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                  clipRule="evenodd"
                />
              </svg>
            ) : (
              <svg
                className="h-5 w-5 text-red-600 dark:text-red-400"
                fill="currentColor"
                viewBox="0 0 20 20"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                  clipRule="evenodd"
                />
              </svg>
            )}
            <span
              className={`text-sm font-medium ${
                results.quorum_met ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'
              }`}
            >
              {results.quorum_met ? 'Quorum Met' : 'Quorum Not Met'}
            </span>
          </div>
          {results.quorum_detail && (
            <p
              className={`mt-1 text-sm ${
                results.quorum_met ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'
              }`}
            >
              {results.quorum_detail}
            </p>
          )}
          {!results.quorum_met && (
            <p className="mt-2 text-sm font-medium text-red-700 dark:text-red-300">
              Results are not valid until quorum is reached.
            </p>
          )}
        </div>
      )}

      {/* Results per contest — each position and each ballot item is graded
          on its own; nothing is pooled across them (W50-7). */}
      {results.results_by_position && results.results_by_position.length > 0 && (
        <div className="space-y-4">
          <h3 className="text-theme-text-primary text-lg font-medium">
            {results.results_by_position.some((r) => r.ballot_item_id)
              ? 'Results by Ballot Item'
              : 'Results by Position'}
          </h3>
          {results.results_by_position.map((positionResult) => {
            const name = contestName(positionResult);
            return (
              <div key={positionResult.position} className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
                <div className="mb-4 flex items-center justify-between">
                  <h4 className="text-md text-theme-text-primary font-semibold">{name}</h4>
                  <span className="text-theme-text-muted text-sm">
                    {positionResult.total_votes} {positionResult.total_votes === 1 ? 'vote' : 'votes'}
                  </span>
                </div>

                {positionResult.awaiting_ballot_count && (
                  <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3" role="status">
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                      No winner yet for {name} — the number of paper ballots cast has not been entered for every paper
                      batch. The bar is graded over ballots, so it cannot be checked until each batch&apos;s count is
                      recorded.
                    </p>
                  </div>
                )}

                {positionResult.is_tie && (
                  <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3" role="alert">
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                      {/* A failed quorum clears every winner server-side, so
                          the tie policy has nothing to settle: describing
                          co-winners or a resolution here contradicted the
                          "not valid until quorum" notice above (#29). */}
                      {results.quorum_met === false
                        ? `Tie for ${name} — quorum was not met, so no winner is declared and the tie is not resolved.`
                        : positionResult.is_last_place_tie
                          ? lastPlaceTieNotice(name, results.runoff_allowed)
                          : (results.tie_policy ?? 'co_winners') === 'co_winners'
                            ? positionResult.vote_type === 'approval'
                              ? // Co-winners fill seats; a tied Yes/No question has
                                // none, and the tally declares no winner on it.
                                `Tie for ${name} — the motion fails; a tied question does not carry.`
                              : `Tie for ${name} — the tied candidates are declared co-winners per the election's tie policy.`
                            : `Unresolved tie for ${name} — no winner is declared. ${TIE_POLICY_LABELS[results.tie_policy ?? 'co_winners'] ?? ''}`}
                    </p>
                  </div>
                )}

                <div className="space-y-3">
                  {(positionResult.candidates || []).map((candidate) => (
                    <CandidateResultCard key={candidate.candidate_id} candidate={candidate} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Candidates no contest claims (a legacy election whose candidates
          have no position). Since W50-7 the backend never pools contests
          here, so it is shown whenever it is non-empty. */}
      {results.overall_results && results.overall_results.length > 0 && (
        <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
          <h3 className="text-theme-text-primary mb-4 text-lg font-medium">
            {results.results_by_position && results.results_by_position.length > 0 ? 'Other candidates' : 'Results'}
          </h3>
          {results.quorum_met !== false && results.overall_results.some((c) => c.tied_for_last) && (
            <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 p-3" role="alert">
              <p className="text-sm text-amber-700 dark:text-amber-300">
                {lastPlaceTieNotice(
                  results.results_by_position && results.results_by_position.length > 0
                    ? 'Other candidates'
                    : 'this election',
                  results.overall_runoff_allowed
                )}
              </p>
            </div>
          )}
          <div className="space-y-3">
            {results.overall_results.map((candidate) => (
              <CandidateResultCard key={candidate.candidate_id} candidate={candidate} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ElectionResults;
