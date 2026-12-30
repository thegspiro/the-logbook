import React from 'react';
import { Bell } from 'lucide-react';
import { labelClass, selectClass } from '../eventFormConstants';
import type { EventFormModel } from '../useEventFormModel';

interface NotificationsSectionProps {
  model: Pick<EventFormModel, 'formData' | 'update' | 'handleReminderTargetChange'>;
  /** `steps`: the training form, which labels the add-a-reminder picker on screen. */
  variant?: 'single-page' | 'steps' | undefined;
}

/** Who is reminded, and when. */
const LEAD_TIME_UNITS = [
  { hours: 168, name: 'week' },
  { hours: 24, name: 'day' },
  { hours: 1, name: 'hour' },
] as const;

/** Every part of the lead time: 36 hours is "1 day 12 hours", not "1 day". */
const leadTimeLabel = (hours: number): string => {
  let rest = hours;
  return LEAD_TIME_UNITS.flatMap((unit) => {
    const count = Math.floor(rest / unit.hours);
    rest -= count * unit.hours;
    return count > 0 ? [`${count} ${unit.name}${count === 1 ? '' : 's'}`] : [];
  }).join(' ');
};

export const NotificationsSection: React.FC<NotificationsSectionProps> = ({ model, variant = 'single-page' }) => {
  const steps = variant === 'steps';
  const { formData, update, handleReminderTargetChange } = model;
  return (
    <section className="space-y-4">
      <h2 className="text-theme-text-primary flex items-center space-x-2 text-lg font-bold">
        <Bell className="h-5 w-5 text-red-700" />
        <span>Notifications</span>
      </h2>

      <div>
        <label htmlFor="reminder-target" className={labelClass}>
          Who should receive reminders?
        </label>
        <select
          id="reminder-target"
          value={formData.send_reminders ? formData.reminder_target || 'going' : 'none'}
          onChange={(e) => handleReminderTargetChange(e.target.value as 'going' | 'all' | 'none')}
          className={selectClass}
        >
          <option value="going">Members who sign up</option>
          <option value="all">All active members</option>
          <option value="none">No reminders</option>
        </select>
        <p className="text-theme-text-muted mt-1 text-xs">
          In-app reminders go to this group; email also follows each member's notification preferences.
        </p>
      </div>

      {formData.send_reminders && (
        <div role="group" aria-label="Reminder Schedule" className="space-y-3 border-l-2 border-red-500/30 pl-4">
          <span className={labelClass}>Reminder Schedule</span>

          {(formData.reminder_schedule || [24]).length > 0 && (
            <div className="flex flex-wrap gap-2">
              {[...(formData.reminder_schedule || [24])]
                .sort((a, b) => b - a)
                .map((hours) => (
                  <span
                    key={hours}
                    className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-800 dark:text-red-300"
                  >
                    {leadTimeLabel(hours)} before
                    <button
                      type="button"
                      onClick={() => {
                        const left = (formData.reminder_schedule || [24]).filter((h) => h !== hours);
                        // With no time left there is no reminder. Kept on, an
                        // empty schedule is read as the department's default
                        // one, and the reminder just removed goes out anyway.
                        if (left.length === 0) handleReminderTargetChange('none');
                        else update({ reminder_schedule: left });
                      }}
                      className="touch-target-phone ml-0.5 inline-flex items-center justify-center hover:text-red-900 dark:hover:text-red-100"
                      aria-label={`Remove ${hours}-hour reminder`}
                    >
                      &times;
                    </button>
                  </span>
                ))}
            </div>
          )}

          {steps && (
            <label htmlFor="add-reminder" className={labelClass}>
              Add a reminder
            </label>
          )}
          <select
            id="add-reminder"
            aria-label={steps ? undefined : 'Add a reminder'}
            value=""
            onChange={(e) => {
              const val = parseInt(e.target.value);
              if (val && !(formData.reminder_schedule || []).includes(val)) {
                update({ reminder_schedule: [...(formData.reminder_schedule || []), val] });
              }
            }}
            className="form-input w-full py-2"
          >
            <option value="">+ Add a reminder...</option>
            {[
              { value: 1, label: '1 hour before' },
              { value: 2, label: '2 hours before' },
              { value: 4, label: '4 hours before' },
              { value: 12, label: '12 hours before' },
              { value: 24, label: '1 day before' },
              { value: 48, label: '2 days before' },
              { value: 72, label: '3 days before' },
              { value: 168, label: '1 week before' },
            ]
              .filter(({ value }) => !(formData.reminder_schedule || []).includes(value))
              .map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
        </div>
      )}
    </section>
  );
};
