import type { ReimbursementStoredCommitment } from '../types';

/** How the months are counted, in a phrase: "24 months from the last payment". */
export function commitmentSummary(terms: ReimbursementStoredCommitment): string {
  const months = `${terms.months} month${terms.months === 1 ? '' : 's'}`;
  if (terms.starts_from === 'course_end') return `${months} from the course end date`;
  if (terms.starts_from === 'certification') {
    return `${months} from the date answered to "${terms.start_question ?? 'the certification date'}" on the completion claim`;
  }
  return `${months} from the day the last payment is made`;
}
