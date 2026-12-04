/**
 * Link shortener API service.
 *
 * Module client from `createApiClient`: cookies, CSRF header and the shared
 * 401 refresh, and no response cache, so a click count is never a stale one.
 */

import { createApiClient } from '../../../utils/createApiClient';
import { asArray } from '../../../utils/asArray';
import { fetchFile, type DownloadedFile } from '../../../utils/fileDownload';
import type { ShortLink, ShortLinkCreate, ShortLinkList, ShortLinkStats, ShortLinkUpdate } from '../types';

const api = createApiClient();

/** The most the list endpoint returns in one request. */
export const LIST_LIMIT = 500;

export const linksService = {
  async list(search?: string): Promise<ShortLinkList> {
    const response = await api.get<ShortLinkList>('/links', {
      params: { search: search || undefined, limit: LIST_LIMIT },
    });
    return { items: asArray(response.data.items), total: response.data.total ?? 0 };
  },

  async get(linkId: string): Promise<ShortLink> {
    const response = await api.get<ShortLink>(`/links/${linkId}`);
    return response.data;
  },

  async create(data: ShortLinkCreate): Promise<ShortLink> {
    const response = await api.post<ShortLink>('/links', data);
    return response.data;
  },

  async update(linkId: string, data: ShortLinkUpdate): Promise<ShortLink> {
    const response = await api.patch<ShortLink>(`/links/${linkId}`, data);
    return response.data;
  },

  async remove(linkId: string): Promise<void> {
    await api.delete(`/links/${linkId}`);
  },

  async stats(linkId: string, days: number): Promise<ShortLinkStats> {
    const response = await api.get<ShortLinkStats>(`/links/${linkId}/stats`, { params: { days } });
    return response.data;
  },

  exportClicks(link: ShortLink): Promise<DownloadedFile> {
    return fetchFile(api, `/links/${link.id}/clicks/export`, `clicks-${link.code}.csv`);
  },
};
