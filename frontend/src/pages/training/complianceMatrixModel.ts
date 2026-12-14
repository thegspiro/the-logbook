/**
 * Derivation layer for the compliance matrix triage view.
 *
 * The endpoint reports a status per cell and, for countable requirement types,
 * the numbers behind it. Everything the screen shows — the tone of a cell, the
 * sentence describing progress, the queue a coordinator works through — is
 * derived here rather than in the component, so it can be tested without a DOM
 * and so the two axes (by member, by requirement) share one definition of
 * "behind".
 *
 * Every field past `status` on a cell is optional: an older backend omits
 * them, and a certification has no count to report. Nothing here may assume
 * one is present.
 */

import type {
  ComplianceMatrix,
  ComplianceMatrixCell,
  ComplianceMatrixMember,
  ComplianceMatrixRequirement,
} from '@/services/communicationsServices';
import { COMPLIANCE_EXPIRING_SOON_DAYS } from '@/constants/config';
import { CellTone, MemberClass, Standing } from '@/constants/enums';
import { calendarDaysBetween, formatCalendarDate, getTodayLocalDate } from '@/utils/dateFormatting';
import { formatHoursExact, formatHoursTowardTarget, roundHoursToQuarter } from '@/utils/hoursFormatting';
import { monthlyPaceOf, paceLabel, paceSpoken } from '@/utils/requirementPace';

// CellTone and Standing live in constants/enums.ts with every other `as const`
// enum in the app. Re-exported here so the matrix's consumers can keep taking
// their whole vocabulary from one import.
export { CellTone, Standing } from '@/constants/enums';

/** The matrix's member-class filter: one class, or the whole roster. */
export type ClassFilter = 'all' | MemberClass;

export const MEMBER_CLASS_ORDER: readonly MemberClass[] = [
  MemberClass.OPERATIONAL,
  MemberClass.ADMINISTRATIVE,
  MemberClass.SOCIAL,
];

export const MEMBER_CLASS_LABELS: Record<MemberClass, string> = {
  [MemberClass.OPERATIONAL]: 'Operational',
  [MemberClass.ADMINISTRATIVE]: 'Administrative',
  [MemberClass.SOCIAL]: 'Social',
};

/**
 * `?class=` as the matrix and its printout read it. Shared so the Print button
 * hands the printout a value it understands; anything unrecognised falls back
 * to the whole roster.
 */
export const parseClassFilter = (value: string | null): ClassFilter =>
  MEMBER_CLASS_ORDER.find((c) => c === value) ?? 'all';

/**
 * The members of one class. A member with no class (a custom tier nobody has
 * classified) belongs to no class: guessing one would list them among members
 * they are not graded with.
 */
export const membersOfClass = (members: ComplianceMatrixMember[], filter: ClassFilter): ComplianceMatrixMember[] =>
  filter === 'all' ? members : members.filter((m) => m.member_class === filter);

/**
 * The requirements that grade at least one of `members`. Whether a requirement
 * applies is the backend's call, made per member: it applies precisely when it
 * appears in that member's row.
 */
export const requirementsApplyingTo = (
  members: ComplianceMatrixMember[],
  requirements: ComplianceMatrixRequirement[]
): ComplianceMatrixRequirement[] =>
  requirements.filter((r) => members.some((m) => (m.requirements ?? []).some((c) => c.requirement_id === r.id)));

export interface EvaluatedCell {
  cell: ComplianceMatrixCell;
  requirement: ComplianceMatrixRequirement | undefined;
  tone: CellTone;
  /** 0-100, for the progress bar. */
  pct: number;
  /**
   * "6.9/6 hrs/mo avg" for an hours requirement the server sent an average
   * for; otherwise "18 of 24 hours", "Valid for 88 more days", "Nothing recorded".
   */
  progressLabel: string;
  /** Set with an average label: what a screen reader announces in its place. */
  progressSpoken: string | null;
  /**
   * Set with an average label: the total, "108.5 of 72 hours total", which
   * is still what decides the tone.
   */
  totalLabel: string | null;
  /**
   * "Expires Nov 12, 2026", "Window Jan 1 – Dec 31, 2026"; for a certification
   * "(Expires Mar 14, 2027)", "(Mar 14, 2026)", or empty when none is on file.
   */
  dateLabel: string;
  /** Set only when a waiver moved the target. */
  waiverNote: string | null;
  /** Set only when the Chief's override, not the count, met the requirement. */
  overrideNote: string | null;
}

