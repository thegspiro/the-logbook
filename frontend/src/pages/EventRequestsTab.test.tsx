import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';

const listRequests = vi.fn();
const getRequest = vi.fn();
const postponeRequest = vi.fn();
const assignRequest = vi.fn();
const updateRequestStatus = vi.fn();
const createRequest = vi.fn();
const scheduleRequest = vi.fn();
const updateTaskCompletion = vi.fn();
const toastError = vi.fn();
const sendVolunteerCall = vi.fn();
const emailStatusLink = vi.fn();
const getAudienceOptions = vi.fn();
const previewAudience = vi.fn();
// The department's outreach roles; none unless a block sets them.
let outreachRoles: { value: string; label: string }[] = [];
// The department's outreach types and email settings, likewise.
let outreachTypes: { value: string; label: string }[] = [];
let emailTriggers: Record<string, { enabled: boolean; notify_requester?: boolean }> = {};
let emailTemplates: { id: string; name: string; is_active: boolean }[] = [];
const getLocations = vi.fn(() => Promise.resolve([] as { id: string; name: string }[]));
const sendTemplateEmail = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => toastError(...args) as unknown,
    success: vi.fn(),
  }),
}));

vi.mock('../services/api', () => ({
  eventRequestService: {
    listRequests: (...args: unknown[]) => listRequests(...args) as unknown,
    getRequest: (...args: unknown[]) => getRequest(...args) as unknown,
    postponeRequest: (...args: unknown[]) => postponeRequest(...args) as unknown,
    assignRequest: (...args: unknown[]) => assignRequest(...args) as unknown,
    updateRequestStatus: (...args: unknown[]) => updateRequestStatus(...args) as unknown,
    createRequest: (...args: unknown[]) => createRequest(...args) as unknown,
    scheduleRequest: (...args: unknown[]) => scheduleRequest(...args) as unknown,
    updateTaskCompletion: (...args: unknown[]) => updateTaskCompletion(...args) as unknown,
    listEmailTemplates: () => Promise.resolve(emailTemplates),
    sendTemplateEmail: (...args: unknown[]) => sendTemplateEmail(...args) as unknown,
    getOutreachRoles: () => Promise.resolve(outreachRoles),
    getStaffing: () => Promise.resolve(null),
    sendVolunteerCall: (...args: unknown[]) => sendVolunteerCall(...args) as unknown,
    emailStatusLink: (...args: unknown[]) => emailStatusLink(...args) as unknown,
  },
  memberAudienceService: {
    getOptions: (...args: unknown[]) => getAudienceOptions(...args) as unknown,
    preview: (...args: unknown[]) => previewAudience(...args) as unknown,
  },
  eventService: {
    getModuleSettings: () =>
      Promise.resolve({
        outreach_event_types: outreachTypes,
        request_pipeline: {
          email_triggers: emailTriggers,
          tasks: [
            { id: 'review', label: 'Review Request', description: '' },
            { id: 'confirm', label: 'Confirm Date', description: '' },
          ],
        },
      }),
  },
  userService: {
    getUsers: () =>
      Promise.resolve([
        { id: 'u2', first_name: 'Sam', last_name: 'Ortiz', rank: 'fire_chief', status: 'active' },
        { id: 'u3', first_name: 'Lee', last_name: 'Park', status: 'archived' },
      ]),
  },
  locationsService: { getLocations: () => getLocations() },
}));

const listFeedback = vi.fn();
vi.mock('../services/outreachFeedbackServices', () => ({
  outreachFeedbackService: {
    listFeedback: (...args: unknown[]) => listFeedback(...args) as unknown,
    getRequestFeedback: () => Promise.resolve(null),
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    formatRank: (code: string | null | undefined) => (code === 'fire_chief' ? 'Fire Chief' : (code ?? '')),
  }),
}));

import { ConfirmProvider } from '../contexts/ConfirmContext';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';
import EventRequestsTab from './EventRequestsTab';
import EventRequestPage from './EventRequestPage';

/**
 * The board with the request page routed beside it, as the app has them, so a
 * click on a row really navigates. A request opens as a page (owner decision,
 * 2026-11-21), which these tests find as the `article` named by its heading.
 */
const renderBoard = (initialPath = '/events/admin') =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/events/admin" element={<EventRequestsTab />} />
          <Route path="/events/admin/requests/:requestId" element={<EventRequestPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

const request = {
  id: 'req-1',
  contact_name: 'Pat Requester',
  contact_email: 'pat@example.com',
  outreach_type: 'station_tour',
  status: 'in_progress',
  description: 'A tour for a scout troop.',
  task_completions: { review: { completed: true, completed_by: 'u1', completed_at: '2026-09-29T00:00:00Z' } },
  created_at: '2026-09-28T00:00:00Z',
};

describe('EventRequestsTab pipeline tasks', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue({ ...request, activity_log: [] });
  });

  it('says which tasks are done, not only with an icon', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));

    // The checklist lives in the drawer; the row behind it also names the next
    // step ("Next: Confirm Date"), so the lookup is scoped to the dialog.
    const drawer = await screen.findByRole('article', { name: 'Pat Requester' });
    expect(await within(drawer).findByRole('button', { name: /Review Request/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(within(drawer).getByRole('button', { name: /Confirm Date/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('names a coordinator by their rank, not its code', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'Assign' }));

    expect(screen.getByRole('option', { name: 'Sam Ortiz — Fire Chief' })).toBeInTheDocument();
  });

  it('does not offer a former member as coordinator', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'Assign' }));

    expect(screen.getByRole('option', { name: 'Sam Ortiz — Fire Chief' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Lee Park/ })).not.toBeInTheDocument();
  });
});

// The request queue reads as "nothing to handle" when empty, so a 200 whose
// body is not a list (a captive portal's HTML page) must show the tab's error
// rather than an empty queue — and must not crash on `requests.reduce`, which
// took the whole Events hub down.
describe('EventRequestsTab with a malformed request list', () => {
  beforeEach(() => {
    listRequests.mockReset();
    listRequests.mockResolvedValue('<html>Sign in to Wi-Fi</html>');
    getRequest.mockReset();
  });

  it('shows its load error', async () => {
    renderBoard();

    expect(await screen.findByText('Failed to load event requests.')).toBeInTheDocument();
  });
});

