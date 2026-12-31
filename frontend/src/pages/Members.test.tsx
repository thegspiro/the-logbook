/**
 * Members (roster) — permission-shaped surface.
 *
 * The roster is open to every member (`/members` carries no ProtectedRoute),
 * so the same page renders for a firefighter looking someone up and for the
 * membership coordinator working the list. These tests pin which half of the
 * page each of them gets, and that the row-click route into a member's
 * profile survives the removal of the Actions column that used to carry it.
 *
 * Both layouts are in the DOM at once: the phone cards and the desktop table
 * are separated by Tailwind's `md:hidden` / `hidden md:block`, which is CSS
 * and so does not remove either tree under jsdom. Every query below is scoped
 * to one layout or the other for that reason — an unscoped `getByText` finds
 * the member twice.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import { renderWithRouter } from '../test/utils';
import type { User } from '../types/user';
import { UserStatus } from '../constants/enums';

// Both roster endpoints answer from one fixture, so each test states its roster
// once whichever view it renders; the two recorders say which was asked (USR-8).
const mockRoster = vi.fn();
const mockGetUsers = vi.fn();
const mockGetDirectory = vi.fn();
const mockCheckContactInfoEnabled = vi.fn();
const mockReactivateMember = vi.fn();
const mockGetServiceHistory = vi.fn();
const mockGetTierConfig = vi.fn();
const mockGetTierNames = vi.fn();

vi.mock('../services/api', () => ({
  userService: {
    getUsers: (...args: unknown[]) => {
      mockGetUsers(...args);
      return mockRoster(...args) as unknown;
    },
    checkContactInfoEnabled: (...args: unknown[]) => mockCheckContactInfoEnabled(...args) as unknown,
    deleteUserWithMode: vi.fn(),
  },
  memberStatusService: {
    reactivateMember: (...args: unknown[]) => mockReactivateMember(...args) as unknown,
    getServiceHistory: (...args: unknown[]) => mockGetServiceHistory(...args) as unknown,
    // The class/status filters offer the department's tiers; none here.
    getTierConfig: (...args: unknown[]) => mockGetTierConfig(...args) as unknown,
    getTierNames: (...args: unknown[]) => mockGetTierNames(...args) as unknown,
  },
}));

vi.mock('../services/memberDirectoryService', () => ({
  memberDirectoryService: {
    getDirectory: (...args: unknown[]) => {
      mockGetDirectory(...args);
      return mockRoster(...args) as unknown;
    },
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockCheckPermission = vi.fn();
const mockAuthState: Record<string, unknown> = {
  user: { id: 'me' },
  checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as unknown,
};
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

// The department's own rank names, as useRanks resolves them.
vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    formatRank: (code: string | null | undefined) => (code === 'captain' ? 'Captain' : (code ?? '')),
  }),
}));

// Import AFTER mocks
import Members from './Members';

function makeMember(overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    organization_id: 'org-1',
    username: 'ladams',
    email: 'ladams@example.org',
    first_name: 'Laura',
    last_name: 'Adams',
    membership_number: '030',
    status: UserStatus.ACTIVE,
    hire_date: '2020-12-06',
    ...overrides,
  };
}

const ROSTER: User[] = [
  makeMember(),
  makeMember({
    id: 'u2',
    username: 'banderson',
    // Deliberately not "banderson@..." — the email is searchable for everyone,
    // so a username-shaped address would let the username-search assertions
    // below pass on the email match instead.
    email: 'brian.a@example.org',
    first_name: 'Brian',
    last_name: 'Anderson',
    membership_number: '011',
    hire_date: '2015-01-05',
  }),
];

// The roster keeps today's filter choices in localStorage, so one test's
// choice would otherwise open the next test's roster.
beforeEach(() => localStorage.clear());

/** The desktop table — the surface every column assertion targets. */
function table(): HTMLElement {
  return screen.getByRole('table');
}

/** The phone card list, which mirrors the table under `md:hidden`. */
function cards(): HTMLElement {
  return screen.getByRole('list', { name: 'Members' });
}

function columnLabels(): (string | undefined)[] {
  return within(table())
    .getAllByRole('columnheader')
    .map((h) => h.textContent?.trim());
}

async function renderRoster(): Promise<void> {
  renderWithRouter(<Members />);
  await screen.findByRole('table');
  expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
}

/**
 * Grant an exact permission set rather than a blanket boolean. members.manage
 * and users.create are not the same population -- the Captain, Vice President
 * and Assistant Secretary positions hold the first without the second -- and a
 * mock answering true to everything cannot tell them apart.
 */
function installDefaults(held: string[]): void {
  // Reset rather than clear: an implementation left by a neighbouring block
  // survives vi.clearAllMocks(), and what checkPermission returns is this
  // file's entire subject (CLAUDE.md pitfall #28).
  mockRoster.mockReset();
  mockGetUsers.mockReset();
  mockGetDirectory.mockReset();
  mockCheckContactInfoEnabled.mockReset();
  mockCheckPermission.mockReset();
  mockNavigate.mockReset();
  mockReactivateMember.mockReset();
  mockReactivateMember.mockResolvedValue({ user_id: 'u3', new_status: UserStatus.ACTIVE });
  mockGetServiceHistory.mockReset();
  mockGetServiceHistory.mockResolvedValue({
    user_id: 'u3',
    hire_date: '2015-09-24',
    periods: [],
    credited_days: 0,
    credited_years: 0,
    prior_days: 0,
    effective_service_start: null,
    is_recorded: true,
    is_estimated: false,
    default_rejoin_credit: 'continue',
  });
  mockGetTierConfig.mockReset();
  mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
  mockGetTierNames.mockReset();
  mockGetTierNames.mockResolvedValue([]);
  mockRoster.mockResolvedValue(ROSTER);
  mockCheckContactInfoEnabled.mockResolvedValue({
    enabled: true,
    show_email: true,
    show_phone: false,
    show_mobile: false,
  });
  mockCheckPermission.mockImplementation((permission: unknown) => held.includes(permission as string));
}

