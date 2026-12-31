/**
 * An administrative member's rank field, on the screen that can change either.
 *
 * The server refuses the pair outright, so choosing Administrative clears the
 * rank in the same request, and choosing another class again before saving puts
 * back the rank the member held.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';

const mockGetUserWithRoles = vi.fn();
const mockUpdateUserProfile = vi.fn();
const mockChangeMembershipType = vi.fn();
const mockSetComplianceExemption = vi.fn();
const mockGetLocations = vi.fn();
const mockGetTierConfig = vi.fn();

vi.mock('../services/api', () => ({
  userService: {
    getUserConsents: () => Promise.resolve([]),
    getUserWithRoles: (...args: unknown[]) => mockGetUserWithRoles(...args) as unknown,
    updateUserProfile: (...args: unknown[]) => mockUpdateUserProfile(...args) as unknown,
    changeMembershipType: (...args: unknown[]) => mockChangeMembershipType(...args) as unknown,
    setComplianceExemption: (...args: unknown[]) => mockSetComplianceExemption(...args) as unknown,
  },
  memberStatusService: {
    // The status control reads the members-visible tier names; the fixtures
    // below state a ladder, of which the names endpoint serves ids and names.
    getTierNames: async (...args: unknown[]) => {
      const config = (await mockGetTierConfig(...args)) as
        { tiers?: { id: string; name: string; ranks_as?: string }[] } | undefined;
      return (config?.tiers ?? []).map(({ id, name, ranks_as }) => ({ id, name, ranks_as }));
    },
  },
  locationsService: {
    getLocations: (...args: unknown[]) => mockGetLocations(...args) as unknown,
  },
}));

const mockRetire = vi.fn();
const mockBringBack = vi.fn();
vi.mock('../services/memberRetirementService', () => ({
  memberRetirementService: {
    retire: (...args: unknown[]) => mockRetire(...args) as unknown,
    bringBack: (...args: unknown[]) => mockBringBack(...args) as unknown,
  },
}));

// The parts of the record that save on their own have their own tests.
vi.mock('../components/member-profile/ClearanceSection', () => ({ ClearanceSection: () => null }));
vi.mock('../components/member-profile/ServiceHistorySection', () => ({ ServiceHistorySection: () => null }));
vi.mock('../components/member-profile/SupervisorSection', () => ({ SupervisorSection: () => null }));
vi.mock('../components/member-profile/QualificationsSection', () => ({ QualificationsSection: () => null }));
vi.mock('../components/member-profile/MemberStatusControls', () => ({ MemberStatusControls: () => null }));
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isLoading: false, isModuleOn: () => true, enabledModules: null }),
}));
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ isConnected: () => false, loading: false }),
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useParams: () => ({ userId: 'u1' }) };
});

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    rankOptions: [
      { value: 'captain', label: 'Captain' },
      { value: 'firefighter', label: 'Firefighter' },
      { value: 'fire_chief', label: 'Fire Chief', disabled: true },
    ],
    ranks: [],
    loading: false,
    refetch: vi.fn(),
    formatRank: (r: string) => r,
  }),
}));

import toast from 'react-hot-toast';
import { renderWithRouter } from '../test/utils';
import { MemberAdminEditPage } from './MemberAdminEditPage';

const toastError = vi.spyOn(toast, 'error');

const member = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  username: 'dreyes',
  status: 'active',
  email: 'dreyes@dept.test',
  first_name: 'Dana',
  last_name: 'Reyes',
  full_name: 'Dana Reyes',
  roles: [],
  rank: 'captain',
  station: '',
  platoon: '',
  membership_number: 'FF-001',
  membership_type: 'active',
  member_class: 'operational',
  member_status: 'regular',
  emergency_contacts: [],
  ...overrides,
});

const rankSelect = () => screen.getByRole('combobox', { name: /^rank$/i });
const classSelect = () => screen.getByRole('combobox', { name: /member class/i });
const statusSelect = () => screen.getByRole('combobox', { name: /membership status/i });

const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }));
/** Opens the page on its first tab, whatever the previous test left in the address bar. */
const renderPage = async (tab?: string) => {
  window.history.replaceState({}, '', '/');
  renderWithRouter(<MemberAdminEditPage />);
  await waitFor(() => expect(mockGetUserWithRoles).toHaveBeenCalled());
  await screen.findByDisplayValue('Dana');
  if (tab) await openTab(tab);
};

