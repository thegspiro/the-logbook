/**
 * Candidate Management Component
 *
 * Admin interface for managing candidates in an election.
 * Supports adding, editing, reordering, and removing candidates.
 */

import React, { useEffect, useState, useMemo } from 'react';
import toast from 'react-hot-toast';
import { electionService, userService } from '../services/api';
import type { Election, Candidate, CandidateCreate, CandidateUpdate } from '../types/election';
import type { User } from '../types/user';
import { getErrorMessage } from '../utils/errorHandling';
import { blankToNull } from '../utils/formValues';
import { UserStatus, ElectionStatus } from '../constants/enums';
import { useConfirm } from '../contexts/ConfirmContext';
import { nomineesOf } from '../utils/electionHelpers';

const inputClass = 'form-input mt-1 block shadow-xs px-3 text-sm';

// Mirrors CANDIDATE_STATEMENT_MAX_LENGTH in backend/app/schemas/election.py;
// the column is TEXT, so the schema's max_length is the only server-side bound
// and an over-length statement is a 422 there.
const STATEMENT_MAX_LENGTH = 5000;

const StatementHint: React.FC<{ value: string }> = ({ value }) => (
  <p className="text-theme-text-muted mt-1 text-xs">{STATEMENT_MAX_LENGTH - value.length} characters remaining</p>
);

interface CandidateManagementProps {
  electionId: string;
  election: Election;
  /** Every row as loaded or changed here, so the page's tab count follows it. */
  onCandidatesChange?: ((candidates: Candidate[]) => void) | undefined;
}

interface CandidateFormState {
  name: string;
  position: string;
  statement: string;
  user_id: string;
  is_write_in: boolean;
}

const emptyCandidateForm: CandidateFormState = {
  name: '',
  position: '',
  statement: '',
  user_id: '',
  is_write_in: false,
};

