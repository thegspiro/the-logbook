/**
 * How a crew seat is named on screen.
 *
 * The seat *token* and the seat *label* are two different things and always
 * have been. Tokens are canonical, lowercase and settled by the backend
 * (`app/utils/positions.py`) because they are what the signup API grants
 * against: the EMT seat is stored as `ems` everywhere, and `EMT`/`EMS` are
 * aliases of it that nothing grants. The label is what a firefighter reads,
 * and for that seat the department's word is "EMT".
 *
 * Screens that printed the token instead disagreed with the screen that
 * created it: a template built with two EMT seats listed them as "EMS" on the
 * board, which reads as a different seat rather than as the same one spelled
 * two ways. So the mapping lives here, once, and every screen that shows a
 * seat name goes through it — there is no second copy to drift.
 */

import { POSITION_LABELS } from '../../../constants/enums';
import type { PositionOption } from '../types/shiftSettings';
import { ensureShiftSettingsLoaded, getCachedShiftSettings } from '../services/shiftSettingsApi';

/**
 * The built-in seats a rank may confer eligibility for.
 *
 * Derived from `POSITION_LABELS` rather than typed out again, so a seat added
 * to the vocabulary appears here without a second edit — `CANONICAL_POSITIONS`
 * in `backend/app/utils/positions.py` is the authority and
 * `tests/test_position_slots.py` holds the two in step.
 *
 * `paramedic` is withheld; see `rankEligibleSeatOptions` below for why.
 */
export const RANK_ELIGIBLE_BUILTIN_SEATS: string[] = Object.keys(POSITION_LABELS).filter(
  (seat) => seat !== 'paramedic'
);

/**
 * Spellings that mean a built-in seat but are not its token. Mirrors
 * `_POSITION_ALIASES` in `backend/app/utils/positions.py` — rows written
 * before the backend settled on one spelling still hold these.
 */
const POSITION_ALIASES: Record<string, string> = {
  emt: 'ems',
};

/**
 * The prefix of a training seat's token. Mirrors `TRAINING_SEAT_PREFIX` in
 * `backend/app/utils/positions.py`. Read here only to *label* a seat a
 * response already named — a screen never builds a token from it; the shift's
 * `training_positions` carries each seat's token for that.
 */
const TRAINING_SEAT_PREFIX = 'training:';

/** The seat a training-seat token trains for, or null for any other seat. */
export const trainingSeatBase = (position: string | null | undefined): string | null => {
  const token = (position ?? '').trim();
  if (!token.toLowerCase().startsWith(TRAINING_SEAT_PREFIX)) return null;
  return token.slice(TRAINING_SEAT_PREFIX.length).trim() || null;
};

/**
 * The display name for one seat token.
 *
 * A seat the department defined itself carries an admin-chosen label, and the
 * position-configuration screen is the only place that knows it — so it is
 * resolved from the same `customPositions` the template form's dropdown is
 * built from, rather than from a second list here. An unknown token is
 * returned readable rather than blank: settings may not have landed yet, and
 * a nameless seat on a roster is worse than a slug.
 */
export const positionLabel = (position: string | null | undefined): string => {
  const token = (position ?? '').trim();
  if (!token) return '';

  // The department's words for the pair (owner decision, 2026-12-22): a
  // Driving Candidate beside a Driver Trainer. Mirrors `position_label` in
  // `backend/app/utils/positions.py`.
  const trainedSeat = trainingSeatBase(token);
  if (trainedSeat) {
    return trainedSeat.toLowerCase() === 'driver' ? 'Driving Candidate' : `${positionLabel(trainedSeat)} Candidate`;
  }

  // Sync read of a cache a background load fills, as getPositionOptions does
  // for the same list. The kick is single-flight per organization, so a board
  // full of seats makes one request at most and none once it has landed.
  void ensureShiftSettingsLoaded();
  const custom = getCachedShiftSettings().customPositions.find((p) => p.value === token);
  if (custom) return custom.label;

  const folded = token.toLowerCase();
  const canonical = POSITION_ALIASES[folded] ?? folded;
  return POSITION_LABELS[canonical] ?? token.replace(/_/g, ' ');
};

/**
 * A seat's name on one shift: the seat a trainee rides beside is the
 * trainer's, so it reads "Driver Trainer" there and "Driver/Operator" on every
 * other shift.
 */
export const shiftSeatLabel = (seat: { position: string; besideTrainee?: boolean | undefined }): string => {
  if (!seat.besideTrainee) return positionLabel(seat.position);
  return seat.position.trim().toLowerCase() === 'driver' ? 'Driver Trainer' : `${positionLabel(seat.position)} Trainer`;
};

/**
 * Whether a seat drives the apparatus: the built-in driver seat, or a custom
 * seat the department marked "Drives apparatus". The server applies the EVOC
 * check to the same set (`_driver_seat_values`), so this only decides what a
 * screen shows about it.
 */
export const isDrivingSeat = (position: string | null | undefined): boolean => {
  const token = (position ?? '').trim().toLowerCase();
  if (!token) return false;
  if (token === 'driver') return true;
  void ensureShiftSettingsLoaded();
  return getCachedShiftSettings().customPositions.some((p) => p.value === token && p.drivesApparatus === true);
};

/**
 * Seats a rank — or the department's open-positions list — may grant.
 *
 * The built-in seats, derived from the canonical vocabulary rather than typed
 * out again, followed by the department's own `customPositions`. A custom seat
 * is assignable (SCHED-CUSTOM-SEAT): the request schemas take any seat name,
 * the position columns are VARCHAR, and the backend checks the seat against the
 * shift's own seats. Granting it is how a department says who may fill it —
 * with no grant, nobody is eligible for it, which is the same answer as for any
 * seat nothing grants.
 *
 * A custom entry that spells a built-in seat is not offered twice, and does
 * not smuggle back the one built-in this list withholds.
 *
 * `paramedic` is canonical, fillable and withheld for a different reason. Rank
 * says where a member sits in the chain of command; a medic seat is a
 * credential, and `ShiftEligibilityService.get_eligible_positions` grants it
 * from step 3b — the member's certifications as of the shift date — precisely
 * so a rank cannot confer it. Offering it here would let an officer rank hand
 * out a seat that lapses with a card nobody checked.
 */
export const rankEligibleSeatOptions = (): PositionOption[] => {
  const options: PositionOption[] = RANK_ELIGIBLE_BUILTIN_SEATS.map((value) => ({
    value,
    label: positionLabel(value),
  }));
  for (const custom of getCachedShiftSettings().customPositions) {
    const value = custom.value.trim();
    if (!value || POSITION_LABELS[value.toLowerCase()] !== undefined) continue;
    if (options.some((option) => option.value === value)) continue;
    options.push({ value, label: custom.label.trim() || positionLabel(value) });
  }
  return options;
};