const renderAndReturn = async () => {
  window.history.replaceState({}, '', '/');
  const view = renderWithRouter(<MemberAdminEditPage />);
  await screen.findByDisplayValue('Dana');
  await openTab('Membership');
  return view;
};

describe('MemberAdminEditPage rank field', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockResolvedValue([]);
    mockUpdateUserProfile.mockResolvedValue({});
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockResolvedValue(member());
  });

  it('lets an operational member hold a rank', async () => {
    await renderPage('Membership');

    expect(rankSelect()).toBeEnabled();
    expect(screen.queryByText(/do not hold an operational rank/i)).not.toBeInTheDocument();
  });

  // Rank options list the ranks in use. Without its own option the select
  // showed "Select Rank", as if the member had none.
  it('shows a retired rank the member still holds, and leaves it alone on save', async () => {
    const user = userEvent.setup();
    mockGetUserWithRoles.mockResolvedValue(member({ rank: 'commodore' }));
    await renderPage('Membership');

    expect(rankSelect()).toHaveValue('commodore');

    await openTab('Personal');
    await user.type(screen.getByDisplayValue('Dana'), 'e');
    await user.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    expect(mockUpdateUserProfile.mock.calls[0]?.[1]).not.toHaveProperty('rank');
  });

  it('greys out a rank the officer cannot give', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ rank: 'captain' }));
    await renderPage('Membership');
    expect(
      within(rankSelect()).getByRole('option', { name: 'Fire Chief (grants access you do not have)' })
    ).toBeDisabled();
  });

  it('still offers a rank the officer cannot give to the member who holds it', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ rank: 'fire_chief' }));
    await renderPage('Membership');
    expect(rankSelect()).toHaveValue('fire_chief');
    expect(within(rankSelect()).getByRole('option', { name: 'Fire Chief' })).toBeEnabled();
  });

  it('disables and explains the rank field for an administrative member', async () => {
    mockGetUserWithRoles.mockResolvedValue(
      member({ membership_type: 'administrative', member_class: 'administrative', rank: '' })
    );
    await renderPage('Membership');

    expect(rankSelect()).toBeDisabled();
    expect(screen.getByText(/do not hold an operational rank/i)).toBeInTheDocument();
  });

  it('leaves the rank field alone for a member on a custom membership tier', async () => {
    // A department tier (`senior`) is a standing, not a class. An operational
    // member on one keeps their rank; the status control shows the tier.
    mockGetUserWithRoles.mockResolvedValue(member({ membership_type: 'senior', member_status: 'senior' }));
    await renderPage('Membership');

    expect(rankSelect()).toBeEnabled();
    expect(statusSelect()).toHaveValue('senior');
  });

  it('reads the pair from the legacy value for a row written before it existed', async () => {
    mockGetUserWithRoles.mockResolvedValue(
      member({ membership_type: 'life', member_class: null, member_status: null })
    );
    await renderPage('Membership');

    expect(classSelect()).toHaveValue('operational');
    expect(statusSelect()).toHaveValue('life');
  });

  it('asks for a class that was never recorded, and saves it with the tier', async () => {
    const user = userEvent.setup();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [{ id: 'golden', name: 'Golden' }] });
    mockGetUserWithRoles.mockResolvedValue(
      member({ member_class: null, member_status: 'golden', membership_type: 'golden' })
    );
    await renderPage('Membership');

    expect(classSelect()).toHaveDisplayValue('Not recorded');
    expect(statusSelect()).toBeDisabled();

    await user.selectOptions(classSelect(), 'operational');
    expect(statusSelect()).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() =>
      expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { member_class: 'operational', member_status: 'golden' })
    );
  });

  it('can state an administrative life member, which one dropdown could not', async () => {
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');
    await user.selectOptions(statusSelect(), 'life');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.member_class).toBe('administrative');
    expect(payload.member_status).toBe('life');
    expect(mockChangeMembershipType).not.toHaveBeenCalled();
  });

  it('marks an operational member as no longer riding', async () => {
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.click(screen.getByRole('checkbox', { name: /no longer rides/i }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { no_longer_rides: true }));
  });

  it('puts a member back to riding', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ no_longer_rides: true }));
    const user = userEvent.setup();
    await renderPage('Membership');

    expect(screen.getByRole('checkbox', { name: /no longer rides/i })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: /no longer rides/i }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledWith('u1', { no_longer_rides: false }));
  });

  it('does not ask whether an administrative member rides', async () => {
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');

    expect(screen.queryByRole('checkbox', { name: /no longer rides/i })).not.toBeInTheDocument();
  });

  it('disables the rank field when the member is switched to administrative', async () => {
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');

    await waitFor(() => expect(rankSelect()).toBeDisabled());
    expect(screen.getByText(/do not hold an operational rank/i)).toBeInTheDocument();
  });

  it('sends class and status together, with the rank cleared, in the one profile save', async () => {
    // One request, not two: the pair and the rank land in the same PATCH, so
    // a refused pair (an unknown tier) leaves the rank exactly as it was, and
    // the server never sees a rank on an administrative member.
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.member_class).toBe('administrative');
    expect(payload.member_status).toBe('regular');
    expect(payload.rank).toBeNull();
    expect(mockChangeMembershipType).not.toHaveBeenCalled();
  });

  it('puts the rank back when Administrative was chosen by mistake', async () => {
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');
    expect(rankSelect()).toHaveValue('');
    await user.selectOptions(classSelect(), 'operational');

    expect(rankSelect()).toHaveValue('captain');
    expect(screen.getByText('No unsaved changes.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  });

  it('shows a stored rank and station that the lists no longer offer', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ rank: 'fire_marshal', station: 'Old Station 3' }));
    await renderPage('Membership');

    expect(rankSelect()).toHaveValue('fire_marshal');
    expect(screen.getByRole('combobox', { name: /station/i })).toHaveValue('Old Station 3');
  });

  it('names the account status in words', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ status: 'dropped_voluntary' }));
    await renderPage('Membership');

    expect(screen.queryByText(/dropped_voluntary/)).not.toBeInTheDocument();
    expect(screen.getByText(/Status: Dropped/)).toBeInTheDocument();
  });

  it('says what was saved when only the compliance exemption fails', async () => {
    const user = userEvent.setup();
    mockSetComplianceExemption.mockReset();
    mockSetComplianceExemption.mockRejectedValue({
      response: { status: 500, data: { detail: 'The database is busy' } },
    });
    await renderPage('Membership');

    await openTab('Personal');
    await user.type(screen.getByRole('textbox', { name: /middle name/i }), 'Jo');
    await openTab('Membership');
    await user.click(screen.getByRole('checkbox', { name: /exempt from compliance/i }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/The compliance exemption was not changed/)).toBeInTheDocument();
    expect(screen.getByText('The rest of the member information was saved.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /exempt from compliance/i })).toBeChecked();
  });

  it('keeps the rank when the classification change is rejected', async () => {
    const user = userEvent.setup();
    mockUpdateUserProfile.mockRejectedValue({
      response: { status: 400, data: { detail: "Unknown member_status 'cadet'" } },
    });
    await renderPage('Membership');

    await user.selectOptions(classSelect(), 'administrative');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/unknown member_status/i)).toBeInTheDocument();
    // The one request was refused whole, so nothing about the member changed.
    expect(mockUpdateUserProfile).toHaveBeenCalledTimes(1);
  });
});

