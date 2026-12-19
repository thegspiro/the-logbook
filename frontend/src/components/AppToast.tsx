import React, { useRef } from 'react';
import { ToastBar, toast as toastApi, type Toast } from 'react-hot-toast';
import { X } from 'lucide-react';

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
  // Where focus came from, so closing the notice by keyboard puts it back —
  // in a dialog, back inside the dialog — rather than dropping it to <body>.
  const returnFocusTo = useRef<HTMLElement | null>(null);

  const close = () => {
    const target = returnFocusTo.current;
    toastApi.dismiss(toast.id);
    if (target?.isConnected) target.focus();
  };

  return (
    <ToastBar toast={toast}>
      {({ icon, message }) => (
        <>
          {icon}
          {message}
          {toast.type === 'error' && (
            <button
              type="button"
              onFocus={(event) => {
                returnFocusTo.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
              }}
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