describe('Members roster — regular member (no members.manage)', () => {
  beforeEach(() => installDefaults([]));

  it('loads the narrow directory, not the full roster record', async () => {
    renderWithRouter(<Members />);

    await waitFor(() => expect(mockGetDirectory).toHaveBeenCalledTimes(1));
    expect(mockGetUsers).not.toHaveBeenCalled();
  });

  it('shows a mobile number, and never a phone the department hides', async () => {
    mockCheckContactInfoEnabled.mockResolvedValue({
      enabled: true,
      show_email: false,
      show_phone: false,
      show_mobile: true,
    });
    mockRoster.mockResolvedValue([makeMember({ phone: '703-555-0100', mobile: '703-555-0199' })]);
    renderWithRouter(<Members />);

    // Once on the phone card and once in the table.
    expect(await screen.findAllByText('703-555-0199')).toHaveLength(2);
    expect(screen.queryByText('703-555-0100')).not.toBeInTheDocument();
  });

  // The tier config answers members.manage only, so asking for it on a
  // member's directory put a 403 in every member's console for nothing.
  it('does not ask for the tier config it would be refused', async () => {
    renderWithRouter(<Members />);

    await waitFor(() => expect(mockGetDirectory).toHaveBeenCalledTimes(1));
    expect(mockGetTierConfig).not.toHaveBeenCalled();
  });

  // W15-4: a member's directory opens on Active members; the server already
  // leaves archived ones out of it.
  it('opens on Active members, and All Statuses shows the rest', async () => {
    const user = userEvent.setup();
    mockRoster.mockResolvedValue([
      ...ROSTER,
      makeMember({
        id: 'u4',
        username: 'iinactive',
        email: 'ina@example.org',
        first_name: 'Ina',
        last_name: 'Inactive',
        membership_number: '099',
        status: UserStatus.SUSPENDED,
      }),
    ]);
    await renderRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
    expect(within(table()).queryByText('Ina Inactive')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');
    expect(await within(table()).findByText('Ina Inactive')).toBeInTheDocument();
  });

  it('hides the username under each member name, in both layouts', async () => {
    await renderRoster();

    expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
    expect(screen.queryByText('@ladams')).not.toBeInTheDocument();
    expect(screen.queryByText('@banderson')).not.toBeInTheDocument();
  });

  it('hides the Hire Date and Actions columns', async () => {
    await renderRoster();

    expect(columnLabels()).toEqual(expect.arrayContaining(['Member', 'Member #', 'Contact', 'Status']));
    expect(columnLabels()).not.toContain('Hire Date');
    expect(columnLabels()).not.toContain('Actions');
    expect(screen.queryByText('12/6/2020')).not.toBeInTheDocument();
  });

  it("shows each member's rank so a newcomer can tell who is who", async () => {
    installDefaults([]);
    mockRoster.mockResolvedValue([makeMember({ rank: 'captain' }), ROSTER[1]]);
    await renderRoster();

    expect(columnLabels()).toContain('Rank');
    expect(within(table()).getByText('Captain')).toBeInTheDocument();
    expect(within(cards()).getByText('Captain')).toBeInTheDocument();
  });

  it('drops the member-number column when nobody has a number yet', async () => {
    installDefaults([]);
    mockRoster.mockResolvedValue(ROSTER.map((m) => ({ ...m, membership_number: undefined })));
    await renderRoster();

    expect(columnLabels()).not.toContain('Member #');
    expect(columnLabels()).toEqual(expect.arrayContaining(['Member', 'Rank', 'Status']));
  });

  it('hides bulk selection and the CSV export', async () => {
    await renderRoster();

    expect(screen.queryByLabelText('Select all members on this page')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select Laura Adams')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });

  it('hides the row action buttons on the phone layout too', async () => {
    await renderRoster();

    expect(within(cards()).queryByRole('button')).not.toBeInTheDocument();
    expect(within(cards()).getByRole('link', { name: 'Laura Adams' })).toBeInTheDocument();
  });

  it('uses the Members navigation label for the directory heading', async () => {
    await renderRoster();

    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
  });

  it('opens the member profile when the row is clicked', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.click(within(table()).getByText('030'));

    expect(mockNavigate).toHaveBeenCalledWith('/members/u1');
  });

  it('opens the member profile when the phone card is tapped', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.click(within(cards()).getByText('#030'));

    expect(mockNavigate).toHaveBeenCalledWith('/members/u1');
  });

  it('keeps the member name a real link, so it works from the keyboard', async () => {
    await renderRoster();

    expect(within(table()).getByRole('link', { name: 'Laura Adams' })).toHaveAttribute('href', '/members/u1');
  });

  it('does not match a search against the hidden username', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.type(screen.getByLabelText(/search by name/i), 'banderson');

    expect(await screen.findByText('No Members Found')).toBeInTheDocument();
    expect(screen.queryByText('Brian Anderson')).not.toBeInTheDocument();
  });

  it('still matches a search against name, member number and email', async () => {
    const user = userEvent.setup();
    await renderRoster();

    const search = screen.getByLabelText(/search by name/i);

    await user.type(search, 'Anderson');
    expect(await within(table()).findByText('Brian Anderson')).toBeInTheDocument();
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, '030');
    expect(await within(table()).findByText('Laura Adams')).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'brian.a@example.org');
    expect(await within(table()).findByText('Brian Anderson')).toBeInTheDocument();
  });

  // W10: with the department's work-email visibility off, every email in the
  // roster is null, so the box must not promise an email search.
  it('offers email search only when emails are shown', async () => {
    mockRoster.mockResolvedValue(ROSTER.map((m) => ({ ...m, email: null })));
    renderWithRouter(<Members />);

    expect(await screen.findByLabelText('Search by name or membership number…')).toBeInTheDocument();
    expect(screen.queryByLabelText(/or email/i)).not.toBeInTheDocument();
  });

  it('leaves the roster blank when it is empty and nothing is filtered', async () => {
    mockRoster.mockResolvedValue([]);
    renderWithRouter(<Members />);

    // The card exists to offer Add Member / Import CSV, so a member with an
    // unfiltered empty roster gets nothing rather than a prompt they cannot act on.
    await waitFor(() => expect(mockRoster).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('No Members Found')).not.toBeInTheDocument());
    expect(screen.queryByText(/Add your first member, or import members/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Add Member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Member/i })).not.toBeInTheDocument();
  });

  it('still reports an empty filter result', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.selectOptions(screen.getByRole('combobox', { name: /filter by status/i }), 'not_cleared');

    // Feedback on the filter they chose, without the create prompt.
    expect(await screen.findByText('No Members Found')).toBeInTheDocument();
    expect(screen.getByText('Try adjusting your search or filters')).toBeInTheDocument();
    expect(screen.queryByText(/Add your first member, or import members/i)).not.toBeInTheDocument();
  });
});