// W11-10: cancelling "Confirm it's you" surfaces the server's 403
// LB-AUTH-013, and the page read every 403 as a missing permission, so an
// administrator was told to contact an administrator.
describe('MemberAdminEditPage — a cancelled confirmation', () => {
  const refusal = (code: string) =>
    Object.assign(new AxiosError('Request failed with status code 403'), {
      response: { status: 403, data: { detail: 'refused', code } },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockResolvedValue([]);
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockResolvedValue(member());
    mockUpdateUserProfile.mockReset();
  });

  it('says the confirmation was cancelled and the changes are still on the page', async () => {
    const user = userEvent.setup();
    mockUpdateUserProfile.mockRejectedValue(refusal('LB-AUTH-013'));
    await renderPage();

    await user.type(screen.getByRole('textbox', { name: /middle name/i }), 'Jo');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(
      await screen.findByText(
        "Not saved: the confirmation was cancelled. Your changes are still here; save again to confirm it's you."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/do not have permission/)).not.toBeInTheDocument();
  });

  it('still reports a real permission refusal as one', async () => {
    const user = userEvent.setup();
    mockUpdateUserProfile.mockRejectedValue(refusal('LB-PERM-001'));
    await renderPage();

    await user.type(screen.getByRole('textbox', { name: /middle name/i }), 'Jo');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText(/You do not have permission to update this member/)).toBeInTheDocument();
  });
});

