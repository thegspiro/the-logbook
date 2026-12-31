import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { publicFormsService } from '../services/api';
import type { PublicFormDef, PublicFormField } from '../services/api';
import { getErrorMessage, toAppError } from '../utils/errorHandling';
import { formatDate } from '../utils/dateFormatting';
import { useAuthStore } from '../stores/authStore';
import { FieldType } from '../constants/enums';
import TimeQuarterHour from '../components/ux/TimeQuarterHour';
import DateTimeQuarterHour from '../components/ux/DateTimeQuarterHour';
import FileAnswerInput from '../components/forms/FileAnswerInput';
import { isFileFieldType } from '../components/forms/fileAnswers';
import SignaturePad from '../components/forms/SignaturePad';
import { useCaptcha } from '../hooks/useCaptcha';
import { ANSWER_FORMAT_MESSAGE, failsAnswerFormat } from '../utils/answerFormat';
import { getVisibleFieldIds } from '../utils/formVisibility';
import { useEmbedHeight } from '../hooks/useEmbedHeight';
import { newSubmissionKey } from '../utils/submissionKey';

const fieldInputId = (fieldId: string): string => `public-field-${fieldId}`;
const formatErrorId = (fieldId: string): string => `${fieldInputId(fieldId)}-format`;

/** Rendered as a fieldset of several controls, named by its legend. */
const GROUPED_FIELD_TYPES: readonly string[] = [
  FieldType.RADIO,
  FieldType.CHECKBOX,
  FieldType.MULTISELECT,
  FieldType.FILE,
  FieldType.SIGNATURE,
];

interface PublicFormPageProps {
  /**
   * Rendered at /embed/f/:slug, inside an iframe on a department's own
   * website: the form title only (the host page carries the department's
   * branding), no full-screen backdrop, and a height report to the host.
   */
  embedded?: boolean;
}

