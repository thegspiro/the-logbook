/**
 * Form type definitions used by the forms module (FormBuilder, FieldEditor, etc.)
 *
 * Extracted from inventoryService.ts where they were co-located due to
 * historical extraction overlap.
 */

export interface FormFieldOption {
  value: string;
  label: string;
}

export interface FormField {
  id: string;
  form_id: string;
  label: string;
  field_type: string;
  placeholder?: string | undefined;
  help_text?: string | undefined;
  default_value?: string | undefined;
  required: boolean;
  min_length?: number | undefined;
  max_length?: number | undefined;
  min_value?: number | undefined;
  max_value?: number | undefined;
  validation_pattern?: string | undefined;
  options?: FormFieldOption[] | undefined;
  condition_field_id?: string | undefined;
  condition_operator?: string | undefined;
  condition_value?: string | undefined;
  sort_order: number;
  width: string;
  /** Answers are stored encrypted and served only with `sensitive_answers.view`. */
  is_sensitive?: boolean | undefined;
  /** Follow-up forms: the applicant-record field this one pre-fills from. */
  applicant_field?: string | null | undefined;
  created_at: string;
  updated_at: string;
}

export interface FormFieldCreate {
  label: string;
  field_type: string;
  placeholder?: string | undefined;
  help_text?: string | undefined;
  default_value?: string | undefined;
  required?: boolean;
  min_length?: number | undefined;
  max_length?: number | undefined;
  min_value?: number | undefined;
  max_value?: number | undefined;
  validation_pattern?: string | undefined;
  options?: FormFieldOption[] | undefined;
  condition_field_id?: string | undefined;
  condition_operator?: string | undefined;
  condition_value?: string | undefined;
  sort_order?: number;
  width?: string;
  is_sensitive?: boolean;
  applicant_field?: string | undefined;
}

/**
 * A field update. The API applies only the keys sent, so leaving a setting
 * alone omits its key and clearing one sends `null` (CLAUDE.md pitfall 1).
 */
export type FormFieldUpdate = { [K in keyof FormFieldCreate]?: FormFieldCreate[K] | null };

export interface FormIntegration {
  id: string;
  form_id: string;
  organization_id: string;
  target_module: string;
  integration_type: string;
  field_mappings: Record<string, string>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface FormIntegrationCreate {
  target_module: string;
  integration_type: string;
  field_mappings: Record<string, string>;
  is_active?: boolean;
}

export interface MemberLookupResult {
  id: string;
  first_name: string;
  last_name: string;
  preferred_name?: string | null | undefined;
  /** Legal name (first + last). */
  full_name: string;
  /** Preferred (else first) + last name. */
  display_name?: string | undefined;
  membership_number?: string;
  rank?: string;
  station?: string;
  email?: string;
}

export interface MemberLookupResponse {
  members: MemberLookupResult[];
  total: number;
}

export interface FormDef {
  id: string;
  organization_id: string;
  name: string;
  description?: string;
  category: string;
  status: string;
  allow_multiple_submissions: boolean;
  require_authentication: boolean;
  notify_on_submission: boolean;
  notification_emails?: string[];
  is_public: boolean;
  /** Whether /embed/f/<slug> may be framed by the department's listed websites. */
  allow_embed: boolean;
  public_slug?: string;
  integration_type?: string;
  version: number;
  is_template: boolean;
  field_count?: number;
  submission_count?: number;
  created_at: string;
  updated_at: string;
  published_at?: string;
  created_by?: string;
}

/** `GET /forms/{id}/publish-warnings`: what publishing will not do, for the publish confirmation. */
export interface FormPublishWarning {
  code: string;
  message: string;
}

export interface FormDetailDef extends FormDef {
  fields: FormField[];
  integrations: FormIntegration[];
}

export interface FormCreate {
  name: string;
  description?: string | undefined;
  category?: string | undefined;
  allow_multiple_submissions?: boolean | undefined;
  require_authentication?: boolean | undefined;
  notify_on_submission?: boolean | undefined;
  notification_emails?: string[] | undefined;
  is_public?: boolean | undefined;
  integration_type?: string | undefined;
  fields?: FormFieldCreate[] | undefined;
}

export interface FormUpdate {
  name?: string;
  description?: string;
  category?: string;
  status?: string;
  allow_multiple_submissions?: boolean;
  require_authentication?: boolean;
  notify_on_submission?: boolean;
  notification_emails?: string[];
  is_public?: boolean;
  allow_embed?: boolean;
}

export interface FormsListResponse {
  forms: FormDef[];
  total: number;
  skip: number;
  limit: number;
}

export interface FormSubmission {
  id: string;
  organization_id: string;
  form_id: string;
  submitted_by?: string;
  submitted_at: string;
  data: Record<string, unknown>;
  submitter_name?: string;
  submitter_email?: string;
  is_public_submission: boolean;
  integration_processed: boolean;
  integration_result?: Record<string, unknown>;
  created_at: string;
  /** Answers to Sensitive fields; present only for viewers allowed to see them. */
  sensitive_answers?: Record<string, unknown> | null | undefined;
  /** The submission holds sensitive answers this response left out. */
  sensitive_withheld?: boolean | undefined;
  /** Names for the member ids given as answers, by id. */
  member_names?: Record<string, string> | undefined;
}

export interface SubmissionsListResponse {
  submissions: FormSubmission[];
  total: number;
  skip: number;
  limit: number;
}

export interface FormsSummary {
  total_forms: number;
  published_forms: number;
  draft_forms: number;
  total_submissions: number;
  submissions_this_month: number;
  public_forms: number;
}

export interface PublicFormField {
  id: string;
  label: string;
  field_type: string;
  placeholder?: string;
  help_text?: string;
  default_value?: string;
  required: boolean;
  min_length?: number;
  max_length?: number;
  min_value?: number | undefined;
  max_value?: number | undefined;
  validation_pattern?: string | null | undefined;
  options?: FormFieldOption[];
  condition_field_id?: string;
  condition_operator?: string;
  condition_value?: string;
  sort_order: number;
  width: string;
  is_sensitive?: boolean | undefined;
}

export interface PublicFormDef {
  id: string;
  name: string;
  description?: string;
  category: string;
  allow_multiple_submissions: boolean;
  require_authentication: boolean;
  fields: PublicFormField[];
  organization_name?: string;
  /**
   * Set while the membership pipeline this application form feeds has paused
   * recruitment. "closed" takes no applications; "hold" keeps them on file.
   */
  recruitment_pause?: PublicRecruitmentPause | null | undefined;
}

export interface PublicRecruitmentPause {
  mode: 'hold' | 'closed';
  message: string;
  reopens_at?: string | null | undefined;
}

export interface PublicFormSubmissionResponse {
  id: string;
  form_name: string;
  submitted_at: string;
  message: string;
}
