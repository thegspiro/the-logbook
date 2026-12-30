import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { renderWithRouter } from '../../test/utils';
import type {
  KnowledgeAttempt,
  KnowledgeQuestionDelivered,
  KnowledgeScenarioDelivered,
} from '../../types/knowledgeTest';

const getAttempt = vi.fn();
const saveAnswers = vi.fn();
const submitAttempt = vi.fn();
const uploadEvidence = vi.fn();

vi.mock('../../services/knowledgeTestService', () => ({
  knowledgeTestService: {
    getAttempt: (...args: unknown[]) => getAttempt(...args) as unknown,
    saveAnswers: (...args: unknown[]) => saveAnswers(...args) as unknown,
    submitAttempt: (...args: unknown[]) => submitAttempt(...args) as unknown,
    uploadEvidence: (...args: unknown[]) => uploadEvidence(...args) as unknown,
    // An open attempt that unmounts reports that it was left.
    reportLeave: () => new Promise(() => undefined),
    evidenceDownloadUrl: () => '/evidence/download',
  },
}));

import { KnowledgeTestAttemptPage } from './KnowledgeTestAttemptPage';

const open = (over: Partial<KnowledgeAttempt> = {}): KnowledgeAttempt => ({
  id: 'a1',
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
  test_name: 'Hazmat Awareness',
  instructions: 'Answer every question.',
  passing_score: 80,
  points_earned: null,
  points_possible: null,
  answers: {},
  questions: [
    {
      id: 'q1',
      prompt: 'Placard colour for flammable liquids?',
      question_type: 'single_choice',
      options: [
        { id: 'o1', text: 'Red' },
        { id: 'o2', text: 'Green' },
      ],
      points: 1,
      image_url: null,
      scenario: null,
      locked: false,
      config: {},
    },
    {
      id: 'q2',
      prompt: 'Which are PPE levels?',
      question_type: 'multiple_choice',
      options: [
        { id: 'o3', text: 'Level A' },
        { id: 'o4', text: 'Level B' },
      ],
      points: 1,
      image_url: null,
      scenario: null,
      locked: false,
      config: {},
    },
  ],
  review: null,
  hidden_question_count: 0,
  pending_question_count: 0,
  evidence: [],
  seconds_remaining: null,
  open_leave_id: null,
  ...over,
});

const renderPage = () => {
  window.history.pushState({}, '', '/training/knowledge-tests/attempts/a1');
  return renderWithRouter(
    <Routes>
      <Route path="/training/knowledge-tests/attempts/:attemptId" element={<KnowledgeTestAttemptPage />} />
    </Routes>
  );
};