describe('Members roster — captain (members.manage without users.create)', () => {
  // The Captain, Vice President and Assistant Secretary positions, and the
  // Captain rank, are seeded this way. Adding and importing land on
  // MembersAdminHub tabs gated on users.create -- what POST /users enforces --
  // and the hub falls back to Manage rather than erroring, so an Add Member
  // button offered here would silently drop the click.
  beforeEach(() => installDefaults(['members.manage']));

  it('withholds Add Member and Import CSV from the toolbar', async () => {
    renderWithRouter(<Members />);

    await screen.findByRole('table');
    expect(screen.queryByRole('link', { name: /Add Member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import/i })).not.toBeInTheDocument();
  });

  it('withholds the add-or-import prompt on an empty roster', async () => {
    mockRoster.mockResolvedValue([]);
    renderWithRouter(<Members />);

    // The heading still answers the question they came with; it is the
    // invitation that is withheld.
    expect(await screen.findByText('No Members Found')).toBeInTheDocument();
    expect(screen.queryByText('Add your first member, or import members from a CSV file.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Add Member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Member/i })).not.toBeInTheDocument();
  });

  it('keeps the management columns and the CSV export it does hold', async () => {
    renderWithRouter(<Members />);

    await screen.findByRole('table');
    expect(within(table()).getByText('Hire Date')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export/i })).toBeInTheDocument();
  });
});

describe('Members roster — membership coordinator (members.manage)', () => {
  beforeEach(() => installDefaults(['members.manage', 'users.create']));

  it('loads the full roster record, not the directory', async () => {
    renderWithRouter(<Members />);

    await waitFor(() => expect(mockGetUsers).toHaveBeenCalledTimes(1));
    expect(mockGetDirectory).not.toHaveBeenCalled();
  });

  // The filter's labels come from the members-visible tier names, the same
  // source a member's directory uses, so officer and member read one label.
  it('asks for the tier names, to label the membership-status filter', async () => {
    renderWithRouter(<Members />);

    await waitFor(() => expect(mockGetTierNames).toHaveBeenCalled());
    expect(mockGetTierConfig).not.toHaveBeenCalled();
  });

  it('opens on All Current, which leaves archived members out', async () => {
    renderWithRouter(<Members />);

    await waitFor(() => expect(mockGetUsers).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Filter by status')).toHaveValue('current');
  });

  it('offers the add and import prompt on an empty roster', async () => {
    mockRoster.mockResolvedValue([]);
    renderWithRouter(<Members />);

    expect(await screen.findByText('No Members Found')).toBeInTheDocument();
    expect(screen.getByText('Add your first member, or import members from a CSV file.')).toBeInTheDocument();
    // Two: the toolbar's, which a manager always has, plus the card's own action.
    expect(screen.getAllByRole('link', { name: /Add Member/i })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Add Member/i })).toHaveLength(1);
  });

  it('keeps the username, Hire Date and Actions columns', async () => {
    await renderRoster();

    expect(within(table()).getByText('@ladams')).toBeInTheDocument();
    expect(columnLabels()).toContain('Hire Date');
    expect(columnLabels()).toContain('Actions');
    // hire_date is a bare DATE ("2020-12-06"). It is a calendar date, so it
    // reads as the 6th here and in every other timezone -- this assertion said
    // 12/5/2020 until formatDate stopped shifting calendar dates.
    expect(within(table()).getByText('12/6/2020')).toBeInTheDocument();
  });

  it('keeps bulk selection and CSV export without renaming the directory', async () => {
    await renderRoster();

    expect(screen.getByLabelText('Select all members on this page')).toBeInTheDocument();
    expect(screen.getByLabelText('Select Laura Adams')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /export/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument();
  });

  it('labels the removal action the same way in the table and phone cards', async () => {
    await renderRoster();

    for (const layout of [table(), cards()]) {
      expect(within(layout).getByRole('button', { name: 'Remove Laura Adams' })).toHaveAttribute(
        'title',
        'Remove Laura Adams'
      );
    }
  });

  it('matches a search against the username it displays', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.type(screen.getByLabelText(/search by name/i), 'banderson');

    expect(await within(table()).findByText('Brian Anderson')).toBeInTheDocument();
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
  });

  it('opens the profile from a row click without tripping the selection checkbox', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.click(screen.getByLabelText('Select Laura Adams'));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Select Laura Adams')).toBeChecked();

    await user.click(within(table()).getByText('030'));
    expect(mockNavigate).toHaveBeenCalledWith('/members/u1');
  });

  it('does not offer to delete the signed-in member', async () => {
    mockRoster.mockResolvedValue([makeMember({ id: 'me', first_name: 'Me', last_name: 'Myself' })]);
    renderWithRouter(<Members />);
    await screen.findByRole('table');
    expect(within(table()).getByText('Me Myself')).toBeInTheDocument();

    expect(within(table()).getByLabelText('View or edit Me Myself')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Me Myself')).not.toBeInTheDocument();
  });
});

