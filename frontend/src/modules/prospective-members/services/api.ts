/**
 * Prospective Members API Service
 *
 * API client for the prospective member pipeline module.
 *
 * MAPPING LAYER: The frontend uses "stages/applicants" terminology while the
 * backend uses "steps/prospects". This service translates between the two so
 * frontend components don't need to know about backend field names.
 */

import axios, { AxiosError } from 'axios';
import { createApiClient } from '../../../utils/createApiClient';
import type {
  Pipeline,
  PipelineCreate,
  PipelineUpdate,
  PipelineListItem,
  PipelineStage,
  PipelineStageCreate,
  PipelineStageUpdate,
  PipelineStats,
  InactivityConfig,
  RecruitmentPauseRequest,
  RecruitmentStatus,
  StageType,
  StageConfig,
  Applicant,
  ApplicantCreate,
  ApplicantUpdate,
  ApplicantListItem,
  ApplicantListFilters,
  ProspectSourceEvent,
  SettableApplicantStatus,
  PaginatedApplicantList,
  AdvanceStageRequest,
  BulkActionResult,
  ConvertApplicantRequest,
  ConvertApplicantResponse,
  ConvertGoogleAccountOutcome,
  PendingSignOff,
  SignOffResult,
  ApplicantDocument,
  WithdrawApplicantRequest,
  ReactivateApplicantRequest,
  PurgeInactiveRequest,
  PurgeInactiveResponse,
  ElectionPackage,
  ElectionPackageCreate,
  ElectionPackageUpdate,
  ExistingRecordCheck,
  StageHistoryEntry,
  BackendStepResponse,
  BackendPipelineResponse,
  BackendPipelineListResponse,
  BackendProspectResponse,
  BackendProspectListResponse,
  BackendElectionPackageResponse,
  BackendPipelineStatsResponse,
  BackendDocumentResponse,
  BackendStepCreatePayload,
  BackendStepUpdatePayload,
  BackendStepProgressResponse,
  FormPipelineValidation,
  Interview,
  InterviewCreate,
  InterviewUpdate,
  ProspectEventLink,
  ReportStageGroup,
  TargetMembershipType,
  InactivityAlertLevel,
  CurrentStageAction,
  NextMeeting,
  AssignmentRole,
  FollowUpAnswers,
  FollowUpFormRequest,
  InterviewRequirementProgress,
  MedicalRequirementProgress,
  ApplicantReference,
  ApplicantReferences,
  ReferenceInput,
  ProspectAccess,
  ProspectAssignment,
  PublicFollowUpForm,
} from '../types';
import { DEFAULT_INACTIVITY_CONFIG, FILE_UPLOAD_LIMITS, StepProgressStatus, defaultStageConfig } from '../types';
import { StageType as StageTypeConst } from '../../../constants/enums';
import { asArray } from '../../../utils/asArray';

const api = createApiClient();

// =============================================================================
// Backend <-> Frontend Mapping Helpers
// =============================================================================

/** Map frontend stage_type to backend step_type + action_type */
function mapStageTypeToBackend(stageType: StageType): { step_type: string; action_type?: string } {
  switch (stageType) {
    case StageTypeConst.FORM_SUBMISSION:
      return { step_type: 'form_submission' };
    case StageTypeConst.DOCUMENT_UPLOAD:
      return { step_type: 'document_upload' };
    case StageTypeConst.ELECTION_VOTE:
      return { step_type: 'election_vote' };
    case StageTypeConst.MEETING:
      return { step_type: 'meeting' };
    case StageTypeConst.STATUS_PAGE_TOGGLE:
      return { step_type: 'status_page_toggle' };
    case StageTypeConst.AUTOMATED_EMAIL:
      return { step_type: 'automated_email' };
    case StageTypeConst.REFERENCE_CHECK:
      return { step_type: 'reference_check' };
    case StageTypeConst.CHECKLIST:
      return { step_type: 'checklist' };
    case StageTypeConst.INTERVIEW_REQUIREMENT:
      return { step_type: 'interview_requirement' };
    case StageTypeConst.MULTI_APPROVAL:
      return { step_type: 'multi_approval' };
    case StageTypeConst.MEDICAL_SCREENING:
      return { step_type: 'medical_screening' };
    case StageTypeConst.FOLLOW_UP_FORM:
      return { step_type: 'follow_up_form' };
    case StageTypeConst.MANUAL_APPROVAL:
    default:
      return { step_type: 'manual_approval' };
  }
}

/** Map backend step_type + action_type to frontend stage_type */
/**
 * Map backend desired_membership_type to frontend TargetMembershipType.
 * Legacy records may store 'probationary'; new records store 'regular'.
 * Both map to 'regular' on the frontend since probationary is a status,
 * not a membership type applicants choose.
 */
function mapDesiredMembershipType(value: string | null | undefined): TargetMembershipType {
  if (value === 'administrative') return 'administrative';
  return 'regular';
}

function mapStepTypeToFrontend(
  stepType: string,
  actionType?: string | null,
  config?: Record<string, unknown> | null
): StageType {
  // Direct step type mapping (new format)
  switch (stepType) {
    case 'form_submission':
      return StageTypeConst.FORM_SUBMISSION;
    case 'document_upload':
      return StageTypeConst.DOCUMENT_UPLOAD;
    case 'election_vote':
      return StageTypeConst.ELECTION_VOTE;
    case 'meeting':
      return StageTypeConst.MEETING;
    case 'status_page_toggle':
      return StageTypeConst.STATUS_PAGE_TOGGLE;
    case 'automated_email':
      return StageTypeConst.AUTOMATED_EMAIL;
    case 'manual_approval':
      return StageTypeConst.MANUAL_APPROVAL;
    case 'reference_check':
      return StageTypeConst.REFERENCE_CHECK;
    case 'checklist':
      return StageTypeConst.CHECKLIST;
    case 'interview_requirement':
      return StageTypeConst.INTERVIEW_REQUIREMENT;
    case 'multi_approval':
      return StageTypeConst.MULTI_APPROVAL;
    case 'medical_screening':
      return StageTypeConst.MEDICAL_SCREENING;
    case 'follow_up_form':
      return StageTypeConst.FOLLOW_UP_FORM;
  }
  // Legacy format: step_type='action' with action_type disambiguation
  if (stepType === 'action') {
    if (actionType === 'collect_document') return StageTypeConst.DOCUMENT_UPLOAD;
    if (actionType === 'schedule_meeting') return StageTypeConst.MEETING;
    if (actionType === 'send_email') return StageTypeConst.AUTOMATED_EMAIL;
    if (config && 'enable_public_status' in config) return StageTypeConst.STATUS_PAGE_TOGGLE;
    if (config && 'voting_method' in config) return StageTypeConst.ELECTION_VOTE;
    return StageTypeConst.FORM_SUBMISSION;
  }
  // checkbox and note both map to manual_approval
  return StageTypeConst.MANUAL_APPROVAL;
}

/** Map a backend pipeline step response to a frontend PipelineStage */
function mapStepToStage(step: BackendStepResponse): PipelineStage {
  const backendConfig = step.config ?? null;
  const stageType = mapStepTypeToFrontend(step.step_type, step.action_type, backendConfig);
  return {
    id: step.id,
    pipeline_id: step.pipeline_id,
    name: step.name,
    description: step.description || undefined,
    stage_type: stageType,
    config: backendConfig ? { ...defaultStageConfig(stageType), ...backendConfig } : defaultStageConfig(stageType),
    sort_order: step.sort_order ?? 0,
    is_required: step.required ?? true,
    is_final_step: step.is_final_step ?? false,
    inactivity_timeout_days: step.inactivity_timeout_days ?? null,
    email_template_id: step.email_template_id ?? null,
    notify_prospect_on_completion: step.notify_prospect_on_completion ?? false,
    public_visible: step.public_visible ?? true,
    created_at: step.created_at,
    updated_at: step.updated_at,
  };
}

