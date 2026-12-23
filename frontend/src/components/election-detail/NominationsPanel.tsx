import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { electionService, userService } from '../../services/api';
import type { Candidate, Election } from '../../types/election';
import type { User } from '../../types/user';
import { ElectionStatus, UserStatus } from '../../constants/enums';
import { getErrorMessage } from '../../utils/errorHandling';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDateTime } from '../../utils/dateFormatting';

interface NominationsPanelProps {
  electionId: string;
  election: Election;
  currentUserId: string | null;
  nominationsOpen: boolean;
}

/**
 * Member-facing nomination phase panel: nominate a member (or yourself)
 * for a position, see all nominations with their acceptance state, and
 * accept or decline your own pending nominations, or decline one already
 * accepted while nominations are open.
 */
const NominationsPanel: React.FC<NominationsPanelProps> = ({
  electionId,
  election,
  currentUserId,
  nominationsOpen,
}) => {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed load must not read as an empty slate under a nominee list that
  // holds only "Myself" (ELEC2-46).
  const [loadError, setLoadError] = useState<string | null>(null);
  // Loaded separately: the member directory needs a grant the nomination
  // routes do not, so its failure only limits whom a member can nominate.
  const [membersError, setMembersError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const positionRef = useRef<HTMLSelectElement>(null);
  const [position, setPosition] = useState('');
  const [nomineeId, setNomineeId] = useState('');
  const [statement, setStatement] = useState('');
  const { confirm } = useConfirm();
  const tz = useTimezone();

  const positions = election.positions ?? [];
  // Closing nominations freezes the slate, and the server then refuses every
  // answer, so the buttons go with it (respond_to_nomination).
  const canRespond = nominationsOpen || (election.status === ElectionStatus.DRAFT && !election.nominations_closed_at);

  const fetchData = useCallback(async () => {
    try {
      // No setLoading(true) here: the placeholder below replaces the form,
      // and the refetch after a nomination would unmount the select focus
      // was just moved to (W50-73). The initial state is loading.
      const [candidateResult, memberResult] = await Promise.allSettled([
        electionService.getCandidates(electionId),
        userService.getUsers(),
      ]);
      if (candidateResult.status === 'fulfilled') {
        setCandidates(candidateResult.value);
        setLoadError(null);
      } else {
        setLoadError(getErrorMessage(candidateResult.reason, 'Failed to load nominations'));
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
  }, [electionId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleNominate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!position) return;
    try {
      setSubmitting(true);
      const created = await electionService.createNomination(electionId, {
        position,
        // '' = self-nomination; omit the field entirely (Pitfall #1: || not ??)
        nominee_user_id: nomineeId || undefined,
        statement: statement.trim() || undefined,
      });
      // The server accepts a self-nomination implicitly (there is nobody to
      // ask), so "submitted" understated what just happened; a third-party
      // nomination stays pending until the nominee answers. Read the
      // server's verdict rather than assuming it from the form.
      toast.success(
        created.accepted
          ? `You are now a candidate for ${position}`
          : `${created.name} has been nominated for ${position} and will be asked to accept`
      );
      setPosition('');
      setNomineeId('');
      setStatement('');
      // Clearing the position disables the Nominate button, which drops focus
      // to <body>; the next Tab then lands on the layout's skip link, which
      // pops in as a floating box over the page (W50-73). Keep focus on the
      // form instead.
      positionRef.current?.focus();
      await fetchData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to submit nomination'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRespond = async (candidate: Candidate, accept: boolean) => {
    try {
      if (accept) {
        await electionService.acceptNomination(electionId, candidate.id);
        toast.success('Nomination accepted');
      } else {
        // Declining deletes the candidate row for everyone, and the nominator
        // would have to nominate again to undo it — not a one-tap decision.
        const ok = await confirm({
          title: 'Decline this nomination?',
          message: `Your nomination for ${candidate.position ?? 'this position'} will be removed from the election. Whoever nominated you would have to nominate you again.`,
          confirmLabel: 'Decline nomination',
          cancelLabel: 'Keep it',
          variant: 'warning',
        });
        if (!ok) return;
        await electionService.declineNomination(electionId, candidate.id);
        toast.success('Nomination declined');
      }
      await fetchData();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update nomination'));
    }
  };

  if (loading) {
    return <p className="text-theme-text-muted text-sm">Loading nominations…</p>;
  }

  if (loadError) {
    return (
      <div className="alert-danger flex flex-wrap items-center gap-2" role="alert">
        <p className="text-theme-alert-danger-text flex-1 text-sm">
          We couldn&apos;t load the nominations. {loadError}
        </p>
        <button type="button" onClick={() => void fetchData()} className="btn-secondary btn-sm">
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {nominationsOpen && (
        <form
          onSubmit={(e) => {
            void handleNominate(e);
          }}
          className="card space-y-3 p-4"
        >
          <h4 className="text-theme-text-primary text-sm font-semibold">Submit a Nomination</h4>
          <p className="text-theme-text-muted text-xs" data-testid="nominations-close">
            {election.nomination_deadline
              ? `Nominations close ${formatDateTime(election.nomination_deadline, tz)}.`
              : 'Nominations stay open until an officer closes them.'}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nomination-position" className="form-label">
                Position <span aria-hidden="true">*</span>
              </label>
              <select
                id="nomination-position"
                ref={positionRef}
                required
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                className="form-input"
              >
                <option value="">Select position…</option>
                {positions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="nomination-nominee" className="form-label">
                Nominee
              </label>
              <select
                id="nomination-nominee"
                value={nomineeId}
                onChange={(e) => setNomineeId(e.target.value)}
                className="form-input"
              >
                <option value="">Myself</option>
                {members
                  .filter((m) => m.id !== currentUserId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name || `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim()}
                    </option>
                  ))}
              </select>
              {membersError && (
                <div className="alert-danger mt-2 flex flex-wrap items-center gap-2" role="alert">
                  <p className="text-theme-alert-danger-text flex-1 text-xs">
                    We couldn&apos;t load the member list, so you can only nominate yourself. {membersError}
                  </p>
                  <button type="button" onClick={() => void fetchData()} className="btn-secondary btn-sm">
                    Try again
                  </button>
                </div>
              )}
            </div>
          </div>
          <div>
            <label htmlFor="nomination-statement" className="form-label">
              Statement <span className="text-theme-text-muted text-xs">(optional)</span>
            </label>
            <textarea
              id="nomination-statement"
              value={statement}
              onChange={(e) => setStatement(e.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="Why this member is a good fit for the position"
              className="form-input"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !position}
              className="btn-primary rounded-md disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Nominate'}
            </button>
          </div>
        </form>
      )}

      <div>
        <h4 className="text-theme-text-primary mb-2 text-sm font-semibold">Nominations</h4>
        {candidates.length === 0 ? (
          <p className="text-theme-text-muted text-sm">No nominations yet.</p>
        ) : (
          <ul className="divide-theme-surface-border divide-y">
            {candidates.map((c) => (
              // The actions wrap under the text when the row cannot hold both: on
              // a phone, a badge and two buttons kept beside the name left it a
              // column a few words wide.
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div className="min-w-48 flex-1">
                  <p className="text-theme-text-primary text-sm">
                    {c.name}
                    {c.position && <span className="text-theme-text-muted"> — {c.position}</span>}
                  </p>
                  {c.statement && <p className="text-theme-text-muted mt-0.5 text-xs">{c.statement}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {c.accepted ? (
                    <span className="badge bg-green-500/10 text-green-800 dark:text-green-300">Accepted</span>
                  ) : (
                    <span className="badge bg-amber-500/10 text-amber-800 dark:text-amber-300">Pending</span>
                  )}
                  {currentUserId && c.user_id === currentUserId && canRespond && (!c.accepted || nominationsOpen) && (
                    <>
                      {!c.accepted && (
                        <button
                          type="button"
                          onClick={() => {
                            void handleRespond(c, true);
                          }}
                          className="btn-success rounded-md px-3 py-1.5 text-xs"
                        >
                          Accept
                        </button>
                      )}
                      {/* Also on an accepted nomination, while nominations are
                          open: the email sent after "Accept on their behalf"
                          tells the nominee to decline here, and a
                          self-nomination is accepted the moment it is made. */}
                      <button
                        type="button"
                        onClick={() => {
                          void handleRespond(c, false);
                        }}
                        className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-md border px-3 py-1.5 text-xs"
                      >
                        Decline
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default NominationsPanel;
