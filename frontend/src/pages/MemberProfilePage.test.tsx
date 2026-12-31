/**
 * A member profile is a directory card: the contact details a colleague is
 * meant to be able to look up. The gear a member signed for is not part of
 * that — it is quartermaster business, and it used to be rendered (and
 * fetched) for anyone who opened the page, because the section was gated on
 * "is the inventory module enabled" alone. `inventory.view` cannot be the gate
 * either: every member holds it as part of the baseline Member position.
 */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../test/utils';
import type { UserWithRoles } from '../types/role';
import type { memberStatusService } from '../services/api';
import { UserStatus } from '../constants/enums';
import { formatDate } from '../utils/dateFormatting';

const VIEWER_ID = 'viewer-1';
const TARGET_ID = 'target-2';

let routeUserId = TARGET_ID;
let grantedPermissions: string[] = [];
const mockNavigate = vi.fn();

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useParams: () => ({ userId: routeUserId }),
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: VIEWER_ID },
    // Honours module wildcards as the real store does, so a `users.*` grant
    // reaches every `users.<action>` check the page makes.
    checkPermission: (permission: string) =>
      grantedPermissions.includes(permission) || grantedPermissions.includes(`${permission.split('.')[0] ?? ''}.*`),
  }),
}));

// The shift history has its own suite (MyHoursSummary.test.tsx); here it only
// needs to show whose history the profile asked for.
vi.mock('./scheduling/MyHoursSummary', () => ({
  MyHoursSummary: ({ memberId }: { memberId?: string }) => <div data-testid="shift-history">{memberId}</div>,
}));

vi.mock('../modules/membership/components/MemberIdCardsPanel', () => ({
  MemberIdCardsPanel: () => null,
}));

// Each eligibility card has its own suite; here they only need to show
// which of the two the profile put in front of this viewer.
vi.mock('../components/member-profile/ElectionEligibilityCard', () => ({
  ElectionEligibilityCard: ({ refreshKey }: { refreshKey?: number }) => (
    <div data-testid="election-eligibility-card" data-refresh-key={refreshKey} />
  ),
}));
vi.mock('../components/member-profile/ClearanceSection', () => ({
  ClearanceSection: ({ isSelf }: { isSelf: boolean }) => (
    <div data-testid="clearance-section">{isSelf ? 'own' : 'other'}</div>
  ),
}));
vi.mock('../components/member-profile/VotingEligibilitySection', () => ({
  VotingEligibilitySection: ({ onSaved }: { onSaved?: () => void }) => (
    <div data-testid="voting-eligibility-section">
      <button type="button" onClick={onSaved}>
        save an override
      </button>
    </div>
  ),
}));

// Pin the department timezone so assigned-date formatting is stable and does
// not depend on the org-settings store the page normally reads it from.
vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

const getUserInventory = vi.fn();
const getEnabledModules = vi.fn();
const getRecords = vi.fn((..._args: unknown[]) => Promise.resolve([] as unknown[]));
const getUserWithRoles = vi.fn();
const getComplianceSummary = vi.fn(() => Promise.resolve(null as unknown));
const getMemberRequirements = vi.fn(() => Promise.resolve({ requirements_detail: [] as unknown[] }));
const setMyProfileVisibility = vi.fn();
const checkContactInfoEnabled = vi.fn();
const reactivateMember = vi.fn();
const anonymizeMember = vi.fn();
const getServiceHistory = vi.fn();
const replaceServicePeriods = vi.fn();
const getSupervisor = vi.fn();
const changeStatus = vi.fn();
const toastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: (...args: unknown[]) => toastSuccess(...args) as unknown, error: vi.fn() },
}));
// No recorded change by default, so the reason control stays out of the way of
// tests that are not about it.
const getStatusChange = vi.fn<typeof memberStatusService.getStatusChange>(() =>
  Promise.resolve({ user_id: TARGET_ID, status: 'active', status_changed_at: null, status_change_reason: null })
);
const getMemberLeaves = vi.fn<typeof memberStatusService.getMemberLeaves>(() => Promise.resolve([]));
// No department tiers by default, so the profile uses the built-in labels.
const getTierNames = vi.fn<typeof memberStatusService.getTierNames>(() => Promise.resolve([]));
const updateContactInfo = vi.fn();
const updateUserProfile = vi.fn();
const deletePhoto = vi.fn();
let nfcIdCardsConnected = false;

vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({
    connected: new Set(nfcIdCardsConnected ? ['nfc-id-cards'] : []),
    loading: false,
    isConnected: (type: string) => type === 'nfc-id-cards' && nfcIdCardsConnected,
  }),
}));

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    ranks: [],
    rankOptions: [],
    loading: false,
    refetch: vi.fn(),
    formatRank: (code: string | null | undefined) => (code === 'captain' ? 'Captain' : (code ?? '')),
  }),
}));

vi.mock('../services/api', () => ({
  userService: {
    getUserWithRoles: (...args: unknown[]) => getUserWithRoles(...args) as unknown,
    getUserConsents: () => Promise.resolve([]),
    checkContactInfoEnabled: (...args: unknown[]) => checkContactInfoEnabled(...args) as unknown,
    getMyProfileVisibility: () =>
      Promise.resolve({ email: true, personal_email: false, phone: true, mobile: true, address: false }),
    setMyProfileVisibility: (...args: unknown[]) => setMyProfileVisibility(...args) as unknown,
    updateContactInfo: (...args: unknown[]) => updateContactInfo(...args) as unknown,
    updateUserProfile: (...args: unknown[]) => updateUserProfile(...args) as unknown,
    deletePhoto: (...args: unknown[]) => deletePhoto(...args) as unknown,
  },
  organizationService: {
    getEnabledModules: () => getEnabledModules() as unknown,
  },
  trainingService: {
    getRecords: (...args: unknown[]) => getRecords(...args) as unknown,
    getComplianceSummary: () => getComplianceSummary() as unknown,
  },
  trainingModuleConfigService: {
    getMemberRequirements: () => getMemberRequirements() as unknown,
    getMyTraining: () => getMemberRequirements() as unknown,
  },
  inventoryService: {
    getUserInventory: (...args: unknown[]) => getUserInventory(...args) as unknown,
  },
  memberStatusService: {
    getMemberLeaves: (...args: Parameters<typeof getMemberLeaves>) => getMemberLeaves(...args),
    reactivateMember: (...args: unknown[]) => reactivateMember(...args) as unknown,
    anonymizeMember: (...args: unknown[]) => anonymizeMember(...args) as unknown,
    getServiceHistory: (...args: unknown[]) => getServiceHistory(...args) as unknown,
    replaceServicePeriods: (...args: unknown[]) => replaceServicePeriods(...args) as unknown,
    getSupervisor: (...args: unknown[]) => getSupervisor(...args) as unknown,
    changeStatus: (...args: unknown[]) => changeStatus(...args) as unknown,
    getStatusChange: (...args: Parameters<typeof getStatusChange>) => getStatusChange(...args),
    getTierNames: (...args: Parameters<typeof getTierNames>) => getTierNames(...args),
    updateStatusChangeReason: () => Promise.reject(new Error('not used here')),
  },
  // The Qualifications card reads both on mount, for anyone who manages
  // members or training.
  memberQualificationService: {
    list: () => Promise.resolve([]),
  },
  qualificationCatalogueService: {
    get: () => Promise.resolve({ built_in: [], department: [] }),
  },
}));

// No event attendance requirements by default.
const getMemberEventProgress = vi.fn((..._args: unknown[]) => Promise.resolve([] as unknown[]));
vi.mock('../services/trainingServices', () => ({
  complianceConfigService: {
    getMemberEventProgress: (...args: unknown[]) => getMemberEventProgress(...args),
  },
}));

vi.mock('../modules/admin-hours/services/api', () => ({
  adminHoursEntryService: { getSummary: () => Promise.resolve(null) },
  adminHoursComplianceService: { getUserCompliance: () => Promise.resolve([]) },
}));

const targetUser: UserWithRoles = {
  id: TARGET_ID,
  organization_id: 'org-1',
  username: 'jdoe',
  first_name: 'Jane',
  last_name: 'Doe',
  status: UserStatus.ACTIVE,
  roles: [],
};

/** Open the page on one of its tabs, as a link with `?tab=` does. */
const openAt = (tab: string) => window.history.replaceState({}, '', `/?tab=${tab}`);
beforeEach(() => window.history.replaceState({}, '', '/'));

// Imported after the mocks so the page picks them up.
const { MemberProfilePage } = await import('./MemberProfilePage');

