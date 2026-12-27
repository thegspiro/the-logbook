import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { KnowledgeAttemptSummary, KnowledgeTest } from '../../types/knowledgeTest';

const list = vi.fn();
const startAttempt = vi.fn();
vi.mock('../../services/knowledgeTestService', () => ({
  knowledgeTestService: {
    list: (...a: unknown[]) => list(...a) as unknown,
    startAttempt: (...a: unknown[]) => startAttempt(...a) as unknown,
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

import { MyKnowledgeTestsPage } from './MyKnowledgeTestsPage';

const test = (over: Partial<KnowledgeTest> = {}): KnowledgeTest => ({
  id: 't1',
  name: 'Hazmat Awareness',
  description: null,
  instructions: null,
  requirement_id: 'r1',
  requirement_name: 'Hazmat Exam',
  requirement_ids: ['r1'],
  requirements: [{ id: 'r1', name: 'Hazmat Exam' }],
  passing_score: null,
  effective_passing_score: 80,
  time_limit_minutes: 20,
  question_count: 10,
  shuffle_questions: true,
  show_correct_answers: false,
  scoring_mode: 'all_or_nothing',
  retake_fresh_draw: true,
  retake_cooldown_hours: null,
  retake_requires_unlock: false,
  leave_limit: 3,
  status: 'published',
  active_question_count: 10,
  attempt_count: 0,
  pending_review_count: 0,
  my_latest_attempt: null,
  my_retake: null,
  created_at: null,
  updated_at: null,
  ...over,
});

const submitted: KnowledgeAttemptSummary = {
  id: 'a1',
  test_id: 't1',
  user_id: 'u1',
  user_name: 'Mary',
  status: 'submitted',
  started_at: '2026-10-01T10:00:00Z',
  expires_at: null,
  submitted_at: '2026-10-01T10:30:00Z',
  score: 85,
  passed: true,
  credited: true,
  credit_note: null,
  leave_count: 0,
  leave_limit: 3,
  away_seconds: 0,
  ended_by_leaving: false,
  attempt_number: 1,
  reviewed_at: null,
};

describe('MyKnowledgeTestsPage', () => {
  beforeEach(() => {
    list.mockReset();
    startAttempt.mockReset();
    mockNavigate.mockReset();
  });

  it('continues the open paper without asking the server for a new one', async () => {
    // Its time may have run out, and starting would then open a retake.
    list.mockResolvedValue([test({ my_latest_attempt: { ...submitted, status: 'in_progress', submitted_at: null } })]);
    const user = userEvent.setup();
    renderWithRouter(<MyKnowledgeTestsPage />);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(mockNavigate).toHaveBeenCalledWith('/training/knowledge-tests/attempts/a1');
    expect(startAttempt).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('starts a test and opens the attempt', async () => {
    list.mockResolvedValue([test()]);
    startAttempt.mockResolvedValue({ id: 'a1' });
    const user = userEvent.setup();
    renderWithRouter(<MyKnowledgeTestsPage />);

    expect(await screen.findByText('Counts toward: Hazmat Exam')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start' }));

    // The rules come before the paper is drawn, and have to be agreed to.
    expect(screen.getByText(/Leaving 3 times submits your test as it stands/)).toBeInTheDocument();
    expect(screen.getByText(/You have 20 minutes/)).toBeInTheDocument();
    const go = screen.getByRole('button', { name: 'Start the test' });
    expect(go).toBeDisabled();
    expect(startAttempt).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox'));
    await user.click(go);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/training/knowledge-tests/attempts/a1'));
    expect(startAttempt).toHaveBeenCalledWith('t1');
  });

  it('offers to continue an open attempt and shows the last result', async () => {
    list.mockResolvedValue([
      test({
        my_latest_attempt: {
          id: 'a0',
          test_id: 't1',
          user_id: 'u1',
          user_name: 'Mary',
          status: 'in_progress',
          attempt_number: 1,
          reviewed_at: null,
          started_at: '2026-10-01T10:00:00Z',
          expires_at: null,
          submitted_at: null,
          score: null,
          passed: null,
          credited: false,
          credit_note: null,
          leave_count: 0,
          leave_limit: 3,
          away_seconds: 0,
          ended_by_leaving: false,
        },
      }),
    ]);
    renderWithRouter(<MyKnowledgeTestsPage />);
    expect(await screen.findByRole('button', { name: /continue/i })).toBeInTheDocument();
  });

  it('offers the pending attempt for viewing instead of a retake', async () => {
    list.mockResolvedValue([
      test({
        my_latest_attempt: { ...submitted, status: 'pending_review', score: null, passed: null, credited: false },
      }),
    ]);
    renderWithRouter(<MyKnowledgeTestsPage />);
    expect(await screen.findByText('Awaiting officer review')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View submitted attempt' })).toHaveAttribute(
      'href',
      '/training/knowledge-tests/attempts/a1'
    );
    expect(screen.queryByRole('button', { name: 'Take again' })).not.toBeInTheDocument();
  });

  it('displays cooldown and officer unlock separately alongside the last result', async () => {
    list.mockResolvedValue([
      test({
        my_latest_attempt: submitted,
        my_retake: { can_start: false, reason: 'Cooldown', available_at: '2035-10-01T10:00:00Z', needs_unlock: false },
      }),
      test({
        id: 't2',
        name: 'Pumps',
        my_latest_attempt: { ...submitted, id: 'a2', passed: false, credited: false },
        my_retake: { can_start: false, reason: 'Contact an officer', available_at: null, needs_unlock: true },
      }),
    ]);
    renderWithRouter(<MyKnowledgeTestsPage />);
    expect(await screen.findByText('Retake cooldown')).toBeInTheDocument();
    expect(screen.getByText(/next eligible:/i)).toBeInTheDocument();
    expect(screen.getByText('Officer unlock needed')).toBeInTheDocument();
    expect(screen.getByText('Requirement credit recorded.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take again' })).not.toBeInTheDocument();
  });

  it('distinguishes a list error from an empty list', async () => {
    list.mockRejectedValueOnce(new Error('Cannot load tests')).mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<MyKnowledgeTestsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot load tests');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No knowledge tests yet')).toBeInTheDocument();
  });
});
