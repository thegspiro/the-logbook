import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';

// Only useParams: the page's Breadcrumbs and back link want the real router.
const useParamsMock = vi.fn<() => { id?: string }>();
vi.mock('react-router', async () => ({
  ...(await vi.importActual<typeof import('react-router')>('react-router')),
  useParams: () => useParamsMock(),
}));

const storeState = {
  selectedFacility: null as Record<string, unknown> | null,
  isLoadingDetail: false,
  detailLoadError: null as 'not_found' | 'failed' | null,
  facilityTypes: [],
  facilityStatuses: [],
  loadFacilityDetail: vi.fn(),
  loadLookupData: vi.fn(),
  archiveFacility: vi.fn(),
  restoreFacility: vi.fn(),
  clearSelectedFacility: vi.fn(),
};

vi.mock('../store/facilitiesStore', () => ({
  useFacilitiesStore: () => storeState,
}));
vi.mock('../hooks/useFacilitiesAccess', () => ({
  useFacilitiesAccess: () => ({
    canManage: true,
    canCreate: true,
    canCreateSubresources: true,
    canEdit: true,
    canDelete: true,
    canMaintenance: true,
    canViewSensitive: true,
  }),
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: toastError } }));

const facilityFixture = {
  id: 'f1',
  organizationId: 'org-1',
  name: 'Station 1',
  facilityNumber: 'STN-001',
  isArchived: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

import FacilityDetailPage from './FacilityDetailPage';

describe('FacilityDetailPage — renders only the routed facility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeState.selectedFacility = null;
    storeState.isLoadingDetail = false;
    storeState.detailLoadError = null;
  });

  it('does not render a facility the route did not ask for', () => {
    // The store is shared and can still hold the previous facility on the
    // first render, before the effect swaps it. Rendering it would put
    // another station's name, address and a working Archive button under
    // this URL.
    useParamsMock.mockReturnValue({ id: 'f2' });
    storeState.selectedFacility = facilityFixture;

    renderWithRouter(<FacilityDetailPage />);

    expect(screen.queryByText('Station 1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Archive/ })).not.toBeInTheDocument();
  });

  it('renders the facility the route asked for', () => {
    useParamsMock.mockReturnValue({ id: 'f1' });
    storeState.selectedFacility = facilityFixture;

    renderWithRouter(<FacilityDetailPage />);

    expect(screen.getByText('Station 1')).toBeInTheDocument();
  });
});

describe('FacilityDetailPage — section navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useParamsMock.mockReturnValue({ id: 'f1' });
    storeState.selectedFacility = facilityFixture;
    storeState.isLoadingDetail = false;
  });

  // The open section differed from the other thirteen only by its colour.
  it('marks the open section as current', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FacilityDetailPage />);
    const nav = screen.getByRole('navigation', { name: 'Facility sections' });

    expect(within(nav).getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'true');
    expect(within(nav).getByRole('button', { name: 'Rooms' })).not.toHaveAttribute('aria-current');

    await user.click(within(nav).getByRole('button', { name: 'Rooms' }));
    expect(within(nav).getByRole('button', { name: 'Rooms' })).toHaveAttribute('aria-current', 'true');
    expect(within(nav).getByRole('button', { name: 'Overview' })).not.toHaveAttribute('aria-current');
  });
});

describe('FacilityDetailPage — when the facility does not load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useParamsMock.mockReturnValue({ id: 'f1' });
    storeState.selectedFacility = null;
    storeState.isLoadingDetail = false;
    storeState.detailLoadError = null;
  });

  it('says not found only for a 404, with no retry', () => {
    storeState.detailLoadError = 'not_found';

    renderWithRouter(<FacilityDetailPage />);

    expect(screen.getByText('Facility not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('says any other failure could not be loaded, and retries the same facility', async () => {
    storeState.detailLoadError = 'failed';
    const user = userEvent.setup();

    renderWithRouter(<FacilityDetailPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('This facility could not be loaded.');
    expect(screen.queryByText('Facility not found')).not.toBeInTheDocument();
    storeState.loadFacilityDetail.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(storeState.loadFacilityDetail).toHaveBeenCalledTimes(1);
    expect(storeState.loadFacilityDetail).toHaveBeenCalledWith('f1');
  });
});

describe('FacilityDetailPage — status in the header', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useParamsMock.mockReturnValue({ id: 'f1' });
    storeState.isLoadingDetail = false;
    storeState.detailLoadError = null;
    storeState.selectedFacility = {
      ...facilityFixture,
      statusRecord: { id: 's1', name: 'Operational', color: '#16a34a' },
    };
  });

  // The colour is the department's, stored as data: "Operational" painted in
  // its own #16a34a on a tint of itself measured 2.87:1. It stays as a dot,
  // and the label takes the theme's text colour, as on the dashboard.
  it('paints the label in the theme text colour, keeping the status colour off the text', () => {
    renderWithRouter(<FacilityDetailPage />);

    const label = screen.getByText('Operational');
    expect(label).toHaveClass('text-theme-text-primary');
    expect(label.style.color).toBe('');
    expect(label.innerHTML).toContain('background-color: rgb(22, 163, 74)');
  });
});

describe('FacilityDetailPage — archiving', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useParamsMock.mockReturnValue({ id: 'f1' });
    storeState.selectedFacility = facilityFixture;
    storeState.isLoadingDetail = false;
    storeState.detailLoadError = null;
    storeState.archiveFacility.mockReset();
    storeState.archiveFacility.mockResolvedValue(undefined);
  });

  it('asks first, and does nothing when the answer is to keep it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FacilityDetailPage />);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(storeState.archiveFacility).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive facility' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(storeState.archiveFacility).toHaveBeenCalledWith('f1');
  });

  it('says why the server refused', async () => {
    storeState.archiveFacility.mockRejectedValue({
      response: { status: 400, data: { detail: 'Apparatus are still stationed here' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<FacilityDetailPage />);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive facility' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('Apparatus are still stationed here'));
  });
});