export interface EvaluatedMember {
  member: ComplianceMatrixMember;
  cells: EvaluatedCell[];
  met: number;
  total: number;
  /**
   * 0-100, or **null** when nothing grades the member. Same rule as
   * `RequirementRollup.pct`: an empty denominator is not success.
   */
  pct: number | null;
  /** Cells that are not met — the open items a coordinator has to clear. */
  open: number;
  standing: Standing;
}

export interface RequirementRollup {
  requirement: ComplianceMatrixRequirement;
  met: number;
  total: number;
  /**
   * Share of applicable members meeting it, or **null** when nobody is
   * graded against it at all.
   *
   * An empty denominator is not success. A probationary-only requirement in a
   * department with no probationary members would otherwise read "100% met"
   * in green, and its detail pane would claim every member meets it, when in
   * fact nobody has been evaluated.
   */
  pct: number | null;
  /** Members whose cell for this requirement is not met. */
  behind: EvaluatedMember[];
  waived: number;
}

const MET_STATUSES = new Set(['completed', 'verified']);

/**
 * Does this tone count toward "requirements met"?
 *
 * `soon` does. A certification valid for another 26 days is met *today* — the
 * tone is a renewal warning, not a failure. Counting it as unmet made the
 * member's own tally contradict the standing beside it: the screen showed
 * "Compliant · 1 of 2 met · 1 open item", which reads as a bug in the app
 * rather than a cert coming up for renewal.
 *
 * This also keeps the tally equal to the backend's completed-requirement
 * count, since `soon` is only ever reached from a completed record.
 */
// EXCUSED counts as met (owner decision 2026-12-01) though it is never shown as met.
export const isMetTone = (tone: CellTone): boolean =>
  tone === CellTone.MET || tone === CellTone.SOON || tone === CellTone.EXCUSED;

/**
 * Does this cell count toward the member's standing at all?
 *
 * A catch-up cell does not, either way — the backend's `tally_standing()`
 * leaves it out of both met and total, and the tally here must equal the
 * backend's or the row contradicts the standing printed beside it.
 */
export const isGradedTone = (tone: CellTone): boolean => tone !== CellTone.CATCH_UP && tone !== CellTone.NOT_YET_HELD;

/** A number the UI can print: 18, not 18.0; 7.5 stays 7.5. */
const num = (value: number): string => (Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10));

const unitLabel = (unit: string | null | undefined, count: number): string => {
  if (!unit) return '';
  if (unit === 'hours') return count === 1 ? 'hour' : 'hours';
  if (unit === 'sessions') return count === 1 ? 'session' : 'sessions';
  return unit;
};

/**
 * The date every cell was judged against.
 *
 * Not the viewer's today. When an organization or a requirement excludes the
 * in-progress month, the backend evaluates through the previous month-end and
 * reports that as `as_of`. Measuring expiry from wall-clock today instead
 * turns a certificate the backend accepted — one that lapsed *after* the
 * cutoff — into a lapsed cell, which puts an open item on a member the same
 * response calls compliant. Every date comparison on this screen uses this
 * basis so the frontend and the backend are reading the same day.
 */
export const evaluationBasis = (matrix: Pick<ComplianceMatrix, 'as_of'>, timezone?: string): string =>
  matrix.as_of || getTodayLocalDate(timezone);

/**
 * Days from the evaluation cutoff to a cell's expiry, or null when it has no
 * expiry date. Negative means it had already lapsed by then.
 *
 * Expiry arrives as a bare YYYY-MM-DD — a calendar date, never shifted into
 * another day by the viewer's timezone.
 */
export const daysUntilExpiry = (cell: ComplianceMatrixCell, asOf: string): number | null =>
  calendarDaysBetween(cell.expiry_date, asOf);