describe('MemberProfilePage assigned inventory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(targetUser);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getServiceHistory.mockReset();
    getServiceHistory.mockResolvedValue(RETURNED_HISTORY);
    getEnabledModules.mockResolvedValue({ enabled_modules: ['inventory'] });
    getUserInventory.mockResolvedValue({
      permanent_assignments: [
        {
          assignment_id: 'a-1',
          item_name: 'Turnout Coat',
          serial_number: 'SN-1',
          asset_tag: null,
          condition: 'Good',
          assigned_date: '2026-01-05T00:00:00Z',
        },
      ],
    });
  });

  it('hides a colleague’s gear from a member without inventory.manage', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    await waitFor(() => expect(getEnabledModules).toHaveBeenCalled());
    // Let the module-enabled state settle; the inventory fetch would fire on
    // the commit that follows it.
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());

    expect(screen.queryByText('Assigned Inventory')).not.toBeInTheDocument();
    expect(screen.queryByText('Turnout Coat')).not.toBeInTheDocument();
    // The section is not merely hidden — the read never leaves the browser.
    expect(getUserInventory).not.toHaveBeenCalled();
  });

  it('shows a colleague’s gear to a quartermaster', async () => {
    grantedPermissions = ['inventory.manage'];

    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Assigned Inventory')).toBeInTheDocument();
    expect(await screen.findByText('Turnout Coat')).toBeInTheDocument();
    expect(getUserInventory).toHaveBeenCalledWith(TARGET_ID);
  });

  it('shows a member their own gear without any inventory permission', async () => {
    routeUserId = VIEWER_ID;

    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Assigned Inventory')).toBeInTheDocument();
    // Wait for an item, not just the heading, before asserting the fetch. The
    // heading renders on the commit where `inventoryModuleEnabled` flips true;
    // the effect that calls `getUserInventory` runs after that commit, so
    // asserting here on the heading alone races the fetch and intermittently
    // sees zero calls. An item cannot appear until the response has landed.
    expect(await screen.findByText('Turnout Coat')).toBeInTheDocument();
    expect(getUserInventory).toHaveBeenCalledWith(VIEWER_ID);
  });

  it('lists everything the member holds, with its real category and a readable condition', async () => {
    grantedPermissions = ['inventory.manage'];
    getUserInventory.mockResolvedValue({
      permanent_assignments: [
        {
          assignment_id: 'a-1',
          item_id: 'i-1',
          item_name: 'Turnout Coat',
          serial_number: 'SN-1',
          condition: 'out_of_service',
          assigned_date: '2026-01-05T00:00:00Z',
          category_name: 'Turnout Gear',
        },
      ],
      active_checkouts: [
        {
          checkout_id: 'c-1',
          item_id: 'i-2',
          item_name: 'Thermal Camera',
          checked_out_at: '2026-01-06T00:00:00Z',
          is_overdue: true,
        },
      ],
      issued_items: [
        {
          issuance_id: 's-1',
          item_id: 'i-3',
          item_name: 'Duty Shirt',
          quantity_issued: 3,
          issued_at: '2026-01-07T00:00:00Z',
          category_name: 'Uniforms',
        },
      ],
    });
    openAt('equipment');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Turnout Gear')).toBeInTheDocument();
    expect(screen.getByText('Out of Service')).toBeInTheDocument();
    const camera = screen.getByRole('row', { name: /Thermal Camera/ });
    expect(within(camera).getByText('Checked out, overdue')).toBeInTheDocument();
    expect(screen.getByText('Duty Shirt × 3')).toBeInTheDocument();
  });

  it('says the gear could not be loaded rather than that there is none', async () => {
    grantedPermissions = ['inventory.manage'];
    getUserInventory.mockRejectedValue(new Error('offline'));
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText("Couldn't load this member's equipment.")).toBeInTheDocument();
    expect(screen.queryByText('No equipment is assigned to this member.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Equipment held/ })).not.toBeInTheDocument();
  });
});

describe('MemberProfilePage position badges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getUserWithRoles.mockReset();
  });

  // The seeded Firefighter position is the rank's twin; the header already
  // names the rank, so the badge said the same word a second time.
  it('leaves out the position that mirrors a rank', async () => {
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      roles: [
        { id: 'role-member', name: 'Member', slug: 'member', is_system: true, mirrors_rank: false },
        { id: 'role-firefighter', name: 'Firefighter', slug: 'firefighter', is_system: true, mirrors_rank: true },
        { id: 'role-secretary', name: 'Secretary', slug: 'secretary', is_system: true, mirrors_rank: false },
      ],
    });
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.getByText('Secretary')).toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(screen.queryByText('Firefighter')).not.toBeInTheDocument();
  });

  // Jane: the treasurer who also serves on the history committee holds two
  // different kinds of thing, and one row of chips said otherwise.
  it('shows offices and committees apart, and leaves out the baseline member position', async () => {
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      roles: [
        { id: 'role-member', name: 'Member', slug: 'member', is_system: true, mirrors_rank: false, kind: 'system' },
        {
          id: 'role-treasurer',
          name: 'Treasurer',
          slug: 'treasurer',
          is_system: true,
          mirrors_rank: false,
          kind: 'office',
        },
        {
          id: 'role-history',
          name: 'History Committee',
          slug: 'history_committee',
          is_system: true,
          mirrors_rank: false,
          kind: 'committee',
        },
      ],
    });
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.getByText('Offices')).toBeInTheDocument();
    expect(screen.getByText('Treasurer')).toBeInTheDocument();
    expect(screen.getByText('Committees')).toBeInTheDocument();
    expect(screen.getByText('History Committee')).toBeInTheDocument();
    expect(screen.queryByText('Member')).not.toBeInTheDocument();
  });

  // Owner decision 2026-11-06: offices given up are kept, with their dates,
  // beside the ones held now.
  it('lists the positions the member held earlier', async () => {
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      roles: [],
      past_positions: [
        {
          id: 'term-1',
          position_id: 'role-treasurer',
          name: 'Treasurer',
          kind: 'office',
          started_on: '2023-03-04',
          started_precision: 'day',
          started_circa: false,
          ended_on: '2025-01-02',
          ended_precision: 'day',
          ended_circa: false,
        },
      ],
    });
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.getByText('Earlier positions (1)')).toBeInTheDocument();
    expect(screen.getByText('Treasurer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /earlier position/ })).not.toBeInTheDocument();
  });

  it('lets the historian add one, without managing members', async () => {
    grantedPermissions = ['history.manage'];
    getEnabledModules.mockResolvedValue({ enabled_modules: ['history'] });
    getUserWithRoles.mockResolvedValue({ ...targetUser, roles: [], past_positions: [] });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('button', { name: 'Add earlier position' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change status/ })).not.toBeInTheDocument();
  });

  it('offers the historian nothing while the History module is off', async () => {
    grantedPermissions = ['history.manage', 'inventory.manage'];
    getEnabledModules.mockResolvedValue({ enabled_modules: ['inventory'] });
    getUserWithRoles.mockResolvedValue({ ...targetUser, roles: [], past_positions: [] });
    getUserInventory.mockResolvedValue({ permanent_assignments: [], active_checkouts: [], issued_items: [] });
    renderWithRouter(<MemberProfilePage />);

    // This heading shows once the modules are known.
    expect(await screen.findByText('Assigned Inventory')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add earlier position' })).not.toBeInTheDocument();
  });
});

const shareNothing = {
  email: false,
  personal_email: false,
  phone: false,
  mobile: false,
  address: false,
};

/** What the backend hands a plain colleague: contact block blanked, choice object nulled. */
const redactedColleague: UserWithRoles = {
  ...targetUser,
  rank: 'captain',
  membership_type: 'life',
  station: 'Station 6',
  platoon: 'B',
  hire_date: '2019-03-02',
  // GET /users/{id}/with-roles sends the credited-service date beside the
  // hire date; for a member who never left they are the same day.
  service_since: '2019-03-02',
  profile_visibility: null,
};

/** Five years, a gap, then back since 2024 with the clock restarted. */
const RETURNED_HISTORY = {
  user_id: TARGET_ID,
  hire_date: '2015-09-24',
  periods: [
    {
      id: 'p1',
      start_date: '2015-09-24',
      start_is_hire_date: true,
      end_date: '2020-09-24',
      separation_status: 'dropped_voluntary',
      counts_toward_service: false,
      notes: null,
      days: 1827,
    },
    {
      id: 'p2',
      start_date: '2024-09-24',
      start_is_hire_date: false,
      end_date: null,
      separation_status: null,
      counts_toward_service: true,
      notes: null,
      days: 730,
    },
  ],
  credited_days: 730,
  credited_years: 2,
  prior_days: 1827,
  effective_service_start: '2024-09-24',
  is_recorded: true,
  is_estimated: false,
  default_rejoin_credit: 'continue',
};

