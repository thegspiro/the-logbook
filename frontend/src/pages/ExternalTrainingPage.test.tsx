import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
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

const unmapped = {
  id: 'map-1',
  provider_id: 'prov-1',
  organization_id: 'org-1',
  external_category_id: 'VS-114',
  external_category_name: 'Hazardous Materials Awareness',
  is_mapped: false,
  auto_mapped: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetProviders.mockResolvedValue([provider]);
  mockGetImportBatches.mockResolvedValue([]);
  mockGetImportedRecords.mockReset();
  mockGetImportedRecords.mockResolvedValue([]);
  mockGetCategoryMappings.mockResolvedValue([unmapped]);
  mockGetUserMappings.mockResolvedValue([]);
  mockGetUsers.mockResolvedValue([]);
  mockGetCategories.mockResolvedValue([
    { id: 'cat-1', organization_id: 'org-1', name: 'Hazmat', sort_order: 0, active: true },
    { id: 'cat-2', organization_id: 'org-1', name: 'Fireground Operations', sort_order: 1, active: true },
  ]);
  mockUpdateCategoryMapping.mockImplementation((_p: string, _m: string, updates: Record<string, unknown>) =>
    Promise.resolve({ ...unmapped, ...updates, is_mapped: true })
  );
  mockGetCourseMappings.mockReset();
  mockGetCourseMappings.mockResolvedValue([]);
  mockGetCourses.mockReset();
  mockGetCourses.mockResolvedValue([]);
});

const openMappings = async () => {
  renderWithRouter(<ExternalTrainingPage />);
  await userEvent.click(await screen.findByRole('button', { name: /^Mappings$/ }));
};

describe('ExternalTrainingPage — category mappings', () => {
  // The title was hard-coded white on the modal's light panel, so the dialog
  // opened with a blank header and no way to tell which provider it was for.
  it('names the provider in a title that uses the theme text colour', async () => {
    await openMappings();

    const title = await screen.findByRole('heading', { name: 'Mappings - Vector Solutions' });
    expect(title).toHaveClass('text-theme-text-primary');
    expect(title).not.toHaveClass('text-white');
  });

  // The Map Category button carried no handler at all: an officer clicked it,
  // nothing happened, and the only way to map a category was the API.
  it('offers the internal categories an external one can be pointed at', async () => {
    await openMappings();

    const select = await screen.findByLabelText('Internal category for Hazardous Materials Awareness');
    expect(select).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Fireground Operations' })).toBeInTheDocument();
  });

  it('says when a mapping points at a retired category', async () => {
    mockGetCategoryMappings.mockResolvedValue([{ ...unmapped, internal_category_id: 'cat-gone', is_mapped: true }]);
    await openMappings();

    expect(await screen.findByLabelText('Internal category for Hazardous Materials Awareness')).toHaveDisplayValue(
      'Retired category'
    );
  });

  it('saves the mapping the officer picks', async () => {
    await openMappings();

    const select = await screen.findByLabelText('Internal category for Hazardous Materials Awareness');
    await userEvent.selectOptions(select, 'cat-1');

    await waitFor(() =>
      expect(mockUpdateCategoryMapping).toHaveBeenCalledWith('prov-1', 'map-1', {
        internal_category_id: 'cat-1',
        is_mapped: true,
      })
    );
  });

  it('treats clearing the selection as unmapping, not as a mapping to nothing', async () => {
    mockGetCategoryMappings.mockResolvedValue([{ ...unmapped, is_mapped: true, internal_category_id: 'cat-1' }]);
    await openMappings();

    const select = await screen.findByLabelText('Internal category for Hazardous Materials Awareness');
    await userEvent.selectOptions(select, '');

    await waitFor(() =>
      expect(mockUpdateCategoryMapping).toHaveBeenCalledWith('prov-1', 'map-1', {
        internal_category_id: null,
        is_mapped: false,
      })
    );
  });
});

const unmappedUser = {
  id: 'umap-1',
  provider_id: 'prov-1',
  organization_id: 'org-1',
  external_user_id: 'EXT-42',
  external_name: 'Pat Rivera',
  external_email: 'privera@personal.test',
  is_mapped: false,
  auto_mapped: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
};

