/**
 * Public Website API Service
 *
 * The settings of the website this installation publishes for the
 * department's community.
 */

import { createApiClient } from '../../../utils/createApiClient';
import type {
  PublicSitePost,
  PublicSitePostList,
  PublicSitePostValues,
  PublicSiteSettings,
  PublicSiteSettingsUpdate,
} from '../types/publicSite';

const api = createApiClient('/api/v1/public-site');

export const getPublicSiteSettings = async (): Promise<PublicSiteSettings> => {
  const response = await api.get<PublicSiteSettings>('/settings');
  return response.data;
};

export const updatePublicSiteSettings = async (values: PublicSiteSettingsUpdate): Promise<PublicSiteSettings> => {
  const response = await api.put<PublicSiteSettings>('/settings', values);
  return response.data;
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
