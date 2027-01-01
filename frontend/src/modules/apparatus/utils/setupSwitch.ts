import type { ApparatusSetupSwitch } from '../types';

const count = (n: number, one: string, many: string): string | null => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);

/**
 * What to add to "Apparatus added" when the save took over from this vehicle's
 * record on the setup list, so the schedule never changes without a word.
 * Empty when nothing was switched.
 */
export const setupSwitchText = (moved: ApparatusSetupSwitch | null | undefined): string => {
  if (!moved) return '';
  const parts = [
    count(moved.templates, 'shift template', 'shift templates'),
    count(moved.shifts, 'upcoming shift', 'upcoming shifts'),
    count(moved.standingShifts, 'standing shift', 'standing shifts'),
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return ' Its record from setup is retired.';
  const last = parts.pop() ?? '';
  const list = parts.length > 0 ? `${parts.join(', ')} and ${last}` : last;
  const verb = moved.templates + moved.shifts + moved.standingShifts === 1 ? 'uses' : 'use';
  return ` ${list} now ${verb} this record instead of the one from setup.`;
};