const PublicFormPage = ({ embedded = false }: PublicFormPageProps) => {
  const { slug } = useParams<{ slug: string }>();
  useEmbedHeight(embedded, slug);
  // The loading, unavailable and received states fill the window on the
  // standalone page; inside a host page's iframe they sit in the frame.
  const statusScreenClass = embedded
    ? 'flex items-center justify-center p-4'
    : 'from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4';
  const [form, setForm] = useState<PublicFormDef | null>(null);
  const [formData, setFormData] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitMessage, setSubmitMessage] = useState('');
  // Questions whose answer breaks their validation pattern: marked when the
  // box is left or the form is submitted, cleared by the next edit.
  const [badFormatIds, setBadFormatIds] = useState<ReadonlySet<string>>(new Set());
  // Honeypot ref - hidden from real users, bots will fill it
  const honeypotRef = useRef<HTMLInputElement>(null);
  const submitInFlight = useRef(false);
  // One key per set of answers sent (EV2-64). A retry of the same answers
  // after a failed attempt reuses the key, so a submission the server did
  // receive is recognised as the same one. Answers edited after a failed
  // attempt get a new key: the first attempt may have landed, and resending
  // its key would be answered with that first submission, dropping the edit.
  // "Submit Another Response" also starts a new key.
  const submissionKey = useRef(newSubmissionKey());
  const answersSentWithKey = useRef<string | null>(null);
  // The fields' default values, which "Submit Another Response" starts from.
  const defaultsRef = useRef<Record<string, string>>({});
  const [loadFailedRetryable, setLoadFailedRetryable] = useState(false);
  const captcha = useCaptcha('form_submit');

  // This page is outside ProtectedRoute, so nothing else resolves the session
  // here. loadUser only calls the server when the has_session flag is set, so
  // a visitor who has never signed in costs no request.
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [sessionChecked, setSessionChecked] = useState(isAuthenticated);
  // Set when the server refuses a submission for want of a sign-in, which a
  // stale has_session flag can make the check above miss.
  const [signInRefused, setSignInRefused] = useState(false);

  useEffect(() => {
    if (useAuthStore.getState().isAuthenticated) return;
    void useAuthStore
      .getState()
      .loadUser()
      .finally(() => setSessionChecked(true));
  }, []);

  useEffect(() => {
    if (slug) {
      void loadForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const loadForm = async () => {
    if (!slug) return;
    try {
      setLoading(true);
      setError(null);
      setLoadFailedRetryable(false);
      const data = await publicFormsService.getForm(slug);
      setForm(data);
      // Initialize form data with defaults
      const defaults: Record<string, string> = {};
      data.fields.forEach((f) => {
        if (f.default_value) {
          defaults[f.id] = f.default_value;
        }
      });
      defaultsRef.current = defaults;
      setFormData(defaults);
    } catch (err: unknown) {
      // Only a 404 is a form that is not there. A network failure, a 429 or
      // a 5xx read as "removed" too, with no way to try again.
      const missing = toAppError(err).status === 404;
      setLoadFailedRetryable(!missing);
      setError(
        missing
          ? "It may have been removed, or it hasn't been published yet."
          : 'The form could not be loaded. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Follows branches through every level, so a follow-up to a question that
  // has been hidden is hidden (and not required) too.
  const visibleFieldIds = useMemo(() => getVisibleFieldIds(form?.fields ?? [], formData), [form, formData]);
  const isFieldVisible = (field: PublicFormField): boolean => visibleFieldIds.has(field.id);

  // A file or signature answer is an upload, not text to match.
  const hasBadFormat = (field: PublicFormField): boolean =>
    !isFileFieldType(field.field_type) && failsAnswerFormat(field.validation_pattern, formData[field.id] ?? '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || submitInFlight.current) return;

    // Validate required fields (skip hidden conditional fields)
    for (const field of form.fields) {
      if (!isFieldVisible(field)) continue;
      if (field.required && !formData[field.id]?.trim()) {
        setError(`“${field.label}” is required.`);
        return;
      }
    }

    const badFormat = form.fields.filter((field) => isFieldVisible(field) && hasBadFormat(field));
    setBadFormatIds(new Set(badFormat.map((field) => field.id)));
    if (badFormat[0]) {
      setError('Some answers need attention before the form can be sent.');
      document.getElementById(fieldInputId(badFormat[0].id))?.focus();
      return;
    }

    // Held from before the challenge: reCAPTCHA's token is a network call, and
    // a second tap while it runs sent a second submission with a fresh token.
    submitInFlight.current = true;
    let captchaToken: string | null = null;
    if (captcha.required) {
      captchaToken = await captcha.getToken();
      if (!captchaToken) {
        submitInFlight.current = false;
        setError('Complete the challenge below, then submit.');
        return;
      }
    }

    try {
      setSubmitting(true);
      setError(null);
      // An answer left in a question that is now hidden belongs to a branch
      // the visitor backed out of; it stays in state but is not sent.
      const visibleAnswers = Object.fromEntries(
        Object.entries(formData).filter(([fieldId]) => visibleFieldIds.has(fieldId))
      );
      const answers = JSON.stringify(Object.entries(visibleAnswers).sort(([a], [b]) => a.localeCompare(b)));
      if (answersSentWithKey.current !== null && answersSentWithKey.current !== answers) {
        submissionKey.current = newSubmissionKey();
      }
      answersSentWithKey.current = answers;
      const result = await publicFormsService.submitForm(
        slug ?? '',
        visibleAnswers,
        honeypotRef.current?.value || undefined,
        captchaToken || undefined,
        submissionKey.current
      );
      setSubmitted(true);
      setSubmitMessage(result.message);
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Your response wasn't sent. Try again.");
      setError(msg);
      const refusal = toAppError(err).status;
      if (refusal === 401) setSignInRefused(true);
      // Recruitment closed after this page loaded. Loading the form again
      // replaces the questions with the department's notice.
      if (refusal === 409) void loadForm();
      // Provider tokens are single-use: a rejected submission must solve a new
      // challenge, or every retry replays a token the server already burned.
      captcha.reset();
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  const handleFieldChange = (fieldId: string, value: string) => {
    setFormData((prev) => ({ ...prev, [fieldId]: value }));
    setBadFormatIds((prev) => (prev.has(fieldId) ? new Set([...prev].filter((id) => id !== fieldId)) : prev));
  };

  const handleFieldBlur = (field: PublicFormField) => {
    if (hasBadFormat(field)) setBadFormatIds((prev) => new Set([...prev, field.id]));
  };

  const renderField = (field: PublicFormField) => {
    const value = formData[field.id] || '';
    const baseInputClass = 'form-input py-3';
    // Pairs the control with the visible label rendered beside it. Without it
    // every field on a public form announced as a blank edit box (workflow
    // review W22).
    const inputId = fieldInputId(field.id);
    const formatProps = {
      onBlur: () => handleFieldBlur(field),
      ...(badFormatIds.has(field.id)
        ? { 'aria-invalid': true as const, 'aria-describedby': formatErrorId(field.id) }
        : {}),
    };

    switch (field.field_type) {
      case FieldType.TEXT:
      case FieldType.EMAIL:
      case FieldType.PHONE:
        return (
          <input
            id={inputId}
            type={field.field_type === FieldType.PHONE ? 'tel' : field.field_type}
            className={baseInputClass}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
            minLength={field.min_length ?? undefined}
            maxLength={field.max_length ?? undefined}
            {...formatProps}
          />
        );

      case FieldType.NUMBER:
        return (
          <input
            id={inputId}
            type="number"
            className={baseInputClass}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
            min={field.min_value ?? undefined}
            max={field.max_value ?? undefined}
          />
        );

      case FieldType.TEXTAREA:
        return (
          <textarea
            id={inputId}
            className={`${baseInputClass} min-h-[100px]`}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
            minLength={field.min_length ?? undefined}
            maxLength={field.max_length ?? undefined}
            {...formatProps}
          />
        );

      case FieldType.DATE:
        return (
          <input
            id={inputId}
            type="date"
            className={baseInputClass}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
          />
        );

      case FieldType.TIME:
        return (
          <TimeQuarterHour
            id={inputId}
            aria-label={field.label}
            className={baseInputClass}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
          />
        );

      case FieldType.DATETIME:
        return (
          <DateTimeQuarterHour
            id={inputId}
            timeLabel={field.label}
            className={baseInputClass}
            value={value}
            onChange={(val) => handleFieldChange(field.id, val)}
            required={field.required}
          />
        );

      case FieldType.SELECT:
        return (
          <select
            id={inputId}
            className={baseInputClass}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
          >
            <option value="">{field.placeholder || 'Select an option…'}</option>
            {field.options?.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        );

      case FieldType.RADIO:
        return (
          <fieldset className="space-y-2">
            <legend className="sr-only">{field.label}</legend>
            {field.options?.map((opt) => (
              <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name={field.id}
                  value={opt.value}
                  checked={value === opt.value}
                  onChange={(e) => handleFieldChange(field.id, e.target.value)}
                  className="h-4 w-4 text-blue-600"
                />
                <span className="text-theme-text-secondary">{opt.label}</span>
              </label>
            ))}
          </fieldset>
        );

      // A multi-select stores the same comma-joined option values as a
      // checkbox group; without its own case it fell through to a free-text
      // box the server then refused unless the exact values were typed.
      case FieldType.CHECKBOX:
      case FieldType.MULTISELECT:
        return (
          <fieldset className="space-y-2">
            <legend className="sr-only">{field.label}</legend>
            {field.options?.map((opt) => {
              const checked = value.split(',').includes(opt.value);
              return (
                <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const current = value ? value.split(',') : [];
                      const updated = e.target.checked
                        ? [...current, opt.value]
                        : current.filter((v) => v !== opt.value);
                      handleFieldChange(field.id, updated.join(','));
                    }}
                    className="form-checkbox"
                  />
                  <span className="text-theme-text-secondary">{opt.label}</span>
                </label>
              );
            })}
          </fieldset>
        );

      case FieldType.FILE:
        return (
          <FileAnswerInput
            id={inputId}
            labelledBy={`${inputId}-label`}
            className="form-input"
            value={value}
            onChange={(next) => handleFieldChange(field.id, next)}
          />
        );

      case FieldType.SIGNATURE:
        return (
          <SignaturePad
            labelledBy={`${inputId}-label`}
            className="form-input"
            value={value}
            onChange={(next) => handleFieldChange(field.id, next)}
          />
        );

      case FieldType.SECTION_HEADER:
        return (
          <div className="border-theme-surface-border -mb-2 border-b pb-2">
            <h3 className="text-theme-text-primary text-lg font-semibold">{field.label}</h3>
            {field.help_text && <p className="text-theme-text-muted mt-1 text-sm">{field.help_text}</p>}
          </div>
        );

      default:
        return (
          <input
            id={inputId}
            type="text"
            className={baseInputClass}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            required={field.required}
          />
        );
    }
  };

  if (loading) {
    return (
      <main id="main-content" className={statusScreenClass}>
        <div className="text-center">
          <div className="mb-4 inline-block h-10 w-10 animate-spin rounded-full border-t-3 border-b-3 border-blue-500"></div>
          <p className="text-theme-text-secondary">Loading form…</p>
        </div>
      </main>
    );
  }

  if (error && !form) {
    return (
      <main id="main-content" className={statusScreenClass}>
        <div className="bg-theme-surface max-w-md rounded-xl p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/10">
            <svg
              aria-hidden="true"
              className="h-8 w-8 text-red-700 dark:text-red-500"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
              />
            </svg>
          </div>
          <h2 className="text-theme-text-primary mb-2 text-xl font-bold">Form Not Available</h2>
          <p className="text-theme-text-secondary">{error}</p>
          {loadFailedRetryable && (
            <button type="button" className="btn-secondary mt-4" onClick={() => void loadForm()}>
              Try again
            </button>
          )}
        </div>
      </main>
    );
  }

  if (submitted) {
    return (
      <main id="main-content" className={statusScreenClass}>
        <div className="bg-theme-surface max-w-md rounded-xl p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-500/10">
            <svg
              aria-hidden="true"
              className="h-8 w-8 text-green-700 dark:text-green-500"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-theme-text-primary mb-2 text-xl font-bold">Submission Received</h2>
          <p className="text-theme-text-secondary">{submitMessage || 'Thank you for your submission!'}</p>
          {form?.allow_multiple_submissions && (
            <button
              onClick={() => {
                setSubmitted(false);
                setFormData({ ...defaultsRef.current });
                submissionKey.current = newSubmissionKey();
                answersSentWithKey.current = null;
              }}
              className="btn-info mt-6 px-6"
            >
              Submit Another Response
            </button>
          )}
        </div>
      </main>
    );
  }

  if (!form) return null;

  // Mirrors the public submit endpoint: a form that allows one response per
  // person needs a signed-in identity to enforce that, so it refuses
  // anonymous visitors whatever require_authentication says. Said up front,
  // before the visitor fills in answers the server would then discard.
  const formNeedsSignIn = form.require_authentication || !form.allow_multiple_submissions;
  const pause = form.recruitment_pause ?? null;
  const closedPause = pause?.mode === 'closed' ? pause : null;
  const showSignInNotice = signInRefused || (formNeedsSignIn && sessionChecked && !isAuthenticated);

  return (
    <div
      className={
        embedded ? 'p-2' : 'from-theme-bg-from via-theme-bg-via to-theme-bg-to min-h-screen bg-linear-to-br px-4 py-8'
      }
    >
      <main id="main-content" className="mx-auto max-w-2xl">
        {/* Header */}
        {embedded ? (
          <div className="mb-4">
            <h1 className="text-theme-text-primary text-xl font-bold">{form.name}</h1>
            {form.description && <p className="text-theme-text-secondary mt-1">{form.description}</p>}
          </div>
        ) : (
          <div className="bg-theme-surface mb-6 overflow-hidden rounded-xl shadow-lg">
            <div className="bg-linear-to-r from-blue-600 to-blue-700 px-8 py-6">
              {form.organization_name && <p className="mb-1 text-sm text-blue-100">{form.organization_name}</p>}
              <h1 className="text-2xl font-bold text-white">{form.name}</h1>
              {form.description && <p className="mt-2 text-blue-100">{form.description}</p>}
            </div>
          </div>
        )}

        {closedPause ? (
          <div className="bg-theme-surface rounded-xl p-8 shadow-lg" role="status">
            <h2 className="text-theme-text-primary mb-2 text-lg font-semibold">Applications are closed for now</h2>
            <p className="text-theme-text-secondary whitespace-pre-line">{closedPause.message}</p>
            {closedPause.reopens_at && (
              <p className="text-theme-text-secondary mt-2">
                Applications are expected to re-open on {formatDate(closedPause.reopens_at)}.
              </p>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              void handleSubmit(e);
            }}
            className="bg-theme-surface rounded-xl p-8 shadow-lg"
          >
            {showSignInNotice && (
              <div className="alert-info mb-6" role="note" aria-labelledby="public-form-signin-title">
                <p id="public-form-signin-title" className="text-theme-text-primary text-sm font-semibold">
                  Sign in to submit this form
                </p>
                <p className="text-theme-text-secondary mt-1 text-sm">
                  {form.organization_name ? form.organization_name : 'This department'} accepts responses to this form
                  from signed-in members only. Sign in before you start, and you will come back to this page.
                </p>
                {embedded ? (
                  // Signing in cannot happen inside another site's frame: the
                  // sign-in page refuses to be framed, and the session cookie is
                  // a third-party cookie here. The standalone form, in a tab of
                  // its own, can do both.
                  <a
                    href={`/f/${slug ?? ''}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary mobile-touch-target mt-3 inline-flex items-center"
                  >
                    Open the form to sign in
                  </a>
                ) : (
                  <Link
                    to="/login"
                    state={{ from: { pathname: `/f/${slug ?? ''}` } }}
                    className="btn-primary mobile-touch-target mt-3 inline-flex items-center"
                  >
                    Sign in
                  </Link>
                )}
              </div>
            )}
            {pause && (
              <div className="alert-info mb-6" role="note" aria-labelledby="public-form-pause-title">
                <p id="public-form-pause-title" className="text-theme-text-primary text-sm font-semibold">
                  Applications are being kept on file
                </p>
                <p className="text-theme-text-secondary mt-1 text-sm whitespace-pre-line">{pause.message}</p>
                {pause.reopens_at && (
                  <p className="text-theme-text-secondary mt-1 text-sm">
                    Recruitment is expected to re-open on {formatDate(pause.reopens_at)}.
                  </p>
                )}
              </div>
            )}
            {error && (
              <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert">
                <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
              </div>
            )}

            {/* Form Fields */}
            <div className="space-y-6">
              {form.fields.map((field) => {
                if (!isFieldVisible(field)) return null;

                if (field.field_type === FieldType.SECTION_HEADER) {
                  return (
                    <div key={field.id} className="pt-4">
                      {renderField(field)}
                    </div>
                  );
                }

                return (
                  <div
                    key={field.id}
                    className={
                      field.width === 'half'
                        ? 'inline-block w-full sm:w-1/2 sm:pr-2'
                        : field.width === 'third'
                          ? 'inline-block w-full sm:w-1/3 sm:pr-2'
                          : ''
                    }
                  >
                    <label
                      id={`${fieldInputId(field.id)}-label`}
                      // A radio, checkbox or multi-select group is named by its
                      // own legend, and a file or signature by this label's id;
                      // there is no single control for it to point at.
                      {...(GROUPED_FIELD_TYPES.includes(field.field_type) ? {} : { htmlFor: fieldInputId(field.id) })}
                      className="text-theme-text-secondary mb-1 block text-sm font-medium"
                    >
                      {field.label}
                      {field.required && <span className="ml-1 text-red-700 dark:text-red-500">*</span>}
                    </label>
                    {field.help_text && <p className="text-theme-text-muted mb-2 text-xs">{field.help_text}</p>}
                    {field.is_sensitive && (
                      <p className="text-theme-text-muted mb-2 text-xs">
                        This answer is stored encrypted and is visible only to authorized staff.
                      </p>
                    )}
                    {renderField(field)}
                    {badFormatIds.has(field.id) && (
                      <p
                        id={formatErrorId(field.id)}
                        className="mt-1 text-sm text-red-700 dark:text-red-400"
                        role="alert"
                      >
                        {ANSWER_FORMAT_MESSAGE}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Honeypot field - hidden from real users, catches bots */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: '-9999px',
                top: '-9999px',
                opacity: 0,
                height: 0,
                overflow: 'hidden',
              }}
            >
              <label htmlFor="website">Website</label>
              <input type="text" id="website" name="website" tabIndex={-1} autoComplete="off" ref={honeypotRef} />
            </div>

            {/* Challenge — renders nothing unless the server enforces one */}
            {captcha.required && (
              <div className="mt-6">
                <div ref={captcha.containerRef} />
                {captcha.error && (
                  <p className="mt-2 text-sm text-red-700 dark:text-red-500" role="alert">
                    {captcha.error}
                  </p>
                )}
              </div>
            )}

            {/* Submit */}
            <div className="border-theme-surface-border mt-8 border-t pt-6">
              <button
                type="submit"
                disabled={submitting}
                className="btn-info w-full px-6 py-3 font-semibold disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg aria-hidden="true" className="h-5 w-5 animate-spin" viewBox="0 0 24 24">
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                        fill="none"
                      />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                      />
                    </svg>
                    Submitting…
                  </span>
                ) : (
                  'Submit'
                )}
              </button>
            </div>
          </form>
        )}

        {/* Footer */}
        {!embedded && <p className="text-theme-text-muted mt-6 text-center text-xs">Powered by The Logbook</p>}
      </main>
    </div>
  );
};

export default PublicFormPage;
