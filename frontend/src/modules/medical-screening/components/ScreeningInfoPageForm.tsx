/**
 * The officer's editor for the physicals information page.
 *
 * A replace: every field is sent on each save and a blank one is sent as
 * `null`, so clearing a box clears the page (CLAUDE.md pitfall #1, update
 * half). The forms members download are not uploaded here — they are the
 * files in the "Medical Screening" folder in Documents, which the page lists.
 *
 * It also names the admin-hours category a member's own physical is credited
 * to when they mark it done; left empty, no hours are offered.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { ExternalLink, Loader2, Plus, Trash2 } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import { adminHoursCategoryService } from '../../admin-hours/services/api';
import type { AdminHoursCategory } from '../../admin-hours/types';
import { SCREENING_INFO_PATH, type ScreeningInfoPage, type ScreeningInfoTextField } from '../types';
import { FormField } from '../../../components/ux/FormField';
import { RichTextEditor } from '../../../components/ux/RichTextEditor';
import { ErrorSummary } from '../../../components/ux/ErrorSummary';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import {
  buildInfoPagePayload,
  hasWords,
  infoPageFaqDrafts,
  infoPageTextValues,
  newFaqKey,
  type FaqDraft,
  type InfoPageTextValues,
} from '../utils/infoPagePayload';
import { getLoadFailureMessage } from '../../../utils/errorHandling';

/** Bounds mirrored from the backend schema (ScreeningInfoPageUpdate). */
export const INFO_TEXT_MAX = 5000;
export const FAQ_MAX_ENTRIES = 50;
const FAQ_QUESTION_MAX = 500;

type FormFieldName = ScreeningInfoTextField | 'faq_entries';

const FIELDS: FieldSpecs<FormFieldName> = {
  office_name: { id: 'info-office-name', label: 'Office name' },
  address_line1: { id: 'info-address-line1', label: 'Address' },
  address_line2: { id: 'info-address-line2', label: 'Address line 2' },
  city: { id: 'info-city', label: 'City' },
  state: { id: 'info-state', label: 'State' },
  zip_code: { id: 'info-zip', label: 'ZIP code' },
  phone: { id: 'info-phone', label: 'Phone' },
  email: { id: 'info-email', label: 'Email' },
  hours: { id: 'info-hours', label: 'Hours' },
  scheduling_instructions: { id: 'info-scheduling', label: 'How to schedule' },
  preparation_instructions: { id: 'info-preparation', label: 'What to bring and how to prepare' },
  general_information: { id: 'info-general', label: 'More information' },
  faq_entries: { id: 'info-faq', label: 'Frequently asked questions', apiKeys: ['question', 'answer'] },
};

const MAX_LENGTHS: Record<ScreeningInfoTextField, number> = {
  office_name: 255,
  address_line1: 255,
  address_line2: 255,
  city: 100,
  state: 50,
  zip_code: 20,
  phone: 50,
  email: 255,
  hours: INFO_TEXT_MAX,
  scheduling_instructions: INFO_TEXT_MAX,
  preparation_instructions: INFO_TEXT_MAX,
  general_information: INFO_TEXT_MAX,
};

const textareaClass = 'form-input min-h-24';