describe('EventRequestsTab refusals', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    postponeRequest.mockReset();
    toastError.mockReset();
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue({ ...request, activity_log: [] });
  });

  it("shows the server's reason when a postpone is refused", async () => {
    // A closed event's attendance and a bad date are different fixes; the
    // coordinator can only tell which by reading the sentence.
    const detail = "This event's attendance has been finalized, so postponing it is not allowed.";
    postponeRequest.mockRejectedValue({ response: { status: 409, data: { detail } } });
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Postpone' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Postpone' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(detail));
  });

  it('falls back to a generic message when the server gave no reason', async () => {
    postponeRequest.mockRejectedValue(new Error('Network Error'));
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Postpone' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Postpone' }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to postpone request.'));
  });
});

const ME: CurrentUser = {
  id: 'me',
  username: 'schen',
  email: 'schen@example.test',
  organization_id: 'org-1',
  timezone: 'America/New_York',
  roles: [],
  positions: [],
  rank: null,
  membership_type: null,
  permissions: ['events.manage'],
  is_active: true,
  email_verified: true,
  mfa_enabled: true,
  password_expired: false,
  must_change_password: false,
};

const daysFromNow = (days: number) => new Date(Date.now() + days * 86400000).toISOString();

const QUEUE = [
  {
    ...request,
    id: 'new-1',
    contact_name: 'Maria Lopez',
    organization_name: 'Oakville Elementary',
    status: 'submitted',
    task_completions: {},
    date_flexibility: 'specific_dates',
    preferred_date_start: daysFromNow(4),
    short_notice: true,
    created_at: daysFromNow(-3),
  },
  {
    ...request,
    id: 'work-1',
    contact_name: 'Tom Becker',
    organization_name: 'Maple Street HOA',
    assigned_to: 'me',
    assignee_name: 'Lt. Sarah Chen',
  },
  {
    ...request,
    id: 'sched-1',
    contact_name: 'Kevin Wu',
    organization_name: 'Scout Troop 12',
    status: 'scheduled',
    assigned_to: 'u2',
    assignee_name: 'Sam Ortiz',
    event_date: daysFromNow(3),
    staffing_slots_filled: 4,
    staffing_slots_total: 6,
  },
  { ...request, id: 'done-1', contact_name: 'Greg Holt', organization_name: 'Holt Auto Group', status: 'completed' },
];

describe('EventRequestsTab feedback view', () => {
  beforeEach(() => {
    listRequests.mockReset();
    listFeedback.mockReset();
    listRequests.mockResolvedValue([request]);
    listFeedback.mockResolvedValue({
      rating_scale_max: 5,
      responses: [
        {
          request_id: 'req-1',
          contact_name: 'Pat Requester',
          organization_name: null,
          outreach_type: 'Station Tour',
          event_date: null,
          submitted_at: '2026-11-24T17:00:00Z',
          rating: 2,
          low_rating: true,
        },
      ],
    });
  });

  it('switches the board to the feedback list and back', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: 'Feedback' }));

    expect(await screen.findByText('Low rating')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Feedback' })).toHaveAttribute('aria-pressed', 'true');
    expect(listFeedback).toHaveBeenCalledWith('year');

    await user.click(screen.getByRole('button', { name: 'Requests' }));
    expect(screen.queryByText('Low rating')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search requests' })).toBeInTheDocument();
  });

  it('opens on the view and period a link names', async () => {
    renderBoard('/events/admin?view=feedback&period=quarter');

    expect(await screen.findByText('Low rating')).toBeInTheDocument();
    expect(listFeedback).toHaveBeenCalledWith('quarter');
    expect(screen.getByLabelText('Period')).toHaveValue('quarter');
  });
});

