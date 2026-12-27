export type KnowledgeTestStatus = 'draft' | 'published' | 'archived';
export type KnowledgeAttemptStatus = 'in_progress' | 'pending_review' | 'submitted';
export type KnowledgeScoringMode = 'all_or_nothing' | 'partial';
export type KnowledgeToleranceType = 'absolute' | 'percent';
export type KnowledgeEvidenceKind = 'image' | 'video' | 'document';
export type KnowledgeGradingStatus = 'auto' | 'pending' | 'ungraded' | 'officer';

type EmptyConfig = Record<string, never>;
type Nullable<T> = T | null;
export type KnowledgeIdMap = Record<string, string>;

export interface KnowledgeItem {
  id: string;
  text: string;
}

export interface KnowledgePoint {
  x: number;
  y: number;
}

export interface KnowledgeZone extends KnowledgePoint {
  id: string;
  width: number;
  height: number;
}

export type KnowledgeRegion = { id: string; label?: Nullable<string> } & (
  | ({ shape: 'rect'; width: number; height: number } & KnowledgePoint)
  | ({ shape: 'circle'; radius: number } & KnowledgePoint)
  | { shape: 'polygon'; points: [number, number][] }
);

interface RatingSettings {
  min: number;
  max: number;
  step: number;
  min_label: Nullable<string>;
  max_label: Nullable<string>;
  graded: boolean;
}

interface RatingKey {
  graded: boolean;
  target: Nullable<number>;
  accept_min: Nullable<number>;
  accept_max: Nullable<number>;
}

interface NumericSettings {
  tolerance: number;
  tolerance_type: KnowledgeToleranceType;
  unit: Nullable<string>;
}

interface TextSettings {
  max_length: number;
}

interface RubricSettings {
  rubric: Nullable<string>;
}

interface EvidenceSettings {
  accepted_kinds: KnowledgeEvidenceKind[];
  max_files: number;
}

export interface KnowledgeDropdown {
  id: string;
  options: KnowledgeItem[];
}

export interface KnowledgeHighlightUnit extends KnowledgeItem {
  start: number;
  end: number;
}

export interface KnowledgeVariable {
  name: string;
  min: number;
  max: number;
  decimals: number;
}

export interface KnowledgeQuestionConfigMap {
  single_choice: EmptyConfig;
  multiple_choice: EmptyConfig;
  true_false: EmptyConfig;
  image_based: { multiple: boolean };
  rating_scale: RatingSettings & RatingKey;
  open_ended: TextSettings & RubricSettings;
  short_text: TextSettings & {
    accepted_answers: string[];
    match: 'exact' | 'contains';
    case_sensitive: boolean;
    manual_review: boolean;
  };
  matching: { premises: KnowledgeItem[]; responses: KnowledgeItem[]; pairs: KnowledgeIdMap };
  ordering: { items: KnowledgeItem[] };
  fill_in_blank: {
    blanks: { id: string; accepted_answers: string[]; case_sensitive: boolean }[];
    manual_review: boolean;
  };
  numeric: NumericSettings & { answer: number; manual_review: boolean };
  hotspot: { regions: KnowledgeRegion[]; max_clicks: Nullable<number> };
  categorization: {
    categories: KnowledgeItem[];
    items: (KnowledgeItem & { category_id: string })[];
  };
  options_grid: { rows: (KnowledgeItem & { column_id: string })[]; columns: KnowledgeItem[] };
  calculated_numeric: NumericSettings & {
    formula: string;
    variables: KnowledgeVariable[];
    answer_decimals: number;
  };
  image_labeling: { zones: (KnowledgeZone & { label_id: string })[]; labels: KnowledgeItem[] };
  inline_dropdown: { dropdowns: (KnowledgeDropdown & { correct_option_id: string })[] };
  highlight_text: { passage: string; unit: 'word' | 'sentence' };
  file_upload: EvidenceSettings & RubricSettings;
}

export type KnowledgeQuestionType = keyof KnowledgeQuestionConfigMap;
export type KnowledgeChoiceType = 'single_choice' | 'multiple_choice' | 'true_false' | 'image_based';

