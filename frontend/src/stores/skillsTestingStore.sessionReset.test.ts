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
const mockGetTest = vi.fn();
const mockGetSummary = vi.fn();

vi.mock('../services/api', () => ({
  skillsTestingService: {
    getTests: (...a: unknown[]) => mockGetTests(...a) as unknown,
    getTest: (...a: unknown[]) => mockGetTest(...a) as unknown,
    getSummary: (...a: unknown[]) => mockGetSummary(...a) as unknown,
  },
  userService: { getUsers: vi.fn().mockResolvedValue([]) },
}));

import { useSkillsTestingStore } from './skillsTestingStore';
import { runSessionResets } from '../utils/sessionReset';
import type { SkillTest, SkillTestListItem, SkillTestingSummary } from '../types/skillsTesting';

const row = { id: 't-1', candidate_name: 'Previous Candidate' } as unknown as SkillTestListItem;
const open = { id: 't-1', candidate_name: 'Previous Candidate' } as unknown as SkillTest;

describe('skills testing store across sessions', () => {
  beforeEach(() => {
    mockGetTests.mockReset();
    mockGetTest.mockReset();
    mockGetSummary.mockReset();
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

  // `loadTest` opens one examinee's scored test by id. A load left running
  // across a sign-out/sign-in (the next examiner opens a different test on
  // the same shared station before the first request answers) must not let
  // the previous examinee's candidate name and scores land in the store once
  // it does — the same leak FE2-17 closed for the list loads, left open here
  // (app review B27 pass 7, "Not done").
  it('drops an open-test load that answers after the session changed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockGetTest.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const loading = useSkillsTestingStore.getState().loadTest('t-1');
    runSessionResets();
    answer(open);
    await loading;

    expect(useSkillsTestingStore.getState().currentTest).toBeNull();
  });

  // `loadSummary` drives the examiner's own dashboard tile. Left running
  // across a session change, the previous examiner's counts must not be the
  // ones the next one's dashboard renders.
  it('drops a summary load that answers after the session changed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockGetSummary.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const summary = { total_tests: 9 } as unknown as SkillTestingSummary;

    const loading = useSkillsTestingStore.getState().loadSummary();
    runSessionResets();
    answer(summary);
    await loading;

    expect(useSkillsTestingStore.getState().summary).toBeNull();
  });
});
