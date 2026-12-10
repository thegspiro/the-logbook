/**
 * trainingServices — extracted from services/api.ts
 */

import api from './apiClient';
import { enqueueGeneric } from '../utils/genericOfflineQueue';
import { newRequestId } from '../utils/requestId';
import { usePendingSyncStore } from '../stores/pendingSyncStore';
import { toAppError } from '../utils/errorHandling';
import { TRAINING_RECORDS_PAGE_SIZE } from '../constants/config';
import type {
  SkillTemplate,
  SkillTemplateCreate,
  SkillTemplateListItem,
  SkillSheetLibraryItem,
  SkillTemplateUpdate,
  SkillTest,
  SkillTestCreate,
  SkillTestListPage,
  SkillTestListParams,
  SkillTestUpdate,
  SkillTestViewer,
  SkillTestCandidate,
  SkillTestingSummary,
} from '../types/skillsTesting';
import type {
  CohortAdHocClassCreate,
  CohortClassReschedule,
  CohortMakeupCreate,
  CohortMemberAdd,
  CohortMissedClass,
  CohortMissedClassDecisionResult,
  CohortOperationResult,
  CohortSchedulePreviewRequest,
  CohortSchedulePreviewResponse,
  CohortShiftRequest,
  CourseClass,
  CourseClassAutofill,
  CourseClassCreate,
  CourseClassUpdate,
  CourseCohort,
  CourseLinkHistory,
  CourseLinkResult,
  CourseLinksView,
  CourseUnlinkResult,
  DoubleCreditPair,
  DoubleCreditView,
  CourseCohortClass,
  CourseCohortCreate,
  CourseCohortDetail,
  CourseCohortUpdate,
  BulkEnrollmentRequest,
  BulkEnrollmentResponse,
  BulkImportRequest,
  BulkImportResponse,
  ImportMatchedResponse,
  BulkTrainingRecordCreate,
  BulkTrainingRecordResult,
  CertAlertSettings,
  ComplianceSummary,
  ExternalCategoryMapping,
  ExternalCategoryMappingUpdate,
  ExternalCourseMapping,
  ExternalCourseMappingUpdate,
  ExternalTrainingImport,
  ExternalTrainingProvider,
  ExternalTrainingProviderCreate,
  ExternalTrainingProviderUpdate,
  ExternalTrainingSyncLog,
  ExternalUserMapping,
  ExternalUserMappingUpdate,
  HistoricalImportConfirmRequest,
  HistoricalImportParseResponse,
  HistoricalImportResult,
  ImportRecordRequest,
  MemberPeriodStatusResponse,
  MemberProgramProgress,
  ProgramBuildRequest,
  ProgramEnrollment,
  ProgramEnrollmentCreate,
  ProgramEnrollmentWithUser,
  MilestoneOptions,
  ProgramMilestone,
  ProgramMilestoneCreate,
  ProgramMilestoneUpdate,
  ProgramPhase,
  ProgramPhaseCreate,
  ProgramPhaseUpdate,
  MemberEligibility,
  ProgramRequirement,
  ProgramRequirementCreate,
  ProgramRequirementUpdate,
  ProgramWithDetails,
  SampleTemplateSummary,
  RegistryImportResult,
  ProgramImportPreview,
  ProgramImportResult,
  RegistryInfo,
  RegistryRequirementPreview,
  RequirementProgress,
  RequirementProgressRecord,
  RequirementProgressUpdate,
  SyncRequest,
  SyncResponse,
  ReportUploadResponse,
  TestConnectionResponse,
  TrainingCategory,
  TrainingCategoryCreate,
  TrainingCategoryUpdate,
  TrainingCourse,
  TrainingCourseCreate,
  TrainingCourseUpdate,
  TrainingProgram,
  TrainingProgramCreate,
  TrainingProgramUpdate,
  TrainingRecord,
  TrainingRecordCreate,
  TrainingRecordUpdate,
  TrainingReport,
  TrainingRequirement,
  TrainingRequirementCreate,
  TrainingRequirementDeletionImpact,
  TrainingRequirementEnhanced,
  TrainingRequirementEnhancedCreate,
  TrainingRequirementUpdate,
  UserTrainingStats,
  RequirementOverride,
  RequirementOverrideCreate,
  MandatoryTiersResponse,
  FileRemovalReason,
} from '../types/training';
import type { ComplianceMatrix, ExpiringCertification } from './communicationsServices';

export interface TrainingDashboardSummary {
  widget_metadata: Record<string, { module: 'training'; permission: 'training.manage' }>;
  stats: {
    total_members: number;
    tracked_members: number;
    /** Active requirements the department has defined; at zero the percentage is vacuous. */
    active_requirements: number;
    /** Setup progress, read by the dashboard's getting-started guide. */
    active_courses: number;
    training_sessions: number;
    active_programs: number;
    /** Members at least one requirement grades — the percentage's denominator. */
    graded_members?: number;
    /** Members no requirement grades; outside the percentage entirely. */
    not_applicable_members?: number;
    compliant_members: number;
    /** One decimal, as on the Admin hub. Null when no member is graded against anything. */
    compliance_percentage: number | null;
    expiring_count: number;
    completions_last_30_days: number;
    total_hours_this_year: number;
    average_hours_per_member: number;
  };
  expirations: Array<{
    id: string;
    member_id: string;
    member_name: string;
    course_name: string;
    expiration_date: string;
    days_left: number;
  }>;
  recent_completions: Array<{
    id: string;
    member_id: string;
    member_name: string;
    course_name: string;
    completion_date: string;
    hours_completed: number;
  }>;
  requirements: Array<{ id: string; name: string; due_date: string | null }>;
  members_needing_intervention: Array<{
    member_id: string;
    member_name: string;
    unmet_count: number;
    requirement_id: string;
  }>;
  upcoming_session_capacity: Array<{
    session_id: string;
    title: string;
    start_datetime: string;
    capacity: number;
    registered: number;
    remaining: number;
  }>;
  pending_validation: { count: number };
  requirements_at_risk: Array<{
    requirement_id: string;
    name: string;
    members_at_risk: number;
    applicable_members: number;
  }>;
}
import type {
  TrainingSessionResponse,
  TrainingSessionLinkageUpdate,
  TrainingSessionAttach,
  TrainingApprovalSummary,
  TrainingApprovalData,
  TrainingApprovalSubmit,
} from './adminServices';

