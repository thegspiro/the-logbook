import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type {
  KnowledgeAttempt,
  KnowledgeQuestionReviewed,
  KnowledgeTest,
  KnowledgeTestDetail,
} from '../../types/knowledgeTest';
import { defaultQuestionConfig, newQuestion, questionProblem } from '../../utils/knowledgeTestForm';

const list = vi.fn();
const get = vi.fn();
const create = vi.fn();
const update = vi.fn();
const addQuestion = vi.fn();
const listAttempts = vi.fn();
const listRetakeUnlocks = vi.fn();
const deleteRetakeUnlock = vi.fn();
const getRequirementsEnhanced = vi.fn();
const listBanks = vi.fn();
const listCategories = vi.fn();
const getUsage = vi.fn();
const getBank = vi.fn();
const addBankQuestion = vi.fn();
const addScenario = vi.fn();
const createCategory = vi.fn();
const deleteBank = vi.fn();
const listReviewQueue = vi.fn();
const getAttempt = vi.fn();
const reviewAttempt = vi.fn();
const createRetakeUnlock = vi.fn();

vi.mock('../../services/knowledgeTestService', () => ({
  knowledgeTestService: {
    list: (...a: unknown[]) => list(...a) as unknown,
    get: (...a: unknown[]) => get(...a) as unknown,
    create: (...a: unknown[]) => create(...a) as unknown,
    update: (...a: unknown[]) => update(...a) as unknown,
    addQuestion: (...a: unknown[]) => addQuestion(...a) as unknown,
    replaceQuestion: vi.fn(),
    deleteQuestion: vi.fn(),
    remove: vi.fn(),
    listAttempts: (...a: unknown[]) => listAttempts(...a) as unknown,
    listRetakeUnlocks: (...a: unknown[]) => listRetakeUnlocks(...a) as unknown,
    deleteRetakeUnlock: (...a: unknown[]) => deleteRetakeUnlock(...a) as unknown,
    listBanks: (...a: unknown[]) => listBanks(...a) as unknown,
    listCategories: (...a: unknown[]) => listCategories(...a) as unknown,
    getUsage: (...a: unknown[]) => getUsage(...a) as unknown,
    getBank: (...a: unknown[]) => getBank(...a) as unknown,
    addBankQuestion: (...a: unknown[]) => addBankQuestion(...a) as unknown,
    addScenario: (...a: unknown[]) => addScenario(...a) as unknown,
    createCategory: (...a: unknown[]) => createCategory(...a) as unknown,
    deleteBank: (...a: unknown[]) => deleteBank(...a) as unknown,
    listReviewQueue: (...a: unknown[]) => listReviewQueue(...a) as unknown,
    getAttempt: (...a: unknown[]) => getAttempt(...a) as unknown,
    reviewAttempt: (...a: unknown[]) => reviewAttempt(...a) as unknown,
    createRetakeUnlock: (...a: unknown[]) => createRetakeUnlock(...a) as unknown,
    evidenceDownloadUrl: (attemptId: string, evidenceId: string) =>
      `/attempts/${attemptId}/evidence/${evidenceId}/download`,
  },
}));
vi.mock('../../services/api', () => ({
  trainingProgramService: {
    getRequirementsEnhanced: (...a: unknown[]) => getRequirementsEnhanced(...a) as unknown,
  },
}));

import KnowledgeTestsTab from './KnowledgeTestsTab';

const detail = (over: Partial<KnowledgeTestDetail> = {}): KnowledgeTestDetail => ({
  id: 't1',
  name: 'Hazmat Awareness',
  description: null,
  instructions: null,
  requirement_id: null,
  requirement_name: null,
  requirement_ids: [],
  requirements: [],
  passing_score: null,
  effective_passing_score: 70,
  time_limit_minutes: null,
  question_count: null,
  shuffle_questions: true,
  show_correct_answers: false,
  scoring_mode: 'all_or_nothing',
  retake_fresh_draw: true,
  retake_cooldown_hours: null,
  retake_requires_unlock: false,
  leave_limit: 3,
  status: 'draft',
  active_question_count: 0,
  attempt_count: 0,
  pending_review_count: 0,
  my_latest_attempt: null,
  my_retake: null,
  created_at: null,
  updated_at: null,
  questions: [],
  scenarios: [],
  bank_ids: [],
  banks: [],
  draw_rules: [],
  drawable_unit_count: 0,
  ...over,
});

