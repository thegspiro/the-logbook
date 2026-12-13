import type { Page, Route } from '@playwright/test';

import { dayKey, zoneDay } from '../../lib/recorder';

/**
 * One recruit's pipeline, shared by the three Training Pipelines member
 * guides (Script 10). "Recruit Academy, Spring Class" has three phases; the
 * member is in Phase 2 with orientation behind them, hours, ride-alongs and a
 * written exam open. In Phase 3 the certification is locked behind live fire,
 * as a prerequisite locks only its own phase. Every name, date
 * and number is invented, and every date is relative to the render day.
 * Responses are snake_case, as the training schemas are.
 */

const DAY = 86_400_000;
export const inDays = (n: number) => dayKey(new Date(zoneDay(0).getTime() + n * DAY));
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export const PROGRAM = {
  id: 'prog-recruit',
  organization_id: 'org-1',
  name: 'Recruit Academy, Spring Class',
  description: 'From your first day to Firefighter I.',
  structure_type: 'phases',
  is_active: true,
  created_at: stamp(-200),
  updated_at: stamp(-200),
};

const phase = (n: number, name: string, manual = false) => ({
  id: `ph-${n}`,
  program_id: PROGRAM.id,
  phase_number: n,
  name,
  requires_manual_advancement: manual,
  created_at: stamp(-200),
  updated_at: stamp(-200),
});
export const PHASES = [
  phase(1, 'Orientation'),
  phase(2, 'Firefighter Fundamentals'),
  phase(3, 'Live Fire & Certification', true),
];

