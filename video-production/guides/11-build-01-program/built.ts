import { inDays, req } from '../10-pipelines-01-progress/pipeline';
import { BUILT_REQS, CODE, DESCRIPTION, GATED, LIBRARY, NAME, ORIENTATION_STEPS, PHASE_NAMES } from './wizard';

/**
 * The recruit school as the third guide builds it — four phases, seven
 * requirements, three milestones — in the shapes the program endpoints
 * return, plus the recruit class enrolled into it. The fourth guide opens it
 * where the third left it.
 */

const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

export const ID = 'prog-ffrs';

export const MILESTONES = [
  {
    phase: 0,
    name: 'A quarter of the way',
    pct: '25',
    message: 'A quarter of the way through recruit school. Keep it up.',
  },
  { phase: 1, name: 'Halfway there', pct: '50', message: 'Halfway to Firefighter I and II.' },
  { phase: 2, name: 'Three quarters done', pct: '75', message: 'Three quarters done. Certification is next.' },
];

export const PHASES = PHASE_NAMES.map((name, i) => ({
  id: `ffrs-ph-${i + 1}`,
  program_id: ID,
  phase_number: i + 1,
  name,
  requires_manual_advancement: (GATED as readonly number[]).includes(i),
  created_at: stamp(0),
  updated_at: stamp(0),
}));

export const REQS = BUILT_REQS.map((r, i) =>
  'library' in r
    ? (LIBRARY.find((l) => l.id === r.library) ?? LIBRARY[0])
    : req(`ffrs-rq-${i + 1}`, r.name, r.type, {
        ...('hours' in r ? { required_hours: Number(r.hours) } : {}),
        ...('passing' in r ? { passing_score: Number(r.passing) } : {}),
        ...(r.type === 'checklist'
          ? {
              checklist_items: ORIENTATION_STEPS.map((text, s) => ({
                id: `ffrs-ck-${s + 1}`,
                text,
                member_visible: s < 3,
                member_can_complete: false,
              })),
            }
          : {}),
      })
);

export const PROGRAM_REQUIREMENTS = BUILT_REQS.map((r, i) => ({
  id: `ffrs-pr-${i + 1}`,
  program_id: ID,
  phase_id: PHASES[r.phase]?.id,
  requirement_id: REQS[i]?.id,
  is_required: true,
  is_prerequisite: false,
  sort_order: i,
  created_at: stamp(0),
  requirement: REQS[i],
}));

export const DETAILS = {
  id: ID,
  organization_id: 'org-1',
  name: NAME,
  description: DESCRIPTION,
  code: CODE,
  target_position: 'probationary',
  structure_type: 'phases',
  time_limit_days: 180,
  warning_days_before: 30,
  allows_concurrent_enrollment: true,
  prerequisite_programs: [],
  active: true,
  is_template: false,
  created_at: stamp(0),
  updated_at: stamp(0),
  phases: PHASES,
  requirements: REQS,
  milestones: MILESTONES.map((m, i) => ({
    id: `ffrs-ms-${i + 1}`,
    program_id: ID,
    phase_id: PHASES[m.phase]?.id,
    name: m.name,
    description: null,
    completion_percentage_threshold: Number(m.pct),
    notification_message: m.message,
    item_match_mode: 'all',
    items: [],
    created_at: stamp(0),
  })),
  total_requirements: REQS.length,
  total_required: REQS.length,
};

export interface Person {
  id: string;
  first: string;
  last: string;
  number: string;
}
export const person = (id: string, first: string, last: string, number: string): Person => ({
  id,
  first,
  last,
  number,
});
export const RECRUITS = [
  person('u-ava', 'Ava', 'Lindqvist', '241'),
  person('u-ben', 'Ben', 'Castillo', '242'),
  person('u-cora', 'Cora', 'Nakamura', '243'),
  person('u-dev', 'Dev', 'Patel', '244'),
];
export const OTHERS = [person('u-eli', 'Eli', 'Brennan', '207'), person('u-fay', 'Fay', 'Okonkwo', '211')];
