import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import FilesSection from './FilesSection';
import { facilitiesService } from '@/services/facilitiesServices';

// The real provider, as the app shell mounts it: the caption dialog asks before
// discarding typed text, which needs one.
const render = (ui: ReactElement) => rtlRender(<ConfirmProvider>{ui}</ConfirmProvider>);
const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: toastError } }));
const downloadDocument = vi.hoisted(() => vi.fn());
const saveFile = vi.hoisted(() => vi.fn());
vi.mock('@/services/documentsService', () => ({ documentsService: { downloadDocument } }));
vi.mock('@/utils/fileDownload', () => ({ saveFile }));
vi.mock('@/services/facilitiesServices', () => ({
  facilitiesService: {
    getPhotos: vi.fn(),
    getFacilityDocuments: vi.fn(),
    uploadPhoto: vi.fn(),
    uploadFacilityDocument: vi.fn(),
    updatePhoto: vi.fn(),
    updateFacilityDocument: vi.fn(),
    deletePhoto: vi.fn(),
    deleteFacilityDocument: vi.fn(),
  },
}));

const photo = { id: 'p1', facilityId: 'f1', fileName: 'station.jpg', uploadedAt: '2026-01-01' };

describe('FilesSection permissions', () => {
  beforeEach(() => {
    // The service mocks are module-level, created once by the factory above,
    // so their call counters accumulate across this file. The first test
    // asserts `getFacilityDocuments` was *never* called — the only check that
    // a member without `canViewSensitive` does not request sensitive facility
    // documents — and it passed solely because it is declared first. Run the
    // file shuffled and it fails.
    vi.clearAllMocks();
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([photo]);
    vi.mocked(facilitiesService.getFacilityDocuments).mockResolvedValue([]);
  });

  it('shows baseline photos without requesting sensitive documents or mutation controls', async () => {
    render(
      <FilesSection facilityId="f1" canCreate={false} canEdit={false} canDelete={false} canViewSensitive={false} />
    );
    expect(await screen.findByText('station.jpg')).toBeInTheDocument();
    expect(facilitiesService.getFacilityDocuments).not.toHaveBeenCalled();
    expect(screen.queryByText(/Documents \(/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit station/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete station/ })).not.toBeInTheDocument();
  });

  it('shows the caption that Edit saves', async () => {
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([{ ...photo, caption: 'Front bay doors' }]);
    render(<FilesSection facilityId="f1" canCreate canEdit canDelete canViewSensitive />);

    expect(await screen.findByText('Front bay doors')).toBeInTheDocument();
  });

  it('tells an uploader without the sensitive grant that documents are not listed', async () => {
    render(<FilesSection facilityId="f1" canCreate canEdit={false} canDelete={false} canViewSensitive={false} />);

    expect(await screen.findByText(/only people with access to sensitive facility records/)).toBeInTheDocument();
  });

  it('applies create, edit, delete and sensitive-read grants independently', async () => {
    render(<FilesSection facilityId="f1" canCreate canEdit canDelete canViewSensitive />);
    expect(await screen.findByRole('button', { name: /^Upload a photo or document/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit station.jpg' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete station.jpg' })).toBeInTheDocument();
    await waitFor(() => expect(facilitiesService.getFacilityDocuments).toHaveBeenCalledWith({ facility_id: 'f1' }));
    expect(screen.getByText(/Documents \(0\)/)).toBeInTheDocument();
  });
});

