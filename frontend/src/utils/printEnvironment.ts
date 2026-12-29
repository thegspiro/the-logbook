/**
 * Print environment detection.
 *
 * The label pages print by writing markup into a hidden iframe and calling
 * `iframe.contentWindow.print()`. That is reliable on desktop, but mobile
 * Safari frequently prints a blank page (or the parent document) from a
 * detached/hidden iframe. On such devices we prefer a server-generated PDF the
 * user can view, print, or share through the OS instead.
 */

function isPhoneOrTabletOs(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // iPadOS names itself a Macintosh; no Mac has a touchscreen.
  return /Android|iPhone|iPad|iPod/.test(userAgent) || (userAgent.includes('Macintosh') && maxTouchPoints > 1);
}

export function prefersPdfOverBrowserPrint(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  // The pointer alone cannot decide it: a Windows laptop with a touchscreen can
  // report a coarse pointer and no hover, and was handed a PDF instead of the
  // print window its label printer is chosen in.
  return isPhoneOrTabletOs() && window.matchMedia('(pointer: coarse) and (hover: none)').matches;
}