const roster = [
  {
    id: 'user-1',
    organization_id: 'org-1',
    username: 'privera',
    first_name: 'Pat',
    last_name: 'Rivera',
    membership_number: '114',
    status: 'active',
  },
  { id: 'user-2', organization_id: 'org-1', username: 'jdoe', first_name: 'Jane', last_name: 'Doe', status: 'active' },
];

describe('ExternalTrainingPage — user mappings', () => {
  // The Map User button carried no handler at all: an officer clicked it,
  // nothing happened, and a provider user whose email matched nobody could
  // only be mapped through the API.
  beforeEach(() => {
    mockGetUserMappings.mockReset();
    mockGetUserMappings.mockResolvedValue([unmappedUser]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue(roster);
    mockUpdateUserMapping.mockReset();
    mockUpdateUserMapping.mockImplementation((_p: string, _m: string, updates: { internal_user_id: string | null }) =>
      Promise.resolve({
        ...unmappedUser,
        internal_user_id: updates.internal_user_id ?? undefined,
        is_mapped: updates.internal_user_id !== null,
        internal_user_name: updates.internal_user_id ? 'Pat Rivera' : undefined,
      })
    );
  });

  const openUsersTab = async () => {
    await openMappings();
    await userEvent.click(await screen.findByRole('tab', { name: /Users/ }));
  };

  it('offers the members an external user can be pointed at', async () => {
    await openUsersTab();

    expect(await screen.findByLabelText('Member for Pat Rivera')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Pat Rivera (#114)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Map User' })).not.toBeInTheDocument();
  });

  it('saves the member the officer picks', async () => {
    await openUsersTab();

    await userEvent.selectOptions(await screen.findByLabelText('Member for Pat Rivera'), 'user-1');

    await waitFor(() =>
      expect(mockUpdateUserMapping).toHaveBeenCalledWith('prov-1', 'umap-1', { internal_user_id: 'user-1' })
    );
  });

  it('sends an explicit null to unmap, which the endpoint reads as “clear”', async () => {
    mockGetUserMappings.mockResolvedValue([{ ...unmappedUser, is_mapped: true, internal_user_id: 'user-1' }]);
    await openUsersTab();

    await userEvent.selectOptions(await screen.findByLabelText('Member for Pat Rivera'), '');

    await waitFor(() =>
      expect(mockUpdateUserMapping).toHaveBeenCalledWith('prov-1', 'umap-1', { internal_user_id: null })
    );
  });

  it('does not offer a former member to map to', async () => {
    mockGetUsers.mockResolvedValue([
      ...roster,
      {
        id: 'user-3',
        organization_id: 'org-1',
        username: 'lpark',
        first_name: 'Lee',
        last_name: 'Park',
        status: 'deceased',
      },
    ]);
    await openUsersTab();

    await screen.findByLabelText('Member for Pat Rivera');
    expect(screen.getByRole('option', { name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Lee Park/ })).not.toBeInTheDocument();
  });

  it('keeps showing a mapping to a member who has since left', async () => {
    mockGetUsers.mockResolvedValue([
      ...roster,
      {
        id: 'user-3',
        organization_id: 'org-1',
        username: 'lpark',
        first_name: 'Lee',
        last_name: 'Park',
        status: 'deceased',
      },
    ]);
    mockGetUserMappings.mockResolvedValue([
      { ...unmappedUser, is_mapped: true, internal_user_id: 'user-3', internal_user_name: 'Lee Park' },
    ]);
    await openUsersTab();

    const select = await screen.findByLabelText('Member for Pat Rivera');
    expect(select).toHaveValue('user-3');
    expect(screen.getAllByRole('option', { name: 'Lee Park' })).toHaveLength(1);
  });

  it('keeps showing a mapped member the roster no longer lists', async () => {
    mockGetUserMappings.mockResolvedValue([
      { ...unmappedUser, is_mapped: true, internal_user_id: 'user-gone', internal_user_name: 'Sam Former' },
    ]);
    await openUsersTab();

    const select = await screen.findByLabelText('Member for Pat Rivera');
    expect(select).toHaveValue('user-gone');
    expect(screen.getByRole('option', { name: 'Sam Former' })).toBeInTheDocument();
  });

  // The API returns mappings in discovery order, so after the auto-mapper has
  // matched most of a roster the handful still needing an officer sat at the
  // bottom of a long list — the screen said "22 unmapped" and showed none.
  it('lists the users still needing a member above the ones already mapped', async () => {
    mockGetUserMappings.mockResolvedValue([
      { ...unmappedUser, id: 'umap-done', external_name: 'Alex Mapped', is_mapped: true, internal_user_id: 'user-1' },
      { ...unmappedUser, id: 'umap-todo', external_name: 'Casey Pending' },
    ]);
    await openUsersTab();

    const labels = (await screen.findAllByRole('combobox', { name: /^Member for/ })).map((el) =>
      el.getAttribute('aria-label')
    );
    expect(labels).toEqual(['Member for Casey Pending', 'Member for Alex Mapped']);
  });

  it('leaves a row where it was after the officer maps it, until the modal is reopened', async () => {
    mockGetUserMappings.mockResolvedValue([
      { ...unmappedUser, id: 'umap-todo', external_name: 'Casey Pending' },
      { ...unmappedUser, id: 'umap-later', external_name: 'Drew Pending' },
    ]);
    mockUpdateUserMapping.mockImplementation((_p: string, mappingId: string) =>
      Promise.resolve({
        ...unmappedUser,
        id: mappingId,
        external_name: 'Casey Pending',
        internal_user_id: 'user-1',
        is_mapped: true,
        internal_user_name: 'Pat Rivera',
      })
    );
    await openUsersTab();

    await userEvent.selectOptions(await screen.findByLabelText('Member for Casey Pending'), 'user-1');
    await waitFor(() =>
      expect(mockUpdateUserMapping).toHaveBeenCalledWith('prov-1', 'umap-todo', { internal_user_id: 'user-1' })
    );

    const labels = screen.getAllByRole('combobox', { name: /^Member for/ }).map((el) => el.getAttribute('aria-label'));
    expect(labels).toEqual(['Member for Casey Pending', 'Member for Drew Pending']);
  });
});

describe('ExternalTrainingPage — modal behavior', () => {
  it('only activates dialog behavior when a modal is open', async () => {
    renderWithRouter(<ExternalTrainingPage />);

    await screen.findByRole('button', { name: /^Mappings$/ });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).not.toBe('hidden');

    const addProvider = screen.getByRole('button', { name: /add provider/i });
    await userEvent.click(addProvider);

    expect(await screen.findByRole('dialog', { name: 'Select Provider Type' })).toBeInTheDocument();
    await waitFor(() => expect(addProvider).not.toHaveFocus());
    expect(document.body.style.overflow).toBe('hidden');
  });
});

describe('ExternalTrainingPage — provider setup form', () => {
  const chooseProvider = async (label: RegExp) => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: /add provider/i }));
    await userEvent.click(await screen.findByRole('button', { name: label }));
  };

  // Target Solutions' Training Records API authenticates with a key and a
  // secret in the report URL. The form offered no secret field for it, so a
  // provider created from it could never authenticate.
  it('collects a required key and secret for Target Solutions, without a Site ID', async () => {
    await chooseProvider(/^Target Solutions/);

    expect(await screen.findByLabelText(/^API Key/)).toBeRequired();
    expect(screen.getByLabelText(/^API Secret/)).toBeRequired();
    expect(screen.queryByLabelText(/^Site ID/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Authentication Type')).not.toBeInTheDocument();
  });

  it('keeps the AccessToken and Site ID fields for Vector Solutions', async () => {
    await chooseProvider(/^Vector Solutions/);

    expect(await screen.findByLabelText(/^Site ID/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^AccessToken/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^API Secret/)).not.toBeInTheDocument();
  });

  it('keeps the generic API key fields for other providers', async () => {
    await chooseProvider(/^Lexipol/);

    expect(await screen.findByLabelText('Authentication Type')).toBeInTheDocument();
    expect(screen.getByLabelText(/^API Key/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Site ID/)).not.toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — hourly pulls with a daily review', () => {
  beforeEach(() => {
    mockCreateProvider.mockReset();
    mockCreateProvider.mockResolvedValue({ ...provider, id: 'prov-new' });
    mockUpdateProvider.mockReset();
    mockUpdateProvider.mockResolvedValue(provider);
  });

  it('defaults Target Solutions to hourly pulls and a 02:00 review', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: /add provider/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^Target Solutions/ }));

    await userEvent.type(screen.getByLabelText(/^API Base URL/), 'https://app.targetsolutions.com/tsapp/api/');
    await userEvent.type(screen.getByLabelText(/^API Key/), 'k');
    await userEvent.type(screen.getByLabelText(/^API Secret/), 's');
    await userEvent.click(screen.getByRole('switch', { name: 'Enable auto-sync' }));

    expect(screen.getByLabelText('Pull new completions')).toHaveValue('1');
    expect(screen.getByLabelText('Daily 30-day review at')).toHaveValue('02:00');

    await userEvent.click(screen.getByRole('button', { name: 'Create Provider' }));

    await waitFor(() => expect(mockCreateProvider).toHaveBeenCalledTimes(1));
    const payload = mockCreateProvider.mock.calls[0]?.[0] as {
      sync_interval_hours?: number;
      config?: { review_time?: string | null };
    };
    expect(payload.sync_interval_hours).toBe(1);
    expect(payload.config?.review_time).toBe('02:00');
  });

  it('offers no review time for other providers', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: /add provider/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^Vector Solutions/ }));
    await userEvent.click(screen.getByRole('switch', { name: 'Enable auto-sync' }));

    expect(screen.getByLabelText('Sync Interval')).toHaveValue('24');
    expect(screen.queryByLabelText('Daily 30-day review at')).not.toBeInTheDocument();
  });

  // The update endpoint replaces the stored config, so changing the review
  // time must carry the provider's existing settings along with it.
  it('keeps the existing config when an edit changes the review time', async () => {
    mockGetProviders.mockResolvedValue([
      {
        ...provider,
        provider_type: 'target_solutions',
        api_base_url: 'https://app.targetsolutions.com/tsapp/api/',
        auto_sync_enabled: true,
        sync_interval_hours: 1,
        config: { records_endpoint: '/reports' },
      },
    ]);
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit provider' }));

    // jsdom's time input does not take typed keystrokes like a browser does.
    fireEvent.change(await screen.findByLabelText('Daily 30-day review at'), { target: { value: '03:30' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateProvider).toHaveBeenCalledTimes(1));
    expect(mockUpdateProvider).toHaveBeenCalledWith(
      'prov-1',
      expect.objectContaining({ config: { records_endpoint: '/reports', review_time: '03:30' } })
    );
  });

  it('labels the schedule with its review time', async () => {
    mockGetProviders.mockResolvedValue([
      {
        ...provider,
        provider_type: 'target_solutions',
        auto_sync_enabled: true,
        sync_interval_hours: 1,
        config: { review_time: '02:00' },
      },
    ]);
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByText('Every 1h · review daily at 02:00')).toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — manual report upload', () => {
  const targetSolutions = { ...provider, provider_type: 'target_solutions', name: 'Target Solutions' };
  const report = new File(['Employee ID,Email\n'], 'report_completionsall.csv', { type: 'text/csv' });

  beforeEach(() => {
    mockUploadReport.mockReset();
    mockUploadReport.mockResolvedValue({
      sync_log_id: 'log-1',
      status: 'completed',
      message: '2 training record(s) added; 1 waiting for a member match under Imports',
      rows_in_report: 3,
      new_rows: 3,
      updated_rows: 0,
      failed_rows: 0,
      training_records_created: 2,
      awaiting_member: 1,
    });
  });

  it('offers an upload on a Target Solutions provider, even with no key or secret', async () => {
    mockGetProviders.mockResolvedValue([targetSolutions]);
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByLabelText(/Upload a Target Solutions completions report/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync Now' })).toBeEnabled();
  });

  it('does not offer sync or report upload on an inactive provider', async () => {
    mockGetProviders.mockResolvedValue([{ ...targetSolutions, active: false }]);
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByText('Inactive')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync Now' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Upload a Target Solutions completions report/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit provider' })).toBeEnabled();
  });

  it('offers no upload for other providers', async () => {
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByRole('button', { name: /Sync Now/ })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Upload a Target Solutions completions report/)).not.toBeInTheDocument();
  });

  it('sends the chosen file and reports what it added', async () => {
    mockGetProviders.mockResolvedValue([targetSolutions]);
    renderWithRouter(<ExternalTrainingPage />);

    await userEvent.upload(await screen.findByLabelText(/Upload a Target Solutions completions report/), report);

    await waitFor(() => expect(mockUploadReport).toHaveBeenCalledWith('prov-1', report));
    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith(
        'Report uploaded: 2 training record(s) added; 1 waiting for a member match under Imports'
      )
    );
  });

  it("shows the server's reason when the file is refused", async () => {
    mockGetProviders.mockResolvedValue([targetSolutions]);
    mockUploadReport.mockRejectedValue(new Error('This file is not a Target Solutions completions report'));
    renderWithRouter(<ExternalTrainingPage />);

    await userEvent.upload(await screen.findByLabelText(/Upload a Target Solutions completions report/), report);

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'Upload failed: This file is not a Target Solutions completions report'
      )
    );
  });
});

