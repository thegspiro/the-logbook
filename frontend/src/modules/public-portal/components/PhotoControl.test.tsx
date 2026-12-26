import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError, renderWithRouter } from '../../../test/utils';
import type { PublicSitePhoto } from '../types/publicSite';

vi.mock('../services/publicSiteApi', () => ({
  photoImageUrl: (photo: { id: string; version: string }) => `/photo/${photo.id}?v=${photo.version}`,
}));

const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: mockToast }));

import { PhotoControl } from './PhotoControl';

const current: PublicSitePhoto = {
  id: 'photo-1',
  alt_text: 'Our station',
  focus: 'top',
  width: 1600,
  height: 900,
  version: 'v1',
};

const save = vi.fn();
const remove = vi.fn();
const onChange = vi.fn();
const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();

const renderControl = (photo: PublicSitePhoto | null) =>
  renderWithRouter(
    <PhotoControl id="main" place="Home page" photo={photo} save={save} remove={remove} onChange={onChange} />
  );

const photoFile = (bytes = 1) => new File([new Uint8Array(bytes)], 'station.jpg', { type: 'image/jpeg' });

describe('PhotoControl', () => {
  beforeEach(() => {
    for (const mock of [save, remove, onChange, createObjectURL, revokeObjectURL, mockToast.success, mockToast.error]) {
      mock.mockReset();
    }
    save.mockResolvedValue(current);
    remove.mockResolvedValue(undefined);
    createObjectURL.mockReturnValue('blob:chosen');
    // jsdom has neither.
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  afterEach(() => {
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  it('adds a photo with its description and the part to keep', async () => {
    const user = userEvent.setup();
    renderControl(null);
    await user.click(screen.getByRole('button', { name: 'Add photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));
    const file = photoFile();

    await user.upload(dialog.getByLabelText(/^Photo/), file);
    await user.type(dialog.getByLabelText(/^Describe the photo/), '  Our station ');
    await user.selectOptions(dialog.getByLabelText('Part to keep in view'), 'The top');
    expect(dialog.getByRole('img')).toHaveAttribute('src', 'blob:chosen');
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(save).toHaveBeenCalledWith({ file, alt_text: 'Our station', focus: 'top' });
    expect(onChange).toHaveBeenCalledWith(current);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('asks for the photo and its description before sending anything', async () => {
    const user = userEvent.setup();
    renderControl(null);
    await user.click(screen.getByRole('button', { name: 'Add photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText('Part to keep in view'), 'The top');

    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(dialog.getAllByText(/Choose a photo/).length).toBeGreaterThan(0);
    expect(dialog.getByLabelText(/^Describe the photo/)).toHaveAttribute('aria-invalid', 'true');
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses a file over the limit before it is sent', async () => {
    const user = userEvent.setup();
    renderControl(null);
    await user.click(screen.getByRole('button', { name: 'Add photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));

    await user.upload(dialog.getByLabelText(/^Photo/), photoFile(15 * 1024 * 1024 + 1));

    expect(dialog.getAllByText(/Photos must be 15 MB or smaller/).length).toBeGreaterThan(0);
    expect(dialog.queryByRole('img')).not.toBeInTheDocument();
  });

  it('does not describe the old photo with the words for one it refused', async () => {
    const user = userEvent.setup();
    renderControl(current);
    await user.click(screen.getByRole('button', { name: 'Change photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));
    const picker = dialog.getByLabelText(/^Replace it with another photo/);
    await user.upload(picker, photoFile(15 * 1024 * 1024 + 1));
    const description = dialog.getByLabelText(/^Describe the photo/);
    await user.clear(description);
    await user.type(description, 'Engine 81');
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(save).not.toHaveBeenCalled();
    expect(dialog.getAllByText(/Photos must be 15 MB or smaller/).length).toBeGreaterThan(0);

    const smaller = photoFile();
    await user.upload(picker, smaller);
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));
    expect(save).toHaveBeenCalledWith({ file: smaller, alt_text: 'Engine 81', focus: 'top' });
  });

  it('changes the description without the file again', async () => {
    const user = userEvent.setup();
    renderControl(current);
    await user.click(screen.getByRole('button', { name: 'Change photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Save photo' })).toBeDisabled();

    const description = dialog.getByLabelText(/^Describe the photo/);
    await user.clear(description);
    await user.type(description, 'Engine 81');
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(save).toHaveBeenCalledWith({ file: null, alt_text: 'Engine 81', focus: 'top' });
  });

  it('keeps the dialog and what was typed when the server refuses', async () => {
    const user = userEvent.setup();
    save.mockRejectedValue(createMockApiError('That file could not be read as a photo', 400));
    renderControl(current);
    await user.click(screen.getByRole('button', { name: 'Change photo for Home page' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText(/^Describe the photo/), '!');
    await user.click(dialog.getByRole('button', { name: 'Save photo' }));

    expect(await dialog.findByText('That file could not be read as a photo')).toBeInTheDocument();
    expect(dialog.getByLabelText(/^Describe the photo/)).toHaveValue('Our station!');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('asks before it takes a photo off', async () => {
    const user = userEvent.setup();
    renderControl(current);
    await user.click(screen.getByRole('button', { name: 'Remove photo for Home page' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(remove).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Remove photo for Home page' }));
    await user.click(await screen.findByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });
});
