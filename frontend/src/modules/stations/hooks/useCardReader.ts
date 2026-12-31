import { useEffect, useRef } from 'react';
import { isPlausibleCardSerial } from '../../membership/constants/idCards';

/**
 * A reader types a whole card in a burst and ends with Enter. A longer gap
 * means a person at a keyboard, so what was typed is dropped rather than left
 * to spoil the next card. Same value as the check-in kiosk.
 */
const KEY_GAP_MS = 120;

/** Hears a USB or wireless barcode or NFC reader, which works as a keyboard. */
export function useCardReader(enabled: boolean, onCard: (card: string) => void): void {
  const report = useRef(onCard);
  useEffect(() => {
    report.current = onCard;
  }, [onCard]);

  useEffect(() => {
    if (!enabled) return;
    let typed = '';
    let lastKeyAt = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      const now = performance.now();
      if (now - lastKeyAt > KEY_GAP_MS) typed = '';
      lastKeyAt = now;
      if (event.key === 'Enter') {
        const card = typed;
        typed = '';
        if (!isPlausibleCardSerial(card)) return;
        // Or the reader's Enter would press whichever button was touched last.
        event.preventDefault();
        report.current(card);
      } else if (event.key.length === 1) {
        typed += event.key;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
