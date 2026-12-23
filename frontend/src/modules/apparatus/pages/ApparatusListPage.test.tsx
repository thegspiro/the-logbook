import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockCheckPermission = vi.fn();
const mockFetchFleetSummary = vi.fn();
const mockGetMaintenanceDue = vi.fn();
let grantedPermissions = new Set<string>();

const store = {
  apparatusList: [] as Array<Record<string, unknown>>,
  types: [],
  statuses: [],
  fleetSummary: {
    totalApparatus: 6,
    inServiceCount: 4,
    outOfServiceCount: 1,
    inMaintenanceCount: 1,
    reserveCount: 0,
    maintenanceDueSoon: 0,
    maintenanceOverdue: 0,
  } as Record<string, number> | null,
  totalApparatus: 0,
  currentPage: 1,
  totalPages: 1,
  isLoading: false,
  isLoadingTypes: false,
  isLoadingStatuses: false,
  isLoadingSummary: false,
  error: null,
  listFailed: false,
  fetchApparatusList: vi.fn(),
  fetchTypes: vi.fn(),
  fetchStatuses: vi.fn(),
  fetchFleetSummary: mockFetchFleetSummary,
  setFilters: vi.fn(),
  clearError: vi.fn(),
};

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { checkPermission: (permission: string) => boolean }) => unknown) =>
    selector({ checkPermission: (permission) => mockCheckPermission(permission) as boolean }),
}));

vi.mock('../store/apparatusStore', () => ({
  useApparatusStore: () => store,
}));

vi.mock('../services/api', () => ({
  apparatusMaintenanceService: {
    getMaintenanceDue: (...args: unknown[]) => mockGetMaintenanceDue(...args) as unknown,
  },
}));

// The page header loads the enabled modules through the real service; with a
// dev stack listening, that request is answered 401, which clears
// `has_session` and sends the page to /login mid-test.
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ enabledModules: null, isModuleOn: () => true, isLoading: false }),
}));

vi.mock('../hooks/useApparatusNfpaSettings', () => ({
  useApparatusNfpaSettings: () => ({
    enabled: true,
    settings: { enabled: true, defaultForOrganizationType: true, explicitChoice: null },
    loading: false,
    refresh: () => Promise.resolve(),
  }),
}));

import ApparatusListPage from './ApparatusListPage';

describe('ApparatusListPage permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set();
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
  });

  it('keeps management actions and fleet summary cards out of the member view', async () => {
    renderWithRouter(<ApparatusListPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));

    expect(screen.queryByRole('button', { name: 'Add Apparatus' })).not.toBeInTheDocument();
    expect(screen.queryByText('Total Fleet')).not.toBeInTheDocument();
    expect(screen.queryByText('Archived Only')).not.toBeInTheDocument();
    expect(screen.getByText('No apparatus have been added yet.')).toBeInTheDocument();
    await waitFor(() => expect(mockFetchFleetSummary).not.toHaveBeenCalled());
  });

  it('shows management controls and loads the fleet summary for apparatus managers', async () => {
    grantedPermissions = new Set(['apparatus.manage']);

    renderWithRouter(<ApparatusListPage />);
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));

    expect(screen.getAllByRole('button', { name: 'Add Apparatus' })).toHaveLength(2);
    expect(screen.getByText('Total Fleet')).toBeInTheDocument();
    expect(screen.getByText('Archived Only')).toBeInTheDocument();
    await waitFor(() => expect(mockFetchFleetSummary).toHaveBeenCalledExactlyOnceWith());
  });

  it('shows add controls without management cards to a user with the narrower create permission', async () => {
    grantedPermissions = new Set(['apparatus.create']);

    renderWithRouter(<ApparatusListPage />);

    expect(screen.getAllByRole('button', { name: 'Add Apparatus' })).toHaveLength(2);
    expect(screen.queryByText('Total Fleet')).not.toBeInTheDocument();
    await waitFor(() => expect(mockFetchFleetSummary).not.toHaveBeenCalled());
  });
});

