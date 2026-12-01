/**
 * FormRenderer - Renders a complete form and handles submission.
 *
 * Embeddable in any module. Usage:
 *
 *   <FormRenderer
 *     formId="uuid-of-form"
 *     onSubmitSuccess={(submission) => { ... }}
 *   />
 *
 * Or pass fields directly (no fetch needed):
 *
 *   <FormRenderer
 *     fields={myFields}
 *     onSubmit={(data) => myCustomHandler(data)}
 *   />
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Send, RefreshCw, CheckCircle, AlertCircle } from 'lucide-react';
import FieldRenderer from './FieldRenderer';
import { formsService } from '../../services/api';
import type { FieldDefinition } from './FieldRenderer';
import type { FormDetailDef, FormSubmission } from '../../services/api';
import { FieldType } from '../../constants/enums';
import { getErrorMessage } from '../../utils/errorHandling';
import { getVisibleFieldIds } from '../../utils/formVisibility';

export interface FormRendererProps {
  /** Fetch and render a form by ID */
  formId?: string;
  /** Or provide fields directly (skips fetch) */
  fields?: FieldDefinition[];
  /** Form title to show above fields (only used with direct fields) */
  title?: string;
  /** Form description */
  description?: string;
  /** Called after successful submission via formsService */
  onSubmitSuccess?: (submission: FormSubmission) => void;
  /** Custom submit handler (bypasses formsService). Return true on success. */
  onSubmit?: (data: Record<string, string>) => Promise<boolean>;
  /** Called when user cancels */
  onCancel?: () => void;
  /** Show cancel button */
  showCancel?: boolean;
  /** Custom submit button label */
  submitLabel?: string;
  /** Pre-fill form values */
  initialValues?: Record<string, string>;
  /** Dark or light theme */
  theme?: 'dark' | 'light';
  /** Compact layout (less padding) */
  compact?: boolean;
  /** Disable all fields (read-only mode) */
  readOnly?: boolean;
  /** Show success message after submit */
  showSuccessMessage?: boolean;
  /** Allow re-submit after success */
  allowResubmit?: boolean;
}