describe('EventRequestsTab triage list', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    assignRequest.mockReset();
    updateRequestStatus.mockReset();
    listRequests.mockResolvedValue(QUEUE);
    getRequest.mockImplementation((id: string) =>
      Promise.resolve({ ...QUEUE.find((r) => r.id === id), activity_log: [] })
    );
    assignRequest.mockResolvedValue({ message: 'ok', assigned_to: 'me', assignee_name: 'Lt. Sarah Chen' });
    updateRequestStatus.mockResolvedValue({ message: 'ok', status: 'declined' });
    useAuthStore.setState({ user: ME });
  });

  it('groups open requests by what needs doing and folds the closed ones away', async () => {
    const user = userEvent.setup();
    renderBoard();

    const reply = await screen.findByRole('region', { name: 'Needs a reply' });
    expect(within(reply).getByText('Oakville Elementary')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'In progress' })).getByText('Maple Street HOA')
    ).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Scheduled' })).getByText('Scout Troop 12')).toBeInTheDocument();

    const closedToggle = screen.getByRole('button', { name: /Closed \(1\)/ });
    expect(closedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Holt Auto Group')).not.toBeInTheDocument();
    await user.click(closedToggle);
    expect(screen.getByText('Holt Auto Group')).toBeInTheDocument();
  });

  it('shows the short-notice flag, the countdown and volunteer coverage on the row', async () => {
    renderBoard();

    const reply = await screen.findByRole('region', { name: 'Needs a reply' });
    expect(within(reply).getByText('Short notice')).toBeInTheDocument();
    expect(within(reply).getByText('in 4 days')).toBeInTheDocument();
    expect(within(reply).getByText('Unassigned')).toBeInTheDocument();

    const scheduled = screen.getByRole('region', { name: 'Scheduled' });
    expect(within(scheduled).getByText('4 of 6 signed up')).toBeInTheDocument();
    expect(within(scheduled).getByText(/Find 2 more volunteers/)).toBeInTheDocument();
  });

  it('takes an unassigned request for the signed-in member', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: 'Take it: Oakville Elementary' }));

    await waitFor(() => expect(assignRequest).toHaveBeenCalledWith('new-1', { assigned_to: 'me' }));
    // The board stays: taking a request from the list is not opening it.
    expect(getRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('offers Take it only on an unassigned new request', async () => {
    renderBoard();

    await screen.findByRole('region', { name: 'Needs a reply' });
    expect(screen.getAllByRole('button', { name: /^Take / })).toHaveLength(1);
  });

  it('narrows to my requests, and to a search', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: 'Mine' }));
    expect(screen.getByText('Maple Street HOA')).toBeInTheDocument();
    expect(screen.queryByText('Oakville Elementary')).not.toBeInTheDocument();
    expect(screen.queryByText('Scout Troop 12')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search requests' }), 'scout');
    expect(screen.getByText('Scout Troop 12')).toBeInTheDocument();
    expect(screen.queryByText('Maple Street HOA')).not.toBeInTheDocument();
  });

  it('says so when nothing open matches, rather than showing an empty page', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.type(await screen.findByRole('searchbox', { name: 'Search requests' }), 'library');

    expect(screen.getByText(/No open requests match/)).toBeInTheDocument();
  });

  it('opens a request on its own page that leads with its next action', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /^Oakville Elementary/ }));

    const page = await screen.findByRole('article', { name: 'Oakville Elementary' });
    expect(within(page).getByRole('heading', { level: 2, name: 'Oakville Elementary' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Take it' })).toBeInTheDocument();
    expect(within(page).getByText('Assign a coordinator')).toBeInTheDocument();
    // The board is gone, not hidden behind a panel.
    expect(screen.queryByRole('region', { name: 'Needs a reply' })).not.toBeInTheDocument();

    // Back to the board through the page's trail, which replaced the request's
    // own "All requests" link.
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    await user.click(within(trail).getByRole('link', { name: 'Outreach Requests' }));
    expect(await screen.findByRole('region', { name: 'Needs a reply' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'All requests' })).not.toBeInTheDocument();
  });

  it('opens straight onto a request from its address', async () => {
    renderBoard('/events/admin/requests/work-1');

    expect(await screen.findByRole('article', { name: 'Maple Street HOA' })).toBeInTheDocument();
    expect(getRequest).toHaveBeenCalledWith('work-1');
    // A request page loads one request, not the whole board.
    expect(listRequests).not.toHaveBeenCalled();
  });

  it('draws the Events Administration header above a request, without the hub around it', async () => {
    renderBoard('/events/admin/requests/work-1');

    await screen.findByRole('article', { name: 'Maple Street HOA' });
    // The page's one <h1> is the admin header; the request is named beneath it.
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Events Administration']);

    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Outreach Requests' })).toHaveAttribute(
      'href',
      '/events/admin?tab=requests'
    );
    expect(await within(trail).findByText('Maple Street HOA')).toHaveAttribute('aria-current', 'page');

    expect(screen.queryByRole('navigation', { name: 'Events sections' })).not.toBeInTheDocument();
    const outreach = screen.getByRole('navigation', { name: 'Community Outreach pages' });
    expect(within(outreach).getByRole('link', { name: 'Outreach Requests' })).toHaveAttribute('aria-current', 'page');
    expect(within(outreach).getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/events/admin?tab=overview'
    );
  });

  it('says so when the request cannot be loaded', async () => {
    getRequest.mockRejectedValue(new Error('Not found'));
    renderBoard('/events/admin/requests/gone');

    expect(await screen.findByRole('heading', { level: 2, name: 'Request not available' })).toBeInTheDocument();
    // The trail still leads back to the board when the request cannot load.
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Outreach Requests' })).toHaveAttribute(
      'href',
      '/events/admin?tab=requests'
    );
  });

  it('declines through a dialog that carries the reason to the requester', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /^Maple Street HOA/ }));
    const drawer = await screen.findByRole('article', { name: 'Maple Street HOA' });
    await user.click(within(drawer).getByRole('button', { name: 'More' }));
    await user.click(within(drawer).getByRole('button', { name: 'Decline…' }));

    await user.type(await screen.findByRole('textbox', { name: /Reason/ }), 'No crew that weekend');
    await user.click(screen.getByRole('button', { name: 'Decline request' }));

    await waitFor(() =>
      expect(updateRequestStatus).toHaveBeenCalledWith('work-1', {
        status: 'declined',
        notes: undefined,
        decline_reason: 'No crew that weekend',
      })
    );
  });

  it('asks before cancelling, and keeps the request on Keep it', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /^Maple Street HOA/ }));
    const drawer = await screen.findByRole('article', { name: 'Maple Street HOA' });
    await user.click(within(drawer).getByRole('button', { name: 'More' }));
    await user.click(within(drawer).getByRole('button', { name: 'Cancel Request' }));

    await user.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(updateRequestStatus).not.toHaveBeenCalled();
  });
});

/** Answer every min-width query against a real pixel width (CLAUDE.md pitfall #28a). */
const mockViewportWidth = (width: number) => {
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches: (() => {
      const minWidth = /min-width:\s*(\d+)px/.exec(query);
      return minWidth ? width >= Number(minWidth[1]) : false;
    })(),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
};

