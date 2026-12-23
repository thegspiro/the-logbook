import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
vi.mock('../services/googleAccountService', () => ({
  googleAccountService: { get: (...args: unknown[]) => mockGet(...args) as unknown },
}));

import { useMemberGoogleAccount } from './useMemberGoogleAccount';

describe('useMemberGoogleAccount', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it("drops a previous member's answer that arrives late", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    mockGet.mockReturnValueOnce(
      new Promise((resolve) => {
        answerFirst = resolve;
      })
    );
    mockGet.mockResolvedValueOnce({ account: { email: 'second@example.org' } });

    const { result, rerender } = renderHook(({ id }) => useMemberGoogleAccount(id, true), {
      initialProps: { id: 'u1' },
    });
    rerender({ id: 'u2' });
    await waitFor(() => expect(result.current.account).toEqual({ email: 'second@example.org' }));

    await act(async () => {
      answerFirst({ account: { email: 'first@example.org' } });
      await Promise.resolve();
    });

    expect(result.current.account).toEqual({ email: 'second@example.org' });
  });
});
