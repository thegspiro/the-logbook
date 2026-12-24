import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ShortLink } from '../types';

const mockCreate = vi.fn();
const mockUpdate = vi.fn();

vi.mock('../services/api', () => ({
  linksService: {
    create: (...args: unknown[]) => mockCreate(...args) as unknown,
    update: (...args: unknown[]) => mockUpdate(...args) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import ShortLinkFormModal from './ShortLinkFormModal';

const link = (overrides: Partial<ShortLink> = {}): ShortLink => ({
  id: 'l1',
  code: 'open-house',
  short_path: '/go/open-house',
  destination_url: 'https://example.org/open-house',
  title: 'Open house flyer',
  is_active: true,
  expires_at: '2030-06-01T16:00:00Z',
  is_live: true,
  click_count: 12,
  last_clicked_at: null,
  created_by: 'u1',
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-10-01T12:00:00Z',
  ...overrides,
});

const validationError = (field: string, msg: string) =>
  Object.assign(new Error('Request failed'), {
    response: { status: 422, data: { detail: [{ loc: ['body', field], msg }] } },
  });

const refusal = (detail: string) =>
  Object.assign(new Error('Request failed'), { response: { status: 400, data: { detail } } });

describe('ShortLinkFormModal', () => {
  const onSaved = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    mockCreate.mockReset();
    mockUpdate.mockReset();
    onSaved.mockReset();
    onClose.mockReset();
    mockCreate.mockResolvedValue(link());
    mockUpdate.mockResolvedValue(link());
  });

  describe('creating', () => {
    it('leaves blank optional fields out of the request', async () => {
      renderWithRouter(<ShortLinkFormModal link={null} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Goes to/), 'https://example.org/open-house');
      await user.click(screen.getByRole('button', { name: 'Create link' }));

      await vi.waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      // Compared as JSON, which is what is sent: an undefined key is omitted.
      expect(JSON.parse(JSON.stringify(mockCreate.mock.calls[0]?.[0]))).toEqual({
        destination_url: 'https://example.org/open-house',
      });
      expect(onSaved).toHaveBeenCalledWith(link());
    });

    it('sends a chosen short name in lowercase, with the label', async () => {
      renderWithRouter(<ShortLinkFormModal link={null} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Goes to/), 'https://example.org/open-house');
      await user.type(screen.getByLabelText(/Label/), 'Open house flyer');
      await user.type(screen.getByLabelText(/Short name/), 'Open-House');
      await user.click(screen.getByRole('button', { name: 'Create link' }));

      await vi.waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
      expect(JSON.parse(JSON.stringify(mockCreate.mock.calls[0]?.[0]))).toEqual({
        destination_url: 'https://example.org/open-house',
        title: 'Open house flyer',
        code: 'open-house',
      });
    });

    it('does not create a link while a field is refused, and says which', async () => {
      renderWithRouter(<ShortLinkFormModal link={null} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Goes to/), 'javascript:alert(1)');
      await user.type(screen.getByLabelText(/Short name/), 'ab');
      await user.click(screen.getByRole('button', { name: 'Create link' }));

      expect(await screen.findByText('The address must start with http:// or https://')).toBeInTheDocument();
      expect(screen.getByText('Use at least 3 characters.')).toBeInTheDocument();
      expect(mockCreate).not.toHaveBeenCalled();
      expect(screen.getByLabelText(/Goes to/)).toHaveFocus();
    });

    it('puts a taken short name on its own field', async () => {
      mockCreate.mockRejectedValue(refusal('That short name is already in use'));
      renderWithRouter(<ShortLinkFormModal link={null} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Goes to/), 'https://example.org/open-house');
      await user.type(screen.getByLabelText(/Short name/), 'open-house');
      await user.click(screen.getByRole('button', { name: 'Create link' }));

      expect(await screen.findByText('That short name is already in use. Choose another.')).toBeInTheDocument();
      expect(screen.getByLabelText(/Short name/)).toHaveFocus();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  describe('editing', () => {
    it('shows the short link and offers no way to rename it', () => {
      renderWithRouter(<ShortLinkFormModal link={link()} onClose={onClose} onSaved={onSaved} />);

      expect(screen.getByText(`${window.location.origin}/go/open-house`)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Short name/)).not.toBeInTheDocument();
    });

    it('sends an explicit null for a cleared label and a cleared expiry', async () => {
      renderWithRouter(<ShortLinkFormModal link={link()} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText(/Label/));
      await user.clear(screen.getByLabelText(/Expires/));
      await user.click(screen.getByRole('checkbox', { name: /Link is on/ }));
      await user.click(screen.getByRole('button', { name: 'Save link' }));

      await vi.waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
      expect(mockUpdate).toHaveBeenCalledWith('l1', {
        destination_url: 'https://example.org/open-house',
        title: null,
        expires_at: null,
        is_active: false,
      });
      expect(onSaved).toHaveBeenCalledWith(link());
    });

    it('saves the rest and keeps the stored value of a field it refuses', async () => {
      renderWithRouter(<ShortLinkFormModal link={link()} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText(/Goes to/));
      await user.type(screen.getByLabelText(/Goes to/), 'not an address');
      await user.clear(screen.getByLabelText(/Label/));
      await user.type(screen.getByLabelText(/Label/), 'Spring flyer');
      await user.click(screen.getByRole('button', { name: 'Save link' }));

      await vi.waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
      const sent = mockUpdate.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(sent).not.toHaveProperty('destination_url');
      expect(sent.title).toBe('Spring flyer');
      expect(await screen.findByRole('status')).toHaveTextContent('Saved, except the field flagged below');
      expect(screen.getByText('An address cannot contain spaces.')).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });

    it('resends without a field the server refuses', async () => {
      mockUpdate.mockRejectedValueOnce(
        validationError('destination_url', 'String should have at most 2048 characters')
      );
      renderWithRouter(<ShortLinkFormModal link={link()} onClose={onClose} onSaved={onSaved} />);
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Save link' }));

      await vi.waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
      expect(mockUpdate.mock.calls[0]?.[1]).toHaveProperty('destination_url');
      expect(mockUpdate.mock.calls[1]?.[1]).not.toHaveProperty('destination_url');
      expect(await screen.findByText('String should have at most 2048 characters.')).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  it('hands back what a partial save stored when the dialog is cancelled', async () => {
    const stored = link({ title: 'New label' });
    mockUpdate.mockRejectedValueOnce(validationError('destination_url', 'Not allowed')).mockResolvedValue(stored);
    renderWithRouter(<ShortLinkFormModal link={link()} onClose={onClose} onSaved={onSaved} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Save link' }));
    await screen.findByText(/Saved, except the field flagged below/);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onSaved).toHaveBeenCalledWith(stored);
  });
});