describe('KnowledgeTestAttemptPage', () => {
  beforeEach(async () => {
    // Unmounting the last test's page counts as leaving, a tick later. Let that
    // land and drop what it stored, or a slow run opens this test as left.
    await new Promise((resolve) => setTimeout(resolve, 5));
    sessionStorage.clear();
    getAttempt.mockReset();
    saveAnswers.mockReset();
    submitAttempt.mockReset();
    uploadEvidence.mockReset();
    getAttempt.mockResolvedValue(open());
    saveAnswers.mockResolvedValue(open());
  });

  it('saves the picked options, never a score', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Red'));
    await user.click(screen.getByLabelText('Level A'));
    await user.click(screen.getByLabelText('Level B'));

    await waitFor(() => expect(saveAnswers).toHaveBeenLastCalledWith('a1', { q1: ['o1'], q2: ['o3', 'o4'] }));
  });

  it('says why an answer did not save', async () => {
    saveAnswers.mockRejectedValue({
      response: { status: 500, data: { detail: 'Internal server error', code: 'LB-SYS-001' } },
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Red'));

    expect(await screen.findByText(/Could not save your answers: the server hit a problem/)).toBeInTheDocument();
    expect(screen.queryByText(/check your connection/i)).not.toBeInTheDocument();
  });

  it('points at the connection when the save got no answer', async () => {
    saveAnswers.mockRejectedValue({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Red'));

    expect(
      await screen.findByText('Could not save your answers. Check your connection and try again.')
    ).toBeInTheDocument();
  });

  it('warns about unanswered questions before submitting, then shows the result', async () => {
    submitAttempt.mockResolvedValue(
      open({
        status: 'submitted',
        score: 50,
        passed: false,
        points_earned: 1,
        points_possible: 2,
        credited: true,
        questions: [],
        review: null,
      })
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Red'));
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));

    expect(await screen.findByText(/1 question is unanswered/)).toBeInTheDocument();
    // This test has no question that waits to be confirmed.
    expect(screen.queryByText(/confirmed|scenario/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText(/Not passed — 50%/)).toBeInTheDocument();
    expect(screen.getByText('This result was recorded on your training requirement.')).toBeInTheDocument();
    expect(screen.getByText('This test does not show the answers after submission.')).toBeInTheDocument();
    expect(saveAnswers).toHaveBeenCalledWith('a1', { q1: ['o1'] });
  });

  it('shows the answers when the test allows it', async () => {
    getAttempt.mockResolvedValue(
      open({
        status: 'submitted',
        score: 100,
        passed: true,
        answers: { q1: ['o1'] },
        questions: [],
        review: [
          {
            id: 'q1',
            prompt: 'Placard colour for flammable liquids?',
            question_type: 'single_choice',
            options: [
              { id: 'o1', text: 'Red' },
              { id: 'o2', text: 'Green' },
            ],
            points: 1,
            image_url: null,
            scenario: null,
            locked: false,
            config: {},
            correct: true,
            points_awarded: 1,
            grading_status: 'auto',
            feedback: null,
            answer_key: {},
            correct_option_ids: ['o1'],
            explanation: 'Class 3 placards are red.',
          },
        ],
      })
    );
    renderPage();
    expect(await screen.findByText(/Passed — 100%/)).toBeInTheDocument();
    expect(screen.getByText('Correct')).toBeInTheDocument();
    expect(screen.getByText('Class 3 placards are red.')).toBeInTheDocument();
  });

  it('counts down a timed attempt from the server clock', async () => {
    getAttempt.mockResolvedValue(open({ seconds_remaining: 125 }));
    renderPage();
    expect(await screen.findByText('2:05 left')).toBeInTheDocument();
  });

  const scenario: KnowledgeScenarioDelivered = {
    id: 's1',
    title: 'Arrival',
    narrative: 'The scene is secure.',
    image_url: null,
    locked: true,
  };
  const first: KnowledgeQuestionDelivered = {
    id: 'locked',
    question_type: 'open_ended',
    prompt: 'Describe your findings.',
    points: 2,
    image_url: null,
    scenario,
    locked: false,
    options: [],
    config: { max_length: 80 },
  };
  const next: KnowledgeQuestionDelivered = {
    id: 'next',
    question_type: 'numeric',
    prompt: 'What is the pressure?',
    points: 1,
    image_url: null,
    scenario,
    locked: false,
    options: [],
    config: { unit: 'psi' },
  };

  it('locks the draft only on confirmation and adopts the next scenario question', async () => {
    getAttempt.mockResolvedValue(open({ questions: [first], hidden_question_count: 1 }));
    saveAnswers.mockResolvedValue(
      open({ questions: [{ ...first, locked: true }, next], answers: { locked: 'Report to command' } })
    );
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('The scene is secure.')).toBeInTheDocument();
    expect(screen.queryByText('You left the test')).not.toBeInTheDocument();
    expect(screen.queryByText('What is the pressure?')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lock answer and continue' })).toBeDisabled();
    await user.type(screen.getByLabelText('Your answer'), 'Report to command');
    expect(saveAnswers).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Lock answer and continue' }));
    expect(await screen.findByText('What is the pressure?')).toBeInTheDocument();
    expect(screen.getByLabelText('Your answer')).toBeDisabled();
    expect(saveAnswers).toHaveBeenCalledWith('a1', { locked: 'Report to command' });
  });

  it('does not remove a space while typing when autosave returns normalized text', async () => {
    const textQuestion = { ...first, scenario: null };
    getAttempt.mockResolvedValue(open({ questions: [textQuestion] }));
    saveAnswers.mockResolvedValue(open({ questions: [textQuestion], answers: { locked: 'Report' } }));
    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByLabelText('Your answer');
    await user.type(input, 'Report ');
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    await user.type(input, 'findings');
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(input).toHaveValue('Report findings');
    await waitFor(() => expect(saveAnswers).toHaveBeenLastCalledWith('a1', { locked: 'Report findings' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('refuses to copy a question or paste an answer', async () => {
    renderPage();
    const option = await screen.findByLabelText('Red');
    // fireEvent answers false when the page prevented the event.
    expect(fireEvent.copy(option)).toBe(false);
    expect(fireEvent.paste(option)).toBe(false);
  });

  it('says a submitted test was ended by leaving', async () => {
    getAttempt.mockResolvedValue(
      open({ status: 'submitted', questions: [], leave_count: 3, away_seconds: 95, ended_by_leaving: true })
    );
    renderPage();
    expect(await screen.findByText(/submitted because you left it 3 times/)).toBeInTheDocument();
  });

  it('requires confirmation before saving an individually locked answer outside a scenario', async () => {
    const question = { ...first, scenario: null, locked_progression: true };
    getAttempt.mockResolvedValue(open({ questions: [question] }));
    saveAnswers.mockResolvedValue(
      open({
        questions: [{ ...question, locked: true }],
        answers: { locked: 'Inspect the coupling' },
      })
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText('Your answer'), 'Inspect the coupling');
    await act(() => new Promise((resolve) => window.setTimeout(resolve, 1000)));
    expect(saveAnswers).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Lock answer and continue' }));
    expect(saveAnswers).toHaveBeenCalledWith('a1', { locked: 'Inspect the coupling' });
    await waitFor(() => expect(screen.getByLabelText('Your answer')).toBeDisabled());
  });

  it('locks the evidence after the first upload when the server advances the scenario', async () => {
    const fileQuestion: KnowledgeQuestionDelivered = {
      ...first,
      question_type: 'file_upload',
      config: { accepted_kinds: ['video'], max_files: 2 },
    };
    const file = new File(['sample'], 'example.mp4', { type: 'video/mp4' });
    getAttempt.mockResolvedValue(open({ questions: [fileQuestion], hidden_question_count: 1 }));
    uploadEvidence.mockResolvedValue(
      open({
        questions: [{ ...fileQuestion, locked: true }, next],
        evidence: [
          {
            id: 'e1',
            question_id: fileQuestion.id,
            file_name: file.name,
            content_type: file.type,
            file_size: file.size,
            created_at: null,
          },
        ],
        answers: { locked: ['e1'] },
      })
    );
    const user = userEvent.setup();
    renderPage();
    await user.upload(await screen.findByLabelText(/upload evidence/i), file);
    expect(await screen.findByText('What is the pressure?')).toBeInTheDocument();
    // Named but not a link: opening it would leave the test.
    expect(screen.getByText(file.name)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: file.name })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/upload evidence/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remove example/i })).not.toBeInTheDocument();
    expect(uploadEvidence).toHaveBeenCalledWith('a1', fileQuestion.id, file);
  });

  it('keeps an attempt open when saving before submission fails', async () => {
    saveAnswers.mockRejectedValue({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText('Red'));
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save your answers. Check your connection and try again.'
    );
    expect(submitAttempt).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Red')).toBeChecked();
  });

  it('does not show a score or answer key before officer grading', async () => {
    getAttempt.mockResolvedValue(open({ status: 'pending_review', pending_question_count: 1 }));
    renderPage();
    expect(await screen.findByText('Awaiting officer review')).toBeInTheDocument();
    expect(screen.queryByText(/not passed/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Answer key')).not.toBeInTheDocument();
  });

  it('shows partial credit and feedback after officer grading', async () => {
    const numeric: Extract<KnowledgeQuestionDelivered, { question_type: 'numeric' }> = {
      id: 'n1',
      question_type: 'numeric',
      prompt: 'Pressure?',
      points: 2,
      image_url: null,
      scenario: null,
      locked: false,
      options: [],
      config: { unit: 'psi' },
    };
    getAttempt.mockResolvedValue(
      open({
        status: 'submitted',
        answers: { n1: 119 },
        score: 50,
        passed: false,
        points_earned: 1,
        points_possible: 2,
        review: [
          {
            ...numeric,
            correct: false,
            grading_status: 'officer',
            points_awarded: 1,
            feedback: 'Check rounding.',
            answer_key: { answer: 125, tolerance: 2, tolerance_type: 'absolute', unit: 'psi' },
            correct_option_ids: [],
            explanation: null,
          },
        ],
      })
    );
    renderPage();
    expect(await screen.findByText(/1 of 2 points.*graded by an officer/i)).toBeInTheDocument();
    expect(screen.getByText(/target: 125 psi/i)).toBeInTheDocument();
    expect(screen.getByText('Officer feedback: Check rounding.')).toBeInTheDocument();
  });
});
