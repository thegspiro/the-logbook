/**
 * Interview Page
 *
 * Full-page view for conducting interviews with prospective members.
 * Displays applicant information, pipeline progress, and allows
 * interviewers to submit notes, comments, and recommendations.
 * Multiple interviewers can contribute at different stages.
 */

import React, { useState, useEffect, useCallback, useId } from 'react';
import { useParams, useNavigate } from 'react-router';
import {
  ArrowLeft,
  User,
  Mail,
  Phone,
  Calendar,
  MapPin,
  FileText,
  MessageSquare,
  CheckCircle,
  Circle,
  Clock,
  Loader2,
  Save,
  Pencil,
  Trash2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useProspectiveMembersStore } from '../store/prospectiveMembersStore';
import { useAuthStore } from '../../../stores/authStore';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate, formatDateTime } from '../../../utils/dateFormatting';
import { getInitials } from '../utils';
import FollowUpAnswersPanel from '../components/FollowUpAnswersPanel';
import { InterviewRequirementPanel } from '../components/InterviewRequirementPanel';
import { applicantService } from '../services/api';
import { blankToNull } from '../../../utils/formValues';
import type { Interview, InterviewRecommendation, StageHistoryEntry } from '../types';
import { getErrorMessage } from '../../../utils/errorHandling';
import { INTERVIEW_RECOMMENDATION_LABELS, INTERVIEW_RECOMMENDATION_COLORS, StepProgressStatus } from '../types';

import { useConfirm } from '../../../contexts/ConfirmContext';
// ---------------------------------------------------------------------------
// Shared Tailwind class constants
// ---------------------------------------------------------------------------

const inputClass = 'form-input';

const labelClass = 'form-label';

const selectClass = 'form-input';

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface ApplicantInfoSectionProps {
  applicant: NonNullable<ReturnType<typeof useProspectiveMembersStore.getState>['currentApplicant']>;
  timezone: string;
}

