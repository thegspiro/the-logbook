import React, { cloneElement, isValidElement } from 'react';
import { ToastBar, toast as toastApi, type Toast } from 'react-hot-toast';
import { X } from 'lucide-react';

import { firstControlIn, topmostTrapContainer } from '../hooks/useFocusTrap';

/**
 * The last control outside the toaster that focus came from, shared by every
 * notice. Moving from one notice's button to another's must not replace it
 * with the first button, or closing the second notice and then the first
 * would hand focus back to a button that is already gone.
 */
let returnFocusTo: HTMLElement | null = null;

const rememberWhereFocusCameFrom = (from: EventTarget | null) => {
  if (from instanceof HTMLElement && !from.closest('[data-rht-toaster]')) returnFocusTo = from;
};

/**
 * How each kind of notice is announced. This is set here rather than in the
 * Toaster's per-type `toastOptions`, where react-hot-toast never applies it:
 * the toaster merges `{...options, ...options[type], ...toast}`, and every
 * toast is created carrying its own default `ariaProps` (a polite status), so
 * that default always wins and an error configured as an alert was read out
 * politely like any other notice.
 */
const ERROR_ANNOUNCEMENT: Toast['ariaProps'] = { role: 'alert', 'aria-live': 'assertive' };

/**
 * The library's type requires an `aria-live` beside the role, but the alert
 * role is assertive already, and stating both can make VoiceOver on iOS read
 * an error twice. The attribute is taken back off the rendered message.
 */
const withoutRepeatedLiveRegion = (message: React.ReactNode): React.ReactNode =>
  isValidElement<React.HTMLAttributes<HTMLElement>>(message)
    ? cloneElement(message, { 'aria-live': undefined })
    : message;
const ROUTINE_ANNOUNCEMENT: Toast['ariaProps'] = { role: 'status', 'aria-live': 'polite' };

/**
 * The toaster stops every notice's timer while the pointer is over it and
 * restarts them when the pointer leaves. Closing a notice takes it out from
 * under the pointer, and a browser reports no leaving for an element that has
 * gone, so the timers would stay stopped: each later "Saved" stayed on screen
 * until somebody happened to hover it. This reports the leaving instead.
 */
const resumeTimers = (closeButton: HTMLElement) => {
  closeButton.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
};

/**
 * One notice in the app's toaster. An error carries a close button because it
 * stays until it is closed (App.tsx sets its duration to Infinity).
 *
 * A screen reader hears an error the moment it appears, whether or not it is
 * still on screen. A magnifier user does not: they see a part of the screen
 * at a time and may not reach the corner before a timed notice is gone, which
 * is WCAG 2.2.1's case. An error is also the notice that says what to fix, so
 * it is the one that has to stay readable. Success and info notices keep their
 * timer, as nothing is lost by missing them.
 *
 * The button sits beside the message, not in it: react-hot-toast puts the live
 * region's role on the message element, so the button's name is not read out
 * as part of the error. A long notice scrolls inside its own height cap
 * (`.app-toast` in index.css) with the button pinned at its top, so a list of
 * a year's unfilled seats cannot push the only way to close it off screen.
 * Inside a dialog, useFocusTrap adds the button to the Tab cycle.
 */
export const AppToast: React.FC<{ toast: Toast }> = ({ toast }) => {
  // Closing a notice by keyboard puts focus back where it came from — in a
  // dialog, back inside the dialog — rather than dropping it to <body>. Only
  // when the button held focus: Safari does not focus a button it is clicked,
  // and a pointer user's focus is wherever they left it, so moving it then
  // would only take it somewhere they did not choose. When the control has
  // gone, the open dialog takes focus, and with none open the main region, as
  // RouteAnnouncer does.
  const close = (event: React.MouseEvent<HTMLButtonElement>) => {
    const heldFocus = document.activeElement === event.currentTarget;
    toastApi.dismiss(toast.id);
    resumeTimers(event.currentTarget);
    if (!heldFocus) return;
    const dialog = topmostTrapContainer();
    const remembered = returnFocusTo?.isConnected && (!dialog || dialog.contains(returnFocusTo)) ? returnFocusTo : null;
    const target = remembered ?? (dialog ? firstControlIn(dialog) : document.getElementById('main-content'));
    target?.focus();
  };

  return (
    <ToastBar toast={{ ...toast, ariaProps: toast.type === 'error' ? ERROR_ANNOUNCEMENT : ROUTINE_ANNOUNCEMENT }}>
      {({ icon, message }) => (
        <>
          {icon}
          {toast.type === 'error' ? withoutRepeatedLiveRegion(message) : message}
          {toast.type === 'error' && (
            <button
              type="button"
              onFocus={(event) => rememberWhereFocusCameFrom(event.relatedTarget)}
              onClick={close}
              className="btn-icon text-theme-text-secondary hover:bg-theme-surface-hover focus-visible:ring-theme-focus-ring bg-theme-surface-modal sticky top-0 -me-1 shrink-0 self-start focus-visible:ring-2 focus-visible:outline-hidden"
              aria-label="Close this notice"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </>
      )}
    </ToastBar>
  );
};

export default AppToast;
