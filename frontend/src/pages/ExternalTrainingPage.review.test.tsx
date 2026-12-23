import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import ExternalTrainingPage from './ExternalTrainingPage';

const mockGetProviders = vi.fn();
const mockGetImportBatches = vi.fn();
const mockGetImportedRecords = vi.fn();
const mockGetCategoryMappings = vi.fn();
const mockGetUserMappings = vi.fn();
const mockUpdateCategoryMapping = vi.fn();
const mockGetCategories = vi.fn();
const mockUpdateUserMapping = vi.fn();
const mockGetUsers = vi.fn();
const mockDeleteProvider = vi.fn();
const mockCreateProvider = vi.fn();
const mockUpdateProvider = vi.fn();
const mockUploadReport = vi.fn();
const mockGetCourseMappings = vi.fn();
const mockUpdateCourseMapping = vi.fn();
const mockGetCourses = vi.fn();
const mockImportMatched = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
  },
}));

vi.mock('../services/api', () => ({
  externalTrainingService: {
    getProviders: (...a: unknown[]) => mockGetProviders(...a) as unknown,
    getImportBatches: (...a: unknown[]) => mockGetImportBatches(...a) as unknown,
    getImportedRecords: (...a: unknown[]) => mockGetImportedRecords(...a) as unknown,
    getCategoryMappings: (...a: unknown[]) => mockGetCategoryMappings(...a) as unknown,
    getUserMappings: (...a: unknown[]) => mockGetUserMappings(...a) as unknown,
    importMatched: (...a: unknown[]) => mockImportMatched(...a) as unknown,
    updateCategoryMapping: (...a: unknown[]) => mockUpdateCategoryMapping(...a) as unknown,
    updateUserMapping: (...a: unknown[]) => mockUpdateUserMapping(...a) as unknown,
    deleteProvider: (...a: unknown[]) => mockDeleteProvider(...a) as unknown,
    createProvider: (...a: unknown[]) => mockCreateProvider(...a) as unknown,
    updateProvider: (...a: unknown[]) => mockUpdateProvider(...a) as unknown,
    uploadReport: (...a: unknown[]) => mockUploadReport(...a) as unknown,
    getCourseMappings: (...a: unknown[]) => mockGetCourseMappings(...a) as unknown,
    updateCourseMapping: (...a: unknown[]) => mockUpdateCourseMapping(...a) as unknown,
  },
  trainingService: {
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
    getCourses: (...a: unknown[]) => mockGetCourses(...a) as unknown,
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
}));

const provider = {
  id: 'prov-1',
  organization_id: 'org-1',
  name: 'Vector Solutions',
  provider_type: 'vector_solutions',
  active: true,
  auto_sync_enabled: false,
  sync_interval_hours: 24,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
};

const pendingImport = {
  id: 'imp-1',
  provider_id: 'prov-1',
  organization_id: 'org-1',
  external_record_id: 'r1',
  course_title: 'Ropes I',
  // Midnight as the server stores a date-only completion.
  completion_date: '2026-03-02T00:00:00Z',
  import_status: 'pending',
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetProviders.mockResolvedValue([provider]);
  mockGetImportBatches.mockResolvedValue([]);
  mockGetImportedRecords.mockReset();
  mockGetImportedRecords.mockResolvedValue([]);
  mockGetCategoryMappings.mockReset();
  mockGetCategoryMappings.mockResolvedValue([]);
  mockGetUserMappings.mockResolvedValue([]);
  mockGetUsers.mockResolvedValue([]);
  mockGetCategories.mockResolvedValue([]);
  mockGetCourseMappings.mockResolvedValue([]);
  mockGetCourses.mockResolvedValue([]);
  mockUpdateProvider.mockResolvedValue({});
});

