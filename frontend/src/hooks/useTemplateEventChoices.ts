import { useEffect, useState } from 'react';
import { DEFAULT_MEMBERSHIP_TYPES } from '../components/event-form/eventFormConstants';
import { eventService } from '../services/api';
import type { EventCategoryConfig } from '../types/event';
import { asArray } from '../utils/asArray';

export interface TemplateEventChoices {
  categories: EventCategoryConfig[];
  membershipTypes: { value: string; label: string }[];
  /** False while loading and after a failed load: nothing says yet which saved values are gone. */
  loaded: boolean;
}

/** The department's event categories and member types. */
export const useTemplateEventChoices = (): TemplateEventChoices => {
  const [choices, setChoices] = useState<TemplateEventChoices>({
    categories: [],
    membershipTypes: DEFAULT_MEMBERSHIP_TYPES,
    loaded: false,
  });
  useEffect(() => {
    let cancelled = false;
    eventService.getVisibleEventTypesWithCategories().then(
      (data) => {
        const membershipTypes = asArray<{ value: string; label: string }>(data?.membership_types ?? []);
        if (cancelled || membershipTypes.length === 0) return;
        setChoices({
          categories: asArray<EventCategoryConfig>(data?.custom_event_categories ?? []),
          membershipTypes,
          loaded: true,
        });
      },
      // Non-critical: what the template already keeps is still shown and saved.
      () => undefined
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return choices;
};