/** Map a backend pipeline response to a frontend Pipeline */
function mapPipelineResponse(data: BackendPipelineResponse): Pipeline {
  const inactivityConfig =
    data.inactivity_config && Object.keys(data.inactivity_config).length > 0
      ? (data.inactivity_config as unknown as InactivityConfig)
      : DEFAULT_INACTIVITY_CONFIG;
  return {
    id: data.id,
    organization_id: data.organization_id,
    name: data.name,
    description: data.description || undefined,
    is_active: data.is_active ?? !data.is_template,
    is_template: data.is_template ?? false,
    is_default: data.is_default ?? false,
    inactivity_config: inactivityConfig,
    conversion_config: data.conversion_config,
    public_status_enabled: data.public_status_enabled ?? false,
    public_show_future_stages: data.public_show_future_stages ?? true,
    auto_transfer_on_approval: data.auto_transfer_on_approval ?? false,
    report_stage_groups: data.report_stage_groups ?? undefined,
    stages: (data.steps || []).map(mapStepToStage),
    applicant_count: data.prospect_count ?? 0,
    open_applicant_count: data.open_prospect_count ?? 0,
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
}

/** Map a backend pipeline list response to a frontend PipelineListItem */
function mapPipelineListItem(data: BackendPipelineListResponse): PipelineListItem {
  return {
    id: data.id,
    name: data.name,
    description: data.description || undefined,
    is_active: data.is_active ?? !data.is_template,
    is_template: data.is_template ?? false,
    is_default: data.is_default ?? false,
    stage_count: data.step_count ?? 0,
    applicant_count: data.prospect_count ?? 0,
    created_at: data.created_at,
  };
}

/** Map a frontend PipelineStageCreate to a backend step create payload */
function mapStageCreateToBackend(stage: PipelineStageCreate): BackendStepCreatePayload {
  const { step_type, action_type } = mapStageTypeToBackend(stage.stage_type);
  return {
    name: stage.name,
    description: stage.description,
    step_type,
    action_type,
    sort_order: stage.sort_order,
    required: stage.is_required ?? true,
    config: stage.config as unknown as Record<string, unknown> | undefined,
    notify_prospect_on_completion: stage.notify_prospect_on_completion ?? false,
    public_visible: stage.public_visible ?? true,
    inactivity_timeout_days: stage.inactivity_timeout_days ?? undefined,
    email_template_id: stage.email_template_id ?? undefined,
  };
}

/** Map a frontend PipelineStageUpdate to a backend step update payload */
function mapStageUpdateToBackend(stage: PipelineStageUpdate): BackendStepUpdatePayload {
  const payload: BackendStepUpdatePayload = {};
  if (stage.name !== undefined) payload.name = stage.name;
  if (stage.description !== undefined) payload.description = stage.description;
  if (stage.stage_type !== undefined) {
    const { step_type, action_type } = mapStageTypeToBackend(stage.stage_type);
    payload.step_type = step_type;
    payload.action_type = action_type;
  }
  if (stage.sort_order !== undefined) payload.sort_order = stage.sort_order;
  if (stage.is_required !== undefined) payload.required = stage.is_required;
  if (stage.config !== undefined) payload.config = stage.config as unknown as Record<string, unknown>;
  if (stage.notify_prospect_on_completion !== undefined)
    payload.notify_prospect_on_completion = stage.notify_prospect_on_completion;
  if (stage.public_visible !== undefined) payload.public_visible = stage.public_visible;
  // An explicit null travels as null. Collapsing it to undefined drops the key,
  // and the backend reads a dropped key as "leave this alone" — so unticking
  // "use a custom timeout for this stage" was acknowledged with a success toast
  // and the old override stayed in the database.
  if (stage.inactivity_timeout_days !== undefined) payload.inactivity_timeout_days = stage.inactivity_timeout_days;
  // Same three states: null unlinks the template, omitted leaves it alone.
  if (stage.email_template_id !== undefined) payload.email_template_id = stage.email_template_id;
  return payload;
}

// The frontend uses 'converted' as the user-facing term for the backend's
// 'transferred' status (a prospect who became a member). Translate at the API
// boundary so list filtering and display use consistent terminology — otherwise
// filtering by 'converted' sends a value the backend enum doesn't recognize and
// silently matches nothing.
const BACKEND_STATUS_TO_FRONTEND: Record<string, string> = { transferred: 'converted' };
const FRONTEND_STATUS_TO_BACKEND: Record<string, string> = { converted: 'transferred' };

/** One set of form answers a later submission replaced (merge_form_answers). */
interface EarlierAnswers {
  form_submission_id?: string | undefined;
  mapped_data?: Record<string, unknown> | null | undefined;
  answers_submitted_at?: string | null | undefined;
}

/** Extract a plain string status from a backend status value that may be a string or object. */
function extractStatus(status: string | { value: string }): string {
  const raw = typeof status === 'object' && status !== null ? (status.value ?? JSON.stringify(status)) : status;
  return BACKEND_STATUS_TO_FRONTEND[raw] ?? raw;
}

/** Map a backend prospect response to a frontend Applicant */
export function mapProspectToApplicant(data: BackendProspectResponse): Applicant {
  // Only include steps the prospect has actually reached (not PENDING future steps).
  // When a prospect is created, the backend initializes progress records for ALL
  // pipeline steps — first step as IN_PROGRESS, the rest as PENDING. We filter out
  // PENDING steps so the stage history only shows stages the prospect has entered.
  //
  // Sorted by the step's own sort_order, not left in the order the API
  // returned: `step_progress` comes back in whatever order the database hands
  // it over, and the drawer draws these as a left-to-right progress track. An
  // applicant at Background & Medical had that stage drawn first and
  // Application Received fourth, which reads as a pipeline run out of order.
  const stageHistory: StageHistoryEntry[] = (data.step_progress || [])
    .filter((sp: BackendStepProgressResponse) => sp.status !== StepProgressStatus.PENDING)
    .slice()
    .sort((a, b) => (a.step?.sort_order ?? 0) - (b.step?.sort_order ?? 0))
    .map((sp: BackendStepProgressResponse) => {
      const stageType = sp.step?.step_type
        ? mapStepTypeToFrontend(sp.step.step_type, sp.step.action_type)
        : (StageTypeConst.MANUAL_APPROVAL as StageType);

      // Build artifacts from action_result when available
      const artifacts: StageHistoryEntry['artifacts'] = [];
      const actionResult = sp.action_result;
      if (actionResult && typeof actionResult === 'object') {
        const mappedData = actionResult['mapped_data'] as Record<string, unknown> | undefined;
        if (mappedData && stageType === StageTypeConst.FORM_SUBMISSION) {
          artifacts.push({
            id: `${sp.id}-form`,
            type: StageTypeConst.FORM_SUBMISSION,
            name: 'Membership Interest Form',
            data: mappedData,
            created_at: sp.completed_at ?? sp.created_at,
          });
          // Anyone who knows an applicant's email can send the form again, so
          // the sets the newest one replaced stay readable, newest first.
          const earlier = (actionResult['earlier_answers'] as EarlierAnswers[] | undefined) ?? [];
          [...earlier].reverse().forEach((set, index) => {
            if (!set.mapped_data) return;
            artifacts.push({
              id: `${sp.id}-form-earlier-${set.form_submission_id ?? index}`,
              type: StageTypeConst.FORM_SUBMISSION,
              name: 'Earlier answers',
              data: set.mapped_data,
              created_at: set.answers_submitted_at ?? sp.created_at,
            });
          });
        }
      }

      return {
        id: sp.id,
        stage_id: sp.step_id,
        stage_name: sp.step?.name ?? '',
        stage_type: stageType,
        status: sp.status,
        entered_at: sp.entered_at || undefined,
        completed_at: sp.completed_at || undefined,
        completed_by: sp.completed_by || undefined,
        completed_by_name: sp.completed_by_name || undefined,
        notes: sp.notes || undefined,
        artifacts,
        action_result: actionResult ?? undefined,
      };
    });

  return {
    id: data.id,
    pipeline_id: data.pipeline_id ?? '',
    pipeline_name: data.pipeline_name || undefined,
    first_name: data.first_name,
    last_name: data.last_name,
    email: data.email,
    phone: data.phone || undefined,
    mobile: data.mobile || undefined,
    date_of_birth: data.date_of_birth || undefined,
    // Any one part is worth showing: an applicant who gave only a city (or a
    // street with no city) still has an address on file.
    address:
      data.address_street || data.address_city || data.address_state || data.address_zip
        ? {
            street: data.address_street || undefined,
            city: data.address_city || undefined,
            state: data.address_state || undefined,
            zip_code: data.address_zip || undefined,
          }
        : undefined,
    current_stage_id: data.current_step_id ?? '',
    current_stage_name: data.current_step?.name || undefined,
    current_stage_type: data.current_step?.step_type
      ? mapStepTypeToFrontend(data.current_step.step_type, data.current_step.action_type)
      : undefined,
    current_stage_config: (data.current_step?.config as StageConfig | null) ?? undefined,
    current_stage_approver_labels: data.current_step?.approver_labels,
    current_stage_required: data.current_step?.required,
    stage_history: stageHistory,
    total_stages: (data.step_progress || []).length,
    stage_entered_at:
      (data.step_progress || []).find((sp: BackendStepProgressResponse) => sp.step_id === data.current_step_id)
        ?.entered_at || undefined,
    target_membership_type: mapDesiredMembershipType(data.desired_membership_type),
    form_submission_id: data.form_submission_id || undefined,
    status: extractStatus(data.status) as Applicant['status'],
    notes: data.notes || undefined,
    // The target role the transfer applies, and the lifecycle stamps the
    // drawer's banners and Details block read. Every one of these had a
    // reader and no producer until the columns landed.
    target_role_id: data.target_role_id || undefined,
    target_role_name: data.target_role_name || undefined,
    referral_source: data.referral_source || undefined,
    interest_reason: data.interest_reason || undefined,
    referred_by_name: data.referred_by_name || undefined,
    deactivated_at: data.deactivated_at || undefined,
    deactivated_reason: data.deactivated_reason || undefined,
    reactivated_at: data.reactivated_at || undefined,
    withdrawn_at: data.withdrawn_at || undefined,
    withdrawal_reason: data.withdrawal_reason || undefined,
    recruitment_hold: data.recruitment_hold || undefined,
    last_activity_at: data.updated_at,
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
}

/** Map a backend prospect list item to a frontend ApplicantListItem */
function mapProspectListToApplicantList(data: BackendProspectListResponse): ApplicantListItem {
  return {
    id: data.id,
    pipeline_id: data.pipeline_id ?? '',
    first_name: data.first_name,
    last_name: data.last_name,
    email: data.email,
    phone: data.phone || undefined,
    current_stage_id: data.current_step_id ?? '',
    current_stage_name: data.current_step_name || undefined,
    stage_entered_at: data.stage_entered_at ?? data.created_at,
    target_membership_type: mapDesiredMembershipType(data.desired_membership_type),
    status: extractStatus(data.status) as ApplicantListItem['status'],
    days_in_stage: data.days_in_stage,
    days_in_pipeline: data.days_in_pipeline,
    last_activity_at: data.updated_at ?? data.created_at,
    days_since_activity: data.days_since_activity,
    inactivity_alert_level: (data.inactivity_alert_level ?? 'normal') as InactivityAlertLevel,
    inactivity_timeout_days: data.inactivity_timeout_days ?? undefined,
    target_role_name: data.target_role_name || undefined,
    deactivated_at: data.deactivated_at || undefined,
    withdrawn_at: data.withdrawn_at || undefined,
    withdrawal_reason: data.withdrawal_reason || undefined,
    recruitment_hold: data.recruitment_hold || undefined,
    contact_change_pending: data.contact_change_pending ?? false,
    my_roles: data.my_roles?.length ? data.my_roles : undefined,
    created_at: data.created_at,
  };
}

/** Map a backend election package response to a frontend ElectionPackage */
export function mapElectionPackageResponse(data: BackendElectionPackageResponse): ElectionPackage {
  const snapshot = data.applicant_snapshot ?? {};
  const config = data.package_config ?? {};

  // Documents and stage history may live in the snapshot (populated at
  // package creation) or in package_config (if overridden later).
  // Prefer package_config when present, fall back to snapshot data.
  const snapshotDocs: ElectionPackage['documents'] = (snapshot.documents ?? []).map((d) => ({
    name: d.name,
    url: '',
  }));
  const snapshotStages: ElectionPackage['stage_summary'] = (snapshot.stage_history ?? []).map((s) => ({
    stage_name: s.stage_name,
    completed_at: s.completed_at,
  }));

  return {
    id: data.id,
    applicant_id: data.prospect_id,
    pipeline_id: data.pipeline_id ?? '',
    stage_id: data.step_id ?? '',
    applicant_name: `${snapshot.first_name ?? ''} ${snapshot.last_name ?? ''}`.trim(),
    applicant_email: snapshot.email,
    applicant_phone: snapshot.phone ?? snapshot.mobile,
    target_membership_type: mapDesiredMembershipType(snapshot.desired_membership_type),
    coordinator_notes: data.coordinator_notes || undefined,
    supporting_statement: config.supporting_statement,
    documents: config.documents ?? (snapshotDocs.length > 0 ? snapshotDocs : undefined),
    stage_summary: config.stage_summary ?? (snapshotStages.length > 0 ? snapshotStages : undefined),
    custom_fields: config.custom_fields,
    follow_up_forms: snapshot.follow_up_forms?.length ? snapshot.follow_up_forms : undefined,
    recommended_ballot_item: config.recommended_ballot_item,
    status: data.status,
    election_id: data.election_id || undefined,
    // All four describe the ballot, and ElectionPackageSection renders the
    // link only when `election_id && election_title` both survive the mapping.
    // Carrying the id alone left that guard permanently false, so no package
    // in any outcome state ever showed which ballot decided it.
    election_title: data.election_title || undefined,
    election_end_date: data.election_end_date || undefined,
    election_status: data.election_status || undefined,
    candidate_id: config.candidate_id,
    created_at: data.created_at,
    updated_at: data.updated_at,
    submitted_at: config.submitted_at,
    submitted_by: config.submitted_by,
  };
}

/** Map a backend pipeline stats response to a frontend PipelineStats */
function mapPipelineStatsResponse(data: BackendPipelineStatsResponse): PipelineStats {
  return {
    pipeline_id: data.pipeline_id,
    total_applicants: data.total_prospects ?? 0,
    active_applicants: data.active_count ?? 0,
    converted_count: data.transferred_count ?? 0,
    rejected_count: data.rejected_count ?? 0,
    withdrawn_count: data.withdrawn_count ?? 0,
    on_hold_count: data.on_hold_count ?? 0,
    inactive_count: data.inactive_count ?? 0,
    warning_count: data.warning_count ?? 0,
    avg_days_to_convert: data.avg_days_to_transfer ?? null,
    by_stage: (data.by_step || []).map((s) => ({
      stage_id: s.stage_id,
      stage_name: s.stage_name,
      count: s.count,
    })),
    conversion_rate: data.conversion_rate ?? null,
  };
}

/** Map a backend document response to a frontend ApplicantDocument */
function mapDocumentResponse(doc: BackendDocumentResponse, applicantId: string): ApplicantDocument {
  return {
    id: doc.id,
    applicant_id: doc.prospect_id,
    stage_id: doc.step_id ?? '',
    document_type: doc.document_type,
    file_name: doc.file_name,
    file_url: `/api/v1/prospective-members/prospects/${applicantId}/documents/${doc.id}/download`,
    file_size: doc.file_size,
    mime_type: doc.mime_type ?? '',
    uploaded_by: doc.uploaded_by ?? '',
    uploaded_by_applicant: doc.uploaded_by_applicant ?? false,
    uploaded_at: doc.created_at,
  };
}

// =============================================================================
// Recruitment Pause Service
// =============================================================================

export const recruitmentService = {
  async getStatus(pipelineId: string): Promise<RecruitmentStatus> {
    const response = await api.get<RecruitmentStatus>(
      `/prospective-members/pipelines/${pipelineId}/recruitment-status`
    );
    return response.data;
  },

  /** Pause recruitment, or change the message, mode or date of a pause in force. */
  async pause(pipelineId: string, data: RecruitmentPauseRequest): Promise<RecruitmentStatus> {
    const response = await api.post<RecruitmentStatus>(
      `/prospective-members/pipelines/${pipelineId}/recruitment-pause`,
      data
    );
    return response.data;
  },

  /**
   * Re-open recruitment. The held applications are released after the
   * response, so the counts returned are those held at the moment of
   * re-opening.
   */
  async reopen(pipelineId: string): Promise<RecruitmentStatus> {
    const response = await api.post<RecruitmentStatus>(
      `/prospective-members/pipelines/${pipelineId}/recruitment-reopen`
    );
    return response.data;
  },
};

// =============================================================================
// Pipeline Service
// =============================================================================

export const pipelineService = {
  async getPipelines(includeTemplates?: boolean): Promise<PipelineListItem[]> {
    const params: Record<string, unknown> = {};
    if (includeTemplates) params.include_templates = true;
    const response = await api.get<BackendPipelineListResponse[]>('/prospective-members/pipelines', { params });
    return asArray(response.data).map(mapPipelineListItem);
  },

  async getTemplates(): Promise<PipelineListItem[]> {
    const all = await this.getPipelines(true);
    return all.filter((p) => p.is_template);
  },

  async getPipeline(pipelineId: string): Promise<Pipeline> {
    const response = await api.get<BackendPipelineResponse>(`/prospective-members/pipelines/${pipelineId}`);
    return mapPipelineResponse(response.data);
  },

  async createPipeline(data: PipelineCreate): Promise<Pipeline> {
    const payload: Record<string, unknown> = {
      name: data.name,
      description: data.description,
      is_active: data.is_active ?? true,
      is_template: data.is_template ?? false,
      inactivity_config: data.inactivity_config,
    };
    if (data.auto_transfer_on_approval !== undefined)
      payload.auto_transfer_on_approval = data.auto_transfer_on_approval;
    const response = await api.post<BackendPipelineResponse>('/prospective-members/pipelines', payload);
    return mapPipelineResponse(response.data);
  },

  async updatePipeline(pipelineId: string, data: PipelineUpdate): Promise<Pipeline> {
    const payload: Record<string, unknown> = {};
    if (data.name !== undefined) payload.name = data.name;
    if (data.description !== undefined) payload.description = data.description;
    if (data.is_active !== undefined) payload.is_active = data.is_active;
    if (data.is_default !== undefined) payload.is_default = data.is_default;
    if (data.is_template !== undefined) payload.is_template = data.is_template;
    if (data.inactivity_config !== undefined) payload.inactivity_config = data.inactivity_config;
    if (data.conversion_config !== undefined) payload.conversion_config = data.conversion_config;
    if (data.public_status_enabled !== undefined) payload.public_status_enabled = data.public_status_enabled;
    if (data.public_show_future_stages !== undefined)
      payload.public_show_future_stages = data.public_show_future_stages;
    if (data.auto_transfer_on_approval !== undefined)
      payload.auto_transfer_on_approval = data.auto_transfer_on_approval;

    const response = await api.put<BackendPipelineResponse>(`/prospective-members/pipelines/${pipelineId}`, payload);
    return mapPipelineResponse(response.data);
  },

  async deletePipeline(pipelineId: string): Promise<void> {
    await api.delete(`/prospective-members/pipelines/${pipelineId}`);
  },

  async duplicatePipeline(pipelineId: string, name: string): Promise<Pipeline> {
    const response = await api.post<BackendPipelineResponse>(
      `/prospective-members/pipelines/${pipelineId}/duplicate`,
      null,
      { params: { name } }
    );
    return mapPipelineResponse(response.data);
  },

  async saveAsTemplate(pipelineId: string, name: string): Promise<Pipeline> {
    // Duplicate the pipeline and mark it as a template
    const duplicated = await this.duplicatePipeline(pipelineId, name);
    return this.updatePipeline(duplicated.id, { is_template: true, is_active: false });
  },

  /**
   * Pipeline counts for the stat header and the archive tab badges.
   *
   * `filters` narrows the counted population the same way it narrows
   * `getApplicants`, so the header cannot describe a different set of
   * applicants than the table beneath it. `status` is deliberately not passed
   * on: it filters the open-pipeline view alone, and counting through it would
   * zero the Rejected / Withdrawn / Converted badges this response feeds.
   */
  async getPipelineStats(
    pipelineId: string,
    filters?: Pick<ApplicantListFilters, 'search' | 'event_id' | 'assigned_to_me'>
  ): Promise<PipelineStats> {
    const response = await api.get<BackendPipelineStatsResponse>(`/prospective-members/pipelines/${pipelineId}/stats`, {
      params: {
        search: filters?.search,
        event_id: filters?.event_id,
        // Omitted rather than false, so the whole-pipeline request is unchanged.
        assigned_to_me: filters?.assigned_to_me ? true : undefined,
      },
    });
    return mapPipelineStatsResponse(response.data);
  },

  // Form validation for pipeline stages
  async validateFormForPipeline(formId: string): Promise<FormPipelineValidation> {
    const response = await api.get<FormPipelineValidation>(`/prospective-members/validate-form/${formId}`);
    return response.data;
  },

  // Stage management (backend calls these "steps")
  async addStage(pipelineId: string, data: PipelineStageCreate): Promise<PipelineStage> {
    const payload = mapStageCreateToBackend(data);
    const response = await api.post<BackendStepResponse>(`/prospective-members/pipelines/${pipelineId}/steps`, payload);
    return mapStepToStage(response.data);
  },

  async updateStage(pipelineId: string, stageId: string, data: PipelineStageUpdate): Promise<PipelineStage> {
    const payload = mapStageUpdateToBackend(data);
    // Backend uses PUT, not PATCH
    const response = await api.put<BackendStepResponse>(
      `/prospective-members/pipelines/${pipelineId}/steps/${stageId}`,
      payload
    );
    return mapStepToStage(response.data);
  },

  async deleteStage(pipelineId: string, stageId: string): Promise<void> {
    await api.delete(`/prospective-members/pipelines/${pipelineId}/steps/${stageId}`);
  },

  async reorderStages(pipelineId: string, stageIds: string[]): Promise<PipelineStage[]> {
    // Backend uses PUT and expects step_ids, not stage_ids
    const response = await api.put<BackendStepResponse[]>(
      `/prospective-members/pipelines/${pipelineId}/steps/reorder`,
      { step_ids: stageIds }
    );
    return asArray(response.data).map(mapStepToStage);
  },

  async updateInactivitySettings(pipelineId: string, config: InactivityConfig): Promise<Pipeline> {
    const response = await api.put<BackendPipelineResponse>(`/prospective-members/pipelines/${pipelineId}`, {
      inactivity_config: config,
    });
    return mapPipelineResponse(response.data);
  },

  async updateReportSettings(pipelineId: string, reportStageGroups: ReportStageGroup[]): Promise<Pipeline> {
    const response = await api.patch<BackendPipelineResponse>(
      `/prospective-members/pipelines/${pipelineId}/report-settings`,
      { report_stage_groups: reportStageGroups }
    );
    return mapPipelineResponse(response.data);
  },
};

// =============================================================================
// Applicant Service (backend calls these "prospects")
// =============================================================================

/** Shape of the paginated prospect list from the backend. */
interface BackendPaginatedProspectList {
  items: BackendProspectListResponse[];
  total: number;
  limit: number;
  offset: number;
}

export const applicantService = {
  /** What the caller may do with this applicant (roles and allowed actions). */
  async getMyAccess(applicantId: string): Promise<ProspectAccess> {
    const response = await api.get<ProspectAccess>(`/prospective-members/prospects/${applicantId}/my-access`);
    return { ...response.data, roles: asArray(response.data.roles) };
  },

  /**
   * The applicant's current Interview Requirement stage as the server grades
   * it, or null when they are not on one.
   */
  async getReferences(applicantId: string): Promise<ApplicantReferences> {
    const response = await api.get<ApplicantReferences>(`/prospective-members/prospects/${applicantId}/references`);
    return { ...response.data, references: asArray(response.data.references) };
  },

  async addReference(applicantId: string, data: ReferenceInput): Promise<ApplicantReference> {
    const response = await api.post<ApplicantReference>(
      `/prospective-members/prospects/${applicantId}/references`,
      data
    );
    return response.data;
  },

  async updateReference(applicantId: string, referenceId: string, data: ReferenceInput): Promise<ApplicantReference> {
    const response = await api.put<ApplicantReference>(
      `/prospective-members/prospects/${applicantId}/references/${referenceId}`,
      data
    );
    return response.data;
  },

  async deleteReference(applicantId: string, referenceId: string): Promise<void> {
    await api.delete(`/prospective-members/prospects/${applicantId}/references/${referenceId}`);
  },

  async getInterviewRequirement(applicantId: string): Promise<InterviewRequirementProgress | null> {
    const response = await api.get<InterviewRequirementProgress | null>(
      `/prospective-members/prospects/${applicantId}/interview-requirement`
    );
    const data = response.data;
    return data ? { ...data, positions: asArray(data.positions) } : null;
  },

  /**
   * The applicant's current Medical Screening stage as the server grades it,
   * or null when they are not on one.
   */
  async getMedicalRequirement(applicantId: string): Promise<MedicalRequirementProgress | null> {
    const response = await api.get<MedicalRequirementProgress | null>(
      `/prospective-members/prospects/${applicantId}/medical-requirement`
    );
    const data = response.data;
    return data ? { ...data, screenings: asArray(data.screenings) } : null;
  },

  /** The applicants the caller is assigned to, with their roles on each. */
  async getMyApplicants(): Promise<ApplicantListItem[]> {
    const response = await api.get<BackendProspectListResponse[]>('/prospective-members/my-applicants');
    return asArray(response.data).map(mapProspectListToApplicantList);
  },

  async getApplicants(params?: {
    filters?: ApplicantListFilters | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
    /**
     * Drop closed applications (rejected, withdrawn, inactive, converted).
     * The board and the applicant table set this: a rejected applicant is out
     * of the pipeline, not a card in the stage they were rejected at. The
     * archive tabs leave it off and filter to one closed status instead.
     */
    openOnly?: boolean | undefined;
  }): Promise<PaginatedApplicantList> {
    const page = params?.page ?? 1;
    const pageSize = params?.pageSize ?? 25;
    const offset = (page - 1) * pageSize;

    // Backend uses /prospects with limit/offset, not /applicants with page/page_size
    const response = await api.get<BackendPaginatedProspectList | BackendProspectListResponse[]>(
      '/prospective-members/prospects',
      {
        params: {
          pipeline_id: params?.filters?.pipeline_id,
          status: params?.filters?.status
            ? (FRONTEND_STATUS_TO_BACKEND[params.filters.status] ?? params.filters.status)
            : params?.filters?.status,
          search: params?.filters?.search,
          event_id: params?.filters?.event_id,
          // Omitted rather than sent as false, so the archive tabs' request
          // URLs (and their cache keys) are unchanged by this parameter.
          open_only: params?.openOnly ? true : undefined,
          assigned_to_me: params?.filters?.assigned_to_me ? true : undefined,
          limit: pageSize,
          offset,
        },
      }
    );

    // Backend returns { items, total, limit, offset } or a bare array
    const data = response.data;
    let items: BackendProspectListResponse[];
    let total: number;

    if (Array.isArray(data)) {
      items = data;
      total = data.length;
    } else if (data && 'items' in data && Array.isArray(data.items)) {
      items = data.items;
      total = data.total ?? items.length;
    } else {
      items = [];
      total = 0;
    }

    const mappedItems = items.map(mapProspectListToApplicantList);
    return {
      items: mappedItems,
      total,
      page,
      page_size: pageSize,
      total_pages: Math.max(1, Math.ceil(total / pageSize)),
    };
  },

  async getApplicant(applicantId: string): Promise<Applicant> {
    const response = await api.get<BackendProspectResponse>(`/prospective-members/prospects/${applicantId}`);
    return mapProspectToApplicant(response.data);
  },

  async createApplicant(data: ApplicantCreate): Promise<Applicant> {
    // Map frontend applicant create to backend prospect create. A create
    // payload omits a blank optional field rather than sending '' -- an empty
    // date_of_birth is a 422 on a date field (CLAUDE.md pitfall #1).
    const payload: Record<string, unknown> = {
      first_name: data.first_name,
      last_name: data.last_name,
      email: data.email,
      phone: data.phone?.trim() || undefined,
      date_of_birth: data.date_of_birth || undefined,
      pipeline_id: data.pipeline_id,
      desired_membership_type: data.target_membership_type,
      // The add form collects it; before this it was dropped here, so the
      // applicant was stored with no target role and converted without one.
      target_role_id: data.target_role_id || undefined,
      notes: data.notes?.trim() || undefined,
    };
    if (data.address) {
      payload.address_street = data.address.street?.trim() || undefined;
      payload.address_city = data.address.city?.trim() || undefined;
      payload.address_state = data.address.state?.trim() || undefined;
      payload.address_zip = data.address.zip_code?.trim() || undefined;
    }
    const response = await api.post<BackendProspectResponse>('/prospective-members/prospects', payload);
    return mapProspectToApplicant(response.data);
  },

  async updateApplicant(applicantId: string, data: ApplicantUpdate): Promise<Applicant> {
    // Map frontend field names to backend and use PUT
    const payload: Record<string, unknown> = {};
    if (data.first_name !== undefined) payload.first_name = data.first_name;
    if (data.last_name !== undefined) payload.last_name = data.last_name;
    if (data.email !== undefined) payload.email = data.email;
    if (data.phone !== undefined) payload.phone = data.phone;
    if (data.mobile !== undefined) payload.mobile = data.mobile;
    if (data.date_of_birth !== undefined) payload.date_of_birth = data.date_of_birth;
    if (data.target_membership_type !== undefined) payload.desired_membership_type = data.target_membership_type;
    // `!== undefined` rather than a truthiness test: null is the clear, and a
    // truthy check would drop it and leave the old role in place behind a
    // success toast.
    if (data.target_role_id !== undefined) payload.target_role_id = data.target_role_id;
    if (data.notes !== undefined) payload.notes = data.notes;
    if (data.status !== undefined) payload.status = data.status;
    if (data.address) {
      payload.address_street = data.address.street;
      payload.address_city = data.address.city;
      payload.address_state = data.address.state;
      payload.address_zip = data.address.zip_code;
    }
    // Backend uses PUT, not PATCH
    const response = await api.put<BackendProspectResponse>(`/prospective-members/prospects/${applicantId}`, payload);
    return mapProspectToApplicant(response.data);
  },

  async checkExisting(email: string, firstName?: string, lastName?: string): Promise<ExistingRecordCheck> {
    const params: Record<string, string> = { email };
    if (firstName) params.first_name = firstName;
    if (lastName) params.last_name = lastName;
    const response = await api.post<ExistingRecordCheck>('/prospective-members/prospects/check-existing', null, {
      params,
    });
    return response.data;
  },

  async getActivity(
    applicantId: string,
    limit?: number
  ): Promise<
    Array<{
      id: string;
      prospect_id: string;
      action: string;
      details: Record<string, unknown>;
      performed_by: string;
      performer_name: string;
      created_at: string;
    }>
  > {
    const params: Record<string, unknown> = {};
    if (limit) params.limit = limit;
    const response = await api.get<
      Array<{
        id: string;
        prospect_id: string;
        action: string;
        details: Record<string, unknown>;
        performed_by: string;
        performer_name: string;
        created_at: string;
      }>
    >(`/prospective-members/prospects/${applicantId}/activity`, { params });
    return response.data;
  },

  async completeStep(applicantId: string, stepId: string, notes?: string): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(
      `/prospective-members/prospects/${applicantId}/complete-step`,
      { step_id: stepId, notes }
    );
    return mapProspectToApplicant(response.data);
  },

  async skipStep(applicantId: string, notes?: string): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(
      `/prospective-members/prospects/${applicantId}/skip-step`,
      { notes }
    );
    return mapProspectToApplicant(response.data);
  },

  async advanceStage(applicantId: string, data?: AdvanceStageRequest): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(
      `/prospective-members/prospects/${applicantId}/advance`,
      data
        ? {
            notes: data.notes,
            ...(data.completed_items ? { completed_items: data.completed_items } : {}),
          }
        : {}
    );
    return mapProspectToApplicant(response.data);
  },

  /**
   * Advance several applicants in one request.
   *
   * Replaces a client-side loop that fired one request per applicant and
   * discarded each error, so a partial failure reported only a count. The
   * per-applicant results let the caller name who did not move.
   */
  async bulkAdvance(applicantIds: string[], notes?: string): Promise<BulkActionResult> {
    const response = await api.post<BulkActionResult>(
      '/prospective-members/prospects/bulk-advance',
      // Trim before coercing: `||` drops '' but a whitespace-only note is
      // truthy and would be persisted as blank text.
      { prospect_ids: applicantIds, notes: notes?.trim() || undefined }
    );
    return response.data;
  },

  /**
   * Set the status of several applicants in one request.
   *
   * The reason is recorded in each applicant's activity log; it does not
   * overwrite the coordinator notes field, which the previous client-side
   * bulk path did on every selected record.
   */
  async bulkSetStatus(
    applicantIds: string[],
    status: SettableApplicantStatus,
    reason?: string
  ): Promise<BulkActionResult> {
    const response = await api.post<BulkActionResult>('/prospective-members/prospects/bulk-status', {
      prospect_ids: applicantIds,
      status,
      reason: reason?.trim() || undefined,
    });
    return response.data;
  },

  async regressStage(applicantId: string, data?: AdvanceStageRequest): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(
      `/prospective-members/prospects/${applicantId}/regress`,
      data ? { notes: data.notes } : {}
    );
    return mapProspectToApplicant(response.data);
  },

  /**
   * Put an applicant who is on no stage back onto one.
   *
   * Recovery rather than movement: the server refuses an applicant who already
   * has a stage, so this is not a way past a stage's completion gate. Deleting
   * a pipeline's last stage is what leaves an applicant with none.
   */
  async assignStage(applicantId: string, stageId: string, notes?: string): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(
      `/prospective-members/prospects/${applicantId}/assign-stage`,
      { step_id: stageId, notes: notes?.trim() || undefined }
    );
    return mapProspectToApplicant(response.data);
  },

  /**
   * Change one applicant's status, recording `reason` in their activity log.
   *
   * These used to go through the update endpoint as `{ status, notes: reason }`,
   * which wrote the reason over the coordinator's notes — the same bug that
   * was fixed for the bulk path, still live on the single-record one. `notes`
   * is the coordinator's running record of the applicant; the reason for a
   * decision belongs in the activity log beside who made it and when.
   */
  async setApplicantStatus(applicantId: string, status: SettableApplicantStatus, reason?: string): Promise<Applicant> {
    const response = await api.post<BackendProspectResponse>(`/prospective-members/prospects/${applicantId}/status`, {
      status,
      reason: reason || undefined,
    });
    return mapProspectToApplicant(response.data);
  },

  async rejectApplicant(applicantId: string, reason?: string): Promise<Applicant> {
    return this.setApplicantStatus(applicantId, 'rejected', reason);
  },

  async putOnHold(applicantId: string, reason?: string): Promise<Applicant> {
    return this.setApplicantStatus(applicantId, 'on_hold', reason);
  },

  async withdrawApplicant(applicantId: string, data?: WithdrawApplicantRequest): Promise<Applicant> {
    return this.setApplicantStatus(applicantId, 'withdrawn', data?.reason);
  },

  async resumeApplicant(applicantId: string): Promise<Applicant> {
    return this.setApplicantStatus(applicantId, 'active');
  },

  async reactivateApplicant(applicantId: string, data?: ReactivateApplicantRequest): Promise<Applicant> {
    return this.setApplicantStatus(applicantId, 'active', data?.notes);
  },

  async getInactiveApplicants(params?: {
    pipeline_id?: string | undefined;
    search?: string | undefined;
    event_id?: string | undefined;
    assigned_to_me?: boolean | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  }): Promise<PaginatedApplicantList> {
    return this.getApplicants({
      filters: {
        pipeline_id: params?.pipeline_id,
        status: 'inactive',
        search: params?.search,
        event_id: params?.event_id,
        assigned_to_me: params?.assigned_to_me,
      },
      page: params?.page,
      pageSize: params?.pageSize,
    });
  },

  async getWithdrawnApplicants(params?: {
    pipeline_id?: string | undefined;
    search?: string | undefined;
    event_id?: string | undefined;
    assigned_to_me?: boolean | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  }): Promise<PaginatedApplicantList> {
    return this.getApplicants({
      filters: {
        pipeline_id: params?.pipeline_id,
        status: 'withdrawn',
        search: params?.search,
        event_id: params?.event_id,
        assigned_to_me: params?.assigned_to_me,
      },
      page: params?.page,
      pageSize: params?.pageSize,
    });
  },

  async getRejectedApplicants(params?: {
    pipeline_id?: string | undefined;
    search?: string | undefined;
    event_id?: string | undefined;
    assigned_to_me?: boolean | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  }): Promise<PaginatedApplicantList> {
    return this.getApplicants({
      filters: {
        pipeline_id: params?.pipeline_id,
        status: 'rejected',
        search: params?.search,
        event_id: params?.event_id,
        assigned_to_me: params?.assigned_to_me,
      },
      page: params?.page,
      pageSize: params?.pageSize,
    });
  },

  async getConvertedApplicants(params?: {
    pipeline_id?: string | undefined;
    search?: string | undefined;
    event_id?: string | undefined;
    assigned_to_me?: boolean | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  }): Promise<PaginatedApplicantList> {
    return this.getApplicants({
      filters: {
        pipeline_id: params?.pipeline_id,
        status: 'converted',
        search: params?.search,
        event_id: params?.event_id,
        assigned_to_me: params?.assigned_to_me,
      },
      page: params?.page,
      pageSize: params?.pageSize,
    });
  },

  async purgeInactiveApplicants(pipelineId: string, data: PurgeInactiveRequest): Promise<PurgeInactiveResponse> {
    const response = await api.post<{ purged_count: number; message: string }>(
      `/prospective-members/pipelines/${pipelineId}/purge-inactive`,
      {
        prospect_ids: data.applicant_ids,
        confirm: data.confirm,
      }
    );
    return {
      purged_count: response.data.purged_count,
      message: response.data.message,
    };
  },

  async convertToMember(applicantId: string, data: ConvertApplicantRequest): Promise<ConvertApplicantResponse> {
    // Class and status rather than the legacy membership_type: the pair can
    // say "probationary administrative", which the single value cannot.
    const payload: Record<string, unknown> = {
      send_welcome_email: data.send_welcome_email,
      member_class: data.member_class,
      member_status: data.member_status,
    };
    if (data.target_role_id) {
      payload.role_ids = [data.target_role_id];
    }
    if (data.middle_name) payload.middle_name = data.middle_name;
    if (data.hire_date) payload.hire_date = data.hire_date;
    if (data.rank) payload.rank = data.rank;
    if (data.station) payload.station = data.station;
    if (data.emergency_contacts?.length) payload.emergency_contacts = data.emergency_contacts;
    if (data.password) payload.password = data.password;
    const notes = data.notes?.trim() || undefined;
    if (notes) payload.notes = notes;
    if (data.confirm_name_match) payload.confirm_name_match = true;
    const response = await api.post<{
      user_id: string;
      message?: string;
      membership_number?: string | null;
      welcome_email_sent?: boolean;
      google_account?: ConvertGoogleAccountOutcome | null;
    }>(`/prospective-members/prospects/${applicantId}/transfer`, payload);
    return {
      applicant_id: applicantId,
      user_id: response.data.user_id,
      membership_type: data.target_membership_type,
      message: response.data.message ?? 'Transfer successful',
      membership_number: response.data.membership_number || undefined,
      welcome_email_sent: response.data.welcome_email_sent ?? false,
      google_account: response.data.google_account ?? undefined,
    };
  },

  async getDocuments(applicantId: string): Promise<ApplicantDocument[]> {
    const response = await api.get<BackendDocumentResponse[]>(
      `/prospective-members/prospects/${applicantId}/documents`
    );
    const docs = asArray(response.data);
    return docs.map((d) => mapDocumentResponse(d, applicantId));
  },

  async uploadDocument(
    applicantId: string,
    stageId: string,
    documentType: string,
    file: File
  ): Promise<ApplicantDocument> {
    // Client-side file validation
    if (file.size > FILE_UPLOAD_LIMITS.maxSizeBytes) {
      throw new Error(`File exceeds maximum size of ${FILE_UPLOAD_LIMITS.maxSizeLabel}`);
    }
    if (file.type && !(FILE_UPLOAD_LIMITS.allowedMimeTypes as readonly string[]).includes(file.type)) {
      throw new Error(
        `File type "${file.type}" is not allowed. Accepted: ${FILE_UPLOAD_LIMITS.allowedExtensions.join(', ')}`
      );
    }

    // Send the actual file as multipart/form-data; the backend stores the
    // bytes under the prospect's folder and re-validates the type via magic
    // bytes before recording the metadata.
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    if (stageId) formData.append('step_id', stageId);

    const response = await api.post<BackendDocumentResponse>(
      `/prospective-members/prospects/${applicantId}/documents`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return mapDocumentResponse(response.data, applicantId);
  },

  async deleteDocument(applicantId: string, documentId: string): Promise<void> {
    await api.delete(`/prospective-members/prospects/${applicantId}/documents/${documentId}`);
  },

  async getElectionPackage(applicantId: string): Promise<ElectionPackage | null> {
    try {
      const response = await api.get<BackendElectionPackageResponse>(
        `/prospective-members/prospects/${applicantId}/election-package`
      );
      return mapElectionPackageResponse(response.data);
    } catch (err: unknown) {
      if (err instanceof AxiosError && err.response?.status === 404) return null;
      throw err;
    }
  },

  async createElectionPackage(applicantId: string, data: ElectionPackageCreate): Promise<ElectionPackage> {
    const response = await api.post<BackendElectionPackageResponse>(
      `/prospective-members/prospects/${applicantId}/election-package`,
      {
        prospect_id: applicantId,
        pipeline_id: data.pipeline_id,
        step_id: data.stage_id,
        coordinator_notes: data.coordinator_notes,
        package_config: {
          supporting_statement: data.supporting_statement,
        },
      }
    );
    return mapElectionPackageResponse(response.data);
  },

  async updateElectionPackage(applicantId: string, data: ElectionPackageUpdate): Promise<ElectionPackage> {
    const payload: Record<string, unknown> = {};
    if (data.status !== undefined) payload.status = data.status;
    if (data.coordinator_notes !== undefined) payload.coordinator_notes = data.coordinator_notes;
    // Pack extra fields into package_config
    const configUpdates: Record<string, unknown> = {};
    if (data.supporting_statement !== undefined) configUpdates.supporting_statement = data.supporting_statement;
    if (data.custom_fields !== undefined) configUpdates.custom_fields = data.custom_fields;
    if (Object.keys(configUpdates).length > 0) payload.package_config = configUpdates;

    const response = await api.put<BackendElectionPackageResponse>(
      `/prospective-members/prospects/${applicantId}/election-package`,
      payload
    );
    return mapElectionPackageResponse(response.data);
  },

  async assignToElection(applicantId: string, electionId: string): Promise<ElectionPackage> {
    const response = await api.post<BackendElectionPackageResponse>(
      `/prospective-members/prospects/${applicantId}/election-package/assign`,
      { election_id: electionId }
    );
    return mapElectionPackageResponse(response.data);
  },
};