export const toneOf = (cell: ComplianceMatrixCell, asOf: string): CellTone => {
  if (cell.status === 'catch_up') return CellTone.CATCH_UP;
  if (cell.status === 'not_applicable') return CellTone.NOT_YET_HELD;
  if (cell.status === 'expired') return CellTone.LAPSED;
  if (MET_STATUSES.has(cell.status) && cell.excused) return CellTone.EXCUSED;
  if (MET_STATUSES.has(cell.status)) {
    // Met is the backend's decision; a lapse arrives as `expired` above. The
    // expiry only labels a renewal coming up. On an hours or courses cell it
    // is the latest counted record's and never lapses the requirement, so
    // demoting a met cell on a passed date contradicted the standing and the
    // dashboard's intervention list (CLAUDE.md pitfall #29).
    const days = daysUntilExpiry(cell, asOf);
    if (days !== null && days >= 0 && days <= COMPLIANCE_EXPIRING_SOON_DAYS) {
      return CellTone.SOON;
    }
    return CellTone.MET;
  }
  if (cell.status === 'in_progress') return CellTone.SHORT;
  return CellTone.MISSING;
};

/**
 * The progress a cell was graded on. An hours total is graded on its
 * quarter-hour rounding (`meets_required_hours`, owner decision 2026-12-12),
 * so it is shown and measured on that figure: the raw total printed "7.9 of 8"
 * both for a member graded met (7.9 rounds to 8) and one graded short (7.85
 * rounds to 7.75). Counts of shifts, calls or sessions are whole already.
 */
const currentOf = (cell: ComplianceMatrixCell): number => {
  const current = cell.progress_current ?? 0;
  return cell.progress_unit === 'hours' ? roundHoursToQuarter(current) : current;
};

const percentOf = (cell: ComplianceMatrixCell, tone: CellTone): number => {
  const required = cell.progress_required ?? 0;
  if (required > 0) {
    // Met is the backend's decision. A prorated target sits off the quarter
    // (1.83), and a total met as recorded can round below it, so a met cell
    // reads full rather than 96%, as My Training's bar does.
    if (tone === CellTone.MET || tone === CellTone.SOON) return 100;
    return Math.max(0, Math.min(100, Math.round((currentOf(cell) / required) * 100)));
  }
  // Pass/fail requirement types have no count to scale — a certification is
  // held or it is not, and a half-full bar would invent a middle state.
  return tone === CellTone.MET || tone === CellTone.SOON ? 100 : 0;
};

const progressLabelOf = (cell: ComplianceMatrixCell, tone: CellTone, asOf: string): string => {
  if (tone === CellTone.NOT_YET_HELD) return 'No sessions held yet';
  if (tone === CellTone.EXCUSED) return 'Excused for the whole period';
  const required = cell.progress_required ?? 0;
  if (required > 0) {
    if (cell.progress_unit === 'hours') {
      // The target is not recorded time: a prorated 2.25 printed as "2.3"
      // made a total that meets it read short.
      const current = formatHoursTowardTarget(cell.progress_current, required);
      return `${current} of ${formatHoursExact(required)} ${unitLabel(cell.progress_unit, required)}`;
    }
    return `${num(currentOf(cell))} of ${num(required)} ${unitLabel(cell.progress_unit, required)}`;
  }
  const days = daysUntilExpiry(cell, asOf);
  if (tone === CellTone.LAPSED) {
    return days === null ? 'Lapsed' : `Lapsed ${num(Math.abs(days))} days ago`;
  }
  if (days !== null) {
    return days <= COMPLIANCE_EXPIRING_SOON_DAYS ? `Expires in ${num(days)} days` : `Valid for ${num(days)} more days`;
  }
  if (MET_STATUSES.has(cell.status)) return 'On file · no expiry';
  // A pass/fail requirement (skills evaluation, checklist, knowledge test)
  // reports in_progress with no target and no expiry when a matching record
  // exists but is unfinished. Falling through to "Nothing recorded" denied the
  // very record the amber tone beside it was derived from.
  if (cell.status === 'in_progress') return 'Started, not yet complete';
  if (tone === CellTone.CATCH_UP) return 'Existing member · not yet met';
  return 'Nothing recorded';
};

