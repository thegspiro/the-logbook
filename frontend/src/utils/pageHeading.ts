/**
 * The heading that names the page. A comma-separated selector returns the
 * first match in document order, not the first selector's match, so the query
 * runs in priority order: an onboarding or header brand h1 must not outrank the
 * page's own. RouteAnnouncer reads the same heading, so the tab title and what
 * a screen reader hears on navigation cannot disagree.
 */
export function findPageHeading(root: Document = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('[role="main"] h1') ??
    root.querySelector<HTMLElement>('main h1') ??
    root.querySelector<HTMLElement>('h1')
  );
}

export function pageHeadingText(heading: HTMLElement | null): string {
  return heading?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}
