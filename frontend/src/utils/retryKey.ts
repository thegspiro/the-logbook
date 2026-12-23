import { toAppError } from './errorHandling';
import { newRequestId } from './requestId';

/**
 * How long an unanswered request keeps its key. A member who sees "could not
 * connect" tries again within minutes; the same quantities entered an hour
 * later are more likely a second delivery than a retry of the first.
 */
const KEY_LIFETIME_MS = 10 * 60 * 1000;
const MAX_KEYS = 50;

const unansweredKeys = new Map<string, { key: string; at: number }>();

/** No status means nothing came back; a 5xx may have come after the work was done. */
function outcomeUnknown(err: unknown): boolean {
  const { status } = toAppError(err);
  return status === undefined || status >= 500;
}

/**
 * Send a stock change under a key the server uses to make it once.
 *
 * The same change sent again before the first is known to have worked (a
 * double tap, or a retry after the connection dropped) reuses the first one's
 * key, so the server answers with what it already did. Once an answer says
 * what happened, the key is dropped and an identical change is a new one.
 *
 * Held in memory here rather than by each form: a dialog closed after an error
 * and opened again is still a retry of the same change.
 */
export async function withRetryKey<T>(
  url: string,
  payload: unknown,
  send: (idempotencyKey: string) => Promise<T>
): Promise<T> {
  const change = `${url} ${JSON.stringify(payload)}`;
  const now = Date.now();
  for (const [id, held] of unansweredKeys) {
    if (now - held.at > KEY_LIFETIME_MS) unansweredKeys.delete(id);
  }
  let held = unansweredKeys.get(change);
  if (!held) {
    held = { key: newRequestId(), at: now };
    const oldest = unansweredKeys.keys().next().value;
    if (unansweredKeys.size >= MAX_KEYS && oldest !== undefined) unansweredKeys.delete(oldest);
    unansweredKeys.set(change, held);
  }
  const { key } = held;
  const settle = () => {
    if (unansweredKeys.get(change)?.key === key) unansweredKeys.delete(change);
  };
  try {
    const result = await send(key);
    settle();
    return result;
  } catch (err: unknown) {
    if (!outcomeUnknown(err)) settle();
    throw err;
  }
}