describe('MemberAdminEditPage — clearing a date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockResolvedValue([]);
    mockUpdateUserProfile.mockResolvedValue({});
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockResolvedValue(member({ date_of_birth: '1980-01-01', hire_date: '2015-06-01' }));
  });

  it('sends an explicit null, not the empty string the input yields', async () => {
    // `Optional[date]` rejects '' with a 422, so the field could never be
    // cleared — and the 422's array-shaped `detail` then took the page down.
    const user = userEvent.setup();
    await renderPage();

    await user.clear(screen.getByDisplayValue('1980-01-01'));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.date_of_birth).toBeNull();
    expect(JSON.parse(JSON.stringify(payload))).toHaveProperty('date_of_birth', null);
  });

  it('clears the hire date the same way', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.clear(screen.getByDisplayValue('2015-06-01'));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.hire_date).toBeNull();
  });

  it('puts a 422 on its field instead of crashing the page', async () => {
    // FastAPI's validation handler answers with an array. Assigned straight to
    // state typed `string | null` it reached the JSX as an array, and React
    // threw "Objects are not valid as a React child" — the ErrorBoundary
    // replaced the whole page rather than showing the message. It is now
    // written under the field it belongs to (forms review F-2).
    const user = userEvent.setup();
    mockUpdateUserProfile.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'date_of_birth', message: 'Invalid date format.' }] } },
    });
    await renderPage();

    await user.clear(screen.getByDisplayValue('1980-01-01'));
    await user.click(screen.getByRole('button', { name: /save/i }));

    const dob = screen.getByLabelText(/^Date of Birth/);
    await waitFor(() => expect(dob).toHaveAccessibleDescription(/Date of birth needs a valid date\./));
    expect(dob).toHaveAttribute('aria-invalid', 'true');
  });
});

// Update payloads are dumped with exclude_unset, so '' was written through
// as an empty string rather than a clear: the street "cleared" in the
// workflow re-check came back as "" while the dates beside it came back null
// (MR-5). Each optional text field now sends null, as the dates do.
describe('MemberAdminEditPage — clearing a text field', () => {
  const filled = {
    middle_name: 'Lee',
    personal_email: 'dana@home.test',
    membership_number: 'FF-001',
    station: 'Station 1',
    platoon: 'B',
    phone: '703-555-0101',
    mobile: '703-555-0102',
    address_street: '12 Elm St',
    address_city: 'Falls Church',
    address_state: 'VA',
    address_zip: '22046',
    address_country: 'USA',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([{ id: 's1', name: 'Station 1' }]);
    mockUpdateUserProfile.mockReset();
    mockUpdateUserProfile.mockResolvedValue({});
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockReset();
    mockGetUserWithRoles.mockResolvedValue(member(filled));
  });

  it('sends null for every optional text field that is emptied', async () => {
    const user = userEvent.setup();
    await renderPage();

    for (const [field, value] of Object.entries(filled)) {
      if (field === 'station') continue;
      await user.clear(screen.getByDisplayValue(value));
    }
    await openTab('Membership');
    await user.selectOptions(screen.getByRole('combobox', { name: /^station$/i }), '');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    for (const field of Object.keys(filled)) {
      expect(payload).toHaveProperty(field, null);
    }
  });

  it('still sends a value that was changed, trimmed', async () => {
    const user = userEvent.setup();
    await renderPage();

    const platoon = screen.getByDisplayValue('B');
    await user.clear(platoon);
    await user.type(platoon, ' C ');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.platoon).toBe('C');
  });
});

