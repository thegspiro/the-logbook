/**
 * Leave the SPA for another site (an OAuth client's redirect URI, a sign-in
 * provider). A function of its own so a test can mock it: jsdom's
 * `window.location.assign` is non-configurable and cannot be spied on.
 */
export function leaveApp(url: string): void {
  window.location.assign(url);
}

/** Replace this page with a fresh load of one of the app's own pages. */
export function loadPage(path: string): void {
  window.location.replace(path);
}

/** Load one of the app's own pages, keeping this one for the Back button. */
export function openPage(path: string): void {
  window.location.assign(path);
}

/** Load the page that is open again, for one already at the address asked for. */
export function reloadPage(): void {
  window.location.reload();
}

/**
 * `target` if it is an http(s) URL, else null. The OAuth consent screen
 * follows only a web address — defence in depth behind the backend, which
 * builds the URL from the client's registered redirect URI — so a value that
 * somehow carried `javascript:` or `data:` is refused, not navigated to.
 */
export function safeRedirect(target: string): string | null {
  try {
    const url = new URL(target);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
