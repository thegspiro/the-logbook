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
});