describe('MemberAdminEditPage — emergency contacts', () => {
  beforeEach(() => {
    mockGetUserWithRoles.mockReset();
    mockUpdateUserProfile.mockReset();
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockUpdateUserProfile.mockResolvedValue({});
    mockGetUserWithRoles.mockResolvedValue(
      member({
        emergency_contacts: [
          { name: 'Pat Reyes', relationship: 'Spouse', phone: '555-0100', email: 'pat@example.org', is_primary: true },
        ],
      })
    );
  });

  it('adds a contact with no email instead of sending an empty string', async () => {
    // `EmergencyContact.email` is `EmailStr | None`, so '' was a 422 and the
    // new contact was lost.
    const user = userEvent.setup();
    await renderPage('Contact');

    await user.click(screen.getByRole('button', { name: /add contact/i }));
    await user.type(screen.getAllByRole('textbox', { name: /^name$/i })[1] ?? document.body, ' Sam Reyes ');
    await user.type(screen.getAllByRole('textbox', { name: /relationship/i })[1] ?? document.body, 'Brother');
    await user.type(screen.getAllByRole('textbox', { name: /^phone$/i })[2] ?? document.body, '555-0101');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    const payload = JSON.parse(JSON.stringify(mockUpdateUserProfile.mock.calls[0]?.[1])) as {
      emergency_contacts: Record<string, unknown>[];
    };
    expect(payload.emergency_contacts).toEqual([
      { name: 'Pat Reyes', relationship: 'Spouse', phone: '555-0100', email: 'pat@example.org', is_primary: true },
      { name: 'Sam Reyes', relationship: 'Brother', phone: '555-0101', is_primary: false },
    ]);
  });

  it('keeps one primary contact', async () => {
    const user = userEvent.setup();
    await renderPage('Contact');

    await user.click(screen.getByRole('button', { name: /add contact/i }));
    const primary = () => screen.getAllByRole('checkbox', { name: /primary/i });
    await user.click(primary()[1] ?? document.body);

    expect(primary()[0]).not.toBeChecked();
    expect(primary()[1]).toBeChecked();
  });

  it('names the incomplete contact and sends nothing', async () => {
    const user = userEvent.setup();
    await renderPage('Contact');

    await user.click(screen.getByRole('button', { name: /add contact/i }));
    await user.type(screen.getAllByRole('textbox', { name: /^name$/i })[1] ?? document.body, 'Sam Reyes');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(
      await screen.findByText('Emergency contact 2 needs a name, a relationship and a phone number.')
    ).toBeInTheDocument();
    expect(mockUpdateUserProfile).not.toHaveBeenCalled();
  });

  it('refuses a contact with no phone number, as the member’s own editor does', async () => {
    const user = userEvent.setup();
    await renderPage('Contact');

    await user.click(screen.getByRole('button', { name: /add contact/i }));
    await user.type(screen.getAllByRole('textbox', { name: /^name$/i })[1] ?? document.body, 'Sam Reyes');
    await user.type(screen.getAllByRole('textbox', { name: /relationship/i })[1] ?? document.body, 'Brother');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(await screen.findByText('Enter a phone number.')).toBeInTheDocument();
    expect(mockUpdateUserProfile).not.toHaveBeenCalled();
  });

  it('labels every field on the page', async () => {
    await renderPage();
    expect(screen.getByRole('textbox', { name: /first name/i })).toHaveValue('Dana');
    await openTab('Membership');
    expect(screen.getByRole('textbox', { name: /membership number/i })).toHaveValue('FF-001');
    expect(screen.getByRole('combobox', { name: /station/i })).toBeInTheDocument();
    await openTab('Contact');
    expect(screen.getByRole('textbox', { name: /street address/i })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^relationship$/i })).toHaveValue('Spouse');
  });
});