// =============================================================================
// Election Package Service (cross-module query for Elections module)
// =============================================================================

// =============================================================================
// Public Application Status (no auth required)
// =============================================================================

export const publicStatusService = {
  async getApplicationStatus(token: string): Promise<{
    first_name: string;
    last_name: string;
    status: string;
    current_stage_name?: string | undefined;
    pipeline_name?: string | undefined;
    total_stages: number | null;
    stage_timeline: { stage_name: string; status: string; completed_at?: string | undefined }[];
    applied_at?: string | undefined;
    current_stage_action?: CurrentStageAction | undefined;
    next_meeting?: NextMeeting | null | undefined;
    can_withdraw?: boolean | undefined;
  }> {
    const response = await axios.get<{
      first_name: string;
      last_name: string;
      status: string;
      current_stage_name?: string | undefined;
      pipeline_name?: string | undefined;
      total_stages: number | null;
      stage_timeline: { stage_name: string; status: string; completed_at?: string | undefined }[];
      applied_at?: string | undefined;
      current_stage_action?: CurrentStageAction | undefined;
      next_meeting?: NextMeeting | null | undefined;
      can_withdraw?: boolean | undefined;
    }>(`/api/public/v1/application-status/${token}`);
    return response.data;
  },

  /** A download link, not a request: the browser fetches the file itself. */
  nextMeetingCalendarUrl(token: string): string {
    return `/api/public/v1/application-status/${encodeURIComponent(token)}/next-meeting.ics`;
  },

  /** Upload a document the status page is asking the applicant for. */
  async uploadDocument(
    token: string,
    stageId: string,
    documentType: string,
    file: File
  ): Promise<{ status: string; message: string }> {
    const body = new FormData();
    body.append('stage_id', stageId);
    body.append('document_type', documentType);
    body.append('file', file);
    const response = await axios.post<{ status: string; message: string }>(
      `/api/public/v1/application-status/${encodeURIComponent(token)}/documents`,
      body
    );
    return response.data;
  },

  async withdrawApplication(token: string, reason?: string): Promise<{ status: string; message: string }> {
    const response = await axios.post<{ status: string; message: string }>(
      `/api/public/v1/application-status/${token}/withdraw`,
      { reason: reason || undefined }
    );
    return response.data;
  },
};