export const trainingService = {
  async getDashboardSummary(expirationDays = 90): Promise<TrainingDashboardSummary> {
    const response = await api.get<TrainingDashboardSummary>('/training/dashboard-summary', {
      params: { expiration_days: expirationDays },
    });
    return response.data;
  },
  /**
   * Get all training courses. `withClasses` keeps only courses with at least
   * one class on their syllabus: the ones a cohort can be generated from.
   */
  async getCourses(
    activeOnly: boolean = true,
    options: { withClasses?: boolean | undefined } = {}
  ): Promise<TrainingCourse[]> {
    const response = await api.get<TrainingCourse[]>('/training/courses', {
      params: { active_only: activeOnly, ...(options.withClasses ? { with_classes: true } : {}) },
    });
    return asArray(response.data);
  },

  /**
   * Get a specific course
   */
  async getCourse(courseId: string): Promise<TrainingCourse> {
    const response = await api.get<TrainingCourse>(`/training/courses/${courseId}`);
    return response.data;
  },

  /**
   * Create a new course
   */
  async createCourse(course: TrainingCourseCreate): Promise<TrainingCourse> {
    const response = await api.post<TrainingCourse>('/training/courses', course);
    return response.data;
  },

  /**
   * Update a course
   */
  async updateCourse(courseId: string, updates: TrainingCourseUpdate): Promise<TrainingCourse> {
    const response = await api.patch<TrainingCourse>(`/training/courses/${courseId}`, updates);
    return response.data;
  },

  /**
   * The names training records with no library course carry, with a
   * suggested course for each.
   */
  async getCourseLinks(params: {
    search?: string | undefined;
    offset: number;
    limit: number;
  }): Promise<CourseLinksView> {
    const response = await api.get<CourseLinksView>('/training/course-links', { params });
    return response.data;
  },

  /** Link every unlinked record carrying a name to a library course. */
  async linkCourseName(key: string, courseId: string): Promise<CourseLinkResult> {
    const response = await api.post<CourseLinkResult>('/training/course-links', { key, course_id: courseId });
    return response.data;
  },

  /** The department's course links, newest first. */
  async getCourseLinkHistory(params: { offset: number; limit: number }): Promise<CourseLinkHistory> {
    const response = await api.get<CourseLinkHistory>('/training/course-links/history', { params });
    return response.data;
  },

  /** Put a link's records back as they were before it. */
  async undoCourseLink(linkId: string): Promise<CourseUnlinkResult> {
    const response = await api.post<CourseUnlinkResult>(`/training/course-links/${linkId}/undo`);
    return response.data;
  },

  /** Possible double credit an officer has yet to decide, oldest first. */
  async getDoubleCredit(): Promise<DoubleCreditView> {
    const response = await api.get<DoubleCreditView>('/training/double-credit');
    return response.data;
  },

  /** Decide both records of a possible double credit stand. */
  async keepBothDoubleCredit(flagId: string): Promise<DoubleCreditPair> {
    const response = await api.post<DoubleCreditPair>(`/training/double-credit/${flagId}/keep-both`);
    return response.data;
  },

  /** Link every name that has a suggested course to it. */
  async linkSuggestedCourseNames(): Promise<CourseLinkResult> {
    const response = await api.post<CourseLinkResult>('/training/course-links/link-suggested');
    return response.data;
  },

  /**
   * Get every training record matching the filters.
   *
   * The endpoint serves at most TRAINING_RECORDS_PAGE_SIZE records a request
   * (TR2-2), so this walks the pages until a short one. Every caller lists one
   * member's history and builds stats and tables from the whole of it; a
   * single capped request would truncate those silently for a long career.
   */
  async getRecords(params?: {
    user_id?: string;
    status?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<TrainingRecord[]> {
    const records: TrainingRecord[] = [];
    for (let skip = 0; ; skip += TRAINING_RECORDS_PAGE_SIZE) {
      const response = await api.get<TrainingRecord[]>('/training/records', {
        params: { ...params, skip, limit: TRAINING_RECORDS_PAGE_SIZE },
      });
      const page = asArray(response.data);
      records.push(...page);
      if (page.length < TRAINING_RECORDS_PAGE_SIZE) return records;
    }
  },

  /**
   * Create a training record
   */
  async createRecord(record: TrainingRecordCreate): Promise<TrainingRecord> {
    const response = await api.post<TrainingRecord>('/training/records', record);
    return response.data;
  },

  /**
   * Create training records for multiple members at once (bulk)
   */
  async createRecordsBulk(payload: BulkTrainingRecordCreate): Promise<BulkTrainingRecordResult> {
    const response = await api.post<BulkTrainingRecordResult>('/training/records/bulk', payload);
    return response.data;
  },

  /**
   * Import training records from a CSV file
   */
  async importCSV(
    file: File
  ): Promise<{ success: number; failed: number; errors: Array<{ row: number; error: string }> }> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<{ success: number; failed: number; errors: Array<{ row: number; error: string }> }>(
      '/training/records/import-csv',
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  /**
   * Update a training record. The member is told what changed; `reason`, when
   * given, is included in that notice.
   */
  async updateRecord(recordId: string, updates: TrainingRecordUpdate, reason?: string): Promise<TrainingRecord> {
    const response = await api.patch<TrainingRecord>(`/training/records/${recordId}`, updates, {
      params: reason ? { reason } : undefined,
    });
    return response.data;
  },

  /**
   * Void a training record: it stops counting but stays in the member's
   * history, marked voided. The reason is required and is shown to the member.
   */
  async voidRecord(recordId: string, reason: string): Promise<void> {
    await api.delete(`/training/records/${recordId}`, { params: { reason } });
  },

  /**
   * Get training requirements
   */
  async getRequirements(params?: { year?: number; active_only?: boolean }): Promise<TrainingRequirement[]> {
    const response = await api.get<TrainingRequirement[]>('/training/requirements', { params });
    return asArray(response.data);
  },

  /**
   * Create a training requirement
   */
  async createRequirement(requirement: TrainingRequirementCreate): Promise<TrainingRequirement> {
    const response = await api.post<TrainingRequirement>('/training/requirements', requirement);
    return response.data;
  },

  /**
   * Update a training requirement
   */
  async updateRequirement(requirementId: string, updates: TrainingRequirementUpdate): Promise<TrainingRequirement> {
    const response = await api.patch<TrainingRequirement>(`/training/requirements/${requirementId}`, updates);
    return response.data;
  },

  /**
   * What uses a training requirement, so the delete dialog can say what a
   * delete would do to it
   */
  async getRequirementDeletionImpact(requirementId: string): Promise<TrainingRequirementDeletionImpact> {
    const response = await api.get<TrainingRequirementDeletionImpact>(
      `/training/requirements/${requirementId}/deletion-impact`
    );
    return response.data;
  },

  /**
   * Delete a training requirement. The backend deactivates one that is still
   * in use, unless `permanent` is set, which deletes it regardless and removes
   * or unlinks every record that references it.
   */
  async deleteRequirement(requirementId: string, options?: { permanent?: boolean }): Promise<void> {
    if (options?.permanent) {
      await api.delete(`/training/requirements/${requirementId}`, { params: { permanent: true } });
      return;
    }
    await api.delete(`/training/requirements/${requirementId}`);
  },

  // ==================== Training Categories ====================

  /**
   * Get all training categories
   */
  async getCategories(activeOnly: boolean = true): Promise<TrainingCategory[]> {
    const response = await api.get<TrainingCategory[]>('/training/categories', {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  /**
   * Get a specific category
   */
  async getCategory(categoryId: string): Promise<TrainingCategory> {
    const response = await api.get<TrainingCategory>(`/training/categories/${categoryId}`);
    return response.data;
  },

  /**
   * Create a new training category
   */
  async createCategory(category: TrainingCategoryCreate): Promise<TrainingCategory> {
    const response = await api.post<TrainingCategory>('/training/categories', category);
    return response.data;
  },

  /**
   * Update a training category
   */
  async updateCategory(categoryId: string, updates: TrainingCategoryUpdate): Promise<TrainingCategory> {
    const response = await api.patch<TrainingCategory>(`/training/categories/${categoryId}`, updates);
    return response.data;
  },

  /**
   * Delete a training category (soft delete)
   */
  async deleteCategory(categoryId: string): Promise<void> {
    await api.delete(`/training/categories/${categoryId}`);
  },

  /**
   * Get training statistics for a user
   */
  async getUserStats(userId: string): Promise<UserTrainingStats> {
    const response = await api.get<UserTrainingStats>(`/training/stats/user/${userId}`);
    return response.data;
  },

  /**
   * Get compliance summary for a member's profile card
   */
  async getComplianceSummary(userId: string): Promise<ComplianceSummary> {
    const response = await api.get<ComplianceSummary>(`/training/compliance-summary/${userId}`);
    return response.data;
  },

  /**
   * Generate a training report
   */
  async generateReport(userId: string, startDate: string, endDate: string): Promise<TrainingReport> {
    const response = await api.get<TrainingReport>(`/training/reports/user/${userId}`, {
      params: { start_date: startDate, end_date: endDate },
    });
    return response.data;
  },

  /**
   * Get requirement progress for a user
   */
  async getRequirementProgress(userId: string, year?: number): Promise<RequirementProgress[]> {
    const response = await api.get<RequirementProgress[]>(`/training/requirements/progress/${userId}`, {
      params: { year },
    });
    return asArray(response.data);
  },

  /**
   * Get expiring certifications
   */
  async getExpiringCertifications(daysAhead: number = 90): Promise<TrainingRecord[]> {
    const response = await api.get<TrainingRecord[]>('/training/certifications/expiring', {
      params: { days_ahead: daysAhead },
    });
    return asArray(response.data);
  },

  async getComplianceMatrix(): Promise<ComplianceMatrix> {
    const response = await api.get<ComplianceMatrix>('/training/compliance-matrix');
    return response.data;
  },

  /** The Chief's overrides of a session-attendance requirement, revoked ones included. */
  async listRequirementOverrides(requirementId: string): Promise<RequirementOverride[]> {
    const response = await api.get<RequirementOverride[]>(`/training/requirements/${requirementId}/overrides`);
    return response.data;
  },

  /** Record a Chief's override; refused unless the caller holds a Chief position. */
  async grantRequirementOverride(
    requirementId: string,
    override: RequirementOverrideCreate
  ): Promise<RequirementOverride> {
    const response = await api.post<RequirementOverride>(`/training/requirements/${requirementId}/overrides`, override);
    return response.data;
  },

  /** Revoke a Chief's override; the record stays, marked revoked. */
  async revokeRequirementOverride(requirementId: string, overrideId: string): Promise<RequirementOverride> {
    const response = await api.post<RequirementOverride>(
      `/training/requirements/${requirementId}/overrides/${overrideId}/revoke`
    );
    return response.data;
  },

  /**
   * Per-member training activity within a selected period plus current
   * compliance standing. Dates are ISO (YYYY-MM-DD).
   */
  async getMemberPeriodStatus(startDate: string, endDate: string): Promise<MemberPeriodStatusResponse> {
    const response = await api.get<MemberPeriodStatusResponse>('/training/records/member-status', {
      params: { start_date: startDate, end_date: endDate },
    });
    return response.data;
  },

  async getExpiringCertificationsDetailed(days: number = 90): Promise<ExpiringCertification[]> {
    const response = await api.get<ExpiringCertification[]>('/training/expiring-certifications', {
      params: { days },
    });
    return asArray(response.data);
  },

  async getCertAlertSettings(): Promise<CertAlertSettings> {
    const response = await api.get<CertAlertSettings>('/training/certifications/alert-settings');
    return response.data;
  },

  async updateCertAlertSettings(settings: CertAlertSettings): Promise<CertAlertSettings> {
    const response = await api.put<CertAlertSettings>('/training/certifications/alert-settings', settings);
    return response.data;
  },

  // ==================== Historical Training Import ====================

  async parseHistoricalImport(
    file: File,
    matchBy: 'email' | 'membership_number' = 'membership_number'
  ): Promise<HistoricalImportParseResponse> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<HistoricalImportParseResponse>('/training/import/parse', formData, {
      params: { match_by: matchBy },
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  async confirmHistoricalImport(request: HistoricalImportConfirmRequest): Promise<HistoricalImportResult> {
    const response = await api.post<HistoricalImportResult>('/training/import/confirm', request);
    return response.data;
  },
};

// ==================== External Training Integration Service ====================

export const externalTrainingService = {
  // ==================== Providers ====================

  /**
   * Get all external training providers
   */
  async getProviders(activeOnly: boolean = true): Promise<ExternalTrainingProvider[]> {
    const response = await api.get<ExternalTrainingProvider[]>('/training/external/providers', {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  /**
   * Get a specific provider
   */
  async getProvider(providerId: string): Promise<ExternalTrainingProvider> {
    const response = await api.get<ExternalTrainingProvider>(`/training/external/providers/${providerId}`);
    return response.data;
  },

  /**
   * Create a new external training provider
   */
  async createProvider(provider: ExternalTrainingProviderCreate): Promise<ExternalTrainingProvider> {
    const response = await api.post<ExternalTrainingProvider>('/training/external/providers', provider);
    return response.data;
  },

  /**
   * Update an external training provider
   */
  async updateProvider(providerId: string, updates: ExternalTrainingProviderUpdate): Promise<ExternalTrainingProvider> {
    const response = await api.patch<ExternalTrainingProvider>(`/training/external/providers/${providerId}`, updates);
    return response.data;
  },

  /**
   * Delete an external training provider (soft delete)
   */
  async deleteProvider(providerId: string): Promise<void> {
    await api.delete(`/training/external/providers/${providerId}`);
  },

  /**
   * Test provider connection
   */
  async testConnection(providerId: string): Promise<TestConnectionResponse> {
    const response = await api.post<TestConnectionResponse>(`/training/external/providers/${providerId}/test`);
    return response.data;
  },

  // ==================== Sync Operations ====================

  /**
   * Trigger a sync operation
   */
  async triggerSync(providerId: string, request: SyncRequest): Promise<SyncResponse> {
    const response = await api.post<SyncResponse>(`/training/external/providers/${providerId}/sync`, request);
    return response.data;
  },

  /**
   * Upload a Target Solutions completions report (CSV) by hand. Completions
   * are keyed by Transcript ID, so one already synced is never added twice.
   */
  async uploadReport(providerId: string, file: File): Promise<ReportUploadResponse> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<ReportUploadResponse>(
      `/training/external/providers/${providerId}/upload-report`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
    return response.data;
  },

  /**
   * Get a provider's course ids, the library course each maps to, and a
   * suggestion for the unmapped ones
   */
  async getCourseMappings(providerId: string): Promise<ExternalCourseMapping[]> {
    const response = await api.get<ExternalCourseMapping[]>(
      `/training/external/providers/${providerId}/course-mappings`
    );
    return response.data;
  },

  /**
   * Map a provider course to a library course (null unmaps). Training records
   * already imported from the course move with it.
   */
  async updateCourseMapping(
    providerId: string,
    mappingId: string,
    updates: ExternalCourseMappingUpdate
  ): Promise<ExternalCourseMapping> {
    const response = await api.patch<ExternalCourseMapping>(
      `/training/external/providers/${providerId}/course-mappings/${mappingId}`,
      updates
    );
    return response.data;
  },

  /**
   * Get sync logs for a provider
   */
  async getSyncLogs(providerId: string, limit: number = 20): Promise<ExternalTrainingSyncLog[]> {
    const response = await api.get<ExternalTrainingSyncLog[]>(`/training/external/providers/${providerId}/sync-logs`, {
      params: { limit },
    });
    return asArray(response.data);
  },

  /**
   * Fetch training categories from the external provider and create mappings
   */
  async syncCategories(
    providerId: string
  ): Promise<{ success: boolean; message: string; created: number; existing: number }> {
    const response = await api.post<{ success: boolean; message: string; created: number; existing: number }>(
      `/training/external/providers/${providerId}/sync-categories`
    );
    return response.data;
  },

  // ==================== Category Mappings ====================

  /**
   * Get category mappings for a provider
   */
  async getCategoryMappings(providerId: string, unmappedOnly: boolean = false): Promise<ExternalCategoryMapping[]> {
    const response = await api.get<ExternalCategoryMapping[]>(
      `/training/external/providers/${providerId}/category-mappings`,
      { params: { unmapped_only: unmappedOnly } }
    );
    return asArray(response.data);
  },

  /**
   * Update a category mapping
   */
  async updateCategoryMapping(
    providerId: string,
    mappingId: string,
    updates: ExternalCategoryMappingUpdate
  ): Promise<ExternalCategoryMapping> {
    const response = await api.patch<ExternalCategoryMapping>(
      `/training/external/providers/${providerId}/category-mappings/${mappingId}`,
      updates
    );
    return response.data;
  },

  // ==================== User Mappings ====================

  /**
   * Get user mappings for a provider
   */
  async getUserMappings(providerId: string, unmappedOnly: boolean = false): Promise<ExternalUserMapping[]> {
    const response = await api.get<ExternalUserMapping[]>(`/training/external/providers/${providerId}/user-mappings`, {
      params: { unmapped_only: unmappedOnly },
    });
    return asArray(response.data);
  },

  /**
   * Update a user mapping
   */
  async updateUserMapping(
    providerId: string,
    mappingId: string,
    updates: ExternalUserMappingUpdate
  ): Promise<ExternalUserMapping> {
    const response = await api.patch<ExternalUserMapping>(
      `/training/external/providers/${providerId}/user-mappings/${mappingId}`,
      updates
    );
    return response.data;
  },

  // ==================== Imported Records ====================

  /**
   * Get imported records for a provider
   */
  async getImportedRecords(
    providerId: string,
    params?: {
      status?: string;
      sync_log_id?: string;
      limit?: number;
      offset?: number;
    }
  ): Promise<ExternalTrainingImport[]> {
    const response = await api.get<ExternalTrainingImport[]>(`/training/external/providers/${providerId}/imports`, {
      params,
    });
    return asArray(response.data);
  },

  /**
   * Import a single record
   */
  async importRecord(
    providerId: string,
    importId: string,
    request: ImportRecordRequest
  ): Promise<ExternalTrainingImport> {
    const response = await api.post<ExternalTrainingImport>(
      `/training/external/providers/${providerId}/imports/${importId}/import`,
      request
    );
    return response.data;
  },

  /**
   * Bulk import records
   */
  async bulkImport(providerId: string, request: BulkImportRequest): Promise<BulkImportResponse> {
    const response = await api.post<BulkImportResponse>(
      `/training/external/providers/${providerId}/imports/bulk`,
      request
    );
    return response.data;
  },

  /**
   * Import every pending record whose member is already mapped
   */
  async importMatched(providerId: string): Promise<ImportMatchedResponse> {
    const response = await api.post<ImportMatchedResponse>(
      `/training/external/providers/${providerId}/imports/import-matched`
    );
    return response.data;
  },
};

export const trainingProgramService = {
  // ==================== Training Requirements ====================

  /**
   * Get enhanced training requirements with filters
   */
  async getRequirementsEnhanced(params?: {
    source?: string;
    registry_name?: string;
    requirement_type?: string;
    position?: string;
  }): Promise<TrainingRequirementEnhanced[]> {
    const response = await api.get<TrainingRequirementEnhanced[]>('/training/programs/requirements', { params });
    return asArray(response.data);
  },

  /**
   * Get a specific enhanced requirement
   */
  async getRequirementEnhanced(requirementId: string): Promise<TrainingRequirementEnhanced> {
    const response = await api.get<TrainingRequirementEnhanced>(`/training/programs/requirements/${requirementId}`);
    return response.data;
  },

  /**
   * Create an enhanced training requirement
   */
  async createRequirementEnhanced(
    requirement: TrainingRequirementEnhancedCreate
  ): Promise<TrainingRequirementEnhanced> {
    const response = await api.post<TrainingRequirementEnhanced>('/training/programs/requirements', requirement);
    return response.data;
  },

  /**
   * Update an enhanced training requirement
   */
  async updateRequirementEnhanced(
    requirementId: string,
    updates: Partial<TrainingRequirementEnhancedCreate>
  ): Promise<TrainingRequirementEnhanced> {
    const response = await api.patch<TrainingRequirementEnhanced>(
      `/training/programs/requirements/${requirementId}`,
      updates
    );
    return response.data;
  },

  // ==================== Training Programs ====================

  /**
   * Get all training programs
   */
  async getPrograms(params?: {
    target_position?: string;
    is_template?: boolean;
    /** Also return deactivated programs (`active: false`). */
    include_inactive?: boolean;
  }): Promise<TrainingProgram[]> {
    const response = await api.get<TrainingProgram[]>('/training/programs/programs', { params });
    return asArray(response.data);
  },

  /**
   * Get a program with full details
   */
  async getProgram(programId: string): Promise<ProgramWithDetails> {
    const response = await api.get<ProgramWithDetails>(`/training/programs/programs/${programId}`);
    return response.data;
  },

  /**
   * Create a new training program
   */
  async createProgram(program: TrainingProgramCreate): Promise<TrainingProgram> {
    const response = await api.post<TrainingProgram>('/training/programs/programs', program);
    return response.data;
  },

  /**
   * Update a program's own fields (name, description, structure, limits, active…).
   */
  async updateProgram(programId: string, updates: TrainingProgramUpdate): Promise<TrainingProgram> {
    const response = await api.patch<TrainingProgram>(`/training/programs/programs/${programId}`, updates);
    return response.data;
  },

  /**
   * Permanently delete a program and everything under it. Irreversible.
   */
  async deleteProgram(programId: string): Promise<void> {
    await api.delete(`/training/programs/programs/${programId}`);
  },

  /**
   * Create a program with all phases, requirements, and milestones atomically.
   * The whole structure is persisted in one backend transaction, so a failure
   * part-way can't leave an orphaned, half-built program behind.
   */
  async buildProgram(payload: ProgramBuildRequest): Promise<TrainingProgram> {
    const response = await api.post<TrainingProgram>('/training/programs/programs/build', payload);
    return response.data;
  },

  /**
   * List the built-in sample program templates (firefighter/EMT recruit school,
   * new-member orientation) available to add to the department.
   */
  async getSampleTemplates(): Promise<SampleTemplateSummary[]> {
    const response = await api.get<SampleTemplateSummary[]>('/training/programs/sample-templates');
    return asArray(response.data);
  },

  /**
   * Add a built-in sample template to the org (an editable, department-owned copy).
   */
  async instantiateSampleTemplate(
    templateKey: string,
    options?: { name?: string; is_template?: boolean }
  ): Promise<TrainingProgram> {
    const response = await api.post<TrainingProgram>(
      `/training/programs/sample-templates/${templateKey}/instantiate`,
      options ?? {}
    );
    return response.data;
  },

  // ==================== Program Phases ====================

  /**
   * Get phases for a program
   */
  async getProgramPhases(programId: string): Promise<ProgramPhase[]> {
    const response = await api.get<ProgramPhase[]>(`/training/programs/programs/${programId}/phases`);
    return asArray(response.data);
  },

  /**
   * Create a program phase
   */
  async createProgramPhase(programId: string, phase: ProgramPhaseCreate): Promise<ProgramPhase> {
    const response = await api.post<ProgramPhase>(`/training/programs/programs/${programId}/phases`, phase);
    return response.data;
  },

  /** Update a phase's name / description / time limit / manual-advance flag. */
  async updateProgramPhase(programId: string, phaseId: string, updates: ProgramPhaseUpdate): Promise<ProgramPhase> {
    const response = await api.patch<ProgramPhase>(
      `/training/programs/programs/${programId}/phases/${phaseId}`,
      updates
    );
    return response.data;
  },

  /** Delete a phase (auto-cleans enrolled members' progress for it). */
  async deleteProgramPhase(programId: string, phaseId: string): Promise<void> {
    await api.delete(`/training/programs/programs/${programId}/phases/${phaseId}`);
  },

  /** Renumber phases to match the given order (1-based). */
  async reorderProgramPhases(programId: string, phaseIds: string[]): Promise<ProgramPhase[]> {
    const response = await api.post<ProgramPhase[]>(`/training/programs/programs/${programId}/phases/reorder`, {
      phase_ids: phaseIds,
    });
    return asArray(response.data);
  },

  // ==================== Program Requirements ====================

  /**
   * Get requirements for a program
   */
  async getProgramRequirements(programId: string, phaseId?: string): Promise<ProgramRequirement[]> {
    const response = await api.get<ProgramRequirement[]>(`/training/programs/programs/${programId}/requirements`, {
      params: { phase_id: phaseId },
    });
    return asArray(response.data);
  },

  /**
   * Add a requirement to a program
   */
  async addProgramRequirement(programId: string, requirement: ProgramRequirementCreate): Promise<ProgramRequirement> {
    const response = await api.post<ProgramRequirement>(
      `/training/programs/programs/${programId}/requirements`,
      requirement
    );
    return response.data;
  },

  /**
   * Update a program↔requirement link (e.g. toggle Required / prerequisite / order).
   */
  async updateProgramRequirement(
    programId: string,
    programRequirementId: string,
    updates: ProgramRequirementUpdate
  ): Promise<ProgramRequirement> {
    const response = await api.patch<ProgramRequirement>(
      `/training/programs/programs/${programId}/requirements/${programRequirementId}`,
      updates
    );
    return response.data;
  },

  /** Remove a requirement from a program (auto-cleans enrolled members' progress). */
  async removeProgramRequirement(programId: string, programRequirementId: string): Promise<void> {
    await api.delete(`/training/programs/programs/${programId}/requirements/${programRequirementId}`);
  },

  /** Set the display order of a program's requirement links. */
  async reorderProgramRequirements(programId: string, programRequirementIds: string[]): Promise<ProgramRequirement[]> {
    const response = await api.post<ProgramRequirement[]>(
      `/training/programs/programs/${programId}/requirements/reorder`,
      { program_requirement_ids: programRequirementIds }
    );
    return asArray(response.data);
  },

  // ==================== Program Milestones ====================

  /**
   * Create a program milestone
   */
  async createMilestone(programId: string, milestone: ProgramMilestoneCreate): Promise<ProgramMilestone> {
    const response = await api.post<ProgramMilestone>(`/training/programs/programs/${programId}/milestones`, milestone);
    return response.data;
  },

  /** Update a milestone's name / description / threshold / message. */
  async updateMilestone(
    programId: string,
    milestoneId: string,
    updates: ProgramMilestoneUpdate
  ): Promise<ProgramMilestone> {
    const response = await api.patch<ProgramMilestone>(
      `/training/programs/programs/${programId}/milestones/${milestoneId}`,
      updates
    );
    return response.data;
  },

  /** Courses, tests, positions and members the milestone editor offers. */
  async getMilestoneOptions(): Promise<MilestoneOptions> {
    const response = await api.get<MilestoneOptions>('/training/programs/milestone-options');
    return response.data;
  },

  /** Delete a milestone. */
  async deleteMilestone(programId: string, milestoneId: string): Promise<void> {
    await api.delete(`/training/programs/programs/${programId}/milestones/${milestoneId}`);
  },

  // ==================== Program Enrollments ====================

  /**
   * Enroll a member in a program
   */
  async enrollMember(enrollment: ProgramEnrollmentCreate): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>('/training/programs/enrollments', enrollment);
    return response.data;
  },

  /**
   * Get current user's enrollments
   */
  async getMyEnrollments(status?: string): Promise<ProgramEnrollment[]> {
    const response = await api.get<ProgramEnrollment[]>('/training/programs/enrollments/me', {
      params: { status },
    });
    return asArray(response.data);
  },

  /**
   * Get enrollments for a specific user
   */
  async getUserEnrollments(userId: string, status?: string): Promise<ProgramEnrollment[]> {
    const response = await api.get<ProgramEnrollment[]>(`/training/programs/enrollments/user/${userId}`, {
      params: { status },
    });
    return asArray(response.data);
  },

  /**
   * Get all enrollments for a program, each enriched with the member's name.
   * Powers the program detail view's Enrollments tab.
   */
  async getProgramEnrollments(programId: string, status?: string): Promise<ProgramEnrollmentWithUser[]> {
    const response = await api.get<ProgramEnrollmentWithUser[]>(
      `/training/programs/programs/${programId}/enrollments`,
      { params: { status } }
    );
    return asArray(response.data);
  },

  /**
   * Get detailed enrollment progress
   */
  async getEnrollmentProgress(enrollmentId: string): Promise<MemberProgramProgress> {
    const response = await api.get<MemberProgramProgress>(`/training/programs/enrollments/${enrollmentId}`);
    return response.data;
  },

  // ==================== Progress Tracking ====================

  /**
   * Update requirement progress
   */
  async updateProgress(progressId: string, updates: RequirementProgressUpdate): Promise<RequirementProgressRecord> {
    const response = await api.patch<RequirementProgressRecord>(`/training/programs/progress/${progressId}`, updates);
    return response.data;
  },

  /** Reset one requirement's progress to not-started (new recert cycle). */
  async resetProgress(progressId: string): Promise<RequirementProgressRecord> {
    const response = await api.post<RequirementProgressRecord>(`/training/programs/progress/${progressId}/reset`);
    return response.data;
  },

  /** Reset a member's whole enrollment — new cycle across all requirements. */
  async resetEnrollment(enrollmentId: string): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>(`/training/programs/enrollments/${enrollmentId}/reset`);
    return response.data;
  },

  /**
   * Put an expired enrollment back to active, optionally on a new deadline —
   * an officer granting an extension. The member's finished requirements are
   * untouched.
   */
  async reopenEnrollment(enrollmentId: string, targetCompletionDate?: string): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>(
      `/training/programs/enrollments/${enrollmentId}/reopen`,
      // `||` not `??`: a cleared date input is '', which must be omitted, not
      // sent as an empty string for the API to reject.
      { target_completion_date: targetCompletionDate || undefined }
    );
    return response.data;
  },

  /** Auto-reset every enrollment whose stored recert deadline has passed. */
  async runDueRecertResets(): Promise<{ reset_count: number }> {
    const response = await api.post<{ reset_count: number }>('/training/programs/recert/run-due');
    return response.data;
  },

  /** Apply an approved training record toward a specific pipeline requirement. */
  async applyTrainingRecord(recordId: string, programId: string, requirementId: string): Promise<{ applied: boolean }> {
    const response = await api.post<{ applied: boolean }>('/training/programs/apply-training-record', {
      record_id: recordId,
      program_id: programId,
      requirement_id: requirementId,
    });
    return response.data;
  },

  /**
   * Withdraw from a program enrollment (soft — kept for history, drops off the
   * active dashboard). A member can withdraw their own; officers can withdraw
   * anyone's.
   */
  async withdrawEnrollment(enrollmentId: string, reason?: string): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>(
      `/training/programs/enrollments/${enrollmentId}/withdraw`,
      reason ? { reason } : {}
    );
    return response.data;
  },

  /**
   * Officer marks a member's whole enrollment complete by hand (active or
   * on-hold only). The reason is required and audited with the number of
   * required items still unmet; completion runs the same notice and EVOC
   * handling as an automatic one. Requires training.manage.
   */
  async completeEnrollment(enrollmentId: string, reason: string): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>(`/training/programs/enrollments/${enrollmentId}/complete`, {
      reason,
    });
    return response.data;
  },

  /**
   * Advance an enrollment to the next phase of a phased program.
   * By default the current phase must be complete; pass force to override.
   */
  async advancePhase(enrollmentId: string, force = false): Promise<ProgramEnrollment> {
    const response = await api.post<ProgramEnrollment>(
      `/training/programs/enrollments/${enrollmentId}/advance-phase`,
      null,
      { params: { force } }
    );
    return response.data;
  },

  // ==================== Program Duplication ====================

  /**
   * Duplicate a program with all phases, requirements, and milestones
   */
  async duplicateProgram(
    programId: string,
    newName: string,
    incrementVersion: boolean = true
  ): Promise<TrainingProgram> {
    const response = await api.post<TrainingProgram>(`/training/programs/programs/${programId}/duplicate`, null, {
      params: { new_name: newName, increment_version: incrementVersion },
    });
    return response.data;
  },

  // ==================== Export / Import ====================

  async exportProgram(programId: string): Promise<Record<string, unknown>> {
    const response = await api.get<Record<string, unknown>>(`/training/programs/programs/${programId}/export`);
    return response.data;
  },

  /**
   * Validate an exported program file and report what importing it would
   * create, without creating anything.
   */
  async previewProgramImport(data: Record<string, unknown>): Promise<ProgramImportPreview> {
    const response = await api.post<ProgramImportPreview>('/training/programs/programs/import', data, {
      params: { dry_run: true },
    });
    return response.data;
  },

  async importProgram(data: Record<string, unknown>): Promise<ProgramImportResult> {
    const response = await api.post<ProgramImportResult>('/training/programs/programs/import', data);
    return response.data;
  },

  // ==================== Bulk Enrollment ====================

  /**
   * Enroll multiple members in a program
   */
  async bulkEnrollMembers(programId: string, request: BulkEnrollmentRequest): Promise<BulkEnrollmentResponse> {
    const response = await api.post<BulkEnrollmentResponse>(
      `/training/programs/programs/${programId}/bulk-enroll`,
      request
    );
    return response.data;
  },

  /**
   * Per-member enrollment eligibility for a program (eligible / already
   * enrolled / missing prerequisite / concurrent-block), eligible first.
   */
  async getEnrollmentEligibility(programId: string): Promise<MemberEligibility[]> {
    const response = await api.get<MemberEligibility[]>(`/training/programs/programs/${programId}/eligibility`);
    return asArray(response.data);
  },

  // ==================== Registry Import ====================

  /**
   * List available registries with metadata
   */
  async getRegistries(): Promise<RegistryInfo[]> {
    const response = await api.get<RegistryInfo[]>('/training/programs/requirements/registries');
    return asArray(response.data);
  },

  /**
   * Preview a registry's requirements so the user can pick which to import.
   */
  async previewRegistry(registryName: string): Promise<RegistryRequirementPreview[]> {
    const response = await api.get<RegistryRequirementPreview[]>(
      `/training/programs/requirements/registries/${registryName}/preview`
    );
    return asArray(response.data);
  },

  /**
   * Import requirements from a registry. Pass `registryCodes` to import only
   * those; omit it to import the whole registry.
   */
  async importRegistry(
    registryName: string,
    options?: { registryCodes?: string[]; skipExisting?: boolean }
  ): Promise<RegistryImportResult> {
    const response = await api.post<RegistryImportResult>(`/training/programs/requirements/import/${registryName}`, {
      registry_codes: options?.registryCodes,
      skip_existing: options?.skipExisting ?? true,
    });
    return response.data;
  },
};

export const trainingSessionService = {
  async getCalendar(params?: {
    start_after?: string;
    start_before?: string;
    training_type?: string;
    include_finalized?: boolean;
  }): Promise<TrainingSessionResponse[]> {
    const response = await api.get<TrainingSessionResponse[]>('/training/sessions/calendar', { params });
    return asArray(response.data);
  },

  /**
   * Who the given session-attendance requirements grade, as an event's
   * "Mandatory for", for the form to pre-fill. The backend projects each
   * requirement's member types onto the department's tiers
   * (`mandatory_tiers_for_requirements`); the form does not translate them.
   */
  async getMandatoryTiers(requirementIds: string[]): Promise<MandatoryTiersResponse> {
    const response = await api.post<MandatoryTiersResponse>('/training/sessions/mandatory-tiers', {
      requirement_ids: requirementIds,
    });
    return response.data;
  },

  /**
   * The training session attached to an event, or null when the event has
   * none (a plain event, or one created before training sessions existed).
   *
   * The server answers `200` with a `null` body for "none". The 404 branch is
   * for a backend that has not been updated yet, so a frontend deployed first
   * keeps working through a rolling upgrade.
   */
  async getSessionByEvent(eventId: string): Promise<TrainingSessionResponse | null> {
    try {
      const response = await api.get<TrainingSessionResponse | null>(`/training/sessions/by-event/${eventId}`);
      return response.data ?? null;
    } catch (err: unknown) {
      if (toAppError(err).status === 404) return null;
      throw err;
    }
  },

  /**
   * Update a session's requirement/program links.
   *
   * An update payload, so blanks must travel as explicit `null` to clear a
   * link — an omitted key means "leave this alone" on the backend. Callers
   * should send every linkage field the form owns on each save.
   */
  async updateSessionLinkage(
    sessionId: string,
    updates: TrainingSessionLinkageUpdate
  ): Promise<TrainingSessionResponse> {
    const response = await api.patch<TrainingSessionResponse>(`/training/sessions/${sessionId}`, updates);
    return response.data;
  },

  /**
   * Replace the attendance requirements a session counts toward; an empty
   * list makes it optional. Allowed after attendance is finalized, since it
   * changes only how the session is graded.
   */
  async setAttendanceRequirements(sessionId: string, requirementIds: string[]): Promise<TrainingSessionResponse> {
    const response = await api.put<TrainingSessionResponse>(`/training/sessions/${sessionId}/attendance-requirements`, {
      requirement_ids: requirementIds,
    });
    return response.data;
  },

  async finalizeSession(sessionId: string): Promise<{ message: string; approval_id: string }> {
    const response = await api.post<{ message: string; approval_id: string }>(
      `/training/sessions/${sessionId}/finalize`
    );
    return response.data;
  },

  /**
   * Reopen a finalized session for corrections. Requires
   * `events.reopen_attendance`; any approval still outstanding has its emailed
   * token expired, so re-finalizing issues a fresh one.
   */
  async reopenSession(sessionId: string, reason?: string): Promise<TrainingSessionResponse> {
    const response = await api.post<TrainingSessionResponse>(`/training/sessions/${sessionId}/reopen`, {
      reason: reason?.trim() || undefined,
    });
    return response.data;
  },

  /**
   * Attach training details to an existing Training event (one made from
   * Events). Refused with 409 once attendance is finalized, or when the event
   * already has details.
   */
  async attachSession(eventId: string, details: TrainingSessionAttach): Promise<TrainingSessionResponse> {
    const response = await api.post<TrainingSessionResponse>(`/training/sessions/by-event/${eventId}`, details);
    return response.data;
  },

  /**
   * Where the event's training approval stands, or null when it has none.
   * Carries the approval link's token only for a caller who may approve.
   *
   * The server answers `200` with a `null` body for "none"; the 404 branch is
   * for a backend that has not been updated yet (see getSessionByEvent).
   */
  async getApprovalSummary(eventId: string): Promise<TrainingApprovalSummary | null> {
    try {
      const response = await api.get<TrainingApprovalSummary | null>(`/training/sessions/by-event/${eventId}/approval`);
      return response.data ?? null;
    } catch (err: unknown) {
      if (toAppError(err).status === 404) return null;
      throw err;
    }
  },

  async getApprovalData(token: string): Promise<TrainingApprovalData> {
    const response = await api.get<TrainingApprovalData>(`/training/sessions/approve/${token}`);
    return response.data;
  },

  async submitApproval(token: string, data: TrainingApprovalSubmit): Promise<{ message: string; status: string }> {
    const response = await api.post<{ message: string; status: string }>(`/training/sessions/approve/${token}`, data);
    return response.data;
  },
};

// ============================================
// Training Submissions Service
// ============================================

import type {
  CrewBatchApproveResult,
  CrewRecordingContext,
  CrewShiftOption,
  CrewTrainingCreate,
  CrewTrainingResult,
  SelfReportConfig,
  SelfReportConfigUpdate,
  SubmissionAttachment,
  TrainingSubmission,
  TrainingSubmissionCreate,
  TrainingSubmissionUpdate,
  SubmissionReviewRequest,
} from '../types/training';
import { asArray } from '../utils/asArray';

/** What a route needs to name one attachment entry. */
export interface AttachmentEntryRef {
  index: number;
  id?: string | null | undefined;
}

/**
 * The path segment naming an attachment entry: its id when it has one, which
 * stays put when an earlier entry is removed, so a repeated removal or a list
 * held across one still names the same file. The index is the fallback for an
 * entry stored before ids existed.
 */
function attachmentSegment(attachment: AttachmentEntryRef): string {
  return attachment.id ? encodeURIComponent(attachment.id) : String(attachment.index);
}

export const trainingSubmissionService = {
  // Config
  async getConfig(): Promise<SelfReportConfig> {
    const response = await api.get<SelfReportConfig>('/training/submissions/config');
    return response.data;
  },

  async updateConfig(updates: SelfReportConfigUpdate): Promise<SelfReportConfig> {
    const response = await api.put<SelfReportConfig>('/training/submissions/config', updates);
    return response.data;
  },

  // Member submissions
  async createSubmission(input: TrainingSubmissionCreate): Promise<TrainingSubmission> {
    // Chosen once, before the first attempt: a queued copy is resent whenever
    // an answer goes missing, and the server stores a repeat of this key once.
    const data: TrainingSubmissionCreate = { ...input, client_request_id: input.client_request_id || newRequestId() };
    // If the device is offline, persist the submission to IndexedDB so it
    // syncs when connectivity returns. This is the most-used action in the
    // product and must never silently drop because of weak station wifi.
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueueGeneric('training-submission', '/training/submissions', data, `Training: ${data.course_name}`);
      void usePendingSyncStore.getState().refresh();
      // Caller expects a TrainingSubmission. Synthesise an optimistic
      // record so UIs that update immediately don't crash. The real
      // server-assigned id replaces this when the queued request flushes.
      return {
        ...(data as unknown as TrainingSubmission),
        id: 'pending-sync',
        status: 'pending_review',
        offline_pending: true,
      } as unknown as TrainingSubmission;
    }
    const response = await api.post<TrainingSubmission>('/training/submissions', data);
    return response.data;
  },

  /**
   * Create a submission and attach its certificate in one request.
   *
   * Uploading afterwards cannot work for a submission the department
   * auto-approves: it is frozen the moment it exists and its training record
   * has already been copied from it, so the evidence has to arrive with the
   * row that routing sees.
   */
  async createSubmissionWithAttachment(data: TrainingSubmissionCreate, file: File): Promise<TrainingSubmission> {
    const formData = new FormData();
    formData.append('payload', JSON.stringify(data));
    formData.append('file', file);
    const response = await api.post<TrainingSubmission>('/training/submissions/with-attachment', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  async getMySubmissions(status?: string): Promise<TrainingSubmission[]> {
    const response = await api.get<TrainingSubmission[]>('/training/submissions/my', {
      params: status ? { status } : undefined,
    });
    return asArray(response.data);
  },

  async getSubmission(submissionId: string): Promise<TrainingSubmission> {
    const response = await api.get<TrainingSubmission>(`/training/submissions/${submissionId}`);
    return response.data;
  },

  async updateSubmission(submissionId: string, updates: TrainingSubmissionUpdate): Promise<TrainingSubmission> {
    const response = await api.patch<TrainingSubmission>(`/training/submissions/${submissionId}`, updates);
    return response.data;
  },

  async deleteSubmission(submissionId: string): Promise<void> {
    await api.delete(`/training/submissions/${submissionId}`);
  },

  /** Hand a saved draft to the department. Routing (review vs auto-approve) is
   *  decided server-side at this point, not when the draft was saved. */
  async submitDraft(submissionId: string): Promise<TrainingSubmission> {
    const response = await api.post<TrainingSubmission>(`/training/submissions/${submissionId}/submit`);
    return response.data;
  },

  // Certificate attachments
  async uploadAttachment(
    submissionId: string,
    file: File
  ): Promise<{ submission_id: string; attachments: SubmissionAttachment[] }> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<{ submission_id: string; attachments: SubmissionAttachment[] }>(
      `/training/submissions/${submissionId}/attachments`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  async getAttachments(submissionId: string): Promise<SubmissionAttachment[]> {
    const response = await api.get<{ submission_id: string; attachments: SubmissionAttachment[] }>(
      `/training/submissions/${submissionId}/attachments`
    );
    return asArray(response.data?.attachments);
  },

  async deleteAttachment(submissionId: string, attachment: AttachmentEntryRef): Promise<void> {
    await api.delete(`/training/submissions/${submissionId}/attachments/${attachmentSegment(attachment)}`);
  },

  getAttachmentDownloadUrl(submissionId: string, attachment: AttachmentEntryRef): string {
    return `/api/v1/training/submissions/${submissionId}/attachments/${attachmentSegment(attachment)}/download`;
  },

  // Officer review
  async getPendingSubmissions(): Promise<TrainingSubmission[]> {
    const response = await api.get<TrainingSubmission[]>('/training/submissions/pending');
    return asArray(response.data);
  },

  async getPendingCount(): Promise<{ pending_count: number }> {
    const response = await api.get<{ pending_count: number }>('/training/submissions/pending/count');
    return response.data;
  },

  async getAllSubmissions(params?: {
    status?: string | undefined;
    user_id?: string;
    limit?: number;
    offset?: number;
  }): Promise<TrainingSubmission[]> {
    const response = await api.get<TrainingSubmission[]>('/training/submissions/all', { params });
    return asArray(response.data);
  },

  async reviewSubmission(submissionId: string, review: SubmissionReviewRequest): Promise<TrainingSubmission> {
    const response = await api.post<TrainingSubmission>(`/training/submissions/${submissionId}/review`, review);
    return response.data;
  },

  // Crew-recorded training
  async getCrewRecordingContext(): Promise<CrewRecordingContext> {
    const response = await api.get<CrewRecordingContext>('/training/submissions/crew/context');
    return response.data;
  },

  async getCrewShiftOptions(shiftDate: string): Promise<CrewShiftOption[]> {
    const response = await api.get<CrewShiftOption[]>('/training/submissions/crew/shifts', {
      params: { shift_date: shiftDate },
    });
    return asArray(response.data);
  },

  async recordCrewTraining(data: CrewTrainingCreate): Promise<CrewTrainingResult> {
    const response = await api.post<CrewTrainingResult>('/training/submissions/crew', data);
    return response.data;
  },

  async approveCrewBatch(batchId: string, reviewerNotes?: string): Promise<CrewBatchApproveResult> {
    const response = await api.post<CrewBatchApproveResult>(`/training/submissions/crew/${batchId}/approve`, {
      reviewer_notes: reviewerNotes,
    });
    return response.data;
  },
};

// ============================================
// Shift Evaluation Templates Service
// ============================================

export const shiftEvaluationTemplateService = {
  async list(): Promise<import('../types/training').ShiftEvaluationTemplate[]> {
    const response = await api.get<import('../types/training').ShiftEvaluationTemplate[]>(
      '/training/shift-evaluation-templates'
    );
    return asArray(response.data);
  },

  async get(templateId: string): Promise<import('../types/training').ShiftEvaluationTemplate> {
    const response = await api.get<import('../types/training').ShiftEvaluationTemplate>(
      `/training/shift-evaluation-templates/${templateId}`
    );
    return response.data;
  },

  /** An unsaved starting point for the editor. */
  async getExample(): Promise<import('../types/training').ShiftEvaluationTemplateWrite> {
    const response = await api.get<import('../types/training').ShiftEvaluationTemplateWrite>(
      '/training/shift-evaluation-templates/example'
    );
    return response.data;
  },

  async create(
    body: import('../types/training').ShiftEvaluationTemplateWrite
  ): Promise<import('../types/training').ShiftEvaluationTemplate> {
    const response = await api.post<import('../types/training').ShiftEvaluationTemplate>(
      '/training/shift-evaluation-templates',
      body
    );
    return response.data;
  },

  async update(
    templateId: string,
    body: import('../types/training').ShiftEvaluationTemplateWrite
  ): Promise<import('../types/training').ShiftEvaluationTemplate> {
    const response = await api.put<import('../types/training').ShiftEvaluationTemplate>(
      `/training/shift-evaluation-templates/${templateId}`,
      body
    );
    return response.data;
  },

  async remove(templateId: string): Promise<void> {
    await api.delete(`/training/shift-evaluation-templates/${templateId}`);
  },

  async getSettings(): Promise<import('../types/training').ShiftEvaluationSettings> {
    const response = await api.get<import('../types/training').ShiftEvaluationSettings>(
      '/training/shift-evaluation-templates/settings'
    );
    return response.data;
  },

  async updateSettings(
    updates: import('../types/training').ShiftEvaluationSettingsUpdate
  ): Promise<import('../types/training').ShiftEvaluationSettings> {
    const response = await api.patch<import('../types/training').ShiftEvaluationSettings>(
      '/training/shift-evaluation-templates/settings',
      updates
    );
    return response.data;
  },
};

// ============================================
// Shift Evaluations Service
// ============================================

const evaluationPath = (shiftId: string, memberId: string, scopeKey: string) =>
  `/training/shift-evaluations/shifts/${encodeURIComponent(shiftId)}/members/${encodeURIComponent(
    memberId
  )}/${encodeURIComponent(scopeKey)}`;

export const shiftEvaluationService = {
  /** Who on a shift needs an evaluation, and where each one stands. */
  async getRoster(shiftId: string): Promise<import('../types/training').ShiftEvaluationRoster> {
    const response = await api.get<import('../types/training').ShiftEvaluationRoster>(
      `/training/shift-evaluations/shifts/${encodeURIComponent(shiftId)}`
    );
    return response.data;
  },

  async getForm(
    shiftId: string,
    memberId: string,
    scopeKey: string,
    templateId?: string
  ): Promise<import('../types/training').ShiftEvaluationFormResponse> {
    const response = await api.get<import('../types/training').ShiftEvaluationFormResponse>(
      evaluationPath(shiftId, memberId, scopeKey),
      templateId ? { params: { template_id: templateId } } : undefined
    );
    return response.data;
  },

  async save(
    shiftId: string,
    memberId: string,
    scopeKey: string,
    body: import('../types/training').ShiftEvaluationSaveBody
  ): Promise<import('../types/training').ShiftEvaluationDetail> {
    const response = await api.put<import('../types/training').ShiftEvaluationDetail>(
      evaluationPath(shiftId, memberId, scopeKey),
      body
    );
    return response.data;
  },

  async get(evaluationId: string): Promise<import('../types/training').ShiftEvaluationDetail> {
    const response = await api.get<import('../types/training').ShiftEvaluationDetail>(
      `/training/shift-evaluations/${encodeURIComponent(evaluationId)}`
    );
    return response.data;
  },

  /** The evaluations a logged outside shift calls for (training.manage). */
  async getOutsideRoster(entryId: string): Promise<import('../types/training').ShiftEvaluationRoster> {
    const response = await api.get<import('../types/training').ShiftEvaluationRoster>(
      `/training/shift-evaluations/external/${encodeURIComponent(entryId)}`
    );
    return response.data;
  },

  async getOutsideForm(
    entryId: string,
    scopeKey: string,
    templateId?: string
  ): Promise<import('../types/training').ShiftEvaluationFormResponse> {
    const response = await api.get<import('../types/training').ShiftEvaluationFormResponse>(
      `/training/shift-evaluations/external/${encodeURIComponent(entryId)}/${encodeURIComponent(scopeKey)}`,
      templateId ? { params: { template_id: templateId } } : undefined
    );
    return response.data;
  },

  async saveOutside(
    entryId: string,
    scopeKey: string,
    body: import('../types/training').ShiftEvaluationSaveBody
  ): Promise<import('../types/training').ShiftEvaluationDetail> {
    const response = await api.put<import('../types/training').ShiftEvaluationDetail>(
      `/training/shift-evaluations/external/${encodeURIComponent(entryId)}/${encodeURIComponent(scopeKey)}`,
      body
    );
    return response.data;
  },

  /** The open preceptor link for a logged outside shift, or null. */
  async getPreceptorLink(entryId: string): Promise<import('../types/training').PreceptorLink | null> {
    const response = await api.get<import('../types/training').PreceptorLink | null>(
      `/training/shift-evaluations/preceptor-links/${encodeURIComponent(entryId)}`
    );
    return response.data ?? null;
  },

  /** A new preceptor link, revoking the open one; emailed when an address is given. */
  async createPreceptorLink(
    entryId: string,
    preceptorEmail?: string
  ): Promise<import('../types/training').PreceptorLink> {
    const response = await api.post<import('../types/training').PreceptorLink>(
      `/training/shift-evaluations/preceptor-links/${encodeURIComponent(entryId)}`,
      preceptorEmail ? { preceptor_email: preceptorEmail } : {}
    );
    return response.data;
  },

  async sendPreceptorLink(entryId: string, preceptorEmail: string): Promise<import('../types/training').PreceptorLink> {
    const response = await api.post<import('../types/training').PreceptorLink>(
      `/training/shift-evaluations/preceptor-links/${encodeURIComponent(entryId)}/send`,
      { preceptor_email: preceptorEmail }
    );
    return response.data;
  },

  async revokePreceptorLink(entryId: string): Promise<void> {
    await api.delete(`/training/shift-evaluations/preceptor-links/${encodeURIComponent(entryId)}`);
  },

  /** Logged outside shifts whose evaluation is missing or unfinished. */
  async listOutsideOutstanding(): Promise<import('../types/training').OutsideShiftAwaitingEvaluation[]> {
    const response = await api.get<import('../types/training').OutsideShiftAwaitingEvaluation[]>(
      '/training/shift-evaluations/external/outstanding'
    );
    return asArray(response.data);
  },

  /** The caller's own submitted evaluations they may see yet. */
  async listMine(): Promise<import('../types/training').ShiftEvaluationDetail[]> {
    const response = await api.get<import('../types/training').ShiftEvaluationDetail[]>(
      '/training/shift-evaluations/mine'
    );
    return asArray(response.data);
  },
};

// ============================================
// Shift Completion Reports Service
// ============================================

export const trainingModuleConfigService = {
  async getConfig(): Promise<import('../types/training').TrainingModuleConfig> {
    const response = await api.get<import('../types/training').TrainingModuleConfig>('/training/module-config/config');
    return response.data;
  },

  async updateConfig(
    updates: Partial<import('../types/training').TrainingModuleConfig>
  ): Promise<import('../types/training').TrainingModuleConfig> {
    const response = await api.put<import('../types/training').TrainingModuleConfig>(
      '/training/module-config/config',
      updates
    );
    return response.data;
  },

  async getVisibility(): Promise<import('../types/training').MemberVisibility> {
    const response = await api.get<import('../types/training').MemberVisibility>('/training/module-config/visibility');
    return response.data;
  },

  async getMyTraining(): Promise<import('../types/training').MyTrainingSummary> {
    const response = await api.get<import('../types/training').MyTrainingSummary>(
      '/training/module-config/my-training'
    );
    return response.data;
  },

  /** One member's requirements as the training officer sees them (training.manage). */
  async getMemberRequirements(userId: string): Promise<import('../types/training').MemberRequirementsResponse> {
    const response = await api.get<import('../types/training').MemberRequirementsResponse>(
      `/training/module-config/members/${encodeURIComponent(userId)}/requirements`
    );
    return response.data;
  },

  async getMyTrainingRecords(
    params: { year?: string; search?: string; trainingType?: string; page?: number; pageSize?: number } = {}
  ): Promise<import('../types/training').MyTrainingHistoryPage> {
    const response = await api.get<import('../types/training').MyTrainingHistoryPage>(
      '/training/module-config/my-training/records',
      {
        params: {
          year: params.year || undefined,
          search: params.search || undefined,
          training_type: params.trainingType || undefined,
          page: params.page ?? 1,
          page_size: params.pageSize ?? 25,
        },
      }
    );
    return response.data;
  },

  async getSkillNames(): Promise<{ id: string; name: string; category: string | null }[]> {
    const response = await api.get<{ id: string; name: string; category: string | null }[]>(
      '/training/module-config/skill-names'
    );
    return response.data;
  },

  async exportMyTraining(format: 'csv' | 'pdf' = 'csv', startDate?: string, endDate?: string): Promise<Blob> {
    const response = await api.get('/training/module-config/my-training/export', {
      params: {
        format,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
      },
      responseType: 'blob',
    });
    return response.data as Blob;
  },
};

// ============================================
// Integrations Service
// ============================================

export interface IntegrationConfig {
  id: string;
  organization_id: string;
  integration_type: string;
  name: string;
  description?: string;
  category?: string;
  status: 'available' | 'connected' | 'error' | 'coming_soon';
  config: Record<string, unknown>;
  enabled: boolean;
  contains_phi?: boolean;
  last_sync_at?: string | null;
  // Health of the integration's runs (syncs, connection tests, connects).
  last_success_at?: string | null;
  last_error?: string | null;
  last_error_at?: string | null;
  consecutive_error_count?: number;
  /** The backend's verdict on those runs (`health_state`); the card reports
   * it rather than re-deriving one from the fields above (pitfall #29). */
  health?: 'healthy' | 'degraded' | 'failing' | 'unknown';
  /** Days until the stored credential expires (negative once it has), where
   * one is recorded — today only Microsoft 365's client secret. */
  credential_days_left?: number | null;
  /** True from 30 days before that expiry: the same rule the morning email uses. */
  credential_expiring?: boolean;
  created_at: string;
  updated_at: string;
}

export const skillsTestingService = {
  // Templates
  async getTemplates(params?: { status?: string; category?: string }): Promise<SkillTemplateListItem[]> {
    const response = await api.get<SkillTemplateListItem[]>('/training/skills-testing/templates', { params });
    return asArray(response.data);
  },

  async getTemplate(templateId: string): Promise<SkillTemplate> {
    const response = await api.get<SkillTemplate>(`/training/skills-testing/templates/${templateId}`);
    return response.data;
  },

  /** The starter sheets a department can copy into its own library. */
  async getLibrarySheets(): Promise<SkillSheetLibraryItem[]> {
    const response = await api.get<SkillSheetLibraryItem[]>('/training/skills-testing/library');
    return asArray(response.data);
  },

  /** Copy one in. It lands as a draft — a sheet nobody in the department has
   *  read yet should not be selectable for a live evaluation. */
  async importLibrarySheet(slug: string): Promise<SkillTemplate> {
    const response = await api.post<SkillTemplate>(
      `/training/skills-testing/library/${encodeURIComponent(slug)}/import`
    );
    return response.data;
  },

  async createTemplate(data: SkillTemplateCreate): Promise<SkillTemplate> {
    const response = await api.post<SkillTemplate>('/training/skills-testing/templates', data);
    return response.data;
  },

  async updateTemplate(templateId: string, data: SkillTemplateUpdate): Promise<SkillTemplate> {
    const response = await api.put<SkillTemplate>(`/training/skills-testing/templates/${templateId}`, data);
    return response.data;
  },

  async deleteTemplate(templateId: string): Promise<void> {
    await api.delete(`/training/skills-testing/templates/${templateId}`);
  },

  async publishTemplate(templateId: string): Promise<SkillTemplate> {
    const response = await api.post<SkillTemplate>(`/training/skills-testing/templates/${templateId}/publish`);
    return response.data;
  },

  async duplicateTemplate(templateId: string): Promise<SkillTemplate> {
    const response = await api.post<SkillTemplate>(`/training/skills-testing/templates/${templateId}/duplicate`);
    return response.data;
  },

  /** Look up members by name for the start-test picker.
   *
   *  A search, not a listing: `q` is required server-side and results are
   *  capped, so there is no call that returns the roster. Open to every member,
   *  unlike `GET /users` which needs `users.view`.
   */
  async searchCandidates(query: string): Promise<SkillTestCandidate[]> {
    const response = await api.get<SkillTestCandidate[]>('/training/skills-testing/candidates', {
      params: { q: query },
    });
    return asArray(response.data);
  },

  // Tests
  /** One page of tests, newest first. The server pages (50 rows by default,
   *  200 at most), so pass `limit`/`offset` and read `total` to go further. */
  async getTests(params?: SkillTestListParams): Promise<SkillTestListPage> {
    const response = await api.get<SkillTestListPage | null>('/training/skills-testing/tests', { params });
    // Same defence as asArray: a captive portal's 200 must read as an empty
    // page, not take the screen down.
    const items = asArray(response.data?.items ?? []);
    const total = typeof response.data?.total === 'number' ? response.data.total : items.length;
    return { items, total };
  },

  async getTest(testId: string): Promise<SkillTest> {
    const response = await api.get<SkillTest>(`/training/skills-testing/tests/${testId}`);
    return response.data;
  },

  async createTest(data: SkillTestCreate): Promise<SkillTest> {
    const response = await api.post<SkillTest>('/training/skills-testing/tests', data);
    return response.data;
  },

  async updateTest(testId: string, data: SkillTestUpdate): Promise<SkillTest> {
    const response = await api.put<SkillTest>(`/training/skills-testing/tests/${testId}`, data);
    return response.data;
  },

  async completeTest(testId: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/complete`);
    return response.data;
  },

  async deleteTest(testId: string): Promise<void> {
    await api.delete(`/training/skills-testing/tests/${testId}`);
  },

  async discardPracticeTest(testId: string): Promise<void> {
    await api.delete(`/training/skills-testing/tests/${testId}/discard`);
  },

  /** Accept several submissions at once. Partial success is normal — the
   *  response reports which ids were skipped and why. */
  async bulkValidateTests(
    testIds: string[]
  ): Promise<{ validated: string[]; skipped: { test_id: string; reason: string }[] }> {
    const response = await api.post<{ validated: string[]; skipped: { test_id: string; reason: string }[] }>(
      '/training/skills-testing/tests/bulk-validate',
      { test_ids: testIds }
    );
    return response.data;
  },

  async validateTest(testId: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/validate`);
    return response.data;
  },

  async releaseTest(testId: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/release`);
    return response.data;
  },

  async getTestViewers(testId: string): Promise<SkillTestViewer[]> {
    const response = await api.get<SkillTestViewer[]>(`/training/skills-testing/tests/${testId}/viewers`);
    return asArray(response.data);
  },

  async addTestViewer(testId: string, userId: string): Promise<SkillTestViewer> {
    const response = await api.post<SkillTestViewer>(`/training/skills-testing/tests/${testId}/viewers`, {
      user_id: userId,
    });
    return response.data;
  },

  async removeTestViewer(testId: string, userId: string): Promise<void> {
    await api.delete(`/training/skills-testing/tests/${testId}/viewers/${userId}`);
  },

  async cancelTest(testId: string, reason?: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/cancel`, {
      // `||` not `??`: an untouched textarea sends '', which the backend's
      // Optional[str] would store as an empty reason line in the notes.
      reason: reason?.trim() || undefined,
    });
    return response.data;
  },

  async voidTest(testId: string, reason: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/void`, { reason });
    return response.data;
  },

  /** Send a submission back to its examiner rather than accepting or voiding
   *  it. Reopens the test at in_progress with every mark intact. */
  async returnTest(testId: string, reason: string): Promise<SkillTest> {
    const response = await api.post<SkillTest>(`/training/skills-testing/tests/${testId}/return`, { reason });
    return response.data;
  },

  async emailTestResults(testId: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/training/skills-testing/tests/${testId}/email-results`);
    return response.data;
  },

  // Summary
  async getSummary(): Promise<SkillTestingSummary> {
    const response = await api.get<SkillTestingSummary>('/training/skills-testing/summary');
    return response.data;
  },
};

// ==================== Recertification Services ====================

export const recertificationService = {
  async getPathways(activeOnly = true): Promise<import('../types/training').RecertificationPathway[]> {
    const response = await api.get<import('../types/training').RecertificationPathway[]>(
      '/training/recertification/pathways',
      {
        params: { active_only: activeOnly },
      }
    );
    return asArray(response.data);
  },

  async createPathway(
    data: import('../types/training').RecertificationPathwayCreate
  ): Promise<import('../types/training').RecertificationPathway> {
    const response = await api.post<import('../types/training').RecertificationPathway>(
      '/training/recertification/pathways',
      data
    );
    return response.data;
  },

  async updatePathway(
    pathwayId: string,
    data: import('../types/training').RecertificationPathwayUpdate
  ): Promise<import('../types/training').RecertificationPathway> {
    const response = await api.patch<import('../types/training').RecertificationPathway>(
      `/training/recertification/pathways/${pathwayId}`,
      data
    );
    return response.data;
  },

  async getMyRenewalTasks(status?: string): Promise<import('../types/training').RenewalTask[]> {
    const response = await api.get<import('../types/training').RenewalTask[]>('/training/recertification/tasks/me', {
      params: status ? { status } : undefined,
    });
    return asArray(response.data);
  },

  async generateRenewalTasks(): Promise<{ tasks_created: number }> {
    const response = await api.post<{ tasks_created: number }>('/training/recertification/generate-tasks');
    return response.data;
  },
};

// ==================== Competency Services ====================

export const competencyService = {
  /** Every active member's stored levels, for the department heat-map. */
  async getDepartmentCompetencies(): Promise<import('../types/training').CompetencyHeatmap> {
    const response = await api.get<import('../types/training').CompetencyHeatmap>('/training/competency/department');
    return {
      members: asArray(response.data.members),
      skills: asArray(response.data.skills),
      competencies: asArray(response.data.competencies),
    };
  },

  async getMatrices(position?: string): Promise<import('../types/training').CompetencyMatrix[]> {
    const response = await api.get<import('../types/training').CompetencyMatrix[]>('/training/competency/matrices', {
      params: position ? { position } : undefined,
    });
    return asArray(response.data);
  },

  async createMatrix(
    data: import('../types/training').CompetencyMatrixCreate
  ): Promise<import('../types/training').CompetencyMatrix> {
    const response = await api.post<import('../types/training').CompetencyMatrix>(
      '/training/competency/matrices',
      data
    );
    return response.data;
  },

  async updateMatrix(
    matrixId: string,
    data: import('../types/training').CompetencyMatrixUpdate
  ): Promise<import('../types/training').CompetencyMatrix> {
    const response = await api.patch<import('../types/training').CompetencyMatrix>(
      `/training/competency/matrices/${matrixId}`,
      data
    );
    return response.data;
  },

  async getMemberCompetencies(userId: string): Promise<import('../types/training').MemberCompetency[]> {
    const response = await api.get<import('../types/training').MemberCompetency[]>(
      `/training/competency/members/${userId}`
    );
    return response.data;
  },

  async getMyCompetencies(): Promise<import('../types/training').MemberCompetency[]> {
    const response = await api.get<import('../types/training').MemberCompetency[]>('/training/competency/me');
    return response.data;
  },
};

// ==================== Instructor Qualification Services ====================

export const instructorService = {
  async getQualifications(params?: {
    user_id?: string;
    course_id?: string;
  }): Promise<import('../types/training').InstructorQualification[]> {
    const response = await api.get<import('../types/training').InstructorQualification[]>(
      '/training/instructors/qualifications',
      { params }
    );
    return asArray(response.data);
  },

  async createQualification(
    data: import('../types/training').InstructorQualificationCreate
  ): Promise<import('../types/training').InstructorQualification> {
    const response = await api.post<import('../types/training').InstructorQualification>(
      '/training/instructors/qualifications',
      data
    );
    return response.data;
  },

  async updateQualification(
    qualId: string,
    data: import('../types/training').InstructorQualificationUpdate
  ): Promise<import('../types/training').InstructorQualification> {
    const response = await api.patch<import('../types/training').InstructorQualification>(
      `/training/instructors/qualifications/${qualId}`,
      data
    );
    return response.data;
  },

  async getQualifiedInstructors(courseId: string): Promise<import('../types/training').InstructorQualification[]> {
    const response = await api.get<import('../types/training').InstructorQualification[]>(
      `/training/instructors/qualifications/${courseId}/qualified`
    );
    return response.data;
  },

  async validateInstructor(
    userId: string,
    courseId: string
  ): Promise<{ user_id: string; course_id: string; is_qualified: boolean }> {
    const response = await api.get<{ user_id: string; course_id: string; is_qualified: boolean }>(
      `/training/instructors/validate/${userId}/${courseId}`
    );
    return response.data;
  },
};

// ==================== Training Effectiveness Services ====================

export const effectivenessService = {
  async createEvaluation(
    data: import('../types/training').TrainingEffectivenessCreate
  ): Promise<import('../types/training').TrainingEffectivenessEvaluation> {
    const response = await api.post<import('../types/training').TrainingEffectivenessEvaluation>(
      '/training/effectiveness/evaluations',
      data
    );
    return response.data;
  },

  async getEvaluations(params?: {
    course_id?: string;
    session_id?: string;
    level?: string;
  }): Promise<import('../types/training').TrainingEffectivenessEvaluation[]> {
    const response = await api.get<import('../types/training').TrainingEffectivenessEvaluation[]>(
      '/training/effectiveness/evaluations',
      { params }
    );
    return asArray(response.data);
  },

  async getCourseSummary(courseId: string): Promise<import('../types/training').TrainingEffectivenessSummary> {
    const response = await api.get<import('../types/training').TrainingEffectivenessSummary>(
      `/training/effectiveness/summary/${courseId}`
    );
    return response.data;
  },
};

// ==================== Multi-Agency Training Services ====================

export const multiAgencyService = {
  async getExercises(params?: {
    start_date?: string;
    end_date?: string;
  }): Promise<import('../types/training').MultiAgencyTraining[]> {
    const response = await api.get<import('../types/training').MultiAgencyTraining[]>('/training/multi-agency', {
      params,
    });
    return asArray(response.data);
  },

  async createExercise(
    data: import('../types/training').MultiAgencyTrainingCreate
  ): Promise<import('../types/training').MultiAgencyTraining> {
    const response = await api.post<import('../types/training').MultiAgencyTraining>('/training/multi-agency', data);
    return response.data;
  },

  async updateExercise(
    exerciseId: string,
    data: import('../types/training').MultiAgencyTrainingUpdate
  ): Promise<import('../types/training').MultiAgencyTraining> {
    const response = await api.patch<import('../types/training').MultiAgencyTraining>(
      `/training/multi-agency/${exerciseId}`,
      data
    );
    return response.data;
  },
};

// ==================== xAPI Services ====================

// ==================== Report Export Services ====================

export const reportExportService = {
  async exportReport(data: import('../types/training').ReportExportRequest): Promise<Blob> {
    const response = await api.post('/training/reports/export', data, {
      responseType: 'blob',
    });
    return response.data as Blob;
  },

  async getComplianceForecast(): Promise<import('../types/training').ComplianceForecastReport> {
    const response = await api.get<import('../types/training').ComplianceForecastReport>(
      '/training/reports/compliance-forecast'
    );
    return response.data;
  },
};

// ==================== Document/Certificate Services ====================

export interface TrainingAttachment {
  index: number;
  /** The entry's stable id. Null only on an entry stored before ids existed. */
  id?: string | null;
  /** Whether the caller may remove this file; the server decides (owner decision 2026-11-21). */
  can_remove?: boolean;
  file_name: string | null;
  file_type: string | null;
  file_size: number | null;
  uploaded_at: string | null;
  /** Set when the file was removed; the entry then has nothing to download. */
  removed_at?: string | null;
  removed_reason?: FileRemovalReason | null;
}

export const documentService = {
  async getRecordAttachments(recordId: string): Promise<{ record_id: string; attachments: TrainingAttachment[] }> {
    const response = await api.get<{ record_id: string; attachments: TrainingAttachment[] }>(
      `/training/records/${recordId}/attachments`
    );
    return response.data;
  },

  async uploadAttachment(
    recordId: string,
    file: File
  ): Promise<{ record_id: string; attachments: TrainingAttachment[] }> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<{ record_id: string; attachments: TrainingAttachment[] }>(
      `/training/records/${recordId}/attachments`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  getAttachmentDownloadUrl(recordId: string, attachment: AttachmentEntryRef): string {
    return `/api/v1/training/records/${recordId}/attachments/${attachmentSegment(attachment)}/download`;
  },

  /** Remove one file from a training record, by its stable id; a repeat is a no-op. */
  async deleteAttachment(recordId: string, entryId: string): Promise<void> {
    await api.delete(`/training/records/${recordId}/attachments/${encodeURIComponent(entryId)}`);
  },
};

// ============================================
// Compliance Officer Services
// ============================================

export const complianceOfficerService = {
  async getISOReadiness(year?: number): Promise<import('../types/training').ISOReadiness> {
    const params = year ? { year } : {};
    const response = await api.get<import('../types/training').ISOReadiness>('/compliance/iso-readiness', { params });
    return response.data;
  },

  async createAttestation(
    data: import('../types/training').AttestationCreate
  ): Promise<import('../types/training').ComplianceAttestation> {
    const response = await api.post<import('../types/training').ComplianceAttestation>(
      '/compliance/attestations',
      data
    );
    return response.data;
  },

  async getAttestations(limit = 20): Promise<import('../types/training').ComplianceAttestation[]> {
    const response = await api.get<import('../types/training').ComplianceAttestation[]>('/compliance/attestations', {
      params: { limit },
    });
    return response.data;
  },

  async getAnnualReport(year: number): Promise<import('../types/training').AnnualComplianceReport> {
    const response = await api.get<import('../types/training').AnnualComplianceReport>('/compliance/annual-report', {
      params: { year },
    });
    return response.data;
  },

  async exportAnnualReport(year: number): Promise<Blob> {
    const response = await api.post(
      '/compliance/annual-report/export',
      { year, format: 'csv' },
      { responseType: 'blob' }
    );
    return response.data as Blob;
  },

  async getRecordCompleteness(
    startDate?: string,
    endDate?: string
  ): Promise<import('../types/training').RecordCompleteness> {
    const params: Record<string, string> = {};
    if (startDate) params.start_date = startDate;
    if (endDate) params.end_date = endDate;
    const response = await api.get<import('../types/training').RecordCompleteness>('/compliance/record-completeness', {
      params,
    });
    return response.data;
  },

  async getIncompleteRecords(limit = 50): Promise<import('../types/training').IncompleteRecord[]> {
    const response = await api.get<import('../types/training').IncompleteRecord[]>('/compliance/incomplete-records', {
      params: { limit },
    });
    return response.data;
  },

  async getContributedHours(year: number): Promise<import('../types/training').ContributedHoursResponse> {
    const response = await api.get<import('../types/training').ContributedHoursResponse>(
      '/compliance/contributed-hours',
      { params: { year } }
    );
    return response.data;
  },
};

// ============================================
// Compliance Configuration Services
// ============================================

export const complianceConfigService = {
  async getConfig(): Promise<import('../types/training').ComplianceConfigData | null> {
    const response = await api.get<import('../types/training').ComplianceConfigData | null>('/compliance/config');
    return response.data;
  },

  async updateConfig(
    data: import('../types/training').ComplianceConfigUpdate
  ): Promise<import('../types/training').ComplianceConfigData> {
    const response = await api.put<import('../types/training').ComplianceConfigData>('/compliance/config', data);
    return response.data;
  },

  async initializeConfig(
    data: import('../types/training').ComplianceConfigUpdate
  ): Promise<import('../types/training').ComplianceConfigData> {
    const response = await api.post<import('../types/training').ComplianceConfigData>(
      '/compliance/config/initialize',
      data
    );
    return response.data;
  },

  async getAvailableRequirements(): Promise<{ requirements: import('../types/training').AvailableRequirement[] }> {
    const response = await api.get<{ requirements: import('../types/training').AvailableRequirement[] }>(
      '/compliance/config/requirements'
    );
    return response.data;
  },

  /** Send the caller this month's monthly training email of one kind, marked as a preview. */
  async previewMonthlyEmail(
    kind: import('../types/training').MonthlyEmailKind
  ): Promise<import('../types/training').MonthlyEmailPreviewResult> {
    const response = await api.post<import('../types/training').MonthlyEmailPreviewResult>(
      '/compliance/monthly-emails/preview',
      { kind }
    );
    return response.data;
  },

  async getAvailablePositions(): Promise<{ positions: import('../types/training').AvailablePosition[] }> {
    const response = await api.get<{ positions: import('../types/training').AvailablePosition[] }>(
      '/compliance/config/positions'
    );
    return response.data;
  },

  async createProfile(
    data: import('../types/training').ComplianceProfileCreate
  ): Promise<import('../types/training').ComplianceProfile> {
    const response = await api.post<import('../types/training').ComplianceProfile>('/compliance/config/profiles', data);
    return response.data;
  },

  async updateProfile(
    profileId: string,
    data: import('../types/training').ComplianceProfileUpdate
  ): Promise<import('../types/training').ComplianceProfile> {
    const response = await api.put<import('../types/training').ComplianceProfile>(
      `/compliance/config/profiles/${profileId}`,
      data
    );
    return response.data;
  },

  async deleteProfile(profileId: string): Promise<void> {
    await api.delete(`/compliance/config/profiles/${profileId}`);
  },

  async generateReport(
    data: import('../types/training').ComplianceReportGenerate
  ): Promise<import('../types/training').ComplianceReportDetail> {
    const response = await api.post<import('../types/training').ComplianceReportDetail>(
      '/compliance/reports/generate',
      data
    );
    return response.data;
  },

  async listReports(params?: {
    report_type?: string;
    year?: number;
    limit?: number;
    offset?: number;
  }): Promise<{ reports: import('../types/training').ComplianceReportSummary[]; total: number }> {
    const response = await api.get<{ reports: import('../types/training').ComplianceReportSummary[]; total: number }>(
      '/compliance/reports',
      { params }
    );
    return response.data;
  },

  async getReport(reportId: string): Promise<import('../types/training').ComplianceReportDetail> {
    const response = await api.get<import('../types/training').ComplianceReportDetail>(
      `/compliance/reports/${reportId}`
    );
    return response.data;
  },

  async deleteReport(reportId: string): Promise<void> {
    await api.delete(`/compliance/reports/${reportId}`);
  },

  async emailReport(reportId: string, recipients: string[]): Promise<void> {
    await api.post(`/compliance/reports/${reportId}/email`, recipients);
  },
};

// ============================================
// Multi-Class Courses: Syllabus & Cohorts
// ============================================

/**
 * The syllabus of a multi-class course — the ordered classes that make up
 * something like a recruit school, each timed relative to the course start.
 */
export const courseSyllabusService = {
  async getClasses(courseId: string): Promise<CourseClass[]> {
    const response = await api.get<CourseClass[]>(`/training/courses/${courseId}/classes`);
    return asArray(response.data);
  },

  async addClass(courseId: string, data: CourseClassCreate): Promise<CourseClass> {
    const response = await api.post<CourseClass>(`/training/courses/${courseId}/classes`, data);
    return response.data;
  },

  async updateClass(courseId: string, classId: string, updates: CourseClassUpdate): Promise<CourseClass> {
    const response = await api.patch<CourseClass>(`/training/courses/${courseId}/classes/${classId}`, updates);
    return response.data;
  },

  async deleteClass(courseId: string, classId: string): Promise<void> {
    await api.delete(`/training/courses/${courseId}/classes/${classId}`);
  },

  async reorderClasses(courseId: string, classIds: string[]): Promise<CourseClass[]> {
    const response = await api.post<CourseClass[]>(`/training/courses/${courseId}/classes/reorder`, {
      class_ids: classIds,
    });
    return asArray(response.data);
  },

  /** Recompute every class's day offset from a weekly meeting pattern. */
  async autofillOffsets(courseId: string, data: CourseClassAutofill): Promise<CourseClass[]> {
    const response = await api.post<CourseClass[]>(`/training/courses/${courseId}/classes/autofill`, data);
    return asArray(response.data);
  },
};

/** One scheduled run of a multi-class course, and its ongoing management. */
export const courseCohortService = {
  /** Compute the dates a cohort would get — creates nothing. */
  async previewSchedule(data: CohortSchedulePreviewRequest): Promise<CohortSchedulePreviewResponse> {
    const response = await api.post<CohortSchedulePreviewResponse>('/training/cohorts/preview', data);
    return response.data;
  },

  async getCohorts(params?: { course_id?: string; status?: string }): Promise<CourseCohort[]> {
    const response = await api.get<CourseCohort[]>('/training/cohorts', { params });
    return asArray(response.data);
  },

  /** Cohorts the signed-in member is on the roster for. */
  async getMyCohorts(): Promise<CourseCohort[]> {
    const response = await api.get<CourseCohort[]>('/training/cohorts/mine');
    return asArray(response.data);
  },

  async getCohort(cohortId: string): Promise<CourseCohortDetail> {
    const response = await api.get<CourseCohortDetail>(`/training/cohorts/${cohortId}`);
    return response.data;
  },

  async createCohort(data: CourseCohortCreate): Promise<CourseCohortDetail> {
    const response = await api.post<CourseCohortDetail>('/training/cohorts', data);
    return response.data;
  },

  async updateCohort(cohortId: string, updates: CourseCohortUpdate): Promise<CourseCohort> {
    const response = await api.patch<CourseCohort>(`/training/cohorts/${cohortId}`, updates);
    return response.data;
  },

  /** Create events for classes that have none. Safe to run repeatedly. */
  async regenerate(cohortId: string): Promise<CohortOperationResult> {
    const response = await api.post<CohortOperationResult>(`/training/cohorts/${cohortId}/regenerate`);
    return response.data;
  },

  async shiftClasses(cohortId: string, data: CohortShiftRequest): Promise<CohortOperationResult> {
    const response = await api.post<CohortOperationResult>(`/training/cohorts/${cohortId}/shift`, data);
    return response.data;
  },

  async cancelCohort(cohortId: string, reason: string): Promise<CourseCohort> {
    const response = await api.post<CourseCohort>(`/training/cohorts/${cohortId}/cancel`, { reason });
    return response.data;
  },

  async addClass(cohortId: string, data: CohortAdHocClassCreate): Promise<CourseCohortClass> {
    const response = await api.post<CourseCohortClass>(`/training/cohorts/${cohortId}/classes`, data);
    return response.data;
  },

  async rescheduleClass(
    cohortId: string,
    cohortClassId: string,
    data: CohortClassReschedule
  ): Promise<CourseCohortClass> {
    const response = await api.patch<CourseCohortClass>(`/training/cohorts/${cohortId}/classes/${cohortClassId}`, data);
    return response.data;
  },

  async cancelClass(cohortId: string, cohortClassId: string, reason: string): Promise<CourseCohortClass> {
    const response = await api.post<CourseCohortClass>(
      `/training/cohorts/${cohortId}/classes/${cohortClassId}/cancel`,
      { reason }
    );
    return response.data;
  },

  async addMembers(cohortId: string, data: CohortMemberAdd): Promise<CohortOperationResult> {
    const response = await api.post<CohortOperationResult>(`/training/cohorts/${cohortId}/members`, data);
    return response.data;
  },

  async removeMember(cohortId: string, userId: string): Promise<void> {
    await api.delete(`/training/cohorts/${cohortId}/members/${userId}`);
  },

  /** Classes held before a member joined, and the decision for each. */
  async listMissedClasses(cohortId: string, userId: string): Promise<CohortMissedClass[]> {
    const response = await api.get<CohortMissedClass[]>(
      `/training/cohorts/${cohortId}/members/${userId}/missed-classes`
    );
    return response.data;
  },

  async creditMissedClass(cohortId: string, userId: string, classId: string): Promise<CohortMissedClassDecisionResult> {
    const response = await api.post<CohortMissedClassDecisionResult>(
      `/training/cohorts/${cohortId}/members/${userId}/missed-classes/${classId}/credit`
    );
    return response.data;
  },

  async scheduleMakeup(
    cohortId: string,
    userId: string,
    classId: string,
    data: CohortMakeupCreate
  ): Promise<CohortMissedClassDecisionResult> {
    const response = await api.post<CohortMissedClassDecisionResult>(
      `/training/cohorts/${cohortId}/members/${userId}/missed-classes/${classId}/makeup`,
      data
    );
    return response.data;
  },
};
