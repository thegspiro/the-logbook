/**
 * The training seats on a shift, and the officer's controls for them.
 *
 * A training seat is beside one of the crew's — any seat the shift carries,
 * the department's own included (owner decision, 2026-12-11) — for a member
 * still in the program that leads to it (owner decision, 2026-12-10). The
 * qualified member keeps the real seat.
 *
 * Nobody rides without a seat (owner decision, 2026-12-22). A spare seat on
 * the apparatus is used first; when there is none the officer picks which crew
 * seat the trainee uses, and who comes off the shift if that seat is taken.
 * How many are spare is the server's answer (`spareSeats`). So is how many the
 * shift is short (`seatsShort`): the server then refuses every new training
 * seat, whichever crew seat is given up, so none is offered.
 *
 * Where the shift has a crew board the seats themselves are drawn there, in
 * riding order, and only the controls and trainer notes are drawn here.
 *
 * Where the department has named a trainer card for the seat, the real seat
 * is for a designated trainer, who takes over if something goes wrong (owner
 * decision, 2026-12-10) — and from the moment the training seat exists, not
 * only once a trainee is in it (owner decision, 2026-12-11). So the shift
 * says plainly when that trainer is still missing, on an open training seat
 * as on a taken one, including when an officer has put a member without the
 * designation in the seat. Which seats have the rule, and whether it is met,
 * is the server's answer (`trainer_needed`, `trainer_user_id`); nothing here
 * works it out.
 *
 * When the trainer is aboard and is not the evaluator on the trainee's
 * report, the officer is offered the switch; nothing changes until they take
 * it. The offer is made only where the server says the trainer could finish
 * that report (`trainer_can_evaluate`): a draft handed to a member who may
 * not file it, or that the department's authorship rule would give to the
 * shift's officer regardless, is a switch that only appears to work.
 *
 * Who may take a seat is the server's answer throughout. `canSignUpFor` is
 * the same eligibility lookup the crew board's buttons use, and a move or an
 * assignment the server refuses is reported in its words.
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, GraduationCap, Loader2, ShieldCheck, UserPlus } from 'lucide-react';
import type { TrainingSeat, TrainingSeatRequest } from '../../modules/scheduling/services/api';
import { positionLabel, trainingSeatBase } from '../../modules/scheduling/utils/positionLabels';
import { seatsShortText } from '../../modules/scheduling/utils/trainingShift';
import { useConfirm } from '../../contexts/ConfirmContext';
import type { Assignment } from '../../types/scheduling';

/**
 * The seats every shift is offered a training seat for, ahead of the ones its
 * own crew carries: the two a department most often trains members into.
 */
const ALWAYS_TRAINABLE_SEATS = ['driver', 'officer'] as const;

interface TrainingSeatsSectionProps {
  /** The shift's training seats, as the server lists them. */
  trainingSeats: TrainingSeat[];
  /** Active assignments holding a training seat. */
  trainees: Assignment[];
  /** Active assignments holding one of the crew's seats: who can be moved. */
  crew: Assignment[];
  /**
   * The seat names this shift's crew carries, repeats and all. Each distinct
   * one is offered a training seat, after the driver's and the officer's.
   */
  shiftSeats: string[];
  /** Seats on the apparatus nobody is using; null when it states no limit. */
  spareSeats?: number | null;
  /** Seats the shift needs beyond what the apparatus has. */
  seatsShort?: number;
  /** The crew board already draws the training seats and who is in them. */
  seatsOnBoard?: boolean;
  /** The viewer may add or remove training seats and move members into them. */
  canManageSeats: boolean;
  /** The viewer could take a seat themselves if one is theirs to take. */
  canSelfSignUp: boolean;
  canSignUpFor: (seat: string) => boolean;
  signingUp: boolean;
  onSignup: (seat: string) => void;
  /** Open the assign form on a training seat. Omitted when the viewer cannot assign. */
  onAssign?: ((seat: string) => void) | undefined;
  onSetSeats: (positions: TrainingSeatRequest[], removeAssignmentId?: string) => Promise<void>;
  onMove: (assignmentId: string, position: string) => Promise<void>;
  /**
   * Make a member the evaluator on a trainee's shift report. Omitted when the
   * viewer cannot change the assignment, and then no switch is offered.
   */
  onSetEvaluator?: ((assignmentId: string, evaluatorId: string) => Promise<void>) | undefined;
  renderAssignmentRow: (assignment: Assignment) => React.ReactNode;
}

