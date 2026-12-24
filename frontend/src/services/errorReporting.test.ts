import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosHeaders, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import {
  reportError,
  reportApiError,
  resetErrorReportingState,
  setupGlobalErrorHandlers,
  clearQueuedReports,
  fitContextToLimit,
  pendingReportCount,
  sanitizePath,
  scrubSensitive,
} from './errorReporting';

// The transport posts with a bare fetch (not the shared axios client), so the
// module is isolated by stubbing fetch itself.
const mockFetch = vi.fn();

/** Minimal axios-error shape; only the fields the classifier reads. */
type AxiosErrorOverrides = Omit<Partial<AxiosError>, 'config'> & {
  status?: number;
  /** The request as the reporter reads it; headers are filled in. */
  config?: Omit<InternalAxiosRequestConfig, 'headers'>;
};

function axiosError(overrides: AxiosErrorOverrides): AxiosError {
  const { status, config = { url: '/events', method: 'get', baseURL: '/api/v1' }, ...rest } = overrides;
  return {
    name: 'AxiosError',
    message: 'Request failed',
    isAxiosError: true,
    config: { headers: new AxiosHeaders(), ...config },
    ...(status !== undefined ? { response: { status, data: {}, statusText: '', headers: {}, config: {} } } : {}),
    ...rest,
  } as AxiosError;
}

function ok() {
  return Promise.resolve({ ok: true, status: 200 } as Response);
}

function serverError() {
  return Promise.resolve({ ok: false, status: 500 } as Response);
}

/** Body of the nth fetch call, parsed. */
function sentBody(callIndex = 0): Record<string, unknown> {
  const init = mockFetch.mock.calls[callIndex]?.[1] as RequestInit;
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

function sentBodies(): Array<Record<string, unknown>> {
  return mockFetch.mock.calls.map(
    (call) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>
  );
}

/** Let the queue drain: delivery is async even when fetch resolves instantly. */
async function settle(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  resetErrorReportingState();
  mockFetch.mockImplementation(ok);
  vi.stubGlobal('fetch', mockFetch);
  localStorage.setItem('has_session', '1');
});