describe('FilesSection upload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(facilitiesService.getPhotos).mockReset();
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([]);
    vi.mocked(facilitiesService.getFacilityDocuments).mockReset();
    vi.mocked(facilitiesService.getFacilityDocuments).mockResolvedValue([]);
    vi.mocked(facilitiesService.uploadPhoto).mockReset();
    vi.mocked(facilitiesService.uploadPhoto).mockResolvedValue(photo);
    vi.mocked(facilitiesService.uploadFacilityDocument).mockReset();
    vi.mocked(facilitiesService.uploadFacilityDocument).mockResolvedValue({
      id: 'd1',
      facilityId: 'f1',
      fileName: 'lease.pdf',
      uploadedAt: '2026-01-01',
    });
  });

  const choose = async (file: File) => {
    render(<FilesSection facilityId="f1" canCreate canEdit canDelete canViewSensitive />);
    const zone = await screen.findByRole('button', { name: /^Upload a photo or document/ });
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  };

  it('uploads an image through the facility photo endpoint', async () => {
    const file = new File(['png'], 'front.png', { type: 'image/png' });
    await choose(file);
    await waitFor(() => expect(facilitiesService.uploadPhoto).toHaveBeenCalledWith('f1', file));
    expect(facilitiesService.uploadFacilityDocument).not.toHaveBeenCalled();
  });

  // A desktop browser often reports no type for a HEIC; its name still says
  // photo (owner decision 2026-12-09: the server converts it to a JPEG).
  it('uploads a HEIC with no reported type through the facility photo endpoint', async () => {
    const file = new File(['heic'], 'IMG_1234.HEIC', { type: '' });
    await choose(file);
    await waitFor(() => expect(facilitiesService.uploadPhoto).toHaveBeenCalledWith('f1', file));
    expect(facilitiesService.uploadFacilityDocument).not.toHaveBeenCalled();
  });

  it('uploads anything else through the facility document endpoint', async () => {
    const file = new File(['%PDF'], 'lease.pdf', { type: 'application/pdf' });
    await choose(file);
    await waitFor(() =>
      expect(facilitiesService.uploadFacilityDocument).toHaveBeenCalledWith('f1', file, 'facility_record')
    );
    expect(facilitiesService.uploadPhoto).not.toHaveBeenCalled();
  });

  const sized = (file: File, megabytes: number) => {
    Object.defineProperty(file, 'size', { value: megabytes * 1024 * 1024 });
    return file;
  };

  // The server takes documents up to 50 MB; the dropzone refused anything over
  // 25 MB, so a 30 MB plan set never reached it.
  it('accepts a document up to the 50 MB the server allows', async () => {
    const file = sized(new File(['%PDF'], 'plans.pdf', { type: 'application/pdf' }), 30);
    await choose(file);
    await waitFor(() =>
      expect(facilitiesService.uploadFacilityDocument).toHaveBeenCalledWith('f1', file, 'facility_record')
    );
  });

  // Photos are capped at 20 MB on the server; say so before sending 21 MB.
  it('refuses an image over 20 MB before uploading it, and says why', async () => {
    toastError.mockReset();
    const file = sized(new File(['png'], 'aerial.png', { type: 'image/png' }), 21);
    await choose(file);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('aerial.png is over the 20 MB limit for photos.'));
    expect(facilitiesService.uploadPhoto).not.toHaveBeenCalled();
    expect(facilitiesService.uploadFacilityDocument).not.toHaveBeenCalled();
  });

  // A HEIC with no reported type is filed as a photo, so the photo cap holds.
  it('refuses a HEIC with no reported type over 20 MB, as a photo', async () => {
    toastError.mockReset();
    const file = sized(new File(['heic'], 'IMG_1234.HEIC', { type: '' }), 21);
    await choose(file);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('IMG_1234.HEIC is over the 20 MB limit for photos.'));
    expect(facilitiesService.uploadPhoto).not.toHaveBeenCalled();
    expect(facilitiesService.uploadFacilityDocument).not.toHaveBeenCalled();
  });
});