// W10: the leaves endpoint serves a member's own, or anyone's to
// members.manage, and answered every other profile view with a 403.
describe('MemberProfilePage leaves of absence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(targetUser);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
  });

  it('does not ask for a colleague’s leaves without members.manage', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    await waitFor(() => expect(getEnabledModules).toHaveBeenCalled());

    expect(getMemberLeaves).not.toHaveBeenCalled();
  });

  it('asks for a colleague’s leaves with members.manage', async () => {
    grantedPermissions = ['members.manage'];

    renderWithRouter(<MemberProfilePage />);

    await waitFor(() => expect(getMemberLeaves).toHaveBeenCalledWith(TARGET_ID));
  });

  it('asks for the member’s own leaves', async () => {
    routeUserId = VIEWER_ID;

    renderWithRouter(<MemberProfilePage />);

    await waitFor(() => expect(getMemberLeaves).toHaveBeenCalledWith(VIEWER_ID));
  });

  // `active_only` drops cancelled leaves, not ones outside their dates, so a
  // leave starting next month and one that ended years ago both arrive here.
  // Every one used to be badged "Active", while the Waivers screen reading the
  // same rows called them Future and Expired.
  it('labels each leave by its dates, as the Waivers screen does', async () => {
    routeUserId = VIEWER_ID;
    const leave = {
      organization_id: 'org-1',
      user_id: VIEWER_ID,
      leave_type: 'medical',
      granted_by: null,
      granted_at: null,
      active: true,
      exempt_from_training_waiver: false,
      linked_training_waiver_id: null,
      created_at: null,
      updated_at: null,
    };
    getMemberLeaves.mockResolvedValue([
      { ...leave, id: 'l-future', reason: 'Starts later', start_date: '2099-01-01', end_date: '2099-02-01' },
      { ...leave, id: 'l-past', reason: 'Long over', start_date: '2000-01-01', end_date: '2000-02-01' },
      { ...leave, id: 'l-now', reason: 'Under way', start_date: '2000-01-01', end_date: '2099-12-31' },
      { ...leave, id: 'l-open', reason: 'No end', start_date: '2000-01-01', end_date: null },
    ]);

    renderWithRouter(<MemberProfilePage />);

    // The cards render in the order the API returned them, so the badges do
    // too: one per leave, read off in sequence.
    await screen.findByText('No end');
    const badges = screen.getAllByText(/^(Future|Expired|Active|Permanent)$/).map((el) => el.textContent);
    expect(badges).toEqual(['Future', 'Expired', 'Active', 'Permanent']);
  });
});

