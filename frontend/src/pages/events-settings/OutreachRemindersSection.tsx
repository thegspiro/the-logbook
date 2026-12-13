/**
 * OutreachRemindersSection
 *
 * The two reminders an outreach event's organizers and the Community Outreach
 * Managers receive (owner decision, 2026-12-12), each on by default:
 *
 * - **Roles still open** — a few days before the event, while its signup sheet
 *   still has essential seats open;
 * - **Close-out** — once it is over, while its guest headcount or "How it
 *   went" is unrecorded.
 *
 * Their wording is the department's to edit, under Communications → Email
 * Templates; this screen decides only whether and when they go.
 */

import React from 'react';
import { BellRing, ClipboardCheck } from 'lucide-react';
import type { SettingsSectionProps } from './types';
import type { OutreachReminderSettings } from '../../types/event';
import {
  OUTREACH_CLOSEOUT_DEFAULT_DAYS_AFTER,
  OUTREACH_REMINDER_DAYS_MAX,
  OUTREACH_REMINDER_DAYS_MIN,
  OUTREACH_UNFILLED_ROLES_DEFAULT_DAYS_BEFORE,
} from '../../constants/config';

const REMINDER_DEFAULTS: OutreachReminderSettings = {
  unfilled_roles_enabled: true,
  unfilled_roles_days_before: OUTREACH_UNFILLED_ROLES_DEFAULT_DAYS_BEFORE,
  closeout_enabled: true,
  closeout_days_after: OUTREACH_CLOSEOUT_DEFAULT_DAYS_AFTER,
};

export interface OutreachRemindersSectionProps extends SettingsSectionProps {
  onChange: (patch: Partial<OutreachReminderSettings>) => void;
}

interface ReminderBlockProps {
  id: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  enabled: boolean;
  days: number;
  defaultDays: number;
  daysSuffix: string;
  saving: boolean;
  onToggle: () => void;
  onDays: (days: number) => void;
}

const ReminderBlock: React.FC<ReminderBlockProps> = ({
  id,
  icon,
  title,
  description,
  enabled,
  days,
  defaultDays,
  daysSuffix,
  saving,
  onToggle,
  onDays,
}) => {
  // Held locally and saved on blur or Enter: every save on this screen writes
  // immediately, so saving per keystroke would store "1" on the way to "14".
  const [draft, setDraft] = React.useState(String(days));
  React.useEffect(() => {
    setDraft(String(days));
  }, [days]);

  const parsed = Number(draft);
  const valid =
    Number.isInteger(parsed) && parsed >= OUTREACH_REMINDER_DAYS_MIN && parsed <= OUTREACH_REMINDER_DAYS_MAX;
  const commit = () => {
    if (valid && parsed !== days) onDays(parsed);
  };

  return (
    <div className="border-theme-surface-border rounded-lg border p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
            {icon}
            {title}
          </h3>
          <p className="text-theme-text-secondary mt-1 text-sm">{description}</p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          disabled={saving}
          className={`focus:ring-theme-focus-ring toggle-track-md shrink-0 ${
            enabled ? 'bg-green-500' : 'bg-theme-surface-hover'
          }`}
          role="switch"
          aria-checked={enabled}
          aria-label={`Send the ${title.toLowerCase()} reminder`}
        >
          <span className={`toggle-knob-sm ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </div>

      {enabled && (
        <div className="mt-4">
          <label htmlFor={id} className="text-theme-text-primary mb-1 block text-sm font-medium">
            When
          </label>
          <div className="flex items-center gap-3">
            <input
              id={id}
              type="number"
              inputMode="numeric"
              min={OUTREACH_REMINDER_DAYS_MIN}
              max={OUTREACH_REMINDER_DAYS_MAX}
              step={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
              }}
              disabled={saving}
              aria-invalid={!valid}
              aria-describedby={`${id}-hint`}
              className="form-input w-24"
            />
            <span className="text-theme-text-muted text-sm">{daysSuffix}</span>
          </div>
          <p
            id={`${id}-hint`}
            className={`mt-1 text-xs ${valid ? 'text-theme-text-muted' : 'text-red-700 dark:text-red-400'}`}
            role={valid ? undefined : 'alert'}
          >
            {valid
              ? `Default ${defaultDays} ${defaultDays === 1 ? 'day' : 'days'}.`
              : `Enter a whole number from ${OUTREACH_REMINDER_DAYS_MIN} to ${OUTREACH_REMINDER_DAYS_MAX}.`}
          </p>
        </div>
      )}
    </div>
  );
};

const OutreachRemindersSection: React.FC<OutreachRemindersSectionProps> = ({ settings, saving, onChange }) => {
  // The API merges the defaults in on read, but a settings payload cached
  // before the block existed, or a partial one, must not take the whole
  // Events settings screen down with it.
  const reminders: OutreachReminderSettings = { ...REMINDER_DEFAULTS, ...settings.outreach_reminders };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary text-lg font-semibold">Outreach reminders</h2>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Sent by email and in the app to an outreach event&apos;s organizer and alternate, and to every Community
          Outreach Manager. Each event is reminded about once. Edit their wording under Communications → Email
          Templates.
        </p>
      </div>

      <ReminderBlock
        id="outreach-unfilled-roles-days"
        icon={<BellRing className="h-5 w-5" aria-hidden="true" />}
        title="Roles still open"
        description="Before the event, if its signup sheet still has open seats in roles marked essential."
        enabled={reminders.unfilled_roles_enabled}
        days={reminders.unfilled_roles_days_before}
        defaultDays={OUTREACH_UNFILLED_ROLES_DEFAULT_DAYS_BEFORE}
        daysSuffix="days before the event"
        saving={saving}
        onToggle={() => onChange({ unfilled_roles_enabled: !reminders.unfilled_roles_enabled })}
        onDays={(days) => onChange({ unfilled_roles_days_before: days })}
      />

      <ReminderBlock
        id="outreach-closeout-days"
        icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
        title="Close-out"
        description='After the event, if its guest headcount or "How it went" has not been recorded.'
        enabled={reminders.closeout_enabled}
        days={reminders.closeout_days_after}
        defaultDays={OUTREACH_CLOSEOUT_DEFAULT_DAYS_AFTER}
        daysSuffix="days after the event"
        saving={saving}
        onToggle={() => onChange({ closeout_enabled: !reminders.closeout_enabled })}
        onDays={(days) => onChange({ closeout_days_after: days })}
      />
    </div>
  );
};

export default OutreachRemindersSection;
