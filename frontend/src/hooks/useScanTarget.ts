import { type RefObject, useEffect, useRef } from 'react';
import { isOverlaySurfaceOpen } from './useOverlaySurface';

/**
 * Where on the page a scanned code belongs.
 *
 * A handheld reader types into whatever has focus, so a scan made after a tap
 * elsewhere on the page misses the box it was meant for. A shared station hears
 * its reader everywhere and asks here first: a page or dialog that takes codes
 * still gets them.
 */
interface ScanTarget {
  element: RefObject<HTMLElement | null>;
  onCode: (code: string) => void;
}

const targets: ScanTarget[] = [];

/** Take scanned codes for as long as `element` is on the page and `active`. */
export function useScanTarget(
  element: RefObject<HTMLElement | null>,
  onCode: (code: string) => void,
  active = true
): void {
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  }, [onCode]);

  useEffect(() => {
    if (!active) return;
    const target: ScanTarget = { element, onCode: (code) => latest.current(code) };
    targets.push(target);
    return () => {
      targets.splice(targets.indexOf(target), 1);
    };
  }, [element, active]);
}

/** Give `code` to whatever takes codes now. False when nothing does. */
export function sendToScanTarget(code: string): boolean {
  // With a dialog open, only the dialog: the page beneath cannot be used.
  const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
  const inFront = isOverlaySurfaceOpen() ? dialogs[dialogs.length - 1] : document.body;
  const target = targets.filter(({ element }) => element.current && inFront?.contains(element.current)).pop();
  target?.onCode(code);
  return target !== undefined;
}
