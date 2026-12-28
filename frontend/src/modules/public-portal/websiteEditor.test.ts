import { describe, expect, it } from 'vitest';
import type { PublicSitePhoto } from './types/publicSite';
import { photoKey } from './websiteEditor';

const PHOTO: PublicSitePhoto = {
  id: 'photo-1',
  alt_text: 'Two engines in the bays',
  focus: 'center',
  width: 1600,
  height: 900,
  version: 'abc',
};

describe('photoKey', () => {
  it.each<Partial<PublicSitePhoto>>([
    { alt_text: 'Three engines in the bays' },
    { focus: 'top' },
    { version: 'def' },
    { id: 'photo-2' },
  ])('changes with %o, so the preview is drawn again', (change) => {
    expect(photoKey({ main: { ...PHOTO, ...change } })).not.toBe(photoKey({ main: PHOTO }));
  });

  it('does not change with the order the photos arrive in', () => {
    expect(photoKey({ main: PHOTO, about: PHOTO })).toBe(photoKey({ about: PHOTO, main: PHOTO }));
  });
});
