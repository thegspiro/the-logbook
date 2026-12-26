import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError, renderWithRouter } from '../../../test/utils';
import type { PublicSitePost } from '../types/publicSite';

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockSettings = vi.fn();
const mockSavePhoto = vi.fn();

vi.mock('../services/publicSiteApi', () => ({
  listPublicSitePosts: (...args: unknown[]) => mockList(...args) as unknown,
  createPublicSitePost: (...args: unknown[]) => mockCreate(...args) as unknown,
  updatePublicSitePost: (...args: unknown[]) => mockUpdate(...args) as unknown,
  deletePublicSitePost: (...args: unknown[]) => mockDelete(...args) as unknown,
  savePublicSitePostPhoto: (...args: unknown[]) => mockSavePhoto(...args) as unknown,
  deletePublicSitePostPhoto: vi.fn(),
  photoImageUrl: (photo: { id: string }) => `/photo/${photo.id}`,
  getPublicSiteSettings: (...args: unknown[]) => mockSettings(...args) as unknown,
}));

const mockOpenPreview = vi.fn();

vi.mock('../services/publicSitePreview', () => ({
  WEBSITE_PREVIEW_URL: '/api/v1/public-site/preview/',
  postPreviewUrl: (postId: string) => `/api/v1/public-site/post-preview/${postId}`,
  openPreview: (...args: unknown[]) => mockOpenPreview(...args) as unknown,
}));

const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: mockToast }));

import PublicWebsiteNewsPage from './PublicWebsiteNewsPage';

const published: PublicSitePost = {
  id: 'post-2',
  title: 'Smoke alarm giveaway',
  slug: 'smoke-alarm-giveaway',
  body: 'Free smoke alarms for residents.',
  status: 'published',
  published_at: '2026-11-20T15:00:00Z',
  scheduled: false,
  photo: null,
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
  scheduled: false,
  photo: null,
  created_at: '2026-09-28T12:00:00Z',
  updated_at: '2026-09-28T12:00:00Z',
};