/**
 * The applicant's follow-up form, reached through the personal link a
 * Follow-up Form stage emails. Unauthenticated: the token is the credential,
 * so these use bare axios rather than the signed-in client.
 */
export const publicFollowUpFormService = {
  async getForm(token: string): Promise<PublicFollowUpForm> {
    const response = await axios.get<PublicFollowUpForm>(`/api/public/v1/follow-up-forms/${encodeURIComponent(token)}`);
    return response.data;
  },

  async saveDraft(token: string, data: Record<string, string>): Promise<{ draft_saved_at: string }> {
    const response = await axios.put<{ draft_saved_at: string }>(
      `/api/public/v1/follow-up-forms/${encodeURIComponent(token)}/draft`,
      { data }
    );
    return response.data;
  },

  async submit(token: string, data: Record<string, string>): Promise<{ submitted_at: string; message: string }> {
    const response = await axios.post<{ submitted_at: string; message: string }>(
      `/api/public/v1/follow-up-forms/${encodeURIComponent(token)}/submit`,
      { data }
    );
    return response.data;
  },
};

// =============================================================================
// Interview Service
// =============================================================================

export const interviewService = {
  async getInterviews(applicantId: string): Promise<Interview[]> {
    const response = await api.get<Interview[]>(`/prospective-members/prospects/${applicantId}/interviews`);
    return asArray(response.data);
  },

  async createInterview(applicantId: string, data: InterviewCreate): Promise<Interview> {
    const response = await api.post<Interview>(`/prospective-members/prospects/${applicantId}/interviews`, data);
    return response.data;
  },

  async updateInterview(interviewId: string, data: InterviewUpdate): Promise<Interview> {
    const response = await api.put<Interview>(`/prospective-members/interviews/${interviewId}`, data);
    return response.data;
  },

  async deleteInterview(interviewId: string): Promise<void> {
    await api.delete(`/prospective-members/interviews/${interviewId}`);
  },
};

