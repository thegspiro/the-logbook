import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';

const mockAxiosPost = vi.fn();
const mockPurgeLocalMemberData = vi.fn();
const NOTHING_CLEARED = { unsyncedDiscarded: 0 };
const mockReportApiError = vi.fn();

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      // `create()` stays real — apiClient.ts's own interceptors must run
      // against a genuine axios instance. Only the standalone `axios.post`
      // call performSharedRefresh makes to /auth/refresh is replaced, so a
      // 401 test never hits the network.
      post: (...args: unknown[]) => mockAxiosPost(...args) as unknown,
    },
  };
});

vi.mock('../utils/purgeLocalMemberData', () => ({
  purgeLocalMemberData: () => mockPurgeLocalMemberData() as unknown,
}));

vi.mock('./errorReporting', () => ({
  reportApiError: (err: unknown) => mockReportApiError(err) as unknown,
  clearQueuedReports: () => undefined,
}));

// Import AFTER the mocks are in place.
import api, { performSharedRefresh } from './apiClient';
import { clearCache } from '../utils/apiCache';
import { postLoginRedirect } from '../utils/postLoginRedirect';
import { registerStepUpRequester } from '../utils/stepUp';

/**
 * Drives the real interceptor chain (as createApiClient.test.ts does for the
 * module factory) rather than mocking axios wholesale — stubbing the adapter
 * leaves the request/response interceptors genuine.
 */
function withAdapter(adapter: AxiosAdapter): void {
  api.defaults.adapter = adapter;
}

