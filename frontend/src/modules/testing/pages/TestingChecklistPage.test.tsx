import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

// One change per search rather than one per keystroke: each keystroke
// re-renders the whole route registry, and typing a path letter by letter ran
// these tests past their timeout on a loaded machine.
async function searchPages(user: ReturnType<typeof userEvent.setup>, query: string) {
  await user.click(screen.getByLabelText('Search pages'));
  await user.paste(query);
}

// Mutable so a test can re-run the same screen as a different account, which
// is the whole method the page exists to support.
let currentPermissions = ['events.view'];
const mockAuthState: Record<string, unknown> = {
  user: {
    username: 'ffjones',
    full_name: 'Firefighter Jones',
    positions: ['firefighter'],
    get permissions() {
      return currentPermissions;
    },
  },
  checkPermission: (permission: string) => currentPermissions.includes(permission),
  hasRole: () => false,
};

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

const modulesOff: string[] = [];
vi.mock('../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: new Set<string>(),
    isModuleOn: (key: string) => !modulesOff.includes(key),
    isLoading: false,
  }),
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

// The run lives on the server; the screen is tested against the service, not
// against a browser store.
const savedEntries: TestingCheckEntry[] = [];
/** Set to make the run load fail the way a switched-off module does. */
let moduleDisabled = false;
const currentRun = {
  id: 'run-1',
  sequence: 1,
  label: 'Run of 2026-08-27',
  buildId: null,
  startedAt: '2026-08-27T09:00:00Z',
  startedById: 'u1',
  startedByName: 'Firefighter Jones',
  isCurrent: true,
};
const mockStartRun = vi.fn();
/** Which run the screen is showing, and the history beside it. */
let shownRun = currentRun;
const runsList = [currentRun];
const mockSaveEntry = vi.fn();
const mockClearRun = vi.fn();
vi.mock('../services/api', () => ({
  testingChecklistService: {
    getRun: (includeAll?: boolean) =>
      moduleDisabled
        ? Promise.reject({
            response: { status: 403, statusText: 'Forbidden', data: { detail: 'not enabled', code: 'LB-ORG-002' } },
          })
        : Promise.resolve({
            entries: savedEntries,
            run: shownRun,
            runs: runsList,
            includesAllTesters: Boolean(includeAll),
            testerCount: new Set(savedEntries.map((entry) => entry.userId)).size,
          }),
    saveEntry: (payload: unknown) => {
      mockSaveEntry(payload);
      return Promise.resolve({ ...(payload as object), id: 'saved', userId: 'u1', isMine: true });
    },
    startRun: (label: string) => {
      mockStartRun(label);
      return Promise.resolve({ ...currentRun, id: 'run-2', sequence: 2, label });
    },
    clearRun: (scope?: string) => {
      mockClearRun(scope);
      savedEntries.length = 0;
      return Promise.resolve(1);
    },
  },
}));

import type { TestingCheckEntry } from '../services/api';

// Import AFTER mocks
import { TestingChecklistPage } from './TestingChecklistPage';

/** Groups open on demand — the screen carries every route in the app. */
const openGroup = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(screen.getByRole('heading', { name }));
};

/** The box for one page — each card is a group named after the page. */
const cardFor = (label: string): HTMLElement => screen.getByRole('group', { name: label });