describe('MemberProfilePage membership and privacy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(redactedColleague);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    nfcIdCardsConnected = false;
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getUserInventory.mockResolvedValue({ permanent_assignments: [] });
    setMyProfileVisibility.mockReset();
    setMyProfileVisibility.mockImplementation((v: unknown) => Promise.resolve(v));
    getServiceHistory.mockReset();
    getServiceHistory.mockResolvedValue(RETURNED_HISTORY);
    getSupervisor.mockReset();
    getSupervisor.mockResolvedValue({
      member_id: TARGET_ID,
      current: {
        id: 'a1',
        supervisor_id: 'chief',
        supervisor_name: 'Pat Chief',
        starts_on: '2026-01-01',
        ends_on: null,
        created_at: null,
      },
      history: [],
    });
    changeStatus.mockReset();
    changeStatus.mockResolvedValue({ user_id: TARGET_ID, previous_status: 'dropped_voluntary', new_status: 'active' });
    getStatusChange.mockReset();
    getStatusChange.mockResolvedValue({
      user_id: TARGET_ID,
      status: 'active',
      status_changed_at: null,
      status_change_reason: null,
    });
  });

  it('shows a members-manager the reason for the last status change', async () => {
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.DROPPED_VOLUNTARY });
    getStatusChange.mockResolvedValue({
      user_id: TARGET_ID,
      status: 'dropped_voluntary',
      status_changed_at: '2026-10-01T15:00:00Z',
      status_change_reason: 'Moved out of the district',
    });
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Moved out of the district')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit status change reason' })).toBeInTheDocument();
  });

  it('does not ask a colleague for the status change reason', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Captain · Life member')).toBeInTheDocument();
    expect(getStatusChange).not.toHaveBeenCalled();
  });

  it('describes a colleague by rank and member type, not employment status', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Captain · Life member')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Membership' })).toBeInTheDocument();
    expect(screen.getByText('Station 6')).toBeInTheDocument();
    expect(screen.getByText('Member since')).toBeInTheDocument();
    expect(screen.queryByText('Employment')).not.toBeInTheDocument();
    // An ordinary active status is leadership's concern, not a badge for colleagues.
    expect(screen.queryByText('active')).not.toBeInTheDocument();
    expect(screen.queryByText('Status')).not.toBeInTheDocument();
  });

  it('says so when an operational member no longer rides', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, member_class: 'operational', no_longer_rides: true });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('No longer rides')).toBeInTheDocument();
  });

  it('shows since when a Life member has been retired, in place of not riding', async () => {
    getUserWithRoles.mockResolvedValue({
      ...redactedColleague,
      member_class: 'operational',
      no_longer_rides: true,
      retired_on: '2026-01-31',
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Retired since Jan 31, 2026')).toBeInTheDocument();
    expect(screen.queryByText('No longer rides')).not.toBeInTheDocument();
  });

  it('gives a colleague the directory card alone: no redacted address, figures, list or tabs', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.queryByText('Address')).not.toBeInTheDocument();
    expect(screen.queryByText('No address on file.')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'At a glance' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Needs attention' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('does not offer a colleague ID card to a plain member', async () => {
    grantedPermissions = ['members.view', 'users.view'];
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.queryByRole('link', { name: 'ID Card' })).not.toBeInTheDocument();
  });

  it.each(['members.manage', 'members.manage_id_cards'])(
    'offers a colleague ID card to a holder of %s',
    async (permission) => {
      grantedPermissions = [permission];
      renderWithRouter(<MemberProfilePage />);

      expect(await screen.findByRole('link', { name: 'ID Card' })).toHaveAttribute(
        'href',
        `/members/${TARGET_ID}/id-card`
      );
    }
  );

  it('offers every member their own ID card', async () => {
    routeUserId = VIEWER_ID;
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, id: VIEWER_ID });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('link', { name: 'ID Card' })).toHaveAttribute(
      'href',
      `/members/${VIEWER_ID}/id-card`
    );
  });

  it('shows an address the member chose to share', async () => {
    getUserWithRoles.mockResolvedValue({
      ...redactedColleague,
      address_street: '12 Ladder Lane',
      address_city: 'Oakville',
      address_state: 'VA',
      address_zip: '22046',
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText(/12 Ladder Lane/)).toBeInTheDocument();
    expect(screen.getByText('Address')).toBeInTheDocument();
  });

  it('shows a shared address that has only a ZIP code', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, address_zip: '22046' });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText(/22046/)).toBeInTheDocument();
    expect(screen.getByText('Address')).toBeInTheDocument();
    expect(screen.queryByText('No address on file.')).not.toBeInTheDocument();
  });

  it('still badges a member who is not active', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.SUSPENDED });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Suspended')).toBeInTheDocument();
  });

  it('lets a member flip what colleagues see, saving the whole choice each time', async () => {
    routeUserId = VIEWER_ID;
    getUserWithRoles.mockResolvedValue({
      ...redactedColleague,
      id: VIEWER_ID,
      email: 'jdoe@example.com',
      address_street: '12 Ladder Lane',
      address_city: 'Oakville',
      profile_visibility: shareNothing,
    });
    renderWithRouter(<MemberProfilePage />);

    const addressSwitch = await screen.findByRole('switch', { name: 'Mailing address visibility' });
    expect(addressSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Email visibility' })).toBeInTheDocument();

    await userEvent.click(addressSwitch);

    await waitFor(() => expect(setMyProfileVisibility).toHaveBeenCalledWith({ ...shareNothing, address: true }));
    expect(await screen.findByText('All changes saved')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage what other members see' })).toHaveAttribute(
      'href',
      '/account?tab=privacy'
    );
  });

  it('shows a members-manager the status control and read-only visibility badges', async () => {
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({
      ...redactedColleague,
      email: 'jdoe@example.com',
      address_street: '12 Ladder Lane',
      profile_visibility: { ...shareNothing, email: true },
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByTitle('Change member status')).toBeInTheDocument();
    expect(screen.getByText('Visible to members')).toBeInTheDocument();
    expect(screen.getByText('Only you and leadership')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Membership' }));
    expect(screen.getByRole('button', { name: 'Change status' })).toBeInTheDocument();
  });

  // Members review B: the chip read a bare lowercase "active" with only a
  // tooltip saying it was a control, and the dialog it opened was a styled
  // div — no dialog role, no name, and Escape did nothing.
  it('labels the status chip with the status and what pressing it does', async () => {
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    const button = await screen.findByRole('button', { name: 'Change status, currently Active' });
    expect(button).toHaveTextContent('Change status');
    expect(screen.getByText('Active', { selector: '.badge' })).toBeInTheDocument();
  });

  it('opens the status change as a named dialog that Escape closes', async () => {
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Change status, currently Active' }));
    const dialog = screen.getByRole('dialog', { name: 'Change Member Status' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Change Member Status' })).not.toBeInTheDocument();
  });

  it('does not offer Archived as an ordinary status change', async () => {
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    await userEvent.click(await screen.findByTitle('Change member status'));

    const select = await screen.findByRole('combobox');
    expect(within(select).getByRole('option', { name: 'Dropped (voluntary)' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: 'Archived' })).not.toBeInTheDocument();
  });

  it('turns the status control into Reactivate for an archived member', async () => {
    grantedPermissions = ['members.manage'];
    reactivateMember.mockReset();
    reactivateMember.mockResolvedValue({ user_id: TARGET_ID, new_status: UserStatus.ACTIVE });
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.ARCHIVED });
    renderWithRouter(<MemberProfilePage />);

    // Both status controls -- the header pill and the Membership card's pencil -- lead here.
    const controls = await screen.findAllByTitle('Reactivate member');
    expect(controls).toHaveLength(2);
    await userEvent.click(controls[0] ?? document.body);
    expect(await screen.findByRole('heading', { name: 'Reactivate Member' })).toBeInTheDocument();
    expect(screen.queryByText('Change Member Status')).not.toBeInTheDocument();

    await screen.findByRole('group', { name: /Earlier service/ });
    const fetchesBefore = getUserWithRoles.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }));

    await waitFor(() =>
      expect(reactivateMember).toHaveBeenCalledWith(
        TARGET_ID,
        expect.objectContaining({ reason: undefined, service_credit: 'continue' })
      )
    );
    await waitFor(() => expect(getUserWithRoles.mock.calls.length).toBeGreaterThan(fetchesBefore));
  });

  it('does not follow a reactivation with the status change dialog', async () => {
    grantedPermissions = ['members.manage'];
    reactivateMember.mockReset();
    reactivateMember.mockResolvedValue({ user_id: TARGET_ID, new_status: UserStatus.ACTIVE });
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.ARCHIVED });
    renderWithRouter(<MemberProfilePage />);

    await userEvent.click((await screen.findAllByTitle('Reactivate member'))[0] ?? document.body);
    await screen.findByRole('group', { name: /Earlier service/ });
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.ACTIVE });
    await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }));

    expect(await screen.findByRole('button', { name: 'Change status, currently Active' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('links a members-manager, and nobody else, to the admin edit page', async () => {
    grantedPermissions = ['members.manage'];
    const { unmount } = renderWithRouter(<MemberProfilePage />);
    expect(await screen.findByRole('link', { name: 'Edit Member' })).toHaveAttribute(
      'href',
      `/members/admin/edit/${TARGET_ID}`
    );
    unmount();

    grantedPermissions = [];
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Membership' });
    expect(screen.queryByRole('link', { name: 'Edit Member' })).not.toBeInTheDocument();
  });

  describe('anonymizing a departed member', () => {
    beforeEach(() => {
      grantedPermissions = ['members.manage'];
      anonymizeMember.mockReset();
      anonymizeMember.mockResolvedValue({ user_id: TARGET_ID, anonymized_at: '2026-09-25T12:00:00Z' });
      mockNavigate.mockReset();
      openAt('membership');
    });

    it('offers it for an archived member, then returns to the roster', async () => {
      getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.ARCHIVED });
      renderWithRouter(<MemberProfilePage />);

      await userEvent.click(await screen.findByRole('button', { name: 'Anonymize member' }));
      expect(await screen.findByRole('heading', { name: 'Anonymize Member' })).toBeInTheDocument();
      await userEvent.type(screen.getByLabelText(/to confirm/), 'Jane Doe');
      await userEvent.click(screen.getByRole('button', { name: 'Anonymize' }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/members'));
      expect(anonymizeMember).toHaveBeenCalledWith(TARGET_ID);
    });

    it('offers it for a dropped member', async () => {
      getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.DROPPED_INVOLUNTARY });
      renderWithRouter(<MemberProfilePage />);

      expect(await screen.findByRole('button', { name: 'Anonymize member' })).toBeInTheDocument();
    });

    // The backend refuses every status but dropped and archived.
    it.each([UserStatus.ACTIVE, UserStatus.DECEASED, UserStatus.SUSPENDED])(
      'does not offer it for a %s member',
      async (status) => {
        getUserWithRoles.mockResolvedValue({ ...redactedColleague, status });
        renderWithRouter(<MemberProfilePage />);

        await screen.findByText('Captain · Life member');
        expect(screen.queryByRole('button', { name: 'Anonymize member' })).not.toBeInTheDocument();
      }
    );

    it('does not offer it without members.manage', async () => {
      grantedPermissions = [];
      getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.ARCHIVED });
      renderWithRouter(<MemberProfilePage />);

      await screen.findByText('Captain · Life member');
      expect(screen.queryByRole('button', { name: 'Anonymize member' })).not.toBeInTheDocument();
    });

    it("does not offer it on the officer's own profile", async () => {
      routeUserId = VIEWER_ID;
      getUserWithRoles.mockResolvedValue({ ...redactedColleague, id: VIEWER_ID, status: UserStatus.ARCHIVED });
      renderWithRouter(<MemberProfilePage />);

      await screen.findByText('Captain · Life member');
      expect(screen.queryByRole('button', { name: 'Anonymize member' })).not.toBeInTheDocument();
    });
  });

  it('shows a members-manager the service history, with prior service noted', async () => {
    grantedPermissions = ['members.manage'];
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { name: 'Service History' })).toBeInTheDocument();
    expect(await screen.findByText('Prior service (not counted)')).toBeInTheDocument();
    expect(screen.getByText('Dropped (voluntary)')).toBeInTheDocument();
    expect(screen.getByText('Not counted')).toBeInTheDocument();
    expect(getServiceHistory).toHaveBeenCalledWith(TARGET_ID);
    expect(screen.getByRole('button', { name: 'Edit service history' })).toBeInTheDocument();
  });

  it('shows a members-manager who the member reports to', async () => {
    grantedPermissions = ['members.manage'];
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { name: 'Reports To' })).toBeInTheDocument();
    // Once in the card, and once in the overview's facts.
    await waitFor(() => expect(screen.getAllByText('Pat Chief')).toHaveLength(2));
    expect(getSupervisor).toHaveBeenCalledWith(TARGET_ID);
    expect(screen.getByRole('button', { name: 'Change supervisor' })).toBeInTheDocument();
  });

  it('keeps the supervisor card from a colleague without members.manage', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByText('Captain · Life member');
    expect(screen.queryByRole('heading', { name: 'Reports To' })).not.toBeInTheDocument();
    expect(getSupervisor).not.toHaveBeenCalled();
  });

  it('keeps the service history from a colleague, since it records how a member left', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByText('Captain · Life member');
    expect(screen.queryByRole('heading', { name: 'Service History' })).not.toBeInTheDocument();
    expect(getServiceHistory).not.toHaveBeenCalled();
  });

  it('lets a member read their own service history but not edit it', async () => {
    routeUserId = VIEWER_ID;
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, id: VIEWER_ID });
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { name: 'Service History' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit service history' })).not.toBeInTheDocument();
  });

  it('asks how earlier service counts when a former member is brought back', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.DROPPED_VOLUNTARY });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    // Staying out of membership opens no stint, so nothing is asked.
    expect(screen.queryByRole('group', { name: /Earlier service/ })).not.toBeInTheDocument();

    await user.selectOptions(await screen.findByRole('combobox'), UserStatus.ACTIVE);
    await screen.findByRole('group', { name: /Earlier service/ });
    await user.click(screen.getByRole('radio', { name: /Restart at zero/ }));
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(changeStatus).toHaveBeenCalledWith(
        TARGET_ID,
        expect.objectContaining({ new_status: UserStatus.ACTIVE, service_credit: 'restart' })
      )
    );
  });

  it('sends no service choice for a change within membership', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await user.selectOptions(await screen.findByRole('combobox'), UserStatus.SUSPENDED);
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(changeStatus).toHaveBeenCalledWith(TARGET_ID, { new_status: UserStatus.SUSPENDED, reason: undefined })
    );
  });

  // W11-14: the dialog offered every status, so a suspended member could be
  // set to Probationary and the officer learned only from the server's 400.
  it('offers only the changes the server will take from the current status', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.SUSPENDED });
    getStatusChange.mockResolvedValue({
      user_id: TARGET_ID,
      status: 'suspended',
      status_changed_at: null,
      status_change_reason: null,
      allowed_next_statuses: ['active', 'probationary', 'dropped_voluntary'],
    });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    const select = await screen.findByRole('combobox', { name: 'New Status' });

    // The current status stays as the starting choice; the rest are the
    // server's list, in the dialog's usual order.
    await waitFor(() =>
      expect(
        within(select)
          .getAllByRole('option')
          .map((o) => o.getAttribute('value'))
      ).toEqual(['active', 'suspended', 'probationary', 'dropped_voluntary'])
    );
  });

  it('says what each status on offer means', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    getStatusChange.mockResolvedValue({
      user_id: TARGET_ID,
      status: 'active',
      status_changed_at: null,
      status_change_reason: null,
      allowed_next_statuses: ['suspended', 'deceased'],
    });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await waitFor(() =>
      expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual([
        'Active: ',
        'Suspended: ',
        'Deceased: ',
      ])
    );
    expect(screen.getByText(/stops email to them/)).toBeInTheDocument();
  });

  it('asks when a current member left, and sends the date given', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    // A change within membership closes no stint, so no date is asked.
    expect(screen.queryByLabelText('Effective date')).not.toBeInTheDocument();

    await user.selectOptions(await screen.findByRole('combobox', { name: 'New Status' }), UserStatus.DROPPED_VOLUNTARY);
    const effective = screen.getByLabelText('Effective date');
    expect(effective).toHaveAttribute('min', '2019-03-02');
    await user.clear(effective);
    await user.type(effective, '2026-01-15');
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(changeStatus).toHaveBeenCalledWith(TARGET_ID, {
        new_status: UserStatus.DROPPED_VOLUNTARY,
        reason: undefined,
        separation_date: '2026-01-15',
      })
    );
  });

  it('asks no effective date when a former member is brought back', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.DROPPED_VOLUNTARY });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await user.selectOptions(await screen.findByRole('combobox'), UserStatus.DROPPED_VOLUNTARY);
    expect(screen.queryByLabelText('Effective date')).not.toBeInTheDocument();
  });

  it('says when a drop was saved but its property letter was not', async () => {
    const user = userEvent.setup();
    const shown = vi.spyOn(toast, 'error');
    grantedPermissions = ['members.manage'];
    changeStatus.mockResolvedValue({
      user_id: TARGET_ID,
      previous_status: 'active',
      new_status: 'dropped_voluntary',
      property_return_error: 'The status was changed, but the property return letter could not be created.',
    });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'New Status' }), UserStatus.DROPPED_VOLUNTARY);
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(shown).toHaveBeenCalledWith('The status was changed, but the property return letter could not be created.')
    );
    shown.mockRestore();
  });

  it('says when a former officer came back without their old rank and roles', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    toastSuccess.mockReset();
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, status: UserStatus.DROPPED_VOLUNTARY });
    changeStatus.mockResolvedValue({
      user_id: TARGET_ID,
      previous_status: 'dropped_voluntary',
      new_status: 'active',
      access_removed: true,
    });
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'New Status' }), UserStatus.ACTIVE);
    const update = screen.getByRole('button', { name: 'Update Status' });
    await waitFor(() => expect(update).toBeEnabled());
    await user.click(update);

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/old rank and roles/), expect.anything())
    );
  });

  it('names both fields of the status dialog and sends the reason typed', async () => {
    const user = userEvent.setup();
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByTitle('Change member status'));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'New Status' }), UserStatus.SUSPENDED);
    await user.type(screen.getByRole('textbox', { name: 'Reason (optional)' }), 'Deployed overseas');
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(changeStatus).toHaveBeenCalledWith(TARGET_ID, {
        new_status: UserStatus.SUSPENDED,
        reason: 'Deployed overseas',
      })
    );
  });

  it('does not claim "no address on file" when only the personal email was shared', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, personal_email: 'jane@example.org' });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('jane@example.org')).toBeInTheDocument();
    expect(screen.queryByText('Address')).not.toBeInTheDocument();
    expect(screen.queryByText('No address on file.')).not.toBeInTheDocument();
  });

  it('tells a members-manager when the department, not the member, has a field off', async () => {
    grantedPermissions = ['members.manage'];
    checkContactInfoEnabled.mockResolvedValue({
      enabled: true,
      show_email: false,
      show_phone: true,
      show_mobile: true,
    });
    getUserWithRoles.mockResolvedValue({
      ...redactedColleague,
      email: 'jdoe@example.com',
      phone: '555-0100',
      profile_visibility: { ...shareNothing, email: true, phone: true },
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Off for everyone (department setting)')).toBeInTheDocument();
    // Phone is allowed by both, so it still reads as visible.
    expect(screen.getByText('Visible to members')).toBeInTheDocument();
  });

  it('adds a Membership tab for an ID-card panel only while the integration is on', async () => {
    grantedPermissions = ['members.manage_id_cards'];
    nfcIdCardsConnected = false;
    const { unmount } = renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(screen.queryByRole('tab', { name: 'Membership' })).not.toBeInTheDocument();
    unmount();

    nfcIdCardsConnected = true;
    renderWithRouter(<MemberProfilePage />);
    expect(await screen.findByRole('tab', { name: 'Membership' })).toBeInTheDocument();
  });
});

