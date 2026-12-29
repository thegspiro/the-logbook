import { describe, expect, it } from 'vitest';

import { rosterReturnPath } from './rosterReturn';

describe('rosterReturnPath', () => {
  it('goes back to the linked list the profile was opened from', () => {
    expect(rosterReturnPath({ roster: '/members?status=active' })).toBe('/members?status=active');
  });

  it('goes to the plain roster from anywhere else', () => {
    for (const state of [
      null,
      undefined,
      'x',
      {},
      { roster: 3 },
      { roster: '/admin?x=1' },
      { roster: '//evil.test' },
    ]) {
      expect(rosterReturnPath(state)).toBe('/members');
    }
  });
});