const dateLabelOf = (cell: ComplianceMatrixCell, tone: CellTone): string => {
  if (tone === CellTone.CATCH_UP && cell.catch_up_deadline) {
    return `Due by ${formatCalendarDate(cell.catch_up_deadline)}`;
  }
  if (cell.expiry_date) {
    const formatted = formatCalendarDate(cell.expiry_date);
    return tone === CellTone.LAPSED ? `Lapsed ${formatted}` : `Expires ${formatted}`;
  }
  // A met pass/fail requirement is described by when it was completed, not by
  // the frequency window. Showing the window read as a claim that the
  // credential was earned inside it — and certification matching does not
  // restrict records to that window at all, so an older credential would be
  // described by a period it has nothing to do with.
  const countable = (cell.progress_required ?? 0) > 0;
  if (!countable && MET_STATUSES.has(cell.status) && cell.completion_date) {
    return `Completed ${formatCalendarDate(cell.completion_date)}`;
  }
  if (cell.window_start && cell.window_end) {
    // Print the year once when both ends share it. "Jan 1, 2026 - Dec 31,
    // 2026" wrapped onto three lines in the row's date column for what is one
    // ordinary calendar year.
    const sameYear = cell.window_start.slice(0, 4) === cell.window_end.slice(0, 4);
    const start = sameYear
      ? formatCalendarDate(cell.window_start, { month: 'short', day: 'numeric' })
      : formatCalendarDate(cell.window_start);
    return `Window ${start} – ${formatCalendarDate(cell.window_end)}`;
  }
  if (cell.completion_date) {
    return `Completed ${formatCalendarDate(cell.completion_date)}`;
  }
  return 'No date on record';
};

/**
 * The sentence explaining a reduced target, or null when no waiver applies.
 *
 * Shown because the alternative is a target that does not match the
 * requirement's stated one and nothing on the screen accounting for it.
 */
const waiverNoteOf = (cell: ComplianceMatrixCell): string | null => {
  const waived = cell.waived_months ?? 0;
  if (waived <= 0) return null;
  const base = cell.base_required;
  const adjusted = cell.progress_required;
  // "On leave" only for the months a leave of absence covered: the cell splits
  // its count by reason, and naming leave where a training waiver (new
  // member, administrative) was the reason puts an untrue reason on the
  // record. A server that does not split the count reads as waived months.
  const leave = cell.leave_months ?? 0;
  const waiver = cell.waiver_months ?? 0;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (leave > 0) parts.push(`${plural(leave, 'month')} on leave`);
  if (waiver > 0) parts.push(plural(waiver, 'waived month'));
  const months = parts.length > 0 ? parts.join(' and ') : plural(waived, 'waived month');
  if (base != null && adjusted != null && base !== adjusted) {
    return `Target reduced ${num(base)} → ${num(adjusted)} ${unitLabel(cell.progress_unit, adjusted)} for ${months}`;
  }
  return `Adjusted for ${months}`;
};

/** A certification requirement: held or not, so read by state and expiry date. */
export const isCertificationRequirement = (requirement: ComplianceMatrixRequirement | undefined): boolean =>
  requirement?.requirement_type === 'certification';

/**
 * A certification cell's wording: "On file" with "(Expires Mar 14, 2027)"
 * (or "Completed ..." for one that never expires),
 * "Expired" with "(Mar 14, 2026)", or "Not recorded" with no date. The same
 * words as My Training's requirement card, so an officer and the member read
 * one certificate the same way. Null for any other tone, which keeps its
 * usual labels (a catch-up deadline, no session held yet).
 *
 * A missing certificate has no date at all. The frequency window it used to
 * print is not what a certification is graded over: it is valid until it
 * expires.
 */
