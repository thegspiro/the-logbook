import { describe, expect, it } from 'vitest';

import { PRESET_PATTERNS } from '../../../pages/scheduling/shiftPatternPresets';
import { onOffCycle, rotationCoverage } from './rotationCoverage';

const preset = (id: string): readonly string[] => PRESET_PATTERNS.find((p) => p.id === id)?.cyclePattern ?? [];

describe('rotationCoverage', () => {
  it('finds one platoon a day in a 24/48 with three platoons', () => {
    expect(rotationCoverage(onOffCycle(1, 2), 3)).toEqual({ fewest: 1, most: 1 });
  });

  it('finds the days two platoons share in a 4 on / 4 off with three', () => {
    expect(rotationCoverage(onOffCycle(4, 4), 3)).toEqual({ fewest: 1, most: 2 });
    expect(rotationCoverage(onOffCycle(4, 4), 2)).toEqual({ fewest: 1, most: 1 });
  });

  it('counts day and night shifts apart', () => {
    expect(rotationCoverage(preset('6-day'), 3)).toEqual({ fewest: 1, most: 1 });
    expect(rotationCoverage(preset('forward-rotating'), 3)?.fewest).toBe(0);
  });

  it('has nothing to say about a cycle with no shift in it', () => {
    expect(rotationCoverage(['off', 'off'], 3)).toBeNull();
  });
});
