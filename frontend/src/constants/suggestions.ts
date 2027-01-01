/**
 * Suggestion box values that only the suggestion box screens read. enums.ts is
 * downloaded before the first page can draw, so these stay out of it.
 */

/** Mirrors `SuggestionDisposition` in `app/models/suggestion.py`. */
export const SuggestionDisposition = {
  NEW: 'new',
  UNDER_REVIEW: 'under_review',
  ACCEPTED: 'accepted',
  IMPLEMENTED: 'implemented',
  DECLINED: 'declined',
  DUPLICATE: 'duplicate',
} as const;
export type SuggestionDisposition = (typeof SuggestionDisposition)[keyof typeof SuggestionDisposition];

export const SUGGESTION_DISPOSITION_LABELS: Record<string, string> = {
  new: 'New',
  under_review: 'Under review',
  accepted: 'Accepted',
  implemented: 'Implemented',
  declined: 'Declined',
  duplicate: 'Duplicate',
};

export const SUGGESTION_DISPOSITION_COLORS: Record<string, string> = {
  new: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  under_review: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  accepted: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  implemented: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  declined: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
  duplicate: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
};

/**
 * Whether a box accepts, requires or refuses anonymous submissions. Mirrors
 * `SuggestionAnonymityMode` in `app/models/suggestion.py`.
 */
export const SuggestionAnonymityMode = {
  ALLOWED: 'allowed',
  REQUIRED: 'required',
  DISABLED: 'disabled',
} as const;
export type SuggestionAnonymityMode = (typeof SuggestionAnonymityMode)[keyof typeof SuggestionAnonymityMode];

export const SUGGESTION_ANONYMITY_LABELS: Record<string, string> = {
  allowed: 'Submitter chooses',
  required: 'Always anonymous',
  disabled: 'Always named',
};

/**
 * The kinds of question a suggestion box can ask on submission. Mirrors
 * `IntakeQuestionType` in `app/schemas/suggestion.py`. Only `select` and
 * `radio` can route a submission to another box: a checkbox answer can name
 * several options, and so several boxes.
 */
export const SuggestionIntakeQuestionType = {
  SELECT: 'select',
  RADIO: 'radio',
  CHECKBOX: 'checkbox',
  TEXT: 'text',
  TEXTAREA: 'textarea',
  DATE: 'date',
  NUMBER: 'number',
  RATING: 'rating',
  TIME: 'time',
  MEMBER: 'member',
  APPARATUS: 'apparatus',
} as const;
export type SuggestionIntakeQuestionType =
  (typeof SuggestionIntakeQuestionType)[keyof typeof SuggestionIntakeQuestionType];

export const SUGGESTION_INTAKE_QUESTION_TYPE_LABELS: Record<string, string> = {
  select: 'Dropdown',
  radio: 'Single choice',
  checkbox: 'Checkboxes (pick any)',
  text: 'Short text',
  textarea: 'Long text',
  date: 'Date',
  number: 'Number',
  rating: 'Rating (1–5)',
  time: 'Time',
  member: 'Pick a member',
  apparatus: 'Pick a vehicle',
};
