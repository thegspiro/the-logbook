/**
 * Shared helpers for rendering training-pipeline enrollment progress — used by
 * the officer progress modal (PipelineDetailPage) and the member-facing
 * progression view (MyProgramProgressPage).
 */

import type {
  ProgramPhase,
  ProgramRequirement,
  RequirementProgressRecord,
  RequirementProgressStatus,
  RequirementType,
} from '../types/training';

/** Label + text colour for each requirement-progress status. */
export const STATUS_META: Record<RequirementProgressStatus, { label: string; className: string }> = {
  not_started: { label: 'Not started', className: 'text-theme-text-muted' },
  in_progress: { label: 'In progress', className: 'text-blue-700 dark:text-blue-400' },
  completed: { label: 'Completed', className: 'text-green-700 dark:text-green-400' },
  verified: { label: 'Verified', className: 'text-green-700 dark:text-green-400' },
  waived: { label: 'Waived', className: 'text-yellow-700 dark:text-yellow-400' },
};

/** Trim a progress value to a clean label (drop the decimal when whole). */
function fmtValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Short, student-facing description of what a requirement needs and where the
 * member stands against it — e.g. "12 / 24 hrs", "2 / 3 shifts",
 * "1 / 4 courses", "3 / 5 steps", "Pass ≥ 70%". Returns null for status-only
 * requirement types (skills evaluation, certification) where there is no target
 * to count toward — the status label already tells the whole story there.
 */
export function requirementTarget(record: RequirementProgressRecord): string | null {
  const req = record.requirement;
  if (!req) return null;
  const done = fmtValue(record.progress_value ?? 0);
  switch (req.requirement_type) {
    case 'hours':
      return req.required_hours ? `${done} / ${req.required_hours} hrs` : null;
    case 'shifts':
      return req.required_shifts ? `${done} / ${req.required_shifts} shifts` : null;
    case 'calls':
      return req.required_calls ? `${done} / ${req.required_calls} calls` : null;
    case 'evaluated_shifts':
      return req.required_shifts ? `${done} / ${req.required_shifts} evaluated shifts` : null;
    case 'transports':
      return req.required_transports ? `${done} / ${req.required_transports} transports` : null;
    case 'refusals':
      return req.required_refusals ? `${done} / ${req.required_refusals} refusals` : null;
    case 'evaluated_calls':
      return req.required_calls ? `${done} / ${req.required_calls} calls on evaluations` : null;
    case 'courses':
      return req.required_courses?.length ? `${done} / ${req.required_courses.length} courses` : null;
    case 'checklist': {
      // Counts every step, including the officer-only ones. Hiding a step's
      // text is not the same as pretending it isn't work: excluding them would
      // let the bar read 100% while a background check was still outstanding.
      const total = req.checklist_items?.length ?? 0;
      return total ? `${record.progress_notes?.checklist_done?.length ?? 0} / ${total} steps` : null;
    }
    case 'knowledge_test': {
      const pass = req.passing_score ?? record.progress_notes?.passing_score;
      return pass ? `Pass ≥ ${pass}%` : null;
    }
    default:
      return null;
  }
}

/**
 * How a student completes each requirement type — a short imperative hint so an
 * open requirement reads as an action ("Get signed off by an evaluator"), not
 * just a name. Keyed by type so the wording stays consistent everywhere it's
 * shown. Callers surface it only for not-yet-complete requirements.
 */
const REQUIREMENT_ACTION: Record<RequirementType, string> = {
  hours: 'Attend training sessions to log hours',
  shifts: 'Complete duty shifts',
  calls: 'Respond to calls',
  courses: 'Finish the assigned coursework',
  skills_evaluation: 'Get signed off by an evaluator',
  certification: 'Earn or record the certification',
  checklist: 'Work through the checklist with your officer',
  knowledge_test: 'Pass the written test',
  evaluated_shifts: 'Complete shifts with a shift evaluation from your officer',
  transports: 'Transports count from your shift evaluations',
  refusals: 'Refusals count from your shift evaluations',
  evaluated_calls: 'Calls count from your shift evaluations',
  session_attendance: 'Attend the required training sessions',
};

/** Imperative "how to complete this" hint for a requirement, or null if unknown. */
export function requirementAction(record: RequirementProgressRecord): string | null {
  const type = record.requirement?.requirement_type;
  return type ? REQUIREMENT_ACTION[type] : null;
}

export interface PhaseGroup {
  phase: ProgramPhase | null;
  records: RequirementProgressRecord[];
}

/**
 * Group progress records under their phase, using the program's
 * requirement→phase links. Records not tied to a phase fall into a trailing
 * "Program-level" group. Empty groups are dropped. Within a group, records
 * follow the order the officer gave the requirements, which is the order
 * `programReqs` arrives in; the records themselves arrive in none.
 */
export function groupRecordsByPhase(
  records: RequirementProgressRecord[],
  phases: ProgramPhase[],
  programReqs: ProgramRequirement[]
): PhaseGroup[] {
  const reqPhase = new Map<string, string | undefined>();
  programReqs.forEach((pr) => reqPhase.set(pr.requirement_id, pr.phase_id));
  const place = new Map(programReqs.map((pr, index) => [pr.requirement_id, index]));
  const placeOf = (r: RequirementProgressRecord) => place.get(r.requirement_id) ?? programReqs.length;
  const inOrder = [...records].sort((a, b) => placeOf(a) - placeOf(b));

  const ordered = [...phases].sort((a, b) => a.phase_number - b.phase_number);
  const groups: PhaseGroup[] = ordered.map((phase) => ({
    phase,
    records: inOrder.filter((r) => reqPhase.get(r.requirement_id) === phase.id),
  }));

  const programLevel = inOrder.filter((r) => {
    const pid = reqPhase.get(r.requirement_id);
    return !pid || !ordered.some((p) => p.id === pid);
  });
  if (programLevel.length > 0) groups.push({ phase: null, records: programLevel });

  return groups.filter((g) => g.records.length > 0);
}

/**
 * A phase group is complete when all of its *required*, *active* records are at
 * 100% (records with no matching program-requirement default to required). An
 * inactive requirement does not count, as on the server. A phase whose required
 * items are all inactive is never complete; the server names those
 * (`phases_without_active_requirements`) and callers check that first.
 */
export function isPhaseGroupComplete(records: RequirementProgressRecord[], programReqs: ProgramRequirement[]): boolean {
  const required = new Map(programReqs.map((pr) => [pr.requirement_id, pr.is_required]));
  return records
    .filter((r) => required.get(r.requirement_id) !== false && r.requirement?.active !== false)
    .every((r) => r.progress_percentage >= 100);
}

/**
 * Whether one program-requirement link counts toward completion: required, and
 * the requirement active. The client-side projection of the server's
 * `link_counts_toward_completion`, for the pipeline page, which edits links in
 * place and must reflect a toggle without a reload. Keep the two in step.
 */
export function countsTowardCompletion(link: ProgramRequirement): boolean {
  return link.is_required && link.requirement?.active !== false;
}

/**
 * A phase whose links include required items but none that is active — the
 * server's `phases_without_active_requirements` rule, for one phase's links.
 * Such a phase never completes on its own.
 */
export function phaseHasNoActiveRequirements(links: ProgramRequirement[]): boolean {
  return links.some((link) => link.is_required) && !links.some(countsTowardCompletion);
}
