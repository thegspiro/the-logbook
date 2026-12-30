/**
 * The "Required Event Attendance" part of a compliance profile: members the
 * profile matches must check in to a number of events of chosen types or
 * categories each period ("3 community outreach events a year").
 */

import React from 'react';
import type { ChangeEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { EventType } from '../../constants/enums';
import { getEventTypeLabel } from '../../utils/eventHelpers';
import {
  EVENT_COUNT_PERIOD_LABELS,
  EVENT_COUNT_PRORATION_LABELS,
  MONTH_NAMES,
  newEventCountRequirement,
} from '../../utils/eventCountRequirements';
import type { EventCountPeriod, EventCountProration, EventCountRequirementItem } from '../../types/training';

export interface EventCategoryOption {
  value: string;
  label: string;
}

interface Props {
  value: EventCountRequirementItem[];
  onChange: (next: EventCountRequirementItem[]) => void;
  categories: EventCategoryOption[];
}

const PERIODS = Object.keys(EVENT_COUNT_PERIOD_LABELS) as EventCountPeriod[];
const PRORATIONS = Object.keys(EVENT_COUNT_PRORATION_LABELS) as EventCountProration[];
const EVENT_TYPES = Object.values(EventType);
const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

const toggle = (list: string[], value: string): string[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

const EventCountRequirementsEditor: React.FC<Props> = ({ value, onChange, categories }) => {
  const update = (index: number, patch: Partial<EventCountRequirementItem>) =>
    onChange(value.map((req, i) => (i === index ? { ...req, ...patch } : req)));

  // A category the department has since retired still shows, so it can be
  // unticked; the backend keeps one already stored.
  const categoryOptions = (req: EventCountRequirementItem): EventCategoryOption[] => [
    ...categories,
    ...req.custom_categories
      .filter((c) => !categories.some((o) => o.value === c))
      .map((c) => ({ value: c, label: `${c} (retired)` })),
  ];

  return (
    <div className="space-y-3">
      {value.map((req, index) => {
        const base = `event-count-${index}`;
        return (
          <fieldset key={req.id ?? `new-${index}`} className="border-theme-surface-border rounded-lg border p-3">
            <legend className="sr-only">{req.name.trim() || `Event count requirement ${index + 1}`}</legend>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <label htmlFor={`${base}-name`} className="form-label">
                  Name
                </label>
                <input
                  id={`${base}-name`}
                  className="form-input"
                  maxLength={100}
                  value={req.name}
                  placeholder="Community outreach"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => update(index, { name: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`${base}-count`} className="form-label">
                  Events
                </label>
                <input
                  inputMode="numeric"
                  id={`${base}-count`}
                  type="number"
                  className="form-input w-24"
                  min={1}
                  max={1000}
                  step={1}
                  value={req.required_count || ''}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    update(index, { required_count: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <label htmlFor={`${base}-period`} className="form-label">
                  Period
                </label>
                <select
                  id={`${base}-period`}
                  className="form-input w-auto"
                  value={req.period}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                    update(index, { period: e.target.value as EventCountPeriod })
                  }
                >
                  {PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {EVENT_COUNT_PERIOD_LABELS[p].option}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => onChange(value.filter((_, i) => i !== index))}
                className="btn-icon text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/20"
                aria-label={`Remove ${req.name.trim() || 'event count requirement'}`}
                title="Remove event count requirement"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor={`${base}-month`} className="form-label">
                  Periods start on
                </label>
                <div className="flex gap-2">
                  <select
                    id={`${base}-month`}
                    className="form-input w-auto"
                    value={req.period_start_month}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                      update(index, { period_start_month: Number(e.target.value) })
                    }
                  >
                    {MONTH_NAMES.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <select
                    className="form-input w-auto"
                    aria-label="Day of the month periods start on"
                    value={req.period_start_day}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                      update(index, { period_start_day: Number(e.target.value) })
                    }
                  >
                    {DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor={`${base}-proration`} className="form-label">
                  Members who join during a period
                </label>
                <select
                  id={`${base}-proration`}
                  className="form-input w-auto"
                  value={req.proration}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => {
                    const proration = e.target.value as EventCountProration;
                    update(index, {
                      proration,
                      proration_percent: proration === 'fixed_percent' ? (req.proration_percent ?? 50) : null,
                    });
                  }}
                >
                  {PRORATIONS.map((p) => (
                    <option key={p} value={p}>
                      {EVENT_COUNT_PRORATION_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              {req.proration === 'fixed_percent' && (
                <div>
                  <label htmlFor={`${base}-percent`} className="form-label">
                    Percentage owed
                  </label>
                  <input
                    inputMode="numeric"
                    id={`${base}-percent`}
                    type="number"
                    className="form-input w-24"
                    min={1}
                    max={100}
                    step={1}
                    value={req.proration_percent ?? ''}
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      update(index, { proration_percent: e.target.value === '' ? null : Number(e.target.value) })
                    }
                  />
                </div>
              )}
            </div>
            <p className="text-theme-text-secondary mt-1 text-xs">
              {req.proration === 'time_left' &&
                'A member who joins with half the period left owes half the count, rounded up.'}
              {req.proration === 'fixed_percent' &&
                'A member who joins after the period starts owes this share of the count, rounded up, whenever they joined.'}
              {req.proration === 'none' && 'A member who joins during the period owes the full count.'}
            </p>

            <div className="mt-3">
              <p className="form-label" id={`${base}-kinds`}>
                Events that count
              </p>
              <p className="text-theme-text-secondary mb-1 text-xs">
                A member's validated check-in at an event of any type or category ticked here counts. Cancelled events
                never do.
              </p>
              <div className="flex flex-wrap gap-x-4" role="group" aria-labelledby={`${base}-kinds`}>
                {EVENT_TYPES.map((type) => (
                  <label key={type} className="mobile-touch-target flex items-center justify-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={req.event_types.includes(type)}
                      onChange={() => update(index, { event_types: toggle(req.event_types, type) })}
                    />
                    <span className="text-theme-text-primary">{getEventTypeLabel(type)}</span>
                  </label>
                ))}
                {categoryOptions(req).map((cat) => (
                  <label
                    key={`cat-${cat.value}`}
                    className="mobile-touch-target flex items-center justify-start gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={req.custom_categories.includes(cat.value)}
                      onChange={() => update(index, { custom_categories: toggle(req.custom_categories, cat.value) })}
                    />
                    <span className="text-theme-text-primary">{cat.label}</span>
                    <span className="text-theme-text-secondary text-xs">(category)</span>
                  </label>
                ))}
              </div>
            </div>

            <label className="mobile-touch-target mt-3 flex items-start justify-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={req.quarterly_reminders}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  update(index, { quarterly_reminders: e.target.checked })
                }
              />
              <span>
                <span className="text-theme-text-primary block">Email quarterly reminders</span>
                <span className="text-theme-text-secondary block text-xs">
                  At the start of each quarter, members who have not met this yet get an email with their count and the
                  events that counted. Members can turn these emails off unless the department makes them required.
                </span>
              </span>
            </label>
          </fieldset>
        );
      })}
      <button
        type="button"
        onClick={() => onChange([...value, newEventCountRequirement()])}
        className="flex items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-300"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add event attendance requirement
      </button>
    </div>
  );
};

export default EventCountRequirementsEditor;
