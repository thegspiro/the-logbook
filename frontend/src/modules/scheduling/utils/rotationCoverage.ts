/**
 * How many platoons a rotation puts on duty at once.
 *
 * The server starts each platoon a share of the cycle after the last one
 * (`generate_shifts_from_pattern`). That gives one platoon on duty per day only
 * when the platoons' on-days add up to the cycle: a 24/48 with three platoons
 * does, a 4 on / 4 off with three does not. This repeats the server's spacing
 * so the form can say what a choice will produce before it is saved.
 */

/** Python's `round`, which the server spaces platoons with: halves go to the even number. */
const roundHalfEven = (value: number): number => {
  const floor = Math.floor(value);
  if (value - floor !== 0.5) return Math.round(value);
  return floor % 2 === 0 ? floor : floor + 1;
};

export interface RotationCoverage {
  /** Fewest platoons on any shift of the cycle; 0 leaves a shift with no crew. */
  fewest: number;
  /** Most platoons on any one shift of the cycle. */
  most: number;
}

/** `cycle` holds one entry per day: `off`, `on`, `day` or `night`. */
export const rotationCoverage = (cycle: readonly string[], platoonCount: number): RotationCoverage | null => {
  const shiftTypes = [...new Set(cycle.filter((entry) => entry !== 'off'))];
  if (shiftTypes.length === 0 || platoonCount < 1) return null;

  const offsets = Array.from({ length: platoonCount }, (_, i) => roundHalfEven((i * cycle.length) / platoonCount));
  const onDuty = cycle.flatMap((_, day) =>
    shiftTypes.map(
      (type) =>
        offsets.filter((offset) => cycle[(((day - offset) % cycle.length) + cycle.length) % cycle.length] === type)
          .length
    )
  );
  return { fewest: Math.min(...onDuty), most: Math.max(...onDuty) };
};

/** A plain rotation written out a day at a time. */
export const onOffCycle = (daysOn: number, daysOff: number): Array<'on' | 'off'> => [
  ...Array.from({ length: Math.max(0, daysOn) }, () => 'on' as const),
  ...Array.from({ length: Math.max(0, daysOff) }, () => 'off' as const),
];
