/**
 * A reimbursement request's service commitment: the words the member agrees
 * to before submitting a draft, and once submitted, what they agreed to and
 * when its months run.
 *
 * The start and end dates are the server's (CLAUDE.md pitfall #29): it
 * derives them from the payouts, the course end date or the verified
 * certification answer, and this panel only says which one they wait on.
 */
import React, { useId } from 'react';
import { formatCalendarDate, formatDateTime } from '@/utils/dateFormatting';
import type { ReimbursementStoredCommitment } from '../types';
import { commitmentSummary, repaymentSummary } from '../utils/commitmentSummary';

interface AgreeProps {
  terms: ReimbursementStoredCommitment;
  /** Only the member can agree, so a finance manager sees the terms only. */
  canAgree: boolean;
  requesterName?: string | null | undefined;
  agreed: boolean;
  onAgreedChange: (agreed: boolean) => void;
}

/** The terms on a draft, with the box the member ticks before submitting. */
export const CommitmentAgreement: React.FC<AgreeProps> = ({
  terms,
  canAgree,
  requesterName,
  agreed,
  onAgreedChange,
}) => {
  const id = useId();
  return (
    <section className="border-theme-surface-border mt-4 border-t pt-4" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="text-theme-text-secondary text-xs font-medium">
        Service commitment
      </h2>
      <p className="text-theme-text-primary mt-1 text-sm">{commitmentSummary(terms)}.</p>
      <p className="text-theme-text-primary mt-1 text-sm">{repaymentSummary(terms)}</p>
      <blockquote className="border-theme-surface-border text-theme-text-primary mt-2 border-l-4 pl-3 text-sm whitespace-pre-line">
        {terms.text}
      </blockquote>
      {canAgree ? (
        <label className="text-theme-text-primary mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox mt-0.5"
            checked={agreed}
            onChange={(event) => onAgreedChange(event.target.checked)}
          />
          <span>I agree to this service commitment.</span>
        </label>
      ) : (
        <p className="text-theme-text-secondary mt-2 text-sm">
          Only {requesterName || 'the member'} can agree to this, so only they can submit the request.
        </p>
      )}
    </section>
  );
};

interface AgreedProps {
  terms: ReimbursementStoredCommitment;
  acceptedAt?: string | null | undefined;
  startsOn?: string | null | undefined;
  endsOn?: string | null | undefined;
  /** The day the member left during the months, which ends them. */
  leftOn?: string | null | undefined;
  tz: string;
}

/** The terms a submitted request carries, and where its months stand. */
export const CommitmentAgreed: React.FC<AgreedProps> = ({ terms, acceptedAt, startsOn, endsOn, leftOn, tz }) => {
  const id = useId();
  return (
    <section className="border-theme-surface-border mt-4 border-t pt-4" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="text-theme-text-secondary text-xs font-medium">
        Service commitment
      </h2>
      <p className="text-theme-text-primary mt-1 text-sm">
        {commitmentSummary(terms)}.{acceptedAt && <> Agreed {formatDateTime(acceptedAt, tz)}.</>}
      </p>
      <p className="text-theme-text-primary mt-1 text-sm">{repaymentSummary(terms)}</p>
      {leftOn ? (
        <p className="text-theme-text-primary mt-1 text-sm">The member left on {formatCalendarDate(leftOn)}.</p>
      ) : startsOn && endsOn ? (
        <p className="text-theme-text-primary mt-1 text-sm">
          Runs from {formatCalendarDate(startsOn)} to {formatCalendarDate(endsOn)}.
        </p>
      ) : (
        <p className="text-theme-text-secondary mt-1 text-sm">Not started yet.</p>
      )}
      <blockquote className="border-theme-surface-border text-theme-text-primary mt-2 border-l-4 pl-3 text-sm whitespace-pre-line">
        {terms.text}
      </blockquote>
    </section>
  );
};