afterEach(() => {
  localStorage.removeItem('has_session');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('reportError', () => {
  it('posts the error to the monitoring endpoint', async () => {
    reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/v1/errors/log');
    expect(sentBody()).toMatchObject({
      error_type: 'NETWORK_ERROR',
      error_message: 'offline',
      user_message: 'Unable to connect to the server. Please check your internet connection.',
    });
  });

  it('fills troubleshooting steps from the catalog so admins see the same guidance', async () => {
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await settle();

    expect((sentBody()['troubleshooting_steps'] as string[]).length).toBeGreaterThan(0);
  });

  it('tags the report as frontend and records the page', async () => {
    reportError({ errorType: 'UNCAUGHT_EXCEPTION', errorMessage: 'boom' });
    await settle();

    expect(sentBody()['context']).toMatchObject({
      source: 'frontend',
      page: window.location.pathname,
    });
  });

  it('sends credentials and the CSRF token', async () => {
    document.cookie = 'csrf_token=tok-123';

    reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' });
    await settle();

    const init = mockFetch.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok-123');
    expect(init.credentials).toBe('include');

    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  it('does not throw when the post fails', async () => {
    mockFetch.mockRejectedValue(new Error('endpoint down'));

    expect(() => reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' })).not.toThrow();
    await settle();
  });
});

describe('scrubbing', () => {
  it.each([
    ['Failed to email chief@fallschurchfire.org', '[email]'],
    ['Member phone 703-555-0198 is invalid', '[phone]'],
    ['SSN 123-45-6789 rejected', '[ssn]'],
    ['Authorization: Bearer abc.def-ghi_jkl', 'Bearer [redacted]'],
    ['token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', '[jwt]'],
  ])('scrubs identifiers out of %s', (input, expected) => {
    expect(scrubSensitive(input)).toContain(expected);
  });

  it('leaves ordinary diagnostic text intact', () => {
    const message = 'HTTP 500: An unexpected error occurred on /api/v1/events/42';
    expect(scrubSensitive(message)).toBe(message);
  });

  it('scrubs before the report leaves the browser', async () => {
    reportError({
      errorType: 'API_SERVER_ERROR',
      errorMessage: 'Could not notify medic@example.org',
    });
    await settle();

    expect(sentBody()['error_message']).toBe('Could not notify [email]');
  });
});

describe('throttling', () => {
  it('collapses identical errors inside the dedupe window', async () => {
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reports how many times a collapsed error actually occurred', async () => {
    vi.useFakeTimers();

    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    for (let i = 0; i < 4; i += 1) {
      reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    }
    vi.advanceTimersByTime(61_000);
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await vi.runAllTimersAsync();

    // First send has no count; the second carries the four it swallowed.
    expect(sentBody(0)['context']).not.toHaveProperty('occurrences');
    expect(sentBody(1)['context']).toMatchObject({ occurrences: 5 });
  });

  it('reports distinct errors separately', async () => {
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    reportError({ errorType: 'API_TIMEOUT', errorMessage: 'timeout of 30000ms' });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('caps total reports per window so one broken loop cannot flood the table', async () => {
    for (let i = 0; i < 50; i += 1) {
      reportError({ errorType: 'API_SERVER_ERROR', errorMessage: `failure ${i}` });
    }
    await settle();

    const reports = sentBodies().filter((b) => b['error_type'] !== 'REPORTING_THROTTLED');
    expect(reports).toHaveLength(20);
    // The 30 it refused are accounted for rather than forgotten.
    expect(sentBodies().some((b) => b['error_type'] === 'REPORTING_THROTTLED')).toBe(true);
  });

  it('reports what the rate cap discarded rather than going silently quiet', async () => {
    vi.useFakeTimers();

    for (let i = 0; i < 30; i += 1) {
      reportError({ errorType: 'API_SERVER_ERROR', errorMessage: `failure ${i}` });
    }
    vi.advanceTimersByTime(61_000);
    reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' });
    await vi.runAllTimersAsync();

    const summary = sentBodies().find((b) => b['error_type'] === 'REPORTING_THROTTLED');
    expect(summary).toBeDefined();
    expect(summary?.['context']).toMatchObject({ dropped_by_rate_cap: 10 });
    expect(summary?.['error_message']).toContain('10 further error reports were discarded');
  });
});

describe('delivery', () => {
  it('retries a report the server failed to store', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementationOnce(serverError).mockImplementation(ok);

    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await vi.runAllTimersAsync();

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(pendingReportCount()).toBe(0);
  });

  it('retries a report the network never delivered', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementationOnce(() => Promise.reject(new Error('offline'))).mockImplementation(ok);

    reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' });
    await vi.runAllTimersAsync();

    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('gives up after a bounded number of attempts', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(() => Promise.reject(new Error('offline')));

    reportError({ errorType: 'NETWORK_ERROR', errorMessage: 'offline' });
    await vi.runAllTimersAsync();

    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(pendingReportCount()).toBe(0);
  });

  it('does not retry a report the server rejected outright', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(() => Promise.resolve({ ok: false, status: 429 } as Response));

    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await vi.runAllTimersAsync();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(pendingReportCount()).toBe(0);
  });

  it('discards reports when the session lapses mid-flight', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(() => Promise.resolve({ ok: false, status: 401 } as Response));

    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await vi.runAllTimersAsync();

    expect(pendingReportCount()).toBe(0);
  });

  it('does not retain reports raised before sign-in', async () => {
    localStorage.removeItem('has_session');

    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'login failed' });
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(pendingReportCount()).toBe(0);
  });

  it('clears queued reports at an authentication boundary', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'old session failure' });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(pendingReportCount()).toBe(1);
    clearQueuedReports();
    expect(pendingReportCount()).toBe(0);
  });
});

