/**
 * Opening the preview of the public website.
 *
 * The preview is a set of pages the backend serves to a signed-in member, so
 * it is opened as an address in a tab of its own, not fetched.
 */

import { getPublicSiteSettings } from './publicSiteApi';

/** The home page of the website's preview. */
export const WEBSITE_PREVIEW_URL = '/api/v1/public-site/preview/';

/** The preview of one news post, published or not. */
export const postPreviewUrl = (postId: string): string =>
  `/api/v1/public-site/post-preview/${encodeURIComponent(postId)}`;

/**
 * Open a preview address in a new tab. Resolves to whether a tab was opened;
 * rejects when the member's session could not be confirmed.
 *
 * The tab is opened inside the click, before anything is awaited: a tab
 * opened after an await is a pop-up the browser may block. It is pointed at
 * the preview only after one ordinary request has gone through, because a
 * tab's own navigation cannot renew a sign-in that has run out the way the
 * app's requests do, and would show the member a bare error instead.
 */
export const openPreview = async (url: string): Promise<boolean> => {
  const tab = window.open('', '_blank');
  if (!tab) return false;
  try {
    await getPublicSiteSettings();
  } catch (err: unknown) {
    tab.close();
    throw err;
  }
  // The preview has no use for a handle on this tab.
  tab.opener = null;
  tab.location.href = url;
  return true;
};
