import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError, renderWithRouter } from '../../../test/utils';

const mockList = vi.fn();
const mockDelete = vi.fn();

vi.mock('../services/publicSiteApi', () => ({
  listPublicSitePhotos: (...args: unknown[]) => mockList(...args) as unknown,
  deletePublicSitePhoto: (...args: unknown[]) => mockDelete(...args) as unknown,
  savePublicSitePhoto: vi.fn(),
  photoImageUrl: (photo: { id: string }) => `/photo/${photo.id}`,
}));

import { WebsitePhotos } from './WebsitePhotos';

const join = { id: 'photo-1', alt_text: 'A drill', focus: 'center', width: 1600, height: 900, version: 'v1' };

describe('WebsitePhotos', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue({ join });
    mockDelete.mockReset();
    mockDelete.mockResolvedValue(undefined);
  });

  it('offers every place and shows the photo in the one that has it', async () => {
    renderWithRouter(<WebsitePhotos />);
    expect(screen.getByRole('status', { name: 'Loading the photos' })).toBeInTheDocument();
    const places = await screen.findAllByRole('listitem');
    expect(places.map((place) => within(place).getByRole('heading').textContent)).toEqual([
      'Home page',
      'Join us',
      'Ask us to visit',
      'Support us',
      'About',
    ]);
    expect(screen.getByRole('img', { name: 'A drill' })).toHaveAttribute('src', '/photo/photo-1');
    expect(screen.getAllByRole('button', { name: /^Add photo/ })).toHaveLength(4);
  });

  it('empties only the place whose photo was removed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WebsitePhotos />);
    await user.click(await screen.findByRole('button', { name: 'Remove photo for Join us' }));
    await user.click(await screen.findByRole('button', { name: 'Remove photo' }));

    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Add photo/ })).toHaveLength(5));
    expect(mockDelete).toHaveBeenCalledWith('join');
  });

  it('says so when the photos cannot be loaded', async () => {
    mockList.mockRejectedValue(createMockApiError('Not now', 500));
    renderWithRouter(<WebsitePhotos />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
