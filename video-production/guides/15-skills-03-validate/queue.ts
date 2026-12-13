/**
 * The validation queue for Script 15, Chapter 3.5: three member-run
 * evaluations of the trauma sheet waiting on an officer. Every name, time and
 * score is invented.
 */
import { TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

export const OFFICER_ID = 'e2e-user-id';

/** Results keyed the way the scorecard hydrates the sheet: positional ids,
 *  `section-<n>` and `criterion-<n>-<m>`. */
function results(bleedSeconds: number) {
  const step = (s: number, c: number, extra: Record<string, unknown> = {}) => ({
    criterion_id: `criterion-${s}-${c}`,
    passed: true,
    ...extra,
  });
  return [
    { section_id: 'section-0', section_name: 'Scene Size-Up', criteria_results: [step(0, 0), step(0, 1)] },
    {
      section_id: 'section-1',
      section_name: 'Primary Survey',
      criteria_results: [
        step(1, 0, { score: 3 }),
        step(1, 1, { checklist_completed: [true, true, true] }),
        step(1, 2, { time_seconds: bleedSeconds }),
      ],
    },
  ];
}

function pending(
  id: string,
  candidate: { id: string; name: string },
  examiner: { id: string; name: string },
  bleedSeconds: number,
  elapsed: number,
  completedAt: string
) {
  return {
    id,
    organization_id: 'org-demo',
    template_id: TRAUMA.id,
    template_name: TRAUMA_ITEM.name,
    candidate_id: candidate.id,
    candidate_name: candidate.name,
    examiner_id: examiner.id,
    examiner_name: examiner.name,
    status: 'completed',
    result: 'pass',
    is_practice: false,
    version: 4,
    section_results: results(bleedSeconds),
    overall_score: 100,
    elapsed_seconds: elapsed,
    pending_validation: true,
    created_at: completedAt,
    updated_at: completedAt,
    started_at: completedAt,
    completed_at: completedAt,
    template_sections: TRAUMA.sections,
    template_time_limit_seconds: 600,
    template_require_all_critical: true,
    effective_result_disclosure: 'full',
    effective_result_release: 'on_completion',
  };
}

export type Test = ReturnType<typeof pending> & Record<string, unknown>;

export const queue = (): Test[] => [
  pending(
    't-jsmith',
    { id: 'u-jsmith', name: 'John Smith' },
    { id: 'u-dsmiley', name: 'Dana Smiley' },
    41,
    552,
    '2027-03-09T14:12:00Z'
  ),
  pending(
    't-ksmithers',
    { id: 'u-ksmithers', name: 'Kara Smithers' },
    { id: 'u-jsmall', name: 'Jordan Small' },
    38,
    498,
    '2027-03-09T15:40:00Z'
  ),
  pending(
    't-self',
    { id: OFFICER_ID, name: 'Alex Tester' },
    { id: 'u-ksmithers', name: 'Kara Smithers' },
    44,
    577,
    '2027-03-10T10:05:00Z'
  ),
];

/** A list row, as GET /tests returns it. */
export const listRow = (t: Test) => ({
  id: t.id,
  template_id: t.template_id,
  template_name: t.template_name,
  candidate_id: t.candidate_id,
  candidate_name: t.candidate_name,
  examiner_id: t.examiner_id,
  examiner_name: t.examiner_name,
  status: t.status,
  result: t.result,
  is_practice: t.is_practice,
  overall_score: t.overall_score,
  started_at: t.started_at,
  completed_at: t.completed_at,
  created_at: t.created_at,
  validated_at: t.validated_at,
  voided_at: t.voided_at,
  pending_validation: t.pending_validation,
});

/** The backend's separation-of-duties refusal, word for word. */
export const SELF_REFUSAL =
  'You cannot validate your own skills test. Separation of duties requires a second person, so this must go to another authorized approver.';