const waiting: PublicSitePost = {
  id: 'post-3',
  title: 'Santa visit',
  slug: 'santa-visit',
  body: 'He is coming on the engine.',
  status: 'published',
  published_at: '2099-12-20T15:00:00Z',
  scheduled: true,
  photo: null,
  created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z',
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
    mockToast.success.mockReset();
    mockToast.error.mockReset();
    mockList.mockReset();
    mockList.mockResolvedValue(listOf([published, draft]));
    mockSettings.mockReset();
    mockSettings.mockResolvedValue({ enabled: true, show_news: true });
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(draft);
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue(published);
    mockDelete.mockReset();
    mockOpenPreview.mockReset();
    mockOpenPreview.mockResolvedValue(true);
    mockDelete.mockResolvedValue(undefined);
  });

  it('adds a photo to one post and shows it there', async () => {
    const user = userEvent.setup();
    mockSavePhoto.mockReset();
    mockSavePhoto.mockResolvedValue({
      id: 'photo-1',
      alt_text: 'Santa on the engine',
      focus: 'center',
      width: 1600,
      height: 900,
      version: 'abc',
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    await renderPage();

    await user.click(card('Winter driving reminders').getByRole('button', { name: /^Add photo/ }));
    const dialog = within(await screen.findByRole('dialog'));
    const file = new File(['x'], 'santa.jpg', { type: 'image/jpeg' });
    await user.upload(dialog.getByLabelText(/^Photo/), file);
    await user.type(dialog.getByLabelText(/^Describe the photo/), 'Santa on the engine');
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(mockSavePhoto).toHaveBeenCalledWith('post-1', { file, alt_text: 'Santa on the engine', focus: 'center' });
    expect(await card('Winter driving reminders').findByRole('img', { name: 'Santa on the engine' })).toHaveAttribute(
      'src',
      '/photo/photo-1'
    );
    expect(card('Smoke alarm giveaway').queryByRole('img')).not.toBeInTheDocument();
  });

  it('lists each post with its state and its address', async () => {
    await renderPage();

    expect(card('Smoke alarm giveaway').getByText(/^Published /)).toBeInTheDocument();
    expect(card('Smoke alarm giveaway').getByText('Address: /news/smoke-alarm-giveaway')).toBeInTheDocument();
    expect(card('Winter driving reminders').getByText('Draft')).toBeInTheDocument();
    expect(screen.queryByText(/No post is on the website right now/)).not.toBeInTheDocument();
  });

  it('announces that it is loading', () => {
    mockList.mockReturnValue(new Promise(() => {}));
    renderWithRouter(<PublicWebsiteNewsPage />);
    // The marker is what makes RouteAnnouncer wait for the page to load.
    expect(screen.getByRole('status', { name: 'Loading the news posts' })).toHaveAttribute('data-loading-indicator');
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
        publish_at: null,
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

  describe('a time to appear', () => {
    it('sends a time still to come with a new published post', async () => {
      const user = userEvent.setup();
      await renderPage();

      await user.click(screen.getByRole('button', { name: 'New post' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByLabelText(/^Appears on the website/)).not.toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/^Title/), 'Santa visit');
      await user.type(within(dialog).getByLabelText(/^Text/), 'He is coming.');
      await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'Published');
      fireEvent.change(within(dialog).getByLabelText(/^Appears on the website/), {
        target: { value: '2099-12-20T10:00' },
      });
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      const payload = mockCreate.mock.calls[0]?.[0] as { status: string; publish_at: string };
      expect(payload.status).toBe('published');
      expect(payload.publish_at).toMatch(/^2099-12-2\dT\d\d:00:00\.000Z$/);
    });

    it('sends null, which publishes now, when the time is left empty', async () => {
      const user = userEvent.setup();
      await renderPage();

      await user.click(screen.getByRole('button', { name: 'New post' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Title/), 'Open house');
      await user.type(within(dialog).getByLabelText(/^Text/), 'Come along.');
      await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'Published');
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(mockCreate).toHaveBeenCalledWith({
          title: 'Open house',
          body: 'Come along.',
          status: 'published',
          publish_at: null,
        })
      );
    });

    it('flags a time already past and saves nothing', async () => {
      const user = userEvent.setup();
      await renderPage();

      await user.click(screen.getByRole('button', { name: 'New post' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Title/), 'Open house');
      await user.type(within(dialog).getByLabelText(/^Text/), 'Come along.');
      await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'Published');
      const when = within(dialog).getByLabelText(/^Appears on the website/);
      fireEvent.change(when, { target: { value: '2001-01-01T10:00' } });
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(when).toHaveAccessibleDescription(/Choose a time that is still to come/));
      expect(when).toHaveAttribute('aria-invalid', 'true');
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it('is not offered for a post that has already been on the website', async () => {
      const user = userEvent.setup();
      await renderPage();

      await user.click(card('Smoke alarm giveaway').getByRole('button', { name: /^Edit/ }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByLabelText(/^Status/)).toHaveValue('published');
      expect(within(dialog).queryByLabelText(/^Appears on the website/)).not.toBeInTheDocument();
    });

    describe('a post still waiting', () => {
      beforeEach(() => {
        mockList.mockReset();
        mockList.mockResolvedValue(listOf([waiting, draft]));
      });

      it('says when it will appear and that it is not on the website yet', async () => {
        await renderPage();
        expect(
          card('Santa visit').getByText(/^Scheduled for .*2099.*Not on the website until then\.$/)
        ).toBeInTheDocument();
      });

      it('opens with its time filled in and keeps it when only the text changes', async () => {
        const user = userEvent.setup();
        await renderPage();

        await user.click(card('Santa visit').getByRole('button', { name: /^Edit/ }));
        const dialog = await screen.findByRole('dialog');
        const when = within(dialog).getByLabelText(/^Appears on the website/);
        expect((when as HTMLInputElement).value).toMatch(/^2099-12-2\dT\d\d:00$/);
        await user.type(within(dialog).getByLabelText(/^Text/), ' Bring the kids.');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
        const payload = mockUpdate.mock.calls[0]?.[1] as { publish_at: string };
        expect(new Date(payload.publish_at).toISOString()).toBe('2099-12-20T15:00:00.000Z');
      });

      it('publishes it now from the list by taking its time off', async () => {
        const user = userEvent.setup();
        await renderPage();

        await user.click(card('Santa visit').getByRole('button', { name: /^Publish now/ }));
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('post-3', { publish_at: null }));
      });

      it('takes it back to draft from the list', async () => {
        const user = userEvent.setup();
        await renderPage();

        await user.click(card('Santa visit').getByRole('button', { name: /^Take back to draft/ }));
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('post-3', { status: 'draft' }));
      });
    });
  });

  describe('a preview of one post', () => {
    it('is offered for a draft and a post still waiting, which are on no page of the website', async () => {
      mockList.mockResolvedValue(listOf([waiting, published, draft]));
      const user = userEvent.setup();
      await renderPage();

      await user.click(
        card('Winter driving reminders').getByRole('button', {
          name: 'Preview: Winter driving reminders, opens in a new tab',
        })
      );
      expect(mockOpenPreview).toHaveBeenCalledWith('/api/v1/public-site/post-preview/post-1');

      await user.click(card('Santa visit').getByRole('button', { name: 'Preview: Santa visit, opens in a new tab' }));
      expect(mockOpenPreview).toHaveBeenLastCalledWith('/api/v1/public-site/post-preview/post-3');
    });

    it('is not offered for a post already on the website, which the website preview shows', async () => {
      await renderPage();

      expect(card('Smoke alarm giveaway').queryByRole('button', { name: /^Preview/ })).not.toBeInTheDocument();
    });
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

  describe('with an older post on a second page', () => {
    const older: PublicSitePost = { ...draft, id: 'post-older', title: 'Open house recap' };

    beforeEach(() => {
      mockList.mockReset();
      // The second page repeats a post the first one showed, as it does when
      // somebody publishes between the two reads.
      mockList.mockImplementation((skip = 0) =>
        Promise.resolve(skip === 0 ? listOf([published, draft], 3) : listOf([draft, older], 3))
      );
    });

    it('loads it, and shows nothing twice', async () => {
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole('button', { name: 'Load more' }));

      expect(await screen.findByRole('heading', { name: 'Open house recap' })).toBeInTheDocument();
      expect(mockList).toHaveBeenLastCalledWith(2);
      expect(screen.getAllByRole('heading', { name: draft.title })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('keeps it on screen after a change', async () => {
      const user = userEvent.setup();
      await renderPage();
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await screen.findByRole('heading', { name: 'Open house recap' });

      await user.click(card('Open house recap').getByRole('button', { name: /^Delete/ }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Delete post' }));

      await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('post-older'));
      expect(await screen.findByRole('heading', { name: 'Open house recap' })).toBeInTheDocument();
    });
  });

  it('says so when the posts cannot be loaded', async () => {
    mockList.mockRejectedValue(createMockApiError('No access', 403));
    renderWithRouter(<PublicWebsiteNewsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('No access');
    expect(screen.queryByRole('button', { name: 'New post' })).not.toBeInTheDocument();
  });

  it('offers another try after the posts could not be loaded', async () => {
    const user = userEvent.setup();
    mockList.mockRejectedValueOnce(createMockApiError('No answer', 503));
    renderWithRouter(<PublicWebsiteNewsPage />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Address: /news/smoke-alarm-giveaway')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The re-read ran inside the save's own try, so a post that had been written
  // was reported as "Could not save the post" with the editor still open, and
  // saving again wrote it twice.
  it('closes the editor on a post that saved, even when the list cannot be read again', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Title/), 'Open house');
    await user.type(within(dialog).getByLabelText(/^Text/), 'Come along.');
    mockList.mockRejectedValue(createMockApiError('No answer', 503));

    await user.click(within(dialog).getByRole('button', { name: /^Save/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockToast.success).toHaveBeenCalledWith('Saved as a draft');
    expect(mockToast.error).toHaveBeenCalledWith(expect.stringContaining('could not be read again'));
  });

  it('does not call a delete that worked a failure', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(card('Smoke alarm giveaway').getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog');
    mockList.mockRejectedValue(createMockApiError('No answer', 503));

    await user.click(within(dialog).getByRole('button', { name: 'Delete post' }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Post deleted'));
    expect(mockToast.error).toHaveBeenCalledWith(expect.stringContaining('could not be read again'));
  });
});