describe('Members roster — archived members', () => {
  const ARCHIVED = makeMember({
    id: 'u3',
    username: 'cformer',
    email: 'c.former@example.org',
    first_name: 'Casey',
    last_name: 'Former',
    membership_number: '007',
    status: UserStatus.ARCHIVED,
  });

  describe('as a membership coordinator (members.manage)', () => {
    beforeEach(() => {
      installDefaults(['members.manage', 'users.create']);
      mockRoster.mockResolvedValue([...ROSTER, ARCHIVED]);
    });

    it('leaves archived members out of the opening list and the total', async () => {
      await renderRoster();

      expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
      expect(within(table()).queryByText('Casey Former')).not.toBeInTheDocument();
      // The card is a label and a number in one box; match the box whole.
      expect(
        screen.getByText(
          (_, element) => element?.tagName === 'DIV' && element.textContent === `Total Members${ROSTER.length}`
        )
      ).toBeInTheDocument();
    });

    it('shows archived members under All Statuses', async () => {
      const user = userEvent.setup();
      await renderRoster();

      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');

      expect(await within(table()).findByText('Casey Former')).toBeInTheDocument();
      expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
    });

    it('offers an Archived filter that narrows the list to archived members', async () => {
      const user = userEvent.setup();
      await renderRoster();

      await user.selectOptions(screen.getByLabelText('Filter by status'), 'archived');

      expect(await within(table()).findByText('Casey Former')).toBeInTheDocument();
      expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
    });

    it('offers Reactivate only on archived rows, in both layouts', async () => {
      const user = userEvent.setup();
      await renderRoster();
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');

      expect(within(table()).getByLabelText('Reactivate Casey Former')).toBeInTheDocument();
      expect(within(cards()).getByLabelText('Reactivate Casey Former')).toBeInTheDocument();
      expect(screen.queryByLabelText('Reactivate Laura Adams')).not.toBeInTheDocument();
    });

    it('reactivates through the dialog and reloads the roster', async () => {
      const user = userEvent.setup();
      await renderRoster();
      expect(mockRoster).toHaveBeenCalledTimes(1);
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'archived');

      await user.click(within(table()).getByLabelText('Reactivate Casey Former'));
      await screen.findByRole('group', { name: /Earlier service/ });
      await user.type(screen.getByLabelText(/Reason/), 'Moved back to the district');
      await user.click(screen.getByRole('button', { name: 'Reactivate' }));

      await waitFor(() => expect(mockRoster).toHaveBeenCalledTimes(2));
      expect(mockReactivateMember).toHaveBeenCalledWith(
        'u3',
        expect.objectContaining({ reason: 'Moved back to the district', service_credit: 'continue' })
      );
    });
  });

  describe('as a regular member (no members.manage)', () => {
    beforeEach(() => {
      installDefaults([]);
      mockRoster.mockResolvedValue([...ROSTER, ARCHIVED]);
    });

    it('neither offers the Archived filter nor the Reactivate action', async () => {
      await renderRoster();

      const filter = screen.getByLabelText('Filter by status');
      expect(within(filter).queryByRole('option', { name: 'Archived' })).not.toBeInTheDocument();
      // The directory never holds archived members, so All Current would only
      // repeat All Statuses.
      expect(within(filter).queryByRole('option', { name: 'All Current' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Reactivate Casey Former')).not.toBeInTheDocument();
    });
  });
});

describe('Members roster — dropped and deceased members', () => {
  // Owner decision, 2026-12-20: dropped and deceased members have left the
  // department. A coordinator finds them only by asking for them; nobody
  // else is offered them, and no total counts them.
  const DROPPED = makeMember({
    id: 'u4',
    username: 'dgone',
    email: 'd.gone@example.org',
    first_name: 'Dale',
    last_name: 'Dropped',
    membership_number: '044',
    status: UserStatus.DROPPED_VOLUNTARY,
  });
  const DROPPED_INVOLUNTARY = makeMember({
    id: 'u5',
    username: 'eremoved',
    email: 'e.removed@example.org',
    first_name: 'Erin',
    last_name: 'Removed',
    membership_number: '055',
    status: UserStatus.DROPPED_INVOLUNTARY,
  });
  const DECEASED = makeMember({
    id: 'u6',
    username: 'flife',
    email: 'f.life@example.org',
    first_name: 'Frank',
    last_name: 'Lifer',
    membership_number: '066',
    status: UserStatus.DECEASED,
  });
  const SUSPENDED = makeMember({
    id: 'u7',
    username: 'gaway',
    email: 'g.away@example.org',
    first_name: 'Gale',
    last_name: 'Away',
    membership_number: '077',
    status: UserStatus.SUSPENDED,
  });

  const renderAt = (url: string) =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <ConfirmProvider>
          <Members />
        </ConfirmProvider>
      </MemoryRouter>
    );

  function tile(label: string, value: number): HTMLElement {
    // The card is a label and a number in one box; match the box whole.
    return screen.getByText((_, element) => element?.tagName === 'DIV' && element.textContent === `${label}${value}`);
  }

  describe('as a membership coordinator (members.manage)', () => {
    beforeEach(() => {
      installDefaults(['members.manage', 'users.create']);
      mockRoster.mockResolvedValue([...ROSTER, DROPPED, DROPPED_INVOLUNTARY, DECEASED, SUSPENDED]);
    });

    it('leaves dropped and deceased members out of the opening list and the total', async () => {
      await renderRoster();

      expect(within(table()).getByText('Gale Away')).toBeInTheDocument();
      expect(within(table()).queryByText('Dale Dropped')).not.toBeInTheDocument();
      expect(within(table()).queryByText('Erin Removed')).not.toBeInTheDocument();
      expect(within(table()).queryByText('Frank Lifer')).not.toBeInTheDocument();
      expect(tile('Total Members', ROSTER.length + 1)).toBeInTheDocument();
      expect(tile('Former', 3)).toBeInTheDocument();
    });

    it('counts and lists the members not cleared to staff', async () => {
      const user = userEvent.setup();
      mockRoster.mockResolvedValue([
        ...ROSTER,
        makeMember({
          id: 'u8',
          username: 'htrainee',
          email: 'h.trainee@example.org',
          first_name: 'Hal',
          last_name: 'Trainee',
          membership_number: '088',
          cleared_to_staff: false,
        }),
      ]);
      await renderRoster();

      expect(tile('Not cleared to staff', 1)).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText('Filter by status'), 'Not cleared to staff');
      expect(await within(table()).findByText('Hal Trainee')).toBeInTheDocument();
      expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
    });

    it('offers a Dropped filter that lists both kinds of dropped member', async () => {
      const user = userEvent.setup();
      await renderRoster();

      await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');

      expect(await within(table()).findByText('Dale Dropped')).toBeInTheDocument();
      expect(within(table()).getByText('Erin Removed')).toBeInTheDocument();
      expect(within(table()).queryByText('Frank Lifer')).not.toBeInTheDocument();
      expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
    });

    it('opens on Dropped from a ?status=dropped link', async () => {
      renderAt('/members?status=dropped');

      expect(await within(await screen.findByRole('table')).findByText('Dale Dropped')).toBeInTheDocument();
      expect(screen.getByLabelText('Filter by status')).toHaveValue('dropped');
    });
  });

  describe('as a regular member (no members.manage)', () => {
    beforeEach(() => installDefaults([]));

    it('offers neither the Dropped nor the Deceased filter, nor the Former tile', async () => {
      await renderRoster();

      const filter = screen.getByLabelText('Filter by status');
      expect(within(filter).queryByRole('option', { name: 'Dropped' })).not.toBeInTheDocument();
      expect(within(filter).queryByRole('option', { name: 'Deceased' })).not.toBeInTheDocument();
      expect(screen.queryByText('Former')).not.toBeInTheDocument();
    });

    it('ignores a ?status=dropped link and opens on Active', async () => {
      renderAt('/members?status=dropped');

      await screen.findByRole('table');
      expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
    });
  });
});

