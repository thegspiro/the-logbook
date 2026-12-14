/**
 * The seats a per-seat settings card lists (Seat trainers, Medical clearance).
 */

import { POSITION_LABELS } from '../../../constants/enums';
import type { PositionOption, ShiftSettings } from '../types/shiftSettings';
import { BUILTIN_POSITIONS } from '../types/shiftSettings';
import { BUILTIN_POSITION_OPTIONS } from './shiftTemplateTypes';

/**
 * The built-in seats a shift can always be given and any others the
 * department has enabled, then its own.
 *
 * A built-in seat that is not enabled but still has a rule stored (`hasRule`)
 * is listed too. The rule is in force for it either way, and a rule nobody can
 * see is one nobody can take off.
 */
export const listedSeatsOf = (settings: ShiftSettings, hasRule: (seat: string) => boolean): PositionOption[] => {
  // Captain and Lieutenant are built-in seats the Position Names card has no
  // tick box for, though both are enabled by default.
  const builtIn: PositionOption[] = [...BUILTIN_POSITIONS];
  for (const [value, label] of Object.entries(POSITION_LABELS)) {
    if (!builtIn.some((seat) => seat.value === value)) builtIn.push({ value, label });
  }
  // The seats a template or shift can always be given are listed whether or
  // not they are ticked in Position Names: that list has no reader yet, so an
  // unticked seat (Other is never ticked, having no box) is still staffed.
  const listed = builtIn.filter(
    (seat) =>
      BUILTIN_POSITION_OPTIONS.some((offered) => offered.value === seat.value) ||
      settings.enabledPositions.includes(seat.value) ||
      hasRule(seat.value)
  );
  for (const custom of settings.customPositions) {
    if (builtIn.some((seat) => seat.value === custom.value)) continue;
    if (listed.some((seat) => seat.value === custom.value)) continue;
    listed.push({ value: custom.value, label: custom.label });
  }
  return listed;
};
