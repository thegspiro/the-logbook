/**
 * The page being edited, as visitors would see it with the changes in the
 * form: beside the boxes where there is room for both, and in a dialog from a
 * button where there is not.
 */

import React, { useId, useState } from 'react';
import { Eye, Monitor, Smartphone } from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { useDraft } from '../hooks/useDraft';
import { usePictureSpace } from '../hooks/usePictureSpace';
import type { PublicSitePageName, PublicSiteSettingsUpdate } from '../types/publicSite';
import { DraftPicture, type SiteScreen } from './DraftPicture';

/** Narrower than this, a computer's page is too small to read. */
const ROOM_FOR_COMPUTER = 560;
const PHONE_WIDTH = 390;

const SCREENS: readonly { key: SiteScreen; label: string; icon: React.ElementType }[] = [
  { key: 'phone', label: 'Phone', icon: Smartphone },
  { key: 'computer', label: 'Computer', icon: Monitor },
];

export interface WebsitePreviewProps {
  page: PublicSitePageName;
  /** The page's name, as the editor lists it. */
  label: string;
  settings: PublicSiteSettingsUpdate;
  /** Changes when a photo on the page does. */
  redraw: string;
  /** Said above the picture: that the page is off, or why there is nothing to draw. */
  note?: string | undefined;
  /** False for a page the website would answer with "Not found" whatever its switch says. */
  drawable: boolean;
}

const PreviewBody: React.FC<WebsitePreviewProps & { heightClass: string }> = ({
  page,
  label,
  settings,
  redraw,
  note,
  drawable,
  heightClass,
}) => {
  const { ref, width, seen } = usePictureSpace<HTMLDivElement>();
  const { drawing, error } = useDraft(page, settings, redraw, seen && drawable);
  const [picked, setPicked] = useState<SiteScreen | null>(null);
  const siteScreen = picked ?? (width >= ROOM_FOR_COMPUTER ? 'computer' : 'phone');

  return (
    <div>
      {drawable && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-theme-text-muted text-sm">Includes changes you have not saved.</p>
          <div className="segmented-group-secondary flex gap-1" role="group" aria-label="Show the preview as on a">
            {SCREENS.map(({ key, label: name, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-pressed={siteScreen === key}
                onClick={() => setPicked(key)}
                className={`focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium focus:ring-2 focus:outline-hidden ${
                  siteScreen === key
                    ? 'settings-nav-item-active'
                    : 'text-theme-text-secondary hover:bg-theme-surface-hover'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div role="status">
        {note && <p className="text-theme-text-secondary mb-3 text-sm">{note}</p>}
        {drawable && error && (
          <p className="alert-warning mb-3 rounded-md p-3 text-sm">
            {drawing ? 'This picture is behind your changes. ' : ''}
            {error}
          </p>
        )}
      </div>
      <div ref={ref}>
        {drawable && width > 0 && (
          <div
            className={`border-theme-surface-border bg-theme-surface-secondary overflow-x-hidden overflow-y-auto rounded-md border ${heightClass}`}
            role="region"
            aria-label={`Picture of the ${label} page`}
            tabIndex={0}
          >
            {drawing ? (
              <div className="flex justify-center">
                <DraftPicture
                  key={siteScreen}
                  drawing={drawing}
                  siteScreen={siteScreen}
                  width={siteScreen === 'phone' ? Math.min(width - 2, PHONE_WIDTH) : width - 2}
                  whole
                />
              </div>
            ) : (
              !error && <div className="bg-theme-surface-hover h-80 animate-pulse" />
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/** Beside the boxes. Hidden where the screen has no room for both, and then nothing is drawn for it. */
export const WebsitePreviewPane: React.FC<WebsitePreviewProps> = (props) => {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="border-theme-surface-border sticky top-4 hidden self-start border-l pl-6 @min-[40rem]:block"
    >
      <h2 id={headingId} className="text-theme-text-primary mb-2 text-lg font-semibold">
        Preview
      </h2>
      <PreviewBody {...props} heightClass="max-h-[calc(100dvh-17rem)] min-h-80" />
    </section>
  );
};

/** The same preview, asked for by a button where the pane is hidden. */
export const WebsitePreviewButton: React.FC<WebsitePreviewProps> = (props) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="@min-[40rem]:hidden">
      <button
        type="button"
        className="btn-secondary inline-flex w-full items-center justify-center gap-2"
        onClick={() => setOpen(true)}
      >
        <Eye className="h-4 w-4" aria-hidden="true" />
        See the page with your changes
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title={`Preview: ${props.label}`} size="xl">
        <PreviewBody {...props} heightClass="" />
      </Modal>
    </div>
  );
};