export const req = (id: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({
  id,
  organization_id: 'org-1',
  name,
  requirement_type: type,
  active: true,
  description: null,
  ...extra,
});

export const REQS = {
  orientation: req('rq-orient', 'Station Orientation Checklist', 'checklist', {
    checklist_items: [
      { id: 'ck-1', text: 'Tour of the station and apparatus bay', member_visible: true, member_can_complete: false },
      { id: 'ck-2', text: 'Issue of turnout gear and SCBA fit test', member_visible: true, member_can_complete: false },
      { id: 'ck-3', text: 'Radio and pager set up', member_visible: true, member_can_complete: false },
      { id: 'ck-4', text: 'Reference checks', member_visible: false, member_can_complete: false },
    ],
  }),
  sog: req('rq-sog', 'Department SOG Review', 'courses', { required_courses: ['c-sog-1', 'c-sog-2'] }),
  hours: req('rq-hours', 'Fundamentals Training Hours', 'hours', { required_hours: 40 }),
  ladders: req('rq-ladders', 'Ladder Raises', 'skills_evaluation'),
  hose: req('rq-hose', 'Hose Evolutions', 'skills_evaluation'),
  rides: req('rq-rides', 'Ride-Along Shifts', 'shifts', { required_shifts: 6 }),
  exam: req('rq-exam', 'Firefighter I Written Exam', 'knowledge_test', { passing_score: 70 }),
  livefire: req('rq-livefire', 'Live Fire Evolutions', 'skills_evaluation'),
  cert: req('rq-cert', 'Firefighter I Certification', 'certification'),
};

export type ReqKey = keyof typeof REQS;
const PHASE_OF: Record<ReqKey, string> = {
  orientation: 'ph-1',
  sog: 'ph-1',
  hours: 'ph-2',
  ladders: 'ph-2',
  hose: 'ph-2',
  rides: 'ph-2',
  exam: 'ph-2',
  livefire: 'ph-3',
  cert: 'ph-3',
};

export const PROGRAM_REQUIREMENTS = (Object.keys(REQS) as ReqKey[]).map((key, i) => ({
  id: `pr-${key}`,
  program_id: PROGRAM.id,
  phase_id: PHASE_OF[key],
  requirement_id: REQS[key].id,
  is_required: true,
  // Live fire gates the certification in its own phase, the only scope a
  // prerequisite reaches (TrainingProgramService.prerequisite_locks).
  is_prerequisite: key === 'livefire',
  sort_order: i,
  created_at: stamp(-200),
  requirement: REQS[key],
}));

export const ENROLLMENT_ID = 'enr-recruit';

export const record = (
  key: ReqKey,
  status: string,
  percentage: number,
  value: number,
  extra: Record<string, unknown> = {}
) => ({
  id: `rp-${key}`,
  enrollment_id: ENROLLMENT_ID,
  requirement_id: REQS[key].id,
  status,
  progress_value: value,
  progress_percentage: percentage,
  progress_notes: null,
  created_at: stamp(-120),
  updated_at: stamp(-3),
  requirement: REQS[key],
  ...extra,
});

export const RECORDS = [
  record('orientation', 'completed', 100, 4, {
    progress_notes: { checklist_done: ['ck-1', 'ck-2', 'ck-3', 'ck-4'] },
    completed_at: stamp(-105),
    verified_by: 'officer-1',
  }),
  record('sog', 'completed', 100, 2, { completed_at: stamp(-98) }),
  record('hours', 'in_progress', 65, 26, { due_date: inDays(40) }),
  record('ladders', 'completed', 100, 1, { completed_at: stamp(-21), verified_by: 'officer-1' }),
  record('hose', 'completed', 100, 1, { completed_at: stamp(-12), verified_by: 'officer-1' }),
  record('rides', 'in_progress', 50, 3),
  record('exam', 'not_started', 0, 0, { due_date: inDays(55) }),
  record('livefire', 'not_started', 0, 0),
  record('cert', 'not_started', 0, 0),
];

export const MILESTONES = [
  {
    id: 'ms-orient',
    name: 'Orientation complete',
    description: null,
    completion_percentage_threshold: null,
    percentage_met: true,
    item_match_mode: 'all',
    items: [],
    reached: true,
    reached_at: stamp(-98),
  },
  {
    id: 'ms-half',
    name: 'Halfway there',
    description: null,
    completion_percentage_threshold: 50,
    percentage_met: true,
    item_match_mode: 'all',
    items: [],
    reached: true,
    reached_at: stamp(-6),
  },
  {
    id: 'ms-livefire',
    name: 'Cleared for live fire',
    description: 'Your officer schedules your first live burn.',
    completion_percentage_threshold: 75,
    percentage_met: false,
    item_match_mode: 'all',
    items: [
      { item_type: 'knowledge_test', item_id: REQS.exam.id, name: 'Firefighter I Written Exam', completed: false },
    ],
    reached: false,
    reached_at: null,
  },
];

export const ENROLLMENT = {
  id: ENROLLMENT_ID,
  user_id: 'e2e-user-id',
  program_id: PROGRAM.id,
  enrolled_at: stamp(-120),
  target_completion_date: inDays(62),
  current_phase_id: 'ph-2',
  progress_percentage: 58,
  status: 'active',
  deadline_warning_sent: false,
  created_at: stamp(-120),
  updated_at: stamp(-3),
  program: PROGRAM,
  current_phase: PHASES[1],
};

export const PROGRESS = {
  enrollment: ENROLLMENT,
  program: PROGRAM,
  current_phase: PHASES[1],
  requirement_progress: RECORDS,
  completed_requirements: 4,
  total_requirements: 9,
  next_milestones: [],
  milestones: MILESTONES,
  time_remaining_days: 62,
  is_behind_schedule: false,
  locked_requirements: { [REQS.cert.id]: ['Live Fire Evolutions'] } as Record<string, string[]>,
};

/** The card My Training draws, from the summary endpoint's own shape. */
export const MY_TRAINING_ENROLLMENT = {
  id: ENROLLMENT_ID,
  program_name: PROGRAM.name,
  status: 'active',
  progress_percentage: ENROLLMENT.progress_percentage,
  enrolled_at: ENROLLMENT.enrolled_at,
  target_completion_date: ENROLLMENT.target_completion_date,
  requirements: RECORDS.map((r) => ({
    id: r.id,
    requirement_name: r.requirement.name,
    status: r.status,
    progress_percentage: r.progress_percentage,
  })),
};

/** The member's enrollment, its progress, and the program's phases and links. */
export async function mockPipeline(
  page: Page,
  progress: () => typeof PROGRESS = () => PROGRESS,
  programRequirements: unknown[] = PROGRAM_REQUIREMENTS
) {
  await page.route('**/api/v1/training/programs/enrollments/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/enrollments/me')) return json(route, [{ ...progress().enrollment }]);
    if (path.endsWith(`/enrollments/${ENROLLMENT_ID}`)) return json(route, progress());
    return route.fallback();
  });
  await page.route(`**/api/v1/training/programs/programs/${PROGRAM.id}/phases**`, (route) => json(route, PHASES));
  await page.route(`**/api/v1/training/programs/programs/${PROGRAM.id}/requirements**`, (route) =>
    json(route, programRequirements)
  );
}
