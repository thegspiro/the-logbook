/**
 * A page of the public website as it would look with the settings in the
 * editor's form, saved or not. The backend draws it (`getPublicSiteDraft`).
 */

import { useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../../../utils/errorHandling';
import { getPublicSiteDraft } from '../services/publicSiteApi';
import type { PublicSitePageName, PublicSiteSettingsUpdate } from '../types/publicSite';

/** Typing redraws the page once it pauses, not at every letter. */
const REDRAW_DELAY_MS = 600;

export interface Drawing {
  id: number;
  html: string;
}

export interface Draft {
  drawing: Drawing | null;
  /** Why the drawing is missing, or is older than the form. */
  error: string | null;
}

/**
 * The page drawn with these settings, redrawn when they change. One caller
 * draws one page: give the component using it a `key` where that can change.
 *
 * @param redraw changes when something outside the settings does, such as a photo.
 * @param wanted false draws nothing, for a picture nobody has scrolled to.
 */
export function useDraft(
  page: PublicSitePageName,
  settings: PublicSiteSettingsUpdate,
  redraw: string,
  wanted: boolean
): Draft {
  const [draft, setDraft] = useState<Draft>({ drawing: null, error: null });
  const asked = useRef(0);
  // Compared by value: the form is a new object on every render.
  const body = JSON.stringify(settings);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const timer = window.setTimeout(
      () => {
        const id = ++asked.current;
        getPublicSiteDraft(page, JSON.parse(body) as PublicSiteSettingsUpdate)
          .then((html) => {
            if (current) setDraft({ drawing: { id, html }, error: null });
          })
          .catch((err: unknown) => {
            const error = getErrorMessage(err, 'The preview could not be drawn');
            if (current) setDraft((prev) => ({ drawing: prev.drawing, error }));
          });
      },
      asked.current ? REDRAW_DELAY_MS : 0
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [page, body, redraw, wanted]);

  return draft;
}
