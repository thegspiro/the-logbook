/**
 * The photos on the public website's pages, one per place. A news post's own
 * photo is added on the Website News screen.
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { SkeletonText } from '../../../components/ux';
import { getErrorMessage } from '../../../utils/errorHandling';
import { deletePublicSitePhoto, listPublicSitePhotos, savePublicSitePhoto } from '../services/publicSiteApi';
import type { PublicSitePhotos, PublicSitePhotoSlot } from '../types/publicSite';
import { PhotoControl } from './PhotoControl';

const PLACES: readonly { slot: PublicSitePhotoSlot; label: string; description: string }[] = [
  {
    slot: 'main',
    label: 'Home page',
    description: 'The large photo at the top. A wide picture of your station, engines or members works best.',
  },
  { slot: 'join', label: 'Join us', description: 'The Join page.' },
  { slot: 'visit', label: 'Ask us to visit', description: 'Beside the visit request on the Events page.' },
  { slot: 'support', label: 'Support us', description: 'The Support page.' },
  { slot: 'about', label: 'About', description: 'The About page.' },
];

export const WebsitePhotos: React.FC = () => {
  const [photos, setPhotos] = useState<PublicSitePhotos | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPublicSitePhotos()
      .then((data) => {
        if (!cancelled) setPhotos(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Unable to load the photos'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section id="photos" aria-labelledby="public-site-photos" className="card mt-6 space-y-4 p-4">
      <div>
        <h2 id="public-site-photos" className="text-theme-text-primary text-lg font-semibold">
          Photos
        </h2>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Each photo is saved as you add it, apart from the settings above. With the Fire station look, the Join, Visit
          and Support photos also appear on the home page, and a drawing stands in wherever there is no photo. Add a
          news post&rsquo;s photo on{' '}
          <Link to="/admin/public-website/news" className="font-semibold underline">
            Website News
          </Link>
          .
        </p>
      </div>
      {loadError ? (
        <p className="alert-warning rounded-md p-3 text-sm" role="alert">
          {loadError}
        </p>
      ) : !photos ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading the photos">
          <SkeletonText className="w-48" />
          <SkeletonText className="w-full" />
        </div>
      ) : (
        <ul className="divide-theme-surface-border divide-y">
          {PLACES.map(({ slot, label, description }) => (
            <li key={slot} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
              <div className="min-w-0 grow basis-56">
                <h3 className="text-theme-text-primary text-sm font-medium">{label}</h3>
                <p className="text-theme-text-muted mt-0.5 text-sm">{description}</p>
              </div>
              <PhotoControl
                id={`public-site-photo-${slot}`}
                place={label}
                photo={photos[slot] ?? null}
                save={(values) => savePublicSitePhoto(slot, values)}
                remove={() => deletePublicSitePhoto(slot)}
                onChange={(photo) =>
                  setPhotos((prev) => {
                    const next: PublicSitePhotos = { ...prev };
                    if (photo) next[slot] = photo;
                    else delete next[slot];
                    return next;
                  })
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default WebsitePhotos;
