import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import toast from 'react-hot-toast';
import {
  Clock,
  CheckCircle2,
  XCircle,
  RotateCcw,
  FileText,
  ChevronDown,
  ChevronUp,
  User,
  Calendar,
  MapPin,
  Award,
  Settings,
  Save,
  AlertCircle,
  Filter,
  Info,
  Edit2,
  Paperclip,
  Users,
} from 'lucide-react';
import { trainingSubmissionService, trainingService, trainingProgramService } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useTimezone } from '../hooks/useTimezone';
import { daysBetween, formatCalendarDate, formatDate, formatTimeOfDay } from '../utils/dateFormatting';
import { formatHours } from '../utils/hoursFormatting';
import { getErrorDetail, getErrorMessage } from '../utils/errorHandling';
import { blankToNull } from '../utils/formValues';
import { SubmissionStatus, TRAINING_TYPE_LABELS } from '../constants/enums';
import { EmptyState } from '../components/ux';
import { FileRemovalNotice } from '../components/training/FileRemovalNotice';
import { UNCONFIGURED_MAX_HOURS } from '../components/training/submit';
import { DraftNumberInput } from '../modules/reports/components/evaluations/DraftNumberInput';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import type {
  TrainingSubmission,
  SelfReportConfig,
  SelfReportConfigUpdate,
  SubmissionReviewRequest,
  TrainingType,
  TrainingRecord,
  TrainingRecordUpdate,
  FieldConfig,
  ProgramEnrollment,
  RequirementProgressRecord,
} from '../types/training';
import { keepFileOffStation } from '@/utils/stationFiles';

// ==================== Helpers ====================

const STATUS_CONFIG: Record<SubmissionStatus, { label: string; color: string; icon: React.ElementType }> = {
  draft: { label: 'Draft', color: 'bg-theme-surface-secondary text-theme-text-secondary', icon: FileText },
  pending_review: {
    label: 'Pending Review',
    color: 'bg-yellow-500/10 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400',
    icon: Clock,
  },
  approved: {
    label: 'Approved',
    color: 'bg-green-500/10 text-green-800 dark:bg-green-500/20 dark:text-green-400',
    icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    color: 'bg-red-500/10 text-red-700 dark:bg-red-500/20 dark:text-red-400',
    icon: XCircle,
  },
  revision_requested: {
    label: 'Revision Requested',
    color: 'bg-orange-500/10 text-orange-800 dark:bg-orange-500/20 dark:text-orange-400',
    icon: RotateCcw,
  },
};

const StatusBadge: React.FC<{ status: SubmissionStatus }> = ({ status }) => {
  const config = STATUS_CONFIG[status];
  const Icon = config.icon;
  return (
    <span className={`inline-flex items-center space-x-1 rounded-sm px-2 py-0.5 text-xs ${config.color}`}>
      <Icon className="h-3 w-3" />
      <span>{config.label}</span>
    </span>
  );
};

// ==================== Apply-to-pipeline picker ====================

