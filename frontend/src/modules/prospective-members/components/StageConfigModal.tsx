/**
 * Stage Configuration Modal
 *
 * Modal for configuring a pipeline stage's type and requirements.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useDialog } from '../../../hooks/useDialog';
import { DialogPortal } from '../../../components/DialogPortal';
import {
  X,
  FileText,
  Upload,
  Vote,
  CheckCircle,
  Plus,
  Trash2,
  Clock,
  Bell,
  CalendarCheck,
  Globe,
  Loader2,
  Mail,
  UserCheck,
  ClipboardList,
  MessageSquare,
  Users,
  Stethoscope,
  ClipboardPen,
} from 'lucide-react';
import { StageType as StageTypeConst, VictoryCondition, VotingMethod } from '../../../constants/enums';
import type {
  PipelineStage,
  PipelineStageCreate,
  StageType,
  FormStageConfig,
  DocumentStageConfig,
  ElectionStageConfig,
  ManualApprovalConfig,
  MeetingStageConfig,
  MeetingType,
  StatusPageToggleConfig,
  AutomatedEmailStageConfig,
  ReferenceCheckConfig,
  ChecklistConfig,
  ChecklistItemConfig,
  InterviewRequirementConfig,
  MultiApprovalConfig,
  MedicalScreeningStageConfig,
  FollowUpFormStageConfig,
  StageConfig,
} from '../types';
import { DEFAULT_EMAIL_SECTION_ORDER, DEFAULT_ELECTION_PACKAGE_FIELDS, defaultStageConfig } from '../types';
import { formsService } from '@/services/formsServices';
import type { FormDef } from '@/services/formTypes';
import { pipelineService } from '../services/api';
import type { FormPipelineValidation } from '../types';
import { eventService } from '@/services/eventServices';
import type { EventListItem } from '@/types/event';
import { getEventTypeLabel } from '@/utils/eventHelpers';
import { formatDateTime } from '@/utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { useConnectedIntegrations } from '../../../hooks/useConnectedIntegrations';
import FormSubmissionConfig from './stage-config/FormSubmissionConfig';
import ElectionVoteConfig from './stage-config/ElectionVoteConfig';
import MeetingConfig from './stage-config/MeetingConfig';
import AutomatedEmailConfig from './stage-config/AutomatedEmailConfig';
import ReferenceCheckStageConfig from './stage-config/ReferenceCheckConfig';
import FollowUpFormConfig from './stage-config/FollowUpFormConfig';
import InterviewerPositionsConfig from './stage-config/InterviewerPositionsConfig';

/** The server files a document under this name, and refuses a longer one. */
const DOCUMENT_NAME_MAX_LENGTH = 100;

interface StageConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Resolves true once the stage is saved; false keeps the dialog open. */
  onSave: (stage: PipelineStageCreate) => Promise<boolean>;
  editingStage?: PipelineStage | null;
}

const STAGE_TYPE_OPTIONS: { value: StageType; label: string; icon: React.ElementType; description: string }[] = [
  {
    value: 'form_submission',
    label: 'Form Submission',
    icon: FileText,
    description: 'Require a form to be filled out before advancing.',
  },
  {
    value: 'document_upload',
    label: 'Document Upload',
    icon: Upload,
    description: 'Require document uploads (ID, background check, etc.).',
  },
  {
    value: 'meeting',
    label: 'Meeting',
    icon: CalendarCheck,
    description: 'Require attendance at or scheduling of a meeting.',
  },
  {
    value: 'election_vote',
    label: 'Election / Vote',
    icon: Vote,
    description: 'Require a membership vote via the Elections module.',
  },
  {
    value: 'manual_approval',
    label: 'Manual Approval',
    icon: CheckCircle,
    description: 'A pipeline manager approves the applicant before they advance.',
  },
  {
    value: 'status_page_toggle',
    label: 'Enable Status Page',
    icon: Globe,
    description: 'Activate the public status page for the prospect at this stage.',
  },
  {
    value: 'automated_email',
    label: 'Automated Email',
    icon: Mail,
    description: 'Send an automated email to the prospect at this stage.',
  },
  {
    value: 'reference_check',
    label: 'Reference Check',
    icon: UserCheck,
    description: 'Collect and verify personal or professional references.',
  },
  {
    value: 'checklist',
    label: 'Checklist',
    icon: ClipboardList,
    description: 'Multi-item checklist (orientation, gear issue, etc.).',
  },
  {
    value: 'interview_requirement',
    label: 'Interview Requirement',
    icon: MessageSquare,
    description: 'Require a set number of interviews before advancing.',
  },
  {
    value: 'multi_approval',
    label: 'Multi-Signer Approval',
    icon: Users,
    description: 'Require multiple designated roles to all sign off.',
  },
  {
    value: 'medical_screening',
    label: 'Medical Screening',
    icon: Stethoscope,
    description: 'Require physical exam or medical clearance before advancing.',
  },
  {
    value: 'follow_up_form',
    label: 'Follow-up Form',
    icon: ClipboardPen,
    description: 'Email the applicant a form, pre-filled with what is on file, to confirm and add to.',
  },
];

// Stage presets for quick configuration
interface StagePreset {
  label: string;
  name: string;
  description: string;
  stageType: StageType;
  config: () => StageConfig;
}

