import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router';

import { findPageHeading, isPageLoading, pageHeadingText } from '../utils/pageHeading';

/** How long the page heading must hold still before it is read out. */
export const ANNOUNCE_SETTLE_MS = 500;
/** The longest a navigation waits for its page before announcing what is there. */
export const ANNOUNCE_MAX_WAIT_MS = 5000;

const MAIN_CONTENT_ID = 'main-content';
/** Read when a page never shows a heading, so the navigation is not silent. */
export const NO_HEADING_ANNOUNCEMENT = 'Page loaded';

/**
 * Tells a screen reader that a client-side navigation reached a new page. It is
 * the one live region for this: PageTransition used to announce inside the
 * signed-in layout too, and two regions read every navigation out twice.
 *
 * A full page load is announced by the screen reader itself. A router
 * navigation is not: the content under the user swaps silently, and the tab
 * title RouteTitleManager writes is not read out by NVDA, JAWS, VoiceOver or
 * TalkBack when it changes. So after following a link a blind user heard
 * nothing and could not tell whether it had worked. This reads the new page's
 * heading into a polite live region.
 *
 * Only a change of path counts. A `?tab=` or hash change is an in-page switch
 * whose own control (a tab, a section link) already reports its state, and
 * announcing it again would talk over that control.
 *
 * The page arrives in stages. The router renders a navigation in a
 * transition, so by the time the new location reaches this effect the new
 * route has committed — or, on a lazy chunk's first load, the Suspense
 * fallback has, which carries no heading. A page then often renders a
 * placeholder heading and refills it once its data arrives. While the main
 * region shows a loading indicator (isPageLoading) nothing is read, and the
 * text must then hold still for ANNOUNCE_SETTLE_MS, or "Loading" or a record
 * page's generic "Event" is what the user hears. ANNOUNCE_MAX_WAIT_MS caps the wait for a page that never settles
 * or has no heading at all, which is read as "Page loaded".
 *
 * Focus is left where it is unless it was lost. A keyboard user on a sidebar
 * link keeps their place in the navigation, which is what the skip link is for
 * jumping past. But when the focused element was removed — the phone drawer's
 * link closing with the drawer, a button on the page just left — focus falls
 * to <body>, and the next Tab or swipe starts from the top of the document.
 * Then it goes to the main region instead, which carries tabIndex={-1} for the
 * skip link already.
 */
export function RouteAnnouncer(): ReactElement {
  const location = useLocation();
  const [message, setMessage] = useState('');
  const firstPath = useRef<string | null>(location.pathname);

  useEffect(() => {
    // The first page is a full load, which the screen reader announces itself.
    if (firstPath.current === location.pathname) return undefined;
    firstPath.current = null;

    // Clearing first lets a page whose heading matches the last one's be read
    // again: a live region reports a change of text, not a repeat of it.
    setMessage('');

    let settledText = '';
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const announce = (text: string) => {
      observer.disconnect();
      clearTimeout(settleTimer);
      clearTimeout(maxWaitTimer);
      setMessage(text || NO_HEADING_ANNOUNCEMENT);
      const active = document.activeElement;
      if (!active || active === document.body) {
        document.getElementById(MAIN_CONTENT_ID)?.focus({ preventScroll: true });
      }
    };

    const check = () => {
      if (isPageLoading()) {
        // A placeholder title beside a spinner is not the page's name yet.
        clearTimeout(settleTimer);
        settledText = '';
        return;
      }
      const text = pageHeadingText(findPageHeading());
      if (!text || text === settledText) return;
      settledText = text;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => announce(settledText), ANNOUNCE_SETTLE_MS);
    };

    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-busy'],
    });
    const maxWaitTimer = setTimeout(
      () => announce(settledText || pageHeadingText(findPageHeading())),
      ANNOUNCE_MAX_WAIT_MS
    );
    check();

    return () => {
      observer.disconnect();
      clearTimeout(settleTimer);
      clearTimeout(maxWaitTimer);
    };
  }, [location.pathname]);

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="route-announcer">
      {message}
    </div>
  );
}

export default RouteAnnouncer;
