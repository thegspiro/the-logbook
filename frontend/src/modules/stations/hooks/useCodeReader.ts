import { useEffect, useRef } from 'react';

/**
 * A reader types a whole code in a burst and ends with Enter. A longer gap
 * means a person at a keyboard, so what was typed is dropped rather than left
 * to spoil the next code. Same value as the check-in kiosk.
 */
const KEY_GAP_MS = 120;
/** A lone Enter, or one after a stray key, is a key press and not a code. */
const SHORTEST_CODE = 2;

/** Inputs that take no typing, so a code read after tapping one is not for it. */
const PRESSED_NOT_TYPED_IN = ['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'color', 'range']
  .map((type) => `:not([type="${type}"])`)
  .join('');

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.closest(`input${PRESSED_NOT_TYPED_IN}, textarea, select, [contenteditable]:not([contenteditable="false"])`) !==
    null;

/**
 * Hears a USB or wireless barcode or NFC reader, which works as a keyboard,
 * whatever on the page was touched last. A code read into a text field is left
 * to that field.
 *
 * `onCode` answers whether it took the code. If it did, the reader's Enter goes
 * no further, or it would press whichever button was touched last. Keys are
 * heard on the way down for the same reason: a control with its own key handler
 * (a file box that opens its picker on Enter) would have acted already.
 */
export function useCodeReader(enabled: boolean, onCode: (code: string) => boolean): void {
  const report = useRef(onCode);
  useEffect(() => {
    report.current = onCode;
  }, [onCode]);

  useEffect(() => {
    if (!enabled) return;
    let typed = '';
    let lastKeyAt = 0;
    const keep = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target)) {
        typed = '';
        return;
      }
      // When the key was pressed, not when this runs: a page busy drawing hears
      // keys late, and a code cut in two would be looked up as another one.
      const now = event.timeStamp;
      if (now - lastKeyAt > KEY_GAP_MS) typed = '';
      lastKeyAt = now;
      if (event.key === 'Enter') {
        const code = typed.trim();
        typed = '';
        if (code.length >= SHORTEST_CODE && report.current(code)) keep(event);
      } else if (event.key.length === 1) {
        // A space inside a code would press the focused button too.
        if (event.key === ' ' && typed) keep(event);
        typed += event.key;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [enabled]);
}
