/**
 * One member's dues ledger: every payment recorded against the record.
 *
 * The dues row carries only the derived total and the latest payment's
 * detail; this is the underlying list (`GET /finance/dues/:id/payments`),
 * and the only place earlier payments can be read back. A payment cannot be
 * edited or removed once recorded; `onReverse` offers taking one back instead,
 * for a returned check or a refund (owner decision 2026-12-26), and a reversed
 * payment stays listed with who reversed it and why. Each payment names who
 * recorded it (owner decision 2026-11-01).
 */

import React, { useEffect, useState } from 'react';
import { Modal } from '../../../components/Modal';
import { getErrorMessage } from '../../../utils/errorHandling';
import { formatCurrency } from '../../../utils/currencyFormatting';
import { formatDateTime } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { duesService } from '../services/api';
import { DUES_PAYMENT_METHODS } from '../utils/dues';
import { DuesStatus } from '../types';
import type { DuesPayment, MemberDues } from '../types';

const METHOD_LABELS: Record<string, string> = Object.fromEntries(DUES_PAYMENT_METHODS.map((m) => [m.value, m.label]));

interface DuesLedgerDialogProps {
  dues: MemberDues;
  memberLabel: string;
  onClose: () => void;
  /** Offered beside each payment that still counts; left out for a viewer who may not reverse one. */
  onReverse?: ((payment: DuesPayment) => void) | undefined;
}

export const DuesLedgerDialog: React.FC<DuesLedgerDialogProps> = ({ dues, memberLabel, onClose, onReverse }) => {
  const tz = useTimezone();
  const [payments, setPayments] = useState<DuesPayment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    duesService
      .listPayments(dues.id)
      .then((rows) => {
        if (!cancelled) setPayments(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'Could not load the payment history'));
      });
    return () => {
      cancelled = true;
    };
  }, [dues.id]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Payment history"
      titleId="dues-ledger-title"
      size="lg"
      footer={
        <button type="button" onClick={onClose} className="btn-secondary">
          Close
        </button>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {memberLabel}: {formatCurrency(dues.amountPaid)} paid of {formatCurrency(dues.amountDue)}.
        </p>
        {dues.waiveReason && (
          <p className="alert-warning rounded-lg p-3 text-sm">
            {dues.status === DuesStatus.EXEMPT ? 'Exempt' : 'Waived'}: {dues.waiveReason}
          </p>
        )}

        {error ? (
          <p role="alert" className="alert-danger rounded-lg p-3 text-sm">
            {error}
          </p>
        ) : payments === null ? (
          <p className="text-theme-text-secondary text-sm">Loading payments…</p>
        ) : payments.length === 0 ? (
          <p className="text-theme-text-secondary text-sm">No payments have been recorded against these dues.</p>
        ) : (
          <ul className="divide-theme-surface-border border-theme-surface-border divide-y rounded-lg border">
            {payments.map((payment) => (
              <li key={payment.id} className="split-row gap-1 p-3 text-sm">
                <div className="split-row-main">
                  <p className="text-theme-text-primary flex flex-wrap items-center gap-2 font-medium">
                    <span className={payment.reversedAt ? 'line-through' : undefined}>
                      {formatCurrency(payment.amount)}
                    </span>
                    {payment.reversedAt && (
                      <span className="badge bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300">
                        Reversed
                      </span>
                    )}
                  </p>
                  <p className="text-theme-text-secondary text-xs">
                    {[
                      payment.paymentMethod ? (METHOD_LABELS[payment.paymentMethod] ?? payment.paymentMethod) : null,
                      payment.transactionReference ? `Ref. ${payment.transactionReference}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No method recorded'}
                  </p>
                  {payment.notes && <p className="text-theme-text-secondary mt-1 text-xs">{payment.notes}</p>}
                  {(payment.recordedByName || payment.recordedBy) && (
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Recorded by {payment.recordedByName || 'a former member'}
                    </p>
                  )}
                  {payment.reversedAt && (
                    <p className="text-theme-text-secondary mt-1 text-xs">
                      Reversed {formatDateTime(payment.reversedAt, tz)} by {payment.reversedByName || 'a former member'}
                      : {payment.reversalReason}
                    </p>
                  )}
                </div>
                <div className="split-row-aside space-y-2 sm:text-right">
                  <p className="text-theme-text-secondary text-xs">Received {formatDateTime(payment.receivedAt, tz)}</p>
                  {onReverse && !payment.reversedAt && (
                    <button
                      type="button"
                      onClick={() => onReverse(payment)}
                      aria-label={`Reverse payment of ${formatCurrency(payment.amount)}`}
                      className="btn-secondary px-3 py-1 text-xs"
                    >
                      Reverse payment
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
};
