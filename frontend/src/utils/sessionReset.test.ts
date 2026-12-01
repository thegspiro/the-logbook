import { describe, expect, it, vi } from 'vitest';

import { registerSessionReset, runSessionResets } from './sessionReset';

describe('sessionReset', () => {
  it('runs every registered reset, once each', () => {
    const first = vi.fn();
    const second = vi.fn();
    registerSessionReset(first);
    registerSessionReset(second);
    registerSessionReset(first);

    runSessionResets();

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  // A store whose reset throws must not leave the stores after it holding the
  // previous member's records; the failure is still reported, not swallowed.
  it('runs the remaining resets when one throws, then reports the failure', () => {
    const broken = new Error('reset failed');
    const later = vi.fn();
    registerSessionReset(() => {
      throw broken;
    });
    registerSessionReset(later);

    expect(() => runSessionResets()).toThrow(broken);
    expect(later).toHaveBeenCalledTimes(1);
  });
});
