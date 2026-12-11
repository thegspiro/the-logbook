import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError } from '../../../test/utils';

const mockOpenPreview = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/publicSitePreview', () => ({
  openPreview: (...args: unknown[]) => mockOpenPreview(...args) as unknown,
}));

vi.mock('react-hot-toast', () => ({
  default: { error: (...args: unknown[]) => mockToastError(...args) as unknown },
}));

import { PreviewButton } from './PreviewButton';

const URL = '/api/v1/public-site/preview/';

describe('PreviewButton', () => {
  beforeEach(() => {
    mockOpenPreview.mockReset();
    mockOpenPreview.mockResolvedValue(true);
    mockToastError.mockReset();
  });

  it('opens its address and says nothing when the tab opens', async () => {
    const user = userEvent.setup();
    render(<PreviewButton url={URL} label="Preview website" />);

    await user.click(screen.getByRole('button', { name: 'Preview website, opens in a new tab' }));

    expect(mockOpenPreview).toHaveBeenCalledWith(URL);
    await waitFor(() => expect(screen.getByRole('button')).toBeEnabled());
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('names what it previews where several share a label', () => {
    render(<PreviewButton url={URL} label="Preview" subject="Santa visit" />);

    expect(screen.getByRole('button', { name: 'Preview: Santa visit, opens in a new tab' })).toBeInTheDocument();
  });

  it('says so when the browser blocks the tab', async () => {
    mockOpenPreview.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<PreviewButton url={URL} label="Preview website" />);

    await user.click(screen.getByRole('button'));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'Your browser blocked the new tab. Allow pop-ups for this address and try again.'
      )
    );
  });

  it('says why when the preview cannot be opened, and can be tried again', async () => {
    mockOpenPreview.mockRejectedValue(createMockApiError('Insufficient permissions', 403));
    const user = userEvent.setup();
    render(<PreviewButton url={URL} label="Preview website" />);

    await user.click(screen.getByRole('button'));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Insufficient permissions'));
    expect(screen.getByRole('button')).toBeEnabled();
  });

  it('cannot be pressed while the screen is busy', () => {
    render(<PreviewButton url={URL} label="Preview website" disabled />);

    expect(screen.getByRole('button')).toBeDisabled();
  });
});
