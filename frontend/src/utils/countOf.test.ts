import { describe, expect, it } from 'vitest';
import { countOf } from './countOf';

describe('countOf', () => {
  it.each([
    [0, '0 records'],
    [1, '1 record'],
    [2000, '2,000 records'],
  ])('%i', (count, text) => {
    expect(countOf(count, 'record')).toBe(text);
  });

  it('takes an irregular plural', () => {
    expect([countOf(1, 'entry', 'entries'), countOf(2, 'entry', 'entries')]).toEqual(['1 entry', '2 entries']);
  });
});