export interface KnowledgeDeliveredConfigMap {
  single_choice: EmptyConfig;
  multiple_choice: EmptyConfig;
  true_false: EmptyConfig;
  image_based: { multiple: boolean };
  rating_scale: RatingSettings;
  open_ended: TextSettings;
  short_text: TextSettings;
  matching: Pick<KnowledgeQuestionConfigMap['matching'], 'premises' | 'responses'>;
  ordering: { items: KnowledgeItem[] };
  fill_in_blank: { blanks: { id: string }[] };
  numeric: Pick<NumericSettings, 'unit'>;
  hotspot: { max_clicks: number };
  categorization: { categories: KnowledgeItem[]; items: KnowledgeItem[] };
  options_grid: { rows: KnowledgeItem[]; columns: KnowledgeItem[] };
  calculated_numeric: Pick<NumericSettings, 'unit'> & {
    answer_decimals: number;
    values: Record<string, number>;
  };
  image_labeling: { zones: KnowledgeZone[]; labels: KnowledgeItem[] };
  inline_dropdown: { dropdowns: KnowledgeDropdown[] };
  highlight_text: KnowledgeQuestionConfigMap['highlight_text'] & { units: KnowledgeHighlightUnit[] };
  file_upload: EvidenceSettings;
}

export interface KnowledgeAnswerKeyMap {
  single_choice: EmptyConfig;
  multiple_choice: EmptyConfig;
  true_false: EmptyConfig;
  image_based: EmptyConfig;
  rating_scale: RatingKey;
  open_ended: Partial<RubricSettings>;
  short_text: { accepted_answers: string[] };
  matching: { pairs: KnowledgeIdMap };
  ordering: { order: string[] };
  fill_in_blank: { blanks: Record<string, string[]> };
  numeric: NumericSettings & { answer: number };
  hotspot: { regions: KnowledgeRegion[] };
  categorization: { items: KnowledgeIdMap };
  options_grid: { rows: KnowledgeIdMap };
  calculated_numeric: NumericSettings & { answer: number };
  image_labeling: { zones: KnowledgeIdMap };
  inline_dropdown: { dropdowns: KnowledgeIdMap };
  highlight_text: { unit_ids: string[] };
  file_upload: Partial<RubricSettings>;
}

export interface KnowledgeAnswerMap {
  single_choice: string[];
  multiple_choice: string[];
  true_false: string[];
  image_based: string[];
  rating_scale: number;
  open_ended: string;
  short_text: string;
  matching: KnowledgeIdMap;
  ordering: string[];
  fill_in_blank: KnowledgeIdMap;
  numeric: number;
  hotspot: KnowledgePoint[];
  categorization: KnowledgeIdMap;
  options_grid: KnowledgeIdMap;
  calculated_numeric: number;
  image_labeling: KnowledgeIdMap;
  inline_dropdown: KnowledgeIdMap;
  highlight_text: string[];
  file_upload: string[];
}

export type KnowledgeAnswer = KnowledgeAnswerMap[KnowledgeQuestionType];
export type KnowledgeAnswers = Record<string, KnowledgeAnswer>;
export type KnowledgeAnswerInput = KnowledgeAnswer | Record<string, Nullable<string>> | null;
export interface KnowledgeAnswersUpdate {
  answers: Record<string, KnowledgeAnswerInput>;
}

export interface KnowledgeOptionWrite {
  id?: Nullable<string> | undefined;
  text: string;
  correct?: boolean;
  image_url?: Nullable<string> | undefined;
}

export interface KnowledgeOptionAdmin extends KnowledgeItem {
  correct: boolean;
  image_url: Nullable<string>;
}

export interface KnowledgeOptionDelivered extends KnowledgeItem {
  image_url?: string;
}

interface QuestionWriteFields {
  prompt: string;
  options?: KnowledgeOptionWrite[];
  explanation?: Nullable<string> | undefined;
  points?: number;
  sort_order?: Nullable<number> | undefined;
  active?: boolean;
  category_id?: Nullable<string>;
  scenario_id?: Nullable<string>;
  scenario_position?: number;
  scoring_mode?: Nullable<KnowledgeScoringMode>;
  locked_progression?: boolean;
  image_url?: Nullable<string>;
}

