import { describe, expect, it } from 'vitest';
import { withStoredOption } from './storedOption';

const captain = { value: 'captain', label: 'Captain' };

describe('withStoredOption', () => {
  it('adds a stored value the list no longer offers', () => {
    expect(withStoredOption([captain], 'commodore', 'Fleet Commodore')).toEqual([
      captain,
      { value: 'commodore', label: 'Fleet Commodore' },
    ]);
  });

  it('shows the value itself when it has no label', () => {
    expect(withStoredOption([], 'commodore', '')).toEqual([{ value: 'commodore', label: 'commodore' }]);
  });

  it('leaves the list alone when the value is offered or unset', () => {
    expect(withStoredOption([captain], 'captain', 'Captain')).toEqual([captain]);
    expect(withStoredOption([captain], undefined, '')).toEqual([captain]);
  });
});
