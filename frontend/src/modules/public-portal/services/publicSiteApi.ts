/**
 * Public Website API Service
 *
 * The settings of the website this installation publishes for the
 * department's community.
 */

import { createApiClient } from '../../../utils/createApiClient';
import type {
  PublicSitePageName,
  PublicSitePhoto,
  PublicSitePhotos,
  PublicSitePhotoSlot,
  PublicSitePhotoValues,
  PublicSitePost,
  PublicSitePostList,
  PublicSitePostValues,
  PublicSiteSettings,
  PublicSiteSettingsUpdate,
} from '../types/publicSite';

const BASE = '/api/v1/public-site';
const api = createApiClient(BASE);

export const getPublicSiteSettings = async (): Promise<PublicSiteSettings> => {
  const response = await api.get<PublicSiteSettings>('/settings');
  return response.data;
};

export const updatePublicSiteSettings = async (values: PublicSiteSettingsUpdate): Promise<PublicSiteSettings> => {
  const response = await api.put<PublicSiteSettings>('/settings', values);
  return response.data;
};

/** One page of the website, as HTML, with these settings, which are not saved. */
export const getPublicSiteDraft = async (
  page: PublicSitePageName,
  settings: PublicSiteSettingsUpdate
): Promise<string> => {
  const response = await api.post<string>('/draft-page', { page, settings });
  return response.data;
};

/** A picture of the engine and door in these colors; a blank one is the look's own. */
export const apparatusPreviewUrl = (values: Record<string, string>): string => {
  const chosen = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value.trim()) chosen.set(name, value);
  }
  return `${BASE}/apparatus-preview?${chosen.toString()}`;
};

// ============================================================================
// Photos
// ============================================================================

const photoForm = (values: PublicSitePhotoValues): FormData => {
  const form = new FormData();
  if (values.file) form.append('file', values.file);
  form.append('alt_text', values.alt_text);
  form.append('focus', values.focus);
  return form;
};

const uploadPhoto = async (path: string, values: PublicSitePhotoValues): Promise<PublicSitePhoto> => {
  const response = await api.put<PublicSitePhoto>(path, photoForm(values), {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
};

/** Keeps a photo for a page's text to name. The website shows it once a saved text does. */
export const addTextPhoto = async (file: File): Promise<string> => {
  const form = new FormData();
  form.append('file', file);
  const response = await api.post<{ id: string }>('/text-photos', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data.id;
};

export const textPhotoUrl = (photoId: string): string => `${BASE}/photo-images/${encodeURIComponent(photoId)}`;

/** Where a settings screen shows a photo from, whether or not the website is showing it. */
export const photoImageUrl = (photo: PublicSitePhoto): string =>
  `${BASE}/photo-images/${photo.id}?v=${encodeURIComponent(photo.version)}`;

export const listPublicSitePhotos = async (): Promise<PublicSitePhotos> => {
  const response = await api.get<{ photos: PublicSitePhotos }>('/photos');
  return response.data.photos;
};

export const savePublicSitePhoto = (
  slot: PublicSitePhotoSlot,
  values: PublicSitePhotoValues
): Promise<PublicSitePhoto> => uploadPhoto(`/photos/${slot}`, values);

export const deletePublicSitePhoto = async (slot: PublicSitePhotoSlot): Promise<void> => {
  await api.delete(`/photos/${slot}`);
};

export const savePublicSitePostPhoto = (postId: string, values: PublicSitePhotoValues): Promise<PublicSitePhoto> =>
  uploadPhoto(`/posts/${postId}/photo`, values);

export const deletePublicSitePostPhoto = async (postId: string): Promise<void> => {
  await api.delete(`/posts/${postId}/photo`);
};

// ============================================================================
// News posts
// ============================================================================

/** The most posts one request returns; the list screen pages by this. */
export const POSTS_PAGE_SIZE = 50;

export const listPublicSitePosts = async (skip = 0): Promise<PublicSitePostList> => {
  const response = await api.get<PublicSitePostList>('/posts', { params: { skip, limit: POSTS_PAGE_SIZE } });
  return response.data;
};

export const createPublicSitePost = async (values: PublicSitePostValues): Promise<PublicSitePost> => {
  const response = await api.post<PublicSitePost>('/posts', values);
  return response.data;
};

export const updatePublicSitePost = async (
  postId: string,
  values: Partial<PublicSitePostValues>
): Promise<PublicSitePost> => {
  const response = await api.patch<PublicSitePost>(`/posts/${postId}`, values);
  return response.data;
};

export const deletePublicSitePost = async (postId: string): Promise<void> => {
  await api.delete(`/posts/${postId}`);
};
