import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ShortLink } from '../types';

const mockList = vi.fn();
const mockRemove = vi.fn();
const mockCopy = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../services/api', () => ({
  linksService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    remove: (...args: unknown[]) => mockRemove(...args) as unknown,
  },
}));
vi.mock('../../../utils/clipboard', () => ({
  copyToClipboard: (...args: unknown[]) => mockCopy(...args) as unknown,
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as unknown }),
}));
// Drawn on a canvas, which jsdom does not implement.
vi.mock('qrcode.react', () => ({
  QRCodeCanvas: ({ value }: { value: string }) => <canvas data-testid="qr" data-value={value} />,
}));

import LinksPage from './LinksPage';

const link = (overrides: Partial<ShortLink> = {}): ShortLink => ({
  id: 'l1',
  code: 'open-house',
  short_path: '/go/open-house',
  destination_url: 'https://example.org/open-house',
  title: 'Open house flyer',
  is_active: true,
  expires_at: null,
  is_live: true,
  click_count: 148,
  last_clicked_at: null,
  created_by: 'u1',
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-10-01T12:00:00Z',
  ...overrides,
});

describe('LinksPage', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockRemove.mockReset();
    mockCopy.mockReset();
    mockCheckPermission.mockReset();
    mockList.mockResolvedValue({ items: [link()], total: 1 });
    mockRemove.mockResolvedValue(undefined);
    mockCopy.mockResolvedValue(undefined);
    mockCheckPermission.mockReturnValue(true);
  });

  it('lists each link with its address, destination, state and clicks', async () => {
    mockList.mockResolvedValue({
      items: [
        link(),
        link({ id: 'l2', code: 'k7m2xq', short_path: '/go/k7m2xq', title: null, is_active: false, is_live: false }),
        link({ id: 'l3', code: 'gala', short_path: '/go/gala', title: 'Gala', is_live: false, click_count: 1 }),
      ],
      total: 3,
    });
    renderWithRouter(<LinksPage />);

    const rows = within(await screen.findByRole('list', { name: 'Short links' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    const [first, second, third] = rows as [HTMLElement, HTMLElement, HTMLElement];
    expect(first).toHaveTextContent('Open house flyer');
    expect(first).toHaveTextContent(`${window.location.origin}/go/open-house`);
    expect(first).toHaveTextContent('Goes to https://example.org/open-house');
    expect(first).toHaveTextContent('148 clicks');
    expect(within(first).getByText('On')).toBeInTheDocument();
    // An unlabelled link is named by its address.
    expect(within(second).getByRole('link', { name: '/go/k7m2xq' })).toHaveAttribute('href', '/links/l2');
    expect(within(second).getByText('Off')).toBeInTheDocument();
    expect(within(third).getByText('Expired')).toBeInTheDocument();
    expect(third).toHaveTextContent('1 click');
  });

  it('copies the full short address', async () => {
    renderWithRouter(<LinksPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Copy short link for Open house flyer' }));

    expect(mockCopy).toHaveBeenCalledWith(`${window.location.origin}/go/open-house`);
  });

  it('shows the QR code for the short address', async () => {
    renderWithRouter(<LinksPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'QR code for Open house flyer' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('qr')).toHaveAttribute('data-value', `${window.location.origin}/go/open-house`);
  });

  it('offers a member who can only read no way to change a link', async () => {
    mockCheckPermission.mockImplementation((permission: string) => permission === 'links.view');
    renderWithRouter(<LinksPage />);

    expect(await screen.findByRole('link', { name: 'Clicks for Open house flyer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Open house flyer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Open house flyer' })).not.toBeInTheDocument();
  });

  it('deletes only after the consequence is confirmed', async () => {
    renderWithRouter(<LinksPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete Open house flyer' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('its click history is deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Keep link' }));
    expect(mockRemove).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Open house flyer' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete link' }));

    await vi.waitFor(() => expect(mockRemove).toHaveBeenCalledWith('l1'));
    // The list is read again rather than edited in place.
    await vi.waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it('searches on the server', async () => {
    renderWithRouter(<LinksPage />);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Search links'), 'gala');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await vi.waitFor(() => expect(mockList).toHaveBeenLastCalledWith('gala'));
  });

  it('says so when no link matches a search', async () => {
    renderWithRouter(<LinksPage />);
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Short links' });
    mockList.mockResolvedValue({ items: [], total: 0 });

    await user.type(screen.getByLabelText('Search links'), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('No links match')).toBeInTheDocument();
  });

  it('reports a failed load', async () => {
    mockList.mockRejectedValue(new Error('offline'));
    renderWithRouter(<LinksPage />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
