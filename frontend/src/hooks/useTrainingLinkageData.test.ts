/**
 * useTrainingLinkageData under StrictMode — app review B27 pass 6, FE2-9.
 *
 * `settled` counted answers down from 3. StrictMode runs the effect twice (the
 * app is wrapped in it, and the E2E suite runs against the dev server), so the
 * count reached -3 and `settled` never turned true: the template form's
 * reconciliation, which waits on it, never ran there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const getCategories = vi.fn();
const getRequirements = vi.fn();
const getPrograms = vi.fn();

vi.mock('../services/api', () => ({
  trainingService: {
    getCategories: (...a: unknown[]) => getCategories(...a) as unknown,
    getRequirements: (...a: unknown[]) => getRequirements(...a) as unknown,
  },
  trainingProgramService: {
    getPrograms: (...a: unknown[]) => getPrograms(...a) as unknown,
    getProgramPhases: vi.fn().mockResolvedValue([]),
  },
}));

import { useTrainingLinkageData } from './useTrainingLinkageData';

describe('useTrainingLinkageData', () => {
  beforeEach(() => {
    getCategories.mockReset();
    getRequirements.mockReset();
    getPrograms.mockReset();
    getCategories.mockResolvedValue([]);
    getRequirements.mockResolvedValue([]);
    getPrograms.mockResolvedValue([]);
  });

  it('settles under StrictMode, where the load effect runs twice', async () => {
    const { result } = renderHook(() => useTrainingLinkageData(), { reactStrictMode: true });

    await waitFor(() => expect(result.current.settled).toBe(true));
  });
});