describe('MemberAdminEditPage — preferred name', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockUpdateUserProfile.mockReset();
    mockUpdateUserProfile.mockResolvedValue({});
    mockChangeMembershipType.mockReset();
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockReset();
    mockGetUserWithRoles.mockResolvedValue(member({ preferred_name: 'Dee' }));
  });

  const payload = () => mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;

  it('heads the page with the name the member goes by', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: /Dee Reyes/ })).toBeInTheDocument();
  });

  it('leaves the preferred name out of a save that did not change it', async () => {
    const user = userEvent.setup();
    await renderPage();

    const lastName = screen.getByRole('textbox', { name: /last name/i });
    await user.clear(lastName);
    await user.type(lastName, 'Reyes-Ortiz');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    expect(payload()).toHaveProperty('last_name', 'Reyes-Ortiz');
    expect(payload()).not.toHaveProperty('preferred_name');
  });

  it('sends a changed preferred name', async () => {
    const user = userEvent.setup();
    await renderPage();

    const input = screen.getByRole('textbox', { name: /preferred name/i });
    await user.clear(input);
    await user.type(input, 'Danny');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    expect(payload()).toHaveProperty('preferred_name', 'Danny');
  });

  it('sends null when the preferred name is cleared', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.clear(screen.getByRole('textbox', { name: /preferred name/i }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalled());
    expect(JSON.parse(JSON.stringify(payload()))).toHaveProperty('preferred_name', null);
  });
});