// Saves from the member's own profile: an update clears with null, and the
// emergency-contact payload is shaped to what the server validates.
describe('MemberProfilePage editing', () => {
  const ownUser: UserWithRoles = {
    ...targetUser,
    id: VIEWER_ID,
    email: 'jdoe@example.org',
    phone: '555-0100',
    mobile: '555-0199',
    emergency_contacts: [],
  };

  // Contact, Address and Emergency Contacts each carry an Edit button, named
  // for its section (W10-4).
  const editButton = (which: 'contact' | 'emergency'): HTMLElement =>
    screen.getByRole('button', { name: which === 'contact' ? 'Edit contact information' : 'Edit emergency contacts' });

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = VIEWER_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(ownUser);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
    updateContactInfo.mockReset();
    updateContactInfo.mockResolvedValue(ownUser);
    updateUserProfile.mockReset();
    updateUserProfile.mockResolvedValue(ownUser);
  });

  it('sends null for a phone number the member cleared', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Contact Information' });

    await user.click(editButton('contact'));
    await user.clear(screen.getByDisplayValue('555-0100'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateContactInfo).toHaveBeenCalled());
    expect(updateContactInfo).toHaveBeenCalledWith(
      VIEWER_ID,
      expect.objectContaining({ phone: null, mobile: '555-0199', email: 'jdoe@example.org' })
    );
  });

  it('omits a blank emergency-contact email rather than sending an empty string', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Emergency Contacts' });

    await user.click(editButton('emergency'));
    await user.type(screen.getByPlaceholderText('Name *'), ' Pat Doe ');
    await user.type(screen.getByPlaceholderText('Relationship *'), 'Spouse');
    await user.type(screen.getByPlaceholderText('Phone *'), '555-0142');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateUserProfile).toHaveBeenCalled());
    expect(updateUserProfile).toHaveBeenCalledWith(VIEWER_ID, {
      emergency_contacts: [
        { name: 'Pat Doe', relationship: 'Spouse', phone: '555-0142', email: undefined, is_primary: true },
      ],
    });
  });

  it('removes the only emergency contact', async () => {
    const user = userEvent.setup();
    getUserWithRoles.mockResolvedValue({
      ...ownUser,
      emergency_contacts: [{ name: 'Pat Doe', relationship: 'Spouse', phone: '555-0142', is_primary: true }],
    });
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Emergency Contacts' });

    await user.click(editButton('emergency'));
    await user.click(screen.getByRole('button', { name: 'Remove contact 1' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateUserProfile).toHaveBeenCalledWith(VIEWER_ID, { emergency_contacts: [] }));
  });

  it('shows a refused emergency contact only in its own card', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Emergency Contacts' });

    await user.click(editButton('contact'));
    await user.click(editButton('emergency'));
    await user.type(screen.getByPlaceholderText('Name *'), 'Pat Doe');
    const saves = screen.getAllByRole('button', { name: 'Save' });
    await user.click(saves[saves.length - 1] as HTMLElement);

    expect(
      await screen.findAllByText('Emergency contact 1 needs a name, a relationship and a phone number.')
    ).toHaveLength(1);
  });

  it('asks for a relationship instead of sending a contact the server would refuse', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Emergency Contacts' });

    await user.click(editButton('emergency'));
    await user.type(screen.getByPlaceholderText('Name *'), 'Pat Doe');
    await user.type(screen.getByPlaceholderText('Phone *'), '555-0142');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Emergency contact 1 needs a name, a relationship and a phone number.')
    ).toBeInTheDocument();
    expect(updateUserProfile).not.toHaveBeenCalled();
  });

  // App-review ORU6-F1: the address card drew no error, so a refused save
  // spun, stopped and left the editor open without a word.
  it('says why an address save was refused, in the address card', async () => {
    updateUserProfile.mockRejectedValue({
      response: { status: 422, data: { detail: 'Enter a valid personal email address' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByRole('button', { name: 'Edit address' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid personal email address');
  });
});

// The page used to gate every edit control on `users.update`, a permission
// that does not exist, and showed restricted-PII sections to whoever passed
// that local guess (a `users.*` holder did). Edit controls and restricted-PII
// display now follow the record the backend returned: only the member and
// members-managers receive it unredacted, and only they get forms seeded
// from it.
describe('MemberProfilePage edit and restricted-PII gates on a colleague', () => {
  const fullColleague: UserWithRoles = {
    ...redactedColleague,
    email: 'jdoe@example.com',
    phone: '555-0100',
    address_street: '12 Ladder Lane',
    emergency_contacts: [{ name: 'Pat Doe', relationship: 'Spouse', phone: '555-0142', is_primary: true }],
    profile_visibility: shareNothing,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(redactedColleague);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
  });

  it.each([['users.edit'], ['users.*']])(
    'gives a %s holder neither edit controls nor restricted-PII sections on a redacted record',
    async (permission) => {
      grantedPermissions = [permission, 'users.view'];
      renderWithRouter(<MemberProfilePage />);

      await screen.findByRole('heading', { name: 'Contact Information' });
      expect(
        screen.queryByRole('button', { name: /^Edit (contact information|address|emergency contacts)$/ })
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /photo$/ })).not.toBeInTheDocument();
      // An empty section would claim "no contacts on file"; the backend
      // withheld them, so there is no section.
      expect(screen.queryByRole('heading', { name: 'Emergency Contacts' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Address' })).not.toBeInTheDocument();
    }
  );

  it('gives a users.edit holder no edit controls even on a full record', async () => {
    // The profile and contact-info writes refuse users.edit without
    // members.manage, so the page must not offer a form whose save would 403.
    grantedPermissions = ['users.edit', 'users.view'];
    getUserWithRoles.mockResolvedValue(fullColleague);
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Emergency Contacts' });
    expect(
      screen.queryByRole('button', { name: /^Edit (contact information|address|emergency contacts)$/ })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /photo$/ })).not.toBeInTheDocument();
  });

  it('gives a members-manager every edit control on the full record', async () => {
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue(fullColleague);
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { name: 'Emergency Contacts' })).toBeInTheDocument();
    expect(screen.getByText('Pat Doe')).toBeInTheDocument();
    // W10-4: each section's Edit names its section, so a screen reader's
    // list of buttons is not three identical "Edit"s.
    for (const name of ['Edit contact information', 'Edit address', 'Edit emergency contacts']) {
      expect(screen.getByRole('button', { name })).toHaveClass('touch:min-h-11');
    }
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument();
  });

  // W10-4: with a photo on file the button reads "Change", and its name was
  // still "Upload photo" (WCAG 2.5.3, label in name).
  it('keeps the initial readable under the photo button', async () => {
    grantedPermissions = ['members.manage'];
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('button', { name: 'Upload photo' })).toHaveTextContent(/^$/);
  });

  it('names the photo button by what it says', async () => {
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...fullColleague, photo_url: '/photos/x.jpg' });
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Emergency Contacts' });
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload photo' })).not.toBeInTheDocument();
  });
});