describe('ApparatusListPage row actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set(['apparatus.manage', 'apparatus.edit']);
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.apparatusList = [
      { id: 'a-1', unitNumber: 'E-2', name: 'Pumper', minStaffing: 3, isArchived: false, expirations: [] },
      { id: 'a-2', unitNumber: 'U-9', name: null, minStaffing: 1, isArchived: false, expirations: [] },
    ];
  });

  afterEach(() => {
    store.apparatusList = [];
  });

  // Every row's icon buttons were named only by a shared title, "View Details",
  // "Edit" and "Print label", so a list of units read as the same three
  // buttons over and over.
  it('names each row action after its unit', async () => {
    renderWithRouter(<ApparatusListPage />);
    expect(await screen.findByRole('button', { name: 'Print label for E-2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit U-9' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View E-2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Details' })).not.toBeInTheDocument();
  });

  // The wrench was a second "View E-2" that opened the overview, and a row
  // "Archive" button opened the same page without archiving anything.
  it('opens the maintenance tab from the wrench', async () => {
    renderWithRouter(<ApparatusListPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Maintenance for E-2' }));
    // The router commits the location after the click returns; reading it
    // straight away raced that on a loaded machine and saw the previous test's
    // path.
    await waitFor(() => {
      expect(window.location.pathname).toBe('/apparatus/a-1');
    });
    expect(window.location.search).toBe('?tab=maintenance');
  });

  it('offers no row Archive button, since archiving needs the form on the apparatus page', async () => {
    renderWithRouter(<ApparatusListPage />);
    await screen.findByRole('button', { name: 'View E-2' });
    expect(screen.queryByRole('button', { name: /archive/i })).not.toBeInTheDocument();
  });
});

describe('ApparatusListPage expirations column', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set(['apparatus.view']);
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.apparatusList = [
      {
        id: 'a-1',
        unitNumber: 'E-2',
        name: null,
        minStaffing: 3,
        isArchived: false,
        expirations: [
          { kind: 'inspection', expiresOn: '2026-12-01', standing: 'expired', daysRemaining: -4 },
          { kind: 'warranty', expiresOn: '2029-06-30', standing: 'current', daysRemaining: 937 },
        ],
      },
      { id: 'a-2', unitNumber: 'U-9', name: null, minStaffing: 1, isArchived: false, expirations: [] },
    ];
  });

  afterEach(() => {
    store.apparatusList = [];
  });

  it("shows each unit's graded dates under an Expirations column", () => {
    renderWithRouter(<ApparatusListPage />);

    expect(screen.getByRole('columnheader', { name: 'Expirations' })).toBeInTheDocument();
    const [, e2, u9] = screen.getAllByRole('row');
    expect(e2).toHaveTextContent('Inspection Dec 1, 2026Expired 4 days ago');
    expect(e2).not.toHaveTextContent('Warranty');
    expect(u9).toHaveTextContent('None recorded');
  });
});

describe('ApparatusListPage empty fleet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set(['apparatus.create']);
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.apparatusList = [];
  });

  it('explains what an apparatus record is for on a fresh install', () => {
    renderWithRouter(<ApparatusListPage />);
    expect(screen.getByRole('heading', { name: 'No apparatus yet' })).toBeInTheDocument();
    expect(screen.getByText(/Add each vehicle your department runs/)).toBeInTheDocument();
  });

  it('reads as a search miss, not a first run, while a search is applied', async () => {
    renderWithRouter(<ApparatusListPage />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Search by unit number, name, or VIN' }), 'zz');
    expect(screen.getByRole('heading', { name: 'No Apparatus Found' })).toBeInTheDocument();
    expect(screen.getByText(/No apparatus match your search or filters/)).toBeInTheDocument();
    expect(screen.queryByText(/Add each vehicle your department runs/)).not.toBeInTheDocument();
  });
});