const certificationLabelsOf = (
  cell: ComplianceMatrixCell,
  tone: CellTone
): { progress: string; date: string } | null => {
  const expires = cell.expiry_date ? formatCalendarDate(cell.expiry_date) : null;
  if (tone === CellTone.MET || tone === CellTone.SOON) {
    // A certificate that never expires is dated by when it was earned instead.
    const completed = cell.completion_date ? `Completed ${formatCalendarDate(cell.completion_date)}` : '';
    return { progress: 'On file', date: expires ? `(Expires ${expires})` : completed };
  }
  if (tone === CellTone.LAPSED) return { progress: 'Expired', date: expires ? `(${expires})` : '' };
  if (tone === CellTone.MISSING) return { progress: 'Not recorded', date: '' };
  return null;
};

export const evaluateCell = (
  cell: ComplianceMatrixCell,
  requirement: ComplianceMatrixRequirement | undefined,
  asOf: string
): EvaluatedCell => {
  // Each requirement can override include_current_month, so a cell may be
  // settled through a different date than its neighbour. Prefer the cell's own
  // cutoff; the matrix-level one is the earliest across all of them, and
  // measuring a renewal warning from that earliest date reads a certificate as
  // comfortably valid when it is inside the window today.
  const basis = cell.as_of || asOf;
  const tone = toneOf(cell, basis);
  // Hours requirements lead with the server's monthly average (the same
  // figure My Training shows). The bar and tone stay on the total.
  const pace = tone === CellTone.NOT_YET_HELD ? null : monthlyPaceOf(cell.monthly_average, cell.monthly_needed);
  const certification = isCertificationRequirement(requirement) ? certificationLabelsOf(cell, tone) : null;
  return {
    cell,
    requirement,
    tone,
    pct: percentOf(cell, tone),
    progressLabel: certification ? certification.progress : pace ? paceLabel(pace) : progressLabelOf(cell, tone, basis),
    progressSpoken: pace ? paceSpoken(pace) : null,
    totalLabel: pace ? `${progressLabelOf(cell, tone, basis)} total` : null,
    dateLabel: certification ? certification.date : dateLabelOf(cell, tone),
    waiverNote: waiverNoteOf(cell),
    overrideNote: cell.overridden ? "Met by the Chief's override" : null,
  };
};

const standingOf = (member: ComplianceMatrixMember, met: number, total: number): Standing => {
  // The backend classifies against the org's configured thresholds, so prefer
  // its answer; the fallback is only for a server that predates the field.
  if (member.standing) return member.standing;
  if (total === 0) return Standing.NOT_APPLICABLE;
  if (met >= total) return Standing.COMPLIANT;
  return (member.completion_pct ?? 0) >= 75 ? Standing.AT_RISK : Standing.NON_COMPLIANT;
};

export const evaluateMember = (
  member: ComplianceMatrixMember,
  requirementsById: Map<string, ComplianceMatrixRequirement>,
  asOf: string
): EvaluatedMember => {
  const cells = (member.requirements ?? []).map((cell) =>
    evaluateCell(cell, requirementsById.get(cell.requirement_id), asOf)
  );
  const graded = cells.filter((c) => isGradedTone(c.tone));
  const met = graded.filter((c) => isMetTone(c.tone)).length;
  const total = graded.length;
  return {
    member,
    cells,
    met,
    total,
    // Nothing graded is not applicable, not 100% — the backend's
    // classify_standing() reports the same member as `not_applicable`.
    pct: total === 0 ? null : Math.round((met / total) * 100),
    open: total - met,
    standing: standingOf(member, met, total),
  };
};

export const evaluateMatrix = (matrix: ComplianceMatrix, timezone?: string): EvaluatedMember[] => {
  const byId = new Map((matrix.requirements ?? []).map((r) => [r.id, r]));
  const asOf = evaluationBasis(matrix, timezone);
  return (matrix.members ?? []).map((m) => evaluateMember(m, byId, asOf));
};

/**
 * Worst first: most open items, then lowest percentage, then by name. A member
 * with no percentage (not applicable) sorts after every graded one.
 *
 * The tie-breakers matter — without them the queue reorders between renders
 * for members with identical standing, and a coordinator loses their place
 * halfway through working it.
 */
