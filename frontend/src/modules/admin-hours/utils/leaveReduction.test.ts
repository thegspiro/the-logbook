import { describe, expect, it } from 'vitest';
import { leaveReductionNote } from './leaveReduction';

const item = { requiredHours: 7.5, baseRequiredHours: 10, waivedMonths: 3, excused: false };

describe('leaveReductionNote', () => {
  it('names the original target and the months on leave', () => {
    expect(leaveReductionNote(item)).toBe('Reduced from 10 hrs for 3 months on leave');
  });

  it('counts one month in the singular', () => {
    expect(leaveReductionNote({ ...item, requiredHours: 9.17, waivedMonths: 1 })).toBe(
      'Reduced from 10 hrs for 1 month on leave'
    );
  });

  it('says nothing when leave did not lower the target', () => {
    expect(leaveReductionNote({ ...item, requiredHours: 10, waivedMonths: 0 })).toBeNull();
  });

  it('leaves a fully excused period to its own wording', () => {
    expect(leaveReductionNote({ ...item, requiredHours: 0, waivedMonths: 12, excused: true })).toBeNull();
  });
});
