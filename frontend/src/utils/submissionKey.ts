/**
 * A random key that identifies one filled-in response to a public form, so the
 * server can recognise the same response arriving twice — a double tap, or a
 * retry after a reply was lost — and answer the repeat without storing it
 * again (EV2-64).
 *
 * `crypto.getRandomValues`, not `crypto.randomUUID`: the latter exists only in
 * a secure context, and a department can serve The Logbook over plain HTTP on
 * its own network, where a missing key would quietly turn the protection off.
 */
export function newSubmissionKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
