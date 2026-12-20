import { describe, it, expect } from 'vitest';
import { scrollToClear } from './clearOfBarScroll';

/** Apply corrections the way a scroll's end re-applies them, until one is zero. */
const settle = (start: number, height: number, band: { top: number; bottom: number }) => {
  let top = start;
  const tops = [top];
  for (let i = 0; i < 6; i += 1) {
    const by = scrollToClear({ top, bottom: top + height }, top + height, band);
    if (by === 0) break;
    top -= by;
    tops.push(top);
  }
  return tops;
};

describe('scrollToClear', () => {
  const band = { top: 57, bottom: 145 };

  it('brings a control under the bar up until it clears', () => {
    expect(settle(200, 40, band)).toEqual([200, 105]);
  });

  it('brings a control under the header down to the band', () => {
    expect(settle(20, 40, band)).toEqual([20, 57]);
  });

  it('leaves a control already clear alone', () => {
    expect(scrollToClear({ top: 80, bottom: 120 }, 130, band)).toBe(0);
  });

  // Taller than the band: it cannot clear both, so its top stays below the
  // header. Capping at the viewport's top instead put it under the header,
  // and the next correction moved it back: once every scroll's end was
  // corrected, the two undid each other for as long as the field had focus.
  it('rests a control taller than the band with its top below the header, and stays there', () => {
    const tops = settle(100, 120, band);
    expect(tops).toEqual([100, 57]);
    expect(scrollToClear({ top: 57, bottom: 177 }, 177, band)).toBe(0);
  });
});
