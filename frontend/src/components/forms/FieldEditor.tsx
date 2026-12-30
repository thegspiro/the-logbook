/**
 * FieldEditor - Modal for configuring a form field's properties.
 *
 * Used by FormBuilder to add or edit fields. Supports all 16 field types
 * with type-specific configuration panels (options for select/radio/checkbox,
 * min/max for number, validation patterns, etc.) and conditional visibility.
 */
import { useState, useEffect } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { X, Plus, Trash2, GripVertical, GitBranch } from 'lucide-react';
import type { FormFieldCreate, FormFieldOption } from '../../services/api';
import { FieldType } from '../../constants/enums';
import { APPLICANT_FIELD_OPTIONS } from './applicantFields';
import { FIELD_TYPES, FIELD_WIDTHS } from './fieldTypes';
import {
  CONDITION_OPERATORS_WITH_VALUE,
  NUMERIC_CONDITION_OPERATORS,
  getDescendantFieldIds,
} from '../../utils/formVisibility';

const CONDITION_OPERATORS = [
  { value: '', label: 'Choose a condition…' },
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Does not equal' },
  { value: 'contains', label: 'Contains' },
  { value: 'not_empty', label: 'Is answered (not empty)' },
  { value: 'is_empty', label: 'Is not answered (empty)' },
  { value: 'at_least', label: 'Is at least' },
  { value: 'at_most', label: 'Is at most' },
];

/** The stored value derived from an option's label: "Full Time" → "full_time". */
const optionValueFromLabel = (label: string): string =>
  label
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '');

/**
 * The labelled options as they are stored. A label with nothing a value can be
 * made from (another alphabet, symbols only) gets a numbered value, so the
 * choice is kept rather than dropped without a word.
 */
const storedOptions = (options: FormFieldOption[]): FormFieldOption[] => {
  const taken = new Set(options.map((o) => o.value.trim()));
  return options
    .map((option, index) => {
      if (!option.label.trim() || option.value.trim()) return option;
      let n = index + 1;
      while (taken.has(`option_${n}`)) n += 1;
      taken.add(`option_${n}`);
      return { ...option, value: `option_${n}` };
    })
    .filter((o) => o.label.trim());
};

const NEEDS_OPTIONS = ['select', 'multiselect', 'checkbox', 'radio'];

/** Common validation pattern presets. */
const VALIDATION_PRESETS = [
  { value: '', label: 'None' },
  { value: '^\\d{5}(-\\d{4})?$', label: 'US ZIP Code (12345 or 12345-6789)' },
  { value: '^\\d{3}-\\d{2}-\\d{4}$', label: 'SSN (123-45-6789)' },
  { value: '^https?://.+', label: 'URL (http:// or https://)' },
  { value: '^\\d{10}$', label: '10-digit number' },
  { value: '^[A-Z]{2}\\d{6,8}$', label: 'Certification ID (e.g., FF123456)' },
  { value: 'custom', label: 'Custom pattern...' },
] as const;

/** Represents another field in the form that can be referenced as a condition source. */
export interface SiblingField {
  id: string;
  label: string;
  field_type: string;
  options?: FormFieldOption[];
  /** The question this one branches from, if any — used to rule out cycles. */
  condition_field_id?: string | undefined;
}

export interface FieldEditorProps {
  /** Existing field data (edit mode) or null (add mode) */
  field?: FormFieldCreate | null;
  /** Called with field data on save */
  onSave: (field: FormFieldCreate) => void;
  /** Called when modal is closed */
  onClose: () => void;
  /** Next sort_order for new fields */
  nextSortOrder?: number;
  /** Other fields in the form (for conditional logic targets) */
  siblingFields?: SiblingField[];
  /** ID of the field being edited (to exclude from condition targets) */
  editingFieldId?: string | undefined;
  /** A save is in progress */
  saving?: boolean;
  /** Why the last save was refused */
  saveError?: string | null;
}

const inputClass = 'form-input px-3';

