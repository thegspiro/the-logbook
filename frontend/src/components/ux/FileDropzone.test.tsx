/**
 * FileDropzone — app review B27 pass 6, FE2-3 and FE2-4.
 *
 * `accept` reached only the hidden input, which the browser applies in the
 * file picker and never to a drop, so a PDF dropped on a photo zone went to
 * the photo upload. A single-file zone kept every dropped file, though its
 * consumers take the first. And the input's value was never cleared, so the
 * same file could not be chosen twice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { FileDropzone } from './FileDropzone';

const file = (name: string, type: string) => new File(['x'], name, { type });

const drop = (files: File[]) =>
  fireEvent.drop(screen.getByRole('button', { name: /drop files here/i }), { dataTransfer: { files } });

describe('FileDropzone', () => {
  const onFilesSelected = vi.fn();
  beforeEach(() => {
    onFilesSelected.mockReset();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  });

  it('refuses a dropped file the zone does not accept', () => {
    render(<FileDropzone onFilesSelected={onFilesSelected} accept="image/*" />);

    drop([file('minutes.pdf', 'application/pdf')]);

    expect(onFilesSelected).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('minutes.pdf is not a file type this accepts');
  });

  it('accepts a dropped file matching a type or an extension', () => {
    render(<FileDropzone onFilesSelected={onFilesSelected} accept="image/*,.csv" />);

    drop([file('roster.csv', '')]);

    expect(onFilesSelected).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'roster.csv' })]);
  });

  it('keeps one file in a single-file zone, and says so', () => {
    render(<FileDropzone onFilesSelected={onFilesSelected} accept="image/*" />);

    drop([file('a.png', 'image/png'), file('b.png', 'image/png'), file('c.png', 'image/png')]);

    expect(onFilesSelected).toHaveBeenLastCalledWith([expect.objectContaining({ name: 'a.png' })]);
    expect(screen.getByRole('alert')).toHaveTextContent('Only one file can be added here');
  });

  it('clears the picker so the same file can be chosen again', () => {
    render(<FileDropzone onFilesSelected={onFilesSelected} />);
    const input = screen.getByTestId('file-dropzone-input');
    // jsdom reports an empty value for a file input whatever happens, so the
    // value a browser would hold after a pick is modelled here.
    let picked = 'C:\\fakepath\\photo.png';
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => picked,
      set: (next: string) => {
        picked = next;
      },
    });

    fireEvent.change(input, { target: { files: [file('photo.png', 'image/png')] } });

    expect(onFilesSelected).toHaveBeenCalledTimes(1);
    expect(picked).toBe('');
  });
});

/**
 * App review B27 pass 7 (FE2-21). The remove button had no `type`, so inside a
 * form (the suggestion form, a waiver's attachment field) removing a file
 * submitted the form. Preview URLs were revoked only on remove, so replacing
 * the file in a single-file zone, or leaving the page, kept every earlier
 * image in memory for the life of the tab.
 */
describe('FileDropzone inside a form, and its previews', () => {
  const onFilesSelected = vi.fn();
  let revoke: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    onFilesSelected.mockReset();
    let next = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:preview-${(next += 1)}`);
    revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  it('removing a file does not submit the form around it', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <FileDropzone onFilesSelected={onFilesSelected} />
      </form>
    );
    drop([file('photo.png', 'image/png')]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove photo.png' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(onFilesSelected).toHaveBeenLastCalledWith([]);
  });

  it('frees the preview of a file a single-file zone replaces', () => {
    render(<FileDropzone onFilesSelected={onFilesSelected} accept="image/*" />);
    drop([file('first.png', 'image/png')]);

    drop([file('second.png', 'image/png')]);

    expect(revoke).toHaveBeenCalledWith('blob:preview-1');
    expect(revoke).not.toHaveBeenCalledWith('blob:preview-2');
  });

  it('frees every preview when it unmounts', () => {
    const { unmount } = render(<FileDropzone onFilesSelected={onFilesSelected} multiple />);
    drop([file('a.png', 'image/png'), file('b.png', 'image/png')]);

    unmount();

    expect(revoke).toHaveBeenCalledWith('blob:preview-1');
    expect(revoke).toHaveBeenCalledWith('blob:preview-2');
  });
});
