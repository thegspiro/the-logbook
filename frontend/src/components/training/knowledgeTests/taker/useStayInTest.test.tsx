import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { useState } from 'react';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { KnowledgeAnswers, KnowledgeAttempt, KnowledgeAttemptLeave } from '@/types/knowledgeTest';

const reportLeave = vi.fn();
const reportReturn = vi.fn();
vi.mock('@/services/knowledgeTestService', () => ({
  knowledgeTestService: {
    reportLeave: (...args: unknown[]) => reportLeave(...args) as unknown,
    reportReturn: (...args: unknown[]) => reportReturn(...args) as unknown,
  },
}));

import { LeftTestDialog } from './LeftTestDialog';
import { leaveWarning, useStayInTest } from './useStayInTest';

const attempt = (over: Partial<KnowledgeAttempt> = {}) =>
  ({
    id: 'a1',
    status: 'in_progress',
    leave_count: 0,
    leave_limit: 3,
    open_leave_id: null,
    expires_at: null,
    ...over,
  }) as KnowledgeAttempt;

let unsaved: KnowledgeAnswers | undefined;
const getUnsaved = () => unsaved;

function Harness({ start }: { start: KnowledgeAttempt }) {
  const [current, adopt] = useState(start);
  const stay = useStayInTest({ attempt: current, adopt, unsaved: getUnsaved });
  return (
    <>
      <p>{current.status}</p>
      <label>
        Evidence
        <input type="file" />
      </label>
      {stay.hold && <LeftTestDialog attempt={current} stay={stay} />}
    </>
  );
}

const renderTest = (start = attempt()) =>
  render(
    <ConfirmProvider>
      <MemoryRouter>
        <Harness start={start} />
      </MemoryRouter>
    </ConfirmProvider>
  );

const show = async (state: 'hidden' | 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  });
};
const sent = (call: number) => reportLeave.mock.calls[call]?.[1] as KnowledgeAttemptLeave;

describe('useStayInTest', () => {
  beforeEach(async () => {
    // Unmounting the last test's page counts as leaving, a tick later. Let
    // that land before the mocks are reset.
    await new Promise((resolve) => setTimeout(resolve, 5));
    unsaved = undefined;
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    reportLeave.mockReset();
    reportReturn.mockReset();
    reportLeave.mockResolvedValue(attempt({ leave_count: 1, open_leave_id: 'x' }));
    reportReturn.mockResolvedValue(attempt({ leave_count: 1 }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('reports a leave with the unsaved answers, and the return with the same id', async () => {
    unsaved = { q1: ['o1'] };
    renderTest();
    await show('hidden');
    expect(reportLeave).toHaveBeenCalledTimes(1);
    expect(reportLeave.mock.calls[0]?.[2]).toEqual({ keepalive: true });
    expect(sent(0).answers).toEqual({ q1: ['o1'] });

    await show('visible');
    expect(await screen.findByText('You have left this test once.')).toBeInTheDocument();
    expect(screen.getByText(/submitted as it stands if you leave 2 more times/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Return to the test' }));
    await waitFor(() => expect(reportReturn).toHaveBeenCalledWith('a1', sent(0).leave_id));
    for (let i = 1; i < reportLeave.mock.calls.length; i += 1) expect(sent(i).leave_id).toBe(sent(0).leave_id);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await show('hidden');
    expect(sent(reportLeave.mock.calls.length - 1).leave_id).not.toBe(sent(0).leave_id);
  });

  it('keeps the questions covered until a lost report gets through', async () => {
    reportLeave.mockRejectedValue({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' });
    renderTest();
    await show('hidden');
    await show('visible');
    fireEvent.click(screen.getByRole('button', { name: 'Return to the test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
    expect(reportReturn).not.toHaveBeenCalled();

    reportLeave.mockResolvedValue(attempt({ leave_count: 1, open_leave_id: 'x' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return to the test' }));
    await waitFor(() => expect(reportReturn).toHaveBeenCalledWith('a1', sent(0).leave_id));
  });

  it('lets go once a leave has ended the test', async () => {
    reportLeave.mockResolvedValue(attempt({ status: 'submitted', leave_count: 3, ended_by_leaving: true }));
    renderTest(attempt({ leave_count: 2 }));
    await show('hidden');
    await show('visible');
    expect(await screen.findByText('submitted')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
    await show('hidden');
    expect(reportLeave).toHaveBeenCalledTimes(1);
  });

  it('picks up an open leave when the test is opened again', async () => {
    renderTest(attempt({ leave_count: 1, open_leave_id: 'server-id' }));
    expect(await screen.findByRole('dialog', { name: 'You left the test' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Return to the test' }));
    await waitFor(() => expect(reportReturn).toHaveBeenCalledWith('a1', 'server-id'));
  });

  it('does not count choosing a file, unless it takes too long', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    renderTest();
    fireEvent.click(screen.getByLabelText('Evidence'));
    await show('hidden');
    await show('visible');
    expect(reportLeave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Evidence'));
    await show('hidden');
    vi.setSystemTime(Date.now() + 7 * 60 * 1000);
    await show('visible');
    expect(reportLeave).toHaveBeenCalledTimes(1);
    expect(sent(0).seconds_ago).toBe(120);
  });

  it('counts another window taking the focus only if it keeps it', () => {
    vi.useFakeTimers();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    renderTest();
    fireEvent.blur(window);
    act(() => void vi.advanceTimersByTime(1000));
    fireEvent.focus(window);
    act(() => void vi.advanceTimersByTime(5000));
    expect(reportLeave).not.toHaveBeenCalled();

    fireEvent.blur(window);
    act(() => void vi.advanceTimersByTime(3000));
    expect(focus).toHaveBeenCalled();
    expect(reportLeave).toHaveBeenCalledTimes(1);
  });

  it('counts being taken to another page', async () => {
    const { unmount } = renderTest();
    unmount();
    await waitFor(() => expect(reportLeave).toHaveBeenCalledTimes(1));
  });

  it('says what leaving again will do', () => {
    expect(leaveWarning(1, 3)).toContain('2 more times');
    expect(leaveWarning(2, 3)).toContain('once more');
    expect(leaveWarning(4, null)).toContain('recorded');
  });
});
