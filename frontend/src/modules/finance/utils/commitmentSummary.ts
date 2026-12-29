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

/**
 * What leaving early repays, in a sentence, as the backend works it out
 * (reimbursement_request_repayment.amount_owed). Terms agreed before the
 * repayment rules existed carry none and are read as `full`, as there.
 */
export function repaymentSummary(terms: ReimbursementStoredCommitment): string {
  const before = 'Leaving before the months start repays everything paid so far';
  if (terms.repayment === 'prorated') {
    return `${before}; leaving during them repays the share of it for the whole months left.`;
  }
  if (terms.repayment === 'tiers') {
    const tiers = (terms.tiers ?? [])
      .map((t) => `${String(Number(t.percent))}% before the end of month ${String(t.through_month)}`)
      .join(', ');
    return `${before}; leaving during them repays ${tiers}, and nothing after that.`;
  }
  return `${before} or during them.`;
}
