import type { BreadcrumbItem } from '../ux/Breadcrumbs';

/**
 * Leads every administration trail. Plain text, not a link: there is no
 * `/admin` page to send it to, and the side navigation's Administration
 * heading is a section label for the same reason.
 */
export const ADMINISTRATION_CRUMB: BreadcrumbItem = { label: 'Administration' };