const ApplicantInfoSection: React.FC<ApplicantInfoSectionProps> = ({ applicant, timezone }) => {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="card">
      <button
        type="button"
        className="flex w-full items-center justify-between px-4 py-3"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          <User className="text-theme-text-secondary h-4 w-4" />
          <h3 className="text-theme-text-primary text-sm font-semibold">Applicant Information</h3>
        </div>
        {expanded ? (
          <ChevronUp className="text-theme-text-muted h-4 w-4" />
        ) : (
          <ChevronDown className="text-theme-text-muted h-4 w-4" />
        )}
      </button>

      {expanded && (
        <div className="border-theme-surface-border border-t px-4 pt-3 pb-4">
          {/* Avatar and name */}
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-lg font-semibold text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
              {getInitials(applicant.first_name, applicant.last_name)}
            </div>
            <div>
              <p className="text-theme-text-primary text-lg font-semibold">
                {applicant.first_name} {applicant.last_name}
              </p>
              <p className="text-theme-text-secondary text-sm">Applied {formatDate(applicant.created_at, timezone)}</p>
            </div>
          </div>

          {/* Contact details */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* min-w-0 + break-all: a flex child will not shrink below its
                content, so an email longer than half the card ran straight
                through the phone number in the next grid column. */}
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <Mail className="text-theme-text-muted h-4 w-4 shrink-0" />
              <span className="text-theme-text-primary break-all">{applicant.email}</span>
            </div>
            {applicant.phone && (
              <div className="flex items-center gap-2 text-sm">
                <Phone className="text-theme-text-muted h-4 w-4" />
                <span className="text-theme-text-primary">{applicant.phone}</span>
              </div>
            )}
            {applicant.date_of_birth && (
              <div className="flex items-center gap-2 text-sm">
                <Calendar className="text-theme-text-muted h-4 w-4" />
                <span className="text-theme-text-primary">DOB: {formatDate(applicant.date_of_birth, timezone)}</span>
              </div>
            )}
            {applicant.address && (
              <div className="flex items-center gap-2 text-sm">
                <MapPin className="text-theme-text-muted h-4 w-4" />
                <span className="text-theme-text-primary">
                  {[
                    applicant.address.street,
                    applicant.address.city,
                    applicant.address.state,
                    applicant.address.zip_code,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </div>
            )}
          </div>

          {/* Notes */}
          {applicant.notes && (
            <div className="bg-theme-surface-secondary mt-3 rounded-md p-3">
              <p className="text-theme-text-secondary text-xs font-medium">Applicant Notes</p>
              <p className="text-theme-text-primary mt-1 text-sm whitespace-pre-wrap">{applicant.notes}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Pipeline Progress Section
// ---------------------------------------------------------------------------

interface PipelineProgressSectionProps {
  applicant: NonNullable<ReturnType<typeof useProspectiveMembersStore.getState>['currentApplicant']>;
  timezone: string;
}

const PipelineProgressSection: React.FC<PipelineProgressSectionProps> = ({ applicant, timezone }) => {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="card">
      <button
        type="button"
        className="flex w-full items-center justify-between px-4 py-3"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          <ClipboardList className="text-theme-text-secondary h-4 w-4" />
          <h3 className="text-theme-text-primary text-sm font-semibold">Pipeline Progress</h3>
        </div>
        {expanded ? (
          <ChevronUp className="text-theme-text-muted h-4 w-4" />
        ) : (
          <ChevronDown className="text-theme-text-muted h-4 w-4" />
        )}
      </button>

      {expanded && (
        <div className="border-theme-surface-border border-t px-4 pt-3 pb-4">
          {applicant.pipeline_name && (
            <p className="text-theme-text-secondary mb-2 text-xs">
              Pipeline: <span className="font-medium">{applicant.pipeline_name}</span>
            </p>
          )}

          {applicant.current_stage_name && (
            <div className="mb-3 rounded-md bg-blue-50 p-2 dark:bg-blue-900/20">
              <p className="text-xs font-medium text-blue-700 dark:text-blue-300">Current Stage</p>
              <p className="text-sm font-semibold text-blue-800 dark:text-blue-200">{applicant.current_stage_name}</p>
            </div>
          )}

          {/* Stage history timeline */}
          <div className="space-y-2">
            {applicant.stage_history.map((entry: StageHistoryEntry) => {
              // The record's own status, not the presence of a stamp: a
              // `completed_at` can outlive the completion it recorded, and
              // this panel was ticking the applicant's *current* stage as
              // finished directly under a heading naming it as current.
              const isCompleted = entry.status === StepProgressStatus.COMPLETED;
              const isCurrent = entry.stage_id === applicant.current_stage_id;

              return (
                <div key={entry.id} className="flex items-start gap-2">
                  {isCompleted ? (
                    <CheckCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-green-500" />
                  ) : isCurrent ? (
                    <Clock className="mt-0.5 h-4 w-4 flex-shrink-0 text-blue-500" />
                  ) : (
                    <Circle className="text-theme-text-muted mt-0.5 h-4 w-4 flex-shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm ${
                        isCurrent ? 'font-semibold text-blue-700 dark:text-blue-300' : 'text-theme-text-primary'
                      }`}
                    >
                      {entry.stage_name}
                    </p>
                    {isCompleted && entry.completed_at && (
                      <p className="text-theme-text-muted text-xs">
                        Completed {formatDateTime(entry.completed_at, timezone)}
                        {entry.completed_by_name ? ` by ${entry.completed_by_name}` : ''}
                      </p>
                    )}
                    {entry.notes && <p className="text-theme-text-secondary mt-0.5 text-xs italic">{entry.notes}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Interview Form
// ---------------------------------------------------------------------------

interface InterviewFormProps {
  applicantId: string;
  existingInterview?: Interview | undefined;
  /** The caller's most senior position, offered as the title for a new interview. */
  defaultTitle?: string | undefined;
  onSaved: () => void;
  onCancel?: (() => void) | undefined;
}

const InterviewForm: React.FC<InterviewFormProps> = ({
  applicantId,
  existingInterview,
  defaultTitle,
  onSaved,
  onCancel,
}) => {
  const { createInterview, updateInterview } = useProspectiveMembersStore();
  const [isSaving, setIsSaving] = useState(false);

  const [notes, setNotes] = useState(existingInterview?.notes ?? '');
  const [recommendation, setRecommendation] = useState<InterviewRecommendation | ''>(
    existingInterview?.recommendation ?? ''
  );
  const [recommendationNotes, setRecommendationNotes] = useState(existingInterview?.recommendation_notes ?? '');
  const interviewerRoleId = useId();
  const notesId = useId();
  const recommendationId = useId();
  const recommendationNotesId = useId();
  const [interviewerRole, setInterviewerRole] = useState(existingInterview?.interviewer_role ?? defaultTitle ?? '');

  const isEditing = !!existingInterview;

  // The suggestion can arrive after the form opens. It fills an empty box
  // only, so it never overwrites what the interviewer has typed, and an edit
  // keeps the title the interview was signed with.
  useEffect(() => {
    if (!isEditing && defaultTitle) setInterviewerRole((current) => current || defaultTitle);
  }, [defaultTitle, isEditing]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setIsSaving(true);

      try {
        if (isEditing) {
          // Update path: every field the form owns, blanks as an explicit
          // null. Omitting a key tells the backend "leave it alone", so an
          // emptied note used to come back after "Interview updated".
          await updateInterview(existingInterview.id, {
            notes: blankToNull(notes),
            recommendation: recommendation || null,
            recommendation_notes: blankToNull(recommendationNotes),
            interviewer_role: blankToNull(interviewerRole),
          });
          toast.success('Interview updated');
        } else {
          await createInterview(applicantId, {
            notes: notes || undefined,
            recommendation: recommendation || undefined,
            recommendation_notes: recommendationNotes || undefined,
            interviewer_role: interviewerRole || undefined,
          });
          toast.success('Interview submitted');
          // Reset form after creating
          setNotes('');
          setRecommendation('');
          setRecommendationNotes('');
          setInterviewerRole(defaultTitle ?? '');
        }
        onSaved();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, isEditing ? 'Failed to update interview' : 'Failed to submit interview'));
      } finally {
        setIsSaving(false);
      }
    },
    [
      notes,
      recommendation,
      recommendationNotes,
      interviewerRole,
      isEditing,
      existingInterview,
      defaultTitle,
      applicantId,
      createInterview,
      updateInterview,
      onSaved,
    ]
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {/* Interviewer role */}
      <div>
        <label htmlFor={interviewerRoleId} className={labelClass}>
          Your Role / Title
        </label>
        <input
          id={interviewerRoleId}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          type="text"
          className={inputClass}
          placeholder="e.g., Membership Coordinator, Chief, President"
          value={interviewerRole}
          onChange={(e) => setInterviewerRole(e.target.value)}
        />
      </div>

      {/* Interview notes */}
      <div>
        <label htmlFor={notesId} className={labelClass}>
          Interview Notes & Comments
        </label>
        <textarea
          id={notesId}
          className={`${inputClass} min-h-[120px]`}
          placeholder="Record your observations, questions asked, and the applicant's responses..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={6}
        />
      </div>

      {/* Recommendation */}
      <div>
        <label htmlFor={recommendationId} className={labelClass}>
          Recommendation
        </label>
        <select
          id={recommendationId}
          className={selectClass}
          value={recommendation}
          onChange={(e) => setRecommendation(e.target.value as InterviewRecommendation | '')}
        >
          <option value="">Select a recommendation...</option>
          {Object.entries(INTERVIEW_RECOMMENDATION_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Recommendation notes */}
      {recommendation && (
        <div>
          <label htmlFor={recommendationNotesId} className={labelClass}>
            Recommendation Details
          </label>
          <textarea
            id={recommendationNotesId}
            className={`${inputClass} min-h-[80px]`}
            placeholder="Provide additional context for your recommendation..."
            value={recommendationNotes}
            onChange={(e) => setRecommendationNotes(e.target.value)}
            rows={3}
          />
        </div>
      )}

      {/* Submit / Cancel */}
      <div className="flex items-center gap-2 pt-2">
        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:opacity-50"
        >
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {isEditing ? 'Update Interview' : 'Submit Interview'}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-theme-text-secondary hover:bg-theme-surface-secondary rounded-lg px-4 py-2 text-sm font-medium"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
};

// ---------------------------------------------------------------------------
// Interview Card
// ---------------------------------------------------------------------------

interface InterviewCardProps {
  interview: Interview;
  applicantId: string;
  isOwn: boolean;
  timezone: string;
  onRefresh: () => void;
}

const InterviewCard: React.FC<InterviewCardProps> = ({ interview, applicantId, isOwn, timezone, onRefresh }) => {
  const { confirm } = useConfirm();
  const { deleteInterview } = useProspectiveMembersStore();
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = useCallback(async () => {
    if (
      !(await confirm({
        title: 'Delete interview',
        message: 'The interview and its notes and recommendation are removed for good.',
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setIsDeleting(true);
    try {
      await deleteInterview(interview.id);
      toast.success('Interview deleted');
      onRefresh();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete interview'));
    } finally {
      setIsDeleting(false);
    }
  }, [confirm, deleteInterview, interview.id, onRefresh]);

  if (isEditing) {
    return (
      <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 dark:border-blue-800 dark:bg-blue-900/10">
        <h4 className="text-theme-text-primary mb-3 text-sm font-semibold">Edit Interview</h4>
        <InterviewForm
          applicantId={applicantId}
          existingInterview={interview}
          onSaved={() => {
            setIsEditing(false);
            onRefresh();
          }}
          onCancel={() => setIsEditing(false)}
        />
      </div>
    );
  }

  return (
    <div className="card p-4">
      {/* Header */}
      <div className="mb-3 flex items-start justify-between">
        <div className="flex items-center gap-2">
          <div className="bg-theme-surface-secondary text-theme-text-secondary flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium">
            <User className="h-4 w-4" />
          </div>
          <div>
            <p className="text-theme-text-primary text-sm font-semibold">
              {interview.interviewer_name ?? 'Unknown Interviewer'}
            </p>
            {interview.interviewer_role && (
              <p className="text-theme-text-secondary text-xs">{interview.interviewer_role}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <p className="text-theme-text-muted text-xs">
            {formatDateTime(interview.interview_date ?? interview.created_at, timezone)}
          </p>
          {isOwn && (
            <>
              <button
                aria-label="Edit interview"
                type="button"
                onClick={() => setIsEditing(true)}
                className="text-theme-text-muted hover:bg-theme-surface-secondary hover:text-theme-text-secondary ml-2 rounded p-1"
                title="Edit interview"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                aria-label="Delete interview"
                type="button"
                onClick={() => void handleDelete()}
                disabled={isDeleting}
                className="text-theme-text-muted rounded p-1 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                title="Delete interview"
              >
                {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Recommendation badge */}
      {interview.recommendation && (
        <div className="mb-3">
          <span
            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
              INTERVIEW_RECOMMENDATION_COLORS[interview.recommendation] ?? ''
            }`}
          >
            {INTERVIEW_RECOMMENDATION_LABELS[interview.recommendation] ?? interview.recommendation}
          </span>
        </div>
      )}

      {/* Notes */}
      {interview.notes && (
        <div className="mb-3">
          <p className="text-theme-text-secondary mb-1 text-xs font-medium">Notes</p>
          <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{interview.notes}</p>
        </div>
      )}

      {/* Recommendation details */}
      {interview.recommendation_notes && (
        <div className="bg-theme-surface-secondary rounded-md p-3">
          <p className="text-theme-text-secondary mb-1 text-xs font-medium">Recommendation Details</p>
          <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{interview.recommendation_notes}</p>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Main InterviewPage
// ---------------------------------------------------------------------------

export const InterviewPage: React.FC = () => {
  const { applicantId } = useParams<{ applicantId: string }>();
  const navigate = useNavigate();
  const timezone = useTimezone();
  const currentUser = useAuthStore((s) => s.user);
  // The pipeline route takes prospective_members.manage. An interviewer or
  // case manager reaches this page from My Applicants holding none of it, so
  // the arrow takes them back there rather than to a page that refuses them.
  const canOpenPipeline = useAuthStore((s) => s.checkPermission('prospective_members.manage'));

  const {
    currentApplicant: storedApplicant,
    isLoadingApplicant,
    interviews,
    isLoadingInterviews,
    fetchApplicant,
    refreshApplicant,
    fetchInterviews,
    error,
  } = useProspectiveMembersStore();

  // Only the applicant this page was opened for. The store holds whichever was
  // loaded last, so coming from another applicant's page — or after this
  // one's fetch failed — it is someone else, and the interview form would post
  // to their id (MP2-12).
  const currentApplicant =
    storedApplicant && (!applicantId || storedApplicant.id === applicantId) ? storedApplicant : null;

  const [showForm, setShowForm] = useState(false);

  // Whether the caller may log an interview for this applicant: a manager, or
  // anyone assigned to them. An interviewer reaches this page through their
  // assignment, so the backend says, per applicant, rather than a permission.
  const [canInterview, setCanInterview] = useState(false);
  const [interviewerTitle, setInterviewerTitle] = useState<string | undefined>(undefined);
  // Bumped whenever the interviews change, so the requirement panel re-reads
  // where the stage stands.
  const [requirementKey, setRequirementKey] = useState(0);
  const shownApplicantId = currentApplicant?.id;
  useEffect(() => {
    setCanInterview(false);
    if (!shownApplicantId) return undefined;
    let cancelled = false;
    applicantService
      .getMyAccess(shownApplicantId)
      .then((access) => {
        if (cancelled) return;
        setCanInterview(access.can_log_interview);
        setInterviewerTitle(access.interviewer_title || undefined);
      })
      .catch(() => {
        if (!cancelled) setCanInterview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shownApplicantId]);

  // Load applicant and interviews on mount
  useEffect(() => {
    if (!applicantId) return;
    void fetchApplicant(applicantId, { openDrawer: false });
    void fetchInterviews(applicantId);
  }, [applicantId, fetchApplicant, fetchInterviews]);

  const handleRefresh = useCallback(() => {
    setRequirementKey((key) => key + 1);
    if (!applicantId) return;
    void fetchInterviews(applicantId);
    // An interview can complete the stage, which moves the applicant on.
    void refreshApplicant(applicantId);
  }, [applicantId, fetchInterviews, refreshApplicant]);

  if (!isLoadingApplicant && !currentApplicant && error) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400"
        >
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      </div>
    );
  }

  // Loading state
  if (isLoadingApplicant || !currentApplicant) {
    return (
      <div className="flex h-64 items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
      </div>
    );
  }

  // Summary of recommendations
  const recommendationSummary = interviews.reduce<Record<string, number>>((acc, interview) => {
    if (interview.recommendation) {
      acc[interview.recommendation] = (acc[interview.recommendation] ?? 0) + 1;
    }
    return acc;
  }, {});

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      {/* Header */}
      <div className="page-header mb-6 gap-3 sm:items-center">
        <div className="page-header-title flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              void navigate(canOpenPipeline ? '/prospective-members' : '/prospective-members/my-applicants')
            }
            aria-label={canOpenPipeline ? 'Back to prospective members' : 'Back to My Applicants'}
            className="text-theme-text-secondary hover:bg-theme-surface-secondary rounded-lg p-2"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-theme-text-primary text-xl font-bold">
              Interview: {currentApplicant.first_name} {currentApplicant.last_name}
            </h1>
            <p className="text-theme-text-secondary text-sm">
              Review applicant information and submit interview feedback
            </p>
          </div>
        </div>

        {canInterview && (
          <button
            type="button"
            onClick={() => setShowForm(!showForm)}
            className="inline-flex shrink-0 items-center gap-2 self-start rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 sm:self-auto"
          >
            <MessageSquare className="h-4 w-4" />
            {showForm ? 'Hide Form' : 'New Interview'}
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-400">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left column: Applicant info + pipeline progress */}
        <div className="space-y-4 lg:col-span-1">
          <ApplicantInfoSection applicant={currentApplicant} timezone={timezone} />
          <PipelineProgressSection applicant={currentApplicant} timezone={timezone} />
          <InterviewRequirementPanel applicantId={currentApplicant.id} refreshKey={requirementKey} />
          <FollowUpAnswersPanel applicantId={currentApplicant.id} timezone={timezone} />

          {/* Recommendation summary */}
          {Object.keys(recommendationSummary).length > 0 && (
            <div className="card p-4">
              <h3 className="text-theme-text-primary mb-3 flex items-center gap-2 text-sm font-semibold">
                <FileText className="text-theme-text-secondary h-4 w-4" />
                Recommendation Summary
              </h3>
              <div className="space-y-2">
                {Object.entries(recommendationSummary).map(([rec, count]) => (
                  <div key={rec} className="flex items-center justify-between">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                        INTERVIEW_RECOMMENDATION_COLORS[rec as InterviewRecommendation] ?? ''
                      }`}
                    >
                      {INTERVIEW_RECOMMENDATION_LABELS[rec as InterviewRecommendation] ?? rec}
                    </span>
                    <span className="text-theme-text-primary text-sm font-semibold">{count}</span>
                  </div>
                ))}
                <div className="border-theme-surface-border mt-2 border-t pt-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-theme-text-secondary">Total Interviews</span>
                    <span className="text-theme-text-primary font-semibold">{interviews.length}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right column: Interview form + existing interviews */}
        <div className="space-y-4 lg:col-span-2">
          {/* New interview form */}
          {showForm && canInterview && (
            <div className="card border-blue-200 p-4 dark:border-blue-800">
              <h3 className="text-theme-text-primary mb-4 flex items-center gap-2 text-sm font-semibold">
                <MessageSquare className="h-4 w-4 text-blue-600" />
                Submit Interview Feedback
              </h3>
              <InterviewForm
                applicantId={currentApplicant.id}
                defaultTitle={interviewerTitle}
                onSaved={() => {
                  handleRefresh();
                  setShowForm(false);
                }}
                onCancel={() => setShowForm(false)}
              />
            </div>
          )}

          {/* Existing interviews */}
          <div>
            <h3 className="text-theme-text-primary mb-3 flex items-center gap-2 text-sm font-semibold">
              <ClipboardList className="text-theme-text-secondary h-4 w-4" />
              Interview Records ({interviews.length})
            </h3>

            {isLoadingInterviews ? (
              <div className="flex h-32 items-center justify-center" role="status" aria-live="polite">
                <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
              </div>
            ) : interviews.length === 0 ? (
              <div className="border-theme-surface-border flex flex-col items-center justify-center rounded-lg border border-dashed py-12">
                <MessageSquare className="text-theme-text-muted mb-2 h-8 w-8" />
                <p className="text-theme-text-secondary text-sm">No interviews recorded yet</p>
                {canInterview && (
                  <button
                    type="button"
                    onClick={() => setShowForm(true)}
                    className="mt-2 text-sm font-medium text-blue-600 hover:text-blue-700"
                  >
                    Submit the first interview
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {interviews.map((interview) => (
                  <InterviewCard
                    key={interview.id}
                    interview={interview}
                    applicantId={currentApplicant.id}
                    isOwn={currentUser?.id === interview.interviewer_id}
                    timezone={timezone}
                    onRefresh={handleRefresh}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default InterviewPage;
