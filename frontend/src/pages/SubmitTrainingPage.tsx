import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import { ClipboardList, Info, Paperclip, Pencil, Send, Trash2, Users, X } from 'lucide-react';
import { TrainingPageHeader } from '../components/training/TrainingPageHeader';
import { FileRemovalNotice } from '../components/training/FileRemovalNotice';
import {
  AttachmentField,
  Checklist,
  DEFAULT_DURATION_MINUTES,
  DURATION_STEP_MINUTES,
  DurationStepper,
  FieldLabel,
  MIN_DURATION_MINUTES,
  Overline,
  RevisionNotice,
  SectionCard,
  StatusBadge,
  SubmissionReceipt,
  UNCONFIGURED_MAX_HOURS,
  attachmentRejection,
  durationToHours,
  formatDuration,
  minutesToTime,
  timeToMinutes,
} from '../components/training/submit';
import type { ChecklistRow, Receipt } from '../components/training/submit';
import { TRAINING_TYPE_LABELS } from '../constants/enums';
import { useConfirm } from '../contexts/ConfirmContext';
import { useTimezone } from '../hooks/useTimezone';
import { buildSummary, useFieldErrors, type FieldErrors, type FieldSpecs } from '../hooks/useFieldErrors';
import { ErrorSummary } from '../components/ux/ErrorSummary';
import { DraftRestoredNotice } from '../components/ux/DraftRestoredNotice';
import { useSessionDraft } from '../hooks/useSessionDraft';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { FormField } from '../components/ux/FormField';
import { trainingProgramService, trainingSubmissionService, trainingService } from '../services/api';
import { getErrorDetail } from '../utils/errorHandling';
import { blankToNull } from '../utils/formValues';
import { formatCalendarDate, formatTimeOfDay, getTodayLocalDate } from '../utils/dateFormatting';
import { formatHours } from '../utils/hoursFormatting';
import type {
  SelfReportConfig,
  SubmissionAttachment,
  SubmissionStatus,
  TrainingCategory,
  TrainingRequirementEnhanced,
  TrainingSubmission,
  TrainingSubmissionCreate,
  TrainingSubmissionUpdate,
  TrainingType,
} from '../types/training';
import { keepFileOffStation } from '@/utils/stationFiles';

// ==================== Constants ====================

/**
 * Offered when the department has not listed its own. A policy acknowledgment
 * is not outside training, so it is only offered by a department that lists it.
 */
const DEFAULT_TRAINING_TYPES: TrainingType[] = [
  'certification',
  'continuing_education',
  'skills_practice',
  'orientation',
  'refresher',
  'specialty',
];

const typeOption = (value: string) => ({ value, label: TRAINING_TYPE_LABELS[value] ?? value });

/**
 * Which fields the redesigned form asks for when the department has not said
 * otherwise. An explicit `field_config` entry from the org's settings still
 * wins — these are only the defaults for a field nobody has configured.
 */
const REQUIRED_BY_DEFAULT: Record<string, boolean> = {
  course_name: true,
  training_type: true,
  category_id: true,
  completion_date: true,
  instructor: true,
  description: true,
  certification_number: true,
  // Optional, matching the backend's own default config and the officer's
  // settings screen: plenty of certifications never expire, and a department
  // that wants the date can mark it required.
  expiration_date: false,
  issuing_agency: false,
  location: false,
  attachments: false,
};

type TrainingField =
  | 'course_name'
  | 'category_id'
  | 'completion_date'
  | 'start_time'
  | 'instructor'
  | 'location'
  | 'description'
  | 'certification_number'
  | 'issuing_agency'
  | 'expiration_date'
  | 'attachments';

// In page order, so the summary reads top to bottom. The labels are the
// defaults; a department's own field labels show on the fields themselves.
/** `max_length` of each text column, from TrainingSubmissionCreate (backend/app/schemas/training_submission.py). */
const MAX_LENGTH = {
  course_name: 255,
  instructor: 255,
  location: 255,
  certification_number: 100,
  issuing_agency: 255,
  description: 5000,
} as const;

/** The values a new submission keeps in its local draft (useSessionDraft). No PHI is asked for here. */
interface TrainingDraft {
  courseName: string;
  trainingType: TrainingType;
  categoryId: string;
  completionDate: string;
  startTime: string;
  durationMinutes: number;
  instructor: string;
  location: string;
  description: string;
  hasCertification: boolean;
  certificationNumber: string;
  issuingAgency: string;
  expirationDate: string;
  certificationNeverExpires: boolean;
}

const TRAINING_FIELDS: FieldSpecs<TrainingField> = {
  course_name: { id: 'course-name', label: 'Course or class name' },
  category_id: { id: 'training-category', label: 'Category' },
  completion_date: { id: 'completion-date', label: 'Date' },
  start_time: { id: 'start-time', label: 'Start time' },
  instructor: { id: 'instructor', label: 'Instructor' },
  location: { id: 'location', label: 'Location' },
  description: { id: 'description', label: 'What it covered' },
  certification_number: { id: 'certification-number', label: 'Certificate no.' },
  issuing_agency: { id: 'issuing-agency', label: 'Agency' },
  expiration_date: { id: 'expiration-date', label: 'Expires' },
  attachments: { id: 'training-attachment', label: 'Certificate', apiKeys: ['file', 'attachment'] },
};

const MISSING_MESSAGES: Record<TrainingField, string> = {
  course_name: 'Enter the course or class name.',
  category_id: 'Choose a category.',
  completion_date: 'Enter the date it was completed.',
  start_time: 'Enter the start time.',
  instructor: 'Enter the instructor.',
  location: 'Enter the location.',
  description: 'Say what it covered.',
  certification_number: 'Enter the certificate number.',
  issuing_agency: 'Enter the issuing agency.',
  expiration_date: 'Enter the expiry date, or tick "Does not expire".',
  attachments: 'Attach the certificate.',
};

const DRAFT_MINIMUM_MESSAGE = 'A draft still needs a course name and a date.';

const EDITABLE_STATUSES: SubmissionStatus[] = ['draft', 'pending_review', 'revision_requested'];

/** Placeholder id the API service returns for a submission queued while offline. */
const OFFLINE_SUBMISSION_ID = 'pending-sync';

// ==================== Submission Form ====================

interface SubmissionFormProps {
  config: SelfReportConfig;
  categories: TrainingCategory[];
  requirements: TrainingRequirementEnhanced[];
  submissions: TrainingSubmission[];
  onSaved: (continueEditing?: TrainingSubmission) => void;
  onEdit: (submission: TrainingSubmission) => void;
  onDelete: (submissionId: string) => void;
  editSubmission?: TrainingSubmission | null;
  onCancelEdit?: () => void;
  /** Whether the form holds typed values that opening another entry would replace. */
  onTouchedChange: (touched: boolean) => void;
}

