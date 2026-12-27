import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import api from '../services/apiClient';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';
import { createApiClient } from './createApiClient';

const member = { id: 'u1' } as CurrentUser;

/** The background header a request leaves with, after the client's interceptors. */
async function sentHeader(client: AxiosInstance): Promise<unknown> {
  let sent: InternalAxiosRequestConfig | undefined;
  await client.get('/unattended-check', {
    adapter: (config) => {
      sent = config;
      return Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
    },
    params: { at: Math.random() },
  });
  return sent?.headers.get('X-Background-Request');
}

describe.each([
  ['the global client', api],
  ['a module client', createApiClient()],
])('requests from %s', (_name, client) => {
  const reset = () => useAuthStore.setState({ user: null, unattendedSince: null });
  beforeEach(reset);
  afterEach(reset);

  it('do not count as activity while the app opened by itself and nobody has used it', async () => {
    useAuthStore.setState({ user: member, unattendedSince: Date.now() });
    expect(await sentHeader(client)).toBe('1');
  });

  it('count again once somebody uses it', async () => {
    useAuthStore.setState({ user: member, unattendedSince: Date.now() });
    useAuthStore.setState({ unattendedSince: null });
    expect(await sentHeader(client)).toBeUndefined();
  });

  it('count when somebody presses Try again before the app has opened', async () => {
    useAuthStore.setState({ user: null, unattendedSince: Date.now() });
    expect(await sentHeader(client)).toBeUndefined();
  });
});