type DefaultableConfigType = KnowledgeChoiceType | 'rating_scale' | 'open_ended' | 'file_upload';

type WithDefaults<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

interface WriteConfigOverrides {
  short_text: WithDefaults<
    KnowledgeQuestionConfigMap['short_text'],
    'match' | 'case_sensitive' | 'manual_review' | 'max_length'
  >;
  fill_in_blank: {
    blanks: WithDefaults<KnowledgeQuestionConfigMap['fill_in_blank']['blanks'][number], 'case_sensitive'>[];
    manual_review?: boolean;
  };
  numeric: WithDefaults<
    KnowledgeQuestionConfigMap['numeric'],
    'tolerance' | 'tolerance_type' | 'unit' | 'manual_review'
  >;
  hotspot: WithDefaults<KnowledgeQuestionConfigMap['hotspot'], 'max_clicks'>;
  calculated_numeric: Partial<NumericSettings> & {
    formula: string;
    variables: WithDefaults<KnowledgeVariable, 'decimals'>[];
    answer_decimals?: number;
  };
  highlight_text: WithDefaults<KnowledgeQuestionConfigMap['highlight_text'], 'unit'>;
}

export type KnowledgeQuestionWriteConfigMap = {
  [K in KnowledgeQuestionType]: K extends DefaultableConfigType
    ? Partial<KnowledgeQuestionConfigMap[K]>
    : K extends keyof WriteConfigOverrides
      ? WriteConfigOverrides[K]
      : KnowledgeQuestionConfigMap[K];
};

export type KnowledgeQuestionWrite = {
  [K in KnowledgeQuestionType]: QuestionWriteFields & { question_type: K } & (K extends DefaultableConfigType
      ? { config?: KnowledgeQuestionWriteConfigMap[K] }
      : { config: KnowledgeQuestionWriteConfigMap[K] });
}[KnowledgeQuestionType];

interface QuestionAdminFields {
  id: string;
  test_id: Nullable<string>;
  bank_id: Nullable<string>;
  prompt: string;
  options: KnowledgeOptionAdmin[];
  explanation: Nullable<string>;
  points: number;
  sort_order: number;
  active: boolean;
  category_id: Nullable<string>;
  scenario_id: Nullable<string>;
  scenario_position: number;
  scoring_mode: Nullable<KnowledgeScoringMode>;
  locked_progression: boolean;
  image_url: Nullable<string>;
}

export type KnowledgeQuestionAdmin = {
  [K in KnowledgeQuestionType]: QuestionAdminFields & { question_type: K; config: KnowledgeQuestionConfigMap[K] };
}[KnowledgeQuestionType];

export interface KnowledgeScenarioWrite {
  title: string;
  narrative?: Nullable<string>;
  image_url?: Nullable<string>;
  category_id?: Nullable<string>;
  locked_progression?: boolean;
  sort_order?: Nullable<number>;
  active?: boolean;
}

export interface KnowledgeScenarioAdmin {
  id: string;
  test_id: Nullable<string>;
  bank_id: Nullable<string>;
  title: string;
  narrative: Nullable<string>;
  image_url: Nullable<string>;
  category_id: Nullable<string>;
  locked_progression: boolean;
  sort_order: number;
  active: boolean;
  question_ids: string[];
}

export interface KnowledgeScenarioDelivered {
  id: string;
  title: string;
  narrative: Nullable<string>;
  image_url: Nullable<string>;
  locked: boolean;
}

interface QuestionDeliveredFields {
  id: string;
  prompt: string;
  options: KnowledgeOptionDelivered[];
  points: number;
  image_url: Nullable<string>;
  scenario: Nullable<KnowledgeScenarioDelivered>;
  locked_progression?: boolean;
  locked: boolean;
}

