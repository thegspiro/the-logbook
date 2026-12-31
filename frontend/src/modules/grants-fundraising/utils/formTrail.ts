import type { BreadcrumbItem } from '@/components/ux/Breadcrumbs';

/**
 * The trail above a full-page grants form. The list crumb is the way back, so
 * it runs the form's own `leave`, which asks before discarding what was
 * entered. The module crumb is plain text for the same reason: a link there
 * would lose the entries without asking.
 */
export const formTrail = (listLabel: string, leave: () => void): BreadcrumbItem[] => [
  { label: 'Grants & Fundraising' },
  { label: listLabel, onClick: leave, ariaLabel: `Back to ${listLabel}` },
];
