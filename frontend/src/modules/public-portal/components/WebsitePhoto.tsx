/**
 * The photo in one place on the public website, on the screen of the page it
 * appears on. A news post's own photo is added on the Website News screen.
 */

import React from 'react';
import { SkeletonText } from '../../../components/ux';
import { deletePublicSitePhoto, savePublicSitePhoto } from '../services/publicSiteApi';
import type { PublicSitePhoto, PublicSitePhotos, PublicSitePhotoSlot } from '../types/publicSite';
import { PhotoControl } from './PhotoControl';

const PLACES: Record<PublicSitePhotoSlot, { place: string; description: string }> = {
  main: {
    place: 'Home page',
    description: 'The large photo at the top. A wide picture of your station, engines or members works best.',
  },
  about: { place: 'About', description: 'Shown on the About page.' },
  visit: {
    place: 'Ask us to visit',
    description:
      'Beside the visit request on the Events page. With the Fire station look it is also on the home page, where a drawing stands in until there is a photo.',
  },
  join: {
    place: 'Join us',
    description:
      'Shown on the Join page. With the Fire station look it is also on the home page, where a drawing stands in until there is a photo.',
  },
  support: {
    place: 'Support us',
    description:
      'Shown on the Support page. With the Fire station look it is also on the home page, where a drawing stands in until there is a photo.',
  },
};

interface WebsitePhotoProps {
  slot: PublicSitePhotoSlot;
  /** null while they load. */
  photos: PublicSitePhotos | null;
  loadError: string | null;
  onChange: (slot: PublicSitePhotoSlot, photo: PublicSitePhoto | null) => void;
}

export const WebsitePhoto: React.FC<WebsitePhotoProps> = ({ slot, photos, loadError, onChange }) => {
  const { place, description } = PLACES[slot];
  const headingId = `public-site-photo-${slot}-heading`;
  return (
    <section aria-labelledby={headingId} className="border-theme-surface-border mt-6 space-y-3 border-t pt-5">
      <div>
        <h3 id={headingId} className="text-theme-text-primary font-semibold">
          Photo
        </h3>
        <p className="text-theme-text-secondary mt-1 text-sm">{description} A photo is saved as soon as you add it.</p>
      </div>
      {loadError ? (
        <p className="alert-warning rounded-md p-3 text-sm" role="alert">
          {loadError}
        </p>
      ) : photos ? (
        <PhotoControl
          id={`public-site-photo-${slot}`}
          place={place}
          photo={photos[slot] ?? null}
          save={(values) => savePublicSitePhoto(slot, values)}
          remove={() => deletePublicSitePhoto(slot)}
          onChange={(photo) => onChange(slot, photo)}
        />
      ) : (
        <div className="space-y-3" role="status" aria-label="Loading the photo">
          <SkeletonText className="w-48" />
          <SkeletonText className="w-full" />
        </div>
      )}
    </section>
  );
};

export default WebsitePhoto;