describe('EventRequestsTab at desktop width', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    listRequests.mockResolvedValue(QUEUE);
    getRequest.mockImplementation((id: string) =>
      Promise.resolve({ ...QUEUE.find((r) => r.id === id), activity_log: [] })
    );
    useAuthStore.setState({ user: ME });
    mockViewportWidth(1280);
  });

  afterEach(() => {
    // Back to the phone default src/test/setup.ts installs, where every
    // min-width query answers false. This used to hand the mock its own
    // function as an implementation, so any test after this block recursed
    // until the stack ran out; it went unseen while the block came last.
    mockViewportWidth(0);
  });

  it("labels the request page's actions in words and keeps Take it beside the row", async () => {
    const user = userEvent.setup();
    renderBoard();

    expect(await screen.findByRole('button', { name: 'Take it: Oakville Elementary' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Maple Street HOA/ }));
    const drawer = await screen.findByRole('article', { name: 'Maple Street HOA' });
    expect(within(drawer).getByRole('button', { name: 'Schedule event' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Email requester' })).toBeInTheDocument();
  });
});

describe('EventRequestsTab entering a request taken by phone', () => {
  const CREATED = {
    id: 'phone-1',
    contact_name: 'Pat Rivera',
    contact_email: null,
    contact_phone: '703-555-0142',
    outreach_type: 'station_tour',
    status: 'submitted',
    source: 'phone',
    description: 'Tour for a Cub Scout den.',
    venue_preference: 'their_location',
    date_flexibility: 'flexible',
    created_at: '2026-11-20T00:00:00Z',
    activity_log: [],
  };

  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    createRequest.mockReset();
    listRequests.mockResolvedValue([]);
    getRequest.mockResolvedValue(CREATED);
    createRequest.mockResolvedValue(CREATED);
    outreachTypes = [
      { value: 'station_tour', label: 'Station Tour' },
      { value: 'fire_safety_demo', label: 'Fire Safety Demo' },
    ];
  });

  afterEach(() => {
    // Back to the module default, so a block after this one does not inherit the types.
    outreachTypes = [];
  });

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    renderBoard();
    await user.click(await screen.findByRole('button', { name: 'New request' }));
    const dialog = await screen.findByRole('dialog', { name: 'New request' });
    // The types arrive with the tab's settings; wait for them in the picker.
    await within(dialog).findByRole('option', { name: 'Station Tour' });
    return dialog;
  };

  const fillRequired = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
    await user.type(within(dialog).getByLabelText(/Requester name/), 'Pat Rivera');
    await user.type(within(dialog).getByLabelText('Phone'), '703-555-0142');
    await user.selectOptions(within(dialog).getByLabelText(/Type of event/), 'station_tour');
    await user.type(within(dialog).getByLabelText(/What they asked for/), 'Tour for a Cub Scout den.');
  };

  it('opens straight into the dialog from ?new=1, and drops the flag once read', async () => {
    const LocationEcho = () => <output aria-label="Location">{useLocation().search}</output>;
    render(
      <MemoryRouter initialEntries={['/events/admin?tab=requests&new=1']}>
        <ConfirmProvider>
          <Routes>
            <Route
              path="/events/admin"
              element={
                <>
                  <EventRequestsTab />
                  <LocationEcho />
                </>
              }
            />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    );

    const dialog = await screen.findByRole('dialog', { name: 'New request' });
    expect(await within(dialog).findByRole('option', { name: 'Station Tour' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Location' })).toHaveTextContent('?tab=requests');
    expect(screen.getByRole('status', { name: 'Location' })).not.toHaveTextContent('new=1');
  });

  it('flags every missing field on its field and sends nothing', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));

    expect(await within(dialog).findByText('Enter who the request is from.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a phone number or an email address.')).toBeInTheDocument();
    expect(within(dialog).getByText('Choose the type of event.')).toBeInTheDocument();
    expect(within(dialog).getByText('Note what they asked for.')).toBeInTheDocument();
    expect(createRequest).not.toHaveBeenCalled();
  });

  it('files a phone-only request without asking for an email, then opens it', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await fillRequired(user, dialog);

    // No email, so there is nobody to send the confirmation to.
    const confirmation = within(dialog).getByRole('checkbox', { name: /Email the requester a confirmation/ });
    expect(confirmation).toBeDisabled();
    expect(confirmation).not.toBeChecked();

    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));

    await waitFor(() =>
      expect(createRequest).toHaveBeenCalledWith({
        source: 'phone',
        contact_name: 'Pat Rivera',
        contact_phone: '703-555-0142',
        outreach_type: 'station_tour',
        description: 'Tour for a Cub Scout den.',
        date_flexibility: 'flexible',
        preferred_time_of_day: 'flexible',
        venue_preference: 'their_location',
        notify_requester: false,
      })
    );
    await waitFor(() => expect(getRequest).toHaveBeenCalledWith('phone-1'));
    expect(screen.queryByRole('dialog', { name: 'New request' })).not.toBeInTheDocument();
  });

  it('sends the confirmation by default once there is an email, and not once unticked', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await fillRequired(user, dialog);
    await user.selectOptions(within(dialog).getByLabelText('How it came in'), 'email');
    await user.type(within(dialog).getByLabelText('Email'), 'pat@example.org');

    const confirmation = within(dialog).getByRole('checkbox', { name: /Email the requester a confirmation/ });
    expect(confirmation).toBeEnabled();
    expect(confirmation).toBeChecked();
    await user.click(confirmation);
    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));

    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1));
    expect(createRequest.mock.calls[0]?.[0]).toMatchObject({
      source: 'email',
      contact_email: 'pat@example.org',
      notify_requester: false,
    });
  });

  it('sends the dates the caller named as plain calendar dates', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await fillRequired(user, dialog);
    await user.selectOptions(within(dialog).getByLabelText('Dates'), 'specific_dates');
    await user.type(within(dialog).getByLabelText(/Earliest date/), '2027-01-15');
    await user.type(within(dialog).getByLabelText(/Latest date/), '2027-01-29');
    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));

    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1));
    expect(createRequest.mock.calls[0]?.[0]).toMatchObject({
      date_flexibility: 'specific_dates',
      preferred_date_start: '2027-01-15',
      preferred_date_end: '2027-01-29',
    });
  });

  it('leaves out an address typed before the visit moved to the station', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await fillRequired(user, dialog);
    await user.type(within(dialog).getByLabelText(/^Address/), '12 Maple Street');
    await user.selectOptions(within(dialog).getByLabelText('Where'), 'our_station');
    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));
    await waitFor(() => expect(createRequest).toHaveBeenCalled());
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ venue_address: undefined }));
  });

  it('refuses a latest date before the earliest', async () => {
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await fillRequired(user, dialog);
    await user.selectOptions(within(dialog).getByLabelText('Dates'), 'specific_dates');
    await user.type(within(dialog).getByLabelText(/Earliest date/), '2027-01-29');
    await user.type(within(dialog).getByLabelText(/Latest date/), '2027-01-15');
    await user.click(within(dialog).getByRole('button', { name: 'Add request' }));

    expect(await within(dialog).findByText('The latest date cannot be before the earliest.')).toBeInTheDocument();
    expect(createRequest).not.toHaveBeenCalled();
  });
});

describe('EventRequestsTab showing a request with no email', () => {
  const mailtoLinks = (scope: HTMLElement) =>
    within(scope)
      .queryAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('mailto:'));

  const PHONE_ONLY = {
    id: 'phone-1',
    contact_name: 'Pat Rivera',
    contact_email: null,
    contact_phone: '703-555-0142',
    outreach_type: 'station_tour',
    status: 'in_progress',
    source: 'phone',
    description: 'Tour for a Cub Scout den.',
    venue_preference: 'their_location',
    date_flexibility: 'flexible',
    created_at: '2026-11-20T00:00:00Z',
  };

  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    listRequests.mockResolvedValue([PHONE_ONLY]);
    getRequest.mockResolvedValue({
      ...PHONE_ONLY,
      activity_log: [
        {
          id: 'act-1',
          action: 'submitted',
          new_status: 'submitted',
          notes: 'Entered by Casey Morgan from a phone call',
          details: { source: 'phone' },
          performer_name: 'Casey Morgan',
          created_at: '2026-11-20T00:00:00Z',
        },
      ],
    });
  });

  it('says how it came in, and offers the phone rather than an email link', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Rivera/ }));
    const drawer = await screen.findByRole('article', { name: 'Pat Rivera' });

    expect(within(drawer).getByText('Came in by: Phone call')).toBeInTheDocument();
    expect(within(drawer).getByText('Entered by Casey Morgan from a phone call')).toBeInTheDocument();
    expect(within(drawer).getByText('No email given')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /703-555-0142/ })).toHaveAttribute('href', 'tel:7035550142');
    expect(within(drawer).queryByRole('link', { name: /email app/ })).not.toBeInTheDocument();
    expect(mailtoLinks(drawer)).toHaveLength(0);

    await user.click(within(drawer).getByRole('button', { name: 'Email requester' }));
    expect(within(drawer).getByText(/gave no email address\. Call them on 703-555-0142 instead\./)).toBeInTheDocument();
    expect(mailtoLinks(drawer)).toHaveLength(0);
  });
});