export const ScreeningInfoPageForm: React.FC = () => {
  const [loaded, setLoaded] = useState<ScreeningInfoPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState<InfoPageTextValues>(() => infoPageTextValues(null));
  const [faq, setFaq] = useState<FaqDraft[]>([]);
  const [hoursCategory, setHoursCategory] = useState('');
  // Active categories only, as a member could claim. null until loaded, and
  // left null when they could not be, which disables the picker.
  const [categories, setCategories] = useState<AdminHoursCategory[] | null>(null);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  // The payload the page holds now, as the editors opened it: what "unsaved
  // changes" is measured against. Taken after a plain-text page is converted
  // for the editors, so opening one does not count as a change.
  const [baseline, setBaseline] = useState('');
  // Bumped on load and save. The rich editors read their value once, when they
  // mount, so a new version remounts them with what the server now holds.
  const [version, setVersion] = useState(0);
  const [focusKey, setFocusKey] = useState(0);

  const adopt = (page: ScreeningInfoPage) => {
    const nextValues = infoPageTextValues(page);
    const nextFaq = infoPageFaqDrafts(page);
    const nextCategory = page.admin_hours_category_id ?? '';
    setLoaded(page);
    setValues(nextValues);
    setFaq(nextFaq);
    setHoursCategory(nextCategory);
    setBaseline(JSON.stringify(buildInfoPagePayload(nextValues, nextFaq, nextCategory)));
    setVersion((v) => v + 1);
  };
  const { errors, formError, setErrors, setFromApiError, clear, summary } = useFieldErrors(FIELDS);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const page = await medicalScreeningService.getInfoPage();
        if (cancelled) return;
        adopt(page);
      } catch (err: unknown) {
        if (!cancelled) setLoadError(getLoadFailureMessage(err, 'the information page'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await adminHoursCategoryService.list();
        if (!cancelled) setCategories(list);
      } catch {
        // The picker says it could not load; the rest of the page still saves,
        // and an omitted choice is sent as it was loaded.
        if (!cancelled) setCategoriesFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const isDirty = useMemo(() => {
    if (loading || loadError) return false;
    return baseline !== JSON.stringify(buildInfoPagePayload(values, faq, hoursCategory));
  }, [baseline, faq, hoursCategory, loadError, loading, values]);
  useUnsavedChanges({ hasChanges: isDirty });

  const setText = (field: ScreeningInfoTextField) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((prev) => ({ ...prev, [field]: e.target.value }));

  const setRich = (field: ScreeningInfoTextField) => (html: string) =>
    setValues((prev) => ({ ...prev, [field]: html }));

  const updateFaq = (key: string, part: 'question' | 'answer', value: string) =>
    setFaq((prev) => prev.map((entry) => (entry.key === key ? { ...entry, [part]: value } : entry)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clear();
    // A half-filled FAQ row would be refused by the server; say which.
    const halfFilled = faq.findIndex((entry) => (entry.question.trim() === '') !== !hasWords(entry.answer));
    if (halfFilled >= 0) {
      setErrors({ faq_entries: `Question ${halfFilled + 1} needs both a question and an answer.` });
      setFocusKey((k) => k + 1);
      return;
    }
    setSaving(true);
    try {
      const page = await medicalScreeningService.updateInfoPage(buildInfoPagePayload(values, faq, hoursCategory));
      adopt(page);
      toast.success('Information page saved');
    } catch (err: unknown) {
      setFromApiError(err, 'Could not save the information page. Try again.');
      setFocusKey((k) => k + 1);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading the information page</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="alert-danger" role="alert">
        {loadError}
      </div>
    );
  }

  const textField = (field: ScreeningInfoTextField, multiline = false, hint?: string) => (
    <FormField
      id={FIELDS[field].id}
      label={FIELDS[field].label}
      hint={hint}
      error={errors[field]}
      maxLength={MAX_LENGTHS[field]}
      count={values[field].length}
    >
      {(control) =>
        multiline ? (
          <textarea {...control} className={textareaClass} value={values[field]} onChange={setText(field)} />
        ) : (
          <input
            {...control}
            type={field === 'email' ? 'email' : field === 'phone' ? 'tel' : 'text'}
            className="form-input"
            value={values[field]}
            onChange={setText(field)}
          />
        )
      }
    </FormField>
  );

  // A formatted field: the toolbar editor, with the hint and error FormField
  // would give a plain one. No character counter — the stored HTML is longer
  // than the words the server's limit counts.
  const richField = (field: ScreeningInfoTextField, hint?: string) => (
    <div>
      {/* Not a <label>: the editor is a contenteditable div, which a label
          cannot name. It carries the same name through its own aria-label. */}
      <p className="form-label">{FIELDS[field].label}</p>
      {hint && (
        <p id={`${FIELDS[field].id}-hint`} className="text-theme-text-muted mb-1 text-xs">
          {hint}
        </p>
      )}
      <RichTextEditor
        key={`${field}-${version}`}
        id={FIELDS[field].id}
        value={values[field]}
        onChange={setRich(field)}
        label={FIELDS[field].label}
        describedBy={
          [hint ? `${FIELDS[field].id}-hint` : '', errors[field] ? `${FIELDS[field].id}-error` : '']
            .filter(Boolean)
            .join(' ') || undefined
        }
        invalid={Boolean(errors[field])}
      />
      {errors[field] && (
        <p id={`${FIELDS[field].id}-error`} className="mt-1 text-sm text-red-800 dark:text-red-300" role="alert">
          {errors[field]}
        </p>
      )}
    </div>
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-theme-text-secondary max-w-2xl text-sm">
          Every member can read this page, and the email a member gets when their screening is scheduled links to it and
          includes the office below. Post department information only — never a member&apos;s results.
        </p>
        <Link to={SCREENING_INFO_PATH} className="btn-secondary inline-flex items-center gap-2 text-sm">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          View as a member
        </Link>
      </div>

      <ErrorSummary items={summary} formError={formError} focusKey={focusKey} />

      <section className="card space-y-4 p-4 sm:p-6" aria-labelledby="info-office-heading">
        <h2 id="info-office-heading" className="text-theme-text-primary text-lg font-semibold">
          Where physicals take place
        </h2>
        {textField('office_name', false, 'The clinic or office members go to.')}
        {textField('address_line1')}
        {textField('address_line2')}
        <div className="grid gap-4 sm:grid-cols-3">
          {textField('city')}
          {textField('state')}
          {textField('zip_code')}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {textField('phone')}
          {textField('email')}
        </div>
        {textField('hours', true, 'For example: Mon–Fri 7:30 AM – 3:30 PM, closed holidays.')}
      </section>

      <section className="card space-y-4 p-4 sm:p-6" aria-labelledby="info-instructions-heading">
        <h2 id="info-instructions-heading" className="text-theme-text-primary text-lg font-semibold">
          Instructions
        </h2>
        {richField(
          'scheduling_instructions',
          'How a member books, reschedules or cancels. Add a link from the toolbar.'
        )}
        {richField('preparation_instructions', 'ID, forms, fasting, glasses, what to wear. Lists and bold work here.')}
        {richField('general_information')}
      </section>

      <section className="card space-y-4 p-4 sm:p-6" aria-labelledby="info-faq-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="info-faq-heading" className="text-theme-text-primary text-lg font-semibold">
            Frequently asked questions
          </h2>
          <button
            type="button"
            className="btn-secondary inline-flex items-center gap-2 text-sm"
            disabled={faq.length >= FAQ_MAX_ENTRIES}
            onClick={() => setFaq((prev) => [...prev, { key: newFaqKey(), question: '', answer: '' }])}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add question
          </button>
        </div>
        <div id={FIELDS.faq_entries.id} tabIndex={-1}>
          {errors.faq_entries && (
            <p className="mb-2 text-sm text-red-800 dark:text-red-300" role="alert">
              {errors.faq_entries}
            </p>
          )}
          {faq.length === 0 ? (
            <p className="text-theme-text-muted text-sm">No questions yet.</p>
          ) : (
            <ol className="space-y-4">
              {faq.map((entry, index) => (
                <li key={entry.key} className="border-theme-surface-border space-y-3 rounded-lg border p-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`info-faq-q-${index}`} className="form-label">
                        Question {index + 1}
                      </label>
                      <input
                        id={`info-faq-q-${index}`}
                        className="form-input"
                        maxLength={FAQ_QUESTION_MAX}
                        value={entry.question}
                        onChange={(e) => updateFaq(entry.key, 'question', e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-icon text-theme-text-muted mt-6 hover:text-red-700 dark:hover:text-red-400"
                      aria-label={`Remove question ${index + 1}`}
                      onClick={() => setFaq((prev) => prev.filter((other) => other.key !== entry.key))}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div>
                    <p className="form-label">Answer</p>
                    <RichTextEditor
                      key={`${entry.key}-${version}`}
                      id={`info-faq-a-${entry.key}`}
                      value={entry.answer}
                      onChange={(html) => updateFaq(entry.key, 'answer', html)}
                      label={`Answer to question ${index + 1}`}
                    />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <section className="card space-y-2 p-4 sm:p-6" aria-labelledby="info-forms-heading">
        <h2 id="info-forms-heading" className="text-theme-text-primary text-lg font-semibold">
          Forms
        </h2>
        <p className="text-theme-text-secondary text-sm">
          The page lists the files in the <strong>Medical Screening</strong> folder in Documents. Upload blank forms
          there (uploading needs the Documents manage permission).
          {loaded && ` ${loaded.documents.length} file${loaded.documents.length === 1 ? ' is' : 's are'} listed now.`}
        </p>
        <Link to="/documents" className="btn-secondary inline-flex items-center gap-2 text-sm">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          Open Documents
        </Link>
      </section>

      <section className="card space-y-3 p-4 sm:p-6" aria-labelledby="info-hours-heading">
        <h2 id="info-hours-heading" className="text-theme-text-primary text-lg font-semibold">
          Admin hours
        </h2>
        <p className="text-theme-text-secondary text-sm">
          When a member marks their own physical done, they can claim the time they spent as admin hours in this
          category. Their entry waits for approval like any hours they type in, and says only &ldquo;Department
          physical&rdquo; &mdash; never which screening or its result.
        </p>
        <div className="max-w-sm">
          <label htmlFor="info-hours-category" className="form-label">
            Credit physicals to
          </label>
          <select
            id="info-hours-category"
            className="form-input"
            value={hoursCategory}
            disabled={categories === null}
            onChange={(e) => setHoursCategory(e.target.value)}
          >
            <option value="">Don&apos;t offer admin hours</option>
            {/* Without the list the saved id matches no option, and a select
                then shows its first one, "Don't offer admin hours", while
                members are in fact offered hours. */}
            {hoursCategory && categories === null && (
              <option value={hoursCategory}>
                {categoriesFailed
                  ? 'The saved category (the list could not be loaded)'
                  : 'The saved category (loading the list)'}
              </option>
            )}
            {/* Only active categories are listed. One deactivated since it was
                chosen offers no hours, so it must not read as a working choice. */}
            {hoursCategory && categories && !categories.some((c) => c.id === hoursCategory) && (
              <option value={hoursCategory}>A deactivated category (offers no hours)</option>
            )}
            {(categories ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          {categoriesFailed && (
            <p className="text-theme-text-muted mt-1 text-xs">The admin hours categories could not be loaded.</p>
          )}
        </div>
      </section>

      <div className="flex justify-end">
        <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {saving ? 'Saving…' : 'Save page'}
        </button>
      </div>
    </form>
  );
};
