import { useEffect, useState } from 'react';
import { eventService } from '../services/api';

const NONE: Record<string, string> = {};

/**
 * The department's own event categories, value to name, for a screen that names
 * an event by its category (`getEventKindLabel`). Asked for only when `needed`,
 * because most departments have none. A failed load leaves the events under
 * their base type's name.
 */
export const useEventCategoryLabels = (needed: boolean): Record<string, string> => {
  const [labels, setLabels] = useState<Record<string, string>>(NONE);
  useEffect(() => {
    if (!needed) return undefined;
    let cancelled = false;
    eventService.getVisibleEventTypesWithCategories().then(
      (data) => {
        if (cancelled) return;
        setLabels(Object.fromEntries((data.custom_event_categories || []).map((c) => [c.value, c.label])));
      },
      () => undefined
    );
    return () => {
      cancelled = true;
    };
  }, [needed]);
  return labels;
};