describe('reportApiError', () => {
  it('reports a 500 as a server error with request context', async () => {
    reportApiError(
      axiosError({
        status: 500,
        config: { url: '/events/1', method: 'post', baseURL: '/api/v1' },
      })
    );
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'API_SERVER_ERROR' });
    expect(sentBody()['context']).toMatchObject({
      method: 'POST',
      action: 'Creating or submitting events',
      path: '/events/1',
      status: 500,
    });
  });

  it('distinguishes 503 as a service-unavailable error', async () => {
    reportApiError(axiosError({ status: 503 }));
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'API_SERVICE_UNAVAILABLE' });
  });

  it('reports 403 so permission misconfiguration is visible to admins', async () => {
    reportApiError(axiosError({ status: 403 }));
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'API_FORBIDDEN' });
  });

  it.each([400, 401, 404, 409, 422])('does not report routine %i responses', async (status) => {
    reportApiError(axiosError({ status }));
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reports a transport failure as a network error', async () => {
    reportApiError(axiosError({ message: 'Network Error', code: 'ERR_NETWORK' }));
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'NETWORK_ERROR' });
  });

  it('reports an aborted-by-timeout request as a timeout', async () => {
    reportApiError(axiosError({ message: 'timeout of 30000ms exceeded', code: 'ECONNABORTED' }));
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'API_TIMEOUT' });
  });

  it('ignores requests the app itself cancelled', async () => {
    reportApiError(axiosError({ code: 'ERR_CANCELED', message: 'canceled' }));
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('never reports a failure of the error-log endpoint itself', async () => {
    reportApiError(
      axiosError({
        status: 500,
        config: { url: '/errors/log', method: 'post', baseURL: '/api/v1' },
      })
    );
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['a 500 on a submission', { status: 500 }, '/suggestions/boxes/b1/submissions'],
    [
      'a timeout on a submission',
      { code: 'ECONNABORTED', message: 'timeout of 60000ms exceeded' },
      '/suggestions/boxes/b1/submissions',
    ],
    ['a network failure on a submission', { message: 'Network Error' }, '/suggestions/boxes/b1/submissions'],
    ['a 500 on a follow-up lookup', { status: 500 }, '/suggestions/follow-up/lookup'],
    ['a 500 on a follow-up reply', { status: 500 }, '/suggestions/follow-up/messages'],
  ] as const)('never reports %s, which would name the anonymous submitter', async (_label, failure, url) => {
    reportApiError(axiosError({ ...failure, config: { url, method: 'post', baseURL: '/api/v1' } }));
    reportApiError(
      axiosError({ ...failure, config: { url: `https://logbook.example.org/api/v1${url}`, method: 'post' } })
    );
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('still reports failures on the named and reviewer suggestion routes', async () => {
    reportApiError(
      axiosError({ status: 500, config: { url: '/suggestions/mine/s1/messages', method: 'post', baseURL: '/api/v1' } })
    );
    await settle();

    expect(sentBody()['context']).toMatchObject({ path: '/suggestions/mine/s1/messages' });
  });

  it('drops the query string, which can carry member data', async () => {
    reportApiError(
      axiosError({
        status: 500,
        config: { url: '/users?search=jane+doe', method: 'get', baseURL: '/api/v1' },
      })
    );
    await settle();

    expect(sentBody()['context']).toMatchObject({ path: '/users' });
  });

  it('redacts bearer tokens embedded in public workflow paths', async () => {
    const token = 'FINTOK_0123456789abcdefghijklmnopqrstuvwxyz';
    reportApiError(
      axiosError({
        status: 500,
        config: { url: `/finance/approvals/${token}/approve`, method: 'post' },
      })
    );
    await settle();

    expect(JSON.stringify(sentBody())).not.toContain(token);
    expect(sentBody()['context']).toMatchObject({
      path: '/finance/approvals/[REDACTED]/approve',
    });
  });

  it('reports an error only once even if handled twice', async () => {
    const error = axiosError({ status: 500 });

    reportApiError(error);
    reportApiError(error);
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('sanitizePath', () => {
  it.each([
    ['/event-requests/status/request-secret/cancel', '/event-requests/status/[REDACTED]/cancel'],
    // The page route is singular while the API route is plural; both carry
    // the same emailed token and both reach the error log as paths.
    ['/event-request/status/request-secret', '/event-request/status/[REDACTED]'],
    ['/application-status/application-secret', '/application-status/[REDACTED]'],
    ['/calendar/feed-secret.ics', '/calendar/[REDACTED].ics'],
    // Kiosk display codes are the credential for public guest check-in.
    ['/display/A1B2C3D4', '/display/[REDACTED]'],
    ['/display/A1B2C3D4/events/evt-1/guest', '/display/[REDACTED]/events/evt-1/guest'],
    [
      '/api/public/v1/display/A1B2C3D4/events/evt-1/guest-check-in',
      '/api/public/v1/display/[REDACTED]/events/evt-1/guest-check-in',
    ],
    // An event's own guest QR code token: the page and the public API.
    ['/event-guest/guest-secret', '/event-guest/[REDACTED]'],
    ['/api/public/v1/event-guest/guest-secret/guest-check-in', '/api/public/v1/event-guest/[REDACTED]/guest-check-in'],
    // A follow-up form's personal link token (PUB-14): the page is singular
    // /application-form/..., the API it calls is plural /follow-up-forms/....
    ['/application-form/form-secret', '/application-form/[REDACTED]'],
    ['/api/public/v1/follow-up-forms/form-secret/submit', '/api/public/v1/follow-up-forms/[REDACTED]/submit'],
    // A preceptor link token: the page /shift-evaluation/..., the public API
    // /public/v1/shift-evaluations/....
    ['/shift-evaluation/qr-secret', '/shift-evaluation/[REDACTED]'],
    ['/api/public/v1/shift-evaluations/qr-secret/submit', '/api/public/v1/shift-evaluations/[REDACTED]/submit'],
    // An applicant's physicals page link: the page and the public API.
    ['/physicals/payload.signature', '/physicals/[REDACTED]'],
    [
      '/api/public/v1/physicals/payload.signature/documents/doc-1',
      '/api/public/v1/physicals/[REDACTED]/documents/doc-1',
    ],
  ])('redacts tokenized path %s', (path, expected) => {
    expect(sanitizePath(path)).toBe(expected);
  });

  it('keeps a signed-in shift evaluation id, which is not a credential', () => {
    expect(sanitizePath('/api/v1/training/shift-evaluations/eval-1')).toBe('/api/v1/training/shift-evaluations/eval-1');
  });

  it('leaves ordinary resource paths intact', () => {
    expect(sanitizePath('/api/v1/events/42')).toBe('/api/v1/events/42');
    // Ends at /display with no code segment following it.
    expect(sanitizePath('/api/v1/locations/loc-1/display')).toBe('/api/v1/locations/loc-1/display');
  });
});

describe('setupGlobalErrorHandlers', () => {
  beforeEach(() => {
    setupGlobalErrorHandlers();
  });

  it('reports an uncaught exception that never reaches an ErrorBoundary', async () => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'Cannot read properties of undefined',
        filename: 'app.js',
        lineno: 12,
      })
    );
    await settle();

    expect(sentBody()).toMatchObject({
      error_type: 'UNCAUGHT_EXCEPTION',
      error_message: 'Cannot read properties of undefined',
    });
  });

  it('ignores opaque cross-origin script errors', async () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('ignores the benign ResizeObserver loop notice', async () => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'ResizeObserver loop completed with undelivered notifications.',
      })
    );
    await settle();

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('reports an unhandled promise rejection', async () => {
    const event = new Event('unhandledrejection') as Event & { reason: unknown };
    event.reason = new Error('save failed');
    window.dispatchEvent(event);
    await settle();

    expect(sentBody()).toMatchObject({
      error_type: 'UNHANDLED_REJECTION',
      error_message: 'save failed',
    });
  });

  it('classifies an unhandled axios rejection as an API failure, not a generic one', async () => {
    const event = new Event('unhandledrejection') as Event & { reason: unknown };
    event.reason = axiosError({ status: 500 });
    window.dispatchEvent(event);
    await settle();

    expect(sentBody()).toMatchObject({ error_type: 'API_SERVER_ERROR' });
  });

  it('flushes undelivered reports with keepalive when the page goes away', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(() => Promise.reject(new Error('offline')));
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await vi.advanceTimersByTimeAsync(0);
    mockFetch.mockClear();
    mockFetch.mockImplementation(ok);

    window.dispatchEvent(new Event('pagehide'));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect((mockFetch.mock.calls[0]?.[1] as RequestInit).keepalive).toBe(true);
  });

  it('settles a keepalive flush that fails instead of leaving it unhandled', async () => {
    // The flush's try/catch only caught a synchronous throw. A rejected
    // request — offline, or cancelled by the navigation that fired pagehide —
    // became an unhandled rejection, which the window handler above reports:
    // the log endpoint's failure filed as one more report to that endpoint.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      mockFetch.mockImplementation(() => Promise.reject(new TypeError('Load failed')));
      reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
      await settle();

      // A plain function rather than the vi.fn: a spy subscribes to every
      // promise it returns in order to record how it settled, which marks the
      // rejection handled and would let this test pass against the bug.
      const flushes: RequestInit[] = [];
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
        flushes.push(init);
        return Promise.reject(new TypeError('Load failed'));
      });

      window.dispatchEvent(new Event('pagehide'));

      expect(flushes).toHaveLength(1);
      expect(flushes[0]?.keepalive).toBe(true);
      // Node reports an unhandled rejection after the microtask queue drains.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('keeps reports it could not flush, since the page may come back', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(() => Promise.reject(new Error('offline')));
    // More than one page-hide flush can carry.
    for (let i = 0; i < 15; i += 1) {
      reportError({ errorType: 'API_SERVER_ERROR', errorMessage: `failure ${i}` });
    }
    await vi.advanceTimersByTimeAsync(0);
    mockFetch.mockImplementation(ok);

    window.dispatchEvent(new Event('pagehide'));

    // The overflow survives the app-switch instead of being discarded.
    expect(pendingReportCount()).toBeGreaterThan(0);
  });

  it('carries the count of collapsed duplicates out on page hide', async () => {
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    await settle();
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    reportError({ errorType: 'API_SERVER_ERROR', errorMessage: 'HTTP 500' });
    mockFetch.mockClear();

    window.dispatchEvent(new Event('pagehide'));

    expect(sentBody()['context']).toMatchObject({ occurrences: 3 });
  });
});