// =============================================================================
// Event Link Service
// =============================================================================

/** Follow-up forms sent to an applicant by Follow-up Form stages. */
export const followUpFormService = {
  async list(applicantId: string): Promise<FollowUpFormRequest[]> {
    const response = await api.get<FollowUpFormRequest[]>(
      `/prospective-members/prospects/${applicantId}/follow-up-forms`
    );
    return asArray(response.data);
  },

  /** Send, or resend, a stage's form. A resend repeats the same link. */
  async send(applicantId: string, stepId: string): Promise<FollowUpFormRequest> {
    const response = await api.post<FollowUpFormRequest>(
      `/prospective-members/prospects/${applicantId}/follow-up-forms/${stepId}/send`
    );
    return response.data;
  },

  async reviewContactChange(applicantId: string, requestId: string): Promise<FollowUpFormRequest> {
    const response = await api.post<FollowUpFormRequest>(
      `/prospective-members/prospects/${applicantId}/follow-up-forms/${requestId}/review-contact-change`
    );
    return response.data;
  },

  /**
   * A submitted form's answers, for the Interview page. Sensitive ones reach
   * holders of sensitive_answers.view and, on this route only, the
   * applicant's assigned interviewers; anyone else sees them withheld.
   */
  async getInterviewAnswers(applicantId: string, requestId: string): Promise<FollowUpAnswers> {
    const response = await api.get<FollowUpAnswers>(
      `/prospective-members/prospects/${applicantId}/interview/follow-up-forms/${requestId}/answers`
    );
    return { ...response.data, answers: asArray(response.data.answers) };
  },

  /** A file or signature given on a follow-up form, by the same rules. */
  async getInterviewAnswerFile(applicantId: string, requestId: string, fieldId: string): Promise<Blob> {
    const response = await api.get<Blob>(
      `/prospective-members/prospects/${applicantId}/interview/follow-up-forms/${requestId}/answers/${fieldId}/file`,
      { responseType: 'blob', timeout: 0 }
    );
    return response.data;
  },
};