describe('FilesSection caption dialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(facilitiesService.getPhotos).mockReset();
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([{ ...photo, caption: 'Front' }]);
    vi.mocked(facilitiesService.getFacilityDocuments).mockReset();
    vi.mocked(facilitiesService.getFacilityDocuments).mockResolvedValue([]);
    vi.mocked(facilitiesService.updatePhoto).mockReset();
  });

  // Forms review F-2: a refused caption was a toast, and nothing on the field
  // said which value was refused.
  it('shows a refused caption on the field and keeps what was typed', async () => {
    vi.mocked(facilitiesService.updatePhoto).mockRejectedValueOnce({
      response: { status: 422, data: { detail: 'Caption is too long.' } },
    });
    const user = userEvent.setup();
    render(<FilesSection facilityId="f1" canCreate canEdit canDelete canViewSensitive />);
    await user.click(await screen.findByRole('button', { name: 'Edit station.jpg' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit photo caption' });
    const field = within(dialog).getByRole('textbox', { name: /Caption/ });
    await user.clear(field);
    await user.type(field, 'Front bay');

    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Caption is too long.');
    expect(field).toHaveValue('Front bay');
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  // Forms review F-6: Cancel, Escape and the X threw a typed caption away.
  it('asks before Cancel throws a typed caption away', async () => {
    const user = userEvent.setup();
    render(<FilesSection facilityId="f1" canCreate canEdit canDelete canViewSensitive />);
    await user.click(await screen.findByRole('button', { name: 'Edit station.jpg' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit photo caption' });
    await user.type(within(dialog).getByRole('textbox', { name: /Caption/ }), ' at dusk');

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByRole('textbox', { name: /Caption/ })).toHaveValue('Front at dusk');
  });
});

describe('FilesSection when the load fails', () => {
  beforeEach(() => {
    vi.mocked(facilitiesService.getPhotos).mockReset();
    vi.mocked(facilitiesService.getFacilityDocuments).mockReset();
    vi.mocked(facilitiesService.getPhotos).mockRejectedValueOnce(new Error('Network Error'));
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([photo]);
    vi.mocked(facilitiesService.getFacilityDocuments).mockResolvedValue([]);
  });

  it('says the load failed instead of reading as empty lists, and retries', async () => {
    const user = userEvent.setup();
    render(<FilesSection facilityId="f1" canCreate={false} canEdit={false} canDelete={false} canViewSensitive />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load facility files');
    expect(screen.queryByText(/Photos \(0\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Documents \(0\)/)).not.toBeInTheDocument();
    expect(screen.queryByText('No photos uploaded.')).not.toBeInTheDocument();
    expect(screen.queryByText('No documents uploaded.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('station.jpg')).toBeInTheDocument();
    expect(screen.getByText(/Photos \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/Documents \(0\)/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(facilitiesService.getPhotos).toHaveBeenCalledTimes(2);
  });
});

describe('FilesSection download', () => {
  beforeEach(() => {
    downloadDocument.mockReset();
    saveFile.mockReset();
    toastError.mockReset();
    vi.mocked(facilitiesService.getPhotos).mockReset();
    vi.mocked(facilitiesService.getFacilityDocuments).mockReset();
    vi.mocked(facilitiesService.getFacilityDocuments).mockResolvedValue([]);
  });

  const renderReadOnly = () =>
    render(
      <FilesSection facilityId="f1" canCreate={false} canEdit={false} canDelete={false} canViewSensitive={false} />
    );

  it('downloads the stored file by its document id', async () => {
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([{ ...photo, documentId: 'doc-9' }]);
    const file = { blob: new Blob(['jpg']), filename: 'station.jpg' };
    downloadDocument.mockResolvedValue(file);
    renderReadOnly();

    await userEvent.click(await screen.findByRole('button', { name: 'Download station.jpg' }));

    await waitFor(() => expect(saveFile).toHaveBeenCalledWith(file));
    expect(downloadDocument).toHaveBeenCalledWith('doc-9', 'station.jpg');
  });

  it('says why when the file cannot be downloaded', async () => {
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([{ ...photo, documentId: 'doc-9' }]);
    downloadDocument.mockRejectedValue(new Error('Folder is restricted'));
    renderReadOnly();

    await userEvent.click(await screen.findByRole('button', { name: 'Download station.jpg' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Folder is restricted'));
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('offers no download for a record with no stored file', async () => {
    vi.mocked(facilitiesService.getPhotos).mockResolvedValue([{ ...photo, documentId: null }]);
    renderReadOnly();
    await screen.findByText('station.jpg');
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });
});