describe('Members roster — filter choices kept for the day', () => {
  // Owner request, 2026-12-20: coming back to the roster reopens it on the
  // filters chosen earlier that day; the next day it opens on its defaults.
  const DROPPED = makeMember({
    id: 'u4',
    username: 'dgone',
    email: 'd.gone@example.org',
    first_name: 'Dale',
    last_name: 'Dropped',
    status: UserStatus.DROPPED_VOLUNTARY,
  });

  beforeEach(() => {
    installDefaults(['members.manage']);
    mockRoster.mockResolvedValue([...ROSTER, DROPPED]);
  });

  afterEach(() => vi.useRealTimers());

  const openRoster = async (url = '/members') => {
    const view = render(
      <MemoryRouter initialEntries={[url]}>
        <ConfirmProvider>
          <Members />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findByRole('table');
    return view;
  };

  it('reopens on the filters chosen earlier today, but not on the search', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');
    await user.type(screen.getByLabelText(/search by name/i), 'Dale');
    first.unmount();

    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('dropped');
    expect(screen.getByLabelText(/search by name/i)).toHaveValue('');
    expect(await within(table()).findByText('Dale Dropped')).toBeInTheDocument();
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
  });

  it('opens on the defaults the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T20:00:00Z'));
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');
    first.unmount();
    // Remembered, so what follows tests the reason it is not used.
    expect(localStorage.getItem('members_roster_filters:me')).toContain('"status":"dropped"');

    // 9 AM the next morning in the department's time zone (America/New_York).
    vi.setSystemTime(new Date('2026-12-21T14:00:00Z'));
    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('current');
  });

  it('lets a link to a status win over the remembered choice', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');
    first.unmount();
    // Remembered, so what follows tests the reason it is not used.
    expect(localStorage.getItem('members_roster_filters:me')).toContain('"status":"dropped"');

    await openRoster('/members?status=active');

    expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
  });

  it('opens a link on the whole list it points at, not on remembered row filters', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by member class'), 'social');
    first.unmount();
    expect(localStorage.getItem('members_roster_filters:me')).toContain('"memberClass":"social"');

    await openRoster('/members?status=active');

    expect(screen.getByLabelText('Filter by member class')).toHaveValue('all');
    expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
  });

  it('does not save the view a link opened over the choices made before it', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');
    first.unmount();

    const linked = await openRoster('/members?status=active');
    linked.unmount();
    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('dropped');
  });

  it('saves a link-opened view once the viewer changes something in it', async () => {
    const user = userEvent.setup();
    const linked = await openRoster('/members?status=active');
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');
    linked.unmount();

    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('all');
  });

  it('reopens on what a link-opened view was narrowed to after Back from a profile', async () => {
    mockRoster.mockResolvedValue([
      ...ROSTER,
      makeMember({ id: 'u9', first_name: 'Sol', last_name: 'Social', member_class: 'social' }),
    ]);
    let location = '';
    const Probe = () => {
      const here = useLocation();
      location = `${here.pathname}${here.search}`;
      return null;
    };
    const user = userEvent.setup();
    const view = render(
      <MemoryRouter initialEntries={['/members?status=active']}>
        <ConfirmProvider>
          <Members />
          <Probe />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findByRole('table');
    await user.selectOptions(screen.getByLabelText('Filter by member class'), 'social');
    await waitFor(() => expect(location).toBe('/members'));
    view.unmount();

    // Back returns to that same history entry, now without the link's seed.
    await openRoster(location);

    expect(screen.getByLabelText('Filter by member class')).toHaveValue('social');
    expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
  });

  it('does not reopen on a choice this viewer is no longer offered', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'dropped');
    first.unmount();
    // Remembered, so what follows tests the reason it is not used.
    expect(localStorage.getItem('members_roster_filters:me')).toContain('"status":"dropped"');

    installDefaults([]);
    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
  });
});

