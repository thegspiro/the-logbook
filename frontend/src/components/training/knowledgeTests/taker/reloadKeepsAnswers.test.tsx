import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { KnowledgeAnswers, KnowledgeAttempt, KnowledgeAttemptLeave } from '@/types/knowledgeTest';

const getAttempt = vi.fn();
const saveAnswers = vi.fn();
const reportLeave = vi.fn();
vi.mock('@/services/knowledgeTestService', () => ({
  knowledgeTestService: {
    getAttempt: (...args: unknown[]) => getAttempt(...args) as unknown,
    saveAnswers: (...args: unknown[]) => saveAnswers(...args) as unknown,
    reportLeave: (...args: unknown[]) => reportLeave(...args) as unknown,
  },
}));

import { useAttemptSession } from './useAttemptSession';
import { useStayInTest } from './useStayInTest';

/** The page's two hooks together: one saves the answers, the other reports the
 *  member leaving, and what survives a reload depends on both. */
const openPage = async () => {
  const view = renderHook(
    () => {
      const session = useAttemptSession('a1');
      useStayInTest(session);
      return session;
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ConfirmProvider>
          <MemoryRouter>{children}</MemoryRouter>
        </ConfirmProvider>
      ),
    }
  );
  await waitFor(() => expect(view.result.current.attempt).not.toBeNull());
  return view;
};

const attempt = (answers: KnowledgeAnswers = {}, over: Partial<KnowledgeAttempt> = {}) =>
  ({
    id: 'a1',
    user_id: 'u1',
    status: 'in_progress',
    leave_count: 0,
    leave_limit: 3,
    open_leave_id: null,
    seconds_remaining: null,
    questions: [
      { id: 'q1', question_type: 'short_text', locked: false },
      { id: 'q2', question_type: 'numeric', locked: false },
      { id: 'q3', question_type: 'multiple_choice', locked: true },
      { id: 'q4', question_type: 'file_upload', locked: false },
    ],
    answers: { q3: ['o1'], ...answers },
    ...over,
  }) as unknown as KnowledgeAttempt;

const offline = { request: {}, code: 'ERR_NETWORK', message: 'Network Error' };
const refused = { response: { status: 400, data: { detail: 'Answer is too long' } }, message: 'Bad request' };
const never = () => new Promise(() => undefined);

type Page = Awaited<ReturnType<typeof openPage>>;
const answer = (page: Page, id: string, value: string | number) =>
  act(() => page.result.current.choose(id, value, false));
const autosaved = (times: number) => waitFor(() => expect(saveAnswers).toHaveBeenCalledTimes(times), { timeout: 3000 });

/** Reload with the leave report lost, on to a page the server fills in. */
const reload = async (page: Page, server: KnowledgeAttempt) => {
  reportLeave.mockRejectedValue(offline);
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
  });
  page.unmount();
  await new Promise((resolve) => setTimeout(resolve, 5));
  getAttempt.mockResolvedValue(server);
  reportLeave.mockReset();
  reportLeave.mockResolvedValue(server);
  await openPage();
  await waitFor(() => expect(reportLeave).toHaveBeenCalled());
  return (reportLeave.mock.calls[0]?.[1] as KnowledgeAttemptLeave).answers;
};

describe('answers across a reload whose leave report is lost', () => {
  beforeEach(async () => {
    // The last test's page counts as left a tick after it unmounts.
    await new Promise((resolve) => setTimeout(resolve, 5));
    sessionStorage.clear();
    for (const mock of [getAttempt, saveAnswers, reportLeave]) mock.mockReset();
    getAttempt.mockResolvedValue(attempt());
  });
  afterEach(() => sessionStorage.clear());

  it('keeps an edit made while the autosave before it was on its way', async () => {
    saveAnswers.mockImplementation(never);
    const page = await openPage();
    // The server trims the text it stores.
    answer(page, 'q1', 'climb at ');
    answer(page, 'q2', 75);
    await autosaved(1);
    answer(page, 'q1', 'climb at 75 degrees');
    const sent = await reload(page, attempt({ q1: 'climb at', q2: 75 }));
    expect(sent).toMatchObject({ q1: 'climb at 75 degrees', q2: 75 });
  });

  it('keeps it when that autosave arrived but its reply was lost', async () => {
    saveAnswers.mockRejectedValue(offline);
    const page = await openPage();
    answer(page, 'q1', 'climb');
    await autosaved(1);
    answer(page, 'q1', 'climb at 75 degrees');
    await autosaved(2);
    const sent = await reload(page, attempt({ q1: 'climb' }));
    expect(sent).toMatchObject({ q1: 'climb at 75 degrees' });
  });

  it('keeps it when evidence was uploaded meanwhile', async () => {
    saveAnswers.mockImplementation(never);
    const page = await openPage();
    answer(page, 'q1', 'climb at 75 degrees');
    const sent = await reload(page, attempt({ q4: ['file-1'] }));
    expect(sent).toMatchObject({ q1: 'climb at 75 degrees' });
  });

  it('still gives way to answers saved from somewhere else', async () => {
    saveAnswers.mockImplementation(never);
    const page = await openPage();
    answer(page, 'q1', 'climb');
    await autosaved(1);
    answer(page, 'q1', 'climb at 75 degrees');
    expect(await reload(page, attempt({ q1: 'from another tab' }))).toBeUndefined();
  });

  it('does not take a refused save for one the server may hold', async () => {
    saveAnswers.mockRejectedValue(refused);
    const page = await openPage();
    answer(page, 'q1', 'climb');
    await autosaved(1);
    await waitFor(() => expect(page.result.current.operation).toBeNull());
    answer(page, 'q1', 'climb at 75 degrees');
    expect(await reload(page, attempt({ q1: 'climb' }))).toBeUndefined();
  });
});