describe('ExternalTrainingPage — course mappings', () => {
  const newVersion = {
    id: 'cm-1',
    provider_id: 'prov-1',
    organization_id: 'org-1',
    external_course_id: '4123987',
    external_course_name: 'CAPCE HIPAA Awareness (4123987)',
    internal_course_id: null,
    internal_course_name: null,
    is_mapped: false,
    suggested_course_id: 'course-hipaa',
    suggested_course_name: 'HIPAA Awareness',
    members_completed: 3,
  };
  const library = [
    { id: 'course-hipaa', organization_id: 'org-1', name: 'HIPAA Awareness', training_type: 'continuing_education' },
    { id: 'course-sepsis', organization_id: 'org-1', name: 'Sepsis', training_type: 'continuing_education' },
  ];

  beforeEach(() => {
    mockGetCourseMappings.mockReset();
    mockGetCourseMappings.mockResolvedValue([newVersion]);
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue(library);
    mockUpdateCourseMapping.mockReset();
    mockUpdateCourseMapping.mockResolvedValue({
      ...newVersion,
      internal_course_id: 'course-hipaa',
      internal_course_name: 'HIPAA Awareness',
      is_mapped: true,
      suggested_course_id: null,
      suggested_course_name: null,
      records_updated: 3,
    });
  });

  const openCourses = async () => {
    await openMappings();
    await userEvent.click(await screen.findByRole('tab', { name: /Courses \(1 unmapped\)/ }));
  };

  it('shows the suggestion without applying it', async () => {
    await openCourses();

    expect(await screen.findByText(/likely a new version of it/)).toBeInTheDocument();
    expect(screen.getByLabelText('Library course for CAPCE HIPAA Awareness (4123987)')).toHaveValue('');
    expect(screen.getByText(/3 members completed/)).toBeInTheDocument();
    expect(mockUpdateCourseMapping).not.toHaveBeenCalled();
  });

  it('maps to the suggestion in one click and says how many records moved', async () => {
    await openCourses();

    await userEvent.click(await screen.findByRole('button', { name: 'Map to HIPAA Awareness' }));

    expect(mockUpdateCourseMapping).toHaveBeenCalledWith('prov-1', 'cm-1', { internal_course_id: 'course-hipaa' });
    await waitFor(() =>
      expect(mockToastSuccess).toHaveBeenCalledWith(
        '“CAPCE HIPAA Awareness (4123987)” now counts as HIPAA Awareness; 3 training records updated'
      )
    );
    expect(screen.queryByRole('button', { name: 'Map to HIPAA Awareness' })).not.toBeInTheDocument();
  });

  it('lets the officer choose a different course than the suggestion', async () => {
    await openCourses();

    await userEvent.selectOptions(
      await screen.findByLabelText('Library course for CAPCE HIPAA Awareness (4123987)'),
      'course-sepsis'
    );

    expect(mockUpdateCourseMapping).toHaveBeenCalledWith('prov-1', 'cm-1', { internal_course_id: 'course-sepsis' });
  });

  it('sends an explicit null to unmap', async () => {
    mockGetCourseMappings.mockResolvedValue([
      { ...newVersion, internal_course_id: 'course-hipaa', internal_course_name: 'HIPAA Awareness', is_mapped: true },
    ]);
    await openMappings();
    await userEvent.click(await screen.findByRole('tab', { name: /Courses \(0 unmapped\)/ }));

    await userEvent.selectOptions(
      await screen.findByLabelText('Library course for CAPCE HIPAA Awareness (4123987)'),
      ''
    );

    expect(mockUpdateCourseMapping).toHaveBeenCalledWith('prov-1', 'cm-1', { internal_course_id: null });
  });
});