describe('Members roster — page kept for the day', () => {
  // Owner request, 2026-12-26. How far down the page the viewer was needs a
  // real layout, so members-return-to-place.spec.ts covers that half.
  const crew = Array.from({ length: 60 }, (_, i) =>
    makeMember({
      id: `m${i}`,
      username: `m${i}`,
      email: `m${i}@example.org`,
      first_name: 'Crew',
      last_name: `Member${String(i).padStart(2, '0')}`,
      membership_number: String(i),
    })
  );

  beforeEach(() => {
    installDefaults(['members.manage']);
    mockRoster.mockResolvedValue(crew);
  });

  afterEach(() => vi.useRealTimers());

  const openRoster = async (url = '/members') => {
    const view = render(
      <MemoryRouter initialEntries={[url]}>
        <ConfirmProvider>
          <Members />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findByRole('table');
    return view;
  };
  const pager = () => within(screen.getByRole('navigation', { name: 'Pagination' }));
  const topPager = () => within(screen.getByRole('navigation', { name: 'Pagination, above the list' }));

  it('reopens on the page the viewer left', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.click(pager().getByRole('button', { name: '2' }));
    first.unmount();

    await openRoster();

    expect(pager().getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');
    expect(within(table()).getByText('Crew Member25')).toBeInTheDocument();
    expect(within(table()).queryByText('Crew Member00')).not.toBeInTheDocument();
  });

  it('opens on the first page the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 11:30 PM in the department's time zone (America/New_York).
    vi.setSystemTime(new Date('2026-12-27T04:30:00Z'));
    const user = userEvent.setup();
    const first = await openRoster();
    await user.click(pager().getByRole('button', { name: '2' }));
    first.unmount();
    expect(localStorage.getItem('members_roster_place:me')).toContain('"page":2');

    // 12:05 AM.
    vi.setSystemTime(new Date('2026-12-27T05:05:00Z'));
    await openRoster();

    expect(pager().getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
  });

  it('does not carry the page into a new day when the list is left open past midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 11:55 PM in the department's time zone (America/New_York).
    vi.setSystemTime(new Date('2026-12-27T04:55:00Z'));
    const user = userEvent.setup();
    const first = await openRoster();
    await user.click(pager().getByRole('button', { name: '2' }));

    // 12:05 AM, on the same open page.
    vi.setSystemTime(new Date('2026-12-27T05:05:00Z'));
    fireEvent.scroll(window);
    first.unmount();
    await openRoster();

    expect(pager().getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
  });

  it('goes to the first page when a filter changes, and keeps that', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.click(pager().getByRole('button', { name: '2' }));
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'all');
    expect(pager().getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
    first.unmount();

    await openRoster();

    expect(pager().getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
  });

  it('comes back to the page from before a search', async () => {
    const user = userEvent.setup();
    const first = await openRoster();
    await user.click(pager().getByRole('button', { name: '2' }));
    await user.type(screen.getByLabelText(/search by name/i), 'Member4');
    first.unmount();

    await openRoster();

    expect(pager().getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the page of a list a dashboard link opened, apart from the chosen list', async () => {
    const user = userEvent.setup();
    const linked = await openRoster('/members?status=active');
    await user.click(pager().getByRole('button', { name: '3' }));
    linked.unmount();

    const again = await openRoster('/members?status=active');
    expect(pager().getByRole('button', { name: '3' })).toHaveAttribute('aria-current', 'page');
    again.unmount();
    await openRoster();

    expect(screen.getByLabelText('Filter by status')).toHaveValue('current');
    expect(pager().getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'page');
  });

  it('changes page from the controls above the list too', async () => {
    const user = userEvent.setup();
    await openRoster();

    await user.click(topPager().getByRole('button', { name: 'Next page' }));

    expect(within(table()).getByText('Crew Member25')).toBeInTheDocument();
    expect(pager().getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('Members roster — ID card officer (members.manage_id_cards only)', () => {
  // The officer who issues ID credentials selects members to print their
  // badges and cards, but does not thereby gain the roster CSV export.
  beforeEach(() => installDefaults(['members.manage_id_cards']));

  it('can select members and print badges or ID cards, but not export them', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.click(screen.getByLabelText('Select Laura Adams'));

    expect(screen.getByRole('link', { name: /Print Badges/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Export/i })).not.toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Print ID Cards/i })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/members\/print-id-cards\?ids=/)
    );
  });
});

describe('Members roster — bulk bar for members.manage', () => {
  beforeEach(() => installDefaults(['members.manage']));

  it('offers ID cards alongside badges and the selected-member export', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.click(screen.getByLabelText('Select Laura Adams'));

    expect(screen.getByRole('link', { name: /Print ID Cards/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export Selected/i })).toBeInTheDocument();
  });
});

describe('Members roster — selection across pages and filters', () => {
  const crew = Array.from({ length: 30 }, (_, i) =>
    makeMember({
      id: `m${i}`,
      username: `m${i}`,
      email: `m${i}@example.org`,
      first_name: 'Crew',
      last_name: `Member${String(i).padStart(2, '0')}`,
      membership_number: String(i),
    })
  );

  beforeEach(() => {
    installDefaults(['members.manage']);
    mockRoster.mockResolvedValue(crew);
  });

  it('keeps the first page selected when the second page is selected too', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Members />);
    const selectPage = () => screen.getByLabelText('Select all members on this page');
    await screen.findByLabelText('Select Crew Member00');

    await user.click(selectPage());
    expect(screen.getByText('25 selected')).toBeInTheDocument();
    // The page buttons are above the list as well as below it.
    const pager = within(screen.getByRole('navigation', { name: 'Pagination' }));
    await user.click(pager.getByRole('button', { name: /next/i }));
    expect(selectPage()).not.toBeChecked();
    await user.click(selectPage());

    expect(screen.getByText('30 selected')).toBeInTheDocument();
  });

  it('counts and prints only the selected members the filter still shows', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Members />);
    await user.click(await screen.findByLabelText('Select Crew Member00'));
    await user.click(screen.getByLabelText('Select Crew Member01'));

    await user.type(screen.getByPlaceholderText(/search/i), 'Member01');

    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Print Badges/i })).toHaveAttribute('href', '/members/print-labels?ids=m1');
  });
});

