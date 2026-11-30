import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError, renderWithRouter } from '../../../test/utils';
import type { PublicSitePost } from '../types/publicSite';

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockSettings = vi.fn();

vi.mock('../services/publicSiteApi', () => ({
  listPublicSitePosts: (...args: unknown[]) => mockList(...args) as unknown,
  createPublicSitePost: (...args: unknown[]) => mockCreate(...args) as unknown,
  updatePublicSitePost: (...args: unknown[]) => mockUpdate(...args) as unknown,
  deletePublicSitePost: (...args: unknown[]) => mockDelete(...args) as unknown,
  getPublicSiteSettings: (...args: unknown[]) => mockSettings(...args) as unknown,
}));

import PublicWebsiteNewsPage from './PublicWebsiteNewsPage';

const published: PublicSitePost = {
  id: 'post-2',
  title: 'Smoke alarm giveaway',
  slug: 'smoke-alarm-giveaway',
  body: 'Free smoke alarms for residents.',
  status: 'published',
  published_at: '2026-11-20T15:00:00Z',
  created_at: '2026-11-19T12:00:00Z',
  updated_at: '2026-11-20T15:00:00Z',
};

const draft: PublicSitePost = {
  id: 'post-1',
  title: 'Winter driving reminders',
  slug: 'winter-driving-reminders',
  body: 'Slow down.',
  status: 'draft',
  published_at: null,
  created_at: '2026-09-28T12:00:00Z',
  updated_at: '2026-09-28T12:00:00Z',
};

const listOf = (posts: PublicSitePost[], total = posts.length) => ({ posts, total, skip: 0, limit: 50 });

// The empty state repeats the header's "New post", so there can be two.
const renderPage = async () => {
  renderWithRouter(<PublicWebsiteNewsPage />);
  await screen.findAllByRole('button', { name: 'New post' });
};

const card = (title: string) => {
  const item = screen
    .getAllByRole('listitem')
    .find((candidate) => within(candidate).queryByRole('heading', { name: title }) !== null);
  if (!item) throw new Error(`no card for ${title}`);
  return within(item);
};

describe('PublicWebsiteNewsPage', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue(listOf([published, draft]));
    mockSettings.mockReset();
    mockSettings.mockResolvedValue({ enabled: true, show_news: true });
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(draft);
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue(published);
    mockDelete.mockReset();
    mockDelete.mockResolvedValue(undefined);
  });

  it('lists each post with its state and its address', async () => {
    await renderPage();

    expect(card('Smoke alarm giveaway').getByText(/^Published /)).toBeInTheDocument();
    expect(card('Smoke alarm giveaway').getByText('Address: /news/smoke-alarm-giveaway')).toBeInTheDocument();
    expect(card('Winter driving reminders').getByText('Draft')).toBeInTheDocument();
    expect(screen.queryByText(/No post is on the website right now/)).not.toBeInTheDocument();
  });

  it('says so when nothing is on the website because the News page is off', async () => {
    mockSettings.mockResolvedValue({ enabled: true, show_news: false });
    await renderPage();

    expect(screen.getByText(/No post is on the website right now/)).toBeInTheDocument();
  });

  it('offers to write the first post when there are none', async () => {
    mockList.mockResolvedValue(listOf([]));
    await renderPage();

    expect(screen.getByText('No posts yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'New post' })).toHaveLength(2);
  });

  it('writes a new post as a draft unless it is set to published', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Title/), '  Open house ');
    await user.type(within(dialog).getByLabelText(/^Text/), 'Come along.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({ title: 'Open house', body: 'Come along.', status: 'draft' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('flags a missing title and text on their fields and saves nothing', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'Published');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText('Give the post a title')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Title/)).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText(/^Text/)).toHaveAttribute('aria-invalid', 'true');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('sends every field when a post is edited, and shows its fixed address', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(card('Winter driving reminders').getByRole('button', { name: /^Edit/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/stays at \/news\/winter-driving-reminders/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'Published');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('post-1', {
        title: 'Winter driving reminders',
        body: 'Slow down.',
        status: 'published',
      })
    );
  });

  it('keeps the editor open with what was typed when a save is refused', async () => {
    mockCreate.mockRejectedValue(createMockApiError('The server is unavailable', 503));
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Title/), 'Open house');
    await user.type(within(dialog).getByLabelText(/^Text/), 'Come along.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText('The server is unavailable')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Title/)).toHaveValue('Open house');
  });

  it('publishes a draft and takes a published post back, one field each', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(card('Winter driving reminders').getByRole('button', { name: /^Publish/ }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('post-1', { status: 'published' }));

    await user.click(card('Smoke alarm giveaway').getByRole('button', { name: /^Take back to draft/ }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('post-2', { status: 'draft' }));
  });

  it('asks before deleting, and deletes nothing when the answer is keep it', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(card('Smoke alarm giveaway').getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete this post?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));

    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('deletes once the question is answered', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(card('Smoke alarm giveaway').getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete post' }));

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('post-2'));
  });

  it('says how many posts are not shown when there are more than one page holds', async () => {
    mockList.mockResolvedValue(listOf([published, draft], 73));
    await renderPage();

    expect(screen.getByText('Showing the newest 2 of 73 posts.')).toBeInTheDocument();
  });

  it('says so when the posts cannot be loaded', async () => {
    mockList.mockRejectedValue(createMockApiError('No access', 403));
    renderWithRouter(<PublicWebsiteNewsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('No access');
    expect(screen.queryByRole('button', { name: 'New post' })).not.toBeInTheDocument();
  });
});
