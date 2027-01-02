/**
 * Their upcoming events and the Logbook event each stands for. Given
 * `onDecide`, each can be changed; a preview only shows them.
 */

import React from 'react';
import { FormField } from '../../../components/ux';
import { useTimezone } from '../../../hooks/useTimezone';
import type { EventChoice, EventDecision, OutsideEventView } from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatDateTime } from '../../../utils/dateFormatting';

interface OutsideEventListProps {
  events: OutsideEventView[];
  choices?: EventChoice[];
  busy?: boolean;
  onDecide?: (decision: EventDecision) => void;
}

const LEFT_OUT = 'left-out';

export const OutsideEventList: React.FC<OutsideEventListProps> = ({ events, choices = [], busy, onDecide }) => {
  const tz = useTimezone();
  const label = (event: EventChoice) => `${event.title}, ${formatDateTime(event.starts_at, tz)}`;
  return (
    <ul className="divide-theme-surface-border divide-y">
      {events.map((event) => {
        const suggested = event.suggestions.filter((choice) => choice.id !== event.event?.id);
        const named = new Set([event.event?.id, ...suggested.map((choice) => choice.id)]);
        const others = choices.filter((choice) => !named.has(choice.id));
        return (
          <li key={event.source_event_id} className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium wrap-anywhere">{event.title}</p>
              <p className="text-theme-text-secondary text-sm">
                {formatDateTime(event.starts_at, tz)} · {countOf(event.signups, 'sign-up')}
              </p>
            </div>
            {onDecide ? (
              <FormField label={`Logbook event for ${event.title}`} labelClassName="sr-only">
                {(field) => (
                  <select
                    {...field}
                    className="form-input"
                    disabled={busy}
                    value={event.status === 'left_out' ? LEFT_OUT : (event.event?.id ?? '')}
                    onChange={(e) =>
                      onDecide({
                        source_event_id: event.source_event_id,
                        event_id: e.target.value && e.target.value !== LEFT_OUT ? e.target.value : null,
                        left_out: e.target.value === LEFT_OUT,
                      })
                    }
                  >
                    <option value="">Not decided</option>
                    <option value={LEFT_OUT}>Leave out</option>
                    {event.event && <option value={event.event.id}>{label(event.event)}</option>}
                    {suggested.length > 0 && (
                      <optgroup label="Might be">
                        {suggested.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {label(choice)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {others.length > 0 && (
                      <optgroup label="Other upcoming events">
                        {others.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {label(choice)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                )}
              </FormField>
            ) : (
              <p className="text-theme-text-secondary min-w-0 text-sm wrap-anywhere">
                {event.event
                  ? `Goes to ${label(event.event)}`
                  : event.status === 'left_out'
                    ? 'Left out'
                    : 'No clear match. You choose after bringing the others over.'}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
};