const STAGE_PRESETS: StagePreset[] = [
  {
    label: 'Application Form',
    name: 'Application Form',
    description: 'Collect basic applicant information via a form.',
    stageType: 'form_submission',
    config: () => ({ form_id: '', form_name: '' }),
  },
  {
    label: 'Background Check Docs',
    name: 'Background Check Documents',
    description: 'Require background check and ID documents.',
    stageType: 'document_upload',
    config: () => ({ required_document_types: ['Background Check', 'Photo ID'], allow_multiple: true }),
  },
  {
    label: 'Chief Interview',
    name: 'Meeting with Chief',
    description: 'Schedule a one-on-one meeting with the chief.',
    stageType: 'meeting',
    config: () => ({
      meeting_type: 'chief_meeting' as MeetingType,
      meeting_description: 'Interview with the chief to discuss expectations and commitment.',
    }),
  },
  {
    label: 'President Interview',
    name: 'Meeting with President',
    description: 'Schedule a one-on-one meeting with the department president.',
    stageType: 'meeting',
    config: () => ({
      meeting_type: 'president_meeting' as MeetingType,
      meeting_description: 'Interview with the department president to discuss membership and responsibilities.',
    }),
  },
  {
    label: 'Membership Vote',
    name: 'Membership Election',
    description: 'Hold a membership vote for the applicant.',
    stageType: 'election_vote',
    config: () => ({
      voting_method: VotingMethod.SIMPLE_MAJORITY,
      victory_condition: 'majority' as const,
      eligible_voter_roles: ['member'],
      anonymous_voting: true,
      // Presets only ever populate a brand-new stage (hidden while editing,
      // see the `!editingStage` guard around this list) — so unlike the
      // type's bare defaultStageConfig, it's safe to start this with the
      // same field selection ElectionVoteConfig displays as checked, rather
      // than leaving package_fields absent (which the backend reads as
      // "capture everything").
      package_fields: { ...DEFAULT_ELECTION_PACKAGE_FIELDS },
    }),
  },
  {
    label: 'Welcome Email',
    name: 'Send Welcome Email',
    description: 'Send welcome information to the accepted member.',
    stageType: 'automated_email',
    config: () => ({
      email_subject: 'Welcome to the Department!',
      include_welcome: true,
      welcome_message: 'Congratulations! We are pleased to welcome you.',
      include_faq_link: true,
      faq_url: '',
      include_next_meeting: true,
      next_meeting_details: '',
      include_status_tracker: false,
      custom_sections: [],
      section_order: [...DEFAULT_EMAIL_SECTION_ORDER],
    }),
  },
  {
    label: 'Coordinator Approval',
    name: 'Coordinator Approval',
    description: 'Membership coordinator reviews and approves.',
    stageType: 'manual_approval',
    config: () => ({ approver_roles: ['membership_coordinator'], require_notes: true }),
  },
  {
    label: 'Reference Check',
    name: 'Reference Check',
    description: 'Collect and verify three personal/professional references.',
    stageType: 'reference_check',
    config: () => ({
      required_count: 3,
      reference_types: ['Professional', 'Personal'],
      require_all_before_advance: true,
    }),
  },
  {
    label: 'New Member Orientation',
    name: 'New Member Orientation',
    description: 'Complete all orientation checklist items.',
    stageType: 'checklist',
    config: () => ({
      items: [
        { label: 'Station tour completed' },
        { label: 'PPE fitted and issued' },
        { label: 'Radio and pager issued' },
        { label: 'Keys and access cards issued' },
        { label: 'Policy manual reviewed and signed' },
      ] as ChecklistItemConfig[],
      require_all: true,
    }),
  },
  {
    label: 'Interview Panel',
    name: 'Interview Panel',
    description: 'Require interviews by two different members, each recommending the applicant.',
    stageType: 'interview_requirement',
    config: () => ({
      required_count: 2,
      required_recommendation: 'recommend' as const,
    }),
  },
  {
    label: 'Officer Sign-Off',
    name: 'Officer Sign-Off',
    description: 'Require Chief and President to both approve.',
    stageType: 'multi_approval',
    config: () => ({
      required_approvers: ['chief', 'president'],
      require_notes: true,
      approval_order: 'any' as const,
    }),
  },
  {
    label: 'Physical Exam',
    name: 'Physical / Medical Exam',
    description: 'Require a physical exam and medical clearance.',
    stageType: 'medical_screening',
    config: () => ({
      required_screenings: ['physical_exam', 'medical_clearance'],
      require_all_passed: true,
    }),
  },
];

