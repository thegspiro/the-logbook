/**
 * The website's pages as pictures: each one as visitors would see it, whether
 * it is on the website, its switch, and the way in to editing it.
 */

import React from 'react';
import { Link } from 'react-router';
import { EyeOff, FileQuestion } from 'lucide-react';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { useDraft } from '../hooks/useDraft';
import { usePictureSpace } from '../hooks/usePictureSpace';
import type { PublicSitePhotos, PublicSiteSettings } from '../types/publicSite';
import {
  EMPTY_REASON,
  PAGE_STATE_LABEL,
  PHOTO_ON,
  WEBSITE_PAGES,
  pageState,
  photoKey,
  toUpdate,
  type PageState,
  type ScreenKey,
  type WebsiteForm,
  type WebsitePage,
} from '../websiteEditor';
import { DraftPicture } from './DraftPicture';

const STATE_LOOK: Record<PageState, string> = {
  on: 'bg-green-500/20 text-theme-text-primary',
  off: 'bg-theme-surface-hover text-theme-text-primary',
  empty: 'bg-amber-500/20 text-theme-text-primary',
};

interface PageGalleryProps {
  settings: PublicSiteSettings;
  form: WebsiteForm;
  /** null until they have loaded. */
  photos: PublicSitePhotos | null;
  disabled: boolean;
  change: (changes: Partial<WebsiteForm>) => void;
  open: (screen: ScreenKey) => void;
}

const PagePicture: React.FC<Pick<PageGalleryProps, 'form' | 'photos'> & { page: WebsitePage; state: PageState }> = ({
  page,
  state,
  form,
  photos,
}) => {
  const { ref, width, seen } = usePictureSpace<HTMLDivElement>();
  const { drawing, error } = useDraft(page.key, toUpdate(form), photoKey(photos), seen && state === 'on');
  const Icon = state === 'off' ? EyeOff : FileQuestion;
  const words = state === 'off' ? 'Not on the website' : state === 'empty' ? EMPTY_REASON[page.key] : error;

  return (
    <div
      ref={ref}
      className="bg-theme-surface-secondary border-theme-surface-border relative aspect-[16/10] overflow-hidden border-b"
    >
      {state === 'on' && drawing && width > 0 ? (
        <DraftPicture drawing={drawing} width={width} siteScreen="computer" />
      ) : words ? (
        <div className="text-theme-text-secondary flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm">
          <Icon className="h-6 w-6" aria-hidden="true" />
          <p>{words}</p>
        </div>
      ) : (
        <div className="bg-theme-surface-hover h-full animate-pulse" />
      )}
    </div>
  );
};

export const PageGallery: React.FC<PageGalleryProps> = ({ settings, form, photos, disabled, change, open }) => (
  <ul className="card-grid mt-4 gap-4 [--card-grid-min:17rem]">
    {WEBSITE_PAGES.map((page) => {
      const { shown } = page;
      const state = pageState(page, form, settings);
      const slot = PHOTO_ON[page.key];
      return (
        <li key={page.key} className="card-secondary relative flex flex-col overflow-hidden rounded-lg">
          <PagePicture page={page} state={state} form={form} photos={photos} />
          <div className="flex flex-1 flex-col gap-3 p-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-theme-text-primary font-semibold">{page.label}</p>
              <span className={`badge ${STATE_LOOK[state]}`}>{shown ? PAGE_STATE_LABEL[state] : 'Always on'}</span>
              {slot && photos && !photos[slot] && (
                <span className="text-theme-text-muted ml-auto text-xs">No photo yet</span>
              )}
            </div>
            <div className="mt-auto flex items-center gap-2">
              {/* Its hit area is the whole card; what else can be pressed sits above it. */}
              <button
                type="button"
                className="btn-secondary after:absolute after:inset-0 after:content-['']"
                onClick={() => open(page.key)}
              >
                Edit <span className="sr-only">the {page.label} page</span>
              </button>
              {page.key === 'news' && (
                <Link to="/admin/public-website/news" className="btn-secondary relative z-10">
                  Posts
                </Link>
              )}
              {shown && (
                <div className="relative z-10 ml-auto">
                  <SettingsToggle
                    checked={form[shown]}
                    onChange={(next) => change({ [shown]: next })}
                    disabled={disabled}
                    label={`Show the ${page.label} page`}
                  />
                </div>
              )}
            </div>
          </div>
        </li>
      );
    })}
  </ul>
);

export default PageGallery;
