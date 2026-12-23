/**
 * How a skills test's status and result read on screen, everywhere they are
 * shown. The records tab had these words and the member's own lists printed
 * the stored codes, or called every unscored test "In progress".
 */

import type { SkillTestListItem } from '../types/skillsTesting';

const LABELS: Record<string, string> = {
  draft: 'Draft',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  voided: 'Voided',
  pass: 'Passed',
  fail: 'Failed',
  incomplete: 'Incomplete',
};

/** The words for a stored status or result; an unknown one reads as itself. */
export function skillTestStatusLabel(status: string): string {
  return LABELS[status] ?? status.replace(/_/g, ' ');
}

/** Where a test stands, as its candidate reads it. */
export function memberTestStanding(test: Pick<SkillTestListItem, 'status' | 'result' | 'pending_validation'>): string {
  if (test.pending_validation) return 'Under review';
  switch (test.status) {
    case 'voided':
      return 'Withdrawn';
    case 'cancelled':
      return 'Cancelled';
    case 'draft':
      return 'Not started';
    case 'completed':
      return test.result === 'pass' || test.result === 'fail' ? skillTestStatusLabel(test.result) : 'Completed';
    default:
      return 'In progress';
  }
}