describe('Members roster — preferred names', () => {
  const terry = makeMember({
    id: 'u4',
    username: 'jheather',
    email: 'jh@example.org',
    first_name: 'John',
    last_name: 'Heather',
    preferred_name: 'Terry',
    membership_number: '044',
  });

  beforeEach(() => {
    installDefaults([]);
    mockRoster.mockResolvedValue([...ROSTER, terry]);
  });

  it('lists a member by the name they go by, avatar included', async () => {
    await renderRoster();

    const row = within(table()).getByRole('row', { name: /Terry Heather/ });
    expect(within(table()).queryByText('John Heather')).not.toBeInTheDocument();
    expect(within(row).getByRole('img', { name: 'Terry Heather' })).toHaveTextContent('TH');
  });

  it.each([['Terry'], ['John']])('finds the member by "%s"', async (query) => {
    const user = userEvent.setup();
    await renderRoster();

    await user.type(screen.getByLabelText(/search by name/i), query);

    expect(await within(table()).findByText('Terry Heather')).toBeInTheDocument();
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
  });
});

describe('Members roster — class and membership-status filters', () => {
  const renderRoster = async () => {
    renderWithRouter(<Members />);
    await waitFor(() => expect(mockRoster).toHaveBeenCalled());
    // Both layouts render the roster, so the name appears twice.
    await screen.findAllByText('Laura Adams');
  };
  const table = () => screen.getByRole('table');

  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckPermission.mockReturnValue(false);
    mockCheckContactInfoEnabled.mockResolvedValue({ enabled: false, fields: [] });
    mockGetTierNames.mockReset();
    mockGetTierNames.mockResolvedValue([]);
    mockRoster.mockResolvedValue([
      makeMember({
        id: 'u1',
        first_name: 'Laura',
        last_name: 'Adams',
        member_class: 'operational',
        member_status: 'regular',
      }),
      makeMember({
        id: 'u2',
        username: 'jdoe',
        email: 'jdoe@example.org',
        first_name: 'Jane',
        last_name: 'Doe',
        member_class: 'administrative',
        member_status: 'life',
      }),
      makeMember({
        id: 'u3',
        username: 'sold',
        email: 'sold@example.org',
        first_name: 'Sam',
        last_name: 'Senior',
        membership_type: 'senior',
        member_class: null,
        member_status: 'senior',
      }),
    ]);
  });

  it('narrows by class, and finds the members whose class was never set', async () => {
    const user = userEvent.setup();
    await renderRoster();

    await user.selectOptions(screen.getByLabelText('Filter by member class'), 'administrative');
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();
    expect(within(table()).getByText('Jane Doe')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter by member class'), 'unset');
    expect(within(table()).getByText('Sam Senior')).toBeInTheDocument();
    expect(within(table()).queryByText('Jane Doe')).not.toBeInTheDocument();
  });

  it('narrows by membership status, offering a stored tier id beside the built-ins', async () => {
    const user = userEvent.setup();
    await renderRoster();

    const filter = screen.getByLabelText('Filter by membership status');
    expect(within(filter).getByRole('option', { name: 'Senior' })).toHaveValue('senior');

    await user.selectOptions(filter, 'life');
    expect(within(table()).getByText('Jane Doe')).toBeInTheDocument();
    expect(within(table()).queryByText('Laura Adams')).not.toBeInTheDocument();

    await user.selectOptions(filter, 'senior');
    expect(within(table()).getByText('Sam Senior')).toBeInTheDocument();
  });

  // MR-3 (owner decision 2026-11-01): a member without members.manage sees the
  // department's own tier names, not the built-in labels.
  it("labels the filter with the department's tier names for a member", async () => {
    mockGetTierNames.mockResolvedValue([
      { id: 'active', name: 'Active Member' },
      { id: 'senior', name: 'Senior Member' },
      { id: 'life', name: 'Life Member' },
    ]);
    await renderRoster();

    const filter = screen.getByLabelText('Filter by membership status');
    await waitFor(() => expect(within(filter).getByRole('option', { name: 'Senior Member' })).toHaveValue('senior'));
    expect(within(filter).getByRole('option', { name: 'Life Member' })).toHaveValue('life');
    expect(within(filter).getByRole('option', { name: 'Active Member' })).toHaveValue('regular');
  });
});

