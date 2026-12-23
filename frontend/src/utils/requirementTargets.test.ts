import { describe, expect, it } from 'vitest';
import { countTargetFor } from './requirementTargets';

describe('countTargetFor', () => {
  it('names one of something in the singular', () => {
    expect(countTargetFor('evaluated_shifts', { required_shifts: 1 })).toEqual({ value: 1, unit: 'evaluated shift' });
    expect(countTargetFor('refusals', { required_refusals: 1 })).toEqual({ value: 1, unit: 'refusal' });
  });

  it('keeps the plural for any other number', () => {
    expect(countTargetFor('hours', { required_hours: 1.5 })).toEqual({ value: 1.5, unit: 'hours' });
    expect(countTargetFor('calls', { required_calls: 12 })).toEqual({ value: 12, unit: 'calls' });
  });
});