// Forms review F-1, with the owner's rule of 2026-11-05: an officer's save
// goes through with a blank legal name, the stored name is kept, and the
// blank field stays flagged until a name is entered.
describe('MemberAdminEditPage — blank legal name', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockUpdateUserProfile.mockReset();
    mockUpdateUserProfile.mockResolvedValue({});
    mockChangeMembershipType.mockResolvedValue({});
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockGetUserWithRoles.mockReset();
    mockGetUserWithRoles.mockResolvedValue(member({ middle_name: 'Lee' }));
  });

  it('saves the other changes and keeps the stored name', async () => {
    const user = userEvent.setup();
    await renderPage();

    const first = screen.getByLabelText(/^First Name/);
    await user.clear(first);
    expect(first).toHaveAccessibleDescription('Enter a first name.');
    const middle = screen.getByDisplayValue('Lee');
    await user.clear(middle);
    await user.type(middle, 'Quinn');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledTimes(1));
    const payload = mockUpdateUserProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('first_name');
    expect(payload).toHaveProperty('middle_name', 'Quinn');
    expect(await screen.findByText(/saved first name was kept/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^First Name/)).toHaveValue('Dana');
  });

  it('flags a name that was never recorded and still saves', async () => {
    mockGetUserWithRoles.mockResolvedValue(member({ middle_name: 'Lee', last_name: '' }));
    const user = userEvent.setup();
    await renderPage();

    const last = screen.getByLabelText(/^Last Name/);
    expect(last).toHaveAttribute('aria-invalid', 'true');
    const middle = screen.getByDisplayValue('Lee');
    await user.clear(middle);
    await user.type(middle, 'Quinn');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateUserProfile).toHaveBeenCalledTimes(1));
    expect(mockUpdateUserProfile.mock.calls[0]?.[1]).not.toHaveProperty('last_name');
    expect(await screen.findByText(/last name is still missing/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Last Name/)).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('MemberAdminEditPage Retired card', () => {
  const lifeMember = { member_status: 'life', membership_type: 'life' };
  const retired = { ...lifeMember, retired_on: '2026-01-31', no_longer_rides: true, compliance_exempt: true };
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });
  const changed = { user_id: 'u1', email_sent: true, shifts_released: 0 };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ tiers: [] });
    mockGetUserWithRoles.mockReset();
    mockUpdateUserProfile.mockReset();
    mockRetire.mockReset();
    mockBringBack.mockReset();
  });

  it('is offered for a Life member only, whatever the department calls the tier', async () => {
    mockGetUserWithRoles.mockResolvedValue(member());
    const { unmount } = await renderAndReturn();
    expect(screen.queryByRole('button', { name: 'Mark as Retired' })).not.toBeInTheDocument();
    unmount();

    mockGetTierConfig.mockResolvedValue({ tiers: [{ id: 'elder', name: 'Elder', ranks_as: 'life' }] });
    mockGetUserWithRoles.mockResolvedValue(member({ member_status: 'elder' }));
    await renderAndReturn();
    expect(await screen.findByRole('button', { name: 'Mark as Retired' })).toBeInTheDocument();
  });

  it('marks them Retired since a date, and keeps what was typed elsewhere', async () => {
    mockGetUserWithRoles.mockResolvedValue(member(lifeMember));
    mockRetire.mockResolvedValue({ ...changed, retired_on: '2026-01-31' });
    const user = userEvent.setup();
    await renderPage('Membership');
    await user.type(screen.getByLabelText('Platoon'), 'B');
    // An unsaved tick on a box the mark holds must not survive it.
    await user.click(box(/no longer rides/i));

    await user.click(screen.getByRole('button', { name: 'Mark as Retired' }));
    const dialog = await screen.findByRole('dialog');
    const since = within(dialog).getByLabelText(/Retired since/);
    await user.clear(since);
    await user.click(within(dialog).getByRole('button', { name: /Mark as Retired and email/ }));
    expect(within(dialog).getByText('Enter the date they retired.')).toBeInTheDocument();
    expect(mockRetire).not.toHaveBeenCalled();

    await user.type(since, '2026-01-31');
    mockGetUserWithRoles.mockResolvedValue(member(retired));
    await user.click(within(dialog).getByRole('button', { name: /Mark as Retired and email/ }));

    expect(await screen.findByRole('button', { name: 'Bring back from Retired' })).toBeInTheDocument();
    expect(mockRetire).toHaveBeenCalledWith('u1', '2026-01-31');
    expect(screen.getByText(/Retired since Jan 31, 2026/)).toBeInTheDocument();
    for (const name of [/no longer rides/i, /exempt from compliance/i]) {
      expect(box(name)).toBeChecked();
      expect(box(name)).toBeDisabled();
    }
    expect(screen.getByLabelText('Platoon')).toHaveValue('B');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Not saved yet: Membership.');
  });

  it('brings them back, and says when the email did not go out', async () => {
    mockGetUserWithRoles.mockResolvedValue(member(retired));
    mockBringBack.mockResolvedValue({ ...changed, retired_on: null, email_sent: false });
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.click(screen.getByRole('button', { name: 'Bring back from Retired' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('not cleared to staff');
    mockGetUserWithRoles.mockResolvedValue(member(lifeMember));
    await user.click(within(dialog).getByRole('button', { name: /Bring back and email/ }));

    expect(await screen.findByRole('button', { name: 'Mark as Retired' })).toBeInTheDocument();
    expect(mockBringBack).toHaveBeenCalledWith('u1');
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('please tell them yourself'));
    expect(box(/no longer rides/i)).toBeEnabled();
  });

  it('shows the refusal in the dialog', async () => {
    mockGetUserWithRoles.mockResolvedValue(member(lifeMember));
    mockRetire.mockRejectedValue(new Error('This member is already marked Retired.'));
    const user = userEvent.setup();
    await renderPage('Membership');

    await user.click(screen.getByRole('button', { name: 'Mark as Retired' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Mark as Retired and email/ }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already marked Retired');
  });
});
