/**
 * Mark a Zeffy payment that needs review as handled (owner decision
 * 2026-12-25), or a membership payment awaiting confirmation that was recorded
 * by hand instead (owner decision 2026-12-26).
 *
 * The Logbook will not undo some changes itself: a refund of dues already
 * credited, or a payment whose donation or event was deleted. The treasurer
 * (`finance.manage`) puts those right by hand and then says so here, with a
 * note. Nothing here moves money, and the window says that, so nobody takes
 * this button for the correction itself.
 *
 * The reason and refund on screen are sent back with the note. If Zeffy
 * changed the payment in the meantime the backend refuses, and the page
 * reloads the payment behind this window so the new figures replace the old.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { zeffyService } from '../services/api';
import type { ZeffyPayment } from '../types';
import { zeffyMoney } from '../utils/labels';

/** `ZeffyMarkHandled.note` (schemas/zeffy.py). */
const MAX_NOTE = 500;
const NOTE_FIELD_ID = 'zeffy-handled-note';

interface ZeffyMarkHandledDialogProps {
  payment: ZeffyPayment;
  onClose: () => void;
  onHandled: () => void;
  /** The backend refused: the payment on screen may be out of date. */
  onRefused: () => void;
}

export const ZeffyMarkHandledDialog: React.FC<ZeffyMarkHandledDialogProps> = ({
  payment,
  onClose,
  onHandled,
  onRefused,
}) => {
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A held payment's reason says nothing about a refund, so it is stated here:
  // this figure is what the treasurer is confirming they dealt with. Only a held
  // payment gets a balance; one that needs review has it in its reason, which
  // also counts a deletion or a lost dispute.
  const refunded = Number(payment.refundedAmount);
  const requestClose = useDiscardGuard({ isDirty: note !== '', onClose });

  const save = async () => {
    setError(null);
    const trimmed = note.trim();
    if (!trimmed || trimmed.length > MAX_NOTE) {
      setNoteError(
        trimmed ? `Keep the note under ${String(MAX_NOTE)} characters.` : 'Say what was done about this payment.'
      );
      document.getElementById(NOTE_FIELD_ID)?.focus();
      return;
    }
    setSaving(true);
    try {
      await zeffyService.markHandled(payment.zeffyPaymentId, {
        note: trimmed,
        reviewedDetail: payment.stateDetail ?? '',
        reviewedRefundedAmount: payment.refundedAmount,
      });
      toast.success('Payment marked as handled');
      onHandled();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not mark the payment as handled.'));
      onRefused();
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void save();
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title="Mark as handled"
      titleId="zeffy-mark-handled-title"
      onSubmit={handleSubmit}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            Mark as handled
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="text-theme-text-secondary space-y-2 text-sm">
          <p>
            <span className="text-theme-text-primary font-medium">{payment.payerName ?? 'A payer'}</span> paid{' '}
            <span className="text-theme-text-primary font-medium">{zeffyMoney(payment.amount, payment.currency)}</span>{' '}
            through Zeffy.
          </p>
          {refunded > 0 && (
            <p className="text-theme-text-primary font-medium">
              {zeffyMoney(refunded, payment.currency)} of it has been refunded
              {payment.awaitingDuesConfirmation &&
                `, leaving ${zeffyMoney(Number(payment.amount) - refunded, payment.currency)}`}
              .
            </p>
          )}
          <p className="text-theme-text-primary font-medium">{payment.stateDetail}</p>
          {payment.awaitingDuesConfirmation ? (
            <p>
              Use this when the payment has already been recorded by hand. It credits nobody&apos;s dues, and afterwards
              no member can be credited from this payment. Your name and this note are kept in the audit log. If Zeffy
              changes the payment later, it will need review.
            </p>
          ) : (
            <p>
              This moves no money: correct the record first. Your name and this note are kept in the audit log. If Zeffy
              changes the payment again, it will need review again.
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
            {error}
          </p>
        )}

        <FormField
          id={NOTE_FIELD_ID}
          label="What was done"
          required
          error={noteError ?? undefined}
          maxLength={MAX_NOTE}
          count={note.length}
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              className="form-input"
              placeholder={
                payment.awaitingDuesConfirmation
                  ? 'e.g. Recorded by hand on the member’s dues'
                  : 'e.g. Refund agreed with the member; new dues billed'
              }
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setNoteError(null);
              }}
            />
          )}
        </FormField>
      </div>
    </Modal>
  );
};
