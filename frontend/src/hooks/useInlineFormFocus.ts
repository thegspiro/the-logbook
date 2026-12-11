/**
 * Keyboard focus for a form that opens in place of the button that opened it.
 *
 * The Qualifications card and the department qualifications panel both swap
 * an Add button (and disable each row's Edit) for an inline form. The button
 * that was pressed leaves the page with the swap, so focus falls to the
 * document and a keyboard or screen-reader user has to find their place
 * again, once on the way in and once on the way out.
 *
 * Opening moves focus to the form's first field; closing moves it back to
 * the button that opened it: the row's Edit when one was being edited, Add
 * otherwise, and Add too when that row has since gone.
 */

import { useCallback, useEffect, useRef } from 'react';

const FIRST_FIELD = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

export function useInlineFormFocus(open: boolean, editingKey: string | null) {
  const form = useRef<HTMLFormElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const openedFor = useRef<{ key: string | null } | null>(null);

  useEffect(() => {
    if (open) {
      openedFor.current = { key: editingKey };
      form.current?.querySelector<HTMLElement>(FIRST_FIELD)?.focus();
      return;
    }
    const from = openedFor.current;
    if (from === null) return; // first render: nothing was closed
    openedFor.current = null;
    const opener = from.key === null ? undefined : editButtons.current.get(from.key);
    (opener ?? addButton.current)?.focus();
  }, [open, editingKey]);

  /** A ref callback for the Edit button of the row with this key. */
  const editButton = useCallback(
    (key: string) => (element: HTMLButtonElement | null) => {
      if (element) editButtons.current.set(key, element);
      else editButtons.current.delete(key);
    },
    []
  );

  return { form, addButton, editButton };
}