const FormRenderer = ({
  formId,
  fields: directFields,
  title,
  description,
  onSubmitSuccess,
  onSubmit,
  onCancel,
  showCancel = false,
  submitLabel = 'Submit',
  initialValues,
  theme = 'dark',
  compact = false,
  readOnly = false,
  showSuccessMessage = true,
  allowResubmit = false,
}: FormRendererProps) => {
  const [form, setForm] = useState<FormDetailDef | null>(null);
  const [fields, setFields] = useState<FieldDefinition[]>(directFields || []);
  const [formData, setFormData] = useState<Record<string, string>>(initialValues || {});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [touchedFields, setTouchedFields] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(!!formId);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const isDirtyRef = useRef(false);
  const defaultsRef = useRef<Record<string, string>>({});
  // Counts failed submits so the summary is focused after it renders; the
  // ref is still null in the handler that first shows it.
  const [submitAttempt, setSubmitAttempt] = useState(0);
  useEffect(() => {
    if (submitAttempt > 0) errorSummaryRef.current?.focus();
  }, [submitAttempt]);

  // Track dirty state for unsaved changes warning
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current && !submitted) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [submitted]);

  // Load form definition if formId is provided
  useEffect(() => {
    if (formId) {
      void loadForm();
    }
  }, [formId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync direct fields
  useEffect(() => {
    if (directFields) {
      setFields(directFields);
    }
  }, [directFields]);

  // Apply initial values
  useEffect(() => {
    if (initialValues) {
      setFormData((prev) => ({ ...prev, ...initialValues }));
    }
  }, [initialValues]);

  const loadForm = async () => {
    if (!formId) return;
    try {
      setLoading(true);
      setError(null);
      const data = await formsService.getForm(formId);
      setForm(data);
      setFields(data.fields);
      // Initialize defaults
      const defaults: Record<string, string> = {};
      data.fields.forEach((f) => {
        if (f.default_value) defaults[f.id] = f.default_value;
      });
      // Kept for "Submit Another Response", which starts from them again.
      defaultsRef.current = defaults;
      setFormData((prev) => ({ ...defaults, ...prev, ...(initialValues || {}) }));
    } catch {
      setError('Failed to load form. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleFieldChange = useCallback((fieldId: string, value: string) => {
    isDirtyRef.current = true;
    setFormData((prev) => ({ ...prev, [fieldId]: value }));
    // Clear field error on change
    setFieldErrors((prev) => {
      if (prev[fieldId]) {
        const next = { ...prev };
        delete next[fieldId];
        return next;
      }
      return prev;
    });
  }, []);

  // Follows branches through every level, so a follow-up to a question that
  // has been hidden is hidden (and not required) too.
  const visibleFieldIds = useMemo(() => getVisibleFieldIds(fields, formData), [fields, formData]);
  const isFieldVisible = useCallback((field: FieldDefinition) => visibleFieldIds.has(field.id), [visibleFieldIds]);

  /** Validate a single field. Returns error string or null. */
  const validateField = useCallback(
    (field: FieldDefinition): string | null => {
      if (field.field_type === FieldType.SECTION_HEADER) return null;
      if (!isFieldVisible(field)) return null;
      const val = formData[field.id]?.trim() || '';

      if (field.required && !val) {
        return `${field.label} is required`;
      }
      if (val && field.min_length && val.length < field.min_length) {
        return `Minimum ${field.min_length} characters`;
      }
      if (val && field.max_length && val.length > field.max_length) {
        return `Maximum ${field.max_length} characters`;
      }
      if (val && field.field_type === FieldType.NUMBER) {
        const num = Number(val);
        if (isNaN(num)) {
          return 'Enter a number';
        }
        if (field.min_value !== undefined && field.min_value !== null && num < field.min_value) {
          return `Minimum value is ${field.min_value}`;
        }
        if (field.max_value !== undefined && field.max_value !== null && num > field.max_value) {
          return `Maximum value is ${field.max_value}`;
        }
      }
      if (val && field.field_type === FieldType.EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
        return 'Enter a valid email address';
      }
      if (val && field.validation_pattern) {
        try {
          // The whole answer, as the server (re.fullmatch) and the browser's
          // pattern attribute check it; an unanchored test passed 12345abc.
          const regex = new RegExp(`^(?:${field.validation_pattern})$`);
          // Tested untrimmed: the answer is sent as typed, and the server
          // matches it exactly, so "12345 " must be refused here too.
          if (!regex.test(formData[field.id] ?? '')) {
            return "Doesn't match the required format";
          }
        } catch {
          // Skip invalid regex patterns
        }
      }
      return null;
    },
    [formData, isFieldVisible]
  );

  /** Validate on blur — only shows errors for touched fields. */
  const handleFieldBlur = useCallback(
    (fieldId: string) => {
      setTouchedFields((prev) => {
        const next = new Set(prev);
        next.add(fieldId);
        return next;
      });
      const field = fields.find((f) => f.id === fieldId);
      if (!field) return;
      const fieldError = validateField(field);
      setFieldErrors((prev) => {
        if (fieldError) {
          return { ...prev, [fieldId]: fieldError };
        }
        const next = { ...prev };
        delete next[fieldId];
        return next;
      });
    },
    [fields, validateField]
  );

  const validate = (): boolean => {
    const errors: Record<string, string> = {};

    for (const field of fields) {
      const fieldError = validateField(field);
      if (fieldError) {
        errors[field.id] = fieldError;
      }
    }

    // Mark all fields as touched on submit attempt
    setTouchedFields(new Set(fields.map((f) => f.id)));
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;

    if (!validate()) {
      // The summary counts the errors itself. A message set here outlived
      // them, as a standalone banner once the last one was fixed. It is
      // focused once it has rendered (the effect below), for screen readers.
      // A refusal from an earlier submit no longer describes the form.
      setError(null);
      setSubmitAttempt((n) => n + 1);
      return;
    }

    try {
      setSubmitting(true);
      setError(null);

      // Sanitize all form values before submission (lazy-loaded to reduce initial bundle)
      const DOMPurify = (await import('dompurify')).default;
      // An answer left in a question that is now hidden belongs to a branch
      // the submitter backed out of. It stays in state (switching back
      // restores it) but is not sent.
      const sanitizedData: Record<string, string> = {};
      for (const [key, value] of Object.entries(formData)) {
        if (fields.some((f) => f.id === key) && !visibleFieldIds.has(key)) continue;
        sanitizedData[key] = DOMPurify.sanitize(value, { ALLOWED_TAGS: [] });
      }

      if (onSubmit) {
        // Custom submit handler
        const success = await onSubmit(sanitizedData);
        if (success) {
          setSubmitted(true);
          isDirtyRef.current = false;
        }
      } else if (formId) {
        // Use formsService
        const submission = await formsService.submitForm(formId, sanitizedData);
        setSubmitted(true);
        isDirtyRef.current = false;
        onSubmitSuccess?.(submission);
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Your response wasn't sent. Try again.");
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmitted(false);
    setFormData({ ...defaultsRef.current, ...(initialValues || {}) });
    setFieldErrors({});
    setTouchedFields(new Set());
    setError(null);
    isDirtyRef.current = false;
  };

  // Loading state
  if (loading) {
    return (
      <div className="bg-theme-surface-secondary rounded-lg p-8 text-center">
        <RefreshCw className="text-theme-text-muted mx-auto mb-2 h-6 w-6 animate-spin" />
        <p className="text-theme-text-muted text-sm">Loading form...</p>
      </div>
    );
  }

  // Success state
  if (submitted && showSuccessMessage) {
    return (
      <div className="card-secondary p-8 text-center">
        <CheckCircle className="mx-auto mb-3 h-10 w-10 text-green-700 dark:text-green-400" />
        <h3 className="text-theme-text-primary mb-1 text-lg font-semibold">Response Submitted</h3>
        <p className="text-theme-text-muted text-sm">Your response was saved.</p>
        {allowResubmit && (
          <button onClick={handleReset} className="btn-primary mt-4">
            Submit Another Response
          </button>
        )}
      </div>
    );
  }

  // A failed load is not an empty form: the officer was told to go and add
  // fields to one that has them.
  if (error && fields.length === 0 && formId) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>{error}</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => void loadForm()}>
          Try again
        </button>
      </div>
    );
  }

  // No fields
  if (fields.length === 0) {
    return (
      <div className="card-secondary p-8 text-center">
        <p className="text-theme-text-muted text-sm">
          This form has no fields yet. Use the Form Builder to add fields.
        </p>
      </div>
    );
  }

  const formTitle = title || form?.name;
  const formDesc = description || form?.description;
  const hasRequired = fields.some((f) => f.required && f.field_type !== FieldType.SECTION_HEADER);
  // An error raised on a question that has since been hidden can no longer be
  // fixed or even reached, so it is not listed.
  const errorEntries = Object.entries(fieldErrors).filter(([fieldId]) => visibleFieldIds.has(fieldId));
  const visibleFields = fields.filter((f) => isFieldVisible(f)).sort((a, b) => a.sort_order - b.sort_order);

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      noValidate
    >
      {/* Header */}
      {(formTitle || formDesc) && (
        <div className={`mb-${compact ? '4' : '6'}`}>
          {formTitle && <h3 className="text-theme-text-primary text-lg font-semibold">{formTitle}</h3>}
          {formDesc && <p className="text-theme-text-muted mt-1 text-sm">{formDesc}</p>}
        </div>
      )}

      {/* Required fields legend */}
      {hasRequired && (
        <p className="text-theme-text-muted mb-4 text-xs">
          Fields marked with <span className="text-red-700 dark:text-red-400">*</span> are required.
        </p>
      )}

      {/* Accessible error summary */}
      {errorEntries.length > 0 && (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          role="alert"
          aria-live="assertive"
          className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3"
        >
          <div className="mb-2 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-400" />
            <p className="text-sm font-medium text-red-700 dark:text-red-300">
              {error || `Fix ${errorEntries.length} ${errorEntries.length === 1 ? 'error' : 'errors'} below.`}
            </p>
          </div>
          <ul className="list-inside list-disc space-y-0.5">
            {errorEntries.map(([fieldId, msg]) => (
              <li key={fieldId} className="text-xs text-red-700 dark:text-red-400">
                <a
                  href={`#field-${fieldId}`}
                  className="underline hover:no-underline"
                  onClick={(e) => {
                    e.preventDefault();
                    document
                      .getElementById(`field-${fieldId}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    document.getElementById(`field-${fieldId}`)?.focus();
                  }}
                >
                  {msg}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Error banner (only show if no error entries — avoids duplication) */}
      {error && errorEntries.length === 0 && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-400" />
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        </div>
      )}

      {/* Fields */}
      <div className={`space-y-${compact ? '3' : '5'}`}>
        {visibleFields.map((field) => (
          <FieldRenderer
            key={field.id}
            field={field}
            value={formData[field.id] || ''}
            onChange={handleFieldChange}
            onBlur={handleFieldBlur}
            theme={theme}
            disabled={readOnly}
            error={touchedFields.has(field.id) ? fieldErrors[field.id] : undefined}
          />
        ))}
      </div>

      {/* Actions */}
      {!readOnly && (
        <div
          className={`flex items-center gap-3 mt-${compact ? '4' : '6'} pt-${compact ? '3' : '4'} border-theme-surface-border border-t`}
        >
          <button
            type="submit"
            disabled={submitting}
            className="btn-primary inline-flex items-center gap-2 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                {submitLabel}
              </>
            )}
          </button>
          {showCancel && onCancel && (
            <button type="button" onClick={onCancel} className="btn-secondary">
              Cancel
            </button>
          )}
        </div>
      )}
    </form>
  );
};

export default FormRenderer;