const sameSeat = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The seats a training seat can be asked for, each once: driver and officer,
 * then the shift's own seats, then any seat a training seat already stands
 * beside — the server takes one for a seat the department defines even where
 * this shift does not carry it, and without a box it could not be taken off.
 * A training seat is never itself trained for.
 */
const trainableSeats = (shiftSeats: string[], trainingSeats: TrainingSeat[]): string[] => {
  const seats: string[] = [];
  for (const candidate of [...ALWAYS_TRAINABLE_SEATS, ...shiftSeats, ...trainingSeats.map((seat) => seat.position)]) {
    const name = candidate.trim();
    if (!name || trainingSeatBase(name) !== null) continue;
    if (!seats.some((seat) => sameSeat(seat, name))) seats.push(name);
  }
  return seats;
};

export const TrainingSeatsSection: React.FC<TrainingSeatsSectionProps> = ({
  trainingSeats,
  trainees,
  crew,
  shiftSeats,
  spareSeats = null,
  seatsShort = 0,
  seatsOnBoard = false,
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
  const givenUpId = useId();
  const leaverId = useId();
  const { confirm } = useConfirm();
  const [saving, setSaving] = useState(false);
  const [moveMember, setMoveMember] = useState('');
  const [moveSeat, setMoveSeat] = useState<string>(ALWAYS_TRAINABLE_SEATS[0]);

  // The training seat being added to a full apparatus, while the officer
  // chooses where the trainee sits.
  const [adding, setAdding] = useState<string | null>(null);
  const [givenUp, setGivenUp] = useState('');
  const [leaver, setLeaver] = useState('');

  if (trainingSeats.length === 0 && !canManageSeats) return null;

  // Each seat is paired with one trainee holding its token, so two driver
  // training seats show two different members rather than the first one twice.
  const unplaced = [...trainees];
  const rows = trainingSeats.map((seat) => {
    const index = unplaced.findIndex((a) => sameSeat(a.position, seat.seat));
    const occupant = index >= 0 ? unplaced.splice(index, 1)[0] : undefined;
    return { seat, occupant };
  });

  const offeredSeats = trainableSeats(shiftSeats, trainingSeats);

  const hasSeatFor = (position: string) => trainingSeats.some((seat) => sameSeat(seat.position, position));
  const cannotAdd = seatsShort > 0;
  // A move adds a training seat unless one is free, so on a shift that is
  // short of seats only a free one can be moved into.
  const moveSeats = cannotAdd
    ? offeredSeats.filter((name) => rows.some(({ seat, occupant }) => !occupant && sameSeat(seat.position, name)))
    : offeredSeats;
  const moveTo = moveSeats.includes(moveSeat) ? moveSeat : (moveSeats[0] ?? '');
  const occupiedFor = (position: string) =>
    rows.some(({ seat, occupant }) => occupant && sameSeat(seat.position, position));

  // The crew seats still the crew's: the shift's own, less those trainees use.
  const crewSeats = [...shiftSeats];
  for (const { in_place_of: used } of trainingSeats) {
    const index = used ? crewSeats.findIndex((name) => sameSeat(name, used)) : -1;
    if (index !== -1) crewSeats.splice(index, 1);
  }
  const seatsNamed = (name: string) => crewSeats.filter((seat) => sameSeat(seat, name)).length;
  // The qualified member needs the seat being trained for, so its last one is
  // never offered.
  const givenUpChoices = adding
    ? [...new Set(crewSeats)].filter((name) => !sameSeat(name, adding) || seatsNamed(name) > 1)
    : [];
  const holders = crew.filter((member) => sameSeat(member.position, givenUp));
  const seatIsTaken = givenUp !== '' && holders.length >= seatsNamed(givenUp);

  const saveSeats = async (positions: TrainingSeatRequest[], removeAssignmentId?: string) => {
    setSaving(true);
    try {
      if (removeAssignmentId) await onSetSeats(positions, removeAssignmentId);
      else await onSetSeats(positions);
    } finally {
      setSaving(false);
    }
  };

  const asRequest = (seat: TrainingSeat): TrainingSeatRequest => ({
    position: seat.position,
    ...(seat.in_place_of ? { in_place_of: seat.in_place_of } : {}),
  });

  const toggleSeat = async (position: string, wanted: boolean) => {
    const kept = trainingSeats.filter((seat) => !sameSeat(seat.position, position)).map(asRequest);
    if (wanted && spareSeats === 0 && shiftSeats.length > 0) {
      setAdding(position);
      setGivenUp('');
      setLeaver('');
      return;
    }
    setAdding(null);
    await saveSeats(wanted ? [...kept, { position }] : kept);
  };

  const submitGivenUp = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adding || !givenUp || saving) return;
    const leaving = seatIsTaken ? holders.find((member) => member.id === leaver) : undefined;
    if (seatIsTaken && !leaving) return;
    if (leaving) {
      const name = leaving.user_name || 'this member';
      const agreed = await confirm({
        title: `Take ${name} off this shift?`,
        message: `${name} gives up the ${positionLabel(givenUp)} seat so a trainee can ride in it. They come off the shift and are notified.`,
        confirmLabel: 'Take them off',
        cancelLabel: 'Keep them on',
      });
      if (!agreed) return;
    }
    await saveSeats([...trainingSeats.map(asRequest), { position: adding, in_place_of: givenUp }], leaving?.id);
    setAdding(null);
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
    if (!moveMember || !moveTo || saving) return;
    setSaving(true);
    try {
      await onMove(moveMember, moveTo);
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
        For a member still in the training program for the seat, who rides beside the qualified member. The trainee uses
        a spare seat, or one of the crew&rsquo;s when there is none, and counts toward the crew only if they are cleared
        for that crew seat. Where the department has named a trainer card for the seat, the real seat is for a
        designated trainer from the moment the training seat is added.
      </p>

      {canManageSeats && cannotAdd && (
        <div className="alert-warning text-theme-text-primary mb-3 flex items-start gap-2 text-sm" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0">
            {seatsShortText(seatsShort)}{' '}
            {shiftSeats.length > 0
              ? 'Edit the shift to take off a crew seat'
              : 'Edit the shift to lower the minimum staffing'}
            , or correct the number of seats on the apparatus&rsquo;s record: its Seating Capacity, or its crew
            positions when none is entered.
          </p>
        </div>
      )}

      {canManageSeats && (
        <fieldset className="mb-3" disabled={saving}>
          <legend className="text-theme-text-secondary mb-1 text-sm font-medium">Make this a training shift</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {offeredSeats.map((position) => {
              const occupied = occupiedFor(position);
              return (
                <label
                  key={position}
                  className="text-theme-text-primary touch:min-h-11 flex cursor-pointer items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={hasSeatFor(position) || (adding === position && !cannotAdd)}
                    disabled={occupied || (cannotAdd && !hasSeatFor(position))}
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

      {canManageSeats && adding && !cannotAdd && (
        <form
          className="card-secondary mb-3 space-y-3 p-3"
          aria-label={`Seat for the ${positionLabel(adding)} trainee`}
          onSubmit={(event) => {
            void submitGivenUp(event);
          }}
        >
          <p className="text-theme-text-secondary text-sm">
            This apparatus has no spare seat. Choose which crew seat the trainee uses.
          </p>
          <div>
            <label htmlFor={givenUpId} className="form-label-sm">
              The trainee uses
            </label>
            <select
              id={givenUpId}
              className="form-input px-3 text-sm"
              value={givenUp}
              onChange={(e) => {
                setGivenUp(e.target.value);
                setLeaver('');
              }}
            >
              <option value="">Choose a seat…</option>
              {givenUpChoices.map((name) => (
                <option key={name} value={name}>
                  {positionLabel(name)}
                </option>
              ))}
            </select>
          </div>
          {seatIsTaken && (
            <div>
              <label htmlFor={leaverId} className="form-label-sm">
                That seat is taken. Who comes off the shift?
              </label>
              <select
                id={leaverId}
                className="form-input px-3 text-sm"
                value={leaver}
                onChange={(e) => setLeaver(e.target.value)}
              >
                <option value="">Choose a member…</option>
                {holders.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.user_name || 'Unknown'}
                  </option>
                ))}
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                If the trainee is already on this shift, cancel and use the Move form below: they keep the seat they are
                in.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={saving || !givenUp || (seatIsTaken && !leaver)}
            >
              Add the training seat
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={saving} onClick={() => setAdding(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map(({ seat, occupant }, index) => {
            // The trainer is the real seat's, so two training seats beside one
            // seat share one answer. An open seat repeats it only when it is
            // the first row for that seat; a trainee's row always carries it.
            const firstForSeat = rows.findIndex((row) => sameSeat(row.seat.position, seat.position)) === index;
            const showTrainer = Boolean(occupant) || firstForSeat;
            return (
              <div key={occupant ? occupant.id : `${seat.seat}-${index}`} className="space-y-1">
                {seatsOnBoard ? null : occupant ? (
                  renderAssignmentRow(occupant)
                ) : (
                  <div className="border-theme-surface-border bg-theme-surface-hover/10 flex items-center justify-between gap-2 rounded-lg border border-dashed p-2.5 sm:p-3">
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
                )}
                {showTrainer && seat.trainer_needed && (
                  <p
                    role="status"
                    className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="font-semibold">{positionLabel(seat.position)} trainer needed.</span>{' '}
                      {occupant
                        ? `No designated trainer is in the seat beside ${occupant.user_name || 'this trainee'}.`
                        : `No designated trainer is in the ${positionLabel(seat.position)} seat.`}
                    </span>
                  </p>
                )}
                {showTrainer && seat.trainer_user_id && (
                  <div className="text-theme-text-secondary flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 text-xs">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        {positionLabel(seat.position)} trainer: {seat.trainer_name || 'Unknown'}
                      </span>
                    </span>
                    {/* The evaluator switch is about a trainee's report, so an
                        open seat has nothing to offer it for. */}
                    {occupant &&
                      canManageSeats &&
                      onSetEvaluator &&
                      occupant.training_evaluator_id !== seat.trainer_user_id &&
                      !seat.trainer_can_evaluate && (
                        <span className="text-theme-text-muted">
                          {seat.trainer_name || 'The trainer'} cannot file trainee reports here, so the report stays
                          with its current evaluator.
                        </span>
                      )}
                    {occupant &&
                      canManageSeats &&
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
            );
          })}
        </div>
      )}

      {canManageSeats && crew.length > 0 && moveSeats.length > 0 && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            void submitMove(event);
          }}
        >
          {/* A line of its own on a phone: sharing one with the seat picker
              and Move squeezed it until "Choose a member…" read "Cho". */}
          <div data-testid="training-move-member-field" className="min-w-0 flex-1 basis-full sm:basis-0">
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
              value={moveTo}
              onChange={(e) => setMoveSeat(e.target.value)}
            >
              {moveSeats.map((position) => (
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
            If this shift has no free training seat for it, one is added. On a full apparatus the member stays in the
            seat they ride in now; otherwise that seat opens for someone else. The member must be enrolled in the
            program for that seat.
          </p>
        </form>
      )}
    </section>
  );
};