// Owner decision, 2026-12-12: the link goes out only when an organizer sends it.
describe('EventRequestsTab emailing the status link', () => {
  const WITH_LINK = { ...request, status_token: 'tok-123' };

  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    emailStatusLink.mockReset();
    listRequests.mockResolvedValue([WITH_LINK]);
    getRequest.mockResolvedValue({ ...WITH_LINK, activity_log: [] });
    emailStatusLink.mockResolvedValue({
      message: 'Status link emailed to Pat Requester.',
      status_link_sent_at: '2026-12-12T15:00:00Z',
    });
  });

  it('sends it, with the note, only after the organizer confirms', async () => {
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const drawer = await screen.findByRole('article', { name: 'Pat Requester' });
    await user.click(within(drawer).getByRole('button', { name: 'Email status link' }));

    const dialog = await screen.findByRole('dialog', { name: 'Email the status link?' });
    expect(within(dialog).getByText(/pat@example\.com/)).toBeInTheDocument();
    expect(emailStatusLink).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'See you soon.');
    getRequest.mockResolvedValue({ ...WITH_LINK, status_link_sent_at: '2026-12-12T15:00:00Z', activity_log: [] });
    await user.click(within(dialog).getByRole('button', { name: 'Send link' }));

    await waitFor(() => expect(emailStatusLink).toHaveBeenCalledWith('req-1', { message: 'See you soon.' }));
    expect(await within(drawer).findByText(/Status link emailed/)).toBeInTheDocument();
  });

  it('is not offered when the requester gave no email', async () => {
    const noEmail = { ...WITH_LINK, contact_email: null, contact_phone: '703-555-0142' };
    listRequests.mockResolvedValue([noEmail]);
    getRequest.mockResolvedValue({ ...noEmail, activity_log: [] });
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const drawer = await screen.findByRole('article', { name: 'Pat Requester' });

    expect(within(drawer).getByRole('button', { name: 'Copy status link' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Email status link' })).not.toBeInTheDocument();
  });

  // The server withholds the link there: it cancels the request without a sign-in.
  it('can be emailed from a shared station, but not copied', async () => {
    const before = useAuthStore.getState().user;
    useAuthStore.setState({
      user: { id: 'user-1', station: { id: 'st-1', name: 'Hall', areas: ['events'] } } as CurrentUser,
    });
    getRequest.mockResolvedValue({ ...request, status_token: null, activity_log: [] });
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const drawer = await screen.findByRole('article', { name: 'Pat Requester' });

    expect(within(drawer).getByRole('button', { name: 'Email status link' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Copy status link' })).not.toBeInTheDocument();
    useAuthStore.setState({ user: before });
  });
});

describe('EventRequestsTab completing a scheduled request', () => {
  const scheduled = (eventDate: string) => ({
    id: 'sched-1',
    contact_name: 'Dana Whitfield',
    contact_email: 'dana@example.org',
    organization_name: 'Oakwood Library',
    outreach_type: 'station_tour',
    status: 'scheduled',
    description: 'Summer reading visit.',
    venue_preference: 'our_station',
    date_flexibility: 'flexible',
    event_date: eventDate,
    created_at: '2026-11-01T00:00:00Z',
    activity_log: [],
  });

  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    listRequests.mockResolvedValue([]);
  });

  it('does not offer Mark completed before the event has happened', async () => {
    getRequest.mockResolvedValue(scheduled(new Date(Date.now() + 2 * 86_400_000).toISOString()));
    renderBoard('/events/admin/requests/sched-1');

    const page = await screen.findByRole('article', { name: 'Oakwood Library' });
    expect(within(page).queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument();
  });

  it('offers it once the event date has passed', async () => {
    getRequest.mockResolvedValue(scheduled(new Date(Date.now() - 2 * 86_400_000).toISOString()));
    renderBoard('/events/admin/requests/sched-1');

    const page = await screen.findByRole('article', { name: 'Oakwood Library' });
    expect(within(page).getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
  });
});

describe('EventRequestsTab volunteer call', () => {
  beforeEach(() => {
    for (const mock of [listRequests, getRequest, sendVolunteerCall, getAudienceOptions, previewAudience]) {
      mock.mockReset();
    }
    listRequests.mockResolvedValue([]);
    getRequest.mockResolvedValue({
      id: 'sched-1',
      contact_name: 'Kevin Wu',
      contact_email: 'kwu@example.org',
      organization_name: 'Scout Troop 12',
      outreach_type: 'station_tour',
      status: 'scheduled',
      description: 'A station tour.',
      date_flexibility: 'flexible',
      event_date: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      created_at: '2026-11-01T00:00:00Z',
      activity_log: [],
    });
    getAudienceOptions.mockResolvedValue({
      member_classes: ['operational', 'administrative', 'social'],
      member_statuses: [{ value: 'regular', label: null }],
      positions: [{ id: 'pos-lt', name: 'Lieutenant' }],
    });
    previewAudience.mockResolvedValue({ recipients: 7, skipped_opted_out: 0 });
    sendVolunteerCall.mockResolvedValue({ message: 'Volunteer call emailed to 7 members.', recipients: 7 });
    useAuthStore.setState({ user: ME });
  });

  it('asks only the members the coordinator chose', async () => {
    const user = userEvent.setup();
    renderBoard('/events/admin/requests/sched-1');

    const page = await screen.findByRole('article', { name: 'Scout Troop 12' });
    await user.click(within(page).getByRole('button', { name: /Email the Membership/ }));
    await user.click(await within(page).findByRole('checkbox', { name: 'Lieutenant' }));
    expect(await within(page).findByText('7 members will be emailed')).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: /Send Request for Help/ }));

    await waitFor(() =>
      expect(sendVolunteerCall).toHaveBeenCalledWith('sched-1', {
        member_classes: [],
        member_statuses: [],
        position_ids: ['pos-lt'],
        message: undefined,
      })
    );
  });
});

describe('EventRequestsTab scheduling a request', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    scheduleRequest.mockReset();
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue({ ...request, activity_log: [] });
    scheduleRequest.mockResolvedValue({ ...request, status: 'scheduled' });
  });

  const openScheduleForm = async (user: ReturnType<typeof userEvent.setup>) => {
    renderBoard();
    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const page = await screen.findByRole('article', { name: /Pat Requester/ });
    await user.click(within(page).getByRole('button', { name: 'Schedule event' }));
    return page;
  };

  it("offers the event form's quick durations once there is a start", async () => {
    const user = userEvent.setup();
    const page = await openScheduleForm(user);
    const durations = within(page).getByRole('group', { name: 'Quick Duration' });
    const names = within(durations)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['1 hour', '2 hours', '4 hours', '8 hours']);
    for (const button of within(durations).getAllByRole('button')) expect(button).toBeDisabled();

    await user.type(within(page).getByLabelText('Start Date & Time *'), '2026-11-25');
    expect(within(durations).getByRole('button', { name: '2 hours' })).toBeEnabled();
  });

  it("sets the end from the start, in the department's time zone, and sends it", async () => {
    const user = userEvent.setup();
    const page = await openScheduleForm(user);

    // The date picker defaults the time to 9:00 AM.
    await user.type(within(page).getByLabelText('Start Date & Time *'), '2026-11-25');
    await user.click(within(page).getByRole('button', { name: '2 hours' }));

    expect(within(page).getByLabelText('End Date & Time')).toHaveValue('2026-11-25');
    await user.click(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' }));

    await waitFor(() => expect(scheduleRequest).toHaveBeenCalled());
    // 9:00 and 11:00 America/New_York are 14:00 and 16:00 UTC in November.
    expect(scheduleRequest).toHaveBeenCalledWith(
      'req-1',
      expect.objectContaining({
        event_date: '2026-11-25T14:00:00.000Z',
        event_end_date: '2026-11-25T16:00:00.000Z',
      })
    );
  });

  // Owner decision, 2026-12-17: the requester is told the start, the
  // volunteers an earlier arrival time.
  it('sends the volunteer setup time picked, and none when left at none', async () => {
    const user = userEvent.setup();
    const page = await openScheduleForm(user);
    await user.type(within(page).getByLabelText('Start Date & Time *'), '2026-11-25');
    expect(within(page).getByLabelText('Volunteer Setup')).toHaveValue('0');
    await user.selectOptions(within(page).getByLabelText('Volunteer Setup'), '45');
    await user.click(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' }));

    await waitFor(() => expect(scheduleRequest).toHaveBeenCalled());
    expect(scheduleRequest).toHaveBeenCalledWith('req-1', expect.objectContaining({ volunteer_setup_minutes: 45 }));
  });

  it('starts from the setup time a postponed request was scheduled with', async () => {
    getRequest.mockResolvedValue({ ...request, status: 'postponed', volunteer_setup_minutes: 30, activity_log: [] });
    listRequests.mockResolvedValue([{ ...request, status: 'postponed' }]);
    const user = userEvent.setup();
    const page = await openScheduleForm(user);

    expect(within(page).getByLabelText('Volunteer Setup')).toHaveValue('30');
  });

  it('crosses midnight when the duration runs past it', async () => {
    const user = userEvent.setup();
    const page = await openScheduleForm(user);
    await user.type(within(page).getByLabelText('Start Date & Time *'), '2026-11-25');
    await user.selectOptions(within(page).getByRole('combobox', { name: /Start time hour/ }), '8');
    await user.selectOptions(within(page).getByRole('combobox', { name: /Start time AM\/PM|Start time period/ }), 'PM');
    await user.click(within(page).getByRole('button', { name: '8 hours' }));
    expect(within(page).getByLabelText('End Date & Time')).toHaveValue('2026-11-26');
  });
});

