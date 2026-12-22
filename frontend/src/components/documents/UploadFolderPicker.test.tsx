import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetUploadFolders = vi.fn();
vi.mock('../../services/api', () => ({
  documentsService: { getUploadFolders: (...a: unknown[]) => mockGetUploadFolders(...a) as unknown },
}));

import { UploadFolderPicker } from './UploadFolderPicker';

const option = (id: string, path: string, extra = {}) => ({
  id,
  path,
  visibility: 'organization',
  is_default: false,
  ...extra,
});
const general = option('g', 'General Documents', { is_default: true });

const onChange = vi.fn();
const onUnavailable = vi.fn();
const field = {
  id: 'upload-folder',
  required: false,
  'aria-invalid': undefined,
  'aria-describedby': undefined,
};

const renderPicker = (value = '', currentFolder: { id: string; name: string } | null = null) =>
  render(
    <>
      <label htmlFor="upload-folder">Folder</label>
      <UploadFolderPicker
        field={field}
        value={value}
        onChange={onChange}
        currentFolder={currentFolder}
        onUnavailable={onUnavailable}
      />
    </>
  );

const optionTexts = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('UploadFolderPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUploadFolders.mockReset();
    mockGetUploadFolders.mockResolvedValue([
      general,
      option('a', 'SOPs / Engine'),
      option('b', 'Board', { visibility: 'leadership' }),
    ]);
  });

  it('offers every folder by its path, with the default once', async () => {
    renderPicker('a', { id: 'a', name: 'Engine' });
    await screen.findByRole('option', { name: 'SOPs / Engine (current)' });

    expect(optionTexts()).toEqual([
      'General Documents (default)',
      'SOPs / Engine (current)',
      'Board (document managers only)',
    ]);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('drops the folder on screen when it takes no uploads', async () => {
    renderPicker('history', { id: 'history', name: 'History' });
    await waitFor(() => expect(onUnavailable).toHaveBeenCalled());
  });

  it('searches a long list and keeps the chosen folder in it', async () => {
    mockGetUploadFolders.mockResolvedValue([
      general,
      ...Array.from({ length: 15 }, (_, i) => option(`f${i}`, `Folder ${String(i).padStart(2, '0')}`)),
    ]);
    const user = userEvent.setup();
    renderPicker('f3');

    await user.type(await screen.findByRole('searchbox', { name: 'Search folders' }), '12');

    expect(optionTexts()).toEqual(['General Documents (default)', 'Folder 03', 'Folder 12']);
  });

  it('says so when the folders could not be loaded, and retries', async () => {
    mockGetUploadFolders.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderPicker();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: 'SOPs / Engine' })).toBeInTheDocument();
  });
});
