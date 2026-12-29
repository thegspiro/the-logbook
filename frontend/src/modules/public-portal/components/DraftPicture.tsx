/**
 * A page the backend has drawn, shown in a frame that runs no script and takes
 * no clicks or keys, scaled to the room there is.
 */

import React, { useState } from 'react';
import type { Drawing } from '../hooks/useDraft';
import { pageWords, type PageLine } from '../pageWords';

/** A visitor's screen, in pixels. */
const SITE_SCREENS = {
  computer: { width: 1280, height: 800 },
  phone: { width: 390, height: 700 },
} as const;
export type SiteScreen = keyof typeof SITE_SCREENS;

interface DraftPictureProps {
  drawing: Drawing;
  /** The width to draw it at. */
  width: number;
  siteScreen: SiteScreen;
  /**
   * Show the whole page, however long, with its words for a screen reader;
   * left out, only what fits a visitor's screen and nothing to read.
   */
  whole?: boolean;
}

export const DraftPicture: React.FC<DraftPictureProps> = ({ drawing, width, siteScreen, whole = false }) => {
  const site = SITE_SCREENS[siteScreen];
  const scale = width / site.width;
  // The page on show stays until the next one has loaded, so a redraw swaps
  // one for the other and never blanks the picture.
  const [shown, setShown] = useState<{ drawing: Drawing; height: number; words: PageLine[] } | null>(null);
  const frames = shown && shown.drawing.id !== drawing.id ? [shown.drawing, drawing] : [drawing];
  const height = whole && shown ? shown.height : site.height;

  const loaded = (frame: HTMLIFrameElement, which: Drawing) => {
    const page = frame.contentDocument;
    setShown({
      drawing: which,
      height: Math.max(page?.documentElement.scrollHeight ?? 0, site.height),
      words: whole && page ? pageWords(page) : [],
    });
  };

  return (
    <div className="relative overflow-hidden bg-white" style={{ width, height: height * scale }}>
      {shown && shown.words.length > 0 && (
        <div className="sr-only">
          {shown.words.map(({ text, level }, index) =>
            level ? (
              // Under the editor's own "Preview" heading, not beside its title.
              <div key={index} role="heading" aria-level={Math.min(level + 2, 6)}>
                {text}
              </div>
            ) : (
              <p key={index}>{text}</p>
            )
          )}
        </div>
      )}
      {frames.map((which) => {
        const onShow = which.id === shown?.drawing.id;
        return (
          <iframe
            key={which.id}
            title="Preview"
            aria-hidden="true"
            tabIndex={-1}
            inert
            // No allow-scripts: the page has none, and could run none if it did.
            // Same-origin only so that its photos and styles load signed in.
            sandbox="allow-same-origin"
            srcDoc={which.html}
            onLoad={(event) => loaded(event.currentTarget, which)}
            className={`pointer-events-none absolute top-0 left-0 max-w-none origin-top-left border-0 ${
              onShow || !shown ? '' : 'invisible'
            }`}
            style={{
              width: site.width,
              // One still loading is a screen high, so a page that has become
              // shorter is measured as shorter.
              height: onShow ? height : site.height,
              transform: `scale(${scale})`,
            }}
          />
        );
      })}
    </div>
  );
};

export default DraftPicture;
