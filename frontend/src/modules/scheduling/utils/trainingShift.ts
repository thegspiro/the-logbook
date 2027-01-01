/**
 * The training choice on the new shift form: which seat is trained for, and
 * where the trainee sits. The server decides whether it fits.
 */

import type { PositionSlot, TrainingSeatRequest } from '../services/api';

/** The value that asks for a seat on the apparatus nobody else is using. */
export const SPARE_SEAT = '';

export interface TrainingShiftChoice {
  /** The seat being trained for; empty for an ordinary shift. */
  position: string;
  /** The crew seat the trainee uses, or `SPARE_SEAT`. */
  inPlaceOf: string;
}

export const ORDINARY_SHIFT: TrainingShiftChoice = { position: '', inPlaceOf: SPARE_SEAT };

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const namesOf = (slots: readonly PositionSlot[]): string[] => [...new Set(slots.map((slot) => slot.position))];

/** The crew seats a trainee may use: never the last of the one they train for. */
export const usableSeats = (slots: readonly PositionSlot[], position: string): string[] =>
  namesOf(slots).filter(
    (name) => !same(name, position) || slots.filter((slot) => same(slot.position, name)).length > 1
  );

/**
 * Where the trainee sits unless the officer says otherwise: a spare seat, or
 * else the last crew seat that is neither the officer's nor the driver's.
 */
export const defaultTraineeSeat = (slots: readonly PositionSlot[], position: string, hasSpare: boolean): string => {
  if (hasSpare) return SPARE_SEAT;
  const usable = usableSeats(slots, position).reverse();
  return usable.find((name) => !same(name, 'officer') && !same(name, 'driver')) ?? usable[0] ?? SPARE_SEAT;
};

/** How many seats a shift is over what its apparatus has, in words. */
export const seatsShortText = (seatsShort: number): string =>
  `This shift needs ${seatsShort} more ${seatsShort === 1 ? 'seat' : 'seats'} than the apparatus has, so a trainee cannot be added.`;

/** The choice as the create request carries it, or nothing on an ordinary shift. */
export const trainingSeatRequests = (choice: TrainingShiftChoice): TrainingSeatRequest[] =>
  choice.position
    ? [{ position: choice.position, ...(choice.inPlaceOf ? { in_place_of: choice.inPlaceOf } : {}) }]
    : [];
