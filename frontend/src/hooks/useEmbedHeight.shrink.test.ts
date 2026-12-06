/**
 * App review B13 pass 8: the embedded form reports its content's height, so
 * the host's frame can shrink as well as grow.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { EMBED_HEIGHT_MESSAGE, useEmbedHeight } from './useEmbedHeight';

describe('useEmbedHeight content height', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports the page's content, not a root that is never shorter than the frame", () => {
    const postMessage = vi.fn();
    vi.spyOn(window, 'parent', 'get').mockReturnValue({ postMessage } as unknown as Window);
    // Inside the frame the viewport is the iframe: the root element's scroll
    // height never drops below it, while the body is as tall as the form.
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(1200);
    vi.spyOn(document.body, 'scrollHeight', 'get').mockReturnValue(430);

    renderHook(() => useEmbedHeight(true, 'abc123def456'));

    expect(postMessage).toHaveBeenCalledWith({ type: EMBED_HEIGHT_MESSAGE, slug: 'abc123def456', height: 430 }, '*');
  });
});