const SubmissionForm: React.FC<SubmissionFormProps> = ({
  config,
  categories,
  requirements,
  submissions,
  onSaved,
  onEdit,
  onDelete,
  editSubmission,
  onCancelEdit,
  onTouchedChange,
}) => {
  const navigate = useNavigate();
  const timezone = useTimezone();
  const { confirm } = useConfirm();
  const isEdit = !!editSubmission;
  // From pending_review on, a save changes something the officer already has.
  const isFiled = isEdit && editSubmission?.status !== 'draft';
  const isReturned = editSubmission?.status === 'revision_requested';
  const storedType = editSubmission?.training_type;

  // Offered in the department's own order, so the type they listed first is
  // the one the form opens on.
  const allowedTypes = useMemo(() => {
    const allowed = config.allowed_training_types;
    // An empty list is a department that has restricted nothing, not one that
    // has banned every type — leaving the select with no options at all.
    const values: string[] = allowed?.length ? [...allowed] : [...DEFAULT_TRAINING_TYPES];
    // The entry's own type stays in the list even once the department stops
    // taking it: a select without it showed another type than the one saved.
    if (storedType && !values.includes(storedType)) values.push(storedType);
    return values.map(typeOption);
  }, [config.allowed_training_types, storedType]);
  const defaultTrainingType: TrainingType =
    (config.allowed_training_types?.[0] as TrainingType | undefined) ?? 'continuing_education';
  const maxDurationMinutes = (config.max_hours_per_submission || UNCONFIGURED_MAX_HOURS) * 60;

  const [courseName, setCourseName] = useState('');
  const [trainingType, setTrainingType] = useState<TrainingType>(defaultTrainingType);
  const [categoryId, setCategoryId] = useState('');
  const [completionDate, setCompletionDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [durationMinutes, setDurationMinutes] = useState(Math.min(DEFAULT_DURATION_MINUTES, maxDurationMinutes));
  const [instructor, setInstructor] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [hasCertification, setHasCertification] = useState(defaultTrainingType === 'certification');
  const [certificationNumber, setCertificationNumber] = useState('');
  const [issuingAgency, setIssuingAgency] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  // Plenty of certifications never expire. Asking is the only way the form can
  // know whether a department that requires an expiry date should be enforced
  // here, so the member says so rather than being blocked or inventing a date.
  const [certificationNeverExpires, setCertificationNeverExpires] = useState(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [attachmentError, setAttachmentError] = useState('');
  const [storedAttachments, setStoredAttachments] = useState<SubmissionAttachment[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [error, setError] = useState('');
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [showAllSubmissions, setShowAllSubmissions] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  // Once the member touches the certification checkbox it is theirs: changing
  // the training type must never take the cert block away underneath them,
  // which is the unpredictability this redesign set out to remove.
  const certificationTouched = useRef(false);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  // A server refusal and a message for the form as a whole; a missing value's
  // message is derived from the live form below, so it clears as it is filled.
  const trainingErrors = useFieldErrors(TRAINING_FIELDS);
  const clearTrainingErrors = trainingErrors.clear;
  const setTrainingError = trainingErrors.setError;
  // Editing a field answers the server's refusal of it; the missing-value
  // message is derived from the live value and clears on its own.
  const edited = (name: TrainingField) => setTrainingError(name, null);
  // A new submission is drafted in this tab so leaving the page does not lose
  // it (forms review F-6). An edit is not: the submission is already stored on
  // the server, and refilling it from a local copy could hide what the
  // officer sent back.
  const draft = useSessionDraft<TrainingDraft>({
    form: 'training-submission',
    enabled: !isEdit && !receipt,
    value: {
      courseName,
      trainingType,
      categoryId,
      completionDate,
      startTime,
      durationMinutes,
      instructor,
      location,
      description,
      hasCertification,
      certificationNumber,
      issuingAgency,
      expirationDate,
      certificationNeverExpires,
    },
    onRestore: (saved) => {
      setCourseName(saved.courseName);
      setTrainingType(saved.trainingType);
      setCategoryId(saved.categoryId);
      setCompletionDate(saved.completionDate);
      setStartTime(saved.startTime);
      setDurationMinutes(Math.min(maxDurationMinutes, Math.max(MIN_DURATION_MINUTES, saved.durationMinutes)));
      setInstructor(saved.instructor);
      setLocation(saved.location);
      setDescription(saved.description);
      certificationTouched.current = true;
      onTouchedChange(true);
      setHasCertification(saved.hasCertification);
      setCertificationNumber(saved.certificationNumber);
      setIssuingAgency(saved.issuingAgency);
      setExpirationDate(saved.expirationDate);
      setCertificationNeverExpires(saved.certificationNeverExpires);
    },
  });
  // The id of a draft this form has just saved. Saving echoes it back in as
  // `editSubmission`, and the open fields must stay flagged across that
  // re-seed (owner rule, 2026-11-05), where any other submission opens clean.
  const draftJustSaved = useRef<string | null>(null);
  const registerField = (name: string) => (el: HTMLElement | null) => {
    fieldRefs.current[name] = el;
  };

  useEffect(() => {
    if (!editSubmission) return;
    // Defaults, not decoration: a create response is echoed straight back
    // into this form to keep editing a draft, and a partial one would
    // otherwise drop `undefined` into a field the render calls .trim() on.
    setCourseName(editSubmission.course_name || '');
    setTrainingType(editSubmission.training_type || defaultTrainingType);
    setCategoryId(editSubmission.category_id || '');
    setCompletionDate(editSubmission.completion_date || '');
    setInstructor(editSubmission.instructor || '');
    setLocation(editSubmission.location || '');
    setDescription(editSubmission.description || '');
    setCertificationNumber(editSubmission.certification_number || '');
    setIssuingAgency(editSubmission.issuing_agency || '');
    setExpirationDate(editSubmission.expiration_date || '');
    // The draft this form just saved comes straight back here. The two
    // certification choices are the member's and are not stored, so they are
    // kept as they were rather than re-derived; any other submission opens
    // with them derived from what was filed.
    const continuingDraft = draftJustSaved.current === editSubmission.id;
    draftJustSaved.current = null;
    // Never inferred from an absent date. A submission an officer sent back
    // *because* the expiry was missing would otherwise reopen with "does not
    // expire" already ticked and the field disabled — answering for the member,
    // and letting them resubmit without the date they were asked for.
    if (!continuingDraft) setCertificationNeverExpires(false);
    setStoredAttachments(editSubmission.attachments ?? []);
    // Reported start times are kept now. 09:00 is the fallback only for rows
    // written before the column existed, which genuinely have none.
    setStartTime(editSubmission.start_time?.slice(0, 5) || '09:00');
    setDurationMinutes(
      Math.min(
        maxDurationMinutes,
        Math.max(MIN_DURATION_MINUTES, Math.round((editSubmission.hours_completed || 0) * 60))
      )
    );
    const hasCertData = !!(
      editSubmission.certification_number ||
      editSubmission.issuing_agency ||
      editSubmission.expiration_date
    );
    certificationTouched.current = true;
    if (!continuingDraft) setHasCertification(hasCertData || editSubmission.training_type === 'certification');
    setReceipt(null);
    setError('');
    setAttemptedSave(continuingDraft);
    clearTrainingErrors();
    onTouchedChange(false);
  }, [editSubmission, maxDurationMinutes, defaultTrainingType, clearTrainingErrors, onTouchedChange]);

  // Seed the certification block from the training type, until the member says
  // otherwise. `certification` all but always earns one; nothing else does.
  useEffect(() => {
    if (certificationTouched.current) return;
    setHasCertification(trainingType === 'certification');
  }, [trainingType]);

  const fc = config.field_config ?? {};
  const isFieldVisible = (name: string) => fc[name]?.visible !== false;
  const isFieldRequired = (name: string) => fc[name]?.required ?? REQUIRED_BY_DEFAULT[name] ?? false;
  const fieldLabel = (name: string, fallback: string) => fc[name]?.label || fallback;

  const parentCategories = useMemo(() => categories.filter((c) => !c.parent_category_id), [categories]);
  const showCategory = isFieldVisible('category_id') && parentCategories.length > 0;
  // An entry can be filed under a category this list does not offer: an
  // officer picked a subcategory, or the category has been switched off since.
  const unlistedCategory =
    categoryId && !parentCategories.some((c) => c.id === categoryId)
      ? {
          id: categoryId,
          name: categories.find((c) => c.id === categoryId)?.name ?? 'Current category (no longer offered)',
        }
      : null;
  // `attachments` is a field in the department's config like any other: an
  // officer who hides supporting documents should not still be offered them.
  const showAttachmentField = isFieldVisible('attachments');
  const attachmentRequired = isFieldRequired('attachments');

  // Every active requirement, deduped by name — the datalist is a set of
  // suggestions, not a filter, so it is no longer narrowed by training type
  // and picking one is never required.
  const suggestions = useMemo(
    () =>
      requirements
        .filter((requirement) => requirement.active)
        .filter((requirement, index, all) => all.findIndex((match) => match.name === requirement.name) === index)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [requirements]
  );

  const hours = durationToHours(durationMinutes);
  const startMinutes = timeToMinutes(startTime);
  const endTime = startMinutes === null ? '' : minutesToTime(startMinutes + durationMinutes);
  const runsPastMidnight = startMinutes !== null && startMinutes + durationMinutes >= 24 * 60;
  const endNote = endTime
    ? `Runs ${formatTimeOfDay(startTime)} to ${formatTimeOfDay(endTime)}${
        runsPastMidnight ? ' the next day' : ''
      }. Adjust in 15-minute steps.`
    : 'Set a start time to see the end time.';
  // At the ceiling the member is not doing anything wrong — a longer course is
  // simply logged a day at a time, so say that instead of leaving a dead button.
  const atMaxDuration = durationMinutes >= maxDurationMinutes;
  const filedMinutes = Math.round((editSubmission?.hours_completed || 0) * 60);
  const filedOverMax = filedMinutes > maxDurationMinutes;

  const checklist: ChecklistRow[] = [
    { id: 'course_name', label: 'Course name', ok: !!courseName.trim(), required: true },
    { id: 'training_type', label: 'Training type', ok: !!trainingType, required: isFieldRequired('training_type') },
    ...(showCategory
      ? [{ id: 'category_id', label: 'Category', ok: !!categoryId, required: isFieldRequired('category_id') }]
      : []),
    {
      id: 'completion_date',
      label: 'Date and length',
      ok: !!completionDate && !!startTime,
      required: true,
    },
    ...(isFieldVisible('instructor')
      ? [
          {
            id: 'instructor',
            label: 'Instructor',
            ok: !!instructor.trim(),
            required: isFieldRequired('instructor'),
          },
        ]
      : []),
    ...(isFieldVisible('description')
      ? [
          {
            id: 'description',
            label: 'What it covered',
            ok: !!description.trim(),
            required: isFieldRequired('description'),
          },
        ]
      : []),
  ];
  /**
   * Ids of required fields the member has not filled in yet. Course name and
   * date are asked for whatever `field_config` says: they are NOT NULL columns,
   * so letting the form call them optional only trades an inline mark for a
   * 422 after the round trip.
   */
  const findMissingFields = (): string[] => {
    const missing: string[] = [];
    if (!courseName.trim()) missing.push('course_name');
    if (showCategory && isFieldRequired('category_id') && !categoryId) missing.push('category_id');
    if (!completionDate) missing.push('completion_date');
    if (!startTime) missing.push('start_time');
    if (isFieldVisible('instructor') && isFieldRequired('instructor') && !instructor.trim()) {
      missing.push('instructor');
    }
    if (isFieldVisible('location') && isFieldRequired('location') && !location.trim()) {
      missing.push('location');
    }
    if (isFieldVisible('description') && isFieldRequired('description') && !description.trim()) {
      missing.push('description');
    }
    if (hasCertification) {
      if (
        isFieldVisible('certification_number') &&
        isFieldRequired('certification_number') &&
        !certificationNumber.trim()
      ) {
        missing.push('certification_number');
      }
      if (isFieldVisible('issuing_agency') && isFieldRequired('issuing_agency') && !issuingAgency.trim()) {
        missing.push('issuing_agency');
      }
      if (
        isFieldVisible('expiration_date') &&
        isFieldRequired('expiration_date') &&
        !certificationNeverExpires &&
        !expirationDate
      ) {
        missing.push('expiration_date');
      }
    }
    if (showAttachmentField && isFieldRequired('attachments') && !attachment && storedAttachments.length === 0) {
      missing.push('attachments');
    }
    return missing;
  };

  // The same count that holds back a submit, so the bar cannot say "Ready"
  // over a missing certificate number.
  const remaining = findMissingFields().length;

  const certificationValues = {
    certification_number: hasCertification ? certificationNumber : '',
    issuing_agency: hasCertification ? issuingAgency : '',
    expiration_date: hasCertification && !certificationNeverExpires ? expirationDate : '',
  };

  // Mirrors _route_for_review in training_submission_service.py: a
  // certification or a categorised entry always goes to an officer, whatever
  // the department's approval settings say.
  const officerReviews =
    isFiled ||
    trainingType === 'certification' ||
    !!categoryId ||
    Object.values(certificationValues).some((value) => value.trim()) ||
    (config.require_approval && !(config.auto_approve_under_hours && hours <= config.auto_approve_under_hours));

  /** Create payload: blanks are omitted so `""` never reaches a validator. */
  const buildCreatePayload = (saveAsDraft: boolean): TrainingSubmissionCreate => ({
    course_name: courseName.trim(),
    training_type: trainingType,
    completion_date: completionDate,
    start_time: startTime || undefined,
    hours_completed: hours,
    credit_hours: hours,
    description: description.trim() || undefined,
    instructor: instructor.trim() || undefined,
    location: location.trim() || undefined,
    category_id: categoryId || undefined,
    certification_number: certificationValues.certification_number.trim() || undefined,
    issuing_agency: certificationValues.issuing_agency.trim() || undefined,
    expiration_date: certificationValues.expiration_date || undefined,
    ...(saveAsDraft ? { save_as_draft: true } : {}),
  });

  /**
   * Update payload: every field the form owns travels on every save, and a
   * field the member cleared travels as an explicit null. Omitting it would
   * leave the old value in place behind a success toast.
   */
  const buildUpdatePayload = (): TrainingSubmissionUpdate => ({
    course_name: courseName.trim(),
    training_type: trainingType,
    completion_date: completionDate,
    start_time: blankToNull(startTime),
    hours_completed: hours,
    credit_hours: hours,
    description: blankToNull(description),
    instructor: blankToNull(instructor),
    location: blankToNull(location),
    category_id: blankToNull(categoryId),
    certification_number: blankToNull(certificationValues.certification_number),
    issuing_agency: blankToNull(certificationValues.issuing_agency),
    expiration_date: blankToNull(certificationValues.expiration_date),
  });

  const uploadAttachmentIfAny = async (
    submissionId: string
  ): Promise<{ name: string; attachments: SubmissionAttachment[] } | null> => {
    if (!attachment) return null;
    // An offline submission has no server id yet; the queued create flushes
    // without the file, so say so rather than dropping it silently.
    if (!submissionId || submissionId === OFFLINE_SUBMISSION_ID) {
      toast.error('Saved offline — attach the certificate once you are back online.');
      return null;
    }
    try {
      const result = await trainingSubmissionService.uploadAttachment(submissionId, attachment);
      const name = attachment.name;
      // Consumed: saving again must not attach the same file a second time.
      setAttachment(null);
      const attachments = result.attachments ?? [];
      setStoredAttachments(attachments);
      return { name, attachments };
    } catch {
      toast.error('Training saved, but the certificate did not upload. Open the submission to try again.');
      return null;
    }
  };

  const buildReceipt = (attachedName: string | null, approved: boolean, waitingToSend = false): Receipt => {
    const typeLabel = TRAINING_TYPE_LABELS[trainingType] ?? trainingType;
    const categoryName = categories.find((c) => c.id === categoryId)?.name;
    const when = `${formatCalendarDate(completionDate, { month: 'short', day: 'numeric' })}, ${formatTimeOfDay(
      startTime
    )} – ${formatTimeOfDay(endTime)}`;
    const rows = [
      { key: 'Course', value: courseName.trim() },
      { key: 'Type', value: categoryName ? `${typeLabel} · ${categoryName}` : typeLabel },
      { key: 'When', value: when },
      { key: 'Hours', value: formatDuration(durationMinutes) },
      { key: 'Instructor', value: instructor.trim() || '—' },
      { key: 'Attached', value: attachedName ?? 'Nothing attached' },
    ];
    return { rows, approved, waitingToSend };
  };

  const resetForm = useCallback(() => {
    setCourseName('');
    setTrainingType(defaultTrainingType);
    setCategoryId('');
    setCompletionDate('');
    setStartTime('09:00');
    setDurationMinutes(Math.min(DEFAULT_DURATION_MINUTES, maxDurationMinutes));
    setInstructor('');
    setLocation('');
    setDescription('');
    certificationTouched.current = false;
    setHasCertification(defaultTrainingType === 'certification');
    setCertificationNumber('');
    setIssuingAgency('');
    setExpirationDate('');
    setCertificationNeverExpires(false);
    setAttachment(null);
    setAttachmentError('');
    setStoredAttachments([]);
    setAttemptedSave(false);
    setError('');
    clearTrainingErrors();
    onTouchedChange(false);
  }, [defaultTrainingType, maxDurationMinutes, clearTrainingErrors, onTouchedChange]);

  // Leaving an edit (Update, Cancel, or deleting the submission being edited)
  // returns the form to a new submission, emptied. It used to keep the old
  // submission's values as a fresh form, so the next Submit filed a second
  // copy of the same class.
  const wasEditing = useRef(editSubmission !== null && editSubmission !== undefined);
  useEffect(() => {
    const editing = editSubmission !== null && editSubmission !== undefined;
    if (wasEditing.current && !editing) resetForm();
    wasEditing.current = editing;
  }, [editSubmission, resetForm]);

  const save = async (options: { asDraft: boolean }) => {
    setError('');
    // A draft is a half-finished note, so only the two columns the API cannot
    // store without are asked for; a real submission needs everything.
    // Only the form-level message is cleared here. A field's server refusal
    // stands until that field is edited or a request is actually sent: the
    // draft-minimum return below sends nothing that could settle it.
    trainingErrors.setFormError(null);
    // Owner rule (2026-11-05): a draft saves with fields still open, which stay
    // flagged; only submitting is held back by one. A draft does still need
    // the two NOT NULL columns, by the owner's choice of the same day, not to
    // make them nullable.
    const missing = options.asDraft
      ? [...(courseName.trim() ? [] : ['course_name']), ...(completionDate ? [] : ['completion_date'])]
      : findMissingFields();
    setAttemptedSave(true);
    if (missing.length > 0) {
      if (options.asDraft) trainingErrors.setFormError(DRAFT_MINIMUM_MESSAGE);
      fieldRefs.current[missing[0] ?? '']?.focus();
      return;
    }
    trainingErrors.setErrors({});
    // Counted before the save resets anything, for the draft's toast.
    const stillOpen = options.asDraft ? findMissingFields().length : 0;
    const draftRemainder =
      stillOpen > 0
        ? ` ${stillOpen} ${stillOpen === 1 ? 'field still needs' : 'fields still need'} filling in before you submit.`
        : '';

    const setBusy = options.asDraft ? setIsSavingDraft : setIsSubmitting;
    setBusy(true);
    // A submission the department auto-approves is frozen the moment it exists
    // — the attachment endpoint refuses it, and its training record has already
    // been copied from it. So a new submission carrying a file goes through the
    // multipart create, which attaches the evidence inside the same transaction
    // that routes it. Offline has no such route: the queued create carries JSON
    // only, and uploadAttachmentIfAny says so.
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    const attachOnCreate = !!attachment && !offline;
    try {
      if (isEdit && editSubmission) {
        const updated = await trainingSubmissionService.updateSubmission(editSubmission.id, buildUpdatePayload());
        const uploaded = await uploadAttachmentIfAny(editSubmission.id);
        if (options.asDraft) {
          toast.success(`Draft saved.${draftRemainder}`);
          // Stay on the draft: saving again has to update this one, not file
          // a second copy of the same class. The saved copy is what the server
          // returned: the one in hand predates this save, and re-seeding the
          // form from it put the edit back the way it was. Carry the upload's
          // own metadata, which the update response predates.
          draftJustSaved.current = editSubmission.id;
          onSaved(uploaded ? { ...updated, attachments: uploaded.attachments } : updated);
        } else if (editSubmission.status === 'draft') {
          const submitted = await trainingSubmissionService.submitDraft(editSubmission.id);
          setReceipt(buildReceipt(uploaded?.name ?? null, submitted.status === 'approved'));
          resetForm();
          onSaved();
        } else {
          toast.success(isReturned ? 'Sent back to the training officer for review' : 'Submission updated');
          onSaved();
        }
      } else {
        const payload = buildCreatePayload(options.asDraft);
        const attachedName = attachOnCreate && attachment ? attachment.name : null;
        const created =
          attachOnCreate && attachment
            ? await trainingSubmissionService.createSubmissionWithAttachment(payload, attachment)
            : await trainingSubmissionService.createSubmission(payload);
        const queuedOffline = created.id === OFFLINE_SUBMISSION_ID;
        // Only the offline path can still be holding an unsent file.
        const uploaded = attachOnCreate ? null : await uploadAttachmentIfAny(created.id);
        if (attachOnCreate) setAttachment(null);

        // Stored on the server now, so the local copy has done its job.
        draft.clear();
        if (options.asDraft && queuedOffline) {
          // Emptied: with no server id there is nothing to go on editing, and
          // saving the same entry again would file a second draft.
          toast.success('Draft saved on this device and joins your list when you are back online.');
          resetForm();
          onSaved();
        } else if (options.asDraft) {
          toast.success(`Draft saved. It stays in your list until you submit it.${draftRemainder}`);
          const savedDraft = uploaded ? { ...created, attachments: uploaded.attachments } : created;
          draftJustSaved.current = savedDraft.id;
          onSaved(savedDraft);
        } else {
          setReceipt(
            buildReceipt(attachedName ?? uploaded?.name ?? null, created.status === 'approved', queuedOffline)
          );
          resetForm();
          onSaved();
        }
      }
    } catch (err: unknown) {
      // A refusal lands on the field it names. Reading `detail` as a string
      // turned every 422, whose detail is a list, into "Failed to submit".
      trainingErrors.focusFirst(trainingErrors.setFromApiError(err, 'Could not save your training. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  // Marks are recomputed from the current values, so a field stops being red
  // the moment the member fills it in rather than at the next submit attempt.
  const missingNow = attemptedSave ? findMissingFields() : [];
  const fieldErrors: FieldErrors<TrainingField> = {
    ...trainingErrors.errors,
    ...Object.fromEntries(missingNow.map((name) => [name, MISSING_MESSAGES[name as TrainingField]])),
  };
  // Switched off, the certification block is not drawn, so its fields must not
  // report: a summary link would point at a control that is not there.
  if (!hasCertification) {
    delete fieldErrors.certification_number;
    delete fieldErrors.issuing_agency;
    delete fieldErrors.expiration_date;
  }
  // The summary names each field the way the field itself is labelled, which
  // a department can change in its submission settings.
  const errorSummary = buildSummary(TRAINING_FIELDS, fieldErrors, (name) =>
    fieldLabel(name, TRAINING_FIELDS[name].label)
  );
  const invalidClass = (name: TrainingField) =>
    fieldErrors[name] ? 'border-red-600 focus:border-red-600 dark:border-red-500' : '';

  if (receipt) {
    return (
      <SubmissionReceipt
        receipt={receipt}
        onSubmitAnother={() => setReceipt(null)}
        onDone={() => void navigate('/training')}
      />
    );
  }

  const recentSubmissions = showAllSubmissions ? submissions : submissions.slice(0, 3);
  const submitLabel = isReturned ? 'Resubmit for Review' : isFiled ? 'Update Submission' : 'Submit Training';

  // The rail and the phone action bar are the same button in two places, so
  // each gets its own label — "Submit Training" where there is room for it,
  // "Submit" in the bar, as the design has them.
  const submitButton = (label: string, extraClass: string) => (
    <button
      type="submit"
      disabled={isSubmitting || isSavingDraft}
      className={`btn-primary flex w-full items-center justify-center gap-2 text-sm font-semibold ${extraClass}`}
    >
      <Send className="h-4 w-4" />
      <span>{isSubmitting ? 'Submitting...' : label}</span>
    </button>
  );

  return (
    // The summary sits beside the form from xl, not lg. Beside the 16rem side
    // navigation a 1024px screen (an iPad on its side) has ~690px, and a 300px
    // summary left the form 369px: its two-column rows cut "Continuing
    // Education" to "Continuing Ed". The summary's sticky offset, its submit
    // button, the fixed phone action bar and the page's bottom padding all
    // switch at the same breakpoint, so the action bar shows for exactly as
    // long as the summary is below the form.
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save({ asDraft: false });
      }}
      onChange={() => onTouchedChange(true)}
      className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_300px]"
    >
      <div className="flex flex-col gap-4">
        {config.member_instructions && (
          <div className="alert-info flex items-start gap-2.5">
            <Info className="text-theme-alert-info-icon mt-0.5 h-4 w-4 shrink-0" />
            <p className="text-theme-alert-info-text text-sm">{config.member_instructions}</p>
          </div>
        )}

        {isEdit && editSubmission && (
          <div className="card-secondary flex flex-wrap items-center justify-between gap-3 p-3">
            <p className="text-theme-text-secondary text-sm">
              Editing your submission for <span className="font-medium">{editSubmission.course_name}</span>
            </p>
            {onCancelEdit && (
              <button type="button" onClick={onCancelEdit} className="btn-secondary text-sm">
                Cancel
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="alert-danger text-theme-alert-danger-text text-sm" role="alert">
            {error}
          </div>
        )}

        {draft.restored && (
          <DraftRestoredNotice
            onDiscard={() => {
              draft.discard();
              resetForm();
            }}
          />
        )}

        <ErrorSummary items={errorSummary} formError={trainingErrors.formError} />

        {/* ---------- The class ---------- */}
        <SectionCard title="The Class">
          <div>
            <FormField
              id={TRAINING_FIELDS.course_name.id}
              label={fieldLabel('course_name', 'Course or class name')}
              required
              error={fieldErrors.course_name}
              maxLength={MAX_LENGTH.course_name}
              count={courseName.length}
            >
              {(field) => (
                <input
                  {...field}
                  ref={registerField('course_name')}
                  type="text"
                  list="dept-requirement-suggestions"
                  value={courseName}
                  onChange={(e) => {
                    edited('course_name');
                    setCourseName(e.target.value);
                  }}
                  placeholder="Start typing — suggestions appear"
                  className={`form-input ${invalidClass('course_name')}`}
                  autoComplete="off"
                />
              )}
            </FormField>
            <datalist id="dept-requirement-suggestions">
              {suggestions.map((requirement) => (
                <option key={requirement.id} value={requirement.name} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="training-type" required={isFieldRequired('training_type')}>
                {fieldLabel('training_type', 'Training type')}
              </FieldLabel>
              <select
                id="training-type"
                value={trainingType}
                onChange={(e) => setTrainingType(e.target.value as TrainingType)}
                className="form-input"
              >
                {allowedTypes.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>

            {showCategory && (
              <div>
                <FormField
                  id={TRAINING_FIELDS.category_id.id}
                  label={fieldLabel('category_id', 'Category')}
                  required={isFieldRequired('category_id')}
                  error={fieldErrors.category_id}
                >
                  {(field) => (
                    <select
                      {...field}
                      ref={registerField('category_id')}
                      value={categoryId}
                      onChange={(e) => {
                        edited('category_id');
                        setCategoryId(e.target.value);
                      }}
                      className={`form-input ${invalidClass('category_id')}`}
                    >
                      <option value="">Select...</option>
                      {parentCategories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                      {unlistedCategory && <option value={unlistedCategory.id}>{unlistedCategory.name}</option>}
                    </select>
                  )}
                </FormField>
              </div>
            )}
          </div>
        </SectionCard>

        {/* ---------- When ---------- */}
        <SectionCard title="When">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FormField
                id={TRAINING_FIELDS.completion_date.id}
                label={fieldLabel('completion_date', 'Date')}
                required
                error={fieldErrors.completion_date}
              >
                {(field) => (
                  <input
                    {...field}
                    ref={registerField('completion_date')}
                    type="date"
                    value={completionDate}
                    max={getTodayLocalDate(timezone)}
                    onChange={(e) => {
                      edited('completion_date');
                      setCompletionDate(e.target.value);
                    }}
                    className={`form-input font-mono ${invalidClass('completion_date')}`}
                  />
                )}
              </FormField>
            </div>
            <div>
              <FormField id={TRAINING_FIELDS.start_time.id} label="Start time" required error={fieldErrors.start_time}>
                {(field) => (
                  <input
                    {...field}
                    ref={registerField('start_time')}
                    type="time"
                    step={DURATION_STEP_MINUTES * 60}
                    value={startTime}
                    onChange={(e) => {
                      edited('start_time');
                      setStartTime(e.target.value);
                    }}
                    className={`form-input font-mono ${invalidClass('start_time')}`}
                  />
                )}
              </FormField>
            </div>
          </div>

          <div>
            <p className="form-label" id="duration-label">
              How long did it run?
              <span className="text-red-700 dark:text-red-400" aria-hidden="true">
                {' '}
                *
              </span>
            </p>
            <div role="group" aria-labelledby="duration-label">
              <DurationStepper
                minutes={durationMinutes}
                maxMinutes={maxDurationMinutes}
                onChange={(minutes) => {
                  onTouchedChange(true);
                  setDurationMinutes(minutes);
                }}
              />
            </div>
            <p className="text-theme-text-muted mt-2 text-xs">{endNote}</p>
            {filedOverMax && (
              <p className="text-theme-text-secondary mt-1 text-xs">
                This was filed as {formatDuration(filedMinutes)}, and one entry can now hold at most{' '}
                {formatDuration(maxDurationMinutes)}. Saving changes it to the length shown here.
              </p>
            )}
            {atMaxDuration && (
              <p className="text-theme-text-muted mt-1 text-xs">
                {formatDuration(maxDurationMinutes)} is the longest one entry can run
                {config.max_hours_per_submission ? ' in this department' : ''}. Log a longer course one day at a time.
              </p>
            )}
          </div>
        </SectionCard>

        {/* ---------- Details ---------- */}
        <SectionCard title="Details">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {isFieldVisible('instructor') && (
              <div>
                <FormField
                  id={TRAINING_FIELDS.instructor.id}
                  label={fieldLabel('instructor', 'Instructor')}
                  required={isFieldRequired('instructor')}
                  optional={!isFieldRequired('instructor')}
                  error={fieldErrors.instructor}
                  maxLength={MAX_LENGTH.instructor}
                  count={instructor.length}
                >
                  {(field) => (
                    <input
                      {...field}
                      ref={registerField('instructor')}
                      type="text"
                      value={instructor}
                      onChange={(e) => {
                        edited('instructor');
                        setInstructor(e.target.value);
                      }}
                      placeholder="Name or agency"
                      className={`form-input ${invalidClass('instructor')}`}
                    />
                  )}
                </FormField>
              </div>
            )}

            {isFieldVisible('location') && (
              <div>
                <FormField
                  id={TRAINING_FIELDS.location.id}
                  label={fieldLabel('location', 'Location')}
                  required={isFieldRequired('location')}
                  optional={!isFieldRequired('location')}
                  error={fieldErrors.location}
                  maxLength={MAX_LENGTH.location}
                  count={location.length}
                >
                  {(field) => (
                    <input
                      {...field}
                      ref={registerField('location')}
                      type="text"
                      value={location}
                      onChange={(e) => {
                        edited('location');
                        setLocation(e.target.value);
                      }}
                      placeholder="Facility or address"
                      className={`form-input ${invalidClass('location')}`}
                    />
                  )}
                </FormField>
              </div>
            )}
          </div>

          {isFieldVisible('description') && (
            <div>
              <FormField
                id={TRAINING_FIELDS.description.id}
                label={fieldLabel('description', 'What it covered')}
                required={isFieldRequired('description')}
                error={fieldErrors.description}
                maxLength={MAX_LENGTH.description}
                count={description.length}
              >
                {(field) => (
                  <textarea
                    {...field}
                    ref={registerField('description')}
                    rows={3}
                    value={description}
                    onChange={(e) => {
                      edited('description');
                      setDescription(e.target.value);
                    }}
                    placeholder="A sentence or two is enough."
                    className={`form-input resize-y ${invalidClass('description')}`}
                  />
                )}
              </FormField>
            </div>
          )}

          <label className="mobile-touch-target flex cursor-pointer items-center justify-start gap-2.5">
            <input
              type="checkbox"
              checked={hasCertification}
              onChange={(e) => {
                certificationTouched.current = true;
                setHasCertification(e.target.checked);
              }}
              className="form-checkbox h-[18px] w-[18px]"
            />
            <span className="text-theme-text-secondary text-sm font-medium">This training earned a certification</span>
          </label>

          {hasCertification && (
            <div className="alert-info animate-scale-in grid grid-cols-1 gap-3 sm:grid-cols-3">
              {isFieldVisible('certification_number') && (
                <div>
                  <FormField
                    id={TRAINING_FIELDS.certification_number.id}
                    label={fieldLabel('certification_number', 'Certificate no.')}
                    required={isFieldRequired('certification_number')}
                    error={fieldErrors.certification_number}
                    maxLength={MAX_LENGTH.certification_number}
                    count={certificationNumber.length}
                  >
                    {(field) => (
                      <input
                        {...field}
                        ref={registerField('certification_number')}
                        type="text"
                        value={certificationNumber}
                        onChange={(e) => {
                          edited('certification_number');
                          setCertificationNumber(e.target.value);
                        }}
                        className={`form-input font-mono ${invalidClass('certification_number')}`}
                      />
                    )}
                  </FormField>
                </div>
              )}
              {isFieldVisible('issuing_agency') && (
                <div>
                  <FormField
                    id={TRAINING_FIELDS.issuing_agency.id}
                    label={fieldLabel('issuing_agency', 'Agency')}
                    required={isFieldRequired('issuing_agency')}
                    optional={!isFieldRequired('issuing_agency')}
                    error={fieldErrors.issuing_agency}
                    maxLength={MAX_LENGTH.issuing_agency}
                    count={issuingAgency.length}
                  >
                    {(field) => (
                      <input
                        {...field}
                        ref={registerField('issuing_agency')}
                        type="text"
                        value={issuingAgency}
                        onChange={(e) => {
                          edited('issuing_agency');
                          setIssuingAgency(e.target.value);
                        }}
                        placeholder="VDFP, NREMT..."
                        className={`form-input ${invalidClass('issuing_agency')}`}
                      />
                    )}
                  </FormField>
                </div>
              )}
              {isFieldVisible('expiration_date') && (
                <div>
                  <FormField
                    id={TRAINING_FIELDS.expiration_date.id}
                    label={fieldLabel('expiration_date', 'Expires')}
                    required={isFieldRequired('expiration_date') && !certificationNeverExpires}
                    optional={!isFieldRequired('expiration_date') && !certificationNeverExpires}
                    error={fieldErrors.expiration_date}
                  >
                    {(field) => (
                      <input
                        {...field}
                        ref={registerField('expiration_date')}
                        type="date"
                        value={certificationNeverExpires ? '' : expirationDate}
                        disabled={certificationNeverExpires}
                        onChange={(e) => {
                          edited('expiration_date');
                          setExpirationDate(e.target.value);
                        }}
                        className={`form-input font-mono disabled:opacity-50 ${invalidClass('expiration_date')}`}
                      />
                    )}
                  </FormField>
                  {/* Whether an expiry is required follows the certification,
                      not a blanket rule: a department can ask for the date and
                      still take a credential that never expires. */}
                  <label className="mobile-touch-target mt-1 flex cursor-pointer items-center justify-start gap-2">
                    <input
                      type="checkbox"
                      checked={certificationNeverExpires}
                      onChange={(e) => setCertificationNeverExpires(e.target.checked)}
                      className="form-checkbox"
                    />
                    <span className="text-theme-text-muted text-xs">Does not expire</span>
                  </label>
                </div>
              )}
            </div>
          )}

          {storedAttachments.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {storedAttachments.map((stored) =>
                stored.removed_reason ? (
                  <li key={stored.id ?? stored.index}>
                    <FileRemovalNotice removedAt={stored.removed_at} reason={stored.removed_reason} />
                  </li>
                ) : (
                  <li key={stored.id ?? stored.index} className="flex items-center gap-2 text-sm">
                    <Paperclip className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
                    <a
                      href={
                        editSubmission
                          ? trainingSubmissionService.getAttachmentDownloadUrl(editSubmission.id, stored)
                          : '#'
                      }
                      onClick={keepFileOffStation}
                      className="text-theme-text-secondary link-underline truncate"
                    >
                      {stored.file_name || `Attachment ${stored.index + 1}`}
                    </a>
                    {editSubmission && (
                      <button
                        type="button"
                        aria-label={`Remove ${stored.file_name || 'attachment'}`}
                        onClick={() => {
                          const submissionId = editSubmission.id;
                          const fileName = stored.file_name || `Attachment ${stored.index + 1}`;
                          void (async () => {
                            // The file is deleted from the server immediately,
                            // not when the form is saved, so cancelling the edit
                            // afterwards does not bring it back.
                            const agreed = await confirm({
                              title: `Remove "${fileName}"?`,
                              message:
                                'The file is deleted from this submission right away, even if you cancel the rest of your edits.',
                              confirmLabel: 'Remove file',
                              cancelLabel: 'Keep it',
                              variant: 'danger',
                            });
                            if (!agreed) return;
                            try {
                              await trainingSubmissionService.deleteAttachment(submissionId, stored);
                              setStoredAttachments(await trainingSubmissionService.getAttachments(submissionId));
                            } catch (err: unknown) {
                              toast.error(getErrorDetail(err) || 'Failed to remove the attachment');
                            }
                          })();
                        }}
                        className="text-theme-text-muted hover:text-red-700 dark:hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                )
              )}
            </ul>
          )}
        </SectionCard>

        {/* ---------- Recent submissions ---------- */}
        {submissions.length > 0 && (
          <SectionCard
            title="Recent Submissions"
            action={
              submissions.length > 3 ? (
                <button
                  type="button"
                  onClick={() => setShowAllSubmissions((open) => !open)}
                  className="touch:mobile-touch-target text-sm text-blue-700 dark:text-blue-400"
                >
                  {showAllSubmissions ? 'Show fewer' : `View all ${submissions.length}`}
                </button>
              ) : undefined
            }
          >
            <ul className="flex flex-col">
              {recentSubmissions.map((submission) => {
                // An entry the member's officer recorded is the officer's
                // statement; only the training officer may change it.
                const crewRecorded = !!submission.crew_batch_id;
                const canEdit = !crewRecorded && EDITABLE_STATUSES.includes(submission.status);
                const meta = [
                  `${formatHours(submission.hours_completed)}h`,
                  formatCalendarDate(submission.completion_date, { month: 'short', day: 'numeric' }),
                  crewRecorded
                    ? `Recorded by ${submission.recorder_name || 'your officer'}`
                    : submission.issuing_agency || submission.instructor,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li
                    key={submission.id}
                    className="split-row border-theme-surface-border gap-1 border-t py-2.5 first:border-t-0 sm:items-center sm:gap-3"
                  >
                    {/* Stacked on a phone: a badge and two 44px actions beside
                        the title leave about 200px for a course name, which
                        turns every row into an ellipsis. */}
                    <div className="split-row-main">
                      <p className="text-theme-text-primary truncate text-sm font-medium">{submission.course_name}</p>
                      <p className="text-theme-text-muted text-xs">{meta}</p>
                    </div>
                    <div className="split-row-aside flex flex-wrap items-center gap-2 self-end sm:self-auto">
                      <StatusBadge status={submission.status} />
                      {/* Shown on every listed row, not only in the expanded
                          list: a member with three submissions would otherwise
                          have no way to correct one at all. */}
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => onEdit(submission)}
                            aria-label={`Edit ${submission.course_name}`}
                            className="text-theme-text-muted hover:text-theme-text-primary touch:mobile-touch-target rounded-sm p-1.5"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(submission.id)}
                            aria-label={`Delete ${submission.course_name}`}
                            className="text-theme-text-muted touch:mobile-touch-target rounded-sm p-1.5 hover:text-red-700 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        )}
      </div>

      {/* ---------- Summary rail ----------
          A sticky column beside the form on a wide screen; below it on a
          phone, where the fixed bar carries the submit. Rendered once either
          way — the attachment and Save Draft have no second copy to keep in
          step, and no member loses them on a small screen. */}
      <aside className="card flex flex-col gap-4 p-5 xl:sticky xl:top-6">
        <Overline>This Submission</Overline>
        <div>
          <p className="text-theme-text-primary font-mono text-4xl leading-10 font-bold">
            {formatDuration(durationMinutes)}
          </p>
          <p className="text-theme-text-muted text-sm">
            {formatHours(hours)} {hours === 1 ? 'hour' : 'hours'} of training
          </p>
        </div>
        <div className="divider" />
        <Checklist rows={checklist} />
        {showAttachmentField && (
          <AttachmentField
            id="training-attachment"
            file={attachment}
            error={attachmentError || fieldErrors.attachments || ''}
            required={attachmentRequired}
            invalid={!!fieldErrors.attachments}
            onSelect={(file) => {
              edited('attachments');
              const rejection = file ? attachmentRejection(file) : null;
              setAttachmentError(rejection ?? '');
              setAttachment(rejection ? null : file);
            }}
          />
        )}
        <div className="hidden xl:block">{submitButton(submitLabel, '')}</div>
        {/* Nothing to draft once the department has the submission — from
            pending_review on, a save is an edit to something they can see. */}
        {(!isEdit || editSubmission?.status === 'draft') && (
          <button
            type="button"
            onClick={() => void save({ asDraft: true })}
            disabled={isSubmitting || isSavingDraft}
            className="btn-secondary w-full text-sm"
          >
            {isSavingDraft ? 'Saving...' : 'Save Draft'}
          </button>
        )}
        <p className="text-theme-text-muted text-xs">
          {officerReviews
            ? 'A training officer reviews this before it lands on your record. You can edit it until then.'
            : 'This goes on your training record right away, unless it could count toward a requirement. Then a training officer reviews it first.'}
        </p>
      </aside>

      {/* ---------- Sticky action bar (phone) ---------- */}
      <div className="surface-opaque border-theme-surface-border action-bar-safe fixed right-0 bottom-0 left-[var(--side-nav-width,0px)] z-30 flex items-center gap-3 border-t px-4 shadow-lg xl:hidden">
        <div className="min-w-0">
          <p className="text-theme-text-primary font-mono text-xl font-bold">{formatDuration(durationMinutes)}</p>
          <p className="text-theme-text-muted text-xs">
            {remaining === 0 ? 'Ready to submit' : `${remaining} field${remaining === 1 ? '' : 's'} left`}
          </p>
        </div>
        <div className="flex-1">
          {submitButton(isReturned ? 'Resubmit' : isFiled ? 'Update' : 'Submit', 'min-h-12')}
        </div>
      </div>
    </form>
  );
};

// ==================== Main Page ====================

const SubmitTrainingPage: React.FC = () => {
  const { confirm } = useConfirm();
  const [config, setConfig] = useState<SelfReportConfig | null>(null);
  const [categories, setCategories] = useState<TrainingCategory[]>([]);
  const [requirements, setRequirements] = useState<TrainingRequirementEnhanced[]>([]);
  const [submissions, setSubmissions] = useState<TrainingSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingSubmission, setEditingSubmission] = useState<TrainingSubmission | null>(null);
  const [canRecordCrew, setCanRecordCrew] = useState(false);
  const [formTouched, setFormTouched] = useState(false);

  // A new entry is kept in this tab's draft; changes to a stored one are not.
  useUnsavedChanges({ hasChanges: formTouched && editingSubmission !== null });

  /** Opens another entry in the form, or none, asking first if that loses typing. */
  const switchTo = async (next: TrainingSubmission | null): Promise<boolean> => {
    if (
      formTouched &&
      !(await confirm({
        title: 'Discard your changes?',
        message: 'What you entered in this form has not been saved.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
      }))
    )
      return false;
    setFormTouched(false);
    setEditingSubmission(next);
    return true;
  };

  /**
   * `silent` refreshes the lists without swapping the page for the spinner.
   * A loud refresh after a save unmounts the form — and with it the receipt
   * the member is supposed to be reading, which is how the confirmation
   * screen managed to pass its test and never appear in a browser.
   */
  const loadData = async (options: { silent?: boolean } = {}) => {
    if (!options.silent) setLoading(true);
    setLoadError(null);
    try {
      const [configData, categoriesData, submissionsData, requirementsData] = await Promise.all([
        trainingSubmissionService.getConfig(),
        trainingService.getCategories(),
        trainingSubmissionService.getMySubmissions(),
        // Suggestions enhance the free-text field but should never prevent a submission.
        trainingProgramService.getRequirementsEnhanced().catch(() => []),
      ]);
      setConfig(configData);
      setCategories(categoriesData);
      setSubmissions(submissionsData);
      setRequirements(requirementsData);
    } catch (_error) {
      // A failed background refresh must not replace a form the member is
      // still filling in — or a receipt they are still reading.
      if (options.silent) {
        toast.error('Your list of submissions could not be refreshed');
      } else {
        setLoadError('Failed to load the submission form. Try again.');
        toast.error('Failed to load the submission form');
      }
    } finally {
      if (!options.silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Offered only to members who can serve as a shift officer. A failure just
  // leaves the link hidden; it never blocks the member's own submission.
  useEffect(() => {
    trainingSubmissionService
      .getCrewRecordingContext()
      .then((context) => setCanRecordCrew(context.can_record))
      .catch(() => setCanRecordCrew(false));
  }, []);

  const handleDelete = async (submissionId: string) => {
    if (
      !(await confirm({
        title: 'Delete submission',
        message: 'Delete this training submission? This cannot be undone.',
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await trainingSubmissionService.deleteSubmission(submissionId);
      toast.success('Submission deleted');
      if (editingSubmission?.id === submissionId) setEditingSubmission(null);
      void loadData({ silent: true });
    } catch (err: unknown) {
      toast.error(getErrorDetail(err) || 'Failed to delete submission');
    }
  };

  // The officer's note is the first thing a member should see when work comes
  // back — not a gray strip buried in a history list.
  const returnedSubmissions = submissions.filter(
    (submission) => submission.status === 'revision_requested' && submission.id !== editingSubmission?.id
  );

  // Loading and failure keep the page's own header: a bare spinner in a
  // narrower column was replaced wholesale when the form arrived, and the form
  // landed ~150px below where the spinner's box had been.
  const header = (
    <TrainingPageHeader
      icon={ClipboardList}
      title="Submit External Training"
      subtitle="Report training you completed outside the department."
    />
  );

  if (loading) {
    return (
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 pb-40 sm:px-6 lg:px-8 xl:pb-8">
        {header}
        <div className="mx-auto max-w-4xl">
          <div className="flex items-center justify-center py-24">
            <div className="text-center">
              <div className="inline-block h-10 w-10 animate-spin rounded-full border-b-2 border-red-500" />
              <p className="text-theme-text-muted mt-4">Loading...</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !config) {
    return (
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 pb-40 sm:px-6 lg:px-8 xl:pb-8">
        {header}
        <div className="mx-auto flex max-w-4xl items-center justify-center py-24">
          <div className="text-center">
            <p className="mb-4 text-red-500">{loadError || 'Unable to load configuration.'}</p>
            <button
              onClick={() => {
                void loadData();
              }}
              className="btn-primary"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-page-main className="mx-auto max-w-7xl px-4 py-8 pb-40 sm:px-6 lg:px-8 xl:pb-8">
      {header}
      {/* The form keeps its reading width under the full-width strip. */}
      <div className="mx-auto max-w-4xl">
        {canRecordCrew && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3">
            <p className="text-sm text-blue-800 dark:text-blue-300">
              Ran a drill on shift? Record it once for everyone who was there.
            </p>
            <Link to="/training/record-crew" className="btn-secondary touch:min-h-11 flex items-center gap-1.5 text-sm">
              <Users className="h-4 w-4" />
              <span>Record crew training</span>
            </Link>
          </div>
        )}

        {returnedSubmissions.map((returned) => (
          <RevisionNotice
            key={returned.id}
            submission={returned}
            onFix={() => {
              void switchTo(returned).then((opened) => {
                if (opened) window.scrollTo({ top: 0, behavior: 'smooth' });
              });
            }}
            onWithdraw={() => {
              void handleDelete(returned.id);
            }}
          />
        ))}

        <SubmissionForm
          config={config}
          categories={categories}
          requirements={requirements}
          submissions={submissions}
          onSaved={(continueEditing) => {
            setEditingSubmission(continueEditing ?? null);
            void loadData({ silent: true });
          }}
          onEdit={(submission) => void switchTo(submission)}
          onDelete={(submissionId) => {
            void handleDelete(submissionId);
          }}
          editSubmission={editingSubmission}
          onCancelEdit={() => void switchTo(null)}
          onTouchedChange={setFormTouched}
        />
      </div>
    </div>
  );
};

export default SubmitTrainingPage;