const CREW_CONFLICT = new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
  status: 409,
  data: {
    detail: {
      message: 'The apparatus crew on this request would conflict on the new date.',
      conflicts: [
        {
          night_index: 0,
          apparatus_id: 'engine-1',
          unit_number: 'E1',
          reason: 'E1 is already on Holiday Parade.',
          conflicting_event_id: 'parade',
          conflicting_title: 'Holiday Parade',
        },
      ],
    },
  },
} as AxiosResponse);

describe('EventRequestsTab moving a request whose crew would conflict', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    postponeRequest.mockReset();
    scheduleRequest.mockReset();
    toastError.mockReset();
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue({ ...request, activity_log: [] });
  });

  it('shows the conflict on Postpone and moves only once it is accepted', async () => {
    postponeRequest.mockRejectedValueOnce(CREW_CONFLICT).mockResolvedValueOnce({ status: 'postponed' });
    const user = userEvent.setup();
    renderBoard();

    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Postpone' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Postpone' }));

    expect(await screen.findByText('E1 is already on Holiday Parade.')).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: 'Confirm Postpone' });
    expect(confirm).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /Move anyway/ }));
    await user.click(confirm);

    await waitFor(() => expect(postponeRequest).toHaveBeenCalledTimes(2));
    expect(postponeRequest).toHaveBeenNthCalledWith(
      1,
      'req-1',
      expect.objectContaining({ acknowledge_conflicts: false })
    );
    expect(postponeRequest).toHaveBeenNthCalledWith(
      2,
      'req-1',
      expect.objectContaining({ acknowledge_conflicts: true })
    );
  });

  it('asks again on Schedule when the date changes after a conflict', async () => {
    scheduleRequest.mockRejectedValueOnce(CREW_CONFLICT);
    const user = userEvent.setup();
    renderBoard();
    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const page = await screen.findByRole('article', { name: /Pat Requester/ });
    await user.click(within(page).getByRole('button', { name: 'Schedule event' }));
    await user.type(within(page).getByLabelText('Start Date & Time *'), '2026-12-05');
    await user.click(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' }));

    expect(await within(page).findByText('E1 is already on Holiday Parade.')).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' })).toBeDisabled();

    // The conflict described the date that was sent; another date is unknown.
    await user.click(within(page).getByRole('button', { name: '2 hours' }));

    expect(within(page).queryByText('E1 is already on Holiday Parade.')).not.toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' })).toBeEnabled();
  });
});

