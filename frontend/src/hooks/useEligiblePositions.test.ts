import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const getEligiblePositions = vi.fn();
vi.mock('../modules/scheduling/services/api', () => ({
  schedulingService: {
    getEligiblePositions: (...args: unknown[]) => getEligiblePositions(...args) as unknown,
  },
}));

import { useEligiblePositions } from './useEligiblePositions';

const answer = (positions: string[]) => ({ positions, open_positions: positions, is_excluded: false });

describe('useEligiblePositions', () => {
  beforeEach(() => {
    getEligiblePositions.mockReset();
    getEligiblePositions.mockResolvedValue(answer(['firefighter']));
  });

  it("keeps the current shift's seats when an earlier shift answers late", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    getEligiblePositions
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(answer(['driver']));

    const { result, rerender } = renderHook(({ id }) => useEligiblePositions(id), { initialProps: { id: 'shift-a' } });
    rerender({ id: 'shift-b' });
    await waitFor(() => expect(result.current.positions).toEqual(['driver']));

    await act(async () => {
      answerFirst(answer(['officer']));
      await Promise.resolve();
    });

    expect(result.current.positions).toEqual(['driver']);
    expect(result.current.openPositions).toEqual(['driver']);
    expect(result.current.loading).toBe(false);
  });

  it('says why the seats could not be read, in words', async () => {
    getEligiblePositions.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 403',
      response: { status: 403, data: { detail: 'You are not on this shift.' } },
    });

    const { result } = renderHook(() => useEligiblePositions('shift-a'));

    await waitFor(() => expect(result.current.error).toBe('You are not on this shift.'));
  });
});