describe('MemberProfilePage preferred name', () => {
  const terry: UserWithRoles = {
    ...targetUser,
    first_name: 'John',
    middle_name: 'Terry',
    last_name: 'Heather',
    preferred_name: 'Terry',
    full_name: 'John Heather',
    display_name: 'Terry Heather',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(terry);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
  });

  it('heads the page with the name the member goes by and states the legal name beneath it', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Terry Heather' })).toBeInTheDocument();
    expect(screen.getByText('Legal name: John Terry Heather')).toBeInTheDocument();
    // The initials avatar follows the preferred name too.
    expect(screen.getByText('T')).toBeInTheDocument();
  });

  it('adds no legal-name line for a member without a preferred name', async () => {
    getUserWithRoles.mockResolvedValue(targetUser);
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.queryByText(/Legal name:/)).not.toBeInTheDocument();
  });
});

// Removing a profile photo was a single unconfirmed tap.
// App-review ORU6-F3: the page read the static module catalogue, which
// says every module is on, so a department with Training off still fetched
// (and was refused) the member's records and drew an empty Training card.
describe('MemberProfilePage with Training switched off', () => {
  beforeEach(() => {
    routeUserId = VIEWER_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue({ ...targetUser, id: VIEWER_ID });
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
    getRecords.mockClear();
  });

  it("neither fetches nor shows the member's training", async () => {
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['inventory'] });
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Contact Information' });
    await waitFor(() => expect(getEnabledModules).toHaveBeenCalled());

    expect(getRecords).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: /Training/ })).not.toBeInTheDocument();
  });

  it('says the training records could not be loaded rather than that there are none', async () => {
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['training'] });
    getRecords.mockRejectedValueOnce(new Error('offline'));
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText("Couldn't load the training records.")).toBeInTheDocument();
    expect(screen.queryByText('No training records found.')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Latest training' })).not.toBeInTheDocument();
  });

  it('still shows it when the department has it on', async () => {
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['training'] });
    renderWithRouter(<MemberProfilePage />);

    await waitFor(() => expect(getRecords).toHaveBeenCalledWith({ user_id: VIEWER_ID }));
  });
});

describe('MemberProfilePage removing a profile photo', () => {
  beforeEach(() => {
    routeUserId = VIEWER_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue({ ...targetUser, id: VIEWER_ID, photo_url: 'https://example.test/me.jpg' });
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    deletePhoto.mockReset();
    deletePhoto.mockResolvedValue(undefined);
  });

  it('asks first, and removes the photo only once confirmed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByRole('button', { name: 'Remove photo' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Your photo is removed from your profile and the roster.');
    expect(deletePhoto).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Remove photo' }));

    await waitFor(() => expect(deletePhoto).toHaveBeenCalledWith(VIEWER_ID));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove photo' })).not.toBeInTheDocument());
  });

  // App-review ORU6-F1: a failed removal set an error nothing on the photo
  // drew, so the member saw no reaction at all.
  it('says so when the removal fails', async () => {
    deletePhoto.mockRejectedValue(new Error('Network Error'));
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByRole('button', { name: 'Remove photo' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove photo' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
  });

  it('does nothing when the member keeps it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);

    await user.click(await screen.findByRole('button', { name: 'Remove photo' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep it' }));

    expect(deletePhoto).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
  });
});

// Owner decision 2026-11-01: "Member since" is the date credited service runs
// from, which the profile endpoint reports as `service_since`, not hire_date.
// And officers who can drop a member can first preview what the drop would ask
// them to return.
/** The Contact Information card's Edit button. */
const firstEditButton = (): HTMLElement => screen.getByRole('button', { name: 'Edit contact information' });

describe('MemberProfilePage credited service and property return preview', () => {
  const returnedColleague: UserWithRoles = {
    ...redactedColleague,
    hire_date: '2012-04-01',
    service_since: '2016-08-15',
  };

  const ownUser: UserWithRoles = {
    ...targetUser,
    id: VIEWER_ID,
    email: 'jdoe@example.org',
    phone: '555-0100',
    mobile: '555-0199',
    emergency_contacts: [],
    hire_date: '2012-04-01',
    service_since: '2016-08-15',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(returnedColleague);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
    getServiceHistory.mockReset();
    getServiceHistory.mockResolvedValue(RETURNED_HISTORY);
    getSupervisor.mockReset();
    getSupervisor.mockResolvedValue({ member_id: TARGET_ID, current: null, history: [] });
    getStatusChange.mockReset();
    getStatusChange.mockResolvedValue({
      user_id: TARGET_ID,
      status: 'active',
      status_changed_at: null,
      status_change_reason: null,
    });
    updateContactInfo.mockReset();
    // The write endpoints answer with the plain profile, which does not carry
    // the computed `service_since`.
    updateContactInfo.mockResolvedValue({ ...ownUser, service_since: undefined });
  });

  it('shows a returned member as a member since their credited service start', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Member since')).toBeInTheDocument();
    expect(screen.getByText(formatDate('2016-08-15', 'America/New_York'))).toBeInTheDocument();
    expect(screen.queryByText(formatDate('2012-04-01', 'America/New_York'))).not.toBeInTheDocument();
  });

  it('keeps Member since after a save whose response does not carry it', async () => {
    routeUserId = VIEWER_ID;
    getUserWithRoles.mockResolvedValue(ownUser);
    const user = userEvent.setup();
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Contact Information' });

    await user.click(firstEditButton());
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateContactInfo).toHaveBeenCalled());
    expect(await screen.findByText(formatDate('2016-08-15', 'America/New_York'))).toBeInTheDocument();
  });

  it('offers a members-manager the property return preview', async () => {
    grantedPermissions = ['members.manage'];
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('button', { name: 'Preview property return' })).toBeInTheDocument();
  });

  it('does not offer the preview to a colleague without members.manage', async () => {
    renderWithRouter(<MemberProfilePage />);

    await screen.findByText('Member since');
    expect(screen.queryByRole('button', { name: 'Preview property return' })).not.toBeInTheDocument();
  });

  it('does not offer the preview once the member has left', async () => {
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockResolvedValue({ ...returnedColleague, status: UserStatus.DROPPED_VOLUNTARY });
    openAt('membership');
    renderWithRouter(<MemberProfilePage />);

    await screen.findByTitle('Change member status');
    expect(screen.queryByRole('button', { name: 'Preview property return' })).not.toBeInTheDocument();
  });
});

// MR-3 (owner decision 2026-11-01): a colleague's profile names the member's
// standing by the department's own tier name, which every member may read.
describe('MemberProfilePage department tier names', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getServiceHistory.mockReset();
    getServiceHistory.mockResolvedValue(RETURNED_HISTORY);
    getSupervisor.mockReset();
    getSupervisor.mockResolvedValue({ member_id: TARGET_ID, current: null, history: [] });
    getTierNames.mockReset();
    getTierNames.mockResolvedValue([
      { id: 'active', name: 'Active Member' },
      { id: 'senior', name: 'Senior Member' },
    ]);
  });

  it('shows a custom tier by its name to a plain member', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, membership_type: 'senior', member_status: 'senior' });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Captain · Senior Member')).toBeInTheDocument();
    expect(getTierNames).toHaveBeenCalled();
  });

  it('does not say "member" twice when the tier name already does', async () => {
    getUserWithRoles.mockResolvedValue({ ...redactedColleague, membership_type: 'active', member_status: 'regular' });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Captain · Active Member')).toBeInTheDocument();
  });
});

describe('MemberProfilePage shift & call history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(targetUser);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
  });

  it('is hidden from a colleague without scheduling.report', async () => {
    renderWithRouter(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Jane Doe' });

    expect(screen.queryByTestId('shift-history')).not.toBeInTheDocument();
  });

  it('is shown to an officer, for the member being viewed', async () => {
    grantedPermissions = ['scheduling.report'];
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByTestId('shift-history')).toHaveTextContent(TARGET_ID);
  });

  it('is shown to the member on their own profile', async () => {
    routeUserId = VIEWER_ID;
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByTestId('shift-history')).toHaveTextContent(VIEWER_ID);
  });
});

