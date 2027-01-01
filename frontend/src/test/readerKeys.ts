import { createEvent, fireEvent } from '@testing-library/react';

/**
 * Presses each key of `text`, then Enter, `apart` ms after the one before.
 *
 * The time a key was pressed is the event's own `timeStamp`, which is read-only
 * and real in tests, so it is set here. Returns whether the Enter was left for
 * the page to act on.
 */
export function pressKeys(target: Element | Window, text: string, apart: number): boolean {
  let pressedAt = performance.now();
  let left = true;
  for (const key of [...text, 'Enter']) {
    const event = createEvent.keyDown(target, { key });
    pressedAt += apart;
    Object.defineProperty(event, 'timeStamp', { value: pressedAt });
    left = fireEvent(target, event);
  }
  return left;
}