/** An adapter that fails the first n calls with `status`, then succeeds. */
function failThenOkAdapter(status: number, failures: number, seen: InternalAxiosRequestConfig[]): AxiosAdapter {
  let calls = 0;
  return (config) => {
    seen.push(config);
    calls += 1;
    if (calls <= failures) {
      return Promise.reject(
        Object.assign(new Error(`Request failed with status code ${status}`), {
          isAxiosError: true,
          config,
          response: { status, data: {}, statusText: '', headers: {}, config },
        })
      );
    }
    return Promise.resolve({
      data: { retried: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
  };
}

describe('apiClient — 401 handling on auth-flow endpoints', () => {
  let originalLocation: Location;

  beforeEach(() => {
    mockPurgeLocalMemberData.mockReset().mockResolvedValue(NOTHING_CLEARED);
    vi.clearAllMocks();
    mockAxiosPost.mockResolvedValue(undefined);
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    localStorage.clear();
    // apiClient.ts's cache is a module-level singleton, so a prior test's
    // cached GET would otherwise serve a synthetic response here and skip
    // the adapter (and the 401 flow) entirely.
    clearCache();

    // Assigning window.location.href throws "Not implemented: navigation" in
    // jsdom, so stand in a plain object we can assert against (matches
    // createApiClient.test.ts's approach for the same reason).
    originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { ...originalLocation, href: '' },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: originalLocation,
    });
  });

  // Regression guard: /auth/mfa/login intentionally returns 401 for a wrong
  // or expired TOTP/recovery code (backend: CodedHTTPException,
  // AUTH_MFA_CHALLENGE_EXPIRED). Before isAuthEndpoint included this path, the
  // interceptor mistook that for an expired session, attempted a refresh (no
  // session exists yet mid-MFA-challenge, so it always failed), and handed
  // off to handleExpiredSession — purging local member data and hard
  // redirecting to /login instead of showing "invalid code" on the MFA form.
  it('does not attempt a refresh on a 401 from /auth/mfa/login', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 99, seen));

    await api.post('/auth/mfa/login', { temp_token: 't', code: '000000' }).catch(() => undefined);

    expect(mockAxiosPost).not.toHaveBeenCalled();
    expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    expect(window.location.href).toBe('');
    // Exactly one attempt — no retry loop against the failing endpoint.
    expect(seen).toHaveLength(1);
  });

  // App review B27 pass 6, FE2-8: the sibling endpoint the login page
  // refetches during MFA answers 401 for an expired temp token too.
  it('does not attempt a refresh on a 401 from /auth/mfa/challenge', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 99, seen));

    await api.post('/auth/mfa/challenge', { temp_token: 't' }).catch(() => undefined);

    expect(mockAxiosPost).not.toHaveBeenCalled();
    expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    expect(window.location.href).toBe('');
    expect(seen).toHaveLength(1);
  });

  it('still attempts a refresh on a 401 from a genuine protected endpoint', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 1, seen));

    const response = await api.get('/inventory');

    expect(mockAxiosPost).toHaveBeenCalledTimes(1);
    expect(mockAxiosPost).toHaveBeenCalledWith(
      expect.stringContaining('/auth/refresh'),
      undefined,
      expect.objectContaining({ withCredentials: true })
    );
    expect(response.data).toEqual({ retried: true });
    expect(seen).toHaveLength(2);
  });

  it('retries with the new cookies when another tab won the refresh', async () => {
    mockAxiosPost.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 409'), {
        isAxiosError: true,
        config: { url: '/auth/refresh' },
        response: { status: 409, data: { detail: 'refreshed elsewhere', code: 'LB-AUTH-012' } },
      })
    );
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 1, seen));

    const response = await api.get('/inventory');

    expect(response.data).toEqual({ retried: true });
    expect(seen).toHaveLength(2);
    expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    expect(window.location.href).toBe('');
  });

  it('rejects any other 409 from the refresh without retrying or signing out', async () => {
    mockAxiosPost.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 409'), {
        isAxiosError: true,
        config: { url: '/auth/refresh' },
        response: { status: 409, data: { detail: 'something else' } },
      })
    );
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 99, seen));

    await expect(api.get('/inventory')).rejects.toMatchObject({ response: { status: 409 } });

    expect(seen).toHaveLength(1);
    expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    expect(window.location.href).toBe('');
  });

  it.each([401, 403])('purges local data and redirects when refresh rejects the session (%s)', async (status) => {
    mockAxiosPost.mockRejectedValue(
      Object.assign(new Error('refresh failed'), {
        isAxiosError: true,
        config: { url: '/auth/refresh' },
        response: { status },
      })
    );
    withAdapter(failThenOkAdapter(401, 99, []));

    await api.get('/inventory').catch(() => undefined);

    expect(mockPurgeLocalMemberData).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe('/login');
  });

  it.each([
    [2, { unsyncedDiscarded: 2 }],
    [0, {}],
  ])('tells the page it loads that %i unsent items were cleared', async (unsyncedDiscarded, notice) => {
    sessionStorage.clear();
    mockPurgeLocalMemberData.mockResolvedValueOnce({ unsyncedDiscarded });
    mockAxiosPost.mockRejectedValue(
      Object.assign(new Error('refresh failed'), {
        isAxiosError: true,
        config: { url: '/auth/refresh' },
        response: { status: 401 },
      })
    );
    withAdapter(failThenOkAdapter(401, 99, []));

    await api.get('/inventory').catch(() => undefined);

    expect(JSON.parse(sessionStorage.getItem('signed_out_notice') ?? '{}')).toEqual(notice);
  });

  it.each([
    { status: 503, data: { code: 'LB-SYS-002' } },
    { status: 500 },
    { status: 403, data: { code: 'LB-AUTH-008' } },
    { status: 403, data: { code: 'LB-AUTH-009' } },
  ])('preserves the session and allows a later refresh after %j', async (response) => {
    localStorage.setItem('has_session', '1');
    const refreshFailure = Object.assign(new Error('refresh failed'), {
      isAxiosError: true,
      config: { url: '/auth/refresh' },
      response,
    });
    mockAxiosPost.mockRejectedValueOnce(refreshFailure);
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 2, seen));

    await expect(api.get('/inventory')).rejects.toBe(refreshFailure);

    expect(seen).toHaveLength(1);
    expect(localStorage.getItem('has_session')).toBe('1');
    expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    expect(window.location.href).toBe('');

    const recovered = await api.get('/inventory');
    expect(recovered.data).toEqual({ retried: true });
    expect(mockAxiosPost).toHaveBeenCalledTimes(2);
  });

  it('requires sign-in rather than retrying when the refresh response may have been lost', async () => {
    localStorage.setItem('has_session', '1');
    const transportFailure = Object.assign(new Error('Network Error'), {
      isAxiosError: true,
      code: 'ERR_NETWORK',
    });
    mockAxiosPost.mockRejectedValueOnce(transportFailure);
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(failThenOkAdapter(401, 2, seen));

    await expect(api.get('/inventory')).rejects.toBe(transportFailure);

    expect(seen).toHaveLength(1);
    expect(mockAxiosPost).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('has_session')).toBeNull();
    expect(mockPurgeLocalMemberData).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe('/login');
  });

  // LOC-37: a member taps a room's NFC tag on a phone whose session lapsed
  // but still carries `has_session`. The page renders, its API call 401s, and
  // this redirect is a full page load: router state cannot survive it, so the
  // room has to travel in the URL or sign-in lands on the dashboard.
  it('sends the page it left along to sign-in, for sign-in to return to', async () => {
    mockAxiosPost.mockRejectedValue(
      Object.assign(new Error('refresh failed'), {
        isAxiosError: true,
        config: { url: '/auth/refresh' },
        response: { status: 401 },
      })
    );
    withAdapter(failThenOkAdapter(401, 99, []));
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { ...originalLocation, pathname: '/locations/room-7/check-in', search: '?tag=door', hash: '', href: '' },
    });

    await api.get('/locations/room-7/display').catch(() => undefined);

    const sentTo = window.location.href;
    expect(sentTo).toBe('/login?from=%2Flocations%2Froom-7%2Fcheck-in%3Ftag%3Ddoor');
    expect(postLoginRedirect(null, sentTo.slice(sentTo.indexOf('?')))).toBe('/locations/room-7/check-in?tag=door');
  });
});

