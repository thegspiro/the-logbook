/** The code in a station's sign-in QR code, or null for any other. */
export function parseStationCode(scanned: string): string | null {
  let url: URL;
  try {
    url = new URL(scanned);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.pathname !== '/station-sign-in') return null;
  return url.hash.slice(1) || null;
}