export const assignmentService = {
  async list(applicantId: string): Promise<ProspectAssignment[]> {
    const response = await api.get<ProspectAssignment[]>(`/prospective-members/prospects/${applicantId}/assignments`);
    return asArray(response.data);
  },

  /** Assign a member; assigning someone already assigned in that role changes nothing. */
  async add(applicantId: string, userId: string, role: AssignmentRole): Promise<ProspectAssignment> {
    const response = await api.post<ProspectAssignment>(`/prospective-members/prospects/${applicantId}/assignments`, {
      user_id: userId,
      role,
    });
    return response.data;
  },

  async remove(applicantId: string, assignmentId: string): Promise<void> {
    await api.delete(`/prospective-members/prospects/${applicantId}/assignments/${assignmentId}`);
  },
};

export const eventLinkService = {
  /**
   * Events that applicants are linked to, newest first, with their counts.
   * Only events something is actually linked to come back, so this is safe to
   * render straight into a dropdown.
   */
  async getSourceEvents(): Promise<ProspectSourceEvent[]> {
    const response = await api.get<ProspectSourceEvent[]>('/prospective-members/source-events');
    return asArray(response.data);
  },

  async getLinkedEvents(applicantId: string): Promise<ProspectEventLink[]> {
    const response = await api.get<ProspectEventLink[]>(`/prospective-members/prospects/${applicantId}/events`);
    return asArray(response.data);
  },

  async linkEvent(applicantId: string, eventId: string): Promise<ProspectEventLink> {
    const response = await api.post<ProspectEventLink>(`/prospective-members/prospects/${applicantId}/events`, {
      event_id: eventId,
    });
    return response.data;
  },

  async unlinkEvent(applicantId: string, linkId: string): Promise<void> {
    await api.delete(`/prospective-members/prospects/${applicantId}/events/${linkId}`);
  },
};

/**
 * Multi-Signer Approval sign-offs, for the officers a stage names.
 *
 * Neither call needs prospective_members access: the server lists and
 * accepts only the stages asking for a role the caller holds.
 */
export const signOffService = {
  async listMine(): Promise<PendingSignOff[]> {
    const response = await api.get<PendingSignOff[]>('/prospective-members/my-sign-offs');
    return response.data;
  },

  async sign(applicantId: string, stepId: string, role: string, notes?: string): Promise<SignOffResult> {
    const response = await api.post<SignOffResult>(`/prospective-members/prospects/${applicantId}/approve-step`, {
      step_id: stepId,
      role,
      notes,
    });
    return response.data;
  },
};

export const electionPackageService = {
  async getPendingPackages(pipelineId?: string): Promise<ElectionPackage[]> {
    const params: Record<string, string> = { status: 'ready' };
    if (pipelineId) params.pipeline_id = pipelineId;
    const response = await api.get<BackendElectionPackageResponse[]>('/prospective-members/election-packages', {
      params,
    });
    return asArray(response.data).map(mapElectionPackageResponse);
  },
};
