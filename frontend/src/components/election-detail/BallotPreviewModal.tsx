import React from 'react';
import type { Election, Candidate, BallotItem } from '../../types/election';
import { VoteType, BallotItemType } from '../../constants/enums';
import { formatDate } from '../../utils/dateFormatting';
import { countOf } from '../../utils/countOf';
import { getVictoryDescription, VOTING_METHOD_LABELS } from '../../utils/electionHelpers';
import { useDialog } from '../../hooks/useDialog';
import { BallotItemCard } from '../ballot/BallotItemCard';
import { candidatesForItem, itemAllowsWriteIn } from '../ballot/ballotChoices';

/** The preview is for looking at: nothing in it can be chosen. */
const noop = () => undefined;

interface BallotPreviewModalProps {
  election: Election;
  candidates: Candidate[];
  onClose: () => void;
  timezone: string;
}

const BallotPreviewModal: React.FC<BallotPreviewModalProps> = ({ election, candidates, onClose, timezone }) => {
  // Mounted only while open. The preview has nothing focusable above its
  // Close button, so without the trap focus stayed on the opener behind the
  // overlay and a React-level Escape handler never saw the key (W50-61).
  const dialogRef = useDialog<HTMLDivElement>({ onClose });

  // A plain position that no ballot item claims reaches voters as a race of
  // its own, after the items (backend `position_ballot_items`), so the
  // preview lists it the same way. An item claims its `position`, or, for an
  // item stored without one, its title or id.
  const storedItems = election.ballot_items || [];
  const claimed = new Set(storedItems.flatMap((item) => (item.position ? [item.position] : [item.title, item.id])));
  const previewItems: BallotItem[] = [
    // A vote called off is on no ballot; its item is kept only for the record.
    ...storedItems.filter((item) => !item.withdrawn_at),
    ...(election.positions || [])
      .filter((name) => !claimed.has(name))
      .map((name) => ({
        id: `position-${name}`,
        type: BallotItemType.OFFICER_ELECTION,
        title: name,
        position: name,
        vote_type: VoteType.CANDIDATE_SELECTION,
        eligible_voter_types: ['all'],
      })),
  ];

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ballot-preview-title"
    >
      <div
        ref={dialogRef}
        className="bg-theme-surface-modal max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-lg shadow-xl"
      >
        <div className="sticky top-0 z-10 bg-amber-500 px-4 py-2 text-center text-sm font-bold text-amber-900">
          BALLOT PREVIEW — This is how voters will see the ballot
        </div>

        <div className="bg-red-700 text-white">
          <div className="px-6 py-6 text-center">
            <h3 id="ballot-preview-title" className="text-xl font-bold">
              {election.title}
            </h3>
            {election.description && <p className="mt-2 text-red-100">{election.description}</p>}
            {election.meeting_date && (
              <p className="mt-1 text-sm text-red-200">Meeting Date: {formatDate(election.meeting_date, timezone)}</p>
            )}
          </div>
        </div>

        <div className="px-6 pt-6">
          <p className="text-theme-text-secondary text-sm">
            {previewItems.some((item) => itemAllowsWriteIn(item, election.allow_write_ins))
              ? 'Make a selection for each item below: vote for an option, write in your own choice where offered, or choose Abstain. Submit becomes available once every item has a selection.'
              : 'Make a selection for each item below: vote for an option or choose Abstain. Submit becomes available once every item has a selection.'}
          </p>
        </div>

        <div className="space-y-6 px-6 py-6">
          {previewItems.length === 0 ? (
            <div className="text-theme-text-muted py-8 text-center">No ballot items have been added yet.</div>
          ) : (
            // Drawn by the card both real ballots use, so a ranked or
            // choose-several race previews as the voter will meet it. The
            // fieldset disables every control inside it.
            <fieldset disabled className="space-y-6">
              <legend className="sr-only">Ballot items</legend>
              {previewItems.map((item, index) => {
                const itemCandidates = candidatesForItem(item, candidates);
                return (
                  <div key={item.id}>
                    <BallotItemCard
                      item={item}
                      index={index}
                      settings={election}
                      candidates={itemCandidates}
                      choice={undefined}
                      onChoice={noop}
                      onWriteInName={noop}
                      onToggleCandidate={noop}
                      onRank={noop}
                      headingLevel="h4"
                    />
                    {item.vote_type !== VoteType.APPROVAL && itemCandidates.length === 0 && (
                      <p className="alert-warning text-theme-alert-warning-text mt-2 text-sm">
                        No accepted candidates for this race yet. Voters see only the options above.
                      </p>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}

          {previewItems.length > 0 && (
            <div className="pt-4 text-center">
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-lg bg-red-700 px-8 py-3 text-lg font-semibold text-white opacity-50"
              >
                Submit Ballot
              </button>
              <p className="text-theme-text-muted mt-2 text-sm">
                You will have a chance to review your choices before they are submitted.
              </p>
            </div>
          )}

          <div className="text-theme-text-muted mt-6 text-center text-xs">
            <p>Your vote is securely recorded.</p>
            <p>This voting link is unique to you. Do not share it with others.</p>
          </div>
        </div>

        <div className="bg-theme-surface border-theme-surface-border border-t px-6 py-4">
          <h4 className="text-theme-text-muted mb-2 text-xs font-semibold tracking-wider uppercase">
            Election Details
          </h4>
          <div className="flex flex-wrap gap-2">
            <span className="bg-theme-surface-hover text-theme-text-secondary rounded-sm px-2 py-1 text-xs">
              {VOTING_METHOD_LABELS[election.voting_method] ?? election.voting_method}
            </span>
            <span className="bg-theme-surface-hover text-theme-text-secondary rounded-sm px-2 py-1 text-xs">
              {getVictoryDescription(election)}
            </span>
            {election.anonymous_voting && (
              <span className="rounded-sm bg-green-100 px-2 py-1 text-xs text-green-700 dark:bg-green-500/20 dark:text-green-400">
                Anonymous
              </span>
            )}
            {election.allow_write_ins && (
              <span className="rounded-sm bg-purple-100 px-2 py-1 text-xs text-purple-700 dark:bg-purple-500/20 dark:text-purple-400">
                Write-ins allowed (candidate races)
              </span>
            )}
            {election.quorum_type && election.quorum_type !== 'none' && (
              <span className="rounded-sm bg-blue-100 px-2 py-1 text-xs text-blue-700 dark:bg-blue-500/20 dark:text-blue-400">
                Quorum:{' '}
                {election.quorum_type === 'percentage'
                  ? `${election.quorum_value ?? 0}%`
                  : countOf(election.quorum_value ?? 0, 'voter')}
              </span>
            )}
            {election.positions && election.positions.length > 0 && (
              <span className="bg-theme-surface-hover text-theme-text-secondary rounded-sm px-2 py-1 text-xs">
                {election.positions.length} position{election.positions.length !== 1 ? 's' : ''}:{' '}
                {election.positions.join(', ')}
              </span>
            )}
            <span className="bg-theme-surface-hover text-theme-text-secondary rounded-sm px-2 py-1 text-xs">
              {candidates.length} candidate{candidates.length !== 1 ? 's' : ''} total
            </span>
          </div>
        </div>

        <div className="bg-theme-surface-modal border-theme-surface-border sticky bottom-0 flex justify-end border-t px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            data-autofocus
            className="card-secondary text-theme-text-primary hover:bg-theme-surface-hover px-6 py-2"
          >
            Close Preview
          </button>
        </div>
      </div>
    </div>
  );
};

export default BallotPreviewModal;
