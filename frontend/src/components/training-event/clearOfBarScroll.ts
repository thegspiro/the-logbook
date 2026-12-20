/**
 * How far to scroll the page so a focused control, and the reason it
 * describes under it, sit between the phone's fixed header and its fixed
 * Previous/Next bar. Positive scrolls down (content moves up).
 *
 * `top` and `bottom` are the clear band's edges in viewport pixels: the
 * header's bottom and the bar's top, each with a small gap already taken off.
 */
export interface ClearBand {
  top: number;
  bottom: number;
}

export const scrollToClear = (
  control: { top: number; bottom: number },
  describedBottom: number,
  band: ClearBand
): number =>
  control.top < band.top
    ? control.top - band.top
    : Math.max(
        0,
        // Never past the header: a control taller than the band keeps its top
        // in view rather than having it scrolled under the header, from where
        // the first branch would move it straight back.
        Math.min(control.bottom - band.bottom, control.top - band.top),
        Math.min(describedBottom - band.bottom, control.top - band.top)
      );