describe('MemberProfilePage app review B21 pass 8: moving from one member to another', () => {
  const OTHER_ID = 'other-3';
  const otherUser: UserWithRoles = {
    ...targetUser,
    id: OTHER_ID,
    username: 'rroe',
    first_name: 'Rita',
    last_name: 'Roe',
  };
  const leave = {
    organization_id: 'org-1',
    user_id: TARGET_ID,
    leave_type: 'medical',
    granted_by: null,
    granted_at: null,
    active: true,
    exempt_from_training_waiver: false,
    linked_training_waiver_id: null,
    created_at: null,
    updated_at: null,
    id: 'l-jane',
    reason: 'Jane’s surgery',
    start_date: '2000-01-01',
    end_date: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockImplementation((id: string) => Promise.resolve(id === OTHER_ID ? otherUser : targetUser));
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
  });

  it('keeps the member now shown when the previous member’s profile answers late', async () => {
    let answerJane: (u: UserWithRoles) => void = () => undefined;
    getUserWithRoles.mockImplementation((id: string) =>
      id === OTHER_ID
        ? Promise.resolve(otherUser)
        : new Promise<UserWithRoles>((resolve) => {
            answerJane = resolve;
          })
    );
    const { rerender } = renderWithRouter(<MemberProfilePage />);
    await waitFor(() => expect(getUserWithRoles).toHaveBeenCalledWith(TARGET_ID));

    routeUserId = OTHER_ID;
    rerender(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Rita Roe' });

    answerJane(targetUser);
    // Let the late answer land before checking it was dropped.
    await waitFor(() => expect(getMemberLeaves).toHaveBeenCalledWith(OTHER_ID));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByRole('heading', { name: 'Rita Roe' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Jane Doe' })).not.toBeInTheDocument();
  });

  it('does not show the previous member’s leave when the next member’s leaves fail to load', async () => {
    getMemberLeaves.mockImplementation((id: string) =>
      id === OTHER_ID ? Promise.reject(new Error('boom')) : Promise.resolve([leave])
    );
    const { rerender } = renderWithRouter(<MemberProfilePage />);
    expect(await screen.findByText('Jane’s surgery')).toBeInTheDocument();

    routeUserId = OTHER_ID;
    rerender(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Rita Roe' });
    await waitFor(() => expect(getMemberLeaves).toHaveBeenCalledWith(OTHER_ID));

    expect(screen.queryByText('Jane’s surgery')).not.toBeInTheDocument();
  });

  it('says a leave could not be loaded rather than leaving it out', async () => {
    getMemberLeaves.mockRejectedValue(new Error('boom'));
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText("Couldn't load this member's leaves.")).toBeInTheDocument();
  });

  it('does not carry an open editor, holding one member’s details, to the next member', async () => {
    const user = userEvent.setup();
    getUserWithRoles.mockImplementation((id: string) =>
      Promise.resolve(
        id === OTHER_ID
          ? { ...otherUser, profile_visibility: shareNothing }
          : { ...targetUser, phone: '555-0100', profile_visibility: shareNothing }
      )
    );
    const { rerender } = renderWithRouter(<MemberProfilePage />);
    await user.click(await screen.findByRole('button', { name: 'Edit contact information' }));
    expect(screen.getByDisplayValue('555-0100')).toBeInTheDocument();

    routeUserId = OTHER_ID;
    rerender(<MemberProfilePage />);
    await screen.findByRole('heading', { name: 'Rita Roe' });

    expect(screen.queryByDisplayValue('555-0100')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit contact information' })).toBeInTheDocument();
  });
});

describe('MemberProfilePage status wording', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = ['members.manage'];
    getUserWithRoles.mockReset();
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberLeaves.mockReset();
    getMemberLeaves.mockResolvedValue([]);
  });

  it('words a status as the roster does, everywhere on the profile', async () => {
    // The header badge and the Membership card printed the stored value
    // ("suspended", "dropped voluntary"); the roster says "Suspended".
    getUserWithRoles.mockResolvedValue({ ...targetUser, status: UserStatus.SUSPENDED });

    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect((await screen.findAllByText('Suspended')).length).toBeGreaterThan(0);
    expect(screen.queryByText('suspended')).not.toBeInTheDocument();
  });
});

describe('MemberProfilePage qualifications card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(targetUser);
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
  });

  const renderPage = () => renderWithRouter(<MemberProfilePage />);

  // The endpoint takes either permission (owner decision, 2026-12-11): a
  // training manager grants the department's own qualifications, so the page
  // has to show them the card it used to keep for member managers.
  it.each([['members.manage'], ['training.manage']])('shows it to a viewer with %s', async (permission) => {
    grantedPermissions = [permission];
    openAt('training');
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Qualifications' })).toBeInTheDocument();
  });

  it('does not show it to a viewer with neither', async () => {
    grantedPermissions = ['members.view'];
    renderPage();

    expect(await screen.findByRole('heading', { name: /Jane Doe/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Qualifications' })).not.toBeInTheDocument();
  });
});

describe('MemberProfilePage election eligibility card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = VIEWER_ID;
    grantedPermissions = [];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockImplementation((id: string) => Promise.resolve({ ...targetUser, id }));
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['elections'] });
  });

  const renderPage = () => renderWithRouter(<MemberProfilePage />);

  it('shows the election eligibility card on your own profile', async () => {
    renderPage();

    expect(await screen.findByTestId('election-eligibility-card')).toBeInTheDocument();
    expect(screen.queryByTestId('voting-eligibility-section')).not.toBeInTheDocument();
  });

  // The lookup answers only for the signed-in member, so on anyone else's
  // profile the card would show the viewer's own standing under their name.
  it("does not show it on another member's profile, even to a secretary", async () => {
    routeUserId = TARGET_ID;
    grantedPermissions = ['elections.manage'];
    renderPage();

    expect(await screen.findByTestId('voting-eligibility-section')).toBeInTheDocument();
    expect(screen.queryByTestId('election-eligibility-card')).not.toBeInTheDocument();
  });

  it('does not show either card when the Elections module is off', async () => {
    grantedPermissions = ['elections.manage'];
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['training'] });
    renderPage();

    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(getEnabledModules).toHaveBeenCalled());
    expect(screen.queryByTestId('election-eligibility-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-eligibility-section')).not.toBeInTheDocument();
  });

  it('shows a secretary both cards on their own profile', async () => {
    grantedPermissions = ['elections.manage'];
    renderPage();

    expect(await screen.findByTestId('election-eligibility-card')).toBeInTheDocument();
    expect(screen.getByTestId('voting-eligibility-section')).toBeInTheDocument();
  });

  // Both cards describe the same member there, so a waiver the secretary
  // saves on one has to reach the other without a reload.
  it("re-reads the member's card when the secretary saves an override on their own profile", async () => {
    grantedPermissions = ['elections.manage'];
    openAt('voting');
    renderPage();

    const card = await screen.findByTestId('election-eligibility-card');
    const before = card.getAttribute('data-refresh-key');
    await userEvent.setup().click(screen.getByRole('button', { name: 'save an override' }));

    await waitFor(() =>
      expect(screen.getByTestId('election-eligibility-card').getAttribute('data-refresh-key')).not.toBe(before)
    );
  });

  // Correcting the hire date can end or start a voting wait.
  it("re-reads the member's card when their service history is saved", async () => {
    grantedPermissions = ['elections.manage', 'members.manage'];
    getServiceHistory.mockReset();
    getServiceHistory.mockResolvedValue(RETURNED_HISTORY);
    replaceServicePeriods.mockReset();
    replaceServicePeriods.mockResolvedValue(RETURNED_HISTORY);
    openAt('membership');
    renderPage();

    const before = (await screen.findByTestId('election-eligibility-card')).getAttribute('data-refresh-key');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit service history' }));
    await user.click(screen.getByRole('button', { name: 'Save history' }));

    await waitFor(() =>
      expect(screen.getByTestId('election-eligibility-card').getAttribute('data-refresh-key')).not.toBe(before)
    );
  });
});

describe('MemberProfilePage event attendance requirements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue(targetUser);
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getMemberEventProgress.mockReset();
    getMemberEventProgress.mockResolvedValue([]);
  });

  it('gives a compliance officer the count under its own tab when it is the only thing they see', async () => {
    grantedPermissions = ['compliance.view'];
    getMemberEventProgress.mockResolvedValue([
      {
        requirement_id: 'req-outreach',
        name: 'Community outreach',
        event_types: ['public_education'],
        custom_categories: [],
        period: 'year',
        period_start: '2026-01-01',
        period_end: '2026-12-31',
        required_count: 3,
        target: 3,
        prorated: false,
        attended_count: 1,
        status: 'in_progress',
        profile_name: 'Everyone',
        events: [],
      },
    ]);
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('1 of 3 events')).toBeInTheDocument();
    expect(getMemberEventProgress).toHaveBeenCalledWith(TARGET_ID);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Shifts and hours']);
  });

  it('adds no tab when the member has no requirements', async () => {
    grantedPermissions = ['compliance.view'];
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    await waitFor(() => expect(getMemberEventProgress).toHaveBeenCalled());
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('asks nothing for a colleague without a compliance permission', async () => {
    grantedPermissions = [];
    renderWithRouter(<MemberProfilePage />);

    await screen.findByRole('heading', { name: 'Jane Doe' });
    expect(getMemberEventProgress).not.toHaveBeenCalled();
  });
});

