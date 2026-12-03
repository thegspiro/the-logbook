/**
 * The skills-testing store is cleared when the session changes (app review
 * B27, FE2-17).
 *
 * It holds candidate names, scores and the open test result, and nothing
 * cleared it. On a shared station, the next examiner to sign in saw the
 * previous one's test list and open result until their own loads landed,
 * and kept them for good if a load was merely slow. It now registers with the
 * session-reset registry the auth store runs at sign-in and sign-out, and a
 * list load still in flight cannot write the previous member's rows back.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetTests = vi.fn();

vi.mock('../services/api', () => ({
  skillsTestingService: {
    getTests: (...a: unknown[]) => mockGetTests(...a) as unknown,
  },
  userService: { getUsers: vi.fn().mockResolvedValue([]) },
}));

import { useSkillsTestingStore } from './skillsTestingStore';
import { runSessionResets } from '../utils/sessionReset';
import type { SkillTest, SkillTestListItem } from '../types/skillsTesting';

const row = { id: 't-1', candidate_name: 'Previous Candidate' } as unknown as SkillTestListItem;
const open = { id: 't-1', candidate_name: 'Previous Candidate' } as unknown as SkillTest;

describe('skills testing store across sessions', () => {
  beforeEach(() => {
    mockGetTests.mockReset();
  });

  it('is emptied by the session reset', () => {
    useSkillsTestingStore.setState({ tests: [row], testsTotal: 1, currentTest: open, activeTestRunning: true });

    runSessionResets();

    const state = useSkillsTestingStore.getState();
    expect(state.tests).toEqual([]);
    expect(state.testsTotal).toBe(0);
    expect(state.currentTest).toBeNull();
    expect(state.activeTestRunning).toBe(false);
    expect(typeof state.loadTests).toBe('function');
  });

  it('drops a list load that answers after the session changed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockGetTests.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const loading = useSkillsTestingStore.getState().loadTests();
    runSessionResets();
    answer({ items: [row], total: 1 });
    await loading;

    expect(useSkillsTestingStore.getState().tests).toEqual([]);
  });
});
