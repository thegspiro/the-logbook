/**
 * Building a shift as a training shift from the start.
 *
 * The officer names the seat being trained for and, when the apparatus has no
 * spare seat, the crew seat the trainee uses. What is listed underneath is the
 * crew the shift will have, in riding order: Officer, Driver Trainer, Driving
 * Candidate, then a Firefighter on an engine or an EMT on an ambulance (owner
 * decision, 2026-12-22).
 */

import React, { useId } from 'react';
import { GraduationCap } from 'lucide-react';
import type { PositionSlot } from '../../modules/scheduling/services/api';
import { positionLabel, shiftSeatLabel } from '../../modules/scheduling/utils/positionLabels';
import { seatLayout } from '../../modules/scheduling/utils/shiftBoard';
import {
  SPARE_SEAT,
  defaultTraineeSeat,
  namesOf,
  seatsShortText,
  usableSeats,
  type TrainingShiftChoice,
} from '../../modules/scheduling/utils/trainingShift';

interface TrainingShiftFieldsProps {
  /** The crew seats the shift will be created with. */
  slots: readonly PositionSlot[];
  /** The apparatus has a seat beyond the crew's, or states no limit. */
  hasSpare: boolean;
  /** Crew seats the shift would have beyond what the apparatus seats. */
  seatsShort?: number;
  /** An apparatus is chosen, so an empty `slots` means it names no seats. */
  apparatusChosen: boolean;
  value: TrainingShiftChoice;
  onChange: (value: TrainingShiftChoice) => void;
}

export const TrainingShiftFields: React.FC<TrainingShiftFieldsProps> = ({
  slots,
  hasSpare,
  seatsShort = 0,
  apparatusChosen,
  value,
  onChange,
}) => {
  const positionId = useId();
  const seatId = useId();
  if (slots.length === 0) {
    return apparatusChosen ? (
      <p className="text-theme-text-muted text-xs">
        This apparatus lists no crew positions. To make this a training shift, create it, then add a training seat from
        its details.
      </p>
    ) : null;
  }

  // Every choice of seat would be refused, so none is offered.
  if (seatsShort > 0) {
    return (
      <p className="text-theme-text-muted text-xs">
        {seatsShortText(seatsShort)} Choose a template or apparatus whose crew fits, or correct the number of seats on
        the apparatus&rsquo;s record: its Seating Capacity, or its crew positions when none is entered.
      </p>
    );
  }

  const layout = value.position
    ? seatLayout(slots, [
        {
          position: value.position,
          seat: `training:${value.position}`,
          in_place_of: value.inPlaceOf || null,
        },
      ])
    : [];

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={positionId} className="form-label inline-flex items-center gap-1.5">
          <GraduationCap className="h-4 w-4" aria-hidden="true" /> Training shift
        </label>
        <select
          id={positionId}
          className="form-input"
          value={value.position}
          onChange={(e) => {
            const position = e.target.value;
            onChange({ position, inPlaceOf: position ? defaultTraineeSeat(slots, position, hasSpare) : SPARE_SEAT });
          }}
        >
          <option value="">No, an ordinary shift</option>
          {namesOf(slots).map((name) => (
            <option key={name} value={name}>
              Yes, with a seat for: {positionLabel(`training:${name}`)}
            </option>
          ))}
        </select>
      </div>
      {value.position && (
        <>
          <div>
            <label htmlFor={seatId} className="form-label">
              The trainee uses
            </label>
            <select
              id={seatId}
              className="form-input"
              value={value.inPlaceOf}
              onChange={(e) => onChange({ ...value, inPlaceOf: e.target.value })}
            >
              {hasSpare && <option value={SPARE_SEAT}>A spare seat</option>}
              {usableSeats(slots, value.position).map((name) => (
                <option key={name} value={name}>
                  The {positionLabel(name)} seat
                </option>
              ))}
            </select>
          </div>
          <div className="card-secondary p-2.5">
            <p className="text-theme-text-secondary mb-1 text-xs font-medium">Seats on this shift</p>
            <ol className="text-theme-text-primary list-inside list-decimal text-sm" aria-label="Seats on this shift">
              {layout.map((seat, index) => (
                <li key={index}>{shiftSeatLabel(seat)}</li>
              ))}
            </ol>
            <p className="text-theme-text-muted mt-1.5 text-xs">
              Only members enrolled in the program for that seat can take the candidate&rsquo;s seat.
            </p>
          </div>
        </>
      )}
    </div>
  );
};
