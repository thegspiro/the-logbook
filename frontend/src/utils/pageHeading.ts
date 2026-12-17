/**
 * The heading that names the page. A comma-separated selector returns the
 * first match in document order, not the first selector's match, so the query
 * runs in priority order: an onboarding or header brand h1 must not outrank the
 * page's own. An h1 outside main still names the page when it is the page's
 * title, as an emailed ballot's election name or a room display's room name
 * is. Only an h1 marked `data-brand-heading` (the department name in the
 * onboarding header) gives way, to the main region's first h2, which is where
 * each onboarding step puts its title. RouteAnnouncer reads the same heading, so the tab title and what
 * a screen reader hears on navigation cannot disagree.
 */
export function findPageHeading(root: Document = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('[role="main"] h1') ??
    root.querySelector<HTMLElement>('main h1') ??
    root.querySelector<HTMLElement>('h1:not([data-brand-heading])') ??
    root.querySelector<HTMLElement>('[role="main"] h2') ??
    root.querySelector<HTMLElement>('main h2') ??
    root.querySelector<HTMLElement>('h1')
  );
}

/**
 * Whether the page is still loading what its heading will name. A record page
 * draws a placeholder title ("Event") beside its spinner, and that title holds
 * still for as long as the request takes, so stillness alone cannot tell it
 * from the real one. `aria-busy` is the standard signal; the shared spinner and
 * page skeletons carry `data-loading-indicator` so every page using them gives
 * it without opting in.
 */
export const PAGE_LOADING_SELECTOR = 'main [aria-busy="true"], main[aria-busy="true"], main [data-loading-indicator]';

export function isPageLoading(root: Document = document): boolean {
  return root.querySelector(PAGE_LOADING_SELECTOR) !== null;
}

export function pageHeadingText(heading: HTMLElement | null): string {
  return heading?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}