// DASH-37: the dashboard's Active members tile counts ACTIVE_ACCOUNT_STATUSES
// (active and probationary, not deleted) and links here with ?status=active.
describe('Members roster — opened from the Active members tile', () => {
  beforeEach(() => {
    installDefaults(['members.manage']);
    mockRoster.mockResolvedValue([
      makeMember(),
      makeMember({
        id: 'u2',
        username: 'bprobie',
        email: 'b@example.org',
        first_name: 'Brian',
        last_name: 'Probie',
        status: UserStatus.PROBATIONARY,
      }),
      makeMember({
        id: 'u3',
        username: 'iidle',
        email: 'i@example.org',
        first_name: 'Ivan',
        last_name: 'Idle',
        status: UserStatus.SUSPENDED,
      }),
    ]);
  });

  const renderAt = async (url: string) => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <ConfirmProvider>
          <Members />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findByRole('table');
  };

  it('shows the active and probationary members the tile counted, with Active selected', async () => {
    await renderAt('/members?status=active');

    expect(screen.getByLabelText('Filter by status')).toHaveValue('active');
    expect(within(table()).getByText('Laura Adams')).toBeInTheDocument();
    expect(within(table()).getByText('Brian Probie')).toBeInTheDocument();
    expect(within(table()).queryByText('Ivan Idle')).not.toBeInTheDocument();
  });

  it('lets the filter be cleared from the select', async () => {
    const user = userEvent.setup();
    await renderAt('/members?status=active');

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'current');
    expect(within(table()).getByText('Ivan Idle')).toBeInTheDocument();
  });

  it('opens on its usual filter without the parameter, or with one it does not offer', async () => {
    await renderAt('/members?status=bogus');

    expect(screen.getByLabelText('Filter by status')).toHaveValue('current');
    expect(within(table()).getByText('Ivan Idle')).toBeInTheDocument();
  });
});

describe('Members roster — status pills', () => {
  beforeEach(() => {
    installDefaults(['members.manage']);
    mockRoster.mockResolvedValue([
      makeMember({ status: UserStatus.SUSPENDED }),
      makeMember({
        id: 'u2',
        username: 'bprobie',
        email: 'b@example.org',
        first_name: 'Brian',
        last_name: 'Probie',
        status: UserStatus.PROBATIONARY,
      }),
    ]);
  });

  it('names each status as the rest of the app does, and colours a probationary member as current', async () => {
    // The pill printed the stored code: suspended read "SUSPENDED", and a probationary
    // member, who is on the roster today (Pitfall 32), was greyed like one
    // who is not.
    render(
      <MemoryRouter initialEntries={['/members']}>
        <ConfirmProvider>
          <Members />
        </ConfirmProvider>
      </MemoryRouter>
    );
    await screen.findByRole('table');

    expect(within(table()).getByText('Suspended', { selector: 'span' })).toBeInTheDocument();
    const probie = within(table()).getByText('Probationary', { selector: 'span' });
    expect(probie.className).toContain('text-green-800');
  });
});

describe('Members roster — clearance to staff', () => {
  beforeEach(() => installDefaults([]));

  it('marks only a member who is not cleared, in the table and on the phone cards', async () => {
    mockRoster.mockResolvedValue([
      makeMember({ cleared_to_staff: false }),
      makeMember({ id: 'u2', username: 'b', first_name: 'Brian', last_name: 'Anderson', cleared_to_staff: true }),
      makeMember({ id: 'u3', username: 'c', first_name: 'Cara', last_name: 'Admin', cleared_to_staff: null }),
    ]);
    await renderRoster();

    // getByText finds exactly one, so neither other member carries it.
    for (const [list, role] of [
      [table(), 'row'],
      [cards(), 'listitem'],
    ] as const) {
      expect(within(list).getByText('Not cleared')).toHaveTextContent('Not cleared to staff');
      const marked = within(list)
        .getAllByRole(role)
        .filter((entry) => within(entry).queryByText('Not cleared'));
      expect(marked).toHaveLength(1);
      expect(marked[0]).toHaveTextContent('Laura Adams');
    }
  });
});
