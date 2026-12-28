import type { Page, Route } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import type {
  KnowledgeAnswer,
  KnowledgeAttempt,
  KnowledgeAttemptSummary,
  KnowledgeBank,
  KnowledgeCategory,
  KnowledgeDrawRuleWrite,
  KnowledgeQuestionAdmin,
  KnowledgeQuestionDelivered,
  KnowledgeQuestionReviewed,
  KnowledgeQuestionWrite,
  KnowledgeRetakeStatus,
  KnowledgeReviewQueueItem,
  KnowledgeScenarioAdmin,
  KnowledgeScenarioDelivered,
  KnowledgeScenarioWrite,
  KnowledgeTest,
  KnowledgeTestCreate,
  KnowledgeTestDetail,
  KnowledgeTestUpdate,
} from '../../../frontend/src/types/knowledgeTest';
import { zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Online knowledge tests, shared by the officer guide (16-training-07), the
 * member guide (6-member-10) and short 8BX.
 *
 * A small stand-in for `api/v1/endpoints/knowledge_tests.py`, written from it
 * on 2026-12-18. No schema in `schemas/knowledge_test.py` uses an alias
 * generator, so every body is snake_case, and each response is typed with the
 * frontend's own interfaces. The rules it mirrors are the backend's:
 *
 * - A member's card counts the questions on their paper (`_paper_size`); an
 *   officer's counts the active questions.
 * - The pass mark falls back to the first linked requirement that has one
 *   (`_effective_passing`), so a test with no passing score of its own shows
 *   the first requirement's.
 * - A locked scenario shows its questions one at a time, and an answered one
 *   is locked (`_visible`, `_is_answer_locked`).
 * - An answered open-ended question is graded by an officer: submitting
 *   leaves the attempt `pending_review`, with no score, pass or credit
 *   (`grade_question`, `_finalize`). Finalizing scores earned over possible
 *   points, rounded to two places (`score_percent`), and passes at or above
 *   the mark frozen on the attempt.
 * - A pending attempt blocks a retake (`retake_status`), which is why its
 *   card has no Start button.
 *
 * Every name is invented. Members are at example.com.
 */

const uuid = (n: number) => `5e1d0c2a-7b3f-4c8e-9a6d-${String(n).padStart(12, '0')}`;
const DAY = 86_400_000;
const at = (days: number, hour: number, minute = 0) =>
  zoned(new Date(zoneDay(0).getTime() + days * DAY), hour, minute).toISOString();

export const ORG = uuid(1);

/** The member who sits the test. The officer is the E2E fixture user, Alex Tester. */
export const MEMBER = {
  ...TEST_USER,
  id: uuid(2),
  username: 'jreyes',
  email: 'jreyes@example.com',
  first_name: 'Jordan',
  last_name: 'Reyes',
};
export const MEMBER_NAME = 'Jordan Reyes';

/** The seeded Member position's everyday grants: no training.manage. */
export const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

export const REQUIREMENTS = [
  { id: uuid(11), name: 'Radio Procedures (annual)', passing_score: 80 },
  { id: uuid(12), name: 'Driver Operator: Radio Module', passing_score: 70 },
  { id: uuid(13), name: 'Hazmat Awareness (annual)', passing_score: 70 },
];
const [RADIO_REQ, DRIVER_REQ, HAZMAT_REQ] = REQUIREMENTS as [
  (typeof REQUIREMENTS)[number],
  (typeof REQUIREMENTS)[number],
  (typeof REQUIREMENTS)[number],
];

const requirementRow = (r: (typeof REQUIREMENTS)[number]) => ({
  id: r.id,
  organization_id: ORG,
  name: r.name,
  description: null,
  requirement_type: 'knowledge_test',
  source: 'department',
  registry_name: null,
  registry_code: null,
  is_editable: true,
  allows_external_credit: false,
  training_type: null,
  required_hours: null,
  required_courses: null,
  required_shifts: null,
  required_calls: null,
  required_transports: null,
  required_refusals: null,
  evaluation_excludes_lowest_rating: false,
  required_call_types: null,
  required_skills: null,
  checklist_items: null,
  passing_score: r.passing_score,
  max_attempts: null,
  recency_days: null,
  frequency: 'annual',
  time_limit_days: null,
  applies_to_all: true,
  required_positions: null,
  required_roles: null,
  active: true,
  created_at: at(-120, 9),
  updated_at: at(-120, 9),
  created_by: null,
});

export const BANK: KnowledgeBank = {
  id: uuid(21),
  name: 'Radio Terminology',
  description: 'Plain-language radio terms and the department’s unit call signs.',
  active: true,
  question_count: 12,
  active_question_count: 12,
  tests: [],
  created_at: at(-60, 10),
  updated_at: at(-30, 10),
};

const CATEGORIES: KnowledgeCategory[] = [
  { id: uuid(31), name: 'Radio', description: null, active: true, question_count: 12 },
  { id: uuid(32), name: 'Incident command', description: null, active: true, question_count: 4 },
];

// ----------------------------------------------------------- the seeded paper

export const RADIO_TEST_ID = uuid(41);
export const RADIO_TEST_NAME = 'Radio and Staging Procedures';
export const ATTEMPT_ID = uuid(51);

const SCENARIO: KnowledgeScenarioDelivered = {
  id: uuid(61),
  title: 'Dispatch: structure fire, 412 Birch Lane',
  narrative:
    'Engine 1, Engine 2 and Truck 1 respond to a kitchen fire at 412 Birch Lane. ' +
    'Dispatch reports smoke from the second floor. Engine 1 arrives first and names the incident Birch Command.',
  image_url: null,
  locked: true,
};

interface Entry {
  id: string;
  prompt: string;
  question_type: 'single_choice' | 'open_ended';
  options: { id: string; text: string; correct: boolean }[];
  points: number;
  scenario: KnowledgeScenarioDelivered | null;
  rubric: string | null;
}

export const PAPER: Entry[] = [
  {
    id: uuid(71),
    prompt: 'What does “Mayday” mean on the fireground?',
    question_type: 'single_choice',
    options: [
      { id: 'a', text: 'A firefighter is in trouble and needs help now', correct: true },
      { id: 'b', text: 'The crew is leaving the building', correct: false },
      { id: 'c', text: 'Command wants a status report', correct: false },
    ],
    points: 2,
    scenario: null,
    rubric: null,
  },
  {
    id: uuid(72),
    prompt: 'Engine 2 is second due. Where should it stage?',
    question_type: 'single_choice',
    options: [
      { id: 'a', text: 'Level 1 staging, at the last hydrant before the scene', correct: true },
      { id: 'b', text: 'In the driveway, behind Engine 1', correct: false },
      { id: 'c', text: 'Wherever the officer can see the fire', correct: false },
    ],
    points: 2,
    scenario: SCENARIO,
    rubric: null,
  },
  {
    id: uuid(73),
    prompt: 'Command sends Engine 2 to the rear of the house. Write the report you give Command when you get there.',
    question_type: 'open_ended',
    options: [],
    points: 4,
    scenario: SCENARIO,
    rubric:
      'Full marks: names the side (Charlie), says what is showing, and gives an action or a need. ' +
      'Take a point off for each one missing.',
  },
];

/** Jordan's answers, as the attempt page saves them. */
export const ANSWERS: Record<string, KnowledgeAnswer> = {
  [uuid(71)]: ['a'],
  [uuid(72)]: ['a'],
  [uuid(73)]:
    'Engine 2 to Birch Command. Side Charlie: fire showing from a second floor window. ' +
    'Stretching a line to the rear door.',
};
export const OPEN_ENDED_ID = uuid(73);

interface Result {
  points_possible: number;
  points_awarded: number | null;
  correct: boolean | null;
  status: 'auto' | 'pending' | 'officer';
  feedback?: string | null;
}

const answered = (value: KnowledgeAnswer | undefined) =>
  value !== undefined &&
  (typeof value === 'string' ? value.trim() !== '' : Array.isArray(value) ? value.length > 0 : true);

/** `grade_question` for the two types on this paper. */
function grade(entry: Entry, value: KnowledgeAnswer | undefined): Result {
  if (entry.question_type === 'open_ended') {
    return answered(value)
      ? { points_possible: entry.points, points_awarded: null, correct: null, status: 'pending' }
      : { points_possible: entry.points, points_awarded: 0, correct: false, status: 'auto' };
  }
  const right = entry.options.filter((o) => o.correct).map((o) => o.id);
  const exact = Array.isArray(value) && value.length === right.length && value.every((v) => right.includes(String(v)));
  return { points_possible: entry.points, points_awarded: exact ? entry.points : 0, correct: exact, status: 'auto' };
}

// ----------------------------------------------------------------- the bench

export type Viewer = 'officer' | 'member';

interface Attempt {
  status: 'none' | 'in_progress' | 'pending_review' | 'submitted';
  answers: Record<string, KnowledgeAnswer>;
  results: Record<string, Result>;
  started_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  score: number | null;
  passed: boolean | null;
  points_earned: number | null;
  points_possible: number | null;
}

export interface Write {
  method: string;
  path: string;
  body: unknown;
}

export interface Bench {
  viewer: Viewer;
  attempt: Attempt;
  /** The officer's new test, once created. */
  draft: KnowledgeTestDetail | null;
  writes: Write[];
  /** Answer sets as `PUT /attempts/{id}/answers` received them. */
  saves: Record<string, unknown>[];
  /** Ids of the times the member left the open attempt, as `POST …/leave` received them. */
  leaves: string[];
  /** The leave that `POST …/return` has not ended yet. */
  away: string | null;
}

/**
 * `pending`: Jordan submitted yesterday afternoon and the open-ended answer
 * waits on an officer. `fresh`: Jordan has not started it.
 */
export function bench(start: 'fresh' | 'pending'): Bench {
  const attempt: Attempt =
    start === 'fresh'
      ? {
          status: 'none',
          answers: {},
          results: {},
          started_at: at(0, 9),
          submitted_at: null,
          reviewed_at: null,
          score: null,
          passed: null,
          points_earned: null,
          points_possible: null,
        }
      : {
          status: 'pending_review',
          answers: { ...ANSWERS },
          results: Object.fromEntries(PAPER.map((q) => [q.id, grade(q, ANSWERS[q.id])])),
          started_at: at(-1, 15, 2),
          submitted_at: at(-1, 15, 21),
          reviewed_at: null,
          score: null,
          passed: null,
          points_earned: null,
          points_possible: null,
        };
  return {
    viewer: 'member',
    attempt,
    draft: null,
    writes: [],
    saves: [],
    leaves: [],
    away: null,
  };
}

/** A new test's default: the third leave submits it. */
const LEAVE_LIMIT = 3;

const RADIO_REQUIREMENTS = [RADIO_REQ, DRIVER_REQ];

function summary(b: Bench): KnowledgeAttemptSummary {
  const a = b.attempt;
  return {
    id: ATTEMPT_ID,
    test_id: RADIO_TEST_ID,
    user_id: MEMBER.id,
    user_name: MEMBER_NAME,
    status: a.status === 'none' ? 'in_progress' : a.status,
    attempt_number: 1,
    started_at: a.started_at,
    expires_at: null,
    submitted_at: a.submitted_at,
    score: a.score,
    passed: a.passed,
    credited: a.status === 'submitted' && a.passed === true,
    credit_note: null,
    reviewed_at: a.reviewed_at,
    leave_count: b.leaves.length,
    away_seconds: b.leaves.length * 5,
    leave_limit: LEAVE_LIMIT,
    ended_by_leaving: false,
  };
}

const testBase = (over: Partial<KnowledgeTest> & Pick<KnowledgeTest, 'id' | 'name'>): KnowledgeTest => ({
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
  leave_limit: LEAVE_LIMIT,
  status: 'published',
  active_question_count: 0,
  attempt_count: 0,
  pending_review_count: 0,
  my_latest_attempt: null,
  my_retake: { can_start: true, reason: null, available_at: null, needs_unlock: false },
  created_at: at(-90, 10),
  updated_at: at(-30, 10),
  ...over,
});

const linked = (reqs: (typeof REQUIREMENTS)[number][]) => ({
  requirement_ids: reqs.map((r) => r.id),
  requirements: reqs.map(({ id, name }) => ({ id, name })),
  requirement_id: reqs[0]?.id ?? null,
  requirement_name: reqs[0]?.name ?? null,
});

function radioTest(b: Bench): KnowledgeTest {
  const officer = b.viewer === 'officer';
  const a = b.attempt;
  const retake: KnowledgeRetakeStatus =
    a.status === 'pending_review'
      ? {
          can_start: false,
          reason: 'Your last attempt is awaiting an officer’s review',
          available_at: null,
          needs_unlock: false,
        }
      : { can_start: true, reason: null, available_at: null, needs_unlock: false };
  return testBase({
    id: RADIO_TEST_ID,
    name: RADIO_TEST_NAME,
    description: 'Radio terms, staging, and the reports Command expects.',
    ...linked(RADIO_REQUIREMENTS),
    effective_passing_score: RADIO_REQ.passing_score,
    active_question_count: PAPER.length,
    attempt_count: officer ? 6 : 0,
    pending_review_count: officer && a.status === 'pending_review' ? 1 : 0,
    my_latest_attempt: officer || a.status === 'none' ? null : summary(b),
    my_retake: officer
      ? {
          can_start: true,
          reason: null,
          available_at: null,
          needs_unlock: false,
        }
      : retake,
  });
}

/** Two more of Jordan's tests, to show the cards that say when a retake opens. */
function otherTests(b: Bench): KnowledgeTest[] {
  const officer = b.viewer === 'officer';
  const sat = (id: number, test: string, days: number, score: number): KnowledgeAttemptSummary => ({
    id: uuid(id),
    test_id: test,
    user_id: MEMBER.id,
    user_name: MEMBER_NAME,
    status: 'submitted',
    attempt_number: 1,
    started_at: at(days, 18, 5),
    expires_at: null,
    submitted_at: at(days, 18, 40),
    score,
    passed: false,
    credited: false,
    credit_note: null,
    reviewed_at: null,
    leave_count: 0,
    away_seconds: 0,
    leave_limit: LEAVE_LIMIT,
    ended_by_leaving: false,
  });
  return [
    testBase({
      id: uuid(42),
      name: 'Pump Operations',
      description: 'Hydraulics and friction loss.',
      ...linked([DRIVER_REQ]),
      effective_passing_score: DRIVER_REQ.passing_score,
      time_limit_minutes: 45,
      retake_cooldown_hours: 72,
      active_question_count: 25,
      attempt_count: officer ? 9 : 0,
      my_latest_attempt: officer ? null : sat(52, uuid(42), -1, 64),
      // Submitted yesterday at 6:40 PM with a 72-hour cooldown.
      my_retake: officer
        ? null
        : {
            can_start: false,
            reason: 'The retake cooldown has not passed',
            available_at: at(2, 18, 40),
            needs_unlock: false,
          },
    }),
    testBase({
      id: uuid(43),
      name: 'Hazmat Awareness Refresher',
      description: 'Recognition, isolation and notification.',
      ...linked([HAZMAT_REQ]),
      retake_requires_unlock: true,
      active_question_count: 20,
      attempt_count: officer ? 14 : 0,
      my_latest_attempt: officer ? null : sat(53, uuid(43), -9, 55),
      my_retake: officer
        ? null
        : { can_start: false, reason: 'An officer must unlock a retake', available_at: null, needs_unlock: true },
    }),
  ];
}

// --------------------------------------------------------- the officer's test

export const NEW_TEST_ID = uuid(44);

function unitsOf(d: KnowledgeTestDetail): number {
  const own = d.questions.filter((q) => q.active && !q.scenario_id).length;
  const scenarios = d.scenarios.filter((s) => s.active && s.question_ids.length > 0).length;
  return own + scenarios + (d.bank_ids.includes(BANK.id) ? BANK.active_question_count : 0);
}

function settle(d: KnowledgeTestDetail): KnowledgeTestDetail {
  const reqs = REQUIREMENTS.filter((r) => d.requirement_ids.includes(r.id)).sort(
    (x, y) => d.requirement_ids.indexOf(x.id) - d.requirement_ids.indexOf(y.id)
  );
  const firstMark = reqs.find((r) => r.passing_score !== null)?.passing_score;
  const own = d.questions.filter((q) => q.active).length;
  return {
    ...d,
    ...linked(reqs),
    effective_passing_score: d.passing_score ?? firstMark ?? 70,
    banks: d.bank_ids.includes(BANK.id) ? [{ id: BANK.id, name: BANK.name }] : [],
    active_question_count: own + (d.bank_ids.includes(BANK.id) ? BANK.active_question_count : 0),
    drawable_unit_count: unitsOf(d),
  };
}

const rulesOf = (rules: KnowledgeDrawRuleWrite[] | null | undefined) =>
  (rules ?? []).map((r, i) => ({
    id: uuid(90 + i),
    sort_order: i,
    bank_id: r.bank_id ?? null,
    category_id: r.category_id ?? null,
    question_type: r.question_type ?? null,
    count: r.count,
  }));

function created(body: KnowledgeTestCreate): KnowledgeTestDetail {
  return settle({
    ...testBase({ id: NEW_TEST_ID, name: body.name, created_at: at(0, 10), updated_at: at(0, 10) }),
    status: 'draft',
    my_retake: { can_start: true, reason: null, available_at: null, needs_unlock: false },
    description: body.description ?? null,
    instructions: body.instructions ?? null,
    passing_score: body.passing_score ?? null,
    time_limit_minutes: body.time_limit_minutes ?? null,
    question_count: body.question_count ?? null,
    shuffle_questions: body.shuffle_questions ?? true,
    show_correct_answers: body.show_correct_answers ?? false,
    scoring_mode: body.scoring_mode ?? 'all_or_nothing',
    retake_fresh_draw: body.retake_fresh_draw ?? true,
    retake_cooldown_hours: body.retake_cooldown_hours ?? null,
    retake_requires_unlock: body.retake_requires_unlock ?? false,
    leave_limit: body.leave_limit === undefined ? LEAVE_LIMIT : body.leave_limit,
    requirement_ids: body.requirement_ids ?? [],
    bank_ids: body.bank_ids ?? [],
    banks: [],
    draw_rules: rulesOf(body.draw_rules),
    questions: [],
    scenarios: [],
    drawable_unit_count: 0,
  });
}

function updated(d: KnowledgeTestDetail, body: KnowledgeTestUpdate): KnowledgeTestDetail {
  return settle({
    ...d,
    ...(body.status ? { status: body.status } : {}),
    ...(body.requirement_ids ? { requirement_ids: body.requirement_ids } : {}),
    ...(body.bank_ids ? { bank_ids: body.bank_ids } : {}),
    ...(body.draw_rules ? { draw_rules: rulesOf(body.draw_rules) } : {}),
    updated_at: at(0, 10, 30),
  });
}

function addScenario(d: KnowledgeTestDetail, body: KnowledgeScenarioWrite): KnowledgeTestDetail {
  const scenario: KnowledgeScenarioAdmin = {
    id: uuid(100 + d.scenarios.length),
    test_id: d.id,
    bank_id: null,
    title: body.title,
    narrative: body.narrative ?? null,
    image_url: body.image_url ?? null,
    category_id: body.category_id ?? null,
    locked_progression: body.locked_progression ?? false,
    sort_order: body.sort_order ?? d.scenarios.length,
    active: body.active ?? true,
    question_ids: [],
  };
  return settle({ ...d, scenarios: [...d.scenarios, scenario] });
}

function addQuestion(d: KnowledgeTestDetail, body: KnowledgeQuestionWrite): KnowledgeTestDetail {
  const id = uuid(110 + d.questions.length);
  const options = (body.options ?? []).map((o, i) => ({
    id: o.id ?? `o${i + 1}`,
    text: o.text,
    correct: o.correct ?? false,
    image_url: o.image_url ?? null,
  }));
  const question = {
    id,
    test_id: d.id,
    bank_id: null,
    prompt: body.prompt,
    question_type: body.question_type,
    options,
    config: body.config ?? {},
    explanation: body.explanation ?? null,
    points: body.points ?? 1,
    sort_order: d.questions.length,
    active: body.active ?? true,
    category_id: body.category_id ?? null,
    scenario_id: body.scenario_id ?? null,
    scenario_position: body.scenario_position ?? 0,
    scoring_mode: body.scoring_mode ?? null,
    locked_progression: body.locked_progression ?? false,
    image_url: body.image_url ?? null,
  } as KnowledgeQuestionAdmin;
  const scenarios = d.scenarios.map((s) =>
    s.id === question.scenario_id ? { ...s, question_ids: [...s.question_ids, id] } : s
  );
  return settle({ ...d, questions: [...d.questions, question], scenarios });
}

// ------------------------------------------------------------- the attempt

const lockedScenarios = new Set(PAPER.filter((q) => q.scenario?.locked).map((q) => q.scenario?.id ?? ''));

/** `_visible`: a locked scenario shows its next question once the one before is answered. */
function visible(answers: Record<string, KnowledgeAnswer>): [Entry[], number] {
  const blocked = new Set<string>();
  const shown: Entry[] = [];
  let hidden = 0;
  for (const q of PAPER) {
    const sid = q.scenario?.id ?? '';
    if (blocked.has(sid)) {
      hidden += 1;
      continue;
    }
    shown.push(q);
    if (lockedScenarios.has(sid) && answers[q.id] === undefined) blocked.add(sid);
  }
  return [shown, hidden];
}

const isLocked = (q: Entry, answers: Record<string, KnowledgeAnswer>) =>
  answers[q.id] !== undefined && lockedScenarios.has(q.scenario?.id ?? '');

function shared(q: Entry, answers: Record<string, KnowledgeAnswer>) {
  return {
    id: q.id,
    prompt: q.prompt,
    options: q.options.map(({ id, text }) => ({ id, text })),
    points: q.points,
    image_url: null,
    scenario: q.scenario,
    locked_progression: false,
    locked: isLocked(q, answers),
  };
}

function delivered(q: Entry, answers: Record<string, KnowledgeAnswer>): KnowledgeQuestionDelivered {
  return q.question_type === 'open_ended'
    ? { ...shared(q, answers), question_type: 'open_ended', config: { max_length: 2000 } }
    : { ...shared(q, answers), question_type: 'single_choice', config: {} };
}

function reviewed(q: Entry, a: Attempt, officer: boolean): KnowledgeQuestionReviewed {
  const r = a.results[q.id];
  const common = {
    ...shared(q, a.answers),
    correct: r?.correct ?? null,
    points_awarded: r?.points_awarded ?? null,
    grading_status: r?.status ?? null,
    feedback: r?.feedback ?? null,
    correct_option_ids: q.options.filter((o) => o.correct).map((o) => o.id),
    explanation: null,
  };
  // answer_key(): the rubric for a manual type, and only to an officer.
  return q.question_type === 'open_ended'
    ? {
        ...common,
        question_type: 'open_ended',
        config: { max_length: 2000 },
        answer_key: officer ? { rubric: q.rubric } : {},
      }
    : { ...common, question_type: 'single_choice', config: {}, answer_key: {} };
}

function attemptBody(b: Bench): KnowledgeAttempt {
  const a = b.attempt;
  const officer = b.viewer === 'officer';
  const open = a.status === 'in_progress';
  // SEC rule in _attempt_response: an officer sees the review once submitted;
  // the member only once final and only if the test shows answers (it does not).
  const review = officer && !open ? PAPER.map((q) => reviewed(q, a, true)) : null;
  const [shown, hidden] = open ? visible(a.answers) : [PAPER, 0];
  return {
    ...summary(b),
    test_name: RADIO_TEST_NAME,
    instructions: 'Answer every question. The scenario shows one question at a time.',
    passing_score: RADIO_REQ.passing_score,
    points_earned: a.points_earned,
    points_possible: a.points_possible,
    answers: a.answers,
    questions: review ? [] : shown.map((q) => delivered(q, a.answers)),
    review,
    hidden_question_count: hidden,
    pending_question_count: Object.values(a.results).filter((r) => r.status === 'pending').length,
    evidence: [],
    seconds_remaining: null,
    open_leave_id: b.away,
  };
}

function save(b: Bench, incoming: Record<string, KnowledgeAnswer | null>): string | null {
  const a = b.attempt;
  const next: Record<string, KnowledgeAnswer> = {};
  for (const q of PAPER) {
    const value = incoming[q.id];
    if (isLocked(q, a.answers)) {
      const kept = a.answers[q.id];
      if (q.id in incoming && JSON.stringify(value) !== JSON.stringify(kept))
        return 'A locked answer cannot be changed';
      if (kept !== undefined) next[q.id] = kept;
      continue;
    }
    if (value !== null && value !== undefined && answered(value)) next[q.id] = value;
  }
  const group = PAPER.filter((q) => q.scenario?.locked).map((q) => next[q.id] !== undefined);
  if (group.some((later, i) => i > 0 && later && !group[i - 1])) return 'Answer this scenario’s questions in order';
  a.answers = next;
  return null;
}

function close(a: Attempt) {
  const results = Object.values(a.results);
  const earned = results.reduce((t, r) => t + (r.points_awarded ?? 0), 0);
  const possible = results.reduce((t, r) => t + r.points_possible, 0);
  a.points_earned = earned;
  a.points_possible = possible;
  a.score = possible ? Math.round((earned / possible) * 100 * 100) / 100 : 0;
  a.passed = a.score >= RADIO_REQ.passing_score;
  a.status = 'submitted';
}

// ----------------------------------------------------------------- routing

const conflict = (route: Route, detail: string) => json(route, { detail }, 409);

/**
 * Serve the knowledge-test API, the requirement picker and `/auth/me` for
 * whichever of the two people `b.viewer` names. Install after signIn so these
 * routes win over the E2E fixtures.
 */
export async function serve(page: Page, b: Bench, officerPermissions: string[]): Promise<void> {
  await page.route('**/api/v1/auth/me', (route) =>
    json(
      route,
      b.viewer === 'officer'
        ? { ...TEST_USER, permissions: officerPermissions }
        : { ...MEMBER, permissions: MEMBER_PERMISSIONS }
    )
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/training/programs/requirements**', (route) =>
    json(route, REQUIREMENTS.map(requirementRow))
  );
  await page.route('**/api/v1/training/knowledge-test**', async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1\/training/, '');
    const body: unknown = method === 'GET' || method === 'DELETE' ? null : (request.postDataJSON() as unknown);
    if (method !== 'GET') b.writes.push({ method, path, body });
    const officer = b.viewer === 'officer';
    const a = b.attempt;

    if (path === '/knowledge-test-library/banks') return json(route, [BANK]);
    if (path === '/knowledge-test-library/categories') return json(route, CATEGORIES);

    if (path === '/knowledge-tests' && method === 'GET') {
      const tests = [radioTest(b), ...otherTests(b)];
      if (officer && b.draft) tests.unshift(b.draft);
      return json(route, tests);
    }
    if (path === '/knowledge-tests' && method === 'POST') {
      b.draft = created(body as KnowledgeTestCreate);
      return json(route, b.draft, 201);
    }
    if (path === '/knowledge-tests/review-queue') {
      const queue: KnowledgeReviewQueueItem[] =
        a.status === 'pending_review' ? [{ ...summary(b), test_name: RADIO_TEST_NAME, pending_question_count: 1 }] : [];
      return json(route, queue);
    }

    if (path === `/knowledge-tests/attempts/${ATTEMPT_ID}` && method === 'GET') return json(route, attemptBody(b));
    if (path === `/knowledge-tests/attempts/${ATTEMPT_ID}/answers` && method === 'PUT') {
      if (a.status !== 'in_progress') return conflict(route, 'This attempt has already been submitted');
      const answers = (body as { answers: Record<string, KnowledgeAnswer | null> }).answers;
      b.saves.push(answers);
      const refused = save(b, answers);
      return refused ? conflict(route, refused) : json(route, attemptBody(b));
    }
    if (/\/attempts\/[^/]+\/(leave|return)$/.test(path) && method === 'POST') {
      const { leave_id: id } = body as { leave_id: string };
      if (path.endsWith('/return')) b.away = b.away === id ? null : b.away;
      else if (a.status === 'in_progress' && !b.away && !b.leaves.includes(id)) {
        b.leaves.push(id);
        b.away = id;
      }
      return json(route, attemptBody(b));
    }
    if (path === `/knowledge-tests/attempts/${ATTEMPT_ID}/submit` && method === 'POST') {
      if (a.status === 'in_progress') {
        a.results = Object.fromEntries(PAPER.map((q) => [q.id, grade(q, a.answers[q.id])]));
        a.submitted_at = new Date().toISOString();
        if (Object.values(a.results).some((r) => r.status === 'pending')) a.status = 'pending_review';
        else close(a);
      }
      return json(route, attemptBody(b));
    }
    if (path === `/knowledge-tests/attempts/${ATTEMPT_ID}/review` && method === 'POST') {
      const review = body as {
        grades?: Record<string, { points_awarded: number; feedback?: string | null }>;
        finalize?: boolean;
      };
      for (const [qid, g] of Object.entries(review.grades ?? {})) {
        const r = a.results[qid];
        if (!r) return json(route, { detail: 'A grade refers to a question not on this paper' }, 400);
        a.results[qid] = {
          ...r,
          points_awarded: g.points_awarded,
          correct: Math.abs(g.points_awarded - r.points_possible) <= 1e-9,
          status: 'officer',
          feedback: g.feedback?.trim() || null,
        };
      }
      if (review.finalize && a.status === 'pending_review') {
        const waiting = Object.values(a.results).filter((r) => r.status === 'pending').length;
        if (waiting) return conflict(route, `${waiting} answer(s) still need a grade`);
        a.reviewed_at = new Date().toISOString();
        close(a);
      }
      return json(route, attemptBody(b));
    }

    if (path === `/knowledge-tests/${RADIO_TEST_ID}/attempts` && method === 'POST') {
      // "Start, or resume the open one": a second Start returns the same attempt.
      if (a.status === 'none') {
        a.status = 'in_progress';
        a.started_at = new Date().toISOString();
      }
      if (a.status !== 'in_progress') return conflict(route, 'Your last attempt is awaiting an officer’s review');
      return json(route, attemptBody(b), 201);
    }

    const d = b.draft;
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}`) {
      if (method === 'PATCH') b.draft = updated(d, body as KnowledgeTestUpdate);
      return json(route, b.draft);
    }
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}/usage`) {
      return json(route, {
        requirements: d.requirements,
        programs: d.requirements.map((r) => ({
          id: uuid(81),
          name: 'Driver Operator Program',
          requirement_id: r.id,
          via: 'requirement',
        })),
      });
    }
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}/attempts`) return json(route, []);
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}/retake-unlocks`) return json(route, []);
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}/scenarios` && method === 'POST') {
      b.draft = addScenario(d, body as KnowledgeScenarioWrite);
      return json(route, b.draft, 201);
    }
    if (d && path === `/knowledge-tests/${NEW_TEST_ID}/questions` && method === 'POST') {
      b.draft = addQuestion(d, body as KnowledgeQuestionWrite);
      return json(route, b.draft, 201);
    }
    return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
  });
}