describe('MemberProfilePage member type', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = [];
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ enabled_modules: [] });
    getUserWithRoles.mockReset();
    getTierNames.mockReset();
    getTierNames.mockResolvedValue([{ id: 'administrative', name: 'Administrative Member' }]);
  });

  // Rank, class, status and a position each said "Administrative" on one page.
  it('says a member is administrative once in the header and once on the Membership card', async () => {
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      member_class: 'administrative',
      member_status: 'regular',
      roles: [
        {
          id: 'r1',
          name: 'Administrative Member',
          slug: 'administrative_member',
          is_system: false,
          mirrors_rank: false,
        },
        { id: 'r2', name: 'Secretary', slug: 'secretary', is_system: true, mirrors_rank: false },
      ],
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Secretary')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/administrative/i)).toHaveLength(2));
    expect(screen.getByText('Member type')).toBeInTheDocument();
    expect(screen.queryByText('Rank')).not.toBeInTheDocument();
  });

  it('hides only the position named after a tier as the department renamed it', async () => {
    getTierNames.mockResolvedValue([{ id: 'life', name: 'Lifetime Service' }]);
    const position = (id: string, name: string) => ({ id, name, slug: id, is_system: false, mirrors_rank: false });
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      member_class: 'administrative',
      member_status: 'life',
      roles: [position('r1', 'Lifetime Service'), position('r2', 'Life Member')],
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Life Member')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Lifetime Service')).not.toBeInTheDocument());
  });

  it('keeps a committee that shares the name of the tier', async () => {
    getTierNames.mockResolvedValue([{ id: 'life', name: 'Honor Guard' }]);
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      member_class: 'administrative',
      member_status: 'life',
      roles: [
        { id: 'r1', name: 'Honor Guard', slug: 'r1', kind: 'committee', is_system: false, mirrors_rank: false },
        { id: 'r2', name: 'Secretary', slug: 'secretary', kind: 'office', is_system: false, mirrors_rank: false },
      ],
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByText('Secretary')).toBeInTheDocument();
    // Once the tier names have loaded, so the names do match.
    expect(await screen.findAllByText('Administrative · Honor Guard member')).not.toHaveLength(0);
    expect(screen.getByText('Honor Guard')).toBeInTheDocument();
  });
});

// Owner decision, 2026-12-29: sections under tabs, with an overview
// that names what is missing.
describe('MemberProfilePage tabs and overview', () => {
  const requirement = (over: Record<string, unknown>) => ({
    id: 'r-1',
    name: 'Annual hours',
    requirement_type: 'hours',
    is_met: false,
    completed_hours: 8.5,
    required_hours: 24,
    ...over,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    routeUserId = TARGET_ID;
    grantedPermissions = ['members.manage', 'training.manage', 'inventory.manage'];
    getUserWithRoles.mockReset();
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      phone: '555-0100',
      emergency_contacts: [],
      profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
    });
    checkContactInfoEnabled.mockReset();
    checkContactInfoEnabled.mockResolvedValue({ enabled: true, show_email: true, show_phone: true, show_mobile: true });
    getEnabledModules.mockReset();
    getEnabledModules.mockResolvedValue({ configured: true, enabled_modules: ['training', 'inventory'] });
    getUserInventory.mockReset();
    getUserInventory.mockResolvedValue({
      permanent_assignments: [],
      issued_items: [
        { issuance_id: 's-1', item_id: 'i-3', item_name: 'Duty Shirt', quantity_issued: 3, issued_at: '2026-01-07' },
      ],
      active_checkouts: [
        {
          checkout_id: 'c-1',
          item_id: 'i-2',
          item_name: 'Thermal Camera',
          checked_out_at: '2026-01-06T00:00:00Z',
          is_overdue: true,
        },
      ],
    });
    getComplianceSummary.mockReset();
    getComplianceSummary.mockResolvedValue({
      requirements_met: 0,
      requirements_total: 2,
      compliance_status: 'red',
      compliance_label: 'Non-Compliant',
      hours_this_year: 8.5,
      certs_expiring_soon: 0,
      expiring_certificate_ids: [],
      certs_expired: 0,
      active_certifications: 0,
    });
    getMemberRequirements.mockReset();
    getMemberRequirements.mockResolvedValue({
      requirements_detail: [
        requirement({}),
        requirement({ id: 'r-2', name: 'CPR', requirement_type: 'certification' }),
      ],
    });
    getRecords.mockReset();
    getRecords.mockResolvedValue([]);
    getServiceHistory.mockReset();
    getServiceHistory.mockRejectedValue(new Error('not used here'));
    getSupervisor.mockReset();
    getSupervisor.mockRejectedValue(new Error('not used here'));
  });

  it('opens on the overview, with every other section behind its tab', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('tab', { name: 'Equipment' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Contact Information' })).toBeVisible();
    expect(screen.getByText('Assigned Inventory')).not.toBeVisible();
    expect(screen.getByTestId('clearance-section')).toBeVisible();
  });

  it('opens the tab the address names, and the overview for one this viewer does not have', async () => {
    openAt('equipment');
    const { unmount } = renderWithRouter(<MemberProfilePage />);
    expect(await screen.findByRole('heading', { name: 'Assigned Inventory' })).toBeVisible();
    expect(screen.getByTestId('clearance-section')).not.toBeVisible();
    unmount();

    grantedPermissions = ['training.manage'];
    renderWithRouter(<MemberProfilePage />);
    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Equipment' })).not.toBeInTheDocument();
  });

  it('takes a figure to its section, moving focus with it', async () => {
    renderWithRouter(<MemberProfilePage />);

    const equipment = await screen.findByRole('button', { name: /^Equipment held/ });
    // Three shirts and one camera.
    expect(equipment).toHaveTextContent('4');
    expect(equipment).toHaveTextContent('1 overdue');
    const scrolledTo: string[] = [];
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      // Scrolled only once the section is drawn, or WebKit drops the scroll.
      expect(screen.getByText('Assigned Inventory')).toBeVisible();
      scrolledTo.push(this.id);
    });
    await userEvent.click(equipment);
    scroll.mockRestore();

    expect(scrolledTo).toEqual(['member-profile-tab-equipment']);
    expect(screen.getByRole('heading', { name: 'Assigned Inventory' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Equipment' })).toHaveFocus();
    expect(window.location.search).toBe('?tab=equipment');
  });

  it('names what is missing', async () => {
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('button', { name: /^Requirements met/ })).toHaveTextContent('0 of 2');
    const list = await screen.findByRole('region', { name: 'Needs attention' });
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole('listitem')
          .map((item) => item.textContent)
      ).toEqual([
        'Annual hours8.5 of 24 hrsView',
        'CPRNot recordedView',
        'Thermal CameraChecked out, overdueView',
        'Emergency contactNone on fileAdd',
      ])
    );
  });

  it('links the latest training to the full history once there is more than it shows', async () => {
    getRecords.mockResolvedValue(
      ['CPR', 'Ladders', 'Pumps'].map((name) => ({
        id: name,
        course_name: name,
        status: 'completed',
        hours_completed: 1,
      }))
    );
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('link', { name: 'All 3 records' })).toHaveAttribute(
      'href',
      `/members/${targetUser.id}/training`
    );
  });

  it('opens the emergency contact editor from the list', async () => {
    renderWithRouter(<MemberProfilePage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Add: Emergency contact' }));

    expect(screen.getByRole('button', { name: /Add contact/i })).toBeVisible();
  });

  it('keeps a half-made edit while another tab is looked at', async () => {
    renderWithRouter(<MemberProfilePage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Edit contact information' }));
    const phone = screen.getByDisplayValue('555-0100');
    await userEvent.clear(phone);
    await userEvent.type(phone, '555-0177');
    await userEvent.click(screen.getByRole('tab', { name: 'Training' }));
    expect(phone).not.toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));

    expect(screen.getByDisplayValue('555-0177')).toBeVisible();
  });

  it('asks nothing of someone who has left except the equipment', async () => {
    getUserWithRoles.mockResolvedValue({
      ...targetUser,
      status: UserStatus.DROPPED_VOLUNTARY,
      emergency_contacts: [],
      profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
    });
    getComplianceSummary.mockResolvedValue({
      requirements_met: 0,
      requirements_total: 2,
      compliance_status: 'not_current_member',
      compliance_label: 'Not a Current Member',
      hours_this_year: 0,
    });
    renderWithRouter(<MemberProfilePage />);

    expect(await screen.findByRole('button', { name: 'View: Thermal Camera' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^Requirements met/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Annual hours|Emergency contact$/ })).not.toBeInTheDocument();
  });
});