/**
 * The stale-while-revalidate path hands the caller a cached body and starts a
 * background request to refresh the entry. That background request outlives
 * the call that triggered it, so it must not inherit the caller's
 * cancellation — see the abort assertions below.
 */
describe('apiClient — background revalidation of a stale entry', () => {
  let originalAdapter: typeof api.defaults.adapter;

  beforeEach(() => {
    vi.clearAllMocks();
    clearCache();
    originalAdapter = api.defaults.adapter;
    // Only Date: the interceptor chain runs on microtasks, and faking those
    // timers would stall the promises this test awaits.
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalAdapter === undefined) {
      delete api.defaults.adapter;
    } else {
      api.defaults.adapter = originalAdapter;
    }
    clearCache();
  });

  it('does not cancel the refresh when the caller aborts', async () => {
    const seenSignals: (AbortSignal | undefined)[] = [];
    let releaseBackground: (() => void) | undefined;
    let calls = 0;

    withAdapter((config) => {
      calls += 1;
      seenSignals.push(config.signal as AbortSignal | undefined);
      const ok = (data: unknown) => ({
        data,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      });
      if (calls === 1) return Promise.resolve(ok({ generation: 1 }));
      // Hold the revalidation open past the caller's abort, so this test
      // measures the abort rather than racing it.
      return new Promise((resolve, reject) => {
        releaseBackground = () => resolve(ok({ generation: 2 }));
        config.signal?.addEventListener?.('abort', () => reject(new Error('aborted')));
      });
    });

    const primer = new AbortController();
    await api.get('/inventory/items', { signal: primer.signal });
    expect(calls).toBe(1);

    // Into the stale window (30s-90s): served from cache, refreshed behind it.
    vi.setSystemTime(Date.now() + 45_000);

    const caller = new AbortController();
    const cached = await api.get('/inventory/items', { signal: caller.signal });
    expect(cached.data).toEqual({ generation: 1 });
    expect(calls).toBe(2);

    // What a page does on the next filter change or on unmount.
    caller.abort();
    releaseBackground?.();
    // Real timers (only Date is faked), so this yields to the revalidation's
    // .then(setCache) rather than merely to the microtask queue.
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The background request was issued without the caller's signal, so the
    // abort above could not reach it.
    expect(seenSignals[1]).toBeUndefined();

    // And the refreshed body actually landed in the cache: this third call is
    // inside the fresh window of the revalidated entry, so it is served from
    // cache without touching the adapter.
    const refreshed = await api.get('/inventory/items');
    expect(refreshed.data).toEqual({ generation: 2 });
    expect(calls).toBe(2);
  });

  it('does not repopulate the cache with a response a mutation has since invalidated', async () => {
    // A mutation deletes the prefix's entries, but a GET issued before it and
    // settling after it would put the pre-mutation body straight back -- and
    // it would then be served as fresh for the next 30s, so a successful edit
    // reads as though it had not happened.
    let releaseBackground: (() => void) | undefined;
    let calls = 0;

    withAdapter((config) => {
      calls += 1;
      const ok = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
      if ((config.method || '').toUpperCase() !== 'GET') return Promise.resolve(ok({ saved: true }));
      if (calls === 1) return Promise.resolve(ok({ quantity: 1 }));
      if (releaseBackground) return Promise.resolve(ok({ quantity: 3 }));
      return new Promise((resolve) => {
        releaseBackground = () => resolve(ok({ quantity: 1 }));
      });
    });

    await api.get('/inventory/items');
    vi.setSystemTime(Date.now() + 45_000);
    await api.get('/inventory/items');
    expect(releaseBackground).toBeDefined();

    // The edit lands while that revalidation is still open.
    await api.patch('/inventory/items/abc', { quantity: 3 });
    releaseBackground?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The next read must reach the network rather than be answered with the
    // quantity from before the edit.
    const after = await api.get('/inventory/items');
    expect(after.data).toEqual({ quantity: 3 });
  });

  it('does not cache a bypassed read that was issued before logout cleared the cache', async () => {
    // SEC: a user-triggered refresh sets _skipCache, and that is the request
    // most likely to still be in flight when someone signs out on a shared
    // terminal. Cache keys carry no organization or user identity, so a
    // response from the previous session must not become the next session's
    // cached answer.
    let release: (() => void) | undefined;
    let calls = 0;

    withAdapter((config) => {
      calls += 1;
      const ok = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
      if (calls === 1) {
        return new Promise((resolve) => {
          release = () => resolve(ok({ org: 'first' }));
        });
      }
      return Promise.resolve(ok({ org: 'second' }));
    });

    // The refresh bypasses the cache on the way out, as the medical-supplies
    // page's explicit refresh does.
    const refresh = api.get('/inventory/items', { ...{ _skipCache: true } });
    // The request interceptor is async, so the adapter has not necessarily run
    // yet -- without this the release below is a no-op and the refresh hangs.
    while (!release) await new Promise((resolve) => setTimeout(resolve, 0));

    clearCache();
    release?.();
    await refresh;
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The next session's read must reach the network.
    const next = await api.get('/inventory/items');
    expect(next.data).toEqual({ org: 'second' });
    expect(calls).toBe(2);
  });

  it('does not repopulate the cache with a response issued before logout cleared it', async () => {
    // SEC: cache keys carry no user identity, so clearCache() on logout is the
    // only thing between one member's responses and the next member to sign in
    // on the same tab. Dropping the caller's abort from the revalidation above
    // removed the one thing that used to stop it outliving that logout, so the
    // write is gated on the cache era instead.
    let releaseBackground: (() => void) | undefined;
    let calls = 0;

    withAdapter((config) => {
      calls += 1;
      const ok = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
      if (calls === 1) return Promise.resolve(ok({ member: 'first' }));
      return new Promise((resolve) => {
        releaseBackground = () => resolve(ok({ member: 'first-late' }));
      });
    });

    await api.get('/inventory/items');
    vi.setSystemTime(Date.now() + 45_000);
    await api.get('/inventory/items');
    expect(calls).toBe(2);

    // The first member signs out while that revalidation is still open.
    clearCache();
    releaseBackground?.();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The next member's request must reach the network, not be answered from a
    // cache the previous session's response quietly refilled.
    withAdapter((config) => {
      calls += 1;
      return Promise.resolve({
        data: { member: 'second' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      });
    });

    const next = await api.get('/inventory/items');
    expect(next.data).toEqual({ member: 'second' });
    expect(calls).toBe(3);
  });
});

