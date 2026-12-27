/**
 * The two looks an administration page's section navigation has, shared by the
 * tabs (`AdminHubCardTabs`, `AdminHubAreaNav`), the links (`AdminHubLinkRow`)
 * and `SettingsLayout`, so none of them can drift from the others.
 */

/** Rows scroll sideways on a phone and wrap from sm up, so no section is hidden on a computer. */
export const ADMIN_TAB_ROW = 'flex gap-1 px-2 sm:flex-wrap sm:overflow-visible';

/** The second level, on its own band beneath the first. */
export const ADMIN_PAGE_ROW_BAND =
  'border-theme-surface-border bg-theme-surface-secondary border-t py-1.5 first:border-t-0';

/** A page within an area: a pill, filled when open. */
export const adminPagePill = (isActive: boolean): string =>
  `focus:ring-theme-focus-ring touch:min-h-11 flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus:ring-2 focus:outline-hidden focus:ring-inset ${
    isActive
      ? 'bg-red-800 text-white'
      : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
  }`;

/** A section on the first level: the look shared by `AdminHubCardTabs` and `SettingsLayout`. */
export const adminTabLook = (isActive: boolean): string =>
  `flex shrink-0 items-center border-b-3 transition-colors ${
    isActive
      ? 'text-theme-text-primary border-red-500'
      : 'text-theme-text-muted hover:text-theme-text-primary hover:border-theme-surface-border border-transparent'
  }`;
