/**
 * Template Editor Component
 *
 * The form fields for one email template: subject, footer, CC/BCC, the
 * variable and block palettes, the HTML body, and the collapsed plain-text
 * and CSS boxes.
 *
 * It does not own the draft and does not own Save. Both live in the page:
 * Save is a sticky pair in the header, because with the editor and preview
 * side by side the button was scrolling out of sight while the thing it saves
 * stayed on screen; and the draft has a second reader now — the live preview
 * renders the body you are typing, not the one on the server.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Variable, ChevronDown, ChevronUp, Info, UserCheck } from 'lucide-react';
import type { EmailFooter, EmailTemplate, TemplateVariable } from '../types';
import type { TemplateDraft } from '../hooks/useTemplateDraft';
import { BlockPalette } from './BlockPalette';
import { CcPositionsField } from './CcPositionsField';
import { COLOURWAYS, EMAIL_LAYOUTS, FALLBACK_COLOURWAY } from '../constants/blocks';
import { FIELD_ERROR_CLASS } from '../../../components/ux/FormField';

/** The editor fields a save can refuse, by the request key they write. */
export type TemplateEditorField = 'subject' | 'html_body' | 'text_body' | 'status_chip' | 'default_cc' | 'default_bcc';

interface TemplateEditorProps {
  template: EmailTemplate;
  /** The unsaved state, owned by the page. */
  draft: TemplateDraft;
  /**
   * Signature variables from the department office directory. Kept separate
   * from the template's own variables: they apply to every template, so
   * folding them into one list would bury the type-specific ones.
   */
  officerVariables?: TemplateVariable[];
  /** The department's footer library, for the "closes with" picker. */
  footers?: EmailFooter[];
  /** Which footer a template that has not chosen one renders with. */
  footerDefaultKey?: string;
  /** Refusals from the last save, by field; editing a field answers its own. */
  errors?: Partial<Record<TemplateEditorField, string>> | undefined;
  onFieldEdit?: ((field: TemplateEditorField) => void) | undefined;
}

function hasDefaultCopies(template: EmailTemplate): boolean {
  return (
    (template.default_cc?.length ?? 0) > 0 ||
    (template.default_bcc?.length ?? 0) > 0 ||
    (template.default_cc_position_ids?.length ?? 0) > 0
  );
}

