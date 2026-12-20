/**
 * Email Appearance Card
 *
 * Whether the department's mail follows each reader's light or dark mode, or
 * is always light. Following the reader is the default: every message carries
 * a dark rendering that a phone or mail app in dark mode uses, and a light one
 * for everyone else. The app's own theme cannot decide it, because that lives
 * in each browser and the server sending a reminder never sees it.
 *
 * Saved on change rather than behind a Save button: it is one choice of two,
 * and a footer of Save/Reset for it would be more to read than the choice.
 */

import React, { useEffect, useState } from 'react';
import { Loader2, SunMoon } from 'lucide-react';
import toast from 'react-hot-toast';
import { emailTemplatesService } from '../../../services/api';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import type { EmailAppearanceChoice } from '../types';

const CHOICES: { value: EmailAppearanceChoice; label: string; description: string }[] = [
  {
    value: 'auto',
    label: "Follow the reader's device",
    description:
      'A member whose phone or mail app is in dark mode sees the email dark; everyone else sees it light. Recommended.',
  },
  {
    value: 'light',
    label: 'Always light',
    description: 'Every member sees the light design, whatever their device is set to.',
  },
];

interface EmailAppearanceCardProps {
  /** Told the choice once the server has saved it, so a preview can re-render. */
  onSaved?: ((appearance: EmailAppearanceChoice) => void) | undefined;
}

const EmailAppearanceCard: React.FC<EmailAppearanceCardProps> = ({ onSaved }) => {
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const canEdit = checkPermission('settings.manage') || checkPermission('organization.update_settings');
  const [appearance, setAppearance] = useState<EmailAppearanceChoice | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    emailTemplatesService
      .getAppearance()
      .then((result) => {
        if (!cancelled) setAppearance(result.appearance);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Could not load the email appearance setting.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleChange = async (next: EmailAppearanceChoice) => {
    if (next === appearance) return;
    const previous = appearance;
    setAppearance(next);
    setIsSaving(true);
    try {
      const saved = await emailTemplatesService.updateAppearance(next);
      setAppearance(saved.appearance);
      onSaved?.(saved.appearance);
      toast.success('Email appearance saved');
    } catch (err: unknown) {
      setAppearance(previous);
      toast.error(getErrorMessage(err, 'Failed to save the email appearance'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="card space-y-4 p-4" aria-labelledby="email-appearance-heading">
      <div className="max-w-2xl">
        <h3
          id="email-appearance-heading"
          className="text-theme-text-primary flex items-center gap-2 text-base font-semibold"
        >
          <SunMoon className="h-4 w-4" aria-hidden="true" />
          Light and dark mode
          {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-label="Saving" />}
        </h3>
        <p className="text-theme-text-muted mt-1 text-sm">
          How every email the department sends looks in a mail app set to dark mode. Gmail&apos;s apps and older Outlook
          recolour mail themselves, whichever you choose.
        </p>
      </div>
      {loadError ? (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {loadError}
        </p>
      ) : appearance === null ? (
        <p className="text-theme-text-muted text-sm">Loading…</p>
      ) : (
        <fieldset className="space-y-2" disabled={!canEdit || isSaving}>
          <legend className="sr-only">Email appearance</legend>
          {CHOICES.map((choice) => (
            <label
              key={choice.value}
              className="border-theme-surface-border flex cursor-pointer items-start gap-3 rounded-md border p-3"
            >
              <input
                type="radio"
                name="email-appearance"
                value={choice.value}
                checked={appearance === choice.value}
                onChange={() => void handleChange(choice.value)}
                className="form-checkbox mt-0.5"
              />
              <span>
                <span className="text-theme-text-primary block text-sm font-medium">{choice.label}</span>
                <span className="text-theme-text-muted block text-xs">{choice.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </section>
  );
};

export default EmailAppearanceCard;