describe('ApparatusListPage NFPA department switch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set();
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
  });

  it('is not offered to an apparatus manager who cannot change settings', () => {
    grantedPermissions = new Set(['apparatus.manage']);
    renderWithRouter(<ApparatusListPage />);
    expect(screen.queryByRole('switch', { name: 'NFPA Compliance' })).not.toBeInTheDocument();
  });

  it('is offered to a settings administrator', () => {
    grantedPermissions = new Set(['settings.manage']);
    renderWithRouter(<ApparatusListPage />);
    expect(screen.getByRole('switch', { name: 'NFPA Compliance' })).toBeChecked();
  });
});

// The dashboard's fleet-readiness tiles link here with a filter in the query
// string and say "View filtered results"; the list used to ignore it and open
// the whole fleet.
describe('ApparatusListPage dashboard tile filters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    grantedPermissions = new Set(['apparatus.manage']);
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.apparatusList = [
      {
        id: 'a-1',
        unitNumber: 'E-2',
        name: 'Pumper',
        minStaffing: 3,
        isArchived: false,
        hasDeficiency: true,
        expirations: [],
      },
    ];
  });

  afterEach(() => {
    store.apparatusList = [];
    window.history.pushState({}, '', '/');
  });

  const lastFilters = () => store.setFilters.mock.lastCall?.[0] as Record<string, unknown> | undefined;

  it.each([
    ['serviceStatus=unavailable', { serviceStatus: 'unavailable' }, 'out of service or in maintenance'],
    ['hasDeficiency=true', { hasDeficiency: true }, 'unresolved equipment deficiency'],
    ['inspection=overdue', { inspection: 'overdue' }, 'inspection has expired'],
  ])('applies ?%s and says so', async (query, expected, banner) => {
    window.history.pushState({}, '', `/apparatus?${query}`);
    renderWithRouter(<ApparatusListPage />);

    await waitFor(() => expect(lastFilters()).toMatchObject({ isArchived: false, ...expected }));
    expect(screen.getByText(new RegExp(banner))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View E-2' })).toBeInTheDocument();
  });

  it('clears the filter from the URL and the request', async () => {
    window.history.pushState({}, '', '/apparatus?hasDeficiency=true');
    renderWithRouter(<ApparatusListPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Clear filter: Unresolved deficiency' }));

    await waitFor(() => expect(lastFilters()).toMatchObject({ hasDeficiency: undefined }));
    expect(window.location.search).toBe('');
    expect(screen.queryByText(/unresolved equipment deficiency/)).not.toBeInTheDocument();
  });

  it('ignores a value no tile sends', async () => {
    window.history.pushState({}, '', '/apparatus?hasDeficiency=yes&serviceStatus=broken');
    renderWithRouter(<ApparatusListPage />);

    await waitFor(() => expect(store.setFilters).toHaveBeenCalled());
    expect(lastFilters()).toEqual({
      isArchived: false,
      apparatusTypeId: undefined,
      statusId: undefined,
      search: undefined,
      serviceStatus: undefined,
      hasDeficiency: undefined,
      inspection: undefined,
    });
    expect(screen.queryByRole('button', { name: /Clear filter:/ })).not.toBeInTheDocument();
  });
});

