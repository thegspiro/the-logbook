import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { pushNeedsHomeScreenInstall, usePWAInstall } from './usePWAInstall';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1';
const IPAD_CHROME_DESKTOP_SITE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126 Version/11.1.1 Safari/605.1.15';
const IPAD_FIREFOX_DESKTOP_SITE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:126.0) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/126.0 Safari/605.1.15';
const IPHONE_CHROME_16_3 = IPHONE_CHROME.replace('17_5', '16_3');
const IPHONE_IN_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

function setUserAgent(ua: string) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
}

function setSecureContext(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', { value, configurable: true });
}

function setStandalone(value: boolean) {
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches: query === '(display-mode: standalone)' ? value : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe('usePWAInstall', () => {
  beforeEach(() => {
    setStandalone(false);
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    delete (navigator as Navigator & { standalone?: boolean }).standalone;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('flags iOS Safari as needing manual install, since beforeinstallprompt never fires there', () => {
    setUserAgent(IPHONE_SAFARI);
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.needsManualInstall).toBe(true);
    expect(result.current.canInstall).toBe(false);
  });

  it('offers manual install in other iOS browsers, which can add to the Home Screen since iOS 16.4', () => {
    setUserAgent(IPHONE_CHROME);
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.needsManualInstall).toBe(true);
  });

  it.each([
    ['another browser before iOS 16.4', IPHONE_CHROME_16_3],
    ["another app's built-in browser", IPHONE_IN_APP],
  ])('does not offer manual install in %s, which has no Add to Home Screen', (_where, ua) => {
    setUserAgent(ua);
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.needsManualInstall).toBe(false);
  });

  it('does not flag manual install on Android, which gets a real prompt event', () => {
    setUserAgent(ANDROID_CHROME);
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.needsManualInstall).toBe(false);
    expect(result.current.canInstall).toBe(false);
  });

  it('exposes canInstall once beforeinstallprompt fires', () => {
    setUserAgent(ANDROID_CHROME);
    const { result } = renderHook(() => usePWAInstall());

    act(() => {
      const event = new Event('beforeinstallprompt');
      window.dispatchEvent(event);
    });

    expect(result.current.canInstall).toBe(true);
  });

  it('suppresses both install affordances when already running standalone', () => {
    setUserAgent(IPHONE_SAFARI);
    setStandalone(true);
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.isInstalled).toBe(true);
    expect(result.current.needsManualInstall).toBe(false);
    expect(result.current.canInstall).toBe(false);
  });

  it('treats the legacy iOS navigator.standalone flag as installed', () => {
    setUserAgent(IPHONE_SAFARI);
    setStandalone(false);
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    const { result } = renderHook(() => usePWAInstall());

    expect(result.current.isInstalled).toBe(true);
    expect(result.current.needsManualInstall).toBe(false);
  });
});

describe('pushNeedsHomeScreenInstall', () => {
  beforeEach(() => {
    setSecureContext(true);
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    setStandalone(false);
    delete (navigator as Navigator & { standalone?: boolean }).standalone;
  });

  it.each([
    ['Safari on iOS 17.5', IPHONE_SAFARI, true],
    ['Safari on iOS 16.4, the first with push', IPHONE_SAFARI.replace('Version/17.5', 'Version/16.4'), true],
    [
      'Safari on iOS 16.3, where installing brings no push',
      IPHONE_SAFARI.replace('Version/17.5', 'Version/16.3'),
      false,
    ],
    ['Chrome on iOS 17.5', IPHONE_CHROME, true],
    ["another app's built-in browser", IPHONE_IN_APP, false],
    ['Chrome on an iPad asking for desktop sites', IPAD_CHROME_DESKTOP_SITE, true],
    ['Firefox on an iPad asking for desktop sites', IPAD_FIREFOX_DESKTOP_SITE, true],
    ['Chrome on Android', ANDROID_CHROME, false],
  ])('answers for %s', (_where, ua, expected) => {
    setUserAgent(ua);
    expect(pushNeedsHomeScreenInstall()).toBe(expected);
  });

  it('is false over plain HTTP, where the installed app has no push either', () => {
    setUserAgent(IPHONE_SAFARI);
    setSecureContext(false);
    expect(pushNeedsHomeScreenInstall()).toBe(false);
  });

  it('is false in the installed app', () => {
    setUserAgent(IPHONE_SAFARI);
    setStandalone(true);
    expect(pushNeedsHomeScreenInstall()).toBe(false);
  });
});