/** An adapter whose every call answers 503 with `code`, counting the calls. */
function unavailableAdapter(code: string | undefined, seen: InternalAxiosRequestConfig[]): AxiosAdapter {
  return (config) => {
    seen.push(config);
    return Promise.reject(
      Object.assign(new Error('Request failed with status code 503'), {
        isAxiosError: true,
        config,
        response: {
          status: 503,
          data: code === undefined ? {} : { detail: 'unavailable', code },
          statusText: '',
          headers: { 'retry-after': '60' },
          config,
        },
      })
    );
  };
}

describe('apiClient — 503 retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    clearCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // The malware scanner's refusal (LB-UPLD-005, Retry-After: 60) used to be
  // retried three times, waiting about 4.75 minutes with no message while the
  // upload spinner kept turning.
  it('does not retry a 503 the server sent deliberately, so its message surfaces at once', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(unavailableAdapter('LB-UPLD-005', seen));

    await expect(api.post('/training/external/providers/p1/upload-report', new FormData())).rejects.toMatchObject({
      response: { status: 503, data: { code: 'LB-UPLD-005' } },
    });

    expect(seen).toHaveLength(1);
  });

  it('still retries a 503 for a database outage', async () => {
    vi.useFakeTimers();
    const seen: InternalAxiosRequestConfig[] = [];
    const first = unavailableAdapter('LB-SYS-002', seen);
    let calls = 0;
    withAdapter((config) => {
      calls += 1;
      return calls === 1 ? first(config) : failThenOkAdapter(503, 0, seen)(config);
    });

    const request = api.get('/members');
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await request;

    expect(response.data).toEqual({ retried: true });
    expect(calls).toBe(2);
  });

  it('still retries a 503 that carries no code, such as a proxy error page', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter((config) => {
      calls += 1;
      return calls === 1 ? unavailableAdapter(undefined, seen)(config) : failThenOkAdapter(503, 0, seen)(config);
    });

    const request = api.get('/members');
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await request;

    expect(response.data).toEqual({ retried: true });
    expect(calls).toBe(2);
  });
});