describe('TestingChecklistPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    savedEntries.length = 0;
    modulesOff.length = 0;
    moduleDisabled = false;
    shownRun = currentRun;
    runsList.splice(0, runsList.length, currentRun);
    currentPermissions = ['events.view'];
  });

  it('opens on the group headings rather than two hundred boxes', () => {
    renderWithRouter(<TestingChecklistPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Testing Home' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Events/ })).toBeInTheDocument();
    expect(screen.queryByText('Event detail')).not.toBeInTheDocument();
  });

  it('links each page in an opened group', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Events/);

    expect(screen.getByRole('link', { name: /Events \/events/s })).toHaveAttribute('href', '/events');
  });

  it('says which pages this account cannot open', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Events/);

    const adminHub = cardFor('Events administration hub');
    expect(within(adminHub).getByText(/should refuse with Access Denied/)).toBeInTheDocument();
    // Named twice on purpose: on the gate badge and in the sentence below it.
    expect(within(adminHub).getAllByText('events.manage')).toHaveLength(2);
  });

  it('separates a switched-off module from a missing permission', async () => {
    const user = userEvent.setup();
    modulesOff.push('minutes');
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Meetings & minutes/);

    expect(within(cardFor('Minutes')).getByText(/module is switched off/)).toBeInTheDocument();
  });

  it('records a pass and counts it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Core/);

    const dashboard = cardFor('Dashboard');
    await user.click(within(dashboard).getByRole('button', { name: 'Pass' }));

    expect(within(cardFor('Dashboard')).getByRole('button', { name: 'Pass' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 passed')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockSaveEntry).toHaveBeenCalledWith(expect.objectContaining({ routePath: '/dashboard', status: 'pass' }))
    );
  });

  it('withholds the link until a route parameter has a value', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Events/);

    const detail = cardFor('Event detail');
    expect(within(detail).queryByRole('link')).not.toBeInTheDocument();

    await user.type(within(detail).getByLabelText('Sample id for Event detail'), 'evt-7');

    expect(within(cardFor('Event detail')).getByRole('link')).toHaveAttribute('href', '/events/evt-7');
  });

  it('searches by path, opening whatever still matches', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);

    await searchPages(user, '/minutes');

    expect(screen.getByText('Minutes detail')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('filters to the pages this account can open', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await searchPages(user, 'events');

    expect(screen.getByText('Events administration hub')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Only pages I can open/ }));

    expect(screen.queryByText('Events administration hub')).not.toBeInTheDocument();
    expect(screen.getByText('Event detail')).toBeInTheDocument();
  });

  it('opens the groups that still match when only the openable pages are shown', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    expect(screen.queryByRole('group', { name: 'Dashboard' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Only pages I can open/ }));

    expect(cardFor('Dashboard')).toBeInTheDocument();
  });

  it('can always take the mismatch filter off, even once the last mismatch is gone', async () => {
    const user = userEvent.setup();
    savedEntries.push({
      id: 'mine',
      routePath: '/events/admin',
      status: 'pass',
      note: null,
      params: null,
      checkedAt: '2026-08-27T12:00:00Z',
      userId: 'u1',
      userName: 'Firefighter Jones',
      testedAs: ['firefighter'],
      buildId: null,
      expectedAccess: 'denied',
      isMine: true,
    });
    renderWithRouter(<TestingChecklistPage />);
    await user.click(await screen.findByRole('button', { name: 'Gate mismatches (1)' }));
    await user.click(within(cardFor('Events administration hub')).getByRole('button', { name: 'Blocked' }));

    await user.click(screen.getByRole('button', { name: 'Gate mismatches (0)' }));

    expect(screen.getByRole('heading', { name: /^Events/ })).toBeInTheDocument();
  });

  it('takes no longer a note or id than can be saved', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await searchPages(user, '/events/:id');

    expect(screen.getByLabelText('Note for Event detail')).toHaveAttribute('maxlength', '2000');
    expect(screen.getByLabelText('Sample id for Event detail')).toHaveAttribute('maxlength', '200');
  });

  it('asks before clearing the run, and clears only your own marks', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await searchPages(user, '/dashboard');
    await user.click(within(cardFor('Dashboard')).getByRole('button', { name: 'Pass' }));

    await user.click(screen.getByRole('button', { name: /Clear my marks/ }));
    await user.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(mockClearRun).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Clear my marks/ }));
    await user.click(screen.getByRole('button', { name: 'Delete my marks' }));
    await waitFor(() => expect(mockClearRun).toHaveBeenCalledWith('mine'));
  });

  it('does not offer to clear the department to a member', () => {
    renderWithRouter(<TestingChecklistPage />);

    expect(screen.queryByRole('button', { name: /Clear everyone/ })).not.toBeInTheDocument();
  });

  it('calls out a page that opened for an account it should have refused', async () => {
    const user = userEvent.setup();
    savedEntries.push({
      id: 'mine',
      routePath: '/events/admin',
      status: 'pass',
      note: null,
      params: null,
      checkedAt: '2026-08-27T12:00:00Z',
      userId: 'u1',
      userName: 'Firefighter Jones',
      testedAs: ['firefighter'],
      buildId: null,
      expectedAccess: 'denied',
      isMine: true,
    });
    renderWithRouter(<TestingChecklistPage />);
    await searchPages(user, '/events/admin');

    expect(
      within(cardFor('Events administration hub')).getByText(/Opened when it should have refused/)
    ).toBeInTheDocument();
    expect(screen.getByText(/1 gate mismatch/)).toBeInTheDocument();
  });

  it('counts a refusal that behaved as predicted', async () => {
    savedEntries.push({
      id: 'mine',
      routePath: '/events/admin',
      status: 'blocked',
      note: null,
      params: null,
      checkedAt: '2026-08-27T12:00:00Z',
      userId: 'u1',
      userName: 'Firefighter Jones',
      testedAs: ['firefighter'],
      buildId: null,
      expectedAccess: 'denied',
      isMine: true,
    });
    renderWithRouter(<TestingChecklistPage />);

    expect(await screen.findByText(/1 gate refusal verified/)).toBeInTheDocument();
  });

  it('calls out a gate mismatch the moment the mark is made', async () => {
    // The tester is looking at the page right then; a finding that only
    // appears after a reload is a finding they cannot act on.
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await searchPages(user, '/events/admin');

    await user.click(within(cardFor('Events administration hub')).getByRole('button', { name: 'Pass' }));

    expect(
      within(cardFor('Events administration hub')).getByText(/Opened when it should have refused/)
    ).toBeInTheDocument();
  });

  it('marks the focused page from the keyboard', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Core/);

    // Clicking a card gives it the focus ring; p then marks that page.
    await user.click(within(cardFor('Dashboard')).getByRole('button', { name: 'Blocked' }));
    await user.keyboard('p');

    await waitFor(() =>
      expect(mockSaveEntry).toHaveBeenLastCalledWith(
        expect.objectContaining({ routePath: '/dashboard', status: 'pass' })
      )
    );
  });

  it('leaves typing alone', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);
    await openGroup(user, /^Core/);

    // 'p', 'f' and 'b' are letters somebody types into a note.
    await user.type(within(cardFor('Dashboard')).getByLabelText('Note for Dashboard'), 'pfb');

    expect(within(cardFor('Dashboard')).getByRole('button', { name: 'Pass' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('jumps to the next page carrying no mark', async () => {
    // 'u', not 'n': the app-wide set binds 'n' to /notifications, and both
    // hooks attach their own document listener, so the key did both — and
    // leaving the page is what the tester saw.
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);

    await user.keyboard('u');

    // The group holding the first untested page opens so the card is reachable.
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('will not clear from a run it is not showing', async () => {
    // Clearing always deletes from the *current* run, so offering it while an
    // archived run is on screen would delete evidence nobody is looking at.
    const archived = { ...currentRun, id: 'run-0', label: 'First pass', isCurrent: false };
    runsList.splice(0, runsList.length, currentRun, archived);
    shownRun = archived;
    renderWithRouter(<TestingChecklistPage />);

    expect(await screen.findByRole('button', { name: /Clear my marks/ })).toBeDisabled();
  });

  it('names the run the marks belong to', async () => {
    renderWithRouter(<TestingChecklistPage />);

    expect(await screen.findByText('Run of 2026-08-27')).toBeInTheDocument();
    expect(screen.getByText(/Run 1, started/)).toBeInTheDocument();
  });

  it('does not offer a member the run controls', () => {
    renderWithRouter(<TestingChecklistPage />);

    expect(screen.queryByRole('button', { name: /Start a new run/ })).not.toBeInTheDocument();
  });

  it('says the module is switched off rather than blaming the server', async () => {
    moduleDisabled = true;
    renderWithRouter(<TestingChecklistPage />);

    expect(await screen.findByText(/module is switched off for this department/)).toBeInTheDocument();
    expect(screen.queryByText(/Check the connection/)).not.toBeInTheDocument();
  });

  it('shows the permissions the account actually holds', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TestingChecklistPage />);

    await user.click(screen.getByRole('button', { name: /Show permissions/ }));

    expect(screen.getByText('events.view')).toBeInTheDocument();
  });

  describe('as the IT manager', () => {
    beforeEach(() => {
      // The system owner holds the global wildcard; the screen asks for the
      // shared run on `settings.manage`, which the wildcard matches.
      currentPermissions = ['*', 'settings.manage'];
      savedEntries.push({
        id: 'theirs',
        routePath: '/events',
        status: 'blocked',
        note: 'refused as expected',
        params: null,
        checkedAt: '2026-08-27T12:00:00Z',
        userId: 'u2',
        userName: 'Firefighter Jones',
        testedAs: ['firefighter'],
        isMine: false,
      });
    });

    it('shows what every other tester found, and from which seat', async () => {
      const user = userEvent.setup();
      renderWithRouter(<TestingChecklistPage />);
      await searchPages(user, '/events');

      const card = cardFor('Events');
      expect(within(card).getByText('Other testers')).toBeInTheDocument();
      expect(within(card).getByText(/Firefighter Jones/)).toBeInTheDocument();
      expect(within(card).getByText('(firefighter)')).toBeInTheDocument();
      expect(within(card).getByText('blocked')).toBeInTheDocument();
    });

    it('counts department-wide coverage separately from its own', async () => {
      renderWithRouter(<TestingChecklistPage />);

      expect(await screen.findByText(/Across 1 tester, 1 of \d+ pages have been checked/)).toBeInTheDocument();
      expect(screen.getByText(/0 of \d+ pages checked by you/)).toBeInTheDocument();
    });

    it('takes no longer a run name than can be saved', async () => {
      const user = userEvent.setup();
      renderWithRouter(<TestingChecklistPage />);

      await user.click(screen.getByRole('button', { name: 'Start a new run' }));

      expect(await screen.findByLabelText(/What is this run for/)).toHaveAttribute('maxlength', '120');
    });

    it('starts a new run, saying what it costs first', async () => {
      const user = userEvent.setup();
      renderWithRouter(<TestingChecklistPage />);

      await user.click(await screen.findByRole('button', { name: /Start a new run/ }));
      expect(screen.getByText(/Every tester starts again from a blank checklist/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Start the run' }));

      await waitFor(() => expect(mockStartRun).toHaveBeenCalled());
      // The suggested label carries the next run number, so an administrator
      // can simply accept it.
      expect(String(mockStartRun.mock.calls[0]?.[0])).toMatch(/^Run 2 · /);
    });

    it('can clear the whole department, behind its own confirmation', async () => {
      const user = userEvent.setup();
      renderWithRouter(<TestingChecklistPage />);

      await user.click(screen.getByRole('button', { name: /Clear everyone/ }));
      await user.click(screen.getByRole('button', { name: 'Delete every mark' }));

      await waitFor(() => expect(mockClearRun).toHaveBeenCalledWith('all'));
    });
  });
});
