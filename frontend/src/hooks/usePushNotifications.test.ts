import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../services/apiClient', () => ({
  default: {
    get: (...a: unknown[]) => mockGet(...a) as unknown,
    post: (...a: unknown[]) => mockPost(...a) as unknown,
  },
}));

import { usePushNotifications } from './usePushNotifications';

const SUB = {
  endpoint: 'https://push.example/abc',
  toJSON: () => ({ endpoint: 'https://push.example/abc', keys: { p256dh: 'k', auth: 'a' } }),
  unsubscribe: vi.fn().mockResolvedValue(true),
};

function installServiceWorker(existing: unknown = null) {
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(existing),
    subscribe: vi.fn().mockResolvedValue(SUB),
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { ready: Promise.resolve({ pushManager }) },
    configurable: true,
  });
  return pushManager;
}

function installNotification(permission: NotificationPermission, requestResult = permission) {
  const NotificationMock = {
    permission,
    requestPermission: vi.fn().mockResolvedValue(requestResult),
  };
  Object.defineProperty(window, 'Notification', {
    value: NotificationMock,
    configurable: true,
  });
  return NotificationMock;
}

describe('usePushNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'PushManager', { value: class {}, configurable: true });
    installServiceWorker(null);
    installNotification('default');
    // 'test' base64url-decodes fine; the value itself is not meaningful here.
    mockGet.mockResolvedValue({ data: { enabled: true, public_key: 'dGVzdA' } });
    mockPost.mockResolvedValue({ data: {} });
  });

  it('reports unsupported when the server has no VAPID keys configured', async () => {
    mockGet.mockResolvedValue({ data: { enabled: false, public_key: null } });
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(false));
  });

  describe('in an iPhone browser tab, which has no push API', () => {
    const originalUserAgent = navigator.userAgent;

    beforeEach(() => {
      Reflect.deleteProperty(window, 'PushManager');
      Reflect.deleteProperty(window, 'Notification');
      Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
      Object.defineProperty(navigator, 'userAgent', {
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        configurable: true,
      });
    });

    afterEach(() => {
      Object.defineProperty(navigator, 'userAgent', { value: originalUserAgent, configurable: true });
    });

    it('says the app must be installed when the server sends push', async () => {
      const { result } = renderHook(() => usePushNotifications());
      await waitFor(() => expect(result.current.needsInstall).toBe(true));
      expect(result.current.supported).toBe(false);
    });

    it('promises nothing when the server does not send push', async () => {
      const answer = Promise.resolve({ data: { enabled: false, public_key: null } });
      mockGet.mockReturnValue(answer);
      const { result } = renderHook(() => usePushNotifications());
      await act(async () => {
        await answer;
      });
      expect(mockGet).toHaveBeenCalledWith('/notifications/push/config');
      expect(result.current.needsInstall).toBe(false);
    });
  });

  it('does not call push endpoints while disabled', async () => {
    installServiceWorker(SUB);
    const { result, rerender } = renderHook(({ enabled }) => usePushNotifications(enabled), {
      initialProps: { enabled: false },
    });

    expect(result.current.supported).toBe(false);
    expect(mockGet).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.subscribe();
      await result.current.unsubscribe();
    });
    expect(mockPost).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.subscribed).toBe(true));
    expect(mockGet).toHaveBeenCalledWith('/notifications/push/config');
  });

  it('reports supported once config and service worker are available', async () => {
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));
    expect(result.current.subscribed).toBe(false);
    expect(result.current.needsInstall).toBe(false);
  });

  it('treats an unreachable config endpoint as push unavailable', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(false));
  });

  it('detects an existing subscription on this device', async () => {
    installServiceWorker(SUB);
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.subscribed).toBe(true));
  });

  it('registers the subscription with the server on subscribe', async () => {
    const pm = installServiceWorker(null);
    installNotification('default', 'granted');
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.subscribe();
    });

    expect(pm.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(mockPost).toHaveBeenCalledWith('/notifications/push/subscribe', SUB.toJSON());
    expect(result.current.subscribed).toBe(true);
  });

  it('explains that a denied permission must be undone in browser settings', async () => {
    installNotification('default', 'denied');
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.subscribe();
    });

    expect(result.current.subscribed).toBe(false);
    expect(result.current.error).toMatch(/browser settings/i);
  });

  it('tells the server before dropping the local subscription', async () => {
    installServiceWorker(SUB);
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.subscribed).toBe(true));

    await act(async () => {
      await result.current.unsubscribe();
    });

    expect(mockPost).toHaveBeenCalledWith('/notifications/push/unsubscribe', {
      endpoint: SUB.endpoint,
    });
    expect(SUB.unsubscribe).toHaveBeenCalledTimes(1);
    expect(result.current.subscribed).toBe(false);
  });

  it('gives up with an error when no service worker ever becomes ready', async () => {
    // `ready` never settles in a browser whose worker failed to register, and
    // the toggle used to stay busy forever with nothing said.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { ready: new Promise(() => {}) },
        configurable: true,
      });
      installNotification('default', 'granted');
      const { result } = renderHook(() => usePushNotifications());
      await waitFor(() => expect(result.current.supported).toBe(true));

      let outcome: boolean | undefined;
      await act(async () => {
        const pending = result.current.subscribe().then((value) => {
          outcome = value;
        });
        await vi.advanceTimersByTimeAsync(15_000);
        await pending;
      });

      expect(outcome).toBe(false);
      expect(result.current.busy).toBe(false);
      expect(result.current.error).toBe('Could not enable push notifications on this device.');
      expect(mockPost).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