describe('ExternalTrainingPage — Fetch Categories', () => {
  it('is offered for Vector Solutions', async () => {
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByRole('button', { name: 'Fetch Categories' })).toBeInTheDocument();
  });

  it('is not offered for a provider that has no category list to fetch', async () => {
    mockGetProviders.mockResolvedValue([{ ...provider, name: 'Lexipol', provider_type: 'lexipol' }]);
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByRole('button', { name: /^Mappings$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fetch Categories' })).not.toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — the Site ID', () => {
  it('can be added after the provider is made, keeping its other settings', async () => {
    mockGetProviders.mockResolvedValue([
      { ...provider, api_base_url: 'https://api.example.com', config: { page_size: 500 } },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit provider' }));

    await user.type(await screen.findByLabelText(/^Site ID/), '4821');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await screen.findByRole('button', { name: 'Edit provider' });
    expect(mockUpdateProvider).toHaveBeenCalledWith(
      'prov-1',
      expect.objectContaining({ config: { page_size: 500, site_id: '4821' } })
    );
  });

  it('is left out of an edit that does not change it', async () => {
    mockGetProviders.mockResolvedValue([
      { ...provider, api_base_url: 'https://api.example.com', config: { site_id: '4821' } },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit provider' }));

    expect(await screen.findByLabelText(/^Site ID/)).toHaveValue('4821');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(mockUpdateProvider).toHaveBeenCalledWith(
      'prov-1',
      expect.not.objectContaining({ config: expect.anything() as unknown })
    );
  });

  it('is not asked for on the other providers', async () => {
    mockGetProviders.mockResolvedValue([{ ...provider, provider_type: 'lexipol' }]);
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit provider' }));

    expect(await screen.findByLabelText(/^API Base URL/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Site ID/)).not.toBeInTheDocument();
  });

  it('says on the setup form how to find it and that it can wait', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: /add provider/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^Vector Solutions/ }));

    expect(
      await screen.findByText(
        "Records can't sync without it. If you don't know it, create the provider, run Test to list your sites, then add it with Edit."
      )
    ).toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — Import Queue', () => {
  const openQueue = async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /Import Queue/ }));
  };

  it('shows the day the class was completed, whatever the time zone', async () => {
    mockGetImportedRecords.mockImplementation((_id: string, params: { status: string }) =>
      Promise.resolve(params.status === 'pending' ? [pendingImport] : [])
    );
    await openQueue();

    expect(await screen.findByText(/Mar 2, 2026/)).toBeInTheDocument();
  });

  it('does not say everything was handled when the queue did not load', async () => {
    mockGetImportedRecords.mockRejectedValue(new Error('down'));
    await openQueue();

    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/Every synced record has been handled/)).not.toBeInTheDocument();
  });

  it('counts one imported record as one', async () => {
    mockImportMatched.mockResolvedValue({ imported: 1, failed: 0 });
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: /^Import matching pending records/ }));

    await screen.findByRole('button', { name: /^Import matching pending records/ });
    expect(mockToastSuccess).toHaveBeenCalledWith('Imported 1 record');
  });
});

describe('ExternalTrainingPage — mapping counts', () => {
  it('gives no count for mappings that did not load', async () => {
    mockGetCategoryMappings.mockRejectedValue(new Error('down'));
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: /^Mappings$/ }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(within(dialog).queryByText(/0 unmapped/)).not.toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — basic authentication', () => {
  it('asks for the secret it signs in with before creating the provider', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);
    await user.click(await screen.findByRole('button', { name: /add provider/i }));
    await user.click(await screen.findByRole('button', { name: /^Lexipol/ }));
    await user.type(screen.getByLabelText(/^API Base URL/), 'https://api.example.com');
    await user.type(screen.getByLabelText(/^API Key/), 'k');
    await user.selectOptions(screen.getByLabelText(/^Authentication Type/i), 'basic');
    await user.click(screen.getByRole('button', { name: 'Create Provider' }));

    expect(await screen.findByText('Enter the API secret.')).toBeInTheDocument();
    expect(mockCreateProvider).not.toHaveBeenCalled();
  });
});
