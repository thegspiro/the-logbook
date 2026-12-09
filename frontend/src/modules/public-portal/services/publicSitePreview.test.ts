import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';

const mockSettings = vi.fn();

vi.mock('./publicSiteApi', () => ({
  getPublicSiteSettings: (...args: unknown[]) => mockSettings(...args) as unknown,
}));

import { openPreview, postPreviewUrl, WEBSITE_PREVIEW_URL } from './publicSitePreview';

interface FakeTab {
  opener: unknown;
  location: { href: string };
  close: ReturnType<typeof vi.fn>;
}

const fakeTab = (): FakeTab => ({ opener: window, location: { href: 'about:blank' }, close: vi.fn() });

describe('the preview addresses', () => {
  it('are under the members’ API', () => {
    expect(WEBSITE_PREVIEW_URL).toBe('/api/v1/public-site/preview/');
    expect(postPreviewUrl('post-1')).toBe('/api/v1/public-site/post-preview/post-1');
  });

  it('keep an id inside its own part of the address', () => {
    expect(postPreviewUrl('a/b?c')).toBe('/api/v1/public-site/post-preview/a%2Fb%3Fc');
  });
});

describe('openPreview', () => {
  let open: MockInstance<typeof window.open>;

  beforeEach(() => {
    mockSettings.mockReset();
    mockSettings.mockResolvedValue({});
    open = vi.spyOn(window, 'open');
  });

  afterEach(() => {
    open.mockRestore();
  });

  it('opens the tab at once and points it at the preview after a request has gone through', async () => {
    const tab = fakeTab();
    open.mockReturnValue(tab as unknown as Window);
    let release: (value: unknown) => void = () => undefined;
    mockSettings.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );

    const opened = openPreview(WEBSITE_PREVIEW_URL);

    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.location.href).toBe('about:blank');
    release({});
    await expect(opened).resolves.toBe(true);
    expect(tab.location.href).toBe(WEBSITE_PREVIEW_URL);
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('says so when the browser blocks the tab, and asks the server nothing', async () => {
    open.mockReturnValue(null);

    await expect(openPreview(WEBSITE_PREVIEW_URL)).resolves.toBe(false);
    expect(mockSettings).not.toHaveBeenCalled();
  });

  it('closes the tab when the session cannot be confirmed', async () => {
    const tab = fakeTab();
    open.mockReturnValue(tab as unknown as Window);
    mockSettings.mockRejectedValue(new Error('Not signed in'));

    await expect(openPreview(WEBSITE_PREVIEW_URL)).rejects.toThrow('Not signed in');
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe('about:blank');
  });
});
