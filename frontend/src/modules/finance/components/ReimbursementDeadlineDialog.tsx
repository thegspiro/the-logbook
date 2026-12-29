/**
 * A finance manager gives a reimbursement request a later deadline for its
 * completion claim, with a reason (owner decision, 2026-12-16;
 * `app/services/reimbursement_request_expiry.py`). The server decides
 * whether the date is allowed and says why not; the dialog shows that on the
 * field and stays open.
 */

import React, { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { FormField } from '../../../components/ux/FormField';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { reimbursementRequestService } from '../services/reimbursementApi';
import type { ReimbursementRequestRecord } from '../types';

const REASON_MAX = 2000;

interface Props {
  request: ReimbursementRequestRecord;
  onClose: () => void;
  onExtended: (next: ReimbursementRequestRecord) => void;
}

export const ReimbursementDeadlineDialog: React.FC<Props> = ({ request, onClose, onExtended }) => {
  const uid = useId();
  const [dueOn, setDueOn] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const requestClose = useDiscardGuard({ isDirty: Boolean(dueOn || reason.trim()), onClose });

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!dueOn) next.dueOn = 'Choose the new last day.';
    if (!reason.trim()) next.reason = 'Say why the deadline is moving.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true);
    try {
      onExtended(await reimbursementRequestService.extendDeadline(request.id, dueOn, reason.trim()));
      toast.success('Deadline extended');
    } catch (err: unknown) {
      setErrors({ dueOn: getErrorMessage(err, 'Could not extend the deadline') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title="Extend the completion deadline"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : 'Extend deadline'}
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          {request.completionDueOn
            ? `The member has until ${formatCalendarDate(request.completionDueOn)} to send the completion claim. `
            : ''}
          They are emailed a reminder 14 days before the new date, or the next day if it is closer than that.
        </p>
        <FormField id={`${uid}-due`} label="New last day" required error={errors.dueOn}>
          {(field) => (
            <input
              {...field}
              type="date"
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
              className="form-input w-48"
            />
          )}
        </FormField>
        <FormField
          id={`${uid}-reason`}
          label="Reason"
          required
          error={errors.reason}
          maxLength={REASON_MAX}
          count={reason.length}
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              className="form-input"
            />
          )}
        </FormField>
      </div>
    </Modal>
  );
};