/** Answers 403 LB-AUTH-013 until `verified` is true, then succeeds. */
function stepUpAdapter(state: { verified: boolean }, seen: InternalAxiosRequestConfig[]): AxiosAdapter {
  return (config) => {
    seen.push(config);
    if (state.verified) {
      return Promise.resolve({ data: { done: true }, status: 200, statusText: 'OK', headers: {}, config });
    }
    return Promise.reject(
      Object.assign(new Error('Request failed with status code 403'), {
        isAxiosError: true,
        config,
        response: {
          status: 403,
          data: { detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' },
          statusText: '',
          headers: {},
          config,
        },
      })
    );
  };
}

describe('apiClient — step-up re-verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearCache();
  });

  afterEach(() => {
    registerStepUpRequester(null);
  });

  it('prompts once, then repeats the request when the member confirms', async () => {
    const state = { verified: false };
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(stepUpAdapter(state, seen));
    const requester = vi.fn(() => {
      state.verified = true;
      return Promise.resolve(true);
    });
    registerStepUpRequester(requester);

    const response = await api.get('/security/audit-log/export');

    expect(response.data).toEqual({ done: true });
    expect(requester).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
  });

  it('surfaces the original 403 when the member cancels', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(stepUpAdapter({ verified: false }, seen));
    registerStepUpRequester(() => Promise.resolve(false));

    await expect(api.get('/security/audit-log/export')).rejects.toMatchObject({
      response: { status: 403, data: { code: 'LB-AUTH-013' } },
    });
    expect(seen).toHaveLength(1);
  });

  it('does not loop when the repeat is refused again', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(stepUpAdapter({ verified: false }, seen));
    const requester = vi.fn(() => Promise.resolve(true));
    registerStepUpRequester(requester);

    await expect(api.get('/security/audit-log/export')).rejects.toMatchObject({ response: { status: 403 } });
    expect(requester).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
  });

  it('shares one prompt between requests that fail together', async () => {
    const state = { verified: false };
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(stepUpAdapter(state, seen));
    const requester = vi.fn(async () => {
      await Promise.resolve();
      state.verified = true;
      return true;
    });
    registerStepUpRequester(requester);

    await Promise.all([api.get('/a'), api.get('/b')]);

    expect(requester).toHaveBeenCalledTimes(1);
  });
});

