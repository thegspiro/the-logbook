import { describe, expect, it } from 'vitest';
import { countOf } from './countOf';

describe('countOf', () => {
  it('uses the singular only for one', () => {
    expect(countOf(0, 'shift')).toBe('0 shifts');
    expect(countOf(1, 'shift')).toBe('1 shift');
    expect(countOf(1204, 'shift')).toBe('1,204 shifts');
  });

  it('takes an irregular plural', () => {
    expect(countOf(1, 'entry', 'entries')).toBe('1 entry');
    expect(countOf(2, 'entry', 'entries')).toBe('2 entries');
  });
});