// Lets the officer credit the approved training toward a requirement in one of
// the member's active enrollments — e.g. a make-up session with no scheduled
// date. Emits the chosen program + requirement to the parent.
const ApplyToPipelinePicker: React.FC<{
  userId: string;
  onChange: (programId?: string, requirementId?: string) => void;
  alwaysOpen?: boolean;
}> = ({ userId, onChange, alwaysOpen = false }) => {
  const [enabled, setEnabled] = useState(alwaysOpen);
  const [enrollments, setEnrollments] = useState<ProgramEnrollment[]>([]);
  const [programNames, setProgramNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  // A failed load read "This member isn't enrolled in any active training
  // program", and the officer approved without the credit they meant to apply.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [enrollmentId, setEnrollmentId] = useState('');
  const [requirements, setRequirements] = useState<RequirementProgressRecord[]>([]);
  const [requirementId, setRequirementId] = useState('');
  const fieldId = useId();
  // Switching program fires a progress load per choice, answered in any order.
  // Only the latest may fill the list: an older answer landing last listed one
  // program's requirements under another, and the approval then credited a
  // requirement id against the wrong program.
  const progressSeq = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    void (async () => {
      try {
        const [enrs, programs] = await Promise.all([
          trainingProgramService.getUserEnrollments(userId, 'active'),
          trainingProgramService.getPrograms(),
        ]);
        if (cancelled) return;
        setEnrollments(enrs);
        setProgramNames(Object.fromEntries(programs.map((p) => [p.id, p.name])));
      } catch {
        if (!cancelled) {
          setEnrollments([]);
          setLoadFailed(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, userId, loadKey]);

  const [requirementsFailed, setRequirementsFailed] = useState(false);

  const loadRequirements = (id: string) => {
    const seq = ++progressSeq.current;
    setRequirements([]);
    setRequirementsFailed(false);
    if (!id) return;
    void (async () => {
      try {
        const progress = await trainingProgramService.getEnrollmentProgress(id);
        if (seq === progressSeq.current) setRequirements(progress.requirement_progress);
      } catch {
        if (seq === progressSeq.current) setRequirementsFailed(true);
      }
    })();
  };

  const selectEnrollment = (id: string) => {
    setEnrollmentId(id);
    setRequirementId('');
    onChange(undefined, undefined);
    loadRequirements(id);
  };

  const selectRequirement = (reqId: string) => {
    setRequirementId(reqId);
    const enrollment = enrollments.find((e) => e.id === enrollmentId);
    onChange(enrollment && reqId ? enrollment.program_id : undefined, reqId || undefined);
  };

  const toggle = (on: boolean) => {
    setEnabled(on);
    if (!on) {
      progressSeq.current += 1;
      setRequirements([]);
      setEnrollmentId('');
      setRequirementId('');
      onChange(undefined, undefined);
    }
  };

  return (
    <div className="mb-3">
      {!alwaysOpen && (
        <label className="text-theme-text-secondary touch:min-h-11 inline-flex cursor-pointer items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={enabled}
            onChange={(e) => toggle(e.target.checked)}
          />
          <span>Apply this training toward a pipeline requirement</span>
        </label>
      )}
      {enabled && (
        <div className="border-theme-surface-border mt-2 space-y-2 rounded-lg border p-3">
          {loading ? (
            <p className="text-theme-text-muted text-xs">Loading the member&apos;s programs…</p>
          ) : loadFailed ? (
            <LoadFailedNotice
              message="The member's programs could not be loaded."
              onRetry={() => setLoadKey((key) => key + 1)}
            />
          ) : enrollments.length === 0 ? (
            <p className="text-theme-text-muted text-xs">
              This member isn&apos;t enrolled in any active training program.
            </p>
          ) : (
            <>
              <div>
                <label htmlFor={`${fieldId}-program`} className="text-theme-text-muted text-xs">
                  Program
                </label>
                <select
                  id={`${fieldId}-program`}
                  value={enrollmentId}
                  onChange={(e) => selectEnrollment(e.target.value)}
                  className="form-input-sm"
                >
                  <option value="">Select a program…</option>
                  {enrollments.map((enr) => (
                    <option key={enr.id} value={enr.id}>
                      {programNames[enr.program_id] ?? 'Program'}
                    </option>
                  ))}
                </select>
              </div>
              {enrollmentId && requirementsFailed && (
                <LoadFailedNotice
                  message="This program's requirements could not be loaded."
                  onRetry={() => loadRequirements(enrollmentId)}
                />
              )}
              {enrollmentId && !requirementsFailed && (
                <div>
                  <label htmlFor={`${fieldId}-requirement`} className="text-theme-text-muted text-xs">
                    Requirement
                  </label>
                  <select
                    id={`${fieldId}-requirement`}
                    value={requirementId}
                    onChange={(e) => selectRequirement(e.target.value)}
                    className="form-input-sm"
                  >
                    <option value="">Select a requirement…</option>
                    {requirements.map((rp) => (
                      <option key={rp.id} value={rp.requirement_id}>
                        {rp.requirement?.name ?? 'Requirement'}
                      </option>
                    ))}
                  </select>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Hours requirements gain the approved hours; a course counts as one completion; other types are
                    marked complete.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

// Retroactively apply an already-approved submission's record toward a pipeline
// requirement (e.g. training approved before the member enrolled, or approved
// automatically). Reuses the picker; commits via the record apply endpoint.
const ApplyRecordToPipelinePanel: React.FC<{
  recordId: string;
  userId: string;
}> = ({ recordId, userId }) => {
  const [programId, setProgramId] = useState<string | undefined>();
  const [requirementId, setRequirementId] = useState<string | undefined>();
  const [applying, setApplying] = useState(false);
  // A new key starts the picker again once a requirement is applied: it kept
  // showing the one just used beside a button that did nothing.
  const [pickerKey, setPickerKey] = useState(0);

  const handleChange = useCallback((p?: string, r?: string) => {
    setProgramId(p);
    setRequirementId(r);
  }, []);

  const apply = async () => {
    if (!programId || !requirementId) return;
    setApplying(true);
    try {
      await trainingProgramService.applyTrainingRecord(recordId, programId, requirementId);
      toast.success('Applied to the pipeline requirement');
      setProgramId(undefined);
      setRequirementId(undefined);
      setPickerKey((key) => key + 1);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to apply to the requirement'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="border-theme-surface-border mt-4 border-t pt-4">
      <h4 className="text-theme-text-primary mb-2 text-sm font-semibold">Apply to a training pipeline</h4>
      <ApplyToPipelinePicker key={pickerKey} userId={userId} onChange={handleChange} alwaysOpen />
      <button
        onClick={() => {
          void apply();
        }}
        disabled={applying || !programId || !requirementId}
        className="btn-primary text-sm disabled:cursor-not-allowed disabled:opacity-50"
      >
        {applying ? 'Applying…' : 'Apply to requirement'}
      </button>
    </div>
  );
};

// ==================== Review Panel ====================

const ReviewPanel: React.FC<{
  submission: TrainingSubmission;
  onReview: (id: string, review: SubmissionReviewRequest) => Promise<void>;
}> = ({ submission, onReview }) => {
  const [action, setAction] = useState<'approve' | 'reject' | 'revision_requested'>('approve');
  const [notes, setNotes] = useState('');
  const [overrideHours, setOverrideHours] = useState<number | undefined>();
  const [overrideCreditHours, _setOverrideCreditHours] = useState<number | undefined>();
  const [overrideType, setOverrideType] = useState<TrainingType | undefined>();
  const [showOverrides, setShowOverrides] = useState(false);
  const [applyProgramId, setApplyProgramId] = useState<string | undefined>();
  const [applyRequirementId, setApplyRequirementId] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const fieldId = useId();

  const handleApplyTarget = useCallback((programId?: string, requirementId?: string) => {
    setApplyProgramId(programId);
    setApplyRequirementId(requirementId);
  }, []);

  // The server refuses override hours of 0 or less (gt=0), which surfaced as a
  // failed approval with nothing pointing at the box. Overrides belong to an
  // approval only, so a value left in the box does not ride along on a
  // rejection or a revision request either.
  const overrideHoursInvalid = overrideHours !== undefined && !(overrideHours > 0);
  const approving = action === 'approve';

  const handleSubmit = async () => {
    if (approving && overrideHoursInvalid) return;
    setSubmitting(true);
    try {
      await onReview(submission.id, {
        action,
        ...(notes ? { reviewer_notes: notes } : {}),
        ...(approving
          ? {
              override_hours: overrideHours,
              override_credit_hours: overrideHours || overrideCreditHours,
              override_training_type: overrideType,
            }
          : {}),
        ...(action === 'approve' && applyProgramId && applyRequirementId
          ? { apply_to_program_id: applyProgramId, apply_to_requirement_id: applyRequirementId }
          : {}),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="border-theme-surface-border mt-4 border-t pt-4">
      {/* Action Buttons */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          onClick={() => setAction('approve')}
          className={`touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
            action === 'approve'
              ? 'bg-green-700 text-white'
              : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
          }`}
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>Approve</span>
        </button>
        {/* The member cannot edit an entry their officer recorded, so a crew
            entry is corrected here on approval or rejected — never sent back. */}
        {!submission.crew_batch_id && (
          <button
            onClick={() => setAction(SubmissionStatus.REVISION_REQUESTED)}
            className={`touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              action === SubmissionStatus.REVISION_REQUESTED
                ? 'bg-orange-700 text-white'
                : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            <span>Request Revision</span>
          </button>
        )}
        <button
          onClick={() => setAction('reject')}
          className={`touch:min-h-11 flex items-center space-x-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
            action === 'reject'
              ? 'bg-red-800 text-white'
              : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
          }`}
        >
          <XCircle className="h-4 w-4" />
          <span>Reject</span>
        </button>
      </div>

      {/* Notes */}
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        aria-label={action === 'approve' ? 'Notes for the member' : 'Reason for the member (required)'}
        placeholder={
          action === 'approve'
            ? 'Optional notes for the member...'
            : 'Explain why (required for rejection or revision request)...'
        }
        className="form-input mb-3 text-sm"
        required={action !== 'approve'}
      />

      {/* Overrides (approval only) */}
      {action === 'approve' && (
        <div className="mb-3">
          <button
            onClick={() => setShowOverrides(!showOverrides)}
            className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 flex items-center space-x-1 text-xs"
          >
            <Settings className="h-3 w-3" />
            <span>Override values before approving</span>
            {showOverrides ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {showOverrides && (
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${fieldId}-hours`} className="text-theme-text-muted text-xs">
                  Hours
                </label>
                <input
                  id={`${fieldId}-hours`}
                  type="number"
                  inputMode="decimal"
                  value={overrideHours ?? ''}
                  onChange={(e) => setOverrideHours(e.target.value ? parseFloat(e.target.value) : undefined)}
                  placeholder={String(submission.hours_completed)}
                  className="form-input-sm"
                  min={0.5}
                  step={0.5}
                  aria-invalid={overrideHoursInvalid}
                  aria-describedby={overrideHoursInvalid ? `${fieldId}-hours-error` : undefined}
                />
                {overrideHoursInvalid && (
                  <p id={`${fieldId}-hours-error`} role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                    Override hours must be more than 0. Clear the box to keep the submitted hours.
                  </p>
                )}
              </div>
              <div>
                <label htmlFor={`${fieldId}-type`} className="text-theme-text-muted text-xs">
                  Training Type
                </label>
                <select
                  id={`${fieldId}-type`}
                  value={overrideType || ''}
                  onChange={(e) => setOverrideType((e.target.value as TrainingType) || undefined)}
                  className="form-input-sm"
                >
                  <option value="">No change</option>
                  {Object.entries(TRAINING_TYPE_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Apply to a pipeline requirement (approval only) */}
      {action === 'approve' && <ApplyToPipelinePicker userId={submission.submitted_by} onChange={handleApplyTarget} />}

      {/* Submit */}
      <button
        onClick={() => {
          void handleSubmit();
        }}
        disabled={submitting || (approving ? overrideHoursInvalid : !notes.trim())}
        className="btn-primary w-full text-sm font-medium disabled:cursor-not-allowed"
      >
        {submitting
          ? 'Processing...'
          : `Confirm ${action === 'approve' ? 'Approval' : action === 'reject' ? 'Rejection' : 'Revision Request'}`}
      </button>
    </div>
  );
};

// ==================== Edit Record Panel ====================

/** The record editor's boxes, as text, filled from a stored record. */
const editorFieldsFrom = (stored: TrainingRecord) => ({
  course_name: stored.course_name,
  training_type: stored.training_type,
  hours_completed: String(stored.hours_completed),
  completion_date: stored.completion_date || '',
  certification_number: stored.certification_number || '',
  issuing_agency: stored.issuing_agency || '',
  expiration_date: stored.expiration_date || '',
  instructor: stored.instructor || '',
  location: stored.location || '',
});

const EditRecordPanel: React.FC<{
  recordId: string;
  submission: TrainingSubmission;
  onSaved: () => void;
}> = ({ recordId, submission, onSaved }) => {
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const fieldId = useId();
  // The record as stored when the editor opened. It fills the form and is
  // what a change is measured against: the submission is what the member
  // filed, and a record corrected since (on the member's history page) showed
  // its old values here and, on save, compared against the wrong baseline.
  const [record, setRecord] = useState<TrainingRecord | null>(null);
  const [hoursError, setHoursError] = useState<string | null>(null);
  // A save that left the hours out keeps the editor open. The queue reload
  // that onSaved sets off replaces the list with a spinner, which would
  // close it and drop the flag, so the reload waits for the editor to close.
  const savedWhileOpen = useRef(false);
  const closeEditor = () => {
    setEditing(false);
    if (savedWhileOpen.current) {
      savedWhileOpen.current = false;
      onSaved();
    }
  };
  const [fields, setFields] = useState({
    course_name: '',
    training_type: submission.training_type,
    // Held as typed, so an emptied box stays empty rather than becoming 0.
    hours_completed: '',
    completion_date: '',
    certification_number: '',
    issuing_agency: '',
    expiration_date: '',
    instructor: '',
    location: '',
  });

  const openEditor = async () => {
    setOpening(true);
    try {
      // No by-id read exists for a record, so it is found in the member's
      // history; the endpoint scopes that list to the organization.
      const records = await trainingService.getRecords({ user_id: submission.submitted_by });
      const stored = records.find((r) => r.id === recordId);
      if (!stored) {
        toast.error('The training record could not be found');
        return;
      }
      setRecord(stored);
      setFields(editorFieldsFrom(stored));
      setHoursError(null);
      setEditing(true);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The training record could not be loaded'));
    } finally {
      setOpening(false);
    }
  };

  const handleSave = async () => {
    if (!record) return;
    const hoursText = fields.hours_completed.trim();
    const hours = Number(hoursText);
    // Single-save rule (owner decision 2026-11-05): unusable hours are left
    // out, with the credit hours derived from them, so the record keeps its
    // stored hours while the other corrections save; the box stays flagged.
    const hoursInvalid = hoursText === '' || !Number.isFinite(hours) || hours < 0;
    setHoursError(hoursInvalid ? 'Enter the hours completed (0 or more).' : null);
    setSaving(true);
    // The boxes as they were sent, to tell the officer's later typing from
    // what the response says is stored now.
    const sent = fields;
    try {
      const updates: TrainingRecordUpdate = {};
      if (fields.course_name !== record.course_name) updates.course_name = fields.course_name;
      if (fields.training_type !== record.training_type) updates.training_type = fields.training_type;
      if (!hoursInvalid && hours !== record.hours_completed) {
        updates.hours_completed = hours;
        updates.credit_hours = hours;
      }
      if (fields.completion_date !== (record.completion_date || '')) updates.completion_date = fields.completion_date;
      // A changed field that is now blank goes out as null: an omitted key
      // leaves the record's stored value alone, so emptying a certification
      // number or expiry kept the old one behind a success toast.
      if (fields.certification_number !== (record.certification_number || ''))
        updates.certification_number = blankToNull(fields.certification_number);
      if (fields.issuing_agency !== (record.issuing_agency || ''))
        updates.issuing_agency = blankToNull(fields.issuing_agency);
      if (fields.expiration_date !== (record.expiration_date || ''))
        updates.expiration_date = blankToNull(fields.expiration_date);
      if (fields.instructor !== (record.instructor || '')) updates.instructor = blankToNull(fields.instructor);
      if (fields.location !== (record.location || '')) updates.location = blankToNull(fields.location);

      if (Object.keys(updates).length === 0) {
        if (!hoursInvalid) closeEditor();
        return;
      }

      const saved = await trainingService.updateRecord(recordId, updates);
      savedWhileOpen.current = true;
      if (hoursInvalid) {
        // The editor stays open, so the next save is measured against what
        // this one stored; the inputs and the hours flag are left as they are.
        setRecord(saved);
        // The response can carry another officer's correction. A box left
        // alone since the request takes the stored value, or the next save
        // would send the old one back as an edit; a box typed in since keeps
        // the typing, and the refused hours keep what was typed and the flag.
        const stored = editorFieldsFrom(saved);
        setFields((current) => {
          const next = { ...current };
          for (const key of Object.keys(stored) as Array<keyof typeof stored>) {
            if (key !== 'hours_completed' && current[key] === sent[key]) {
              Object.assign(next, { [key]: stored[key] });
            }
          }
          return next;
        });
        toast.success('Training record saved, except the hours. Fix them and save again.');
      } else {
        toast.success('Training record updated');
        closeEditor();
      }
    } catch {
      toast.error('Failed to update training record');
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="border-theme-surface-border mt-4 border-t pt-3">
        <button
          onClick={() => {
            void openEditor();
          }}
          disabled={opening}
          className="bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover flex items-center space-x-2 rounded-lg px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Edit2 className="h-4 w-4" />
          <span>{opening ? 'Loading the record…' : 'Edit Training Record'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="border-theme-surface-border mt-4 border-t pt-4">
      <h4 className="text-theme-text-primary mb-3 flex items-center space-x-2 text-sm font-medium">
        <Edit2 className="h-4 w-4" />
        <span>Edit Training Record</span>
      </h4>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${fieldId}-course`} className="text-theme-text-muted text-xs">
            Course Name
          </label>
          <input
            id={`${fieldId}-course`}
            type="text"
            value={fields.course_name}
            onChange={(e) => setFields({ ...fields, course_name: e.target.value })}
            className="form-input-sm"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-type`} className="text-theme-text-muted text-xs">
            Training Type
          </label>
          <select
            id={`${fieldId}-type`}
            value={fields.training_type}
            onChange={(e) => setFields({ ...fields, training_type: e.target.value as TrainingType })}
            className="form-input-sm"
          >
            {Object.entries(TRAINING_TYPE_LABELS).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${fieldId}-hours`} className="text-theme-text-muted text-xs">
            Hours Completed
          </label>
          <input
            id={`${fieldId}-hours`}
            type="number"
            inputMode="decimal"
            value={fields.hours_completed}
            onChange={(e) => {
              setFields({ ...fields, hours_completed: e.target.value });
              setHoursError(null);
            }}
            className="form-input-sm"
            min={0}
            step={0.5}
            aria-invalid={hoursError !== null}
            aria-describedby={hoursError ? `${fieldId}-hours-error` : undefined}
          />
          {hoursError && (
            <p id={`${fieldId}-hours-error`} role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
              {hoursError}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${fieldId}-completed`} className="text-theme-text-muted text-xs">
            Completion Date
          </label>
          <input
            id={`${fieldId}-completed`}
            type="date"
            value={fields.completion_date}
            onChange={(e) => setFields({ ...fields, completion_date: e.target.value })}
            className="form-input-sm"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-cert`} className="text-theme-text-muted text-xs">
            Certification Number
          </label>
          <input
            id={`${fieldId}-cert`}
            type="text"
            value={fields.certification_number}
            onChange={(e) => setFields({ ...fields, certification_number: e.target.value })}
            className="form-input-sm"
            placeholder="Optional"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-agency`} className="text-theme-text-muted text-xs">
            Issuing Agency
          </label>
          <input
            id={`${fieldId}-agency`}
            type="text"
            value={fields.issuing_agency}
            onChange={(e) => setFields({ ...fields, issuing_agency: e.target.value })}
            className="form-input-sm"
            placeholder="Optional"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-expires`} className="text-theme-text-muted text-xs">
            Expiration Date
          </label>
          <input
            id={`${fieldId}-expires`}
            type="date"
            value={fields.expiration_date}
            onChange={(e) => setFields({ ...fields, expiration_date: e.target.value })}
            className="form-input-sm"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-instructor`} className="text-theme-text-muted text-xs">
            Instructor
          </label>
          <input
            id={`${fieldId}-instructor`}
            type="text"
            value={fields.instructor}
            onChange={(e) => setFields({ ...fields, instructor: e.target.value })}
            className="form-input-sm"
            placeholder="Optional"
          />
        </div>
      </div>
      <div className="mt-3 flex items-center space-x-2">
        <button
          onClick={() => {
            void handleSave();
          }}
          disabled={saving}
          className="btn-success flex items-center space-x-1 px-3 py-1.5 text-sm font-medium"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
        <button
          onClick={closeEditor}
          className="bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg px-3 py-1.5 text-sm"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

// ==================== Submission Card ====================

const SubmissionCard: React.FC<{
  submission: TrainingSubmission;
  /** Days the department gives an officer to decide; undefined while unknown. */
  deadlineDays: number | undefined;
  onReview: (id: string, review: SubmissionReviewRequest) => Promise<void>;
  onRecordUpdated: () => void;
}> = ({ submission, deadlineDays, onReview, onRecordUpdated }) => {
  const [expanded, setExpanded] = useState(false);
  const tz = useTimezone();
  const isPending = submission.status === SubmissionStatus.PENDING_REVIEW;
  const isApproved = submission.status === SubmissionStatus.APPROVED && !!submission.training_record_id;
  const isOverdue = isPending && deadlineDays !== undefined && -daysBetween(submission.submitted_at, tz) > deadlineDays;

  return (
    <div className="card overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="hover:bg-theme-surface-hover w-full p-4 text-left transition-colors"
      >
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="text-theme-text-primary font-medium">{submission.course_name}</h3>
              <StatusBadge status={submission.status} />
              {isOverdue && (
                <span className="rounded-sm bg-red-500/20 px-1.5 py-0.5 text-xs text-red-800 dark:text-red-300">
                  Overdue
                </span>
              )}
            </div>
            <div className="text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="flex items-center space-x-1">
                <User className="h-3 w-3" />
                <span>{submission.submitter_name || submission.submitted_by}</span>
              </span>
              {submission.recorded_by && (
                <span className="flex items-center space-x-1">
                  <Users className="h-3 w-3" />
                  <span>Recorded by {submission.recorder_name || 'an officer'}</span>
                </span>
              )}
              <span className="flex items-center space-x-1">
                <Calendar className="h-3 w-3" />
                <span>{formatCalendarDate(submission.completion_date)}</span>
              </span>
              <span className="flex items-center space-x-1">
                <Clock className="h-3 w-3" />
                <span>{formatHours(submission.hours_completed)}h</span>
              </span>
              <span className="rounded-sm bg-blue-500/20 px-1.5 py-0.5 text-xs text-blue-700 dark:text-blue-400">
                {TRAINING_TYPE_LABELS[submission.training_type] || submission.training_type}
              </span>
            </div>
          </div>
          {expanded ? (
            <ChevronUp className="text-theme-text-muted ml-2 h-5 w-5 shrink-0" />
          ) : (
            <ChevronDown className="text-theme-text-muted ml-2 h-5 w-5 shrink-0" />
          )}
        </div>
      </button>

      {/* Expanded Details */}
      {expanded && (
        <div className="px-4 pb-4">
          <div className="border-theme-surface-border border-t pt-3">
            <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
              {submission.course_code && (
                <div>
                  <span className="text-theme-text-muted">Course Code: </span>
                  <span className="text-theme-text-secondary">{submission.course_code}</span>
                </div>
              )}
              {/* The member reports a start time; without it a four-hour entry
                  gives a reviewer no way to tell a morning class from an
                  evening one. Absent on submissions filed before the field. */}
              {submission.start_time && (
                <div className="flex items-center space-x-1">
                  <Clock className="text-theme-text-muted h-3 w-3" />
                  <span className="text-theme-text-muted">Started: </span>
                  <span className="text-theme-text-secondary">{formatTimeOfDay(submission.start_time)}</span>
                </div>
              )}
              {submission.instructor && (
                <div className="flex items-center space-x-1">
                  <User className="text-theme-text-muted h-3 w-3" />
                  <span className="text-theme-text-muted">Instructor: </span>
                  <span className="text-theme-text-secondary">{submission.instructor}</span>
                </div>
              )}
              {submission.location && (
                <div className="flex items-center space-x-1">
                  <MapPin className="text-theme-text-muted h-3 w-3" />
                  <span className="text-theme-text-muted">Location: </span>
                  <span className="text-theme-text-secondary">{submission.location}</span>
                </div>
              )}
              {submission.certification_number && (
                <div className="flex items-center space-x-1">
                  <Award className="text-theme-text-muted h-3 w-3" />
                  <span className="text-theme-text-muted">Cert #: </span>
                  <span className="text-theme-text-secondary">{submission.certification_number}</span>
                </div>
              )}
              {submission.issuing_agency && (
                <div>
                  <span className="text-theme-text-muted">Issuing Agency: </span>
                  <span className="text-theme-text-secondary">{submission.issuing_agency}</span>
                </div>
              )}
              {submission.expiration_date && (
                <div>
                  <span className="text-theme-text-muted">Expires: </span>
                  <span className="text-theme-text-secondary">{formatCalendarDate(submission.expiration_date)}</span>
                </div>
              )}
              <div>
                <span className="text-theme-text-muted">Submitted: </span>
                <span className="text-theme-text-secondary">{formatDate(submission.submitted_at, tz)}</span>
              </div>
            </div>
            {submission.description && (
              <div className="mt-3">
                <span className="text-theme-text-muted text-sm">Description: </span>
                <p className="text-theme-text-secondary mt-1 text-sm">{submission.description}</p>
              </div>
            )}
            {/* The certificate the member attached is the evidence this
                decision rests on, so it has to be reachable from the queue. */}
            {submission.attachments && submission.attachments.length > 0 && (
              <div className="mt-3">
                <span className="text-theme-text-muted text-sm">Attached: </span>
                <ul className="mt-1 flex flex-col gap-1">
                  {submission.attachments.map((attachment) =>
                    attachment.removed_reason ? (
                      <li key={attachment.id ?? attachment.index}>
                        <FileRemovalNotice removedAt={attachment.removed_at} reason={attachment.removed_reason} />
                      </li>
                    ) : (
                      <li key={attachment.id ?? attachment.index} className="flex items-center space-x-1 text-sm">
                        <Paperclip className="text-theme-text-muted h-3 w-3 shrink-0" />
                        <a
                          href={trainingSubmissionService.getAttachmentDownloadUrl(submission.id, attachment)}
                          onClick={keepFileOffStation}
                          target="_blank"
                          rel="noreferrer"
                          className="text-theme-text-secondary link-underline truncate"
                        >
                          {attachment.file_name || `Attachment ${attachment.index + 1}`}
                        </a>
                      </li>
                    )
                  )}
                </ul>
              </div>
            )}
            {submission.reviewer_notes && (
              <div className="bg-theme-surface-secondary mt-3 rounded-sm p-2">
                <span className="text-theme-text-muted text-xs">Previous reviewer notes: </span>
                <p className="text-theme-text-secondary text-sm">{submission.reviewer_notes}</p>
              </div>
            )}
          </div>

          {/* Review Panel */}
          {isPending && <ReviewPanel submission={submission} onReview={onReview} />}

          {/* Edit Record Panel (approved submissions only) */}
          {isApproved && (
            <EditRecordPanel
              recordId={submission.training_record_id ?? ''}
              submission={submission}
              onSaved={onRecordUpdated}
            />
          )}

          {/* Retroactively apply an approved submission toward a pipeline */}
          {isApproved && submission.training_record_id && (
            <ApplyRecordToPipelinePanel recordId={submission.training_record_id} userId={submission.submitted_by} />
          )}
        </div>
      )}
    </div>
  );
};

// ==================== Config Editor ====================

const DEFAULT_FIELD_CONFIG: Record<string, FieldConfig> = {
  course_name: { visible: true, required: true, label: 'Course / Class Name' },
  training_type: { visible: true, required: true, label: 'Training Type' },
  completion_date: { visible: true, required: true, label: 'Date Completed' },
  hours_completed: { visible: true, required: true, label: 'Hours Completed' },
  course_code: { visible: true, required: false, label: 'Course Code' },
  description: { visible: true, required: false, label: 'Description / Notes' },
  instructor: { visible: true, required: false, label: 'Instructor Name' },
  location: { visible: true, required: false, label: 'Location / Facility' },
  category_id: { visible: true, required: false, label: 'Training Category' },
  certification_number: { visible: true, required: false, label: 'Certificate / ID Number' },
  issuing_agency: { visible: true, required: false, label: 'Issuing Agency' },
  expiration_date: { visible: true, required: false, label: 'Expiration Date' },
  // The submit form reads this one to decide whether to offer the certificate
  // upload at all, and enforces `required` at the draft handoff. It is in the
  // backend's default config, so leaving it out of this editor left a setting
  // that only an API call could change.
  attachments: { visible: true, required: false, label: 'Supporting Documents' },
};

// Mirrors ATTACHMENT_RETENTION_MIN_DAYS in backend/app/schemas/training_submission.py.
const ATTACHMENT_RETENTION_MIN_DAYS = 90;
// FieldConfig.label's max_length in backend/app/schemas/training_submission.py:
// a longer label would reject the whole settings save.
const FIELD_LABEL_MAX_LENGTH = 255;

const ConfigEditor: React.FC<{
  config: SelfReportConfig;
  onSave: (updates: SelfReportConfigUpdate) => Promise<void>;
}> = ({ config, onSave }) => {
  const [requireApproval, setRequireApproval] = useState(config.require_approval);
  const [autoApproveHours, setAutoApproveHours] = useState<number | undefined>(
    config.auto_approve_under_hours ?? undefined
  );
  const [deadlineDays, setDeadlineDays] = useState(config.approval_deadline_days);
  const [notifyOfficer, setNotifyOfficer] = useState(config.notify_officer_on_submit);
  const [notifyMember, setNotifyMember] = useState(config.notify_member_on_decision);
  const [maxHours, setMaxHours] = useState<number | undefined>(config.max_hours_per_submission ?? undefined);
  const [instructions, setInstructions] = useState(config.member_instructions || '');
  const [retentionDays, setRetentionDays] = useState<number | undefined>(config.attachment_retention_days ?? undefined);
  const retentionTooShort = retentionDays !== undefined && retentionDays < ATTACHMENT_RETENTION_MIN_DAYS;
  const [fieldConfig, setFieldConfig] = useState<Record<string, FieldConfig>>(() => {
    // Merge defaults with existing config
    const merged = { ...DEFAULT_FIELD_CONFIG };
    if (config.field_config) {
      Object.entries(config.field_config).forEach(([key, val]) => {
        merged[key] = { ...merged[key], ...val };
      });
    }
    return merged;
  });
  const [saving, setSaving] = useState(false);

  const updateField = (fieldName: string, prop: keyof FieldConfig, value: boolean | string) => {
    setFieldConfig((prev) => ({
      ...prev,
      [fieldName]: { ...(prev[fieldName] ?? { visible: true, required: false, label: '' }), [prop]: value },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        require_approval: requireApproval,
        auto_approve_under_hours: autoApproveHours ?? null,
        approval_deadline_days: deadlineDays,
        notify_officer_on_submit: notifyOfficer,
        notify_member_on_decision: notifyMember,
        max_hours_per_submission: maxHours ?? null,
        member_instructions: instructions || null,
        attachment_retention_days: retentionDays ?? null,
        field_config: fieldConfig,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card space-y-6 p-6">
      <h2 className="text-theme-text-primary flex items-center space-x-2 text-lg font-semibold">
        <Settings className="text-theme-text-muted h-5 w-5" />
        <span>Self-Report Configuration</span>
      </h2>

      {/* Approval Settings */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Approval Settings</h3>
        <div className="space-y-3">
          <label className="flex items-center space-x-3">
            <input
              type="checkbox"
              checked={requireApproval}
              onChange={(e) => setRequireApproval(e.target.checked)}
              className="form-checkbox"
            />
            <span className="text-theme-text-secondary text-sm">Require officer approval for submissions</span>
          </label>

          <div className="ml-7 grid grid-cols-1 gap-3 md:grid-cols-2">
            {requireApproval && (
              <div>
                <label htmlFor="auto-approve-hours" className="text-theme-text-muted mb-1 block text-xs">
                  Auto-approve up to (hours)
                </label>
                <input
                  id="auto-approve-hours"
                  type="number"
                  inputMode="decimal"
                  value={autoApproveHours ?? ''}
                  onChange={(e) => setAutoApproveHours(e.target.value ? parseFloat(e.target.value) : undefined)}
                  placeholder="Disabled"
                  className="form-input-sm"
                  min={0}
                  step={0.5}
                />
                <p className="text-theme-text-muted mt-1 text-xs">Leave empty to require approval for all</p>
              </div>
            )}
            <div>
              <label htmlFor="approval-deadline-days" className="text-theme-text-muted mb-1 block text-xs">
                Approval deadline (days)
              </label>
              <DraftNumberInput
                id="approval-deadline-days"
                value={deadlineDays}
                onCommit={setDeadlineDays}
                normalize={(days) => Math.min(90, Math.max(1, Math.round(days)))}
                className="form-input-sm"
                min={1}
                max={90}
                aria-describedby="approval-deadline-help"
              />
              <p id="approval-deadline-help" className="text-theme-text-muted mt-1 text-xs">
                An entry waiting longer than this is marked Overdue in the review list.
              </p>
            </div>
          </div>
          <p className="text-theme-text-muted ml-7 text-xs">
            Certifications and entries with a category always need an officer&apos;s approval, whatever is set here.
          </p>
        </div>
      </div>

      {/* Notification Settings */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Notifications</h3>
        <div className="space-y-2">
          <label className="flex items-center space-x-3">
            <input
              type="checkbox"
              checked={notifyOfficer}
              onChange={(e) => setNotifyOfficer(e.target.checked)}
              className="form-checkbox"
            />
            <span className="text-theme-text-secondary text-sm">Notify officer when a submission is created</span>
          </label>
          <label className="flex items-center space-x-3">
            <input
              type="checkbox"
              checked={notifyMember}
              onChange={(e) => setNotifyMember(e.target.checked)}
              className="form-checkbox"
            />
            <span className="text-theme-text-secondary text-sm">
              Notify member when their submission is changed, sent back or not approved
            </span>
          </label>
        </div>
      </div>

      {/* Restrictions */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Restrictions</h3>
        <div>
          <label htmlFor="max-submission-hours" className="text-theme-text-muted mb-1 block text-xs">
            Max hours per submission
          </label>
          <input
            id="max-submission-hours"
            type="number"
            inputMode="decimal"
            value={maxHours ?? ''}
            onChange={(e) => setMaxHours(e.target.value ? parseFloat(e.target.value) : undefined)}
            placeholder={String(UNCONFIGURED_MAX_HOURS)}
            className="form-input-sm w-48"
            min={0.5}
            step={0.5}
          />
          <p className="text-theme-text-muted mt-1 text-xs">
            Leave empty and the form still stops at {UNCONFIGURED_MAX_HOURS} hours, one full day.
          </p>
        </div>
      </div>

      {/* Certificate file retention */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Certificate Files</h3>
        <label htmlFor="attachment-retention-days" className="text-theme-text-muted mb-1 block text-xs">
          Delete certificate files after (days)
        </label>
        <input
          id="attachment-retention-days"
          type="number"
          inputMode="numeric"
          value={retentionDays ?? ''}
          onChange={(e) => setRetentionDays(e.target.value ? parseInt(e.target.value, 10) : undefined)}
          placeholder="Keep indefinitely"
          className="form-input-sm w-48"
          min={ATTACHMENT_RETENTION_MIN_DAYS}
          step={1}
          aria-describedby="attachment-retention-help"
          aria-invalid={retentionTooShort}
        />
        <p id="attachment-retention-help" className="text-theme-text-muted mt-1 text-xs">
          Counted from the approval or rejection. Once a submission is older than this, its uploaded certificate files
          are permanently deleted from the submission and from the member&apos;s training record; the record itself
          stays. Leave empty to keep files indefinitely. Minimum {ATTACHMENT_RETENTION_MIN_DAYS} days.
        </p>
        {retentionTooShort && (
          <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
            Must be at least {ATTACHMENT_RETENTION_MIN_DAYS} days, or empty.
          </p>
        )}
      </div>

      {/* Instructions */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Member Instructions</h3>
        <textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={3}
          aria-label="Member instructions"
          placeholder="Optional instructions displayed to members when submitting training..."
          className="form-input text-sm"
        />
      </div>

      {/* Field Configuration */}
      <div>
        <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Required Fields</h3>
        <p className="text-theme-text-muted mb-3 text-xs">
          Control which fields are visible and required on the submission form.
        </p>
        <div className="space-y-2">
          {Object.entries(fieldConfig).map(([name, fc]) => (
            <div
              key={name}
              className="bg-theme-surface-secondary flex items-center justify-between rounded-sm px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 items-center space-x-3">
                <input
                  aria-label={`Show ${fc.label || name} on the form`}
                  type="checkbox"
                  checked={fc.visible}
                  onChange={(e) => updateField(name, 'visible', e.target.checked)}
                  className="form-checkbox"
                  disabled={['course_name', 'training_type', 'completion_date', 'hours_completed'].includes(name)}
                />
                <input
                  type="text"
                  value={fc.label}
                  maxLength={FIELD_LABEL_MAX_LENGTH}
                  aria-label={`Label shown for ${name}`}
                  onChange={(e) => updateField(name, 'label', e.target.value)}
                  className="text-theme-text-secondary focus:ring-theme-focus-ring min-w-0 flex-1 rounded-sm border-none bg-transparent text-sm focus:ring-2 focus:outline-hidden"
                />
              </div>
              <label className="ml-4 flex shrink-0 items-center space-x-2">
                <input
                  type="checkbox"
                  checked={fc.required}
                  onChange={(e) => updateField(name, 'required', e.target.checked)}
                  className="form-checkbox"
                  disabled={!fc.visible}
                />
                <span className="text-theme-text-muted text-xs">Required</span>
              </label>
            </div>
          ))}
        </div>
      </div>

      {/* Save */}
      <div className="flex justify-end pt-2">
        <button
          onClick={() => {
            void handleSave();
          }}
          disabled={saving || retentionTooShort}
          className="btn-primary flex items-center space-x-2 text-sm font-medium"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
        </button>
      </div>
    </div>
  );
};

// ==================== Main Page ====================

const ALL_PAGE_SIZE = 100;

type ActiveView = 'pending' | 'all' | 'config';

// ==================== Crew Entries ====================

/** One crew recording in the queue, or a lone self-reported submission. */
type QueueItem =
  { kind: 'single'; submission: TrainingSubmission } | { kind: 'crew'; batchId: string; members: TrainingSubmission[] };

/** Group crew entries under their batch, keeping the queue's order. */
const groupQueue = (submissions: TrainingSubmission[]): QueueItem[] => {
  const items: QueueItem[] = [];
  const crews = new Map<string, TrainingSubmission[]>();
  for (const submission of submissions) {
    const batchId = submission.crew_batch_id;
    if (!batchId) {
      items.push({ kind: 'single', submission });
      continue;
    }
    const members = crews.get(batchId);
    if (members) {
      members.push(submission);
    } else {
      const created = [submission];
      crews.set(batchId, created);
      items.push({ kind: 'crew', batchId, members: created });
    }
  }
  return items;
};

const CrewGroup: React.FC<{
  batchId: string;
  members: TrainingSubmission[];
  deadlineDays: number | undefined;
  onReview: (id: string, review: SubmissionReviewRequest) => Promise<void>;
  onApproveAll: (batchId: string) => Promise<void>;
  onRecordUpdated: () => void;
}> = ({ batchId, members, deadlineDays, onReview, onApproveAll, onRecordUpdated }) => {
  const [approving, setApproving] = useState(false);
  const first = members[0];
  const pending = members.filter((m) => m.status === SubmissionStatus.PENDING_REVIEW).length;
  if (!first) return null;

  return (
    <section className="card p-4" aria-label={`Crew training: ${first.course_name}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-theme-text-primary flex items-center gap-2 font-medium">
            <Users className="h-4 w-4" />
            <span>Crew training: {first.course_name}</span>
          </h3>
          <p className="text-theme-text-muted mt-1 text-xs">
            Recorded by {first.recorder_name || 'an officer'} · {formatCalendarDate(first.completion_date)} ·{' '}
            {formatHours(first.hours_completed)}h · {members.length} {members.length === 1 ? 'member' : 'members'}
          </p>
        </div>
        {pending > 0 && (
          <button
            type="button"
            className="btn-success touch:min-h-11 flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm"
            disabled={approving}
            onClick={() => {
              setApproving(true);
              void onApproveAll(batchId).finally(() => setApproving(false));
            }}
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{approving ? 'Approving…' : `Approve all ${pending}`}</span>
          </button>
        )}
      </div>
      <p className="text-theme-text-muted mb-3 text-xs">
        Approve the whole crew as recorded, or open a member to adjust their hours or reject their entry first.
      </p>
      <div className="space-y-2">
        {members.map((member) => (
          <SubmissionCard
            key={member.id}
            submission={member}
            deadlineDays={deadlineDays}
            onReview={onReview}
            onRecordUpdated={onRecordUpdated}
          />
        ))}
      </div>
    </section>
  );
};

const ReviewSubmissionsPage: React.FC<{ onQueueChanged?: () => void }> = ({ onQueueChanged }) => {
  // A shared station cannot change department settings, so it offers none.
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const [activeView, setActiveView] = useState<ActiveView>('pending');
  const [submissions, setSubmissions] = useState<TrainingSubmission[]>([]);
  const [config, setConfig] = useState<SelfReportConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>('');
  // A full page may have more behind it; a short one is the end.
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // A failed list is not an empty one: "All caught up!" told the reviewer
  // nothing was waiting while members' entries were.
  const [loadFailed, setLoadFailed] = useState(false);
  // Only the newest request may set the list: switching view or filter could
  // otherwise let a slower, older answer land last under the new filter.
  const loadSeq = useRef(0);
  // The Settings view's own failure: without it the view was blank, with a
  // toast that had already gone and no way to try again.
  const [configFailed, setConfigFailed] = useState(false);

  const loadData = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadFailed(false);
    // Cleared so a retry shows the settings loading, not the last failure.
    setConfigFailed(false);
    // The settings and the count load on their own, so a failure there does
    // not take the queue with it, and neither takes the other.
    void Promise.allSettled([trainingSubmissionService.getConfig(), trainingSubmissionService.getPendingCount()]).then(
      ([configResult, countResult]) => {
        if (seq !== loadSeq.current) return;
        if (configResult.status === 'fulfilled') {
          setConfig(configResult.value);
          setConfigFailed(false);
        } else {
          setConfigFailed(true);
        }
        if (countResult.status === 'fulfilled') setPendingCount(countResult.value.pending_count);
      }
    );
    try {
      let data: TrainingSubmission[] = [];
      if (activeView === 'pending') {
        data = await trainingSubmissionService.getPendingSubmissions();
      } else if (activeView === 'all') {
        data = await trainingSubmissionService.getAllSubmissions({
          ...(statusFilter ? { status: statusFilter } : {}),
          limit: ALL_PAGE_SIZE,
        });
      } else {
        return;
      }
      if (seq !== loadSeq.current) return;
      setSubmissions(data);
      setHasOlder(activeView === 'all' && data.length === ALL_PAGE_SIZE);
    } catch (_error) {
      if (seq !== loadSeq.current) return;
      setSubmissions([]);
      setLoadFailed(true);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [activeView, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadOlder = async () => {
    const seq = loadSeq.current;
    setLoadingOlder(true);
    try {
      const older = await trainingSubmissionService.getAllSubmissions({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: ALL_PAGE_SIZE,
        offset: submissions.length,
      });
      if (seq !== loadSeq.current) return;
      // An entry filed since the first page shifts the rest down by one, so
      // the next page can start with a row already shown.
      setSubmissions((shown) => [...shown, ...older.filter((row) => !shown.some((s) => s.id === row.id))]);
      setHasOlder(older.length === ALL_PAGE_SIZE);
    } catch (err: unknown) {
      toast.error(getErrorDetail(err) || 'Failed to load older submissions');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleReview = async (submissionId: string, review: SubmissionReviewRequest) => {
    try {
      await trainingSubmissionService.reviewSubmission(submissionId, review);
      const actionLabel =
        review.action === 'approve' ? 'approved' : review.action === 'reject' ? 'rejected' : 'sent back for revision';
      toast.success(`Submission ${actionLabel}`);
      void loadData();
      onQueueChanged?.();
    } catch (err: unknown) {
      const msg = getErrorDetail(err) || 'Failed to review submission';
      toast.error(msg);
    }
  };

  const handleApproveCrew = async (batchId: string) => {
    try {
      const result = await trainingSubmissionService.approveCrewBatch(batchId);
      toast.success(`Approved ${result.approved} crew ${result.approved === 1 ? 'entry' : 'entries'}`);
      for (const skipped of result.skipped) {
        toast(`${skipped.member_name || 'One entry'}: ${skipped.reason}`);
      }
      void loadData();
      onQueueChanged?.();
    } catch (err: unknown) {
      toast.error(getErrorDetail(err) || 'Failed to approve crew training');
    }
  };

  const handleSaveConfig = async (updates: SelfReportConfigUpdate) => {
    try {
      const updated = await trainingSubmissionService.updateConfig(updates);
      setConfig(updated);
      toast.success('Configuration saved');
    } catch (err: unknown) {
      toast.error(getErrorDetail(err) || 'Failed to save configuration');
    }
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-5xl py-8">
        {/* Rendered only inside Training Administration, whose section nav already
          names this page; the title stays for heading navigation only, and the
          old back link pointed at the hub the user is already on. */}
        <h2 className="sr-only">Review Submissions</h2>
        {pendingCount > 0 && (
          <div className="mb-6 flex justify-end">
            <div className="flex shrink-0 items-center space-x-2 rounded-lg bg-yellow-500/20 px-3 py-1.5 whitespace-nowrap text-yellow-800 dark:text-yellow-400">
              <AlertCircle className="h-4 w-4" />
              <span className="text-sm font-medium">{pendingCount} pending</span>
            </div>
          </div>
        )}

        {/* Tab Navigation */}
        <div
          className="bg-theme-surface hscroll mb-6 flex space-x-1 rounded-lg p-1"
          role="group"
          aria-label="Submission views"
          data-mobile-scroll-region
        >
          <button
            onClick={() => setActiveView('pending')}
            className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeView === 'pending'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            <Clock className="mr-2 inline h-4 w-4" />
            Pending Review
            {pendingCount > 0 && (
              <span className="ml-2 rounded-full bg-yellow-500 px-1.5 py-0.5 text-xs font-bold text-black">
                {pendingCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveView('all')}
            className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeView === 'all'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            <FileText className="mr-2 inline h-4 w-4" />
            All Submissions
          </button>
          {!atStation && (
            <button
              onClick={() => setActiveView('config')}
              className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                activeView === 'config'
                  ? 'bg-red-800 text-white'
                  : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
              }`}
            >
              <Settings className="mr-2 inline h-4 w-4" />
              Settings
            </button>
          )}
        </div>

        {/* Status Filter (All view only) */}
        {activeView === 'all' && (
          <div className="mb-4 flex items-center space-x-2">
            <Filter className="text-theme-text-muted h-4 w-4" />
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="form-input-sm"
            >
              <option value="">All Statuses</option>
              <option value={SubmissionStatus.PENDING_REVIEW}>Pending Review</option>
              <option value={SubmissionStatus.APPROVED}>Approved</option>
              <option value={SubmissionStatus.REJECTED}>Rejected</option>
              <option value={SubmissionStatus.REVISION_REQUESTED}>Revision Requested</option>
              <option value={SubmissionStatus.DRAFT}>Draft</option>
            </select>
          </div>
        )}

        {/* Content */}
        {activeView === 'config' ? (
          config ? (
            <ConfigEditor config={config} onSave={handleSaveConfig} />
          ) : configFailed ? (
            <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
              <p>The review settings could not be loaded.</p>
              <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
                Try again
              </button>
            </div>
          ) : (
            <div className="py-12 text-center" role="status">
              <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-red-500" />
              <p className="text-theme-text-muted mt-4">Loading settings...</p>
            </div>
          )
        ) : loading ? (
          <div className="py-12 text-center">
            <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-red-500" />
            <p className="text-theme-text-muted mt-4">Loading submissions...</p>
          </div>
        ) : loadFailed ? (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <p>The submissions could not be loaded, so some may be waiting that are not shown.</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
              Try again
            </button>
          </div>
        ) : submissions.length === 0 ? (
          <div className="card">
            {activeView === 'pending' ? (
              <EmptyState icon={CheckCircle2} title="All caught up!" description="No submissions waiting for review." />
            ) : (
              <EmptyState
                icon={FileText}
                title="No submissions found"
                description={
                  statusFilter
                    ? 'Try clearing the status filter to see more.'
                    : 'Submissions will appear here once members start logging training.'
                }
                actions={
                  statusFilter
                    ? [{ label: 'Clear filter', onClick: () => setStatusFilter(''), variant: 'secondary' }]
                    : undefined
                }
              />
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {activeView === 'pending' && (
              <div className="mb-4 flex items-start space-x-2 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  Open a submission to see its details, then approve it, reject it, or request a revision.
                </p>
              </div>
            )}
            {groupQueue(submissions).map((item) =>
              item.kind === 'crew' ? (
                <CrewGroup
                  key={item.batchId}
                  batchId={item.batchId}
                  members={item.members}
                  deadlineDays={config?.approval_deadline_days}
                  onReview={handleReview}
                  onApproveAll={handleApproveCrew}
                  onRecordUpdated={() => {
                    void loadData();
                  }}
                />
              ) : (
                <SubmissionCard
                  key={item.submission.id}
                  submission={item.submission}
                  deadlineDays={config?.approval_deadline_days}
                  onReview={handleReview}
                  onRecordUpdated={() => {
                    void loadData();
                  }}
                />
              )
            )}
            {activeView === 'all' && hasOlder && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  disabled={loadingOlder}
                  onClick={() => void loadOlder()}
                >
                  {loadingOlder ? 'Loading…' : 'Show older submissions'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReviewSubmissionsPage;
