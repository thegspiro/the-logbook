/**
 * The payout stages of an approved reimbursement request, and the way to
 * pay each: the member raises their own expense report for a stage paid to
 * them, and the finance office raises a check request for one paid to the
 * vendor (owner decisions, 2026-12-16;
 * `app/services/reimbursement_request_payouts.py`).
 *
 * Where each stage stands and who may pay it are the server's answer
 * (`state`, `canPayMember`, `canPayVendor`), not a rule worked out here
 * (CLAUDE.md pitfall #29).
 */

import React, { useId } from 'react';
import { Link, useNavigate } from 'react-router';
import { Banknote, FileText } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { reimbursementRequestService } from '../services/reimbursementApi';
import {
  REIMBURSEMENT_PAYOUT_AFTER_LABELS,
  REIMBURSEMENT_PAYOUT_PAYEE_LABELS,
  REIMBURSEMENT_PAYOUT_STATE_LABELS,
  ReimbursementPayoutState,
  type ReimbursementPayoutPayment,
  type ReimbursementPayoutStage,
  type ReimbursementRequestRecord,
} from '../types';

interface Props {
  request: ReimbursementRequestRecord;
}

const paymentPath = (kind: ReimbursementPayoutPayment['kind'], id: string): string =>
  kind === 'expense_report' ? `/finance/expenses/${id}` : `/finance/check-requests/${id}`;

export const ReimbursementPayoutsPanel: React.FC<Props> = ({ request: r }) => {
  const uid = useId();
  const tz = useTimezone();
  const navigate = useNavigate();
  const { busy, run } = useSubmitGuard();

  if (r.payouts.length === 0) return null;

  const pay = (stage: ReimbursementPayoutStage, to: 'member' | 'vendor') =>
    run(async () => {
      try {
        const payment =
          to === 'member'
            ? await reimbursementRequestService.payStageToMember(r.id, stage.position)
            : await reimbursementRequestService.payStageToVendor(r.id, stage.position);
        toast.success(
          to === 'member'
            ? `Expense report ${payment.number} started: attach your receipt and submit it`
            : `Check request ${payment.number} started: attach the invoice and submit it`
        );
        void navigate(paymentPath(payment.kind, payment.id));
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not start the payment'));
      }
    });

  return (
    <section className="card p-6" aria-labelledby={`${uid}-heading`}>
      <h2 id={`${uid}-heading`} className="text-theme-text-primary text-lg font-semibold">
        Payouts
      </h2>
      <p className="text-theme-text-secondary mt-1 text-sm">
        Each stage is paid through an expense report to the member or a check request to the vendor.
      </p>
      <ol className="mt-4 space-y-3">
        {r.payouts.map((stage) => (
          <li key={stage.position} className="border-theme-surface-border rounded-md border p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-theme-text-primary min-w-0 font-medium wrap-break-word">{stage.label}</p>
              <p className="text-theme-text-primary font-semibold">{formatCurrency(stage.amount)}</p>
            </div>
            <p className="text-theme-text-secondary mt-1 text-sm">
              {REIMBURSEMENT_PAYOUT_AFTER_LABELS[stage.after]}, to{' '}
              {REIMBURSEMENT_PAYOUT_PAYEE_LABELS[stage.payee].toLowerCase()}
            </p>
            <p className="text-theme-text-primary mt-1 text-sm">
              {REIMBURSEMENT_PAYOUT_STATE_LABELS[stage.state]}
              {stage.state === ReimbursementPayoutState.PAID && stage.paidAt ? ` ${formatDate(stage.paidAt, tz)}` : ''}
              {stage.paymentKind && stage.paymentId && stage.paymentNumber && (
                <>
                  {' · '}
                  <Link
                    to={paymentPath(stage.paymentKind, stage.paymentId)}
                    className="text-theme-text-primary font-medium underline"
                  >
                    {stage.paymentNumber}
                  </Link>
                </>
              )}
            </p>
            {(stage.canPayMember || stage.canPayVendor) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {stage.canPayMember && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pay(stage, 'member')}
                    className="btn-primary inline-flex items-center gap-1.5 text-sm"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    Claim this payment
                  </button>
                )}
                {stage.canPayVendor && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pay(stage, 'vendor')}
                    className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                  >
                    <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                    Pay the vendor by check
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
};
