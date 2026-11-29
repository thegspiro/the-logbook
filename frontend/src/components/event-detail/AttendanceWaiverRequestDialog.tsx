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
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Modal } from '../Modal';
import { ErrorSummary, FormField } from '../ux';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from '../../hooks/useFieldErrors';
import { TRAINING_WAIVER_WORKFLOW, type AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';
import { AttendanceWaiverReasonText } from '../../constants/enums';
import type { AttendanceWaiverEligibility, AttendanceWaiverRequest } from '../../types/attendanceWaiver';
import { formatDateTime } from '../../utils/dateFormatting';
import { capSummary, WAIVER_TEXT_MAX_LENGTH } from '../../utils/attendanceWaivers';
import { WaiverAttachmentField, type WaiverAttachmentSelection } from '../waivers/WaiverAttachmentField';
import { WaiverAttachmentMode } from '../../services/waiverAttachmentService';

type Field = 'category' | 'reason';

const FIELDS: FieldSpecs<Field> = {
  category: { id: 'attendance-waiver-category', label: 'Reason category' },
  reason: { id: 'attendance-waiver-reason', label: 'Explanation' },
};

interface AttendanceWaiverRequestDialogProps {
  eventTitle: string;
  eligibility: AttendanceWaiverEligibility;
  timezone: string;
  onClose: () => void;
  onSubmitted: (request: AttendanceWaiverRequest) => void;
  /** Training sessions when omitted. */
  workflow?: AttendanceWaiverWorkflow;
  /**
   * Opened because the member just answered Not going: says so, and starts
   * the explanation from the note they wrote on the RSVP (owner decision,
   * 2026-11-29), which they can edit before sending.
   */
  declinedNote?: string | undefined;
}

export const AttendanceWaiverRequestDialog: React.FC<AttendanceWaiverRequestDialogProps> = ({
  eventTitle,
  eligibility,
  timezone,
  onClose,
  onSubmitted,
  workflow = TRAINING_WAIVER_WORKFLOW,
  declinedNote,
}) => {
  const showReason = eligibility.reason_text !== AttendanceWaiverReasonText.OFF;
  const initialReason = showReason ? (declinedNote ?? '').slice(0, WAIVER_TEXT_MAX_LENGTH) : '';
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState(initialReason);
  const [submitting, setSubmitting] = useState(false);
  const [documents, setDocuments] = useState<WaiverAttachmentSelection>({ files: [], valid: true });
  const [documentMissing, setDocumentMissing] = useState(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const { errors, formError, setErrors, setFromApiError, summary, clear } = useFieldErrors(FIELDS);

  const showCategory = eligibility.categories.length > 0;
  const reasonRequired = eligibility.reason_text === AttendanceWaiverReasonText.REQUIRED;
  const cap = useMemo(() => capSummary(eligibility), [eligibility]);
  const attachmentMode = workflow.takesDocuments
    ? (eligibility.attachment ?? WaiverAttachmentMode.OFF)
    : WaiverAttachmentMode.OFF;
  const documentRequired = attachmentMode === WaiverAttachmentMode.REQUIRED;
  const handleDocuments = useCallback((next: WaiverAttachmentSelection) => {
    setDocuments(next);
    if (next.files.length > 0) setDocumentMissing(false);
  }, []);

  const validate = (): FieldErrors<Field> => {
    const found: FieldErrors<Field> = {};
    if (showCategory && eligibility.category_required && !category) found.category = 'Choose a category.';
    if (showReason && reasonRequired && !reason.trim()) found.reason = 'Say briefly why you cannot attend.';
    return found;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validate();
    const missing = documentRequired && documents.files.length === 0;
    setDocumentMissing(missing);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setSummaryFocus((n) => n + 1);
      return;
    }
    // The field states its own problems (type, size, count) beside itself.
    if (missing || (attachmentMode !== WaiverAttachmentMode.OFF && !documents.valid && documents.files.length > 0)) {
      return;
    }
    clear();
    setSubmitting(true);
    try {
      // `|| undefined` omits a blank field (pitfall #1): the backend refuses a
      // category it does not list, and an empty string is not one.
      const body = {
        event_id: eligibility.event_id,
        category: (showCategory && category) || undefined,
        reason: (showReason && reason.trim()) || undefined,
      };
      const files = attachmentMode === WaiverAttachmentMode.OFF ? [] : documents.files;
      const request =
        files.length > 0
          ? await workflow.service.submitWithAttachments(body, files)
          : await workflow.service.submit(body);
      onSubmitted(request);
    } catch (err: unknown) {
      setFromApiError(err, 'Your request could not be sent. Try again.');
      setSummaryFocus((n) => n + 1);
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
      isDirty={Boolean(category || reason.trim() !== initialReason.trim() || documents.files.length > 0)}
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
          {declinedNote !== undefined && (
            <p className="text-theme-text-primary font-medium">
              Your RSVP is saved as Not going. That does not excuse you: this {workflow.sessionWord} still counts
              against you unless an officer approves a request.
            </p>
          )}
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
          {cap && <p>{cap} Only approved requests count.</p>}
        </div>

        <ErrorSummary items={summary} formError={formError} focusKey={summaryFocus} />

        {showCategory && (
          <FormField
            id={FIELDS.category.id}
            label={FIELDS.category.label}
            required={eligibility.category_required}
            optional={!eligibility.category_required}
            error={errors.category}
          >
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={submitting}
              >
                <option value="">{eligibility.category_required ? 'Choose a category' : 'No category'}</option>
                {eligibility.categories.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        )}

        {showReason && (
          <FormField
            id={FIELDS.reason.id}
            label={FIELDS.reason.label}
            required={reasonRequired}
            optional={!reasonRequired}
            error={errors.reason}
            maxLength={WAIVER_TEXT_MAX_LENGTH}
            count={reason.length}
            hint="Seen only by you and the officers who decide requests."
          >
            {(field) => (
              <textarea
                {...field}
                className="form-input"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={submitting}
              />
            )}
          </FormField>
        )}

        {attachmentMode !== WaiverAttachmentMode.OFF && (
          <WaiverAttachmentField mode={attachmentMode} onChange={handleDocuments} showRequiredError={documentMissing} />
        )}
      </div>
    </Modal>
  );
};

export default AttendanceWaiverRequestDialog;
