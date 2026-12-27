/**
 * Full screen for a knowledge test, on a computer only: phones leave the page
 * hidden when the member switches apps, which is noticed anyway, and iPhones
 * have no full screen for a page.
 */
export const canUseFullScreen = (): boolean =>
  document.fullscreenEnabled === true && !window.matchMedia('(pointer: coarse)').matches;

/** Call straight from a click: a browser refuses it at any other time. */
export async function enterFullScreen(): Promise<void> {
  if (!canUseFullScreen() || document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen();
  } catch {
    // Refused by the browser or a policy: the test goes on in the window,
    // where switching away is still noticed.
  }
}

export function exitFullScreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}
