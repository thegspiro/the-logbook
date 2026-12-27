import type { AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';

/**
 * Request config for a poll nobody asked for.
 *
 * The server ends a session after a stretch with no activity and counts every
 * authenticated request as activity. A poll that fires every minute therefore
 * kept any open tab alive indefinitely and made the server's timer meaningless.
 * This header tells the server a request is not evidence a person is present.
 *
 * It can only ever make the caller's own session age faster, so a client that
 * omits or forges it gains nothing. Real input is reported separately by the
 * heartbeat in `useIdleTimer`.
 *
 * Pass it as the last argument of a service call that a timer, not a person,
 * triggered. Never on a request a person's action caused.
 */
export const BACKGROUND_REQUEST_CONFIG: AxiosRequestConfig = {
  headers: { 'X-Background-Request': '1' },
};

let unattended = false;

/**
 * Whether the app opened by itself and nobody has touched it since. Set by the
 * auth store, which the API clients cannot import without a cycle.
 */
export function setUnattended(value: boolean): void {
  unattended = value;
}

/**
 * Mark a request as background while the app is unattended: whatever a page
 * loads then was not asked for by a person either. Called by both API clients.
 */
export function markIfUnattended(config: InternalAxiosRequestConfig): void {
  if (unattended) config.headers['X-Background-Request'] = '1';
}
