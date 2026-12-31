/**
 * Display helpers shared by the shift history import review screens.
 *
 * The analysis refers to people and units by reference — a user id, a
 * `new:<key>` for a member the commit will create, an apparatus id, or a unit
 * key for an outside unit the commit will add — and these turn a reference
 * into the name the reviewer recognises.
 */

import { countOf } from '../../../../utils/countOf';
import { formatNumber } from '../../../../utils/dateFormatting';
import type {
  HistoryImportAnalysis,
  HistoryImportAttendance,
  HistoryImportMember,
} from '../../../../modules/scheduling/types/historyImport';
import { UnitTargetKind } from '../../../../modules/scheduling/types/historyImport';

export const NEW_MEMBER_PREFIX = 'new:';

export const memberLabel = (analysis: HistoryImportAnalysis, ref: string): string => {
  if (ref.startsWith(NEW_MEMBER_PREFIX)) {
    const key = ref.slice(NEW_MEMBER_PREFIX.length);
    const source = analysis.members.find((m) => m.key === key);
    return `${source?.display_name || key} (new, archived)`;
  }
  return analysis.options.members.find((m) => m.id === ref)?.name ?? 'Unknown member';
};

export const unitLabel = (analysis: HistoryImportAnalysis, kind: string, ref: string): string => {
  if (kind === UnitTargetKind.NEW_EXTERNAL) {
    const source = analysis.units.find((u) => u.key === ref);
    return source ? `${source.new_unit_name} (${source.new_agency_name}, new)` : ref;
  }
  const option = analysis.options.units.find((u) => u.id === ref);
  if (!option) return 'Unknown unit';
  return option.agency_name ? `${option.name} (${option.agency_name})` : option.name;
};

export const attendanceUnitLabel = (analysis: HistoryImportAnalysis, att: HistoryImportAttendance): string =>
  unitLabel(analysis, att.unit_kind, att.unit_ref);

/** Minutes as hours, to the quarter hour where that is exact: 1530 → "25.5 h". */
export const hoursLabel = (minutes: number): string => {
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(2).replace(/0$/, '')} h`;
};

export const memberSourceLabel = (member: HistoryImportMember): string => {
  const parts = [member.display_name];
  if (member.membership_number) parts.push(`#${member.membership_number}`);
  if (member.email) parts.push(member.email);
  if (member.username) parts.push(`@${member.username}`);
  return parts.filter(Boolean).join(' · ') || member.key;
};

/** Settled resolutions need nothing more from the reviewer. */
export const isSettled = (status: string): boolean => ['matched', 'mapped', 'create'].includes(status);

/** How much of a review tab is left: "1 of 3 people needs a decision." */
export const decisionsLeft = (unresolved: number, total: number, one: string, many: string): string => {
  if (unresolved > 0) {
    return `${formatNumber(unresolved)} of ${countOf(total, one, many)} ${unresolved === 1 ? 'needs' : 'need'} a decision.`;
  }
  return total === 1 ? `The one ${one} is settled.` : `All ${countOf(total, one, many)} are settled.`;
};

export const RESOLUTION_LABELS: Record<string, string> = {
  matched: 'Matched',
  mapped: 'Mapped',
  create: 'Will be created',
  conflict: 'Conflict',
  ambiguous: 'More than one match',
  unmatched: 'No match',
};

/** Short names for the backend's issue codes, for the Rows tab's filter chips. */
const ISSUE_LABELS: Record<string, string> = {
  probable_match: 'Probable crew match',
  probable_existing_match: 'Matches a scheduled shift',
  duplicate_member_in_shift: 'Member listed twice',
  overlapping_entries: 'Overlapping times',
  attendance_too_long: 'Too long',
  row_error: 'Unreadable row',
  position_unmatched: 'Unknown position',
  unit_default_seat: 'Unit needs a default position',
  new_member_without_name: 'New member needs a name',
  new_member_identifier_taken: 'Identifier already taken',
  duplicate_source_id: 'Repeated source ID',
};

export const issueLabel = (code: string): string => {
  const known = ISSUE_LABELS[code];
  if (known) return known;
  if (code.startsWith('member_')) return 'Member not settled';
  if (code.startsWith('unit_')) return 'Unit not settled';
  const words = code.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * How a name, unit or seat in an import file was resolved. Settled states
 * (matched, mapped, create) read green or blue; ones that still need the
 * reviewer read amber or red.
 */
export const HISTORY_IMPORT_RESOLUTION_COLORS: Record<string, string> = {
  matched: 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/20',
  mapped: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  create: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  conflict: 'bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20',
  ambiguous: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
  unmatched: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/20',
};