type DeliveredQuestion<K extends KnowledgeQuestionType> = QuestionDeliveredFields & {
  question_type: K;
  config: KnowledgeDeliveredConfigMap[K];
};

export type KnowledgeQuestionDelivered = {
  [K in KnowledgeQuestionType]: DeliveredQuestion<K>;
}[KnowledgeQuestionType];

export type KnowledgeQuestionReviewed = {
  [K in KnowledgeQuestionType]: DeliveredQuestion<K> & {
    correct: Nullable<boolean>;
    points_awarded: Nullable<number>;
    auto_points?: number;
    grading_status: Nullable<KnowledgeGradingStatus>;
    feedback: Nullable<string>;
    correct_option_ids: string[];
    answer_key: KnowledgeAnswerKeyMap[K];
    explanation: Nullable<string>;
  };
}[KnowledgeQuestionType];

export interface KnowledgeLinkedRef {
  id: string;
  name: string;
}

export interface KnowledgeCategoryWrite {
  name: string;
  description?: Nullable<string>;
  active?: boolean;
}

export interface KnowledgeCategory extends KnowledgeLinkedRef {
  description: Nullable<string>;
  active: boolean;
  question_count: number;
}

export type KnowledgeBankWrite = KnowledgeCategoryWrite;
export type KnowledgeBankUpdate = Partial<KnowledgeBankWrite>;
export interface KnowledgeBank extends KnowledgeCategory {
  active_question_count: number;
  tests: KnowledgeLinkedRef[];
  created_at: Nullable<string>;
  updated_at: Nullable<string>;
}

export interface KnowledgeBankDetail extends KnowledgeBank {
  questions: KnowledgeQuestionAdmin[];
  scenarios: KnowledgeScenarioAdmin[];
}

export interface KnowledgeDrawRuleWrite {
  bank_id?: Nullable<string>;
  category_id?: Nullable<string>;
  question_type?: Nullable<KnowledgeQuestionType>;
  count: number;
}

export interface KnowledgeDrawRule {
  id: string;
  sort_order: number;
  bank_id: Nullable<string>;
  category_id: Nullable<string>;
  question_type: Nullable<KnowledgeQuestionType>;
  count: number;
}

export interface KnowledgeRetakeRules {
  retake_fresh_draw: boolean;
  retake_cooldown_hours: Nullable<number>;
  retake_requires_unlock: boolean;
}

export interface KnowledgeRetakeStatus {
  can_start: boolean;
  reason: Nullable<string>;
  available_at: Nullable<string>;
  needs_unlock: boolean;
}

export interface KnowledgeRetakeUnlockCreate {
  user_id: string;
  note?: Nullable<string>;
}

export interface KnowledgeRetakeUnlock {
  id: string;
  test_id: string;
  user_id: string;
  user_name?: Nullable<string> | undefined;
  unlocked_by: Nullable<string>;
  note: Nullable<string>;
  used_by_attempt_id: Nullable<string>;
  created_at: Nullable<string>;
}

interface TestWriteSettings extends Partial<KnowledgeRetakeRules> {
  description?: Nullable<string> | undefined;
  instructions?: Nullable<string> | undefined;
  passing_score?: Nullable<number> | undefined;
  time_limit_minutes?: Nullable<number> | undefined;
  question_count?: Nullable<number> | undefined;
  leave_limit?: Nullable<number> | undefined;
  shuffle_questions?: boolean | undefined;
  show_correct_answers?: boolean | undefined;
  scoring_mode?: KnowledgeScoringMode;
}

type RequirementInput =
  | { requirement_ids?: Nullable<string[]>; requirement_id?: never }
  | { requirement_ids?: never; requirement_id?: Nullable<string> | undefined };

export type KnowledgeTestCreate = TestWriteSettings &
  RequirementInput & {
    name: string;
    bank_ids?: string[];
    draw_rules?: KnowledgeDrawRuleWrite[];
  };

/** Omit to leave alone; null to clear nullable settings. */
export type KnowledgeTestUpdate = TestWriteSettings &
  RequirementInput & {
    name?: Nullable<string> | undefined;
    bank_ids?: Nullable<string[]>;
    draw_rules?: Nullable<KnowledgeDrawRuleWrite[]>;
    status?: KnowledgeTestStatus | undefined;
  };

