import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { MAX_TEMPLATE_DAYS_BEFORE, MIN_TEMPLATE_DAYS_BEFORE, type EmailSectionProps } from './types';

const TRIGGER_LABELS: Record<string, string> = {
  on_submitted: 'New request submitted',
  on_assigned: 'Coordinator assigned (internal)',
  on_in_progress: 'Request work started',
  on_scheduled: 'Request scheduled',
  on_postponed: 'Request postponed',
  on_completed: 'Event completed',
  on_declined: 'Request declined',
  on_cancelled: 'Request cancelled',
  days_before_event: 'Days before event reminder',
  volunteer_call: 'Volunteer call to the membership',
};

// These two email members, not the requester, and a request template is only
// ever sent to the requester, so attaching one to them would do nothing.
const MEMBER_ONLY_TRIGGERS = ['on_assigned', 'volunteer_call'];

const TEMPLATE_TRIGGERS = Object.entries(TRIGGER_LABELS).filter(([key]) => !MEMBER_ONLY_TRIGGERS.includes(key));

const EmailSection: React.FC<EmailSectionProps> = ({
  settings,
  saving,
  emailTemplates,
  showTemplateForm,
  onToggleTemplateForm,
  onToggleEmailTrigger,
  onCreateTemplate,
  onDeleteTemplate,
  newTemplateName,
  onNewTemplateNameChange,
  newTemplateSubject,
  onNewTemplateSubjectChange,
  newTemplateBody,
  onNewTemplateBodyChange,
  newTemplateTrigger,
  onNewTemplateTriggerChange,
  newTemplateDaysBefore,
  onNewTemplateDaysBeforeChange,
}) => {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary text-lg font-semibold">Request Emails</h2>
        <p className="text-theme-text-muted mt-1 text-sm">
          The emails a public event request sends as it moves along — to the requester, and to your coordinators — and
          reusable messages coordinators can send by hand. These do not apply to events your members create.
        </p>
      </div>

      {/* Email Triggers */}
      <div>
        <h3 className="text-theme-text-muted mb-2 text-xs font-semibold tracking-wider uppercase">Automatic Emails</h3>
        <p className="text-theme-text-muted mb-3 text-xs">Sent when a request reaches each stage.</p>
        <div className="space-y-2">
          {Object.entries(TRIGGER_LABELS).map(([key, label]) => {
            const config = settings.request_pipeline.email_triggers[key] || { enabled: false };
            return (
              <div
                key={key}
                className="border-theme-surface-border flex items-center justify-between rounded-lg border p-3"
              >
                <span className="text-theme-text-primary text-sm font-medium">{label}</span>
                <button
                  type="button"
                  onClick={() => onToggleEmailTrigger(key)}
                  disabled={saving}
                  className={`focus:ring-theme-focus-ring toggle-track-md ${
                    config.enabled ? 'bg-green-500' : 'bg-theme-surface-hover'
                  }`}
                  role="switch"
                  aria-checked={config.enabled}
                  aria-label={label}
                >
                  <span className={`toggle-knob-sm ${config.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Email Templates */}
      <div className="border-theme-surface-border border-t pt-4">
        <div className="split-row mb-3 gap-3 sm:items-center">
          <h3 className="split-row-main text-theme-text-muted text-xs font-semibold tracking-wider uppercase">
            Email Templates
          </h3>
          <button
            type="button"
            onClick={() => onToggleTemplateForm(!showTemplateForm)}
            className="split-row-aside btn-primary flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium"
          >
            <Plus className="h-4 w-4" />
            New Template
          </button>
        </div>
        <p className="text-theme-text-muted mb-3 text-xs">
          Reusable email messages for coordinators. Variables: {'{{contact_name}}'}, {'{{outreach_type}}'},{' '}
          {'{{event_date}}'}. Write only the message: it is sent inside the department&apos;s email design, which adds
          the logo, the subject as a heading, and the footer.
        </p>
        <p className="text-theme-text-muted mb-3 text-xs">
          For a Completed request, {'{{feedback_link}}'} adds an invitation to share feedback, and {'{{feedback_url}}'}{' '}
          the bare link. Both stay empty unless a feedback form is set under Handling and the requester has not answered
          yet.
        </p>

        <p className="text-theme-text-muted mb-3 text-xs">
          A template set to send automatically replaces the built-in email for that stage; if two share a stage, the
          newest is sent. {'{{decline_reason}}'} adds the reason a request was declined, and {'{{message}}'} the note on
          a postponement.
        </p>

        {showTemplateForm && (
          <div className="border-theme-surface-border bg-theme-surface-secondary/30 mb-4 space-y-3 rounded-lg border p-4">
            <input
              aria-label="Template name"
              type="text"
              value={newTemplateName}
              onChange={(e) => onNewTemplateNameChange(e.target.value)}
              placeholder="Template name (e.g., How to Find Our Building)"
              className="form-input placeholder-theme-text-muted text-sm"
            />
            <input
              aria-label="Email subject"
              type="text"
              value={newTemplateSubject}
              onChange={(e) => onNewTemplateSubjectChange(e.target.value)}
              placeholder="Email subject"
              className="form-input placeholder-theme-text-muted text-sm"
            />
            <textarea
              aria-label="Email body"
              rows={4}
              value={newTemplateBody}
              onChange={(e) => onNewTemplateBodyChange(e.target.value)}
              placeholder="Email body (HTML supported)"
              className="form-input placeholder-theme-text-muted text-sm"
            />
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={newTemplateTrigger}
                onChange={(e) => onNewTemplateTriggerChange(e.target.value)}
                className="form-input"
                aria-label="Send automatically"
              >
                <option value="">Manual send only</option>
                {TEMPLATE_TRIGGERS.map(([key, triggerLabel]) => (
                  <option key={key} value={key}>
                    {triggerLabel}
                  </option>
                ))}
              </select>
              {newTemplateTrigger === 'days_before_event' && (
                <div className="flex items-center gap-2">
                  <label htmlFor="template-days-before" className="text-theme-text-primary text-sm font-medium">
                    Days before event <span aria-hidden="true">*</span>
                  </label>
                  <input
                    id="template-days-before"
                    type="number"
                    inputMode="numeric"
                    min={MIN_TEMPLATE_DAYS_BEFORE}
                    max={MAX_TEMPLATE_DAYS_BEFORE}
                    step={1}
                    required
                    value={newTemplateDaysBefore}
                    onChange={(e) => onNewTemplateDaysBeforeChange(e.target.value)}
                    className="form-input w-24"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={onCreateTemplate}
                disabled={saving}
                className="btn-primary text-sm font-medium"
              >
                Save Template
              </button>
              <button
                type="button"
                onClick={() => onToggleTemplateForm(false)}
                className="text-theme-text-muted hover:text-theme-text-primary px-4 py-2 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          {emailTemplates.map((tpl) => (
            <div
              key={tpl.id}
              className="border-theme-surface-border flex items-center justify-between rounded-lg border p-3"
            >
              <div>
                <span className="text-theme-text-primary text-sm font-medium">{tpl.name}</span>
                <p className="text-theme-text-muted mt-0.5 text-xs">
                  Subject: {tpl.subject}
                  {tpl.trigger && (
                    <span className="ml-2 inline-flex items-center rounded-sm bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800 dark:bg-blue-500/20 dark:text-blue-400">
                      Auto: {TRIGGER_LABELS[tpl.trigger] || tpl.trigger}
                      {tpl.trigger === 'days_before_event' && tpl.trigger_days_before
                        ? ` (${tpl.trigger_days_before} ${tpl.trigger_days_before === 1 ? 'day' : 'days'})`
                        : ''}
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onDeleteTemplate(tpl.id)}
                className="text-theme-text-muted touch-target-phone shrink-0 text-sm transition-colors hover:text-red-600 dark:hover:text-red-400"
                title={`Delete “${tpl.name}”`}
                aria-label={`Delete “${tpl.name}”`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          {emailTemplates.length === 0 && !showTemplateForm && (
            <p className="text-theme-text-muted py-4 text-center text-sm italic">
              No email templates yet. Create one to send standardized messages to requesters.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default EmailSection;
