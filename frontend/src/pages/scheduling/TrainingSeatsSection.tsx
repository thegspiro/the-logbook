/**
 * The training seats on a shift, and the officer's controls for them.
 *
 * A training seat is an extra seat beside one of the crew's — the driver's or
 * the officer's — for a member still in the program that leads to it (owner
 * decision, 2026-12-10). The qualified member keeps the real seat, so these
 * are drawn apart from the crew board on purpose: a trainee listed among the
 * crew reads as the seat being covered, which it is not.
 *
 * A trainee on the driver's or the officer's training seat rides with a
 * designated trainer in the real seat, who takes over if something goes
 * wrong (owner decision, 2026-12-10). A trainee may be seated first, so the
 * shift says plainly when that trainer is still missing — including when
 * an officer has put a member without the designation in the seat. When the
 * trainer is aboard and is not the evaluator on the trainee's report, the
 * officer is offered the switch; nothing changes until they take it. The
 * offer is made only where the server says the trainer could finish that
 * report (`trainer_can_evaluate`): a draft handed to a member who may not
 * file it, or that the department's authorship rule would give to the
 * shift's officer regardless, is a switch that only appears to work.
 *
 * Who may take a seat is the server's answer throughout. `canSignUpFor` is
 * the same eligibility lookup the crew board's buttons use, and a move or an
 * assignment the server refuses is reported in its words.
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, GraduationCap, Loader2, ShieldCheck, UserPlus } from 'lucide-react';
import type { TrainingSeat } from '../../modules/scheduling/services/api';
import { positionLabel } from '../../modules/scheduling/utils/positionLabels';
import type { Assignment } from '../../types/scheduling';

/**
 * The seats an officer is offered a training seat for. The server accepts any
 * seat the shift or the department defines; these are the two the department
 * trains members into on shift.
 */
const TRAINABLE_SEATS = ['driver', 'officer'] as const;

interface TrainingSeatsSectionProps {
  /** The shift's training seats, as the server lists them. */
  trainingSeats: TrainingSeat[];
  /** Active assignments holding a training seat. */
  trainees: Assignment[];
  /** Active assignments holding one of the crew's seats: who can be moved. */
  crew: Assignment[];
  /** The viewer may add or remove training seats and move members into them. */
  canManageSeats: boolean;
  /** The viewer could take a seat themselves if one is theirs to take. */
  canSelfSignUp: boolean;
  canSignUpFor: (seat: string) => boolean;
  signingUp: boolean;
  onSignup: (seat: string) => void;
  /** Open the assign form on a training seat. Omitted when the viewer cannot assign. */
  onAssign?: ((seat: string) => void) | undefined;
  onSetSeats: (positions: string[]) => Promise<void>;
  onMove: (assignmentId: string, position: string) => Promise<void>;
  /**
   * Make a member the evaluator on a trainee's shift report. Omitted when the
   * viewer cannot change the assignment, and then no switch is offered.
   */
  onSetEvaluator?: ((assignmentId: string, evaluatorId: string) => Promise<void>) | undefined;
  renderAssignmentRow: (assignment: Assignment) => React.ReactNode;
}

