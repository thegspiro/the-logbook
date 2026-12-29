import { describe, it, expect, vi, afterEach } from 'vitest';
import { prefersPdfOverBrowserPrint } from './printEnvironment';

function mockPointer(coarseNoHover: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: coarseNoHover && query.includes('coarse'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36';

function mockDevice(userAgent: string, maxTouchPoints: number) {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
}

describe('prefersPdfOverBrowserPrint', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns true on a phone', () => {
    mockDevice(IPHONE, 5);
    mockPointer(true);
    expect(prefersPdfOverBrowserPrint()).toBe(true);
  });

  it('returns true on an iPad, which calls itself a Macintosh', () => {
    mockDevice(MAC, 5);
    mockPointer(true);
    expect(prefersPdfOverBrowserPrint()).toBe(true);
  });

  it('returns false on a touchscreen Windows laptop, whatever pointer it reports', () => {
    mockDevice(WINDOWS, 10);
    mockPointer(true);
    expect(prefersPdfOverBrowserPrint()).toBe(false);
  });

  it('returns false on a device with a fine pointer / hover (desktop)', () => {
    mockPointer(false);
    expect(prefersPdfOverBrowserPrint()).toBe(false);
  });
});
