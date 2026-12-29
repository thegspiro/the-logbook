import type { Page } from '@playwright/test';

/**
 * The website editor draws each page of the website with whatever is in its
 * form (POST /public-site/draft-page). `draw` answers for one page from the
 * short's own backend script, through lib/website_draft.py, so the picture on
 * camera is the backend's.
 */

export interface Drawn {
  status: number;
  html?: string;
  css?: string;
  detail?: unknown;
}

export async function mockWebsiteDrafts(
  page: Page,
  draw: (which: string, form: Record<string, unknown>) => Promise<Drawn>
): Promise<void> {
  let css = '';
  // A drawn page links the preview's stylesheet, beneath the members' API.
  await page.route('**/api/v1/public-site/preview/assets/site-stylesheet*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: css })
  );
  await page.route('**/api/v1/public-site/draft-page', async (route) => {
    const { page: which, settings } = route.request().postDataJSON() as {
      page: string;
      settings: Record<string, unknown>;
    };
    const drawn = await draw(which, settings);
    css = drawn.css ?? css;
    return drawn.html === undefined
      ? route.fulfill({
          status: drawn.status,
          contentType: 'application/json',
          body: JSON.stringify({ detail: drawn.detail }),
        })
      : route.fulfill({ status: drawn.status, contentType: 'text/html', body: drawn.html });
  });
}
