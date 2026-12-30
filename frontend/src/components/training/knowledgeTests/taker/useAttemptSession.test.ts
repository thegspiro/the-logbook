import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeAttempt } from '@/types/knowledgeTest';

const getAttempt = vi.fn();
const saveAnswers = vi.fn();
const uploadEvidence = vi.fn();
vi.mock('@/services/knowledgeTestService', () => ({
  knowledgeTestService: {
    getAttempt: (...args: unknown[]) => getAttempt(...args) as unknown,
    saveAnswers: (...args: unknown[]) => saveAnswers(...args) as unknown,
    uploadEvidence: (...args: unknown[]) => uploadEvidence(...args) as unknown,
  },
}));

import { useAttemptSession } from './useAttemptSession';

const open = {
  id: 'attempt-1',
  status: 'in_progress',
  questions: [{ id: 'q1', question_type: 'short_answer', locked: false }],
  answers: {},
  seconds_remaining: null,
} as unknown as KnowledgeAttempt;

describe('useAttemptSession', () => {
  beforeEach(() => {
    getAttempt.mockReset();
    saveAnswers.mockReset();
    uploadEvidence.mockReset();
    getAttempt.mockResolvedValue(open);
  });

  it('stays submitted when an older save is answered late', async () => {
    let answerSave: (value: KnowledgeAttempt) => void = () => undefined;
    saveAnswers.mockReturnValue(
      new Promise<KnowledgeAttempt>((resolve) => {
        answerSave = resolve;
      })
    );
    const { result } = renderHook(() => useAttemptSession('attempt-1'));
    await waitFor(() => expect(result.current.attempt?.status).toBe('in_progress'));

    act(() => result.current.choose('q1', 'Hose', false));
    await waitFor(() => expect(saveAnswers).toHaveBeenCalledWith('attempt-1', { q1: 'Hose' }), { timeout: 3000 });
    act(() => result.current.adopt({ ...open, status: 'submitted' }));
    await act(async () => {
      answerSave({ ...open, answers: { q1: 'Hose' } });
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.operation).toBeNull());
    expect(result.current.attempt?.status).toBe('submitted');
  });

  it.each([
    ['arrives', true],
    ['fails', false],
  ])('says when an upload in progress %s, and holds nothing back afterwards', async (_how, ok) => {
    let settle: () => void = () => undefined;
    uploadEvidence.mockReturnValue(
      new Promise<KnowledgeAttempt>((resolve, reject) => {
        settle = () => (ok ? resolve(open) : reject(new Error('Network Error')));
      })
    );
    const { result } = renderHook(() => useAttemptSession('attempt-1'));
    await waitFor(() => expect(result.current.attempt?.status).toBe('in_progress'));
    await expect(result.current.pending()).resolves.toBe(true);

    act(() => void result.current.upload('q1', new File(['x'], 'drill.mp4')));
    await waitFor(() => expect(uploadEvidence).toHaveBeenCalled());
    const finished = vi.fn();
    const waiting = result.current.pending().then(finished);
    await act(() => Promise.resolve());
    expect(finished).not.toHaveBeenCalled();
    await act(async () => {
      settle();
      await waiting;
    });
    expect(finished).toHaveBeenCalledWith(ok);
    await expect(result.current.pending()).resolves.toBe(true);
  });
});