export const StageConfigModal: React.FC<StageConfigModalProps> = ({ isOpen, onClose, onSave, editingStage }) => {
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: isOpen, onClose });

  const tz = useTimezone();
  const { isConnected: isIntegrationConnected, loading: integrationsLoading } = useConnectedIntegrations();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [stageType, setStageType] = useState<StageType>('manual_approval');
  const [config, setConfig] = useState<StageConfig>(defaultStageConfig(StageTypeConst.MANUAL_APPROVAL));
  const [isRequired, setIsRequired] = useState(true);
  const [notifyProspect, setNotifyProspect] = useState(false);
  const [publicVisible, setPublicVisible] = useState(true);
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [hasTimeoutOverride, setHasTimeoutOverride] = useState(false);
  const [timeoutOverrideDays, setTimeoutOverrideDays] = useState<number>(180);
  const [emailTemplateId, setEmailTemplateId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [availableForms, setAvailableForms] = useState<FormDef[]>([]);
  const [formsLoading, setFormsLoading] = useState(false);
  const [formsError, setFormsError] = useState<string | null>(null);
  const [formValidation, setFormValidation] = useState<FormPipelineValidation | null>(null);
  const [formValidationLoading, setFormValidationLoading] = useState(false);
  const [upcomingEvents, setUpcomingEvents] = useState<EventListItem[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [customCategories, setCustomCategories] = useState<string[]>([]);

  // Each form pick, and each stage opened, starts a field check, and the
  // answers can arrive out of order. Only the latest request's answer is
  // shown; an earlier form's would otherwise replace it.
  const formCheckRequest = useRef(0);
  const checkForm = useCallback((formId: string) => {
    const request = ++formCheckRequest.current;
    setFormValidation(null);
    if (!formId) {
      setFormValidationLoading(false);
      return;
    }
    setFormValidationLoading(true);
    void pipelineService.validateFormForPipeline(formId).then(
      (result) => {
        if (formCheckRequest.current !== request) return;
        setFormValidation(result);
        setFormValidationLoading(false);
      },
      () => {
        if (formCheckRequest.current !== request) return;
        setFormValidationLoading(false);
      }
    );
  }, []);

  // One save per open — see handleSave. A ref rather than state because the
  // guard has to hold within the click that sets it, before any re-render.
  const submittedRef = useRef(false);
  useEffect(() => {
    if (isOpen) submittedRef.current = false;
  }, [isOpen]);

  // Fetch published forms when the modal opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const fetchForms = async () => {
      setFormsLoading(true);
      setFormsError(null);
      try {
        const response = await formsService.getForms({ status: 'published', limit: 200 });
        if (!cancelled) {
          setAvailableForms(response.forms);
        }
      } catch {
        if (!cancelled) {
          setFormsError('Failed to load forms');
        }
      } finally {
        if (!cancelled) {
          setFormsLoading(false);
        }
      }
    };
    void fetchForms();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Fetch upcoming events when the modal opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const fetchEvents = async () => {
      setEventsLoading(true);
      try {
        const [events, typesWithCategories] = await Promise.all([
          eventService.getEvents({
            end_after: new Date().toISOString(),
            include_cancelled: false,
            limit: 100,
          }),
          eventService.getVisibleEventTypesWithCategories(),
        ]);
        if (!cancelled) {
          // Sort by start_datetime ascending (soonest first)
          const sorted = [...events].sort(
            (a, b) => new Date(a.start_datetime).getTime() - new Date(b.start_datetime).getTime()
          );
          setUpcomingEvents(sorted);
          // Merge org-defined categories + categories found on actual events
          const orgCategories = typesWithCategories.custom_event_categories?.map((c) => c.label) ?? [];
          const eventCategories = sorted.map((e) => e.custom_category).filter((c): c is string => !!c);
          const allCategories = [...new Set([...orgCategories, ...eventCategories])].sort();
          setCustomCategories(allCategories);
        }
      } catch {
        // Non-critical — events dropdown will simply be empty
        if (!cancelled) setUpcomingEvents([]);
      } finally {
        if (!cancelled) setEventsLoading(false);
      }
    };
    void fetchEvents();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    checkForm('');
    if (editingStage) {
      setName(editingStage.name);
      setDescription(editingStage.description ?? '');
      setStageType(editingStage.stage_type);
      // Merged over the type's defaults, not taken as-is: a stage stored before
      // its editor grew a field — or seeded by a template that wrote no config
      // at all — arrives without the arrays this form maps over, and rendering
      // one straight took the page down rather than opening the stage.
      setConfig({ ...defaultStageConfig(editingStage.stage_type), ...editingStage.config });
      setIsRequired(editingStage.is_required);
      setNotifyProspect(editingStage.notify_prospect_on_completion ?? false);
      setPublicVisible(editingStage.public_visible ?? true);
      if (editingStage.inactivity_timeout_days != null) {
        setHasTimeoutOverride(true);
        setTimeoutOverrideDays(editingStage.inactivity_timeout_days);
      } else {
        setHasTimeoutOverride(false);
        setTimeoutOverrideDays(180);
      }
      setEmailTemplateId(editingStage.email_template_id ?? '');
      // Validate pre-selected form for pipeline compatibility
      if (
        editingStage.stage_type === StageTypeConst.FORM_SUBMISSION &&
        (editingStage.config as FormStageConfig).form_id
      ) {
        checkForm((editingStage.config as FormStageConfig).form_id);
      }
    } else {
      setName('');
      setDescription('');
      setStageType(StageTypeConst.MANUAL_APPROVAL);
      setConfig(defaultStageConfig(StageTypeConst.MANUAL_APPROVAL));
      setIsRequired(true);
      setNotifyProspect(false);
      setPublicVisible(true);
      setHasTimeoutOverride(false);
      setTimeoutOverrideDays(180);
      setEmailTemplateId('');
    }
    setErrors({});
  }, [editingStage, isOpen, checkForm]);

  /** Get next upcoming event for a given event type and optional category */
  const getNextEventForType = (eventType: string, category?: string): EventListItem | undefined => {
    return upcomingEvents.find((e) => {
      if (e.event_type !== eventType) return false;
      if (category && e.custom_category !== category) return false;
      return true;
    });
  };

  const renderEventsLoading = () => (
    <div className="text-theme-text-muted mt-2 flex items-center gap-2 text-sm">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
      Loading events...
    </div>
  );

  const renderNoUpcomingEvents = (eventType: string, category?: string) => {
    const label = category
      ? `${getEventTypeLabel(eventType).toLowerCase()} (${category})`
      : getEventTypeLabel(eventType).toLowerCase();
    return <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">No upcoming {label} events found.</p>;
  };

  /** Render a preview card for the next upcoming event of a given type */
  const renderEventPreview = (eventType: string | undefined, category?: string) => {
    if (!eventType) return null;
    if (eventsLoading) return renderEventsLoading();
    const nextEvent = getNextEventForType(eventType, category);
    if (!nextEvent) return renderNoUpcomingEvents(eventType, category);
    return renderEventCard(nextEvent, 'Next upcoming event (auto-linked when stage activates):');
  };

  /**
   * Preview the event a stage email will name. The email uses the saved
   * event while it is still upcoming and otherwise falls back to the next
   * event of the type (see `_fetch_meeting_details` in
   * membership_pipeline_service.py), so this shows the same choice rather
   * than the live next event, which the email may not use.
   */
  const renderEmailEventPreview = (eventType: string | undefined, savedEventId: string | undefined) => {
    if (!eventType) return null;
    if (eventsLoading) return renderEventsLoading();
    // The email never names a draft, so neither does the preview.
    const publishedEvents = upcomingEvents.filter((e) => !e.is_draft);
    const savedEvent = savedEventId ? publishedEvents.find((e) => e.id === savedEventId) : undefined;
    if (savedEvent) {
      return renderEventCard(savedEvent, 'Saved event (included in the email while it is upcoming):');
    }
    const nextEvent = publishedEvents.find((e) => e.event_type === eventType);
    if (!nextEvent) return renderNoUpcomingEvents(eventType);
    return renderEventCard(
      nextEvent,
      savedEventId
        ? 'The saved event has passed or was cancelled. The email will include the next one instead:'
        : 'Next upcoming event (included when the email is sent):'
    );
  };

  const renderEventCard = (nextEvent: EventListItem, heading: string) => {
    return (
      <div className="border-theme-surface-border bg-theme-surface-hover mt-2 rounded-md border p-3">
        <p className="text-theme-text-muted mb-1 text-xs font-medium">{heading}</p>
        <p className="text-theme-text-primary text-sm font-medium">{nextEvent.title}</p>
        <p className="text-theme-text-muted mt-0.5 text-xs">
          {formatDateTime(nextEvent.start_datetime, tz)}
          {nextEvent.location_name
            ? ` — ${nextEvent.location_name}`
            : nextEvent.location
              ? ` — ${nextEvent.location}`
              : ''}
        </p>
        {nextEvent.custom_category && (
          <span className="mt-1 inline-block rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
            {nextEvent.custom_category}
          </span>
        )}
      </div>
    );
  };

  const handleStageTypeChange = (type: StageType) => {
    setStageType(type);
    setConfig(defaultStageConfig(type));
  };

  const retryLoadForms = () => {
    setFormsLoading(true);
    setFormsError(null);
    void formsService.getForms({ status: 'published', limit: 200 }).then(
      (response) => {
        setAvailableForms(response.forms);
        setFormsLoading(false);
      },
      () => {
        setFormsError('Failed to load forms');
        setFormsLoading(false);
      }
    );
  };

  /** Returns the errors found, empty when the stage is ready to save. */
  const validate = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = 'Stage name is required';

    if (stageType === StageTypeConst.FORM_SUBMISSION) {
      const c = config as FormStageConfig;
      if (!c.form_id) newErrors.form_id = 'Select a form';
    }

    if (stageType === StageTypeConst.DOCUMENT_UPLOAD) {
      const c = config as DocumentStageConfig;
      const validTypes = c.required_document_types.filter((t) => t.trim());
      if (validTypes.length === 0) newErrors.document_types = 'At least one document type is required';
    }

    // `eligible_voter_roles` and `approver_roles` are deliberately NOT
    // validated. Both were required here, neither has an input anywhere in
    // this modal, and both default to `[]` — so picking either stage type
    // from the list and pressing Save did nothing at all. Manual Approval is
    // this modal's default type and its error was never even rendered, so it
    // failed silently; Election Vote showed a message with no field to
    // satisfy. Only the quick-add presets, which seed the keys, could create
    // either stage.
    //
    // Nothing reads either key: the ballot item takes `eligible_voter_types`
    // off `recommended_ballot_item`, and approval authority comes from the
    // `prospective_members.manage` permission (and, for multi_approval, from
    // the signer's own positions — see `_authorized_multi_approval_result`).
    // They are stored-but-inert config, so requiring them gated stage
    // creation on a value that could not be supplied and would not be read
    // (CLAUDE.md Pitfall #19).
    // Only Supermajority reads the percentage. The field hides when the rule
    // changes but keeps its value, so a leftover must not block another rule.
    if (
      stageType === StageTypeConst.ELECTION_VOTE &&
      (config as ElectionStageConfig).victory_condition === VictoryCondition.SUPERMAJORITY
    ) {
      const c = config as ElectionStageConfig;
      const pct = c.victory_percentage ?? 67;
      if (pct < 1 || pct > 100 || !Number.isFinite(pct)) {
        newErrors.victory_percentage = 'Victory percentage must be between 1 and 100';
      } else if (!Number.isInteger(pct)) {
        // A ballot item holds a whole percentage, and the stage API refuses
        // a fraction rather than rounding the bar the coordinator chose.
        newErrors.victory_percentage = 'Victory percentage must be a whole number';
      }
    }

    // Auto-advance on a meeting stage means "advance when attendance is
    // recorded at the linked event", and `meeting_config_matches_event`
    // matches nothing when no event is named — so the box cannot do what it
    // says without one. It used to match *every* event instead, which is how
    // a stage reading "Meeting with the Fire Chief" advanced an applicant who
    // signed in at a pancake breakfast.
    //
    // `meeting_type` does not stand in for it. That field names the stage's
    // purpose for the reader and is read by nothing on the backend, so a
    // stage set to "Chief Meeting" is, to the matcher, a stage naming nothing.
    //
    // Cal.com stages are exempt: they advance off a signature-verified
    // MEETING_ENDED webhook keyed on `calcom_booking_url`, never off an
    // attendance record, so they have no linked event to name.
    if (stageType === StageTypeConst.MEETING) {
      const c = config as MeetingStageConfig;
      const schedulesThroughCalcom = (c.scheduling_provider ?? 'manual') === 'calcom';
      if (c.auto_advance && !schedulesThroughCalcom && !c.linked_event_type && !c.linked_event_id) {
        newErrors.linked_event_type =
          'Choose an Auto-Link Event Type, or turn off auto-advance. Attendance can only advance this stage if the stage names which event counts.';
      }
    }

    if (stageType === StageTypeConst.AUTOMATED_EMAIL) {
      const c = config as AutomatedEmailStageConfig;
      // A linked template supplies its own subject.
      if (!emailTemplateId && !c.email_subject.trim()) newErrors.email_subject = 'Email subject is required';
      if (c.include_welcome && !c.welcome_message?.trim()) {
        newErrors.welcome_message = 'Welcome message cannot be empty when enabled';
      }
    }

    if (stageType === StageTypeConst.REFERENCE_CHECK) {
      const c = config as ReferenceCheckConfig;
      if (!Number.isFinite(c.required_count) || c.required_count < 1) {
        newErrors.required_count = 'At least 1 reference is required';
      }
      const validTypes = c.reference_types.filter((t) => t.trim());
      if (validTypes.length === 0) newErrors.reference_types = 'At least one reference type is required';
    }

    if (stageType === StageTypeConst.CHECKLIST) {
      const c = config as ChecklistConfig;
      const validItems = c.items.filter((item) => item.label.trim());
      if (validItems.length === 0) newErrors.checklist_items = 'At least one checklist item is required';
    }

    if (stageType === StageTypeConst.INTERVIEW_REQUIREMENT) {
      const c = config as InterviewRequirementConfig;
      if (!Number.isFinite(c.required_count) || c.required_count < 1) {
        newErrors.required_count = 'At least 1 interview is required';
      }
    }

    if (stageType === StageTypeConst.MULTI_APPROVAL) {
      const c = config as MultiApprovalConfig;
      const roles = (c.required_approvers ?? []).map((role) => role.trim()).filter(Boolean);
      if (roles.length === 0) {
        newErrors.required_approvers = 'At least one approver role is required';
      } else if (new Set(roles).size !== roles.length) {
        newErrors.required_approvers = 'Approver roles must be unique';
      }
    }

    if (stageType === StageTypeConst.FOLLOW_UP_FORM) {
      const c = config as FollowUpFormStageConfig;
      if (!c.follow_up_form_id) newErrors.follow_up_form_id = 'Select a form';
    }

    if (stageType === StageTypeConst.MEDICAL_SCREENING) {
      const c = config as MedicalScreeningStageConfig;
      const validScreenings = c.required_screenings.filter((s) => s.trim());
      if (validScreenings.length === 0) {
        newErrors.required_screenings = 'At least one screening type is required';
      }
    }

    if (hasTimeoutOverride) {
      if (!Number.isFinite(timeoutOverrideDays) || timeoutOverrideDays < 1) {
        newErrors.timeout_override = 'Timeout override must be at least 1 day';
      }
    }

    setErrors(newErrors);
    return newErrors;
  };

  const handleSave = async () => {
    // onSave fires the create request and returns before it lands, so a second
    // click that reaches the handler before this modal unmounts posts the stage
    // twice — which is how a pipeline ends up with two identically named
    // columns. One save per open.
    if (submittedRef.current) return;

    const found = validate();
    if (Object.keys(found).length > 0) {
      // The offending field's message renders beside the field, which on a
      // long stage form is usually scrolled out of sight — so a rejected save
      // read as a dead button. Name the first problem where the user is
      // looking; the inline message still marks which control it belongs to.
      toast.error(Object.values(found)[0] || 'Fix the highlighted fields before saving.');
      return;
    }

    let finalConfig = config;
    if (stageType === StageTypeConst.AUTOMATED_EMAIL) {
      const emailCfg = config as AutomatedEmailStageConfig;
      const stored = emailCfg.section_order ?? [];
      const customIds = (emailCfg.custom_sections ?? []).map((s) => s.id);
      const allIds = [...DEFAULT_EMAIL_SECTION_ORDER, ...customIds];
      const order = [...stored];
      const orderSet = new Set(stored);
      for (const id of allIds) {
        if (!orderSet.has(id)) {
          order.push(id);
          orderSet.add(id);
        }
      }
      const validIds = new Set(allIds);
      finalConfig = { ...emailCfg, section_order: order.filter((id) => validIds.has(id)) };
    }
    if (stageType === StageTypeConst.MULTI_APPROVAL) {
      // Save what validate() graded: a padded role matches no holder, and a
      // blank one is a signer nobody can be, so either would hold the stage
      // shut. validate() has already refused a list with no non-blank role.
      const approvalCfg = config as MultiApprovalConfig;
      finalConfig = {
        ...approvalCfg,
        required_approvers: approvalCfg.required_approvers.map((role) => role.trim()).filter(Boolean),
      };
    }

    if (stageType === StageTypeConst.DOCUMENT_UPLOAD) {
      // A row left blank names nothing to upload, so it is not a requirement.
      const docCfg = config as DocumentStageConfig;
      finalConfig = {
        ...docCfg,
        required_document_types: docCfg.required_document_types.filter((name) => name.trim()),
        applicant_document_types: (docCfg.applicant_document_types ?? []).filter((name) => name.trim()),
      };
    }

    const stageData: PipelineStageCreate = {
      name: name.trim(),
      description: description.trim() || undefined,
      stage_type: stageType,
      config: finalConfig,
      // An edit keeps the stage where it is. A new stage carries no order at
      // all and the server appends it: numbering from the count of existing
      // stages collided with a live stage as soon as any earlier stage had
      // been deleted, and two stages sharing a sort_order make both the column
      // order and the destination of an advance arbitrary.
      ...(editingStage ? { sort_order: editingStage.sort_order } : {}),
      is_required: isRequired,
      inactivity_timeout_days: hasTimeoutOverride ? timeoutOverrideDays : null,
      // Only an email stage sends, so any other type carries no link.
      email_template_id: stageType === StageTypeConst.AUTOMATED_EMAIL ? emailTemplateId || null : null,
      notify_prospect_on_completion: notifyProspect,
      public_visible: publicVisible,
    };

    submittedRef.current = true;
    // Closed only once the save lands: a refused save used to close the
    // dialog anyway and throw away everything typed into it, a long email
    // stage included.
    let saved = false;
    try {
      saved = await onSave(stageData);
    } catch (err: unknown) {
      // onSave reports a refusal by resolving false; a throw is unexpected,
      // and must not leave the double-click guard set with the dialog open.
      toast.error(getErrorMessage(err, 'Failed to save the stage'));
    }
    if (saved) onClose();
    else submittedRef.current = false;
  };

  if (!isOpen) return null;

  const docConfig = config as DocumentStageConfig;
  const approvalConfig = config as ManualApprovalConfig;
  const statusPageConfig = config as StatusPageToggleConfig;
  const checklistConfig = config as ChecklistConfig;
  const interviewReqConfig = config as InterviewRequirementConfig;
  const multiApprovalConfig = config as MultiApprovalConfig;
  const medicalScreeningConfig = config as MedicalScreeningStageConfig;

  return (
    <DialogPortal>
      <div
        className="modal-overlay z-50 flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stage-config-modal-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div ref={dialogRef} className="modal-panel modal-body w-full max-w-2xl">
          {/* Header */}
          <div className="border-theme-surface-border flex items-center justify-between border-b p-6">
            <h2 id="stage-config-modal-title" className="text-theme-text-primary text-xl font-bold">
              {editingStage ? 'Edit Stage' : 'Add Pipeline Stage'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="text-theme-text-muted hover:text-theme-text-primary transition-colors"
              aria-label="Close dialog"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Body */}
          <div className="space-y-6 p-6">
            {/* Stage Name */}
            <div>
              <label htmlFor="stage-name" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                Stage Name <span aria-hidden="true">*</span>
              </label>
              <input
                id="stage-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setErrors((prev) => ({ ...prev, name: '' }));
                }}
                placeholder="e.g., Application Review"
                required
                aria-required="true"
                className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
              />
              {errors.name && <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.name}</p>}
            </div>

            {/* Description */}
            <div>
              <label htmlFor="stage-description" className="text-theme-text-secondary mb-2 block text-sm font-medium">
                Description
              </label>
              <textarea
                id="stage-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what happens at this stage..."
                rows={2}
                className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full resize-none rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
              />
            </div>

            {/* Stage Presets (only when creating, not editing) */}
            {!editingStage && (
              <div>
                <label className="text-theme-text-secondary mb-2 block text-sm font-medium">Quick Presets</label>
                <div className="flex flex-wrap gap-2">
                  {STAGE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setName(preset.name);
                        setDescription(preset.description);
                        setStageType(preset.stageType);
                        setConfig(preset.config());
                      }}
                      className="border-theme-surface-border text-theme-text-secondary hover:text-theme-text-primary rounded-lg border px-3 py-1.5 text-xs transition-colors hover:border-red-500/50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Stage Type */}
            <div>
              <label className="text-theme-text-secondary mb-3 block text-sm font-medium">Stage Type *</label>
              <div className="form-grid-2">
                {STAGE_TYPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = stageType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleStageTypeChange(opt.value)}
                      className={`flex flex-col items-start rounded-lg border p-4 text-left transition-all ${
                        selected
                          ? 'border-red-500 bg-red-500/10'
                          : 'border-theme-surface-border bg-theme-surface-hover hover:border-theme-surface-border'
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-2">
                        <Icon
                          className={`h-4 w-4 ${selected ? 'text-red-700 dark:text-red-400' : 'text-theme-text-muted'}`}
                          aria-hidden="true"
                        />
                        <span
                          className={`text-sm font-medium ${selected ? 'text-theme-text-primary' : 'text-theme-text-secondary'}`}
                        >
                          {opt.label}
                        </span>
                      </div>
                      <p className="text-theme-text-muted text-xs">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Type-Specific Configuration */}
            <div className="border-theme-surface-border border-t pt-6">
              <h3 className="text-theme-text-secondary mb-4 text-sm font-medium">Stage Configuration</h3>

              {/* Form Submission Config */}
              {stageType === StageTypeConst.FORM_SUBMISSION && (
                <FormSubmissionConfig
                  config={config}
                  setConfig={setConfig}
                  errors={errors}
                  setErrors={setErrors}
                  availableForms={availableForms}
                  formsLoading={formsLoading}
                  formsError={formsError}
                  retryLoadForms={retryLoadForms}
                  formValidation={formValidation}
                  formValidationLoading={formValidationLoading}
                  checkForm={checkForm}
                />
              )}

              {/* Document Upload Config */}
              {stageType === StageTypeConst.DOCUMENT_UPLOAD && (
                <div className="space-y-4">
                  <div>
                    <label className="text-theme-text-muted mb-2 block text-sm">Required Document Types</label>
                    {docConfig.required_document_types.map((docType, idx) => (
                      <div key={idx} className="mb-2 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          maxLength={DOCUMENT_NAME_MAX_LENGTH}
                          value={docType}
                          onChange={(e) => {
                            const updated = [...docConfig.required_document_types];
                            updated[idx] = e.target.value;
                            // The tick is kept by name, so it follows a rename.
                            setConfig({
                              ...docConfig,
                              required_document_types: updated,
                              applicant_document_types: (docConfig.applicant_document_types ?? []).map((name) =>
                                name === docType ? e.target.value : name
                              ),
                            });
                          }}
                          placeholder="e.g., Photo ID, Background Check"
                          aria-label={`Document type ${idx + 1}`}
                          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring min-w-40 flex-1 rounded-lg border px-4 py-2 focus:ring-2 focus:outline-hidden"
                        />
                        {docConfig.signing_provider !== 'documenso' && (
                          <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={(docConfig.applicant_document_types ?? []).includes(docType)}
                              disabled={!docType.trim()}
                              onChange={(e) => {
                                const others = (docConfig.applicant_document_types ?? []).filter(
                                  (name) => name !== docType
                                );
                                setConfig({
                                  ...docConfig,
                                  applicant_document_types: e.target.checked ? [...others, docType] : others,
                                });
                              }}
                              aria-label={`Applicant can upload document type ${idx + 1}`}
                              className="form-checkbox"
                            />
                            Applicant can upload
                          </label>
                        )}
                        {docConfig.required_document_types.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const updated = docConfig.required_document_types.filter((_, i) => i !== idx);
                              setConfig({
                                ...docConfig,
                                required_document_types: updated,
                                applicant_document_types: (docConfig.applicant_document_types ?? []).filter((name) =>
                                  updated.includes(name)
                                ),
                              });
                            }}
                            className="text-theme-text-muted transition-colors hover:text-red-700 dark:hover:text-red-400"
                            aria-label={`Remove document type ${idx + 1}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...docConfig,
                          required_document_types: [...docConfig.required_document_types, ''],
                        })
                      }
                      className="flex items-center gap-1 text-sm text-red-700 transition-colors hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" /> Add document type
                    </button>
                    {docConfig.signing_provider !== 'documenso' && (
                      <p className="text-theme-text-muted mt-2 text-xs">
                        Tick a document to ask the applicant for it on their status page, while they are on this stage.
                        The department can upload any of them.
                        {!publicVisible && ' This stage is hidden from the status page, so the applicant is not asked.'}
                      </p>
                    )}
                    {errors.document_types && (
                      <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.document_types}</p>
                    )}
                  </div>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={docConfig.allow_multiple}
                      onChange={(e) => setConfig({ ...docConfig, allow_multiple: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Allow multiple files per document type
                  </label>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={docConfig.auto_advance ?? false}
                      onChange={(e) => setConfig({ ...docConfig, auto_advance: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Auto-advance when documents are uploaded
                  </label>
                  <p className="text-theme-text-muted ml-6 text-xs">
                    Automatically complete this step and advance the prospect once every required document is on file,
                    including any the applicant uploads. Leave this off to look at them first.
                  </p>
                  {isIntegrationConnected('documenso') && (
                    <div className="border-theme-surface-border mt-2 rounded-lg border border-dashed p-3">
                      <label htmlFor="stage-doc-signing" className="text-theme-text-muted mb-2 block text-sm">
                        Collection Method
                      </label>
                      <select
                        id="stage-doc-signing"
                        value={docConfig.signing_provider ?? 'upload'}
                        onChange={(e) => {
                          const provider = e.target.value as DocumentStageConfig['signing_provider'];
                          setConfig({
                            ...docConfig,
                            signing_provider: provider,
                            documenso_template_id:
                              provider === 'documenso' ? docConfig.documenso_template_id : undefined,
                          });
                        }}
                        className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
                      >
                        <option value="upload">Upload — files are uploaded here</option>
                        <option value="documenso">Documenso — send for e-signature</option>
                      </select>
                      {docConfig.signing_provider === 'documenso' && (
                        <div className="mt-3">
                          <label htmlFor="stage-doc-template" className="text-theme-text-muted mb-2 block text-sm">
                            Documenso Template ID (optional)
                          </label>
                          <input
                            id="stage-doc-template"
                            type="text"
                            value={docConfig.documenso_template_id ?? ''}
                            onChange={(e) =>
                              setConfig({
                                ...docConfig,
                                documenso_template_id: e.target.value.trim() || undefined,
                              })
                            }
                            placeholder="e.g., 1234"
                            className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2 focus:ring-2 focus:outline-hidden"
                          />
                          <p className="text-theme-text-muted mt-1 text-xs">
                            Applicants are told documents will be sent for e-signature. The template ID is stored for
                            automated sending in a later release.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                  {!isIntegrationConnected('documenso') && !integrationsLoading && (
                    <p className="text-theme-text-muted text-xs">
                      Want documents e-signed instead of uploaded?{' '}
                      <a href="/integrations" className="text-red-700 underline hover:text-red-600 dark:text-red-400">
                        Connect Documenso
                      </a>{' '}
                      to send them for signature.
                    </p>
                  )}
                </div>
              )}

              {/* Meeting Config */}
              {stageType === StageTypeConst.MEETING && (
                <MeetingConfig
                  config={config}
                  setConfig={setConfig}
                  customCategories={customCategories}
                  getNextEventForType={getNextEventForType}
                  renderEventPreview={renderEventPreview}
                  calcomConnected={isIntegrationConnected('calcom')}
                  integrationsReady={!integrationsLoading}
                  errors={errors}
                />
              )}

              {/* Election Vote Config */}
              {stageType === StageTypeConst.ELECTION_VOTE && (
                <ElectionVoteConfig config={config} setConfig={setConfig} errors={errors} />
              )}

              {/* Manual Approval Config */}
              {stageType === StageTypeConst.MANUAL_APPROVAL && (
                <div className="space-y-4">
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={approvalConfig.require_notes}
                      onChange={(e) => setConfig({ ...approvalConfig, require_notes: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Require approval notes
                  </label>
                  <p className="text-theme-text-muted text-xs">
                    Anyone with the <code className="text-theme-text-muted">prospective_members.manage</code> permission
                    can approve this stage.
                  </p>
                </div>
              )}

              {/* Status Page Toggle Config */}
              {stageType === StageTypeConst.STATUS_PAGE_TOGGLE && (
                <div className="space-y-4">
                  <div className="bg-theme-surface-hover border-theme-surface-border rounded-lg border p-4">
                    <div className="mb-2 flex items-center gap-2">
                      <Globe className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                      <span className="text-theme-text-primary text-sm font-medium">
                        {statusPageConfig.enable_public_status ? 'Enables' : 'Disables'} the public status page
                      </span>
                    </div>
                    <p className="text-theme-text-muted text-xs">
                      {statusPageConfig.enable_public_status
                        ? 'When the prospect reaches this stage, their public status page is switched on and they are emailed the link. The stage then completes itself; if the email cannot be sent it stays open for you.'
                        : 'When the prospect reaches this stage, their public status page is switched off and the link stops working. Nothing is sent, and the stage completes itself.'}
                    </p>
                    <p className="text-theme-text-muted mt-2 text-xs">
                      This overrides the pipeline&rsquo;s public status page setting for prospects who reach this stage.
                      Moving a prospect back before it undoes it.
                    </p>
                  </div>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={statusPageConfig.enable_public_status}
                      onChange={(e) => setConfig({ ...statusPageConfig, enable_public_status: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Enable public status page at this stage
                  </label>
                  {statusPageConfig.enable_public_status && (
                    <div>
                      <label htmlFor="stage-status-page-message" className="text-theme-text-muted mb-2 block text-sm">
                        Message in the link email (optional)
                      </label>
                      <textarea
                        id="stage-status-page-message"
                        value={statusPageConfig.custom_message ?? ''}
                        onChange={(e) => setConfig({ ...statusPageConfig, custom_message: e.target.value })}
                        placeholder="e.g., Welcome! You can now track your application progress here."
                        rows={2}
                        className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring w-full resize-none rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Automated Email Config */}
              {stageType === StageTypeConst.AUTOMATED_EMAIL && (
                <AutomatedEmailConfig
                  config={config}
                  setConfig={setConfig}
                  emailTemplateId={emailTemplateId}
                  setEmailTemplateId={setEmailTemplateId}
                  errors={errors}
                  showEmailPreview={showEmailPreview}
                  setShowEmailPreview={setShowEmailPreview}
                  getNextEventForType={getNextEventForType}
                  renderEventPreview={renderEmailEventPreview}
                />
              )}

              {/* Reference Check Config */}
              {stageType === StageTypeConst.REFERENCE_CHECK && (
                <ReferenceCheckStageConfig config={config} setConfig={setConfig} errors={errors} />
              )}

              {/* Checklist Config */}
              {stageType === StageTypeConst.CHECKLIST && (
                <div className="space-y-4">
                  <div>
                    <label className="text-theme-text-muted mb-2 block text-sm">Checklist Items</label>
                    {checklistConfig.items.map((item, idx) => (
                      <div key={idx} className="mb-3 space-y-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={item.label}
                            onChange={(e) => {
                              const updated = [...checklistConfig.items];
                              const current = updated[idx];
                              if (current) {
                                updated[idx] = { ...current, label: e.target.value };
                                setConfig({ ...checklistConfig, items: updated });
                              }
                            }}
                            placeholder="Checklist item label"
                            aria-label={`Checklist item ${idx + 1}`}
                            className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring flex-1 rounded-lg border px-4 py-2 focus:ring-2 focus:outline-hidden"
                          />
                          {checklistConfig.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = checklistConfig.items.filter((_, i) => i !== idx);
                                setConfig({ ...checklistConfig, items: updated });
                              }}
                              className="text-theme-text-muted transition-colors hover:text-red-700 dark:hover:text-red-400"
                              aria-label={`Remove checklist item ${idx + 1}`}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          value={item.description ?? ''}
                          onChange={(e) => {
                            const updated = [...checklistConfig.items];
                            const current = updated[idx];
                            if (current) {
                              updated[idx] = { ...current, description: e.target.value || undefined };
                              setConfig({ ...checklistConfig, items: updated });
                            }
                          }}
                          placeholder="Optional description"
                          aria-label={`Checklist item ${idx + 1} description`}
                          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring ml-0 w-full rounded-lg border px-4 py-1.5 text-sm focus:ring-2 focus:outline-hidden"
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...checklistConfig,
                          items: [...checklistConfig.items, { label: '' }],
                        })
                      }
                      className="flex items-center gap-1 text-sm text-red-700 transition-colors hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" /> Add checklist item
                    </button>
                    {errors.checklist_items && (
                      <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.checklist_items}</p>
                    )}
                  </div>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checklistConfig.require_all}
                      onChange={(e) => setConfig({ ...checklistConfig, require_all: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Require all items completed before advancing
                  </label>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checklistConfig.auto_advance ?? false}
                      onChange={(e) => setConfig({ ...checklistConfig, auto_advance: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Auto-advance when checklist is completed
                  </label>
                  <p className="text-theme-text-muted ml-6 text-xs">
                    Automatically complete this step and advance the prospect when all required checklist items are
                    checked off.
                  </p>
                </div>
              )}

              {/* Interview Requirement Config */}
              {stageType === StageTypeConst.INTERVIEW_REQUIREMENT && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="stage-interview-count" className="text-theme-text-muted mb-2 block text-sm">
                      Required Number of Interviewers
                    </label>
                    <input
                      id="stage-interview-count"
                      type="number"
                      min={1}
                      max={20}
                      value={interviewReqConfig.required_count}
                      onChange={(e) => setConfig({ ...interviewReqConfig, required_count: Number(e.target.value) })}
                      className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-32 rounded-lg border px-4 py-2 focus:ring-2 focus:outline-hidden"
                    />
                    {errors.required_count && (
                      <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.required_count}</p>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="stage-interview-recommendation"
                      className="text-theme-text-muted mb-2 block text-sm"
                    >
                      Minimum Recommendation (optional)
                    </label>
                    <select
                      id="stage-interview-recommendation"
                      value={interviewReqConfig.required_recommendation ?? ''}
                      onChange={(e) =>
                        setConfig({
                          ...interviewReqConfig,
                          required_recommendation: (e.target.value ||
                            undefined) as InterviewRequirementConfig['required_recommendation'],
                        })
                      }
                      className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
                    >
                      <option value="">Any recommendation</option>
                      <option value="recommend">Recommend</option>
                      <option value="recommend_with_reservations">Recommend with Reservations</option>
                    </select>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      If set, that many different interviewers must each give this recommendation (or better) before the
                      applicant can advance. A member&apos;s latest recommendation is the one that counts.
                    </p>
                  </div>
                  <InterviewerPositionsConfig
                    value={interviewReqConfig.required_interviewer_positions ?? []}
                    onChange={(positions) =>
                      setConfig({ ...interviewReqConfig, required_interviewer_positions: positions })
                    }
                  />
                  <p className="text-theme-text-muted text-xs">
                    Interviews are recorded on the applicant&apos;s Interview page. The applicant cannot advance past
                    this stage until that many different members have interviewed them, including one from each required
                    position. Two interviews by the same member count once.
                  </p>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={interviewReqConfig.auto_advance ?? false}
                      onChange={(e) => setConfig({ ...interviewReqConfig, auto_advance: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Auto-advance when interview requirement is met
                  </label>
                  <p className="text-theme-text-muted ml-6 text-xs">
                    Automatically complete this step and advance the prospect when enough different members have
                    interviewed them.
                  </p>
                </div>
              )}

              {/* Multi-Signer Approval Config */}
              {stageType === StageTypeConst.MULTI_APPROVAL && (
                <div className="space-y-4">
                  <div>
                    <label className="text-theme-text-muted mb-2 block text-sm">Required Approver Roles</label>
                    <p className="text-theme-text-muted mb-2 text-xs">
                      All listed roles must sign off before this stage advances.
                    </p>
                    {multiApprovalConfig.required_approvers.map((role, idx) => (
                      <div key={idx} className="mb-2 flex items-center gap-2">
                        <input
                          type="text"
                          value={role}
                          onChange={(e) => {
                            const updated = [...multiApprovalConfig.required_approvers];
                            updated[idx] = e.target.value;
                            setConfig({ ...multiApprovalConfig, required_approvers: updated });
                          }}
                          placeholder="e.g., chief, president, safety_officer"
                          aria-label={`Approver role ${idx + 1}`}
                          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary placeholder-theme-text-muted focus:ring-theme-focus-ring flex-1 rounded-lg border px-4 py-2 focus:ring-2 focus:outline-hidden"
                        />
                        {multiApprovalConfig.required_approvers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const updated = multiApprovalConfig.required_approvers.filter((_, i) => i !== idx);
                              setConfig({ ...multiApprovalConfig, required_approvers: updated });
                            }}
                            className="text-theme-text-muted transition-colors hover:text-red-700 dark:hover:text-red-400"
                            aria-label={`Remove approver role ${idx + 1}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...multiApprovalConfig,
                          required_approvers: [...multiApprovalConfig.required_approvers, ''],
                        })
                      }
                      className="flex items-center gap-1 text-sm text-red-700 transition-colors hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" /> Add approver role
                    </button>
                    {errors.required_approvers && (
                      <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.required_approvers}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="stage-approval-order" className="text-theme-text-muted mb-2 block text-sm">
                      Approval Order
                    </label>
                    <select
                      id="stage-approval-order"
                      value={multiApprovalConfig.approval_order}
                      onChange={(e) =>
                        setConfig({
                          ...multiApprovalConfig,
                          approval_order: e.target.value as 'any' | 'sequential',
                        })
                      }
                      className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-full rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
                    >
                      <option value="any">Any order — approvers can sign off in parallel</option>
                      <option value="sequential">Sequential — must approve in the listed order</option>
                    </select>
                  </div>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={multiApprovalConfig.require_notes}
                      onChange={(e) => setConfig({ ...multiApprovalConfig, require_notes: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Require notes with each approval
                  </label>
                </div>
              )}

              {stageType === StageTypeConst.FOLLOW_UP_FORM && (
                <FollowUpFormConfig
                  config={config}
                  setConfig={setConfig}
                  errors={errors}
                  setErrors={setErrors}
                  availableForms={availableForms}
                  formsLoading={formsLoading}
                  formsError={formsError}
                  retryLoadForms={retryLoadForms}
                />
              )}

              {/* Medical Screening Config */}
              {stageType === StageTypeConst.MEDICAL_SCREENING && (
                <div className="space-y-4">
                  <div>
                    <label className="text-theme-text-muted mb-2 block text-sm">Required Screening Types</label>
                    {medicalScreeningConfig.required_screenings.map((screening, idx) => (
                      <div key={idx} className="mb-2 flex items-center gap-2">
                        <select
                          value={screening}
                          onChange={(e) => {
                            const updated = [...medicalScreeningConfig.required_screenings];
                            updated[idx] = e.target.value;
                            setConfig({ ...medicalScreeningConfig, required_screenings: updated });
                          }}
                          aria-label={`Screening type ${idx + 1}`}
                          className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring flex-1 rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-hidden"
                        >
                          <option value="physical_exam">Physical Exam</option>
                          <option value="medical_clearance">Medical Clearance</option>
                          <option value="drug_screening">Drug Screening</option>
                          <option value="vision_hearing">Vision & Hearing Test</option>
                          <option value="fitness_assessment">Fitness Assessment (CPAT)</option>
                          <option value="psychological">Psychological Evaluation</option>
                        </select>
                        {medicalScreeningConfig.required_screenings.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const updated = medicalScreeningConfig.required_screenings.filter((_, i) => i !== idx);
                              setConfig({ ...medicalScreeningConfig, required_screenings: updated });
                            }}
                            className="text-theme-text-muted transition-colors hover:text-red-700 dark:hover:text-red-400"
                            aria-label={`Remove screening type ${idx + 1}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setConfig({
                          ...medicalScreeningConfig,
                          required_screenings: [...medicalScreeningConfig.required_screenings, 'physical_exam'],
                        })
                      }
                      className="flex items-center gap-1 text-sm text-red-700 transition-colors hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" /> Add screening type
                    </button>
                    {errors.required_screenings && (
                      <p className="mt-1 text-sm text-red-700 dark:text-red-400">{errors.required_screenings}</p>
                    )}
                  </div>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={medicalScreeningConfig.require_all_passed}
                      onChange={(e) => setConfig({ ...medicalScreeningConfig, require_all_passed: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Require all screenings passed before advancing
                  </label>
                  <p className="text-theme-text-muted text-xs">
                    Medical screening records are managed in the Medical Screening module. This stage checks that the
                    prospect has current, passing records for each required screening type.
                  </p>
                  <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={medicalScreeningConfig.auto_advance ?? false}
                      onChange={(e) => setConfig({ ...medicalScreeningConfig, auto_advance: e.target.checked })}
                      className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                    />
                    Auto-advance when all screenings pass
                  </label>
                  <p className="text-theme-text-muted ml-6 text-xs">
                    Automatically complete this step and advance the prospect when all required medical screenings are
                    passed.
                  </p>
                </div>
              )}
            </div>

            {/* Inactivity Timeout Override */}
            <div className="border-theme-surface-border border-t pt-6">
              <div className="mb-3 flex items-center gap-2">
                <Clock className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                <h3 className="text-theme-text-secondary text-sm font-medium">Inactivity Timeout Override</h3>
              </div>
              <p className="text-theme-text-muted mb-3 text-xs">
                Override the pipeline's default inactivity timeout for this stage. Useful for stages that naturally take
                longer (e.g., background checks, scheduling votes).
              </p>
              <label className="text-theme-text-secondary mb-3 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={hasTimeoutOverride}
                  onChange={(e) => setHasTimeoutOverride(e.target.checked)}
                  className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                />
                Use a custom timeout for this stage
              </label>
              {hasTimeoutOverride && (
                <div className="ml-6 flex items-center gap-3">
                  <input
                    type="number"
                    min={1}
                    max={730}
                    value={timeoutOverrideDays}
                    onChange={(e) => setTimeoutOverrideDays(Math.max(1, Number(e.target.value)))}
                    aria-label="Timeout override days"
                    className="bg-theme-surface-hover border-theme-surface-border text-theme-text-primary focus:ring-theme-focus-ring w-24 rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:outline-hidden"
                  />
                  <span className="text-theme-text-muted text-sm">days before marked inactive</span>
                </div>
              )}
            </div>

            {/* Required toggle */}
            <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isRequired}
                onChange={(e) => setIsRequired(e.target.checked)}
                className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
              />
              This stage is required (cannot be skipped)
            </label>

            {/* Prospect Notification & Public Visibility */}
            <div className="border-theme-surface-border space-y-3 border-t pt-6">
              <div className="mb-2 flex items-center gap-2">
                <Bell className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                <h3 className="text-theme-text-secondary text-sm font-medium">Prospect Communication</h3>
              </div>
              <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={notifyProspect}
                  onChange={(e) => setNotifyProspect(e.target.checked)}
                  className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                />
                Notify prospect when this stage is completed
              </label>
              <p className="text-theme-text-muted ml-6 text-xs">
                When checked, the prospect will receive an email notification when they advance past this stage.
              </p>
              <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={publicVisible}
                  onChange={(e) => setPublicVisible(e.target.checked)}
                  className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
                />
                Show this stage on the public status page
              </label>
              <p className="text-theme-text-muted ml-6 text-xs">
                When unchecked, this stage will be hidden from the prospect's status check page. Useful for
                internal-only steps like background checks.
              </p>
            </div>
          </div>

          {/* Footer */}
          <div className="border-theme-surface-border flex items-center justify-end gap-3 border-t p-6">
            <button
              type="button"
              onClick={onClose}
              className="text-theme-text-secondary hover:text-theme-text-primary px-4 py-2 transition-colors"
            >
              Cancel
            </button>
            <button type="button" onClick={() => void handleSave()} className="btn-primary px-6">
              {editingStage ? 'Update Stage' : 'Add Stage'}
            </button>
          </div>
        </div>
      </div>
    </DialogPortal>
  );
};