export const CandidateManagement: React.FC<CandidateManagementProps> = ({
  electionId,
  election,
  onCandidatesChange,
}) => {
  const { confirm } = useConfirm();
  const [allCandidates, setCandidates] = useState<Candidate[]>([]);
  // Set once a load succeeds: before that the empty list is not an answer,
  // and reporting it would blank the tab's count on a failed fetch.
  const [loaded, setLoaded] = useState(false);
  const [members, setMembers] = useState<User[]>([]);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<CandidateFormState>(emptyCandidateForm);
  const [submitting, setSubmitting] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');

  useEffect(() => {
    void fetchData();
  }, [electionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchData = async () => {
    try {
      setLoading(true);
      // Settled apart: a member directory that will not load limits only the
      // member search, and must not blank a slate that did.
      const [candidateResult, memberResult] = await Promise.allSettled([
        electionService.getCandidates(electionId),
        userService.getUsers(),
      ]);
      if (candidateResult.status === 'fulfilled') {
        setCandidates(candidateResult.value);
        setLoaded(true);
      } else {
        setError(getErrorMessage(candidateResult.reason, 'Failed to load candidates'));
      }
      if (memberResult.status === 'fulfilled') {
        setMembers(
          memberResult.value.filter((m: User) => m.status === UserStatus.ACTIVE || m.status === UserStatus.PROBATIONARY)
        );
        setMembersError(null);
      } else {
        setMembersError(getErrorMessage(memberResult.reason, 'Failed to load the member list'));
      }
    } finally {
      setLoading(false);
    }
  };

  // The backend materialises a ballot item's Approve/Deny choices as
  // Candidate rows on the item's first vote. They are options, not nominees:
  // an officer editing or removing one would rename or delete cast votes, so
  // they never reach this list (W50-24).
  useEffect(() => {
    if (loaded) onCandidatesChange?.(allCandidates);
  }, [loaded, allCandidates, onCandidatesChange]);

  const candidates = useMemo(
    () => nomineesOf(allCandidates, election.ballot_items),
    [allCandidates, election.ballot_items]
  );

  // Members already added as candidates
  const candidateUserIds = useMemo(() => new Set(candidates.map((c) => c.user_id).filter(Boolean)), [candidates]);

  // Filtered members for the search picker
  const filteredMembers = useMemo(() => {
    if (!memberSearch.trim()) return [];
    const q = memberSearch.toLowerCase();
    return members
      .filter((m) => !candidateUserIds.has(m.id))
      .filter(
        (m) =>
          (m.first_name?.toLowerCase().includes(q) ?? false) ||
          (m.last_name?.toLowerCase().includes(q) ?? false) ||
          (m.full_name?.toLowerCase().includes(q) ?? false) ||
          (m.membership_number?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 10);
  }, [members, memberSearch, candidateUserIds]);

  const selectMember = (member: User) => {
    const name = member.full_name || `${member.first_name || ''} ${member.last_name || ''}`.trim();
    setFormData((prev) => ({ ...prev, name, user_id: member.id }));
    setMemberSearch('');
  };

  const handleAdd = async () => {
    const candidateName = formData.name.trim() || (formData.is_write_in ? 'Write-in Candidate' : '');
    if (!candidateName) {
      setError('Name is required');
      return;
    }

    try {
      setSubmitting(true);
      setError(null);

      const candidateData: CandidateCreate = {
        election_id: electionId,
        name: candidateName,
        ...(formData.position ? { position: formData.position } : {}),
        ...(formData.statement ? { statement: formData.statement } : {}),
        ...(formData.user_id ? { user_id: formData.user_id } : {}),
        is_write_in: formData.is_write_in,
        display_order: candidates.length,
      };

      const newCandidate = await electionService.createCandidate(electionId, candidateData);
      setCandidates((prev) => [...prev, newCandidate]);
      setFormData(emptyCandidateForm);
      setMemberSearch('');
      setShowAddForm(false);
      toast.success('Candidate added');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to add candidate'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = async (candidateId: string) => {
    try {
      setSubmitting(true);
      setError(null);

      const updateData: CandidateUpdate = {
        ...(formData.name.trim() ? { name: formData.name.trim() } : {}),
        // Update path: an emptied box must reach the API as an explicit null,
        // since the backend applies exclude_unset and an omitted key is "leave alone".
        position: blankToNull(formData.position),
        statement: blankToNull(formData.statement),
      };

      const updated = await electionService.updateCandidate(electionId, candidateId, updateData);
      setCandidates((prev) => prev.map((c) => (c.id === candidateId ? updated : c)));
      setEditingId(null);
      setFormData(emptyCandidateForm);
      toast.success('Candidate updated');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to update candidate'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (candidateId: string, candidateName: string) => {
    if (
      !(await confirm({
        title: 'Remove candidate',
        message: `Remove ${candidateName} from this election?`,
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
      }))
    )
      return;

    try {
      setError(null);
      await electionService.deleteCandidate(electionId, candidateId);
      setCandidates((prev) => prev.filter((c) => c.id !== candidateId));
      toast.success('Candidate removed');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to remove candidate'));
    }
  };

  const handleToggleAccepted = async (candidate: Candidate) => {
    try {
      const updated = await electionService.updateCandidate(electionId, candidate.id, {
        accepted: !candidate.accepted,
      });
      setCandidates((prev) => prev.map((c) => (c.id === candidate.id ? updated : c)));
      toast.success(
        updated.accepted_on_behalf_by
          ? `Accepted on ${updated.name}'s behalf — they have been emailed`
          : updated.accepted
            ? 'Candidate accepted'
            : 'Candidate declined'
      );
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to update candidate'));
    }
  };

  const startEdit = (candidate: Candidate) => {
    setEditingId(candidate.id);
    setFormData({
      name: candidate.name,
      position: candidate.position || '',
      statement: candidate.statement || '',
      user_id: candidate.user_id || '',
      is_write_in: candidate.is_write_in,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setFormData(emptyCandidateForm);
  };

  // Group candidates by position
  const positions = election.positions || [];
  const groupedCandidates: Record<string, Candidate[]> = {};

  if (positions.length > 0) {
    for (const pos of positions) {
      groupedCandidates[pos] = candidates.filter((c) => c.position === pos);
    }
    // Candidates without a position
    const unassigned = candidates.filter((c) => !c.position || !positions.includes(c.position));
    if (unassigned.length > 0) {
      groupedCandidates['Unassigned'] = unassigned;
    }
  } else {
    groupedCandidates['Candidates'] = candidates;
  }

  if (loading) {
    return (
      <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
        <div className="text-theme-text-muted py-4 text-center">Loading candidates...</div>
      </div>
    );
  }

  const isClosed = election.status === ElectionStatus.CLOSED || election.status === ElectionStatus.CANCELLED;
  // Close Nominations freezes the slate: no acceptance can change until
  // nominations reopen (W50-38). The server refuses it either way.
  const slateFrozen = Boolean(election.nominations_closed_at) && election.status !== ElectionStatus.NOMINATIONS;
  // A write-in that exists once voting has started was typed by a voter and
  // is what their vote points at; renaming or removing it would alter the
  // ballot record. Spelling variants are consolidated with Merge Write-Ins,
  // which leaves the vote rows untouched.
  const votingStarted = election.status === ElectionStatus.OPEN || (election.total_votes ?? 0) > 0;
  // The slate is final once voting opens: members may already have voted
  // without seeing a name added now. The server refuses it too.
  const canAddCandidate =
    (election.status === ElectionStatus.DRAFT || election.status === ElectionStatus.NOMINATIONS) && !slateFrozen;
  const isReadOnlyWriteIn = (candidate: Candidate) => votingStarted && candidate.is_write_in;

  return (
    <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-theme-text-primary text-lg font-medium">Candidates ({candidates.length})</h3>
        {canAddCandidate && (
          <button
            type="button"
            onClick={() => {
              setShowAddForm(!showAddForm);
              setFormData(emptyCandidateForm);
              setMemberSearch('');
              setError(null);
            }}
            className="btn-info rounded-md text-sm"
          >
            {showAddForm ? 'Cancel' : '+ Add Candidate'}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" aria-live="assertive" className="mb-4 rounded-sm border border-red-500/30 bg-red-500/10 p-3">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        </div>
      )}

      {/* Add Candidate Form */}
      {canAddCandidate && showAddForm && (
        <div className="card-secondary mb-6 p-4">
          <h4 className="text-theme-text-primary mb-3 text-sm font-semibold">Add New Candidate</h4>
          <div className="space-y-3">
            {positions.length > 0 && (
              <div>
                <label htmlFor="candidate-position" className="text-theme-text-primary block text-sm font-medium">
                  Position
                </label>
                <select
                  id="candidate-position"
                  value={formData.position}
                  onChange={(e) => setFormData((prev) => ({ ...prev, position: e.target.value }))}
                  className={inputClass}
                >
                  <option value="">Select position...</option>
                  {positions.map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Member Search */}
            <div>
              <label htmlFor="candidate-member-search" className="text-theme-text-primary block text-sm font-medium">
                Select Member
              </label>
              <div className="relative">
                <input
                  id="candidate-member-search"
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  className={inputClass}
                  placeholder="Search members by name or membership number..."
                />
                {filteredMembers.length > 0 && (
                  <div className="popover-panel absolute z-10 mt-1 max-h-48 w-full overflow-y-auto">
                    {filteredMembers.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => selectMember(member)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-white/10"
                      >
                        <span className="text-theme-text-primary">
                          {member.first_name} {member.last_name}
                        </span>
                        {member.membership_number && (
                          <span className="text-theme-text-muted text-xs">#{member.membership_number}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {membersError && (
                <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
                  The member search is not available, so type the name below. {membersError}
                </p>
              )}
              {formData.user_id && (
                <p className="mt-1 text-xs text-green-700 dark:text-green-400">
                  Selected: {formData.name}
                  <button
                    type="button"
                    onClick={() => setFormData((prev) => ({ ...prev, name: '', user_id: '' }))}
                    className="text-theme-text-muted ml-2 hover:text-red-800 dark:hover:text-red-400"
                    aria-label="Clear selected member"
                  >
                    (clear)
                  </button>
                </p>
              )}
            </div>

            {/* Manual name entry (fallback or override) */}
            <div>
              <label htmlFor="candidate-name" className="text-theme-text-primary block text-sm font-medium">
                Name {formData.user_id ? '' : '*'}
              </label>
              <input
                id="candidate-name"
                type="text"
                value={formData.name}
                onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value, user_id: '' }))}
                className={inputClass}
                placeholder={formData.user_id ? formData.name : 'Or type a name manually'}
              />
            </div>

            <div>
              <label htmlFor="candidate-statement" className="text-theme-text-primary block text-sm font-medium">
                Statement
              </label>
              <textarea
                id="candidate-statement"
                value={formData.statement}
                onChange={(e) => setFormData((prev) => ({ ...prev, statement: e.target.value }))}
                rows={3}
                maxLength={STATEMENT_MAX_LENGTH}
                className={inputClass}
                placeholder="Candidate's statement or platform..."
              />
              <StatementHint value={formData.statement} />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="is_write_in"
                  checked={formData.is_write_in}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setFormData((prev) => ({
                      ...prev,
                      is_write_in: checked,
                      // Auto-fill name for write-in candidates if empty
                      ...(checked && !prev.name.trim() ? { name: 'Write-in Candidate' } : {}),
                      // Clear member link for write-ins
                      ...(checked ? { user_id: '' } : {}),
                    }));
                    if (checked) setMemberSearch('');
                  }}
                  className="border-theme-input-border rounded-sm text-blue-600"
                />
                <label htmlFor="is_write_in" className="text-theme-text-primary text-sm">
                  Write-in candidate
                </label>
              </div>
              <p className="text-theme-text-muted mt-1 ml-6 text-xs">
                Adds this candidate as a write-in nomination (not from the official slate).
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary rounded-md border px-3 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleAdd();
                }}
                disabled={submitting || (!formData.name.trim() && !formData.is_write_in)}
                className="btn-info rounded-md text-sm"
              >
                {submitting ? 'Adding...' : 'Add Candidate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Candidates List */}
      {candidates.length === 0 ? (
        <div className="text-theme-text-muted py-8 text-center">
          <p>No candidates yet.</p>
          {canAddCandidate && <p className="mt-1 text-sm">Select Add Candidate to add one.</p>}
        </div>
      ) : (
        <div className="space-y-6">
          {Object.entries(groupedCandidates).map(([groupName, groupCandidates]) => (
            <div key={groupName}>
              {Object.keys(groupedCandidates).length > 1 && (
                <h4 className="text-theme-text-muted mb-3 text-sm font-semibold tracking-wider uppercase">
                  {groupName} ({groupCandidates.length})
                </h4>
              )}

              <div className="space-y-2">
                {groupCandidates.map((candidate) => (
                  <div
                    key={candidate.id}
                    className={`rounded-lg border p-4 ${
                      candidate.accepted
                        ? 'border-theme-surface-border bg-theme-surface-secondary'
                        : 'border-yellow-500/30 bg-yellow-500/10'
                    }`}
                  >
                    {editingId === candidate.id ? (
                      <div className="space-y-3">
                        <input
                          type="text"
                          aria-label="Candidate name"
                          value={formData.name}
                          onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                          className="form-input shadow-xs"
                        />
                        {positions.length > 0 && (
                          <select
                            aria-label="Position"
                            value={formData.position}
                            onChange={(e) => setFormData((prev) => ({ ...prev, position: e.target.value }))}
                            className="form-input shadow-xs"
                          >
                            <option value="">Select position...</option>
                            {positions.map((pos) => (
                              <option key={pos} value={pos}>
                                {pos}
                              </option>
                            ))}
                          </select>
                        )}
                        <textarea
                          aria-label="Statement"
                          value={formData.statement}
                          onChange={(e) => setFormData((prev) => ({ ...prev, statement: e.target.value }))}
                          rows={2}
                          maxLength={STATEMENT_MAX_LENGTH}
                          className="form-input shadow-xs"
                          placeholder="Statement..."
                        />
                        <StatementHint value={formData.statement} />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleEdit(candidate.id);
                            }}
                            disabled={submitting}
                            className="btn-info rounded-sm px-3 py-1 text-sm"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary rounded-sm border px-3 py-1 text-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      // Wraps so a phone puts the actions under the name rather than
                      // squeezing the name into a column a word or two wide.
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                        <div className="min-w-48 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-theme-text-primary font-medium">{candidate.name}</span>
                            {candidate.is_write_in && (
                              <span className="bg-theme-surface text-theme-text-secondary rounded-sm px-2 py-0.5 text-xs">
                                Write-in
                              </span>
                            )}
                            {!candidate.accepted && (
                              <span className="rounded-sm bg-yellow-500/20 px-2 py-0.5 text-xs text-yellow-800 dark:text-yellow-300">
                                {slateFrozen ? 'Not accepted before nominations closed' : 'Pending'}
                              </span>
                            )}
                            {candidate.accepted && candidate.accepted_on_behalf_by && (
                              <span className="rounded-sm bg-blue-500/20 px-2 py-0.5 text-xs text-blue-700 dark:text-blue-300">
                                Accepted by manager
                              </span>
                            )}
                          </div>
                          {candidate.statement && (
                            <p className="text-theme-text-muted mt-1 line-clamp-2 text-sm">{candidate.statement}</p>
                          )}
                        </div>

                        {!isClosed && isReadOnlyWriteIn(candidate) && (
                          <span className="text-theme-text-muted text-xs">Cast by a voter — read-only</span>
                        )}
                        {!isClosed && !isReadOnlyWriteIn(candidate) && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                void handleToggleAccepted(candidate);
                              }}
                              disabled={slateFrozen}
                              title={slateFrozen ? 'Nominations have closed — the slate is final' : undefined}
                              aria-label={`${
                                candidate.accepted ? 'Accepted' : candidate.user_id ? 'Accept on behalf of' : 'Accept'
                              } ${candidate.name}`}
                              className={`rounded px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${
                                candidate.accepted
                                  ? 'bg-green-500/20 text-green-800 hover:bg-green-500/30 dark:text-green-300'
                                  : 'bg-yellow-500/20 text-yellow-800 hover:bg-yellow-500/30 dark:text-yellow-300'
                              }`}
                            >
                              {candidate.accepted
                                ? 'Accepted'
                                : candidate.user_id
                                  ? 'Accept on their behalf'
                                  : 'Accept'}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(candidate)}
                              aria-label={`Edit ${candidate.name}`}
                              className="bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover rounded-sm px-2 py-1 text-xs"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void handleDelete(candidate.id, candidate.name);
                              }}
                              aria-label={`Remove ${candidate.name}`}
                              className="rounded-sm bg-red-500/20 px-2 py-1 text-xs text-red-800 hover:bg-red-500/30 dark:text-red-300"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default CandidateManagement;
