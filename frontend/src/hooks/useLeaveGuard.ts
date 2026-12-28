import { useCallback, type MouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { useConfirm } from '../contexts/ConfirmContext';

/**
 * Asks before one of a page's own links discards unsaved edits.
 *
 * `useUnsavedChanges` covers a refresh and a closed tab. A link inside the app
 * is neither, and `useBlocker` needs a data router this app does not use, so
 * the page spreads this handler on the element around its links (its header,
 * whose trail holds the way back). Links outside that element, the sidebar's
 * included, are not covered.
 */
export function useLeaveGuard(hasChanges: boolean): (event: MouseEvent<HTMLElement>) => void {
  const { confirm } = useConfirm();
  const navigate = useNavigate();

  return useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (!hasChanges || event.button !== 0) return;
      // Opening the link in another tab leaves this page, and its edits, alone.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;
      if (link.origin !== window.location.origin) return;
      // A jump to a field on this page, such as an error summary's, leaves nothing.
      if (link.hash && link.pathname === window.location.pathname && link.search === window.location.search) return;
      // Ahead of the router's own handler, which leaves a prevented click alone.
      event.preventDefault();
      const destination = `${link.pathname}${link.search}${link.hash}`;
      void (async () => {
        const leave = await confirm({
          title: 'Discard unsaved changes?',
          message: 'What you changed on this page since you last saved will be lost.',
          confirmLabel: 'Discard changes',
          cancelLabel: 'Stay here',
          variant: 'warning',
        });
        if (leave) void navigate(destination);
      })();
    },
    [hasChanges, confirm, navigate]
  );
}