/**
 * `len(json.dumps(value))` as Python computes it, written independently of the
 * module's own measure: Python escapes every non-ASCII character and puts a
 * space after each "," and ":" separator.
 */
function pythonJsonDumps(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(value).replace(
      /[\u007f-\uffff]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
    );
  }
  if (Array.isArray(value)) return `[${value.map(pythonJsonDumps).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .map(([k, v]) => `${pythonJsonDumps(k)}: ${pythonJsonDumps(v)}`)
      .join(', ')}}`;
  }
  return JSON.stringify(value);
}

describe('report size limits', () => {
  const BACKEND_MAX_CONTEXT_SIZE = 4096;

  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockImplementation(ok);
  });

  it('measures a context the way the backend does', () => {
    expect(pythonJsonDumps({ a: 'é', b: [1, 'x'] })).toBe('{"a": "\\u00e9", "b": [1, "x"]}');
  });

  it('truncates an oversized component stack and still sends the report', async () => {
    const componentStack = '\n    at SomeComponent (http://localhost/src/Some.tsx:1:1)'.repeat(400);
    reportError({ errorType: 'REACT_ERROR_BOUNDARY', errorMessage: 'boom', context: { componentStack } });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const context = sentBody()['context'] as Record<string, unknown>;
    expect(pythonJsonDumps(context).length).toBeLessThanOrEqual(BACKEND_MAX_CONTEXT_SIZE);
    expect(context['source']).toBe('frontend');
    expect(context['context_truncated']).toBe(true);
    const sentStack = String(context['componentStack']);
    expect(sentStack.endsWith('...[truncated]')).toBe(true);
    expect(componentStack.startsWith(sentStack.slice(0, -'...[truncated]'.length))).toBe(true);
  });

  it('counts non-ASCII characters at their escaped width', async () => {
    // 3000 characters, but 18000 once Python escapes them.
    const detail = 'é'.repeat(3000);
    reportError({ errorType: 'UNCAUGHT_EXCEPTION', errorMessage: 'boom', context: { detail } });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const context = sentBody()['context'] as Record<string, unknown>;
    expect(pythonJsonDumps(context).length).toBeLessThanOrEqual(BACKEND_MAX_CONTEXT_SIZE);
    expect(String(context['detail']).startsWith('é')).toBe(true);
  });

  it('leaves a context that already fits untouched', () => {
    const context = { source: 'frontend', page: '/events', componentStack: 'at A' };
    expect(fitContextToLimit(context)).toStrictEqual(context);
  });

  it('falls back to the identifying keys when no string is long enough to shorten', () => {
    const many: Record<string, unknown> = { source: 'frontend', page: '/events' };
    for (let i = 0; i < 1000; i += 1) many[`k${i}`] = i;

    const fitted = fitContextToLimit(many);

    expect(pythonJsonDumps(fitted).length).toBeLessThanOrEqual(BACKEND_MAX_CONTEXT_SIZE);
    expect(fitted).toStrictEqual({ context_truncated: true, source: 'frontend', page: '/events' });
  });

  it('caps the user message at the backend limit of 500 characters', async () => {
    reportError({ errorType: 'UNCAUGHT_EXCEPTION', errorMessage: 'boom', userMessage: 'x'.repeat(800) });
    await settle();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(sentBody()['user_message'])).toHaveLength(500);
  });
});
