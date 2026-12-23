import React, { useState } from 'react';
import { FormField } from '@/components/ux/FormField';
import { formsService } from '../../services/api';
import type { FormDetailDef } from '../../services/api';
import { getErrorMessage } from '../../utils/errorHandling';

interface FormNotifySettingsProps {
  form: FormDetailDef;
  /** Called with what was saved, so the screen's copy of the form matches. */
  onSaved: (saved: { notify_on_submission: boolean; notification_emails: string[] }) => void;
}

const splitAddresses = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((address) => address.trim())
      .filter(Boolean)
  ),
];

/** Who is emailed when a response to this form comes in. */
export const FormNotifySettings: React.FC<FormNotifySettingsProps> = ({ form, onSaved }) => {
  const [enabled, setEnabled] = useState(form.notify_on_submission);
  const [addresses, setAddresses] = useState((form.notification_emails ?? []).join(', '));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const list = splitAddresses(addresses);
  const changed =
    enabled !== form.notify_on_submission || list.join(',') !== (form.notification_emails ?? []).join(',');

  const handleSave = async () => {
    if (enabled && list.length === 0) {
      setError('Enter at least one email address.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await formsService.updateForm(form.id, { notify_on_submission: enabled, notification_emails: list });
      onSaved({ notify_on_submission: enabled, notification_emails: list });
      setSaved(true);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The email setting could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card-secondary mb-4 p-4">
      <label htmlFor="editor-notify" className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          id="editor-notify"
          checked={enabled}
          disabled={saving}
          onChange={(e) => {
            setEnabled(e.target.checked);
            setError(null);
            setSaved(false);
          }}
          className="form-checkbox mt-0.5 shrink-0"
        />
        <span className="text-sm">
          <span className="text-theme-text-primary block font-medium">Email someone about each response</span>
          <span className="text-theme-text-muted mt-0.5 block text-xs">
            The email names the form and who sent the response. It never includes the answers.
          </span>
        </span>
      </label>
      {enabled && (
        <FormField
          label="Send to"
          required
          className="mt-3"
          error={error}
          hint="Separate addresses with commas. Up to 20."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="email"
              value={addresses}
              disabled={saving}
              onChange={(e) => {
                setAddresses(e.target.value);
                setError(null);
                setSaved(false);
              }}
              className="form-input"
            />
          )}
        </FormField>
      )}
      {!enabled && error && (
        <p role="alert" className="mt-2 text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {(changed || saved) && (
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              void handleSave();
            }}
            disabled={saving || !changed}
            className="btn-primary"
          >
            {saving ? 'Saving…' : 'Save email setting'}
          </button>
          <span role="status" className="text-theme-text-muted text-sm">
            {saved && !changed ? 'Saved' : ''}
          </span>
        </div>
      )}
    </div>
  );
};
