import { useEffect, useState } from 'react';

// Mirrors the limits in backend/app/api/v1/endpoints/public_site.py and
// backend/app/models/public_site.py.
export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
const MAX_MEGABYTES = 15;
export const PHOTO_ALT_MAX_LENGTH = 200;

export const PHOTO_FILE_HINT = `JPEG, PNG or WebP, up to ${MAX_MEGABYTES} MB. The place it was taken is removed from the file. Use a photo your department may publish, with the agreement of anyone who can be recognized.`;
export const PHOTO_ALT_HINT =
  'Read aloud to people who cannot see it, for example: Two members in air packs at a training door.';
export const PHOTO_ALT_MISSING = 'Describe the photo for people who cannot see it';

/** Why this file cannot be sent, or null. */
export const photoFileError = (file: File): string | null =>
  file.size > MAX_MEGABYTES * 1024 * 1024 ? `Photos must be ${MAX_MEGABYTES} MB or smaller` : null;

/** An address to show a chosen file from. It lives until it is revoked, for the life of the tab. */
export const useFileUrl = (file: File | null): string | null => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return undefined;
    }
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url;
};
