import type { ActionItemPriority } from '../types/minutes';

const PRIORITY_LABELS: Record<ActionItemPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

/** How an action item's stored priority reads on screen; an unknown one reads as itself. */
export const actionItemPriorityLabel = (priority: string): string =>
  (PRIORITY_LABELS as Record<string, string>)[priority] ?? priority;
