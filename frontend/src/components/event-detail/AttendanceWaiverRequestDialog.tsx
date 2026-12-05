/**
 * The form a member fills in to ask to be excused from one training session
 * or business meeting (`workflow`).
 *
 * Built from the eligibility answer, not from the policy directly: that answer
 * carries the policy's form fields together with the cap figures and deadline
 * for this session, so the dialog shows exactly the fields the department
 * turned on and the server will accept. The server checks everything again on
 * submit; a refusal it sends back (a deadline passed while the dialog was open,
 * a check-in recorded in the meantime) is shown as it was worded.
 *
 * When the policy takes documents, the upload field follows the explanation.
 * Files chosen there go with the request in one multipart call, so a request
 * the department requires a document for is never saved without one.
 *
 * This is the card's way to ask, later or again. Declining a session that
 * counts asks in the RSVP form itself (owner decision 2026-12-05), from the
 * same fields (`useExcuseRequestForm`, `ExcuseRequestFields`).
 */

import React, { useState } from 'react';
import { Modal } from '../Modal';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';
import type { AttendanceWaiverEligibility, AttendanceWaiverRequest } from '../../types/attendanceWaiver';
import { formatDateTime } from '../../utils/dateFormatting';
import { useExcuseRequestForm } from '../../hooks/useExcuseRequestForm';
import { ExcuseRequestFields } from './ExcuseRequestFields';

interface AttendanceWaiverRequestDialogProps {
  eventTitle: string;
  eligibility: AttendanceWaiverEligibility;
  timezone: string;
  onClose: () => void;
  onSubmitted: (request: AttendanceWaiverRequest) => void;
  /** Training sessions when omitted. */
  workflow?: AttendanceWaiverWorkflow;
}

export const AttendanceWaiverRequestDialog: React.FC<AttendanceWaiverRequestDialogProps> = ({
  eventTitle,
  eligibility,
  timezone,
  onClose,
  onSubmitted,
  workflow = TRAINING_WAIVER_WORKFLOW,
}) => {
  const form = useExcuseRequestForm(eligibility, workflow);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.validate()) return;
    setSubmitting(true);
    try {
      onSubmitted(await form.send());
    } catch {
      // The form shows the refusal; the dialog stays open.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Ask to be excused"
      titleId="attendance-waiver-title"
      aria-describedby="attendance-waiver-description"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      isDirty={form.isDirty}
      footer={
        <>
          <button
            type="submit"
            disabled={submitting}
            className="btn-primary inline-flex w-full justify-center rounded-md text-base font-medium sm:ml-3 sm:w-auto sm:text-sm"
          >
            {submitting ? 'Sending...' : 'Send request'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary text-theme-text-secondary mt-3 inline-flex w-full justify-center text-base font-medium shadow-xs sm:mt-0 sm:ml-3 sm:w-auto sm:text-sm"
          >
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div id="attendance-waiver-description" className="text-theme-text-secondary space-y-2 text-sm">
          <p>
            Ask to be excused from <span className="text-theme-text-primary font-medium">{eventTitle}</span>. If it is
            approved, this {workflow.sessionWord} no longer counts toward {workflow.attendanceMeasure}. You can withdraw
            the request while it is waiting for a decision.
          </p>
          {eligibility.deadline && (
            <p>
              Requests for this {workflow.sessionWord} close {formatDateTime(eligibility.deadline, timezone)}.
            </p>
          )}
          {form.cap && <p>{form.cap} Only approved requests count.</p>}
        </div>

        <ExcuseRequestFields form={form} disabled={submitting} />
      </div>
    </Modal>
  );
};

export default AttendanceWaiverRequestDialog;