describe('EventRequestsTab checklist steps the request ticks itself', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    updateTaskCompletion.mockReset();
    const detail = {
      ...request,
      task_completions: { confirm: { completed: true, automatic: true } },
      automatic_tasks: { confirm: 'Ticks itself once the event is scheduled.' },
      activity_log: [],
    };
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue(detail);
  });

  it('shows how the step ticks and does not let a coordinator toggle it', async () => {
    const user = userEvent.setup();
    renderBoard();
    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    const page = await screen.findByRole('article', { name: 'Pat Requester' });

    const confirm = await within(page).findByRole('button', { name: /Confirm Date/ });
    expect(confirm).toHaveAttribute('aria-pressed', 'true');
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription('Ticks itself once the event is scheduled.');

    await user.click(confirm);
    expect(updateTaskCompletion).not.toHaveBeenCalled();
  });
});

// App review B17 pass 8 (EV2-54): one request page to another (the back
// button, a link) reused the page, keeping a comment or a postpone reason
// typed for the first request and showing whichever answered last.
describe('EventRequestsTab moving from one request page to another', () => {
  const second = { ...request, id: 'req-2', contact_name: 'Robin Second' };
  const renderRequestPage = () =>
    render(
      <MemoryRouter initialEntries={['/events/admin/requests/req-1']}>
        <ConfirmProvider>
          <Link to="/events/admin/requests/req-2">Next request</Link>
          <Routes>
            <Route path="/events/admin/requests/:requestId" element={<EventRequestPage />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    );

  beforeEach(() => {
    getRequest.mockReset();
    getRequest.mockImplementation((id: string) =>
      Promise.resolve(id === 'req-2' ? { ...second, activity_log: [] } : { ...request, activity_log: [] })
    );
  });

  it('does not carry a comment typed for the first request onto the second', async () => {
    const user = userEvent.setup();
    renderRequestPage();
    await screen.findByRole('article', { name: 'Pat Requester' });
    await user.type(screen.getByPlaceholderText('Add a comment...'), 'Call the scout leader back');

    await user.click(screen.getByRole('link', { name: 'Next request' }));
    await screen.findByRole('article', { name: 'Robin Second' });

    expect(screen.getByPlaceholderText('Add a comment...')).toHaveValue('');
  });

  it('shows the request at the address when the previous one answers last', async () => {
    let answerFirst: (detail: unknown) => void = () => undefined;
    getRequest.mockImplementation((id: string) =>
      id === 'req-2'
        ? Promise.resolve({ ...second, activity_log: [] })
        : new Promise((resolve) => {
            answerFirst = resolve;
          })
    );
    const user = userEvent.setup();
    renderRequestPage();

    await user.click(screen.getByRole('link', { name: 'Next request' }));
    await screen.findByRole('article', { name: 'Robin Second' });
    answerFirst({ ...request, activity_log: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByRole('article', { name: 'Pat Requester' })).not.toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Robin Second' })).toBeInTheDocument();
  });
});

// App review B17 pass 8 (EV2-55): the postpone date had a visible label tied
// to nothing, its time selects all read "Time", and a time picked before a
// date took the browser's today rather than the department's.
describe('EventRequestsTab postpone date and comment box', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    postponeRequest.mockReset();
    listRequests.mockResolvedValue([request]);
    getRequest.mockResolvedValue({ ...request, activity_log: [] });
    postponeRequest.mockResolvedValue({ status: 'postponed' });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const openPostpone = async (user: ReturnType<typeof userEvent.setup>) => {
    renderBoard();
    await user.click(await screen.findByRole('button', { name: /Pat Requester/ }));
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Postpone' }));
  };

  it('names the date and the time controls', async () => {
    const user = userEvent.setup();
    await openPostpone(user);

    expect(screen.getByLabelText(/New tentative date/)).toHaveAttribute('type', 'date');
    expect(screen.getByRole('combobox', { name: 'New tentative time hour' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toBeInTheDocument();
  });

  it("dates a time picked first on the department's today", async () => {
    // 04:30 UTC on 1 January is still 31 December in New York, the
    // department's zone in this file.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T04:30:00Z'));
    const user = userEvent.setup();
    await openPostpone(user);

    await user.selectOptions(screen.getByRole('combobox', { name: 'New tentative time hour' }), '9');
    await user.click(screen.getByRole('button', { name: 'Confirm Postpone' }));

    await waitFor(() => expect(postponeRequest).toHaveBeenCalledTimes(1));
    expect(postponeRequest).toHaveBeenCalledWith(
      'req-1',
      expect.objectContaining({ new_event_date: expect.stringMatching(/^2026-12-31T14:00/) as unknown })
    );
  });
});

// App review B17 pass 8 (EV2-57): each role row was keyed by its role, so
// choosing another role rebuilt the row and the keyboard focus was lost.
describe('EventRequestsTab editing a signup role', () => {
  beforeEach(() => {
    listRequests.mockReset();
    getRequest.mockReset();
    listRequests.mockResolvedValue([]);
    outreachRoles = [
      { value: 'greeter', label: 'Greeter' },
      { value: 'educator', label: 'Educator' },
    ];
    getRequest.mockResolvedValue({
      id: 'sched-1',
      contact_name: 'Kevin Wu',
      contact_email: 'kwu@example.org',
      organization_name: 'Scout Troop 12',
      outreach_type: 'station_tour',
      status: 'scheduled',
      description: 'A station tour.',
      date_flexibility: 'flexible',
      event_date: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      created_at: '2026-11-01T00:00:00Z',
      activity_log: [],
    });
  });

  afterEach(() => {
    outreachRoles = [];
  });

  it('keeps the same select, and its focus, when the role changes', async () => {
    const user = userEvent.setup();
    renderBoard('/events/admin/requests/sched-1');
    const select = await screen.findByRole('combobox', { name: 'Role 1' });
    await waitFor(() => expect(select).toHaveValue('greeter'));

    await user.selectOptions(select, 'educator');

    expect(select).toBeInTheDocument();
    expect(select).toHaveValue('educator');
    expect(select).toHaveFocus();
  });

  // EV2-61: the remove button's only name was a `title`, and it was about
  // 32px on a phone; `btn-icon` carries the 44px touch target.
  it('names the remove button for its row and gives it a touch-size target', async () => {
    renderBoard('/events/admin/requests/sched-1');
    await screen.findByRole('combobox', { name: 'Role 1' });

    const remove = screen.getByRole('button', { name: 'Remove role 1' });
    expect(remove).toHaveClass('btn-icon');
  });
});

// The 2026-12-23 line-by-line review: what the request page says against what
// the server did.
describe('EventRequestsTab says what happened', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const at = '2026-12-01T15:00:00Z';

  beforeEach(() => {
    for (const mock of [
      listRequests,
      getRequest,
      updateRequestStatus,
      scheduleRequest,
      sendTemplateEmail,
      toastError,
    ]) {
      mock.mockReset();
    }
    getLocations.mockReset();
    getLocations.mockResolvedValue([{ id: 'room-1', name: 'Bay 2' }]);
    listRequests.mockResolvedValue([]);
    scheduleRequest.mockResolvedValue({});
  });

  afterEach(() => {
    outreachTypes = [];
    emailTriggers = {};
    emailTemplates = [];
    getLocations.mockReset();
    getLocations.mockResolvedValue([]);
  });

  const openPage = async (overrides: object) => {
    getRequest.mockResolvedValue({ ...request, activity_log: [], ...overrides });
    renderBoard('/events/admin/requests/req-1');
    return screen.findByRole('article', { name: 'Pat Requester' });
  };

  it("uses the department's own name for a type", async () => {
    outreachTypes = [{ value: 'station_tour', label: 'Firehouse Visit' }];
    const page = await openPage({});
    expect(await within(page).findByText(/Firehouse Visit/)).toBeInTheDocument();
  });

  it('tells a task that was unticked from one that was done, by its own name', async () => {
    const page = await openPage({
      activity_log: [
        { id: 'a1', action: 'task_completed:review', details: { task_id: 'review' }, created_at: at },
        { id: 'a2', action: 'task_uncompleted:review', details: { task_id: 'review' }, created_at: at },
      ],
    });
    await within(page).findByRole('button', { name: /Review Request/ });
    expect(within(page).getByText(/^Completed task/)).toHaveTextContent('Completed task Review Request');
    expect(within(page).getByText(/^Unticked task/)).toHaveTextContent('Unticked task Review Request');
  });

  it('shows the reason beside a status change', async () => {
    const page = await openPage({
      status: 'postponed',
      activity_log: [
        { id: 'a1', action: 'submitted', new_status: 'submitted', notes: 'Submitted via web form', created_at: at },
        { id: 'a2', action: 'postponed', new_status: 'postponed', notes: 'School closed for snow', created_at: at },
      ],
    });
    expect(within(page).getByText('School closed for snow')).toBeInTheDocument();
    expect(within(page).queryByText('Submitted via web form')).not.toBeInTheDocument();
  });

  it('shows the latest date when it is the only one asked for', async () => {
    const page = await openPage({ date_flexibility: 'specific_dates', preferred_date_end: '2027-03-05' });
    expect(within(page).getAllByText('By Mar 5, 2027').length).toBeGreaterThan(0);
  });

  it.each([
    ['is emailed', {}, {}, /Pat Requester is emailed that it was declined/],
    ['gave no email', { contact_email: null }, {}, /is not emailed, so tell them yourself/],
    ['has that email off', {}, { on_declined: { enabled: false } }, /is not emailed, so tell them yourself/],
  ])('says who tells a declined requester who %s', async (_who, overrides, triggers, sentence) => {
    emailTriggers = triggers;
    const user = userEvent.setup();
    const page = await openPage(overrides);
    await within(page).findByRole('button', { name: /Review Request/ });
    await user.click(within(page).getByRole('button', { name: 'More' }));
    await user.click(within(page).getByRole('button', { name: 'Decline…' }));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it("shows the server's reason when a status change is refused", async () => {
    const detail = 'This request is cancelled and cannot be changed to in progress';
    updateRequestStatus.mockRejectedValue({ response: { status: 400, data: { detail } } });
    const user = userEvent.setup();
    const page = await openPage({ status: 'submitted', assigned_to: 'u2' });
    await user.click(within(page).getByRole('button', { name: 'Start working' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(detail));
  });

  it('offers only the templates in use', async () => {
    emailTemplates = [
      { id: 't1', name: 'Directions', is_active: true },
      { id: 't2', name: 'Old directions', is_active: false },
    ];
    const user = userEvent.setup();
    const page = await openPage({});
    await user.click(within(page).getByRole('button', { name: 'Email requester' }));
    expect(await within(page).findByRole('option', { name: 'Directions' })).toBeInTheDocument();
    expect(within(page).queryByRole('option', { name: 'Old directions' })).not.toBeInTheDocument();
  });

  it('reschedules from the date and room the request already has', async () => {
    const user = userEvent.setup();
    const page = await openPage({
      status: 'postponed',
      event_date: '2099-11-25T14:00:00Z',
      event_end_date: '2099-11-25T16:00:00Z',
      event_location_id: 'room-1',
    });
    await user.click(within(page).getByRole('button', { name: 'Schedule event' }));
    await within(page).findByRole('option', { name: 'Bay 2' });
    expect(within(page).getByLabelText('Start Date & Time *')).toHaveValue('2099-11-25');
    expect(within(page).getByLabelText('Location / Room')).toHaveValue('room-1');

    await user.selectOptions(within(page).getByLabelText('Location / Room'), '');
    await user.click(within(page).getByRole('button', { name: 'Confirm & Create Calendar Event' }));
    await waitFor(() =>
      expect(scheduleRequest).toHaveBeenCalledWith(
        'req-1',
        expect.objectContaining({ event_date: '2099-11-25T14:00:00.000Z', location_id: null })
      )
    );
  });

  it('asks nobody to staff an event that has happened', async () => {
    const page = await openPage({ status: 'scheduled', event_date: inDays(-1) });
    expect(within(page).getByText('Mark it completed')).toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Email the Membership' })).not.toBeInTheDocument();
  });

  it('names a list that did not load and keeps the others', async () => {
    getLocations.mockRejectedValue(new Error('down'));
    outreachTypes = [{ value: 'station_tour', label: 'Firehouse Visit' }];
    const page = await openPage({});
    expect(await within(page).findByText(/Firehouse Visit/)).toBeInTheDocument();
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Could not load the rooms. Reload the page to try again.')
    );
  });
});