const topic = { id: 'topic1', name: 'Pumps', description: null, active: true, question_count: 0 };
const bank = {
  id: 'bank1',
  name: 'Pump operations bank',
  description: null,
  active: true,
  question_count: 0,
  active_question_count: 0,
  tests: [{ id: 't1', name: 'Hazmat Awareness' }],
  created_at: null,
  updated_at: null,
  questions: [],
  scenarios: [],
};

describe('KnowledgeTestsTab', () => {
  beforeEach(() => {
    for (const m of [
      list,
      get,
      create,
      update,
      addQuestion,
      listAttempts,
      getRequirementsEnhanced,
      listBanks,
      listCategories,
      getUsage,
      getBank,
      addBankQuestion,
      addScenario,
      createCategory,
      deleteBank,
    ])
      m.mockReset();
    list.mockResolvedValue([] as KnowledgeTest[]);
    listReviewQueue.mockReset().mockResolvedValue([]);
    get.mockResolvedValue(detail());
    create.mockResolvedValue(detail());
    update.mockResolvedValue(detail());
    addQuestion.mockResolvedValue(detail());
    listAttempts.mockResolvedValue([]);
    listRetakeUnlocks.mockReset().mockResolvedValue([]);
    deleteRetakeUnlock.mockReset().mockResolvedValue(undefined);
    listBanks.mockResolvedValue([]);
    listCategories.mockResolvedValue([]);
    getUsage.mockResolvedValue({ requirements: [], programs: [] });
    getRequirementsEnhanced.mockResolvedValue([
      { id: 'r1', name: 'Hazmat Exam', requirement_type: 'knowledge_test' },
      { id: 'r2', name: 'Annual hours', requirement_type: 'hours' },
    ]);
  });

  it('writes one question and one attempt in the singular', async () => {
    list.mockResolvedValue([detail({ active_question_count: 1, attempt_count: 1 })]);
    renderWithRouter(<KnowledgeTestsTab />);

    expect(await screen.findByText('1 active question · 1 attempt · pass at 70%')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('lists unused retake unlocks and withdraws one', async () => {
    const user = userEvent.setup();
    const unlock = {
      id: 'k1',
      test_id: 't1',
      user_id: 'u1',
      user_name: 'Sam Reader',
      unlocked_by: null,
      created_at: null,
    };
    list.mockResolvedValue([detail()]);
    listRetakeUnlocks.mockResolvedValue([
      { ...unlock, note: 'Was called out mid-test', used_by_attempt_id: null },
      { ...unlock, id: 'k2', user_name: 'Used Already', note: null, used_by_attempt_id: 'a9' },
    ]);
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(await screen.findByRole('button', { name: /questions & results/i }));

    const section = within(await screen.findByRole('region', { name: 'Unlocked retakes' }));
    expect(section.getByText('Sam Reader')).toBeInTheDocument();
    expect(section.getByText(/Was called out mid-test/)).toBeInTheDocument();
    expect(section.queryByText('Used Already')).not.toBeInTheDocument();

    await user.click(section.getByRole('button', { name: 'Withdraw' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(deleteRetakeUnlock).toHaveBeenCalledWith('t1', 'k1'));
    expect(listRetakeUnlocks).toHaveBeenCalledTimes(2);
  });

  it('creates a test omitting blank settings, then opens its editor', async () => {
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await screen.findByText('No knowledge tests yet');
    await user.click(screen.getAllByRole('button', { name: /new test/i })[0] ?? document.body);
    await user.type(screen.getByLabelText('Name'), 'Hazmat Awareness');
    await user.click(await screen.findByRole('checkbox', { name: 'Hazmat Exam' }));
    // Only knowledge-test requirements are offered.
    expect(screen.queryByRole('checkbox', { name: 'Annual hours' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith({
      name: 'Hazmat Awareness',
      description: undefined,
      instructions: undefined,
      requirement_ids: ['r1'],
      passing_score: undefined,
      time_limit_minutes: undefined,
      question_count: undefined,
      shuffle_questions: true,
      show_correct_answers: false,
      scoring_mode: 'all_or_nothing',
      bank_ids: [],
      draw_rules: [],
      retake_fresh_draw: true,
      retake_cooldown_hours: null,
      retake_requires_unlock: false,
      leave_limit: 3,
    });
    expect(await screen.findByRole('heading', { name: 'Questions' })).toBeInTheDocument();
  });

  it('sends an emptied leave limit as null, not the default', async () => {
    list.mockResolvedValue([]);
    create.mockResolvedValue(detail());
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await screen.findByText('No knowledge tests yet');
    await user.click(screen.getAllByRole('button', { name: /new test/i })[0] ?? document.body);
    await user.type(screen.getByLabelText('Name'), 'Practice');
    const limit = screen.getByLabelText('Submit after leaving this many times (optional)');
    expect(limit).toHaveValue(3);
    await user.clear(limit);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ leave_limit: null })));
  });

  it('adds a true/false question with its answer marked', async () => {
    list.mockResolvedValue([detail()]);
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(await screen.findByRole('button', { name: /questions & results/i }));
    await user.click(await screen.findByRole('button', { name: /add question/i }));
    await user.type(screen.getByLabelText('Question'), 'The ERG is revised every four years.');
    await user.selectOptions(screen.getByLabelText('Type'), 'true_false');
    await user.click(screen.getByLabelText('Option 2 is correct'));
    await user.click(screen.getByRole('button', { name: 'Save question' }));

    await waitFor(() => expect(addQuestion).toHaveBeenCalled());
    expect(addQuestion).toHaveBeenCalledWith('t1', {
      prompt: 'The ERG is revised every four years.',
      question_type: 'true_false',
      config: {},
      options: [
        { id: undefined, text: 'True', correct: false, image_url: null },
        { id: undefined, text: 'False', correct: true, image_url: null },
      ],
      explanation: null,
      points: 1,
      active: true,
      category_id: null,
      image_url: null,
      locked_progression: false,
      scenario_id: null,
      scenario_position: 0,
      scoring_mode: null,
    });
  });

  it('creates a test with multiple requirements, a bank quota, partial credit and retake rules', async () => {
    listBanks.mockResolvedValue([bank]);
    listCategories.mockResolvedValue([topic]);
    getRequirementsEnhanced.mockResolvedValue([
      { id: 'r1', name: 'Operator exam', requirement_type: 'knowledge_test', passing_score: 80 },
      { id: 'r2', name: 'Engineer exam', requirement_type: 'knowledge_test', passing_score: 90 },
    ]);
    getUsage.mockResolvedValue({
      requirements: [
        { id: 'r1', name: 'Operator exam' },
        { id: 'r2', name: 'Engineer exam' },
      ],
      programs: [
        { id: 'p1', name: 'Operator pipeline', requirement_id: 'r1', via: 'requirement' },
        { id: 'p2', name: 'Engineer pipeline', requirement_id: 'r2', via: 'requirement' },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await screen.findByText('No knowledge tests yet');
    await user.click(screen.getAllByRole('button', { name: /new test/i })[0] ?? document.body);
    await user.type(screen.getByLabelText('Name'), 'Pump operations');
    await user.click(await screen.findByRole('checkbox', { name: 'Operator exam (pass at 80%)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Engineer exam (pass at 90%)' }));
    await user.click(screen.getByRole('checkbox', { name: bank.name }));
    await user.click(screen.getByRole('button', { name: 'Add quota' }));
    await user.selectOptions(screen.getByLabelText('Quota bank'), 'bank1');
    await user.selectOptions(screen.getByLabelText('Quota topic'), 'topic1');
    await user.selectOptions(screen.getByLabelText('Quota question type'), 'numeric');
    await user.selectOptions(screen.getByLabelText('Scoring mode'), 'partial');
    await user.type(screen.getByLabelText('Cooldown in hours (optional)'), '12');
    await user.click(screen.getByRole('checkbox', { name: /require an officer unlock/i }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('link', { name: 'Operator pipeline' })).toHaveAttribute(
      'href',
      '/training/programs/p1'
    );
    expect(screen.getByRole('link', { name: 'Engineer pipeline' })).toHaveAttribute('href', '/training/programs/p2');
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        requirement_ids: ['r1', 'r2'],
        bank_ids: ['bank1'],
        scoring_mode: 'partial',
        draw_rules: [{ bank_id: 'bank1', category_id: 'topic1', question_type: 'numeric', count: 1 }],
        retake_cooldown_hours: 12,
        retake_requires_unlock: true,
      })
    );
  });

  it('creates a locked scenario with a chosen sort order', async () => {
    list.mockResolvedValue([detail()]);
    addScenario.mockResolvedValue(detail());
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(await screen.findByRole('button', { name: 'Questions & results' }));
    await user.click(await screen.findByRole('button', { name: 'Add scenario' }));
    await user.type(screen.getByLabelText('Title'), 'Arrival');
    await user.type(screen.getByLabelText(/sort order/i), '3');
    await user.click(screen.getByRole('checkbox', { name: /locked progression/i }));
    await user.click(screen.getByRole('button', { name: 'Save scenario' }));
    await waitFor(() => expect(addScenario).toHaveBeenCalledOnce());
    expect(addScenario).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({
        title: 'Arrival',
        sort_order: 3,
        locked_progression: true,
      })
    );
  });

  it('protects linked banks and keeps a bank question open on a save error', async () => {
    listBanks.mockResolvedValue([bank]);
    listCategories.mockResolvedValue([topic]);
    getBank.mockResolvedValue(bank);
    addBankQuestion.mockRejectedValue(new Error('Unable to save right now'));
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Question Banks & Topics' }));
    expect(await screen.findByText('In use · protected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Delete bank ${bank.name}` })).toBeDisabled();
    expect(deleteBank).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open bank' }));
    await user.click(await screen.findByRole('button', { name: 'Add question' }));
    await user.type(screen.getByLabelText('Question'), 'How much pressure?');
    await user.selectOptions(screen.getByLabelText('Type'), 'numeric');
    await user.selectOptions(screen.getByLabelText('Topic category'), 'topic1');
    await user.clear(screen.getByLabelText('Target value'));
    await user.type(screen.getByLabelText('Target value'), '125');
    await user.click(screen.getByRole('checkbox', { name: /require officer review/i }));
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to save right now');
    expect(screen.getByRole('dialog', { name: 'Add question' })).toBeInTheDocument();
    expect(addBankQuestion).toHaveBeenCalledOnce();
    expect(addBankQuestion).toHaveBeenCalledWith(
      'bank1',
      expect.objectContaining({
        question_type: 'numeric',
        category_id: 'topic1',
        config: { ...defaultQuestionConfig('numeric'), answer: 125, manual_review: true },
      })
    );
  });

  it('creates a topic from an empty library and opens the grading queue', async () => {
    createCategory.mockResolvedValue(topic);
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Question Banks & Topics' }));
    expect(await screen.findByText('No topics yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New topic' }));
    await user.type(screen.getByLabelText('Name'), topic.name);
    await user.click(screen.getByRole('button', { name: 'Save topic' }));
    await waitFor(() => expect(createCategory).toHaveBeenCalledOnce());
    expect(createCategory).toHaveBeenCalledWith({ name: 'Pumps', active: true, description: null });
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    expect(screen.getByRole('heading', { name: 'Grading Queue' })).toBeInTheDocument();
    expect(await screen.findByText('No attempts awaiting review.')).toBeInTheDocument();
  });
});

const reviewed = {
  points: 4,
  image_url: null,
  options: [],
  scenario: null,
  locked: false,
  explanation: null,
  correct_option_ids: [],
  correct: null,
  points_awarded: null,
  grading_status: 'pending',
  feedback: null,
} as const;
const questions: KnowledgeQuestionReviewed[] = [
  {
    ...reviewed,
    options: [],
    correct_option_ids: [],
    id: 'open',
    prompt: 'Describe the inspection',
    question_type: 'open_ended',
    config: { max_length: 400 },
    answer_key: { rubric: 'Explain the pressure and leak checks.' },
  },
  {
    ...reviewed,
    options: [],
    correct_option_ids: [],
    id: 'file',
    prompt: 'Demonstrate the inspection',
    question_type: 'file_upload',
    config: { accepted_kinds: ['image', 'video'], max_files: 2 },
    answer_key: { rubric: 'Show the complete equipment setup.' },
  },
  {
    ...reviewed,
    options: [],
    correct_option_ids: [],
    id: 'short',
    prompt: 'Name the check',
    question_type: 'short_text',
    config: { max_length: 60 },
    answer_key: { accepted_answers: ['pressure'] },
    grading_status: 'auto',
    points_awarded: 0,
    correct: false,
  },
  {
    ...reviewed,
    options: [],
    correct_option_ids: [],
    id: 'num',
    prompt: 'Give the pressure',
    question_type: 'numeric',
    config: { unit: 'psi' },
    answer_key: { answer: 60, unit: 'psi', tolerance: 2, tolerance_type: 'absolute' },
    grading_status: 'auto',
    points_awarded: 0,
    correct: false,
  },
];
const pendingAttempt: KnowledgeAttempt = {
  id: 'attempt1',
  test_id: 't1',
  user_id: 'member1',
  user_name: 'Sam Reader',
  test_name: 'Hazmat Awareness',
  status: 'pending_review',
  started_at: '2026-01-01T00:00:00Z',
  submitted_at: '2026-01-01T02:00:00Z',
  expires_at: null,
  reviewed_at: null,
  attempt_number: 1,
  credited: false,
  credit_note: null,
  leave_count: 0,
  leave_limit: 3,
  away_seconds: 0,
  ended_by_leaving: false,
  score: null,
  passed: null,
  points_earned: null,
  points_possible: null,
  questions: [],
  hidden_question_count: 0,
  pending_question_count: 2,
  seconds_remaining: null,
  open_leave_id: null,
  passing_score: 70,
  instructions: null,
  review: questions,
  answers: { open: 'I checked for leaks.', short: 'pressure check', num: 57 },
  evidence: [
    {
      id: 'photo',
      question_id: 'file',
      file_name: 'setup.png',
      content_type: 'image/png',
      file_size: 800,
      created_at: null,
    },
    {
      id: 'movie',
      question_id: 'file',
      file_name: 'check.mp4',
      content_type: 'video/mp4',
      file_size: 800,
      created_at: null,
    },
  ],
};

describe('officer grading queue', () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue([detail()]);
    listReviewQueue.mockReset().mockResolvedValue([pendingAttempt]);
    getAttempt.mockReset().mockResolvedValue(pendingAttempt);
    reviewAttempt.mockReset();
    listAttempts.mockReset().mockResolvedValue([]);
    createRetakeUnlock.mockReset().mockResolvedValue({ id: 'unlock1' });
  });

  it('grades text and file answers against rubrics, saves drafts and finalizes with requirement credit', async () => {
    const user = userEvent.setup();
    const drafted = {
      ...pendingAttempt,
      pending_question_count: 0,
      review: questions.map((q): KnowledgeQuestionReviewed =>
        q.grading_status === 'pending'
          ? { ...q, grading_status: 'officer', points_awarded: 4, feedback: 'Complete' }
          : q
      ),
    };
    reviewAttempt.mockResolvedValueOnce(drafted).mockResolvedValueOnce({
      ...drafted,
      status: 'submitted',
      score: 75,
      points_earned: 12,
      points_possible: 16,
      passed: true,
      credited: true,
    });
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    expect(await screen.findByText('Sam Reader · Hazmat Awareness')).toBeInTheDocument();
    expect(screen.getByText(/2 awaiting review/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /review attempt for Sam Reader/i }));
    const dialog = within(await screen.findByRole('dialog', { name: /review attempt: Sam Reader/i }));
    expect(dialog.getByDisplayValue('I checked for leaks.')).toBeDisabled();
    expect(dialog.getByText('Explain the pressure and leak checks.')).toBeInTheDocument();
    expect(dialog.getByText('Show the complete equipment setup.')).toBeInTheDocument();
    expect(dialog.getByRole('img', { name: 'Evidence: setup.png' })).toHaveAttribute(
      'src',
      '/attempts/attempt1/evidence/photo/download'
    );
    expect(dialog.getByLabelText('Evidence video: check.mp4')).toHaveAttribute(
      'src',
      '/attempts/attempt1/evidence/movie/download'
    );
    expect(dialog.getByRole('link', { name: 'Download check.mp4' })).toHaveAttribute('download', 'check.mp4');
    expect(dialog.getByRole('button', { name: 'Finalize attempt' })).toBeDisabled();
    for (const [index, enter] of dialog.getAllByRole('button', { name: 'Enter grade' }).entries()) {
      await user.click(enter);
      await user.type(dialog.getByRole('spinbutton', { name: `Points for question ${index + 1}` }), '4');
      await user.type(dialog.getByRole('textbox', { name: `Officer feedback for question ${index + 1}` }), 'Complete');
    }
    await user.click(dialog.getByRole('button', { name: 'Save draft' }));
    expect(await dialog.findByText('Draft grades saved.')).toBeInTheDocument();
    expect(reviewAttempt).toHaveBeenNthCalledWith(1, 'attempt1', {
      grades: { open: { points_awarded: 4, feedback: 'Complete' }, file: { points_awarded: 4, feedback: 'Complete' } },
      finalize: false,
    });
    await user.click(dialog.getByRole('button', { name: 'Finalize attempt' }));
    await user.click(await screen.findByRole('button', { name: 'Finalize' }));
    expect(await dialog.findByText('Passed — 75%')).toBeInTheDocument();
    expect(dialog.getByText('Requirement credit recorded.')).toBeInTheDocument();
    expect(reviewAttempt).toHaveBeenNthCalledWith(2, 'attempt1', { grades: {}, finalize: true });
    expect(screen.getByText('No attempts awaiting review.')).toBeInTheDocument();
  });

  it('filters to submitted attempts, regrades short text and numeric answers, and unlocks a retake', async () => {
    const user = userEvent.setup();
    const failed: KnowledgeAttempt = {
      ...pendingAttempt,
      id: 'failed1',
      attempt_number: 2,
      status: 'submitted',
      score: 0,
      passed: false,
      points_earned: 0,
      points_possible: 8,
      pending_question_count: 0,
      review: questions.slice(2),
    };
    const edited = {
      ...failed,
      score: 50,
      points_earned: 4,
      review: failed.review?.map((q): KnowledgeQuestionReviewed => ({
        ...q,
        grading_status: 'officer',
        points_awarded: 2,
        auto_points: 0,
        feedback: 'Within operational tolerance',
      })),
    };
    listAttempts.mockResolvedValue([failed]);
    getAttempt.mockResolvedValue(failed);
    reviewAttempt.mockResolvedValue(edited);
    const { unmount } = renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    await user.selectOptions(await screen.findByLabelText('Filter by test'), 't1');
    expect(listAttempts).toHaveBeenCalledWith('t1');
    await user.click(await screen.findByRole('button', { name: /review attempt.*attempt 2/i }));
    const dialog = within(await screen.findByRole('dialog', { name: /review attempt: Sam Reader/i }));
    expect(dialog.getByText('Accepted answers: pressure')).toBeInTheDocument();
    expect(dialog.getByText(/Target: 60 psi/)).toBeInTheDocument();
    for (const [index, button] of dialog.getAllByRole('button', { name: 'Override automatic grade' }).entries()) {
      await user.click(button);
      const field = dialog.getByRole('spinbutton', { name: `Points for question ${index + 1}` });
      await user.clear(field);
      await user.type(field, index === 0 ? '5' : '2');
      await user.type(
        dialog.getByRole('textbox', { name: `Officer feedback for question ${index + 1}` }),
        'Within operational tolerance'
      );
    }
    await user.click(dialog.getByRole('button', { name: 'Save regrade' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Enter points between 0 and 4');
    expect(reviewAttempt).not.toHaveBeenCalled();
    const first = dialog.getByRole('spinbutton', { name: 'Points for question 1' });
    await user.clear(first);
    await user.type(first, '2');
    await user.click(dialog.getByRole('button', { name: 'Save regrade' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Save regrade?' });
    await user.click(within(confirmation).getByRole('button', { name: 'Save regrade' }));
    expect(await dialog.findByText('Not passed — 50%')).toBeInTheDocument();
    expect(dialog.getAllByText('Original automatic grade: 0 of 4 points')).toHaveLength(2);
    expect(reviewAttempt).toHaveBeenCalledWith('failed1', {
      grades: {
        short: { points_awarded: 2, feedback: 'Within operational tolerance' },
        num: { points_awarded: 2, feedback: 'Within operational tolerance' },
      },
      finalize: false,
    });
    await user.click(dialog.getByRole('button', { name: /close/i }));
    unmount();
    getAttempt.mockResolvedValue(edited);
    listAttempts.mockResolvedValue([edited]);
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    await user.selectOptions(await screen.findByLabelText('Filter by test'), 't1');
    await user.click(await screen.findByRole('button', { name: /review attempt.*attempt 2/i }));
    const reopened = within(await screen.findByRole('dialog', { name: /review attempt: Sam Reader/i }));
    expect(reopened.getAllByText('Original automatic grade: 0 of 4 points')).toHaveLength(2);
    await user.click(reopened.getByRole('button', { name: /close/i }));
    await user.click(screen.getByRole('button', { name: /unlock retake for Sam Reader/i }));
    const unlock = within(screen.getByRole('dialog', { name: 'Unlock retake' }));
    await user.type(unlock.getByLabelText('Retake note (optional)'), 'Repeat with a trainer');
    await user.click(unlock.getByRole('button', { name: 'Confirm unlock' }));
    expect(await screen.findByText('Retake unlocked for Sam Reader on Hazmat Awareness.')).toBeInTheDocument();
    expect(createRetakeUnlock).toHaveBeenCalledWith('t1', { user_id: 'member1', note: 'Repeat with a trainer' });
  });

  it('unlocks a retake for a member who already passed', async () => {
    list.mockResolvedValue([detail({ retake_requires_unlock: true })]);
    listAttempts.mockResolvedValue([{ ...pendingAttempt, status: 'submitted', passed: true, score: 90 }]);
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    await user.selectOptions(await screen.findByLabelText('Filter by test'), 't1');
    await user.click(await screen.findByRole('button', { name: /unlock retake for Sam Reader/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm unlock' }));
    expect(await screen.findByText('Retake unlocked for Sam Reader on Hazmat Awareness.')).toBeInTheDocument();
    expect(createRetakeUnlock).toHaveBeenCalledWith('t1', { user_id: 'member1', note: null });
  });

  it('distinguishes a failed queue load from an empty queue and retries', async () => {
    listReviewQueue.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    renderWithRouter(<KnowledgeTestsTab />);
    await user.click(screen.getByRole('button', { name: 'Grading Queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
    expect(screen.queryByText('No attempts awaiting review.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No attempts awaiting review.')).toBeInTheDocument();
  });
});

describe('questionProblem', () => {
  it('names what is missing', () => {
    expect(questionProblem(newQuestion())).toBe('Write the question');
    const q = {
      ...newQuestion(),
      prompt: 'Q',
      options: [
        { text: 'a', correct: true },
        { text: 'A', correct: false },
      ],
    };
    expect(questionProblem(q)).toBe('Two options have the same text');
    const none = {
      ...q,
      options: [
        { text: 'a', correct: false },
        { text: 'b', correct: false },
      ],
    };
    expect(questionProblem(none)).toBe('Mark the one correct answer');
    expect(questionProblem({ ...none, type: 'multiple_choice' })).toBe('Mark at least one correct answer');
    expect(
      questionProblem({
        ...q,
        options: [
          { text: 'a', correct: true },
          { text: 'b', correct: false },
        ],
      })
    ).toBeNull();
  });
});
