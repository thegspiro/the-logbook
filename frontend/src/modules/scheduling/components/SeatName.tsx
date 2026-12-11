/**
 * A seat's name, for a line that capitalizes its text.
 *
 * Roster lines apply `capitalize` so a seat with no configured label still
 * reads as a name rather than a slug. Applied to a training seat it also
 * capitalized the marker, so the same seat read "Driver/Operator (Training)"
 * on a member's row and "Driver/Operator (training)" on the open seat beside
 * it. The seat's name keeps the line's casing; the marker keeps its own.
 */

import React from 'react';
import { positionLabel, trainingSeatBase } from '../utils/positionLabels';

interface SeatNameProps {
  position: string | null | undefined;
}

export const SeatName: React.FC<SeatNameProps> = ({ position }) => {
  const trainedSeat = trainingSeatBase(position);
  if (!trainedSeat) return <>{positionLabel(position)}</>;
  // One element, not a fragment: the roster's editable seat label is a flex
  // row, where a fragment's text and marker would be separate items and the
  // space between them would be dropped.
  return (
    <span>
      {positionLabel(trainedSeat)} <span className="normal-case">(training)</span>
    </span>
  );
};
