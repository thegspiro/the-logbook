/**
 * What a member who left during their service commitment owes back, and
 * the finance office's record of what they repaid or waived (owner
 * decisions, 2026-12-16 and 2026-12-24;
 * `app/services/reimbursement_request_repayment.py`).
 *
 * What is owed and who may record against it are the server's answers
 * (`repaymentDue`, `repaymentOutstanding`, `canRecordRepayment`), not worked
 * out here (CLAUDE.md pitfall #29). Each entry names the outstanding amount
 * the page showed, so a second tap, or an entry someone else made meanwhile,
 * is refused rather than counted twice.
 */

import React, { useId, useState } from 'react';
import { HandCoins } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '@/components/Modal';
import { FormField } from '@/components/ux/FormField';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatCalendarDate, formatDateTime, getTodayLocalDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { reimbursementRequestService } from '../services/reimbursementApi';
import type { ReimbursementRepaymentPayload, ReimbursementRequestRecord } from '../types';

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
const METHOD_MAX = 50;
const REFERENCE_MAX = 200;
const NOTE_MAX = 2000;

type Kind = ReimbursementRepaymentPayload['kind'];

interface Props {
  request: ReimbursementRequestRecord;
  onChanged: (next: ReimbursementRequestRecord) => void;
}

export const ReimbursementRepaymentPanel: React.FC<Props> = ({ request: r, onChanged }) => {
  const uid = useId();
  const tz = useTimezone();
  const [recording, setRecording] = useState<Kind | null>(null);
  if (r.repaymentDue == null) return null;
  const outstanding = r.repaymentOutstanding ?? r.repaymentDue;
  const settled = Boolean(r.repaymentSettledAt);

  return (
    <section className="card p-6" aria-labelledby={`${uid}-heading`}>
      <h2 id={`${uid}-heading`} className="text-theme-text-primary text-lg font-semibold">
        Repayment
      </h2>
      <p className="text-theme-text-primary mt-2 flex items-start gap-2 text-sm">
        <HandCoins className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {r.memberLeftOn
            ? `The member left on ${formatCalendarDate(r.memberLeftOn)}, during the service commitment, and owed ${formatCurrency(r.repaymentDue)} back.`
            : `${formatCurrency(r.repaymentDue)} was owed back.`}{' '}
          {settled
            ? `Settled${r.repaymentSettledAt ? ` ${formatDateTime(r.repaymentSettledAt, tz)}` : ''}.`
            : `Still owed: ${formatCurrency(outstanding)}.`}
        </span>
      </p>
      {(r.repayments ?? []).length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {(r.repayments ?? []).map((entry) => (
            <li key={entry.id} className="border-theme-surface-border border-l-4 pl-3">
              <p className="text-theme-text-primary">
                {entry.kind === 'waived'
                  ? `${formatCurrency(entry.amount)} waived`
                  : `${formatCurrency(entry.amount)} repaid${entry.receivedOn ? ` on ${formatCalendarDate(entry.receivedOn)}` : ''}`}
                {entry.method ? `, ${entry.method}` : ''}
                {entry.reference ? ` (${entry.reference})` : ''}
              </p>
              {entry.note && <p className="text-theme-text-secondary whitespace-pre-line">{entry.note}</p>}
              <p className="text-theme-text-secondary text-xs">Recorded {formatDateTime(entry.createdAt, tz)}</p>
            </li>
          ))}
        </ul>
      )}
      {r.canRecordRepayment && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => setRecording('repaid')} className="btn-primary">
            Record a repayment
          </button>
          <button type="button" onClick={() => setRecording('waived')} className="btn-secondary">
            Waive the rest
          </button>
        </div>
      )}
      {recording && (
        <RepaymentDialog
          request={r}
          kind={recording}
          outstanding={String(outstanding)}
          onClose={() => setRecording(null)}
          onRecorded={(next) => {
            setRecording(null);
            onChanged(next);
          }}
        />
      )}
    </section>
  );
};

interface DialogProps {
  request: ReimbursementRequestRecord;
  kind: Kind;
  outstanding: string;
  onClose: () => void;
  onRecorded: (next: ReimbursementRequestRecord) => void;
}

const RepaymentDialog: React.FC<DialogProps> = ({ request, kind, outstanding, onClose, onRecorded }) => {
  const uid = useId();
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const waiving = kind === 'waived';
  const [amount, setAmount] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [method, setMethod] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const requestClose = useDiscardGuard({
    isDirty: Boolean(amount.trim() || method.trim() || reference.trim() || note.trim()),
    onClose,
  });

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (waiving) {
      if (!note.trim()) next.note = 'Say why the rest is waived.';
    } else {
      const value = amount.trim();
      if (!AMOUNT_PATTERN.test(value) || Number(value) <= 0) next.amount = 'Enter the amount repaid, such as 150.00.';
      else if (Number(value) > Number(outstanding))
        next.amount = `Only ${formatCurrency(outstanding)} is owed; record no more than that.`;
      if (!receivedOn) next.receivedOn = 'Choose the day it came in.';
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const payload: ReimbursementRepaymentPayload = waiving
      ? { kind, note: note.trim(), expectedOutstanding: outstanding }
      : {
          kind,
          amount: Number(amount.trim()).toFixed(2),
          receivedOn,
          method: method.trim() || undefined,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
          expectedOutstanding: outstanding,
        };
    setSaving(true);
    try {
      onRecorded(await reimbursementRequestService.recordRepayment(request.id, payload));
      toast.success(waiving ? 'The rest is waived' : 'Repayment recorded');
    } catch (err: unknown) {
      setErrors({
        [waiving ? 'note' : 'amount']: getErrorMessage(err, 'Could not record it'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={waiving ? 'Waive the rest' : 'Record a repayment'}
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : waiving ? `Waive ${formatCurrency(outstanding)}` : 'Record repayment'}
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {waiving
            ? `The ${formatCurrency(outstanding)} still owed is written off and the repayment is settled. The reason is kept on the request.`
            : `${formatCurrency(outstanding)} is still owed. Record what came back; once it is all repaid, the repayment is settled.`}
        </p>
        {!waiving && (
          <>
            <FormField id={`${uid}-amount`} label="Amount repaid" required error={errors.amount}>
              {(field) => (
                <input
                  {...field}
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="form-input w-40"
                />
              )}
            </FormField>
            <FormField id={`${uid}-received`} label="Received on" required error={errors.receivedOn}>
              {(field) => (
                <input
                  {...field}
                  type="date"
                  max={today}
                  value={receivedOn}
                  onChange={(e) => setReceivedOn(e.target.value)}
                  className="form-input w-48"
                />
              )}
            </FormField>
            <FormField id={`${uid}-method`} label="How it was paid" hint="For example, check or cash.">
              {(field) => (
                <input
                  {...field}
                  type="text"
                  maxLength={METHOD_MAX}
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="form-input"
                />
              )}
            </FormField>
            <FormField id={`${uid}-reference`} label="Reference" hint="A check number or receipt number.">
              {(field) => (
                <input
                  {...field}
                  type="text"
                  maxLength={REFERENCE_MAX}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className="form-input"
                />
              )}
            </FormField>
          </>
        )}
        <FormField
          id={`${uid}-note`}
          label={waiving ? 'Reason' : 'Note'}
          required={waiving}
          error={errors.note}
          maxLength={NOTE_MAX}
          count={note.length}
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              value={note}
              maxLength={NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              className="form-input"
            />
          )}
        </FormField>
      </div>
    </Modal>
  );
};