/**
 * A blob request's JSON error body is decoded before anything reads it (app
 * review B27, FE2-15). axios applies `responseType: 'blob'` to error responses
 * too, so a failed export's `{ detail, code }` arrived as a Blob. The module
 * clients already decode it; the global one did not, so its exports reported
 * a generic failure, and the step-up and deliberate-503 checks, which read
 * `data.code`, could not see the code at all.
 */
describe('apiClient — JSON error bodies on blob requests', () => {
  const jsonBlob = (body: unknown): Blob => new Blob([JSON.stringify(body)], { type: 'application/json' });

  function blobErrorAdapter(status: number, body: () => Blob, seen: InternalAxiosRequestConfig[]): AxiosAdapter {
    return (config) => {
      seen.push(config);
      return Promise.reject(
        Object.assign(new Error(`Request failed with status code ${status}`), {
          isAxiosError: true,
          config,
          response: { status, data: body(), statusText: '', headers: {}, config },
        })
      );
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearCache();
  });

  afterEach(() => {
    registerStepUpRequester(null);
  });

  it("hands the caller the server's detail and code", async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(blobErrorAdapter(400, () => jsonBlob({ detail: 'No records in range', code: 'LB-4821' }), seen));

    await expect(api.get('/reports/export', { responseType: 'blob' })).rejects.toMatchObject({
      response: { status: 400, data: { detail: 'No records in range', code: 'LB-4821' } },
    });
  });

  it('asks for re-verification on a blob export that needs it', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    withAdapter(
      blobErrorAdapter(
        403,
        () => jsonBlob({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
        seen
      )
    );
    const requester = vi.fn(() => Promise.resolve(false));
    registerStepUpRequester(requester);

    await expect(api.get('/error-logs/export', { responseType: 'blob' })).rejects.toMatchObject({
      response: { status: 403 },
    });
    expect(requester).toHaveBeenCalledTimes(1);
  });

  it('leaves a body that is not JSON as it was', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    const page = new Blob(['<html>Bad gateway</html>'], { type: 'text/html' });
    withAdapter(blobErrorAdapter(502, () => page, seen));

    await expect(api.get('/reports/export', { responseType: 'blob' })).rejects.toMatchObject({
      response: { status: 502, data: page },
    });
  });
});

describe('apiClient: renewing the session in two tabs', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks');
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  it('waits for the other tab, then sends the token that tab was given', async () => {
    // The other tab holds the lock; its renewal replaces both cookies. Sending
    // the replaced one looks like a stolen token and ends every session.
    let releaseOtherTab: () => void = () => undefined;
    const otherTab = new Promise<void>((resolve) => (releaseOtherTab = resolve));
    Object.defineProperty(navigator, 'locks', {
      value: { request: (_n: string, _o: unknown, fn: () => Promise<unknown>) => otherTab.then(fn) },
      configurable: true,
    });
    mockAxiosPost.mockReset();
    mockAxiosPost.mockResolvedValue({ data: {} });
    document.cookie = 'csrf_token=before';

    const refresh = performSharedRefresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockAxiosPost).not.toHaveBeenCalled();

    document.cookie = 'csrf_token=after';
    releaseOtherTab();
    await refresh;

    expect(mockAxiosPost).toHaveBeenCalledTimes(1);
    expect(mockAxiosPost).toHaveBeenCalledWith(expect.stringContaining('/auth/refresh'), undefined, {
      withCredentials: true,
      headers: { 'X-CSRF-Token': 'after' },
    });
  });
});
