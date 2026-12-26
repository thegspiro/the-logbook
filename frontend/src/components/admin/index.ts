/**
 * The shared administration-page frame.
 *
 * Every admin page keeps the header, headline numbers, attention button and
 * section tabs in the same place. Import from here rather than reaching for a file — a new
 * admin page should inherit the frame, not re-derive it.
 */

export { AdminHubFrame } from './AdminHubFrame';
export { AdminPageHeader } from './AdminPageHeader';
export type { AdminHubAction } from './AdminHubFrame';
export { AdminAttentionQueue } from './AdminAttentionQueue';
export { AdminPageTabs } from './AdminPageTabs';
export { adminTabPanelProps } from './adminTabPanel';
export { AdminHubNavCard } from './AdminHubNavCard';
export { AdminHubLinkRow } from './AdminHubLinkRow';
export { AdminMetricsSettings } from './AdminMetricsSettings';
export { AdminHubAreaNav } from './AdminHubAreaNav';
export type { AdminHubAreaNavArea, AdminHubAreaNavDestination } from './AdminHubAreaNav';