const sameSeat = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export const TrainingSeatsSection: React.FC<TrainingSeatsSectionProps> = ({
  trainingSeats,
  trainees,
  crew,
  canManageSeats,
  canSelfSignUp,
  canSignUpFor,
  signingUp,
  onSignup,
  onAssign,
  onSetSeats,
  onMove,
  onSetEvaluator,
  renderAssignmentRow,
}) => {
  const headingId = useId();
  const memberId = useId();
  const seatId = useId();
  const [saving, setSaving] = useState(false);
  const [moveMember, setMoveMember] = useState('');
  const [moveSeat, setMoveSeat] = useState<string>(TRAINABLE_SEATS[0]);

  if (trainingSeats.length === 0 && !canManageSeats) return null;

  // Each seat is paired with one trainee holding its token, so two driver
  // training seats show two different members rather than the first one twice.
  const unplaced = [...trainees];
  const rows = trainingSeats.map((seat) => {
    const index = unplaced.findIndex((a) => sameSeat(a.position, seat.seat));
    const occupant = index >= 0 ? unplaced.splice(index, 1)[0] : undefined;
    return { seat, occupant };
  });

  const hasSeatFor = (position: string) => trainingSeats.some((seat) => sameSeat(seat.position, position));
  const occupiedFor = (position: string) =>
    rows.some(({ seat, occupant }) => occupant && sameSeat(seat.position, position));

  const toggleSeat = async (position: string, wanted: boolean) => {
    const kept = trainingSeats.map((seat) => seat.position).filter((name) => !sameSeat(name, position));
    setSaving(true);
    try {
      await onSetSeats(wanted ? [...kept, position] : kept);
    } finally {
      setSaving(false);
    }
  };

  const makeEvaluator = async (assignmentId: string, evaluatorId: string) => {
    if (!onSetEvaluator || saving) return;
    setSaving(true);
    try {
      await onSetEvaluator(assignmentId, evaluatorId);
    } finally {
      setSaving(false);
    }
  };

  const submitMove = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!moveMember || saving) return;
    setSaving(true);
    try {
      await onMove(moveMember, moveSeat);
      setMoveMember('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby={headingId}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
          <GraduationCap className="h-4 w-4" aria-hidden="true" /> Training seats
        </h3>
        {saving && (
          <span role="status" className="text-theme-text-muted flex items-center gap-1 text-xs">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving
          </span>
        )}
      </div>
      <p className="text-theme-text-muted mb-3 text-xs">
        An extra seat beside the driver&rsquo;s or the officer&rsquo;s, for a member still in that training program. The
        qualified member keeps the real seat, and a trainee is not counted toward the crew. A driver or officer trainee
        rides with a designated trainer in the real seat.
      </p>

      {canManageSeats && (
        <fieldset className="mb-3" disabled={saving}>
          <legend className="text-theme-text-secondary mb-1 text-sm font-medium">Make this a training shift</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {TRAINABLE_SEATS.map((position) => {
              const occupied = occupiedFor(position);
              return (
                <label
                  key={position}
                  className="text-theme-text-primary touch:min-h-11 flex cursor-pointer items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={hasSeatFor(position)}
                    disabled={occupied}
                    onChange={(e) => {
                      void toggleSeat(position, e.target.checked);
                    }}
                  />
                  {positionLabel(position)} training seat
                  {occupied && <span className="text-theme-text-muted text-xs">(in use)</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map(({ seat, occupant }, index) =>
            occupant ? (
              <div key={occupant.id} className="space-y-1">
                {renderAssignmentRow(occupant)}
                {seat.trainer_needed && (
                  <p
                    role="status"
                    className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      <span className="font-semibold">{positionLabel(seat.position)} trainer needed.</span>{' '}
                      {occupant.user_name || 'This trainee'} has no designated {positionLabel(seat.position)} trainer in
                      the {positionLabel(seat.position)} seat.
                    </span>
                  </p>
                )}
                {seat.trainer_user_id && (
                  <div className="text-theme-text-secondary flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 text-xs">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        {positionLabel(seat.position)} trainer: {seat.trainer_name || 'Unknown'}
                      </span>
                    </span>
                    {canManageSeats &&
                      onSetEvaluator &&
                      occupant.training_evaluator_id !== seat.trainer_user_id &&
                      !seat.trainer_can_evaluate && (
                        <span className="text-theme-text-muted">
                          {seat.trainer_name || 'The trainer'} cannot file trainee reports here, so the report stays
                          with its current evaluator.
                        </span>
                      )}
                    {canManageSeats &&
                      onSetEvaluator &&
                      seat.trainer_can_evaluate &&
                      occupant.training_evaluator_id !== seat.trainer_user_id && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={saving}
                          onClick={() => {
                            void makeEvaluator(occupant.id, seat.trainer_user_id as string);
                          }}
                        >
                          Make {seat.trainer_name || 'the trainer'} the evaluator for{' '}
                          {occupant.user_name || 'this trainee'}&rsquo;s report
                        </button>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div
                key={`${seat.seat}-${index}`}
                className="border-theme-surface-border bg-theme-surface-hover/10 flex items-center justify-between gap-2 rounded-lg border border-dashed p-2.5 sm:p-3"
              >
                <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                  <div className="border-theme-surface-border flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-dashed">
                    <UserPlus className="text-theme-text-muted h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-theme-text-muted text-sm">{positionLabel(seat.seat)}</p>
                    <p className="text-theme-text-muted text-xs">Open to members in the program</p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1 sm:gap-2">
                  {canSelfSignUp && canSignUpFor(seat.seat) && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={signingUp}
                      aria-label={`Sign myself up as ${positionLabel(seat.seat)}`}
                      onClick={() => onSignup(seat.seat)}
                    >
                      Sign up
                    </button>
                  )}
                  {canManageSeats && onAssign && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      aria-label={`Assign someone as ${positionLabel(seat.seat)}`}
                      onClick={() => onAssign(seat.seat)}
                    >
                      Assign
                    </button>
                  )}
                </div>
              </div>
            )
          )}
        </div>
      )}

      {canManageSeats && crew.length > 0 && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            void submitMove(event);
          }}
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={memberId} className="form-label-sm">
              Move a crew member into a training seat
            </label>
            <select
              id={memberId}
              className="form-input px-3 text-sm"
              value={moveMember}
              onChange={(e) => setMoveMember(e.target.value)}
            >
              <option value="">Choose a member…</option>
              {crew.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.user_name || 'Unknown'} — {positionLabel(assignment.position)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={seatId} className="form-label-sm">
              Training seat
            </label>
            <select
              id={seatId}
              className="form-input px-3 text-sm"
              value={moveSeat}
              onChange={(e) => setMoveSeat(e.target.value)}
            >
              {TRAINABLE_SEATS.map((position) => (
                <option key={position} value={position}>
                  {positionLabel(position)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-secondary btn-sm" disabled={!moveMember || saving}>
            Move
          </button>
          <p className="text-theme-text-muted basis-full text-xs">
            The seat they hold now opens for someone else. If this shift has no free training seat for it, one is added.
            The member must be enrolled in the program for that seat.
          </p>
        </form>
      )}
    </section>
  );
};