export const TemplateEditor: React.FC<TemplateEditorProps> = ({
  template,
  draft,
  officerVariables = [],
  footers = [],
  footerDefaultKey = '',
  errors = {},
  onFieldEdit,
}) => {
  const {
    subject,
    setSubject,
    htmlBody,
    setHtmlBody,
    textBody,
    setTextBody,
    footerKey,
    setFooterKey,
    headerAccent,
    setHeaderAccent,
    statusChip,
    setStatusChip,
    layout,
    setLayout,
    defaultCc,
    setDefaultCc,
    defaultBcc,
    setDefaultBcc,
    ccPositionIds,
    setCcPositionIds,
    ccError,
    bccError,
  } = draft;

  const [showTextBody, setShowTextBody] = useState(false);
  const [showVariables, setShowVariables] = useState(false);
  const [showOfficerVariables, setShowOfficerVariables] = useState(false);
  const [showRecipients, setShowRecipients] = useState(() => hasDefaultCopies(template));
  const edited = (field: TemplateEditorField) => onFieldEdit?.(field);
  // A refused copy list opens the section, so the reason is on screen.
  const copiesRefused = Boolean(errors.default_cc || errors.default_bcc);
  useEffect(() => {
    if (copiesRefused) setShowRecipients(true);
  }, [copiesRefused]);
  // Likewise a refused plain-text body, which is collapsed by default.
  const textBodyRefused = Boolean(errors.text_body);
  useEffect(() => {
    if (textBodyRefused) setShowTextBody(true);
  }, [textBodyRefused]);
  /** Error text and its id, for a hand-built field. */
  const errorFor = (field: TemplateEditorField, id: string) =>
    errors[field] ? (
      <p id={id} className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
        {errors[field]}
      </p>
    ) : null;
  const htmlRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setShowRecipients(hasDefaultCopies(template));
  }, [template]);

  /**
   * Drop *snippet* in at the cursor, or append when the textarea has never
   * been focused. Generalised from the variable chips, which did exactly this
   * for a `{{tag}}` — a block is the same operation with a longer string.
   */
  const insertSnippet = useCallback(
    (snippet: string) => {
      const textarea = htmlRef.current;
      if (!textarea) {
        setHtmlBody((prev) => prev + snippet);
        return;
      }
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      setHtmlBody((prev) => prev.slice(0, start) + snippet + prev.slice(end));
      // The cursor lands after what was inserted, so a run of clicks builds a
      // body in order rather than stacking everything at one offset.
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.selectionStart = start + snippet.length;
        textarea.selectionEnd = start + snippet.length;
      });
    },
    [setHtmlBody]
  );

  const insertVariable = useCallback(
    (variable: TemplateVariable) => insertSnippet(`{{${variable.name}}}`),
    [insertSnippet]
  );

  const labelClass = 'form-label';
  const inputClass = 'form-input font-mono';
  const plainInputClass = 'form-input';

  // Falls back to the first colourway so the preview pill is never colourless
  // for a template that predates these columns.
  const chipPreview = COLOURWAYS.find((c) => c.accent === headerAccent.toLowerCase()) ?? FALLBACK_COLOURWAY;

  const defaultFooter = footers.find((footer) => footer.key === footerDefaultKey);
  // Falls back to the default footer, matching what the renderer does with a
  // key naming a footer that has since been deleted.
  const selectedFooter = footers.find((footer) => footer.key === footerKey) ?? defaultFooter;

  return (
    <div className="space-y-4">
      {/* Subject */}
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="template-subject" className={labelClass}>
            Subject Line
            <span className={FIELD_ERROR_CLASS} aria-hidden="true">
              {' '}
              *
            </span>
          </label>
          <span
            className={`text-xs ${subject.length > 60 ? 'text-yellow-500' : 'text-theme-text-muted'}`}
            aria-live="polite"
          >
            {subject.length}/500{subject.length > 60 ? ' — may be truncated in some email clients' : ''}
          </span>
        </div>
        <input
          id="template-subject"
          type="text"
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            edited('subject');
          }}
          className={plainInputClass}
          placeholder="Email subject..."
          maxLength={500}
          aria-required
          aria-invalid={errors.subject ? true : undefined}
          aria-describedby={errors.subject ? 'template-subject-error' : undefined}
        />
        {errorFor('subject', 'template-subject-error')}
      </div>

      {/* Footer */}
      {footers.length > 0 && (
        <div>
          <label htmlFor="template-footer" className={labelClass}>
            Closes with
          </label>
          <select
            id="template-footer"
            value={footerKey}
            onChange={(e) => setFooterKey(e.target.value)}
            className="form-input"
            aria-describedby="footer-hint"
          >
            <option value="">
              Department default
              {defaultFooter ? ` — ${defaultFooter.name}` : ''}
            </option>
            {footers.map((footer) => (
              <option key={footer.key} value={footer.key}>
                {footer.name}
              </option>
            ))}
          </select>
          <p id="footer-hint" className="text-theme-text-muted mt-1 text-xs">
            {selectedFooter?.description ||
              'Edit the wording under the Footers tab — it applies to every template using it.'}
          </p>
        </div>
      )}

      {/* Layout and accent.
          Both are columns on the template rather than hexes buried in the
          body, which is what makes a colourway something an officer can
          change from here instead of it taking a deploy. The seven accents
          are the only ones the API accepts: each carries white button text
          and tints a chip behind text of its own colour, and both are easy
          to get wrong by eye and fail for the member squinting at a phone
          in daylight. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <span className={labelClass}>Layout</span>
          <div className="bg-theme-surface-secondary mt-1 flex rounded-lg p-0.5">
            {EMAIL_LAYOUTS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setLayout(option.id)}
                aria-pressed={(layout || 'notice') === option.id}
                title={option.hint}
                className={`mobile-touch-target flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  (layout || 'notice') === option.id
                    ? 'bg-red-800 text-white'
                    : 'text-theme-text-muted hover:text-theme-text-primary'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={labelClass}>Header accent</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {COLOURWAYS.map((option) => {
              const isSelected = headerAccent.toLowerCase() === option.accent;
              return (
                <button
                  key={option.accent}
                  type="button"
                  onClick={() => setHeaderAccent(option.accent)}
                  aria-pressed={isSelected}
                  aria-label={option.label}
                  title={option.label}
                  style={{ backgroundColor: option.accent }}
                  className={`touch:h-11 touch:w-11 h-[22px] w-[22px] rounded-md transition-shadow ${
                    isSelected ? 'ring-2 ring-white ring-offset-2 ring-offset-current' : ''
                  }`}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Status chip */}
      <div>
        <label htmlFor="template-chip" className={labelClass}>
          Status chip
        </label>
        <div className="flex items-center gap-3">
          <input
            id="template-chip"
            type="text"
            value={statusChip}
            onChange={(e) => {
              setStatusChip(e.target.value);
              edited('status_chip');
            }}
            className={`${plainInputClass} min-w-0 flex-1`}
            placeholder="Action required"
            maxLength={40}
            aria-invalid={errors.status_chip ? true : undefined}
            aria-describedby={errors.status_chip ? 'template-chip-error chip-hint' : 'chip-hint'}
          />
          {/* Shown as it will render, because the chip is uppercased and
              letter-spaced by the email stylesheet — what is typed here and
              what a member sees are not the same string. */}
          <span
            className="inline-block shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-[0.08em] uppercase"
            style={{
              backgroundColor: chipPreview.tint,
              color: chipPreview.accent,
            }}
          >
            {statusChip || 'No chip'}
          </span>
        </div>
        {errorFor('status_chip', 'template-chip-error')}
        <p id="chip-hint" className="text-theme-text-muted mt-1 text-xs">
          Leave it empty and the header carries no chip at all.
        </p>
      </div>

      {/* Default CC / BCC (collapsible) */}
      <div>
        <button
          onClick={() => setShowRecipients(!showRecipients)}
          className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 flex items-center space-x-2 text-sm transition-colors"
        >
          {showRecipients ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          <span>Default CC / BCC Recipients</span>
        </button>
        {showRecipients && template.always_sent && (
          <p className="text-theme-text-muted mt-2 text-xs">
            This email carries a password, a sign-in or reset link, a ballot link or an applicant&apos;s private link,
            so it is never copied to anyone.
          </p>
        )}
        {showRecipients && !template.always_sent && template.never_copied && (
          <p className="text-theme-text-muted mt-2 text-xs">
            This email names a member&apos;s medical screening, so it goes to the member alone and is never copied to
            anyone.
          </p>
        )}
        {showRecipients && !template.always_sent && !template.never_copied && (
          <div className="mt-2 space-y-3">
            <div>
              <label htmlFor="template-default-cc" className={labelClass}>
                Default CC (comma-separated)
              </label>
              <input
                id="template-default-cc"
                type="text"
                value={defaultCc}
                onChange={(e) => {
                  setDefaultCc(e.target.value);
                  edited('default_cc');
                }}
                className={plainInputClass}
                placeholder="chief@dept.org, admin@dept.org"
                aria-invalid={ccError || errors.default_cc ? true : undefined}
                aria-describedby={ccError || errors.default_cc ? 'template-default-cc-error' : 'cc-hint'}
              />
              {ccError || errors.default_cc ? (
                <p id="template-default-cc-error" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                  {ccError ?? errors.default_cc}
                </p>
              ) : (
                <p id="cc-hint" className="text-theme-text-muted mt-1 text-xs">
                  These addresses will be CC'd on every email sent with this template.
                </p>
              )}
            </div>
            <div>
              <label htmlFor="template-default-bcc" className={labelClass}>
                Default BCC (comma-separated)
              </label>
              <input
                id="template-default-bcc"
                type="text"
                value={defaultBcc}
                onChange={(e) => {
                  setDefaultBcc(e.target.value);
                  edited('default_bcc');
                }}
                className={plainInputClass}
                placeholder="records@dept.org"
                aria-invalid={bccError || errors.default_bcc ? true : undefined}
                aria-describedby={bccError || errors.default_bcc ? 'template-default-bcc-error' : 'bcc-hint'}
              />
              {bccError || errors.default_bcc ? (
                <p id="template-default-bcc-error" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                  {bccError ?? errors.default_bcc}
                </p>
              ) : (
                <p id="bcc-hint" className="text-theme-text-muted mt-1 text-xs">
                  These addresses will be BCC'd (hidden from other recipients) on every email sent with this template.
                </p>
              )}
            </div>
            <CcPositionsField value={ccPositionIds} onChange={setCcPositionIds} />
          </div>
        )}
      </div>

      {/* Blocks */}
      <BlockPalette onInsert={insertSnippet} />

      {/* Variable helper */}
      {template.available_variables.length > 0 && (
        <div className="card-secondary">
          <button
            onClick={() => setShowVariables(!showVariables)}
            className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors"
          >
            <span className="flex items-center space-x-2">
              <Variable className="h-4 w-4" />
              <span>Available Variables ({template.available_variables.length})</span>
            </span>
            {showVariables ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showVariables && (
            <div className="border-theme-surface-border border-t px-4 pt-3 pb-3">
              <p className="text-theme-text-muted mb-2 flex items-center gap-1 text-xs">
                <Info className="h-3 w-3" />
                Click a variable to insert it at the cursor in the HTML body.
              </p>
              <div className="flex flex-wrap gap-2">
                {template.available_variables.map((v) => (
                  <button
                    key={v.name}
                    onClick={() => insertVariable(v)}
                    title={v.description}
                    className="inline-flex items-center rounded-sm border border-red-500/30 bg-red-500/10 px-2.5 py-1 font-mono text-xs text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-400"
                  >
                    {`{{${v.name}}}`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Officer signature variables (available to every template) */}
      {officerVariables.length > 0 && (
        <div className="card-secondary">
          <button
            onClick={() => setShowOfficerVariables(!showOfficerVariables)}
            className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors"
          >
            <span className="flex items-center space-x-2">
              <UserCheck className="h-4 w-4" />
              <span>Officer Signature Variables ({officerVariables.length})</span>
            </span>
            {showOfficerVariables ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showOfficerVariables && (
            <div className="border-theme-surface-border border-t px-4 pt-3 pb-3">
              <p className="text-theme-text-muted mb-2 flex items-center gap-1 text-xs">
                <Info className="h-3 w-3" />
                Resolved from the Officers tab, so a message is signed by whoever holds the office.
              </p>
              <div className="flex flex-wrap gap-2">
                {officerVariables.map((v) => (
                  <button
                    key={v.name}
                    onClick={() => insertVariable(v)}
                    title={v.description}
                    className="inline-flex items-center rounded-sm border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 font-mono text-xs text-blue-600 transition-colors hover:bg-blue-500/20 dark:text-blue-400"
                  >
                    {`{{${v.name}}}`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* HTML Body */}
      <div>
        <label htmlFor="template-html" className={labelClass}>
          HTML Body
          <span className={FIELD_ERROR_CLASS} aria-hidden="true">
            {' '}
            *
          </span>
        </label>
        <textarea
          ref={htmlRef}
          id="template-html"
          rows={16}
          value={htmlBody}
          onChange={(e) => {
            setHtmlBody(e.target.value);
            edited('html_body');
          }}
          className={inputClass}
          placeholder="<div class='container'>...</div>"
          aria-required
          aria-invalid={errors.html_body ? true : undefined}
          aria-describedby={errors.html_body ? 'template-html-error' : undefined}
        />
        {errorFor('html_body', 'template-html-error')}
      </div>

      {/* Plain-text body (collapsible) */}
      <div>
        <button
          onClick={() => setShowTextBody(!showTextBody)}
          className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 flex items-center space-x-2 text-sm transition-colors"
        >
          {showTextBody ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          <span>Plain-Text Body (Fallback)</span>
        </button>
        {showTextBody && (
          <textarea
            id="template-text"
            rows={8}
            value={textBody}
            onChange={(e) => {
              setTextBody(e.target.value);
              edited('text_body');
            }}
            className={`${inputClass} mt-2`}
            placeholder="Plain text version for email clients that don't support HTML..."
            aria-label="Plain-text body"
            aria-invalid={errors.text_body ? true : undefined}
            aria-describedby={errors.text_body ? 'template-text-error' : undefined}
          />
        )}
        {showTextBody && errorFor('text_body', 'template-text-error')}
      </div>
    </div>
  );
};
