/**
 * The fields of a request to be excused, and sending it: one definition for
 * the RSVP form's "Ask to be excused" section (owner decision 2026-12-05) and
 * the waiver card's dialog, so the two cannot ask for different things.
 *
 * Built from the server's eligibility answer, which carries the policy's
 * fields together with the cap and deadline for this session. The server
 * checks everything again on send; a refusal it returns is shown as worded.
 */

import { useCallback, useMemo, useState } from 'react';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from './useFieldErrors';
import { AttendanceWaiverReasonText } from '../constants/enums';
import type { AttendanceWaiverEligibility, AttendanceWaiverRequest } from '../types/attendanceWaiver';
import type { AttendanceWaiverWorkflow } from '../utils/attendanceWaiverWorkflows';
import { capSummary } from '../utils/attendanceWaivers';
import { getErrorMessage } from '../utils/errorHandling';
import type { WaiverAttachmentSelection } from '../components/waivers/WaiverAttachmentField';
import { WaiverAttachmentMode } from '../services/waiverAttachmentService';

export type ExcuseRequestField = 'category' | 'reason';

export const EXCUSE_REQUEST_FIELDS: FieldSpecs<ExcuseRequestField> = {
  category: { id: 'attendance-waiver-category', label: 'Reason category' },
  reason: { id: 'attendance-waiver-reason', label: 'Explanation' },
};

const NO_DOCUMENTS: WaiverAttachmentSelection = { files: [], valid: true };

const SEND_FAILED = 'Your request could not be sent. Try again.';

/** One occurrence of a series to ask about, and how to name it to the member. */
export interface ExcuseRequestTarget {
  event_id: string;
  label: string;
}

export const useExcuseRequestForm = (
  eligibility: AttendanceWaiverEligibility | null,
  workflow: AttendanceWaiverWorkflow
) => {
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [documents, setDocuments] = useState<WaiverAttachmentSelection>(NO_DOCUMENTS);
  const [documentMissing, setDocumentMissing] = useState(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const { errors, formError, setErrors, setFormError, setFromApiError, summary, clear } =
    useFieldErrors(EXCUSE_REQUEST_FIELDS);

  const showCategory = (eligibility?.categories.length ?? 0) > 0;
  const categoryRequired = showCategory && Boolean(eligibility?.category_required);
  const showReason = eligibility !== null && eligibility.reason_text !== AttendanceWaiverReasonText.OFF;
  const reasonRequired = eligibility?.reason_text === AttendanceWaiverReasonText.REQUIRED;
  const cap = useMemo(() => (eligibility ? capSummary(eligibility) : null), [eligibility]);
  const attachmentMode =
    eligibility && workflow.takesDocuments
      ? (eligibility.attachment ?? WaiverAttachmentMode.OFF)
      : WaiverAttachmentMode.OFF;
  const documentRequired = attachmentMode === WaiverAttachmentMode.REQUIRED;

  const chooseDocuments = useCallback((next: WaiverAttachmentSelection) => {
    setDocuments(next);
    if (next.files.length > 0) setDocumentMissing(false);
  }, []);

  /** Back to empty, for the next time the form opens. */
  const reset = useCallback(() => {
    setCategory('');
    setReason('');
    setDocuments(NO_DOCUMENTS);
    setDocumentMissing(false);
    clear();
  }, [clear]);

  /** Whether the request can be sent as filled in; shows what is missing. */
  const validate = (): boolean => {
    const found: FieldErrors<ExcuseRequestField> = {};
    if (categoryRequired && !category) found.category = 'Choose a category.';
    if (showReason && reasonRequired && !reason.trim()) found.reason = 'Say briefly why you cannot attend.';
    const missing = documentRequired && documents.files.length === 0;
    setDocumentMissing(missing);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setSummaryFocus((n) => n + 1);
      return false;
    }
    // The document field states its own problems (type, size, count).
    if (missing || (attachmentMode !== WaiverAttachmentMode.OFF && !documents.valid && documents.files.length > 0)) {
      return false;
    }
    clear();
    return true;
  };

  /** Post the request as filled in, for one session. */
  const post = (eventId: string): Promise<AttendanceWaiverRequest> => {
    // `|| undefined` omits a blank field (pitfall #1): the backend refuses a
    // category it does not list, and an empty string is not one.
    const body = {
      event_id: eventId,
      category: (showCategory && category) || undefined,
      reason: (showReason && reason.trim()) || undefined,
    };
    const files = attachmentMode === WaiverAttachmentMode.OFF ? [] : documents.files;
    return files.length > 0 ? workflow.service.submitWithAttachments(body, files) : workflow.service.submit(body);
  };

  /**
   * Send the request. Throws after putting the server's refusal on the form,
   * so the caller keeps the form open.
   */
  const send = async (): Promise<AttendanceWaiverRequest> => {
    if (!eligibility) throw new Error('Nothing to ask about.');
    try {
      return await post(eligibility.event_id);
    } catch (err: unknown) {
      setFromApiError(err, SEND_FAILED);
      setSummaryFocus((n) => n + 1);
      throw err;
    }
  };

  /**
   * Send the same request for each occurrence of a series, in order: one
   * request each (owner decision 2026-12-05). Stops at the first the server
   * refuses and puts that refusal on the form, naming the occurrence, since
   * the same refusal is likely for the rest. Returns the ids sent and whether
   * every one was, so the caller can send only the rest on a retry.
   */
  const sendEach = async (targets: readonly ExcuseRequestTarget[]): Promise<{ sent: string[]; complete: boolean }> => {
    const sent: string[] = [];
    for (const target of targets) {
      try {
        await post(target.event_id);
        sent.push(target.event_id);
      } catch (err: unknown) {
        // A field error reads the same for every occurrence, so it goes on
        // the field; anything else is about this occurrence and says so.
        const placed = setFromApiError(err, SEND_FAILED);
        if (Object.keys(placed).length === 0) {
          setFormError(`${target.label}: ${getErrorMessage(err, SEND_FAILED)}`);
        }
        setSummaryFocus((n) => n + 1);
        return { sent, complete: false };
      }
    }
    return { sent, complete: true };
  };

  return {
    eligibility,
    workflow,
    category,
    setCategory,
    reason,
    setReason,
    documents,
    chooseDocuments,
    documentMissing,
    errors,
    formError,
    summary,
    summaryFocus,
    showCategory,
    categoryRequired,
    showReason,
    reasonRequired,
    attachmentMode,
    cap,
    isDirty: Boolean(category || reason.trim() || documents.files.length > 0),
    reset,
    validate,
    send,
    sendEach,
  };
};

export type ExcuseRequestForm = ReturnType<typeof useExcuseRequestForm>;