export const rankMembers = (members: EvaluatedMember[]): EvaluatedMember[] =>
  [...members].sort(
    (a, b) =>
      b.open - a.open || (a.pct ?? 101) - (b.pct ?? 101) || a.member.member_name.localeCompare(b.member.member_name)
  );

export const rollUpRequirements = (
  members: EvaluatedMember[],
  requirements: ComplianceMatrixRequirement[]
): RequirementRollup[] =>
  requirements.map((requirement) => {
    // A requirement that does not apply to a member is absent from their row
    // entirely, so the denominator is who it was actually asked of.
    // A member still inside their catch-up period is not behind on it, and
    // not part of the denominator, until the deadline passes.
    const applicable = members
      .map((m) => ({ member: m, cell: m.cells.find((c) => c.cell.requirement_id === requirement.id) }))
      .filter((entry): entry is { member: EvaluatedMember; cell: EvaluatedCell } => !!entry.cell)
      .filter((entry) => isGradedTone(entry.cell.tone));
    const met = applicable.filter((e) => isMetTone(e.cell.tone)).length;
    const total = applicable.length;
    return {
      requirement,
      met,
      total,
      pct: total === 0 ? null : Math.round((met / total) * 100),
      behind: applicable.filter((e) => !isMetTone(e.cell.tone)).map((e) => e.member),
      waived: applicable.filter((e) => (e.cell.cell.waived_months ?? 0) > 0).length,
    };
  });

/**
 * How a requirement reads on the by-requirement axis.
 *
 * "At risk whenever at least one applicable member has not met it" is the
 * dashboard's own predicate: `requirements_at_risk` in the training
 * dashboard-summary endpoint lists a requirement whenever its unmet count is
 * above zero. The matrix briefly applied its own 85% cutoff instead, so a
 * requirement met by 9 of 10 members appeared in the dashboard's at-risk list
 * and green here — concealing the tenth member from a coordinator who arrived
 * from that very list. One definition, not two.
 *
 * A requirement nobody is graded against is not compliant either; there is
 * simply nothing to report — not applicable, which the rail says in its own
 * group.
 */
export const requirementStanding = (rollup: RequirementRollup): Standing => {
  if (rollup.total === 0) return Standing.NOT_APPLICABLE;
  return rollup.behind.length === 0 ? Standing.COMPLIANT : Standing.AT_RISK;
};

export const cellFor = (member: EvaluatedMember, requirementId: string): EvaluatedCell | undefined =>
  member.cells.find((c) => c.cell.requirement_id === requirementId);

/**
 * A certification cell as the CSV export writes it: the expiry as YYYY-MM-DD
 * (a spreadsheet sorts and compares it), "No expiry" for a certificate that
 * never lapses, "Not recorded" when none is on file, and blank where the
 * requirement does not apply to the member or is not graded yet.
 */
export const certificationExpiryText = (cell: EvaluatedCell | undefined): string => {
  if (!cell) return '';
  if (cell.cell.expiry_date) return cell.cell.expiry_date.slice(0, 10);
  if (isMetTone(cell.tone)) return 'No expiry';
  if (cell.tone === CellTone.MISSING) return 'Not recorded';
  return '';
};

/** Frequency + target, e.g. "Annual · 24 hours" or "Biannual · certification". */
export const requirementMeta = (requirement: ComplianceMatrixRequirement | undefined): string => {
  if (!requirement) return '';
  const parts: string[] = [];
  if (requirement.frequency) {
    parts.push(requirement.frequency.replace(/_/g, ' '));
  }
  if (requirement.target && requirement.target_unit === 'percent_of_sessions') {
    parts.push(`${num(requirement.target)}% of sessions`);
  } else if (requirement.target && requirement.target_unit) {
    parts.push(`${num(requirement.target)} ${unitLabel(requirement.target_unit, requirement.target)}`);
  } else if (requirement.requirement_type) {
    parts.push(requirement.requirement_type.replace(/_/g, ' '));
  }
  if (requirement.credited_seat_label) {
    parts.push(`as ${requirement.credited_seat_label}`);
  }
  return parts.join(' · ');
};