// DASH-38 (owner decision 2026-11-01): no apparatus maintenance page; the fleet
// board carries the dashboard's "Maintenance due" figure. The tile counts the
// fleet summary's maintenanceDueSoon, which already includes overdue work, and
// links here as ?maintenance=due.
describe('ApparatusListPage maintenance due', () => {
  const dueRows = [
    {
      id: 'm-1',
      apparatusId: 'a-1',
      apparatusUnitNumber: 'E-1',
      maintenanceTypeName: 'Pump test',
      dueDate: '2026-11-20',
      dueMileage: null,
      dueHours: null,
      isOverdue: false,
    },
    {
      id: 'm-2',
      apparatusId: 'a-2',
      apparatusUnitNumber: 'L-3',
      maintenanceTypeName: 'Aerial inspection',
      dueDate: '2026-10-01',
      dueMileage: null,
      dueHours: null,
      isOverdue: true,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMaintenanceDue.mockReset();
    mockGetMaintenanceDue.mockResolvedValue(dueRows);
    grantedPermissions = new Set(['apparatus.manage']);
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.fleetSummary = { ...store.fleetSummary, maintenanceDueSoon: 2, maintenanceOverdue: 1 };
  });

  afterEach(() => {
    store.fleetSummary = { ...store.fleetSummary, maintenanceDueSoon: 0, maintenanceOverdue: 0 };
    window.history.pushState({}, '', '/');
  });

  it("shows the tile's own figure in the summary, without adding the overdue share twice", () => {
    renderWithRouter(<ApparatusListPage />);

    // Named by its visible words first, then where it goes, so voice control's
    // "click Maintenance Due" finds it (WCAG 2.5.3).
    expect(screen.getByRole('link', { name: /^Maintenance Due\s*2\b.*Show the maintenance due$/ })).toHaveAttribute(
      'href',
      '/apparatus?maintenance=due'
    );
  });

  it('lists every item the tile counted when opened from the dashboard', async () => {
    window.history.pushState({}, '', '/apparatus?maintenance=due');

    renderWithRouter(<ApparatusListPage />);

    expect(await screen.findByText('Pump test')).toBeInTheDocument();
    expect(mockGetMaintenanceDue).toHaveBeenCalledExactlyOnceWith({ daysAhead: 30, includeOverdue: true });
    expect(screen.getByText(/2 maintenance items due in the next 30 days or overdue/)).toBeInTheDocument();
    expect(screen.getByText('Aerial inspection')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  });

  it('does not load the list without the filter', async () => {
    renderWithRouter(<ApparatusListPage />);

    await screen.findByText('Total Fleet');
    expect(mockGetMaintenanceDue).not.toHaveBeenCalled();
  });

  it('clears the filter', async () => {
    window.history.pushState({}, '', '/apparatus?maintenance=due');
    renderWithRouter(<ApparatusListPage />);
    await screen.findByText('Pump test');

    await userEvent.click(screen.getByRole('button', { name: 'Clear filter: Maintenance due' }));

    await waitFor(() => expect(window.location.search).toBe(''));
    expect(screen.queryByText('Pump test')).not.toBeInTheDocument();
  });
});

describe('ApparatusListPage when something could not be loaded', () => {
  const summary = store.fleetSummary;

  beforeEach(() => {
    grantedPermissions = new Set(['apparatus.manage']);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockImplementation((permission: string) => grantedPermissions.has(permission));
    localStorage.setItem('has_session', 'true');
    store.apparatusList = [];
  });

  afterEach(() => {
    store.listFailed = false;
    store.fleetSummary = summary;
    store.apparatusList = [];
  });

  it('says the list could not be loaded instead of inviting a first vehicle', async () => {
    store.listFailed = true;
    renderWithRouter(<ApparatusListPage />);
    expect(await screen.findByText('The apparatus list could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No apparatus yet')).not.toBeInTheDocument();
  });

  it('shows no fleet figures rather than a fleet of nothing', async () => {
    store.fleetSummary = null;
    renderWithRouter(<ApparatusListPage />);
    await screen.findByText('Total Fleet');
    expect(screen.getAllByText('—')).toHaveLength(6);
  });

  it('names a vehicle by whatever part of its make is on file', async () => {
    store.apparatusList = [
      {
        id: 'a',
        unitNumber: 'E-1',
        make: 'Pierce',
        model: null,
        year: null,
        minStaffing: 4,
        currentMileage: 0,
        expirations: [],
      },
    ];
    renderWithRouter(<ApparatusListPage />);
    expect(await screen.findByText('Pierce')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: /^(Mileage )?0$/ })).toBeInTheDocument();
  });
});