const FieldEditor = ({
  field,
  onSave,
  onClose,
  nextSortOrder = 0,
  siblingFields = [],
  editingFieldId,
  saving = false,
  saveError = null,
}: FieldEditorProps) => {
  const dialogRef = useDialog<HTMLDivElement>({ onClose });

  const isEditing = !!field;

  const [fieldType, setFieldType] = useState(field?.field_type || 'text');
  const [label, setLabel] = useState(field?.label || '');
  const [placeholder, setPlaceholder] = useState(field?.placeholder || '');
  const [helpText, setHelpText] = useState(field?.help_text || '');
  const [defaultValue, setDefaultValue] = useState(field?.default_value || '');
  const [required, setRequired] = useState(field?.required ?? false);
  const [minLength, setMinLength] = useState<number | undefined>(field?.min_length ?? undefined);
  const [maxLength, setMaxLength] = useState<number | undefined>(field?.max_length ?? undefined);
  const [minValue, setMinValue] = useState<number | undefined>(field?.min_value ?? undefined);
  const [maxValue, setMaxValue] = useState<number | undefined>(field?.max_value ?? undefined);
  const [validationPattern, setValidationPattern] = useState(field?.validation_pattern || '');
  const [validationPreset, setValidationPreset] = useState<string>(() => {
    const pattern = field?.validation_pattern || '';
    if (!pattern) return '';
    const preset = VALIDATION_PRESETS.find((p) => p.value === pattern);
    return preset ? preset.value : 'custom';
  });
  const [options, setOptions] = useState<FormFieldOption[]>(field?.options || [{ value: '', label: '' }]);
  const [width, setWidth] = useState(field?.width || 'full');
  const [isSensitive, setIsSensitive] = useState(field?.is_sensitive ?? false);
  const [applicantField, setApplicantField] = useState(field?.applicant_field ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Conditional visibility state
  const [conditionFieldId, setConditionFieldId] = useState(field?.condition_field_id || '');
  const [conditionOperator, setConditionOperator] = useState(field?.condition_operator || '');
  const [conditionValue, setConditionValue] = useState(field?.condition_value || '');

  // Reset form when field prop changes
  useEffect(() => {
    if (field) {
      setFieldType(field.field_type);
      setLabel(field.label);
      setPlaceholder(field.placeholder || '');
      setHelpText(field.help_text || '');
      setDefaultValue(field.default_value || '');
      setRequired(field.required ?? false);
      setMinLength(field.min_length ?? undefined);
      setMaxLength(field.max_length ?? undefined);
      setMinValue(field.min_value ?? undefined);
      setMaxValue(field.max_value ?? undefined);
      setValidationPattern(field.validation_pattern || '');
      const pattern = field.validation_pattern || '';
      const preset = VALIDATION_PRESETS.find((p) => p.value === pattern);
      setValidationPreset(preset ? preset.value : pattern ? 'custom' : '');
      setOptions(field.options || [{ value: '', label: '' }]);
      setWidth(field.width || 'full');
      setIsSensitive(field.is_sensitive ?? false);
      setApplicantField(field.applicant_field ?? '');
      setConditionFieldId(field.condition_field_id || '');
      setConditionOperator(field.condition_operator || '');
      setConditionValue(field.condition_value || '');
    }
  }, [field]);

  const needsOptions = NEEDS_OPTIONS.includes(fieldType);
  const isSectionHeader = fieldType === FieldType.SECTION_HEADER;
  const isNumeric = fieldType === FieldType.NUMBER;
  const isTextLike = ([FieldType.TEXT, FieldType.TEXTAREA, FieldType.EMAIL, FieldType.PHONE] as string[]).includes(
    fieldType
  );

  // A field may branch from any other answerable question except itself and
  // the questions that already branch from it: either would be a cycle, and a
  // cycle hides the whole branch (required questions included) from everyone.
  const ownBranch = editingFieldId ? getDescendantFieldIds(siblingFields, editingFieldId) : new Set<string>();
  const conditionTargets = siblingFields.filter(
    (f) => !ownBranch.has(f.id) && f.field_type !== FieldType.SECTION_HEADER
  );
  const selectedConditionField = conditionTargets.find((f) => f.id === conditionFieldId);
  const conditionNeedsValue = CONDITION_OPERATORS_WITH_VALUE.includes(conditionOperator);
  // "At least" / "at most" compare numbers, so they are offered only under a
  // number question; the server refuses them anywhere else.
  const offeredOperators = CONDITION_OPERATORS.filter(
    (op) => selectedConditionField?.field_type === FieldType.NUMBER || !NUMERIC_CONDITION_OPERATORS.includes(op.value)
  );

  const addOption = () => {
    setOptions([...options, { value: '', label: '' }]);
  };

  const removeOption = (index: number) => {
    if (options.length <= 1) return;
    setOptions(options.filter((_, i) => i !== index));
  };

  const updateOption = (index: number, key: 'value' | 'label', val: string) => {
    const current = options[index] ?? { value: '', label: '' };
    const next: FormFieldOption = { ...current, [key]: val };
    // A new option's value follows its label for as long as it is still the
    // one derived from it. Deriving it only while it was empty froze it at the
    // first letter typed: "Yes" was stored as "y". A saved option's value is
    // never rewritten from here: stored answers and branching conditions
    // name it.
    const saved = !!current.value && (field?.options ?? []).some((o) => o.value === current.value);
    const derived = !current.value || current.value === optionValueFromLabel(current.label);
    if (key === 'label' && derived && !saved) {
      next.value = optionValueFromLabel(val);
    }
    setOptions(options.map((opt, i) => (i === index ? next : opt)));
  };

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (!label.trim()) {
      errs.label = 'Label is required';
    }

    if (needsOptions) {
      if (storedOptions(options).length === 0) {
        errs.options = 'Add at least one option';
      }
    }

    if (conditionFieldId && !siblingFields.some((f) => f.id === conditionFieldId)) {
      // Nothing to validate: the stale rule is dropped on save.
    } else if (conditionFieldId && !conditionOperator) {
      errs.condition = 'Choose when this field should show';
    } else if (conditionFieldId && conditionNeedsValue && !conditionValue.trim()) {
      errs.condition = 'Enter the answer this condition compares against';
    }

    // The API stores min_value / max_value as integers and answers 2.5 with a
    // 422, so a fraction is refused here where it can be explained.
    if (isNumeric) {
      const fractional = [minValue, maxValue].some((v) => v !== undefined && !Number.isInteger(v));
      if (fractional) errs.range = 'Min and max values must be whole numbers';
    }

    if (validationPattern) {
      try {
        new RegExp(validationPattern);
      } catch {
        errs.validation = "This isn't a valid regular expression";
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSave = () => {
    if (!validate()) return;

    const fieldData: FormFieldCreate = {
      label: label.trim(),
      field_type: fieldType,
      sort_order: field?.sort_order ?? nextSortOrder,
      width,
    };

    if (!isSectionHeader) {
      fieldData.required = required;
      fieldData.is_sensitive = isSensitive;
      if (applicantField && !isSensitive) fieldData.applicant_field = applicantField;
      if (placeholder.trim()) fieldData.placeholder = placeholder.trim();
      if (helpText.trim()) fieldData.help_text = helpText.trim();
      if (defaultValue.trim()) fieldData.default_value = defaultValue.trim();

      if (isTextLike) {
        if (minLength) fieldData.min_length = minLength;
        if (maxLength) fieldData.max_length = maxLength;
        if (validationPattern.trim()) fieldData.validation_pattern = validationPattern.trim();
      }

      if (isNumeric) {
        if (minValue !== undefined) fieldData.min_value = minValue;
        if (maxValue !== undefined) fieldData.max_value = maxValue;
      }

      if (needsOptions) {
        fieldData.options = storedOptions(options);
      }
    } else {
      // Section header only needs label and help_text
      if (helpText.trim()) fieldData.help_text = helpText.trim();
    }

    // Conditional visibility. A rule naming a question that is no longer on
    // the form (deleted before deletions cleared their follow-ups) is dropped,
    // since the API refuses to store a dangling reference.
    if (conditionFieldId && conditionOperator && siblingFields.some((f) => f.id === conditionFieldId)) {
      fieldData.condition_field_id = conditionFieldId;
      fieldData.condition_operator = conditionOperator;
      if (conditionNeedsValue) {
        fieldData.condition_value = conditionValue;
      }
    }

    onSave(fieldData);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="field-editor-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-xs" aria-hidden="true" />

      {/* Modal */}
      <div ref={dialogRef} className="modal-panel relative max-h-[90dvh] w-full max-w-lg overflow-y-auto">
        {/* Header */}
        <div className="modal-header-sticky flex items-center justify-between px-6 py-4">
          <h3 id="field-editor-title" className="text-theme-text-primary text-lg font-semibold">
            {isEditing ? 'Edit Field' : 'Add Field'}
          </h3>
          <button
            onClick={onClose}
            className="text-theme-text-muted hover:text-theme-text-primary focus:ring-theme-focus-ring rounded-sm p-1 focus:ring-2 focus:ring-offset-2 focus:ring-offset-(--ring-offset-bg) focus:outline-hidden"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          {/* Field Type Selector */}
          <div role="radiogroup" aria-label="Field Type">
            <span className="text-theme-text-secondary mb-2 block text-sm font-medium">Field Type</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {FIELD_TYPES.map((ft) => (
                <button
                  key={ft.value}
                  type="button"
                  role="radio"
                  aria-checked={fieldType === ft.value}
                  onClick={() => setFieldType(ft.value)}
                  className={`rounded-lg px-2 py-2 text-center text-xs font-medium transition-colors ${
                    fieldType === ft.value
                      ? 'bg-red-800 text-white'
                      : 'bg-theme-surface-secondary text-theme-text-muted hover:bg-theme-surface-hover hover:text-theme-text-primary border-theme-surface-border border'
                  }`}
                >
                  <span className="mb-0.5 block text-base">{ft.icon}</span>
                  {ft.label}
                </button>
              ))}
            </div>
          </div>

          {/* Label */}
          <div>
            <label htmlFor="field-label" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              {isSectionHeader ? 'Section Title' : 'Field Label'}
            </label>
            <input
              id="field-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={isSectionHeader ? 'e.g., Equipment Details' : 'e.g., Full Name'}
              required
              aria-required="true"
              className={`${inputClass} ${errors.label ? 'border-red-500/50' : ''}`}
            />
            {errors.label && <p className="mt-1 text-xs text-red-700 dark:text-red-400">{errors.label}</p>}
          </div>

          {/* Help Text (all types) */}
          <div>
            <label htmlFor="field-help-text" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              {isSectionHeader ? 'Subtitle (optional)' : 'Help Text (optional)'}
            </label>
            <input
              id="field-help-text"
              type="text"
              value={helpText}
              onChange={(e) => setHelpText(e.target.value)}
              placeholder="Additional instructions for this field"
              className={inputClass}
            />
          </div>

          {/* Non-section-header fields */}
          {!isSectionHeader && (
            <>
              {/* Placeholder */}
              <div>
                <label htmlFor="field-placeholder" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                  Placeholder (optional)
                </label>
                <input
                  id="field-placeholder"
                  type="text"
                  value={placeholder}
                  onChange={(e) => setPlaceholder(e.target.value)}
                  placeholder="Placeholder text..."
                  className={inputClass}
                />
              </div>

              {/* Default Value */}
              <div>
                <label
                  htmlFor="field-default-value"
                  className="text-theme-text-secondary mb-1 block text-sm font-medium"
                >
                  Default Value (optional)
                </label>
                <input
                  id="field-default-value"
                  type="text"
                  value={defaultValue}
                  onChange={(e) => setDefaultValue(e.target.value)}
                  placeholder="Pre-filled value"
                  className={inputClass}
                />
              </div>

              {/* Required + Width row */}
              <div className="flex items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={required}
                    onChange={(e) => setRequired(e.target.checked)}
                    className="h-4 w-4 rounded-sm text-red-600"
                  />
                  <span className="text-theme-text-secondary text-sm">Required</span>
                </label>

                <div className="flex-1">
                  <select
                    value={width}
                    onChange={(e) => setWidth(e.target.value)}
                    aria-label="Field width"
                    className="form-input"
                  >
                    {FIELD_WIDTHS.map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={isSensitive}
                    onChange={(e) => setIsSensitive(e.target.checked)}
                    disabled={!!applicantField}
                    aria-describedby="field-sensitive-help"
                    className="form-checkbox mt-0.5"
                  />
                  <span className="text-theme-text-secondary text-sm">Sensitive</span>
                </label>
                <p id="field-sensitive-help" className="text-theme-text-muted mt-1 text-xs">
                  Answers are stored encrypted and shown only to staff allowed to view sensitive answers. They are left
                  out of CSV downloads and are not passed to other modules. Turning this on also encrypts answers
                  already received; once any answer is stored this way it cannot be turned off.
                  {applicantField && ' Not available while the field pre-fills from the applicant.'}
                </p>
              </div>

              <div>
                <label htmlFor="field-applicant-field" className="form-label">
                  Pre-fill from applicant (follow-up forms)
                </label>
                <select
                  id="field-applicant-field"
                  value={applicantField}
                  onChange={(e) => setApplicantField(e.target.value)}
                  disabled={isSensitive}
                  aria-describedby="field-applicant-field-help"
                  className="form-input"
                >
                  <option value="">Don&rsquo;t pre-fill</option>
                  {APPLICANT_FIELD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p id="field-applicant-field-help" className="text-theme-text-muted mt-1 text-xs">
                  {isSensitive
                    ? 'A sensitive answer is never copied onto the applicant record, so a sensitive field cannot pre-fill.'
                    : 'When this form is sent by a Follow-up Form stage, the field opens with what the applicant record holds, and a changed answer updates the record.'}
                </p>
              </div>

              {/* Text validation */}
              {isTextLike && (
                <>
                  <div className="flex gap-3">
                    <div className="flex-1">
                      <label
                        htmlFor="field-min-length"
                        className="text-theme-text-muted mb-1 block text-xs font-medium"
                      >
                        Min Length
                      </label>
                      <input
                        inputMode="decimal"
                        id="field-min-length"
                        type="number"
                        value={minLength ?? ''}
                        onChange={(e) => setMinLength(e.target.value ? Number(e.target.value) : undefined)}
                        min={0}
                        className="form-input"
                      />
                    </div>
                    <div className="flex-1">
                      <label
                        htmlFor="field-max-length"
                        className="text-theme-text-muted mb-1 block text-xs font-medium"
                      >
                        Max Length
                      </label>
                      <input
                        inputMode="decimal"
                        id="field-max-length"
                        type="number"
                        value={maxLength ?? ''}
                        onChange={(e) => setMaxLength(e.target.value ? Number(e.target.value) : undefined)}
                        min={0}
                        className="form-input"
                      />
                    </div>
                  </div>

                  {/* Validation pattern presets */}
                  <div>
                    <label
                      htmlFor="field-validation-preset"
                      className="text-theme-text-muted mb-1 block text-xs font-medium"
                    >
                      Validation Pattern
                    </label>
                    <select
                      id="field-validation-preset"
                      value={validationPreset}
                      onChange={(e) => {
                        const preset = e.target.value;
                        setValidationPreset(preset);
                        if (preset === 'custom') {
                          // Keep current pattern for editing
                        } else {
                          setValidationPattern(preset);
                        }
                      }}
                      className="form-input"
                    >
                      {VALIDATION_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    {validationPreset === 'custom' && (
                      <div className="mt-2">
                        <input
                          aria-label="Custom validation pattern"
                          id="field-validation-pattern"
                          type="text"
                          value={validationPattern}
                          onChange={(e) => setValidationPattern(e.target.value)}
                          placeholder="e.g., ^[A-Z]{2}\d{4}$"
                          className={`${inputClass} font-mono text-xs ${errors.validation ? 'border-red-500/50' : ''}`}
                        />
                        {errors.validation && (
                          <p className="mt-1 text-xs text-red-700 dark:text-red-400">{errors.validation}</p>
                        )}
                        <p className="text-theme-text-muted mt-1 text-[10px]">
                          A regular expression the whole answer must match; ^ and $ are not needed. It is checked in the
                          browser and again when the form is sent, so anyone with the form&apos;s link can find it. Keep
                          to syntax the browser and the server share: letters and digits, classes such as \d and [A-Z],
                          and counts such as {'{5}'}.
                        </p>
                      </div>
                    )}
                    {validationPreset && validationPreset !== 'custom' && (
                      <p className="text-theme-text-muted mt-1 font-mono text-[10px]">Pattern: {validationPattern}</p>
                    )}
                  </div>
                </>
              )}

              {/* Number validation */}
              {isNumeric && (
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label htmlFor="field-min-value" className="text-theme-text-muted mb-1 block text-xs font-medium">
                      Min Value
                    </label>
                    <input
                      id="field-min-value"
                      type="number"
                      step="1"
                      value={minValue ?? ''}
                      onChange={(e) => setMinValue(e.target.value ? Number(e.target.value) : undefined)}
                      aria-invalid={errors.range ? 'true' : undefined}
                      aria-describedby={errors.range ? 'field-range-error' : undefined}
                      className="form-input"
                      placeholder="No minimum"
                    />
                  </div>
                  <div className="flex-1">
                    <label htmlFor="field-max-value" className="text-theme-text-muted mb-1 block text-xs font-medium">
                      Max Value
                    </label>
                    <input
                      id="field-max-value"
                      type="number"
                      step="1"
                      value={maxValue ?? ''}
                      onChange={(e) => setMaxValue(e.target.value ? Number(e.target.value) : undefined)}
                      aria-invalid={errors.range ? 'true' : undefined}
                      aria-describedby={errors.range ? 'field-range-error' : undefined}
                      className="form-input"
                      placeholder="No maximum"
                    />
                  </div>
                </div>
              )}
              {isNumeric && errors.range && (
                <p id="field-range-error" role="alert" className="text-xs text-red-700 dark:text-red-400">
                  {errors.range}
                </p>
              )}

              {/* Options editor (select, multiselect, checkbox, radio) */}
              {needsOptions && (
                <div role="group" aria-label="Options">
                  <span className="text-theme-text-secondary mb-2 block text-sm font-medium">Options</span>
                  {errors.options && <p className="mb-2 text-xs text-red-700 dark:text-red-400">{errors.options}</p>}
                  <div className="space-y-2">
                    {options.map((opt, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <GripVertical className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                        <input
                          type="text"
                          value={opt.label}
                          onChange={(e) => updateOption(i, 'label', e.target.value)}
                          placeholder="Option label"
                          aria-label={`Option ${i + 1} label`}
                          className="form-input-sm flex-1"
                        />
                        <input
                          type="text"
                          value={opt.value}
                          onChange={(e) => updateOption(i, 'value', e.target.value)}
                          placeholder="value"
                          aria-label={`Option ${i + 1} value`}
                          className="form-input-sm w-28"
                        />
                        <button
                          type="button"
                          onClick={() => removeOption(i)}
                          disabled={options.length <= 1}
                          className="text-theme-text-muted p-1 hover:text-red-700 disabled:opacity-30 dark:hover:text-red-400"
                          aria-label={`Remove option ${i + 1}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={addOption}
                    className="mt-2 flex items-center gap-1 text-xs text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Add Option
                  </button>
                </div>
              )}
            </>
          )}

          {/* ── Conditional Visibility ── */}
          {conditionTargets.length > 0 && (
            <div role="group" aria-label="Conditional Visibility" className="border-theme-surface-border border-t pt-5">
              <span className="text-theme-text-secondary mb-3 flex items-center gap-2 text-sm font-medium">
                <GitBranch className="h-4 w-4" aria-hidden="true" />
                Conditional Visibility
              </span>
              <p className="text-theme-text-muted mb-3 text-xs">
                Only show this field when another question has a specific answer.
              </p>

              {/* Condition Field */}
              <div className="space-y-3">
                <div>
                  <label htmlFor="condition-field" className="text-theme-text-muted mb-1 block text-xs font-medium">
                    Show when this field...
                  </label>
                  <select
                    id="condition-field"
                    value={conditionFieldId}
                    onChange={(e) => {
                      setConditionFieldId(e.target.value);
                      // An answer picked for the previous question is
                      // meaningless against a different one.
                      setConditionValue('');
                      const nextParent = conditionTargets.find((f) => f.id === e.target.value);
                      if (
                        !e.target.value ||
                        (NUMERIC_CONDITION_OPERATORS.includes(conditionOperator) &&
                          nextParent?.field_type !== FieldType.NUMBER)
                      ) {
                        setConditionOperator('');
                      }
                    }}
                    className="form-input"
                  >
                    <option value="">No condition (always show)</option>
                    {conditionTargets.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                {conditionFieldId && (
                  <div>
                    <label
                      htmlFor="condition-operator"
                      className="text-theme-text-muted mb-1 block text-xs font-medium"
                    >
                      ...meets this condition
                    </label>
                    <select
                      id="condition-operator"
                      value={conditionOperator}
                      onChange={(e) => {
                        setConditionOperator(e.target.value);
                        if (!CONDITION_OPERATORS_WITH_VALUE.includes(e.target.value)) {
                          setConditionValue('');
                        }
                      }}
                      className="form-input"
                    >
                      {offeredOperators.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {conditionFieldId && conditionNeedsValue && (
                  <div>
                    <label htmlFor="condition-value" className="text-theme-text-muted mb-1 block text-xs font-medium">
                      Value
                    </label>
                    {/* If the parent field has options, show a dropdown; otherwise free text */}
                    {selectedConditionField?.options && selectedConditionField.options.length > 0 ? (
                      <select
                        id="condition-value"
                        value={conditionValue}
                        onChange={(e) => setConditionValue(e.target.value)}
                        className="form-input"
                      >
                        <option value="">Select a value...</option>
                        {selectedConditionField.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="condition-value"
                        type="text"
                        value={conditionValue}
                        onChange={(e) => setConditionValue(e.target.value)}
                        placeholder="e.g., yes"
                        className="form-input"
                      />
                    )}
                  </div>
                )}
                {errors.condition && (
                  <p className="text-xs text-red-700 dark:text-red-400" role="alert">
                    {errors.condition}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-theme-surface-modal border-theme-surface-border sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t px-6 py-4">
          {saveError && (
            <p role="alert" className="alert-danger w-full text-sm">
              {saveError}
            </p>
          )}
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : isEditing ? 'Update Field' : 'Add Field'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default FieldEditor;