describe('ExternalTrainingPage — All Mappings tab', () => {
  const openAllMappings = async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /All Mappings/ }));
  };

  beforeEach(() => {
    mockGetCategoryMappings.mockReset();
    mockGetCategoryMappings.mockResolvedValue([unmapped]);
    mockGetUserMappings.mockReset();
    mockGetUserMappings.mockResolvedValue([
      {
        id: 'u-1',
        provider_id: 'prov-1',
        organization_id: 'org-1',
        external_user_id: '6193',
        external_email: 'jordan@example.org',
        is_mapped: false,
        auto_mapped: false,
        created_at: '2026-08-01T00:00:00Z',
        updated_at: '2026-08-01T00:00:00Z',
      },
      {
        id: 'u-2',
        provider_id: 'prov-1',
        organization_id: 'org-1',
        external_user_id: '6342',
        external_name: 'Gabriel Spiro',
        is_mapped: true,
        auto_mapped: true,
        created_at: '2026-08-01T00:00:00Z',
        updated_at: '2026-08-01T00:00:00Z',
      },
    ]);
    mockGetCourseMappings.mockReset();
    mockGetCourseMappings.mockResolvedValue([]);
  });

  it('summarizes every provider’s mappings, naming what is unmapped', async () => {
    await openAllMappings();

    expect(await screen.findByRole('heading', { name: 'Vector Solutions' })).toBeInTheDocument();
    expect(screen.getByText('0 of 1 mapped')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 mapped')).toBeInTheDocument();
    expect(screen.getByText('Hazardous Materials Awareness')).toBeInTheDocument();
    expect(screen.getByText('jordan@example.org')).toBeInTheDocument();
    expect(mockGetCategoryMappings).toHaveBeenCalledWith('prov-1');
    expect(mockGetUserMappings).toHaveBeenCalledWith('prov-1');
    expect(mockGetCourseMappings).toHaveBeenCalledWith('prov-1');
  });

  it('opens the provider’s mappings modal from the tab', async () => {
    await openAllMappings();

    await userEvent.click(await screen.findByRole('button', { name: /Open mappings for Vector Solutions/ }));

    expect(await screen.findByLabelText('Internal category for Hazardous Materials Awareness')).toBeInTheDocument();
  });

  it('still shows the other mappings when one list fails to load', async () => {
    mockGetCourseMappings.mockRejectedValue(new Error('boom'));
    await openAllMappings();

    expect(await screen.findByText('1 of 2 mapped')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Some mappings for this provider could not be loaded');
  });

  it('says so when there are no providers', async () => {
    mockGetProviders.mockResolvedValue([]);
    await openAllMappings();

    expect(await screen.findByText('No Mappings Yet')).toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — Import Queue tab', () => {
  const queued = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    provider_id: 'prov-1',
    organization_id: 'org-1',
    external_record_id: `ext-${id}`,
    course_title: `Course ${id}`,
    completion_date: '2026-09-15T12:00:00Z',
    import_status: status,
    created_at: '2026-09-16T00:00:00Z',
    updated_at: '2026-09-16T00:00:00Z',
    ...extra,
  });

  const openQueue = async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('tab', { name: /Import Queue/ }));
  };

  beforeEach(() => {
    mockGetImportedRecords.mockReset();
    mockGetImportedRecords.mockImplementation((_p: string, params: { status: string }) =>
      Promise.resolve(
        params.status === 'pending'
          ? [queued('a', 'pending')]
          : [queued('b', 'failed', { import_error: 'No matching member' })]
      )
    );
  });

  it('lists what is waiting and what failed for each provider', async () => {
    await openQueue();

    expect(await screen.findByRole('heading', { name: 'Vector Solutions' })).toBeInTheDocument();
    expect(screen.getByText('Course a')).toBeInTheDocument();
    expect(screen.getByText(/No matching member/)).toBeInTheDocument();
    expect(mockGetImportedRecords).toHaveBeenCalledWith('prov-1', { status: 'pending', limit: 200 });
    expect(mockGetImportedRecords).toHaveBeenCalledWith('prov-1', { status: 'failed', limit: 200 });
  });

  it('reports a count as a floor when the page limit is reached', async () => {
    mockGetImportedRecords.mockImplementation((_p: string, params: { status: string }) =>
      Promise.resolve(
        params.status === 'pending' ? Array.from({ length: 200 }, (_, i) => queued(`p${i}`, 'pending')) : []
      )
    );
    await openQueue();

    expect(await screen.findByText('200+')).toBeInTheDocument();
  });

  it('opens the provider’s mappings modal', async () => {
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: /Open mappings for Vector Solutions/ }));

    expect(await screen.findByLabelText('Internal category for Hazardous Materials Awareness')).toBeInTheDocument();
  });

  it('says so when nothing is waiting', async () => {
    mockGetImportedRecords.mockResolvedValue([]);
    await openQueue();

    expect(await screen.findByText(/Nothing waiting/)).toBeInTheDocument();
  });

  it('still shows the failed list when the pending list cannot be loaded', async () => {
    mockGetImportedRecords.mockImplementation((_p: string, params: { status: string }) =>
      params.status === 'pending' ? Promise.reject(new Error('boom')) : Promise.resolve([queued('b', 'failed')])
    );
    await openQueue();

    expect(await screen.findByText('Course b')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Some imports for this provider could not be loaded');
  });

  describe('importing matching pending records', () => {
    beforeEach(() => {
      mockImportMatched.mockReset();
      mockImportMatched.mockResolvedValue({ imported: 12, failed: 0 });
    });

    it('imports for the provider, reports the count and reloads the queue', async () => {
      await openQueue();
      await screen.findByText('Course a');
      mockGetImportedRecords.mockClear();

      await userEvent.click(
        screen.getByRole('button', { name: /Import matching pending records for Vector Solutions/ })
      );

      await waitFor(() => expect(mockImportMatched).toHaveBeenCalledWith('prov-1'));
      expect(mockToastSuccess).toHaveBeenCalledWith('Imported 12 records');
      await waitFor(() =>
        expect(mockGetImportedRecords).toHaveBeenCalledWith('prov-1', { status: 'pending', limit: 200 })
      );
    });

    it('flags failures instead of reporting plain success', async () => {
      mockImportMatched.mockResolvedValue({ imported: 3, failed: 2 });
      await openQueue();

      await userEvent.click(
        await screen.findByRole('button', { name: /Import matching pending records for Vector Solutions/ })
      );

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('2 failed')));
      expect(mockToastSuccess).not.toHaveBeenCalled();
    });

    it('shows an error toast when the request fails', async () => {
      mockImportMatched.mockRejectedValue(new Error('boom'));
      await openQueue();

      await userEvent.click(
        await screen.findByRole('button', { name: /Import matching pending records for Vector Solutions/ })
      );

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('Import failed')));
    });
  });

  it('keeps the explanatory empty state when there are no providers', async () => {
    mockGetProviders.mockResolvedValue([]);
    await openQueue();

    expect(await screen.findByText(/pending imports will appear here/)).toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — deactivating an integration', () => {
  beforeEach(() => {
    mockDeleteProvider.mockReset();
    mockDeleteProvider.mockResolvedValue(undefined);
  });

  it('says what deactivation does: syncing stops and imported records are kept', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate provider' }));

    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Vector Solutions?' });
    expect(dialog).toHaveTextContent('It stops syncing');
    expect(dialog).toHaveTextContent('Training records already imported through it are kept');
    expect(dialog).not.toHaveTextContent(/removed with it/i);
    expect(screen.getByRole('button', { name: 'Deactivate integration' })).toBeInTheDocument();
  });

  it('does nothing when the officer keeps it active', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate provider' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it active' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockDeleteProvider).not.toHaveBeenCalled();
  });

  it('deactivates the provider once confirmed', async () => {
    renderWithRouter(<ExternalTrainingPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate provider' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Deactivate integration' }));

    await waitFor(() => expect(mockDeleteProvider).toHaveBeenCalledWith('prov-1'));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Integration deactivated'));
  });
});