export interface KnowledgeTest extends KnowledgeRetakeRules {
  id: string;
  name: string;
  description: Nullable<string>;
  instructions: Nullable<string>;
  requirement_id: Nullable<string>;
  requirement_name: Nullable<string>;
  requirement_ids: string[];
  requirements: KnowledgeLinkedRef[];
  passing_score: Nullable<number>;
  effective_passing_score: number;
  time_limit_minutes: Nullable<number>;
  /** Leaving this many times submits an attempt; null never does. */
  leave_limit: Nullable<number>;
  question_count: Nullable<number>;
  shuffle_questions: boolean;
  show_correct_answers: boolean;
  scoring_mode: KnowledgeScoringMode;
  status: KnowledgeTestStatus;
  /** Officers: active questions in the bank. Members: questions per attempt. */
  active_question_count: number;
  attempt_count: number;
  pending_review_count: number;
  my_latest_attempt: Nullable<KnowledgeAttemptSummary>;
  my_retake: Nullable<KnowledgeRetakeStatus>;
  created_at: Nullable<string>;
  updated_at: Nullable<string>;
}

export interface KnowledgeTestDetail extends KnowledgeTest {
  questions: KnowledgeQuestionAdmin[];
  scenarios: KnowledgeScenarioAdmin[];
  bank_ids: string[];
  banks: KnowledgeLinkedRef[];
  draw_rules: KnowledgeDrawRule[];
  drawable_unit_count: number;
}

export interface KnowledgeUsageProgram extends KnowledgeLinkedRef {
  requirement_id: Nullable<string>;
  via: 'requirement' | 'milestone';
}

export interface KnowledgeTestUsage {
  requirements: KnowledgeLinkedRef[];
  programs: KnowledgeUsageProgram[];
}

export interface KnowledgeAttemptSummary {
  id: string;
  test_id: string;
  user_id: string;
  user_name: Nullable<string>;
  status: KnowledgeAttemptStatus;
  attempt_number: number;
  started_at: string;
  expires_at: Nullable<string>;
  submitted_at: Nullable<string>;
  score: Nullable<number>;
  passed: Nullable<boolean>;
  credited: boolean;
  credit_note: Nullable<string>;
  reviewed_at: Nullable<string>;
  /** Times the member left the open test, and for how long in all. */
  leave_count: number;
  away_seconds: number;
  leave_limit: Nullable<number>;
  /** Submitted because the member reached the leave limit. */
  ended_by_leaving: boolean;
}

export interface KnowledgeEvidenceFile {
  id: string;
  question_id: string;
  file_name: string;
  content_type: string;
  file_size: number;
  created_at: Nullable<string>;
}

export interface KnowledgeAttempt extends KnowledgeAttemptSummary {
  test_name: string;
  instructions: Nullable<string>;
  passing_score: number;
  points_earned: Nullable<number>;
  points_possible: Nullable<number>;
  answers: KnowledgeAnswers;
  questions: KnowledgeQuestionDelivered[];
  review: Nullable<KnowledgeQuestionReviewed[]>;
  hidden_question_count: number;
  pending_question_count: number;
  evidence: KnowledgeEvidenceFile[];
  seconds_remaining: Nullable<number>;
  /** Set while the member is away: the leave their return will end. */
  open_leave_id: Nullable<string>;
}

export interface KnowledgeAttemptLeave {
  /** One per absence, so the same one can be sent again safely. */
  leave_id: string;
  seconds_ago: number;
  answers?: KnowledgeAnswers | undefined;
}

export interface KnowledgeReviewGrade {
  points_awarded: number;
  feedback?: Nullable<string>;
}

export interface KnowledgeAttemptReview {
  grades?: Record<string, KnowledgeReviewGrade>;
  finalize?: boolean;
}

export interface KnowledgeReviewQueueItem extends KnowledgeAttemptSummary {
  test_name: string;
  pending_question_count: number;
}
