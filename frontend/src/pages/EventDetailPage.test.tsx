import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import toast from 'react-hot-toast';
import { EventDetailPage } from './EventDetailPage';
import { electionService } from '../services/electionService';
import { applicantService } from '../modules/prospective-members/services/api';
import * as apiModule from '../services/api';
import type { Event, EventStats, RSVP } from '../types/event';
import type { CurrentUser } from '../types/auth';
import type { TrainingSessionResponse } from '../services/api';
import { withoutKeys } from '../test/withoutKeys';

/** Create a mock API error object (not a Promise) */
function makeApiError(message: string, status = 400) {
  const error = new Error(message) as Error & {
    response: { data: { detail: string }; status: number };
  };
  error.response = { data: { detail: message }, status };
  return error;
}

// Mock the API module
const downloadCsv = vi.fn();
vi.mock('../utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/csv')>();
  return { ...actual, downloadCsv: (...args: unknown[]) => downloadCsv(...args) as unknown };
});

vi.mock('../services/api', () => ({
  // Behind the transfer dialog's organizer pickers.
  userService: {
    getUsers: vi.fn(),
  },
  eventService: {
    getEvent: vi.fn(),
    overrideAttendance: vi.fn(),
    getEventRSVPs: vi.fn(),
    recordAttendanceExport: vi.fn(),
    getEventAttendees: vi.fn(),
    getEventStats: vi.fn(),
    getEligibleMembers: vi.fn(),
    sendReminders: vi.fn(),
    getAttachmentDownloadUrl: vi.fn((eventId: string, attachmentId: string) => `/files/${eventId}/${attachmentId}`),
    bulkAddAttendees: vi.fn(),
    createOrUpdateRSVP: vi.fn(),
    cancelEvent: vi.fn(),
    postponeEvent: vi.fn(),
    deleteEvent: vi.fn(),
    deleteEventSeries: vi.fn(),
    duplicateEvent: vi.fn(),
    checkInAttendee: vi.fn(),
    recordActualTimes: vi.fn(),
    finalizeAttendance: vi.fn(),
    reopenAttendance: vi.fn(),
    endEvent: vi.fn(),
    getMyAttendancePetition: vi.fn(),
    transferEvent: vi.fn(),
    submitAttendancePetition: vi.fn(),
    getAttendancePetitions: vi.fn(),
    approveAttendancePetition: vi.fn(),
    rejectAttendancePetition: vi.fn(),
    createTemplate: vi.fn(),
    getStaffing: vi.fn(),
    // Read only for an event with one of the department's own categories.
    getVisibleEventTypesWithCategories: vi.fn().mockRejectedValue(new Error('unavailable')),
    uploadAttachment: vi.fn(),
    getAttachments: vi.fn(),
  },
  // Behind Save as Template on a Training event.
  trainingSessionService: {
    getSessionByEvent: vi.fn(),
  },
  // Behind Save as Template on an outreach event.
  eventRequestService: {
    getStaffingVocabulary: vi.fn(),
  },
}));

// The card is tested on its own. Here it only reports a session, the way the
// real one does once its fetch settles, and records the props the page gives it.
const mockCardProps = vi.fn();
let mockReportedSession: Partial<TrainingSessionResponse> | null = null;
vi.mock('../components/event-detail/TrainingSessionLinkageCard', async () => {
  const { useEffect } = await import('react');
  const MockTrainingSessionLinkageCard = (props: { onSessionChange?: (session: unknown) => void }) => {
    mockCardProps(props);
    const { onSessionChange } = props;
    useEffect(() => {
      onSessionChange?.(mockReportedSession);
    }, [onSessionChange]);
    return null;
  };
  return { default: MockTrainingSessionLinkageCard };
});

// Neither is under test here. Left real, each sends a live request whose
// failure ends in the auth redirect, which jsdom reports as "Not implemented:
// navigation to another Document" in the middle of unrelated tests.
vi.mock('../services/electionService', () => ({
  electionService: { getElectionsByEvent: vi.fn() },
}));
vi.mock('../modules/prospective-members/services/api', () => ({
  applicantService: { getApplicants: vi.fn() },
}));
// Tested on its own (EventGuestsCard.test.tsx); its request is not under test here.
vi.mock('../components/event-detail/EventGuestsCard', () => ({ default: () => null }));
// Tested on its own (EventApparatusCrewCard.test.tsx); its request is not under test here.
vi.mock('../components/event-detail/EventApparatusCrewCard', () => ({ default: () => null }));
// The card-taps section has its own tests (EventCardCheckinsTab.test.tsx);
// here it would only add a request the services/api mock above does not serve.
vi.mock('../components/event-detail/EventCardTapsCard', () => ({ EventCardTapsCard: () => null }));
// The module switch, as useEnabledModules reports it. On by default.
const mockModules = { on: true, loading: false };
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    isModuleOn: () => mockModules.on,
    enabledModules: null,
    isLoading: mockModules.loading,
  }),
}));
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ connected: new Set<string>(), loading: false, isConnected: () => false }),
}));

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock react-router
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: 'evt-1' }),
  };
});

// Mock auth store
const mockCheckPermission = vi.fn();
const mockAuthState = {
  checkPermission: mockCheckPermission,
  user: null as CurrentUser | null,
};
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

const mockEvent: Event = {
  id: 'evt-1',
  organization_id: 'org-1',
  title: 'Monthly Business Meeting',
  description: 'Regular monthly meeting to discuss department updates.',
  event_type: 'business_meeting',
  location: 'Station 1 Conference Room',
  start_datetime: '2030-04-15T18:00:00Z',
  end_datetime: '2030-04-15T20:00:00Z',
  requires_rsvp: true,
  rsvp_deadline: '2030-04-14T18:00:00Z',
  max_attendees: 50,
  allowed_rsvp_statuses: ['going', 'not_going'],
  is_mandatory: false,
  allow_guests: true,
  ask_dietary_restrictions: false,
  send_reminders: true,
  reminder_target: 'all',
  reminder_schedule: [24],
  is_cancelled: false,
  created_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-20T10:00:00Z',
};

const mockStats: EventStats = {
  event_id: 'evt-1',
  total_rsvps: 25,
  going_count: 20,
  not_going_count: 3,
  maybe_count: 2,
  checked_in_count: 15,
  total_guests: 5,
  capacity_percentage: 50,
};

const mockRSVPs: RSVP[] = [
  {
    id: 'rsvp-1',
    event_id: 'evt-1',
    user_id: 'user-1',
    status: 'going',
    guest_count: 1,
    responded_at: '2026-03-10T10:00:00Z',
    updated_at: '2026-03-10T10:00:00Z',
    checked_in: false,
    user_name: 'John Doe',
    user_email: 'john@example.com',
  },
  {
    id: 'rsvp-2',
    event_id: 'evt-1',
    user_id: 'user-2',
    status: 'going',
    guest_count: 0,
    responded_at: '2026-03-10T10:00:00Z',
    updated_at: '2026-03-10T10:00:00Z',
    checked_in: true,
    checked_in_at: '2026-03-15T17:55:00Z',
    user_name: 'Jane Smith',
    user_email: 'jane@example.com',
  },
];

// The page's cards sit in sections; anything outside Overview is behind its
// tab, as it is for the person using the page.
const openTab = async (name: RegExp) => {
  await userEvent.setup().click(await screen.findByRole('tab', { name }));
};

describe('EventDetailPage', () => {
  const { eventService, userService } = apiModule;

  beforeEach(() => {
    vi.clearAllMocks();
    mockReportedSession = null;
    mockCardProps.mockReset();
    mockCheckPermission.mockReturnValue(false);
    mockAuthState.checkPermission = mockCheckPermission;
    mockAuthState.user = null;
    // A sane default for every block. vi.clearAllMocks() drops
    // implementations but not the mock itself, so without this the member
    // roster fetch resolves undefined in blocks that never mention it.
    vi.mocked(eventService.getEventAttendees).mockResolvedValue([]);
    // Past events ask for the member's attendance-request standing, and the
    // organizer's view for the list; neither is under test outside its block.
    vi.mocked(eventService.getMyAttendancePetition).mockReset();
    vi.mocked(eventService.getMyAttendancePetition).mockResolvedValue({ petition: null, can_request: false });
    vi.mocked(eventService.getAttendancePetitions).mockReset();
    vi.mocked(eventService.getAttendancePetitions).mockResolvedValue([]);
    vi.mocked(electionService.getElectionsByEvent).mockReset();
    vi.mocked(electionService.getElectionsByEvent).mockResolvedValue([]);
    // The selected section lives in ?tab=, and the address outlives a test.
    window.history.replaceState({}, '', '/');
    // Set per test where it matters; reset here so one that turns the module
    // off cannot leave it off for the blocks after it.
    mockModules.on = true;
    mockModules.loading = false;
    vi.mocked(applicantService.getApplicants).mockReset();
    vi.mocked(applicantService.getApplicants).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 25,
      total_pages: 0,
    });
  });

  describe('what the page names and offers', () => {
    const open = async (event: Partial<Event>) => {
      mockCheckPermission.mockReturnValue(true);
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, ...event });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const view = renderWithRouter(<EventDetailPage />);
      await screen.findByRole('heading', { level: 1 });
      return view;
    };

    it('sends the street address to the map, not only the name of the place', async () => {
      await open({ location_id: 'loc-1', location_name: 'Station 1', location_address: '6950 Main St, Springfield' });

      expect(screen.getByRole('link', { name: /get directions/i })).toHaveAttribute(
        'href',
        expect.stringContaining(encodeURIComponent('6950 Main St, Springfield'))
      );
    });

    it('offers reminders only until the event is over', async () => {
      const { unmount } = await open({});
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Remind Non-respondents' })).toBeInTheDocument();
      unmount();

      await open({ start_datetime: '2020-04-15T18:00:00Z', end_datetime: '2020-04-15T20:00:00Z' });
      await user.click(screen.getByRole('button', { name: 'More' }));
      expect(screen.queryByRole('button', { name: 'Remind Non-respondents' })).not.toBeInTheDocument();
    });
  });

  describe('Loading State', () => {
    it('should display loading spinner initially', () => {
      vi.mocked(eventService.getEvent).mockImplementation(() => new Promise(() => {}));

      renderWithRouter(<EventDetailPage />);

      expect(screen.getByText('Loading event details…')).toBeInTheDocument();
    });
  });

  describe('Error State', () => {
    it('should display error when event fails to load', async () => {
      vi.mocked(eventService.getEvent).mockRejectedValue(makeApiError('Event not found', 404));

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Event not found')).toBeInTheDocument();
      });
    });

    it('should show back to events button on error', async () => {
      vi.mocked(eventService.getEvent).mockRejectedValue(makeApiError('Event not found', 404));

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        const backButton = screen.getByRole('link', { name: /back to events/i });
        expect(backButton).toBeInTheDocument();
      });
    });

    it('should navigate to events on back button click', async () => {
      vi.mocked(eventService.getEvent).mockRejectedValue(makeApiError('Event not found', 404));

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: /back to events/i })).toHaveAttribute('href', '/events');
    });
  });

  describe('Event Details Display', () => {
    it.each([
      ['2030-04-16T03:00:00Z', 'to 10:00 PM'],
      ['2030-04-16T06:30:00Z', 'to Tuesday, April 16, 2030 at 1:30 AM'],
    ])('shows the end date only when the department day changes (%s)', async (end_datetime, label) => {
      mockAuthState.user = {
        id: 'member-1',
        username: 'member',
        email: 'member@example.test',
        organization_id: 'org-1',
        timezone: 'America/Chicago',
        roles: [],
        positions: [],
        rank: null,
        membership_type: null,
        permissions: [],
        is_active: true,
        email_verified: true,
        mfa_enabled: false,
        password_expired: false,
        must_change_password: false,
      };
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        start_datetime: '2030-04-15T23:00:00Z',
        end_datetime,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(label)).toBeInTheDocument();
    });

    it('should display event title', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
    });

    it('should display event description', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Regular monthly meeting to discuss department updates.')).toBeInTheDocument();
      });
    });

    it('links a virtual meeting for a viewer the API sent the link to', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attendance_mode: 'virtual',
        virtual_meeting_url: 'https://meet.example.org/board',
      });

      renderWithRouter(<EventDetailPage />);

      const link = await screen.findByRole('link', { name: 'Join the meeting' });
      expect(link).toHaveAttribute('href', 'https://meet.example.org/board');
    });

    it('shows no join link when the API sent none, or the meeting is in person', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attendance_mode: 'in_person',
        virtual_meeting_url: 'https://meet.example.org/board',
      });

      renderWithRouter(<EventDetailPage />);

      await screen.findByText('Station 1 Conference Room');
      expect(screen.queryByRole('link', { name: 'Join the meeting' })).not.toBeInTheDocument();
    });

    it('should display location', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Station 1 Conference Room')).toBeInTheDocument();
      });
    });

    it('should display cancelled badge for cancelled events', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_cancelled: true,
        cancellation_reason: 'Weather emergency',
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Cancelled')).toBeInTheDocument();
        expect(screen.getByText(/Weather emergency/)).toBeInTheDocument();
      });
    });

    it('says a postponed event was postponed, from when and why', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        postponed_at: '2026-11-08T16:15:00Z',
        postponed_from_start: '2026-11-08T16:00:00Z',
        postponement_reason: 'Ladder truck out of service',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Postponed')).toBeInTheDocument();
      expect(screen.getByText(/^Postponed from .* — Ladder truck out of service$/)).toBeInTheDocument();
    });

    // Owner decision, 2026-12-12: a warning, shown to everyone who can see the event.
    it("warns not to publish photos taken without the host's consent", async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        outreach_photos: 'not_consented',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Do not publish photos')).toBeInTheDocument();
    });

    it('says nothing about photos taken with consent', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        outreach_photos: 'consented',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(mockEvent.title)).toBeInTheDocument();
      expect(screen.queryByText('Do not publish photos')).not.toBeInTheDocument();
    });

    it('should display mandatory badge for mandatory events', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_mandatory: true,
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Mandatory')).toBeInTheDocument();
      });
    });

    it('should offer the QR code under More for active events to someone who runs them', async () => {
      mockCheckPermission.mockReturnValue(true);
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: /view qr code/i })).toBeInTheDocument();
    });

    // The QR page is the code put on display at the event; a member has
    // nothing to scan it with on their own phone.
    it('does not offer the display QR code to a member', async () => {
      mockCheckPermission.mockReturnValue(false);
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByRole('button', { name: /view qr code/i })).not.toBeInTheDocument();
    });

    it('offers the display QR code to the organizer without events.manage', async () => {
      mockCheckPermission.mockReturnValue(false);
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, can_manage_organizers: true });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: /view qr code/i })).toBeInTheDocument();
    });
  });

  describe('RSVP Flow', () => {
    it('should show RSVP button for events requiring RSVP', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /rsvp now/i })).toBeInTheDocument();
      });
    });

    it('shows the crew seat in place of the RSVP button', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'going',
        user_crew_seat: 'Officer on E-1',
      });
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/You're on the crew: Officer on E-1/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /RSVP/ })).not.toBeInTheDocument();
      expect(screen.getByText(/give up the seat under Apparatus & Crew/)).toBeInTheDocument();
    });

    it('lets a crew member change their guests without giving up the seat', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        allow_guests: true,
        rsvp_deadline: undefined,
        user_rsvp_status: 'going',
        user_rsvp: { status: 'going', guest_count: 2, notes: null },
        user_crew_seat: 'Officer on E-1',
      } as unknown as typeof mockEvent);
      vi.mocked(eventService.createOrUpdateRSVP).mockResolvedValue({} as unknown as RSVP);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'Change guests' }));
      const guests = await screen.findByLabelText('Number of Guests');
      expect(guests).toHaveValue(2);
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      await user.clear(guests);
      await user.type(guests, '1');
      await user.click(screen.getByRole('button', { name: 'Submit RSVP' }));

      await waitFor(() =>
        expect(eventService.createOrUpdateRSVP).toHaveBeenCalledWith(
          mockEvent.id,
          expect.objectContaining({ status: 'going', guest_count: 1 })
        )
      );
    });

    it('should not show RSVP button for cancelled events', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_cancelled: true,
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Cancelled')).toBeInTheDocument();
      });

      expect(screen.queryByRole('button', { name: /rsvp now/i })).not.toBeInTheDocument();
    });

    it('should open RSVP modal and submit successfully', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.createOrUpdateRSVP).mockResolvedValue({} as unknown as RSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(async () => {
        const rsvpButton = screen.getByRole('button', { name: /rsvp now/i });
        await user.click(rsvpButton);
      });

      // Modal should be open
      await waitFor(() => {
        expect(screen.getByText(`RSVP for ${mockEvent.title}`)).toBeInTheDocument();
      });

      // Submit the RSVP
      const submitButton = screen.getByRole('button', { name: /submit rsvp/i });
      await user.click(submitButton);

      await waitFor(() => {
        expect(eventService.createOrUpdateRSVP).toHaveBeenCalledWith(
          'evt-1',
          expect.objectContaining({
            status: 'going',
          })
        );
      });
    });

    it('should show Update RSVP when user already has RSVP', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'going',
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /update rsvp/i })).toBeInTheDocument();
      });
    });
  });

  // Only a private meeting's audience answers its RSVP. An events manager who
  // sees it from outside is refused every answer, so the page asks for none.
  describe('a private meeting seen from outside its audience', () => {
    it('offers no RSVP and says who answers it', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_restricted: true,
        user_outside_audience: true,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Only the members this meeting is for answer its RSVP.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /rsvp now/i })).not.toBeInTheDocument();
    });

    it('keeps the RSVP for the audience', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_restricted: true });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: /rsvp now/i })).toBeInTheDocument();
      expect(screen.queryByText('Only the members this meeting is for answer its RSVP.')).not.toBeInTheDocument();
    });
  });

  describe('Manager Features', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      // Reset, not only cleared: one test below queues a rejection, and an
      // unconsumed one would otherwise be handed to the next export (#28).
      vi.mocked(eventService.recordAttendanceExport).mockReset();
      vi.mocked(eventService.recordAttendanceExport).mockResolvedValue(undefined);
    });

    it('should show management buttons for managers', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await waitFor(() => {
        const editButtons = screen.getAllByRole('link', { name: /edit/i });
        expect(editButtons.length).toBeGreaterThan(0);
        const checkInButtons = screen.getAllByRole('button', { name: /check in/i });
        expect(checkInButtons.length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument();
      });

      // Open the More dropdown to verify secondary actions
      await user.click(screen.getByRole('button', { name: /more/i }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /duplicate event/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /record times/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /cancel event/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /delete event/i })).toBeInTheDocument();
      });
    });

    it('exports where each check-in came from', async () => {
      downloadCsv.mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([
        { ...mockRSVPs[0], source: 'imported', source_label: 'Imported' } as RSVP,
      ]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

      await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
      const [csv] = downloadCsv.mock.calls[0] as [string];
      const [header, row] = csv.trim().split(/\r?\n/);
      expect(header).toBe(
        'Name,Email,RSVP Status,Guest Count,Checked In,Check-In Time,Notes,Dietary Restrictions,Accessibility Needs,Source'
      );
      expect(row?.endsWith(',Imported')).toBe(true);
    });

    // Owner decision 2026-12-03: the export carries what members asked the
    // event to know, and says so before the file is made.
    it('exports member requests only after saying the file holds them', async () => {
      downloadCsv.mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([
        { ...mockRSVPs[0], dietary_restrictions: 'Nut allergy', accessibility_needs: 'Ramp access' } as RSVP,
      ]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
      const dialog = await screen.findByRole('dialog', { name: /includes members/ });
      expect(dialog).toHaveTextContent(/dietary restrictions and accessibility needs attendees shared/);
      expect(downloadCsv).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Don\u2019t export' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: /includes members/ })).not.toBeInTheDocument());
      expect(downloadCsv).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Export CSV' }));
      await user.click(
        within(await screen.findByRole('dialog', { name: /includes members/ })).getByRole('button', { name: 'Export' })
      );

      await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
      const [csv] = downloadCsv.mock.calls[0] as [string];
      expect(csv.trim().split(/\r?\n/)[1]).toContain(',Nut allergy,Ramp access,');
      expect(eventService.recordAttendanceExport).toHaveBeenCalledTimes(1);
      expect(eventService.recordAttendanceExport).toHaveBeenCalledWith(mockEvent.id);
    });

    it('asks about the requests in the warning style, since an export deletes nothing', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([
        { ...mockRSVPs[0], dietary_restrictions: 'Nut allergy' } as RSVP,
      ]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
      const dialog = await screen.findByRole('dialog', { name: /includes members/ });
      const exportButton = within(dialog).getByRole('button', { name: 'Export' });
      expect(exportButton).toHaveClass('bg-amber-800');
      expect(exportButton).not.toHaveClass('bg-red-800');
    });

    // EV2-60: a member who declined keeps whatever they typed while going.
    // The roster does not treat it as a request, so neither does the file:
    // it is left out, and alone it does not make the export warn.
    it("leaves a declined member's old answer out of the file", async () => {
      downloadCsv.mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([
        {
          ...mockRSVPs[0],
          status: 'not_going',
          dietary_restrictions: 'Nut allergy',
          accessibility_needs: 'Ramp access',
        } as RSVP,
      ]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

      await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('dialog', { name: /includes members/ })).not.toBeInTheDocument();
      const [csv] = downloadCsv.mock.calls[0] as [string];
      const row = csv.trim().split(/\r?\n/)[1] ?? '';
      expect(row).not.toContain('Nut allergy');
      expect(row).not.toContain('Ramp access');
    });

    // Owner decision 2026-12-05: the file is made in the browser, so the
    // server's record of it comes first and nothing is made without it.
    it('makes no file when the export cannot be recorded', async () => {
      downloadCsv.mockReset();
      vi.mocked(eventService.recordAttendanceExport).mockRejectedValueOnce(new Error('offline'));
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

      await waitFor(() => expect(eventService.recordAttendanceExport).toHaveBeenCalledWith(mockEvent.id));
      expect(downloadCsv).not.toHaveBeenCalled();
    });

    // Saving an end closes attendance, so one is offered only once it is over.
    it('leaves the official end blank while the event has not ended', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: /record times/i }));

      expect(screen.getByLabelText('Actual Start Time')).toHaveValue('2030-04-15');
      expect(screen.getByLabelText('Actual End Time')).toHaveValue('');
    });

    it('defaults the official times of an event that has ended to the scheduled times', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        start_datetime: '2024-04-15T18:00:00Z',
        end_datetime: '2024-04-15T20:00:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: /record times/i }));

      expect(screen.getByLabelText('Actual Start Time')).toHaveValue('2024-04-15');
      expect(screen.getByLabelText('Actual End Time')).toHaveValue('2024-04-15');
      expect(screen.getByText('120 minutes')).toBeInTheDocument();
    });

    it('saves the scheduled end, not the recorded actual end, from Use the scheduled end', async () => {
      // A drill scheduled to 20:00 that actually ran to 20:30, reopened for a
      // member who left at 20:00 without tapping out: the shortcut must save
      // 20:00, or the member is credited the half hour after they left.
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        actual_start_time: '2030-04-15T18:00:00Z',
        actual_end_time: '2030-04-15T20:30:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([
        {
          ...(mockRSVPs[1] as RSVP),
          checked_in_at: '2030-04-15T18:00:00Z',
          credited_check_in_at: '2030-04-15T18:00:00Z',
        },
      ]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.overrideAttendance).mockResolvedValue({} as never);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);
      await user.click(await screen.findByRole('button', { name: 'Actions for Jane Smith' }));
      await user.click(screen.getByRole('button', { name: 'Edit Times' }));
      await user.click(await screen.findByRole('button', { name: 'Use the scheduled end' }));
      await user.click(screen.getByRole('button', { name: 'Save Times' }));

      await waitFor(() => expect(eventService.overrideAttendance).toHaveBeenCalled());
      expect(eventService.overrideAttendance).toHaveBeenCalledWith('evt-1', 'user-2', {
        override_check_out_at: '2030-04-15T20:00:00.000Z',
      });
    });

    it('preserves already-recorded official event times', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        actual_start_time: '2030-04-15T18:30:00Z',
        actual_end_time: '2030-04-15T19:45:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: /record times/i }));

      expect(screen.getByText('75 minutes')).toBeInTheDocument();
      expect(screen.getAllByText(/Currently:/)).toHaveLength(2);
    });

    it('should show Finalize Attendance as a primary action when the event is over', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        start_datetime: '2025-04-15T18:00:00Z',
        end_datetime: '2025-04-15T20:00:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      const finalizeButton = await screen.findByRole('button', { name: 'Finalize Attendance' });
      expect(finalizeButton).toBeVisible();

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /more/i }));
      expect(screen.getAllByRole('button', { name: /finalize attendance/i })).toHaveLength(1);
    });

    it('should finalize attendance once the close is confirmed', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        start_datetime: '2025-04-15T18:00:00Z',
        end_datetime: '2025-04-15T20:00:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.finalizeAttendance).mockResolvedValue({ updated_count: 2 });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'Finalize Attendance' }));
      await user.click(await screen.findByRole('button', { name: /finalize and close/i }));

      await waitFor(() => {
        expect(eventService.finalizeAttendance).toHaveBeenCalledWith('evt-1');
      });
    });

    it('should not finalize when the close is declined', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        start_datetime: '2025-04-15T18:00:00Z',
        end_datetime: '2025-04-15T20:00:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'Finalize Attendance' }));
      await user.click(await screen.findByRole('button', { name: /keep it open/i }));

      await waitFor(() => {
        expect(eventService.finalizeAttendance).not.toHaveBeenCalled();
      });
    });

    describe('once attendance is finalized', () => {
      const finalizedEvent: Event = {
        ...mockEvent,
        start_datetime: '2025-04-15T18:00:00Z',
        end_datetime: '2025-04-15T20:00:00Z',
        attendance_finalized_at: '2025-04-15T20:30:00Z',
        attendance_finalized_by: 'chief-1',
        attendance_finalized_by_name: 'Pat Ramirez',
      };

      const renderFinalized = () => {
        vi.mocked(eventService.getEvent).mockResolvedValue(finalizedEvent);
        vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
        vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
        renderWithRouter(<EventDetailPage />);
      };

      it('says who closed it and when', async () => {
        renderFinalized();

        expect(await screen.findByText('Attendance finalized')).toBeVisible();
        expect(screen.getByText(/Closed by Pat Ramirez/)).toBeVisible();
      });

      it('drops the actions the API now refuses', async () => {
        renderFinalized();
        await screen.findByText('Attendance finalized');

        // Every one of these is a 409 on a closed event; an enabled button
        // that always fails is worse than an absent one.
        expect(screen.queryByRole('button', { name: 'Finalize Attendance' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^check in$/i })).not.toBeInTheDocument();
        // Edit stays: the API still accepts descriptive edits on a closed
        // event and refuses only the attendance-sensitive fields, so removing
        // the entry point would force a reopen just to fix a typo.
        expect(screen.getByRole('link', { name: /^edit$/i })).toBeVisible();
        expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /edit times/i })).not.toBeInTheDocument();
      });

      it('keeps the roster readable and exportable', async () => {
        renderFinalized();
        await screen.findByText('Attendance finalized');
        await openTab(/^Attendance/);

        expect(screen.getByText('Jane Smith')).toBeVisible();
        expect(screen.getByRole('button', { name: /export csv/i })).toBeVisible();
        expect(screen.getByRole('button', { name: /print roster/i })).toBeVisible();
      });

      it('hides delete and cancel from the More menu', async () => {
        renderFinalized();
        await screen.findByText('Attendance finalized');

        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: /more/i }));

        expect(screen.queryByRole('button', { name: /delete event/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /cancel event/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /record times/i })).not.toBeInTheDocument();
        // Harmless ones stay.
        expect(screen.getByRole('button', { name: /duplicate event/i })).toBeVisible();
      });

      it('offers no way back without the reopen permission', async () => {
        // events.manage alone is not enough — that is the grant that closed it.
        mockCheckPermission.mockImplementation((perm: string) => perm === 'events.manage');
        renderFinalized();
        await screen.findByText('Attendance finalized');

        expect(screen.queryByRole('button', { name: /reopen attendance/i })).not.toBeInTheDocument();
      });

      it('offers Reopen Attendance to a leader who holds the grant', async () => {
        mockCheckPermission.mockImplementation(
          (perm: string) => perm === 'events.manage' || perm === 'events.reopen_attendance'
        );
        renderFinalized();
        await screen.findByText('Attendance finalized');

        expect(screen.getByRole('button', { name: /reopen attendance/i })).toBeVisible();
      });

      it('offers it to a role holding only the reopen grant', async () => {
        // The permission is deliberately independent of events.manage, so the
        // control must not be nested inside the manager-only action group.
        mockCheckPermission.mockImplementation((perm: string) => perm === 'events.reopen_attendance');
        renderFinalized();
        await screen.findByText('Attendance finalized');

        expect(screen.getByRole('button', { name: /reopen attendance/i })).toBeVisible();
      });

      it('reopens with the reason the leader typed', async () => {
        mockCheckPermission.mockImplementation(
          (perm: string) => perm === 'events.manage' || perm === 'events.reopen_attendance'
        );
        vi.mocked(eventService.reopenAttendance).mockResolvedValue({
          ...finalizedEvent,
          attendance_finalized_at: null,
        });
        renderFinalized();
        await screen.findByText('Attendance finalized');

        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: /reopen attendance/i }));
        await user.type(await screen.findByLabelText(/reason/i), 'Two members were left off');
        await user.click(screen.getByRole('button', { name: /reopen for corrections/i }));

        await waitFor(() => {
          expect(eventService.reopenAttendance).toHaveBeenCalledWith('evt-1', 'Two members were left off');
        });
      });
    });

    it('should show Finalize Attendance when an event is ended early', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        actual_end_time: '2026-08-14T01:00:00Z',
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'Finalize Attendance' })).toBeVisible();
    });

    it('should display the response tally in the summary strip', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      const summary = await screen.findByRole('region', { name: 'Event summary' });
      await waitFor(() => expect(within(summary).getByText('20 going')).toBeInTheDocument());
      expect(within(summary).getByText('3 not going · 2 maybe')).toBeInTheDocument();
      expect(screen.queryByText('Statistics')).not.toBeInTheDocument();
    });

    it('should display RSVPs list', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('John Doe')).toBeInTheDocument();
        expect(screen.getByText('Jane Smith')).toBeInTheDocument();
      });
    });

    it('should show Check In button for unchecked members', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      await waitFor(() => {
        // John Doe is going but not checked in - should have Check In button
        expect(screen.getByRole('button', { name: 'Check in John Doe' })).toBeInTheDocument();
      });
    });

    it('should show Checked In badge for checked-in members', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        // Jane Smith is checked in
        const checkedInBadges = screen.getAllByText('Checked In');
        expect(checkedInBadges.length).toBeGreaterThan(0);
      });
    });

    it('should navigate to edit page when Edit is clicked', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: /edit/i })).toHaveAttribute('href', '/events/evt-1/edit');
    });
  });

  // The organizer pair runs their own event's attendance without holding
  // events.manage; the server says so in attendance_access.
  describe('Organizer attendance tools', () => {
    const ownRow: RSVP = {
      id: 'rsvp-own',
      event_id: 'evt-1',
      user_id: 'organizer-1',
      status: 'going',
      guest_count: 0,
      responded_at: '2026-03-10T10:00:00Z',
      updated_at: '2026-03-10T10:00:00Z',
      checked_in: false,
      user_name: 'Olive Organizer',
      user_email: null,
    };

    beforeEach(() => {
      mockCheckPermission.mockReturnValue(false);
      mockAuthState.user = { id: 'organizer-1', permissions: [] } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attendance_access: 'organizer',
        can_correct_attendance_times: true,
      });
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('shows the organizer the roster and a Check In button, but not the manager controls', async () => {
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      expect(await screen.findByText('John Doe')).toBeInTheDocument();
      expect(eventService.getEventRSVPs).toHaveBeenCalledWith('evt-1');
      expect(eventService.getEventAttendees).not.toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: /attendance \(2\)/i })).toBeInTheDocument();
      // The header button opens the check-in window; the roster's per-row
      // one names its member (EV2-62).
      expect(screen.getByRole('button', { name: /^check in$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Check in John Doe' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /more/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /finalize attendance/i })).not.toBeInTheDocument();
    });

    it('leaves the organizer no actions on their own row', async () => {
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([...mockRSVPs, ownRow]);

      renderWithRouter(<EventDetailPage />);

      const user = userEvent.setup();
      await openTab(/^Attendance/);
      expect(await screen.findByText('Olive Organizer')).toBeInTheDocument();
      // Three rows, two of them writable: the row menu is where a row's
      // actions live, and the organizer's own row has none to open.
      expect(screen.getAllByRole('button', { name: /^Actions for / })).toHaveLength(2);
      expect(screen.queryByRole('button', { name: 'Actions for Olive Organizer' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Actions for John Doe' }));
      expect(screen.getByRole('button', { name: 'Edit Times' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    });

    it('offers no Edit Times on a training event, where the organizer may not correct them', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        event_type: 'training',
        attendance_access: 'organizer',
        can_correct_attendance_times: false,
      });

      renderWithRouter(<EventDetailPage />);

      const user = userEvent.setup();
      await openTab(/^Attendance/);
      expect(await screen.findByText('John Doe')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Actions for John Doe' }));

      expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /edit times/i })).not.toBeInTheDocument();
    });

    it('does not ask for the roster for a member the server gives no access', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, attendance_access: null });

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(eventService.getEventRSVPs).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: /attendance \(/i })).not.toBeInTheDocument();
    });
  });

  // training.manage edits a Training event and closes and reopens its
  // attendance; the server says so in can_edit_event / can_reopen_attendance.
  describe('Training manager on a Training event', () => {
    const lastNightsDrill: Event = {
      ...mockEvent,
      event_type: 'training',
      start_datetime: '2026-04-15T18:00:00Z',
      end_datetime: '2026-04-15T20:00:00Z',
      attendance_access: 'training_manager',
      can_correct_attendance_times: true,
      can_edit_event: true,
      can_reopen_attendance: true,
    };

    beforeEach(() => {
      mockCheckPermission.mockImplementation((permission: string) => permission === 'training.manage');
      mockAuthState.user = { id: 'tm-1', permissions: ['training.manage'] } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('offers Edit, Finalize Attendance and Record Times, but not the More menu', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(lastNightsDrill);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: /^edit$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /finalize attendance/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /record times/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /more/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /send reminders/i })).not.toBeInTheDocument();
    });

    it('offers Reopen Attendance once it is finalized', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...lastNightsDrill,
        attendance_finalized_at: '2026-04-15T21:00:00Z',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: /reopen attendance/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /finalize attendance/i })).not.toBeInTheDocument();
    });

    it('offers none of it on an event the server does not give them', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...lastNightsDrill,
        event_type: 'business_meeting',
        attendance_access: null,
        can_edit_event: false,
        can_reopen_attendance: false,
      });

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /finalize attendance/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /record times/i })).not.toBeInTheDocument();
    });
  });

  describe('Cancel Event Modal', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
    });

    it('should open and submit cancel modal', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.cancelEvent).mockResolvedValue({} as unknown as Event);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      // Wait for page to load
      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open the More dropdown, then click Cancel Event
      await user.click(screen.getByRole('button', { name: /more/i }));
      const firstCancelButton = screen.getAllByRole('button', { name: /cancel event/i })[0] ?? document.body;
      await user.click(firstCancelButton);

      // Modal should be open
      await waitFor(() => {
        expect(screen.getByText("The event will be marked Cancelled. You can't undo this.")).toBeInTheDocument();
      });

      // Fill in reason
      const reasonInput = screen.getByPlaceholderText(/why is this event being cancelled/i);
      await user.type(reasonInput, 'The venue is no longer available for this date');

      // Submit via the modal's submit button (type="submit")
      const submitButtons = screen.getAllByRole('button', { name: /cancel event/i });
      const modalSubmitButton =
        submitButtons.find((btn) => btn.getAttribute('type') === 'submit') ??
        submitButtons[submitButtons.length - 1] ??
        document.body;
      await user.click(modalSubmitButton);

      await waitFor(() => {
        expect(eventService.cancelEvent).toHaveBeenCalledWith(
          'evt-1',
          expect.objectContaining({
            cancellation_reason: 'The venue is no longer available for this date',
            send_notifications: false,
          })
        );
      });
    });

    it('should include send_notifications when checkbox is checked', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.cancelEvent).mockResolvedValue({} as unknown as Event);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown, then cancel modal
      await user.click(screen.getByRole('button', { name: /more/i }));
      const firstCancelBtn = screen.getAllByRole('button', { name: /cancel event/i })[0] ?? document.body;
      await user.click(firstCancelBtn);

      // Check the notifications checkbox
      const notifyCheckbox = screen.getByLabelText(/notify members who rsvp'd going or maybe/i);
      await user.click(notifyCheckbox);

      // Fill in reason and submit
      const reasonInput = screen.getByPlaceholderText(/why is this event being cancelled/i);
      await user.type(reasonInput, 'Weather emergency - event postponed');

      const submitButtons2 = screen.getAllByRole('button', { name: /cancel event/i });
      const modalSubmitBtn =
        submitButtons2.find((btn) => btn.getAttribute('type') === 'submit') ??
        submitButtons2[submitButtons2.length - 1] ??
        document.body;
      await user.click(modalSubmitBtn);

      await waitFor(() => {
        expect(eventService.cancelEvent).toHaveBeenCalledWith(
          'evt-1',
          expect.objectContaining({
            send_notifications: true,
          })
        );
      });
    });
  });

  describe('Postpone Event Modal', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
    });

    it('reads the attendance again after a postponement clears the check-ins', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.postponeEvent).mockResolvedValue({} as unknown as Event);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      await user.click(screen.getByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: 'Postpone Event' }));
      fireEvent.change(screen.getByLabelText(/^New start \*$/), { target: { value: '2030-04-22' } });
      fireEvent.change(screen.getByLabelText(/^New end \*$/), { target: { value: '2030-04-22' } });
      await user.type(screen.getByPlaceholderText('Why is this event being postponed?'), 'Ladder truck out of service');

      const rsvpReads = vi.mocked(eventService.getEventRSVPs).mock.calls.length;
      const statReads = vi.mocked(eventService.getEventStats).mock.calls.length;
      const dialog = screen.getByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Postpone Event' }));

      await waitFor(() => expect(eventService.postponeEvent).toHaveBeenCalled());
      // The server clears every check-in; the roster and the summary must
      // stop showing them, not only the event's new time.
      await waitFor(() => {
        expect(vi.mocked(eventService.getEventRSVPs).mock.calls.length).toBeGreaterThan(rsvpReads);
        expect(vi.mocked(eventService.getEventStats).mock.calls.length).toBeGreaterThan(statReads);
      });
    });
  });

  describe('Delete Event Modal', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
    });

    it('should open delete confirmation modal', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown then click Delete Event
      await user.click(screen.getByRole('button', { name: /more/i }));
      const deleteButton = screen.getByRole('button', { name: /delete event/i });
      await user.click(deleteButton);

      await waitFor(() => {
        expect(screen.getByText('Delete Event')).toBeInTheDocument();
        expect(
          screen.getByText(/permanently delete .*its rsvps and attendance records are deleted too/i)
        ).toBeInTheDocument();
      });
    });

    it('warns that the files in Attachments go with the event', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      await user.click(screen.getByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: /delete event/i }));

      expect(
        await screen.findByText(/files in its attachments are deleted with it\. download any you need to keep first/i)
      ).toBeInTheDocument();
    });

    it('should delete event and navigate away', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.deleteEvent).mockResolvedValue(undefined);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown then Delete Event
      await user.click(screen.getByRole('button', { name: /more/i }));
      const deleteButton = screen.getByRole('button', { name: /delete event/i });
      await user.click(deleteButton);

      // Confirm delete
      await waitFor(async () => {
        const confirmButton = screen.getByRole('button', { name: /delete permanently/i });
        await user.click(confirmButton);
      });

      await waitFor(() => {
        expect(eventService.deleteEvent).toHaveBeenCalledWith('evt-1');
        expect(mockNavigate).toHaveBeenCalledWith('/events');
      });
    });

    describe('on an occurrence of a recurring series', () => {
      const occurrence: Event = { ...mockEvent, is_recurring: true, recurrence_parent_id: 'parent-1' };

      beforeEach(() => {
        vi.mocked(eventService.getEvent).mockReset();
        vi.mocked(eventService.getEvent).mockResolvedValue(occurrence);
        vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
        vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
        vi.mocked(eventService.deleteEventSeries).mockReset();
        vi.mocked(eventService.deleteEventSeries).mockResolvedValue(undefined);
        vi.mocked(eventService.deleteEvent).mockReset();
        vi.mocked(eventService.deleteEvent).mockResolvedValue(undefined);
      });

      const openDeleteDialog = async (user: ReturnType<typeof userEvent.setup>) => {
        renderWithRouter(<EventDetailPage />);
        await waitFor(() => {
          expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
        });
        await user.click(screen.getByRole('button', { name: /more/i }));
        await user.click(screen.getByRole('button', { name: /delete event/i }));
        await screen.findByRole('radio', { name: /delete only this event/i });
      };

      it('offers this and future occurrences between this one and the whole series', async () => {
        const user = userEvent.setup();
        await openDeleteDialog(user);

        const radios = within(screen.getByRole('dialog', { name: 'Delete Event' })).getAllByRole('radio');
        expect(radios).toHaveLength(3);
        expect(radios[0]).toHaveAccessibleName('Delete only this event');
        expect(radios[1]).toHaveAccessibleName('Delete this and future events in this series (keep earlier events)');
        expect(radios[2]).toHaveAccessibleName('Delete all events in this series');
      });

      it('deletes from this occurrence on, naming it as the cutoff', async () => {
        const user = userEvent.setup();
        await openDeleteDialog(user);

        await user.click(screen.getByRole('radio', { name: /this and future events/i }));
        await user.click(screen.getByRole('button', { name: /delete this and future/i }));

        await waitFor(() => {
          expect(eventService.deleteEventSeries).toHaveBeenCalledWith('parent-1', false, 'evt-1');
          expect(mockNavigate).toHaveBeenCalledWith('/events');
        });
        expect(eventService.deleteEvent).not.toHaveBeenCalled();
      });

      it('still deletes the whole series without a cutoff', async () => {
        const user = userEvent.setup();
        await openDeleteDialog(user);

        await user.click(screen.getByRole('radio', { name: /delete all events in this series/i }));
        await user.click(screen.getByRole('button', { name: /delete entire series/i }));

        await waitFor(() => {
          expect(eventService.deleteEventSeries).toHaveBeenCalledWith('parent-1');
        });
      });
    });

    it('should close delete modal on Keep Event', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown then Delete Event
      await user.click(screen.getByRole('button', { name: /more/i }));
      const deleteButton = screen.getByRole('button', { name: /delete event/i });
      await user.click(deleteButton);

      // Click Keep Event
      await waitFor(async () => {
        const keepButton = screen.getByRole('button', { name: /keep event/i });
        await user.click(keepButton);
      });

      await waitFor(() => {
        expect(screen.queryByText('Delete Event')).not.toBeInTheDocument();
      });
    });
  });

  describe('Duplicate Event', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
    });

    it('should duplicate event and navigate to edit page', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.duplicateEvent).mockResolvedValue({
        ...mockEvent,
        id: 'evt-copy-1',
        title: 'Copy of Monthly Business Meeting',
      });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown then click Duplicate
      await user.click(screen.getByRole('button', { name: /more/i }));
      const duplicateButton = screen.getByRole('button', { name: /duplicate event/i });
      await user.click(duplicateButton);

      await waitFor(() => {
        expect(eventService.duplicateEvent).toHaveBeenCalledWith('evt-1');
        expect(mockNavigate).toHaveBeenCalledWith('/events/evt-copy-1/edit');
      });
    });

    it('should show error toast when duplication fails', async () => {
      const toastModule = await import('react-hot-toast');

      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.duplicateEvent).mockRejectedValue(makeApiError('Event not found', 404));

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown then click Duplicate
      await user.click(screen.getByRole('button', { name: /more/i }));
      const duplicateButton = screen.getByRole('button', { name: /duplicate event/i });
      await user.click(duplicateButton);

      await waitFor(() => {
        expect(toastModule.default.error).toHaveBeenCalledWith('Event not found');
      });
    });

    it('should not show duplicate button for non-managers', async () => {
      mockCheckPermission.mockReturnValue(false);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = null;

      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      expect(screen.queryByRole('button', { name: /duplicate/i })).not.toBeInTheDocument();
    });
  });

  // Owner decision 2026-11-20: a Training template carries the session's
  // training details, so Save as Template on a Training event saves them.
  describe('Save as Template on a Training event', () => {
    const { trainingSessionService } = apiModule;
    const training: Event = { ...mockEvent, title: 'Pump Drill', event_type: 'training' };
    const session = {
      id: 'sess-1',
      organization_id: 'org-1',
      event_id: 'evt-1',
      course_id: 'course-pump',
      course_name: 'Pump Operations',
      training_type: 'skills_practice',
      credit_hours: 3,
      instructor: 'Owen Kittredge',
      instructor_id: 'm-owen',
      issues_certification: true,
      certification_number_prefix: 'PUMP-',
      issuing_agency: 'State Academy',
      expiration_months: 24,
      // Carried since the owner decision of 2026-11-23.
      category_id: 'cat-1',
      program_id: 'prog-1',
      requirement_id: 'req-1',
      attendance_requirement_ids: ['att-1'],
      counts_toward_certification: true,
      auto_create_records: true,
      require_completion_confirmation: true,
      approval_deadline_days: 7,
      is_finalized: false,
      created_at: '',
      updated_at: '',
    };
    const expected = {
      course_mode: 'library',
      course_id: 'course-pump',
      course_name: null,
      course_code: null,
      training_type: 'skills_practice',
      credit_hours: 3,
      credit_hours_source: 'manual',
      instructor_id: 'm-owen',
      instructor: 'Owen Kittredge',
      issues_certification: true,
      certification_number_prefix: 'PUMP-',
      issuing_agency: 'State Academy',
      expiration_months: 24,
      category_id: 'cat-1',
      program_id: 'prog-1',
      phase_id: null,
      requirement_id: 'req-1',
      attendance_requirement_ids: ['att-1'],
      counts_toward_certification: true,
      auto_create_records: true,
      require_completion_confirmation: true,
      approval_deadline_days: 7,
    };

    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(training);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.createTemplate).mockReset();
      vi.mocked(eventService.createTemplate).mockResolvedValue({ id: 'tpl-new' } as never);
      vi.mocked(trainingSessionService.getSessionByEvent).mockReset();
      vi.mocked(trainingSessionService.getSessionByEvent).mockResolvedValue(null);
    });

    const saveAsTemplate = async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Pump Drill'));
      await user.click(screen.getByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: 'Save as Template' }));
      await user.click(await screen.findByRole('button', { name: 'Save Template' }));
    };

    it("saves the training details the card reported, in the owner's list", async () => {
      mockReportedSession = session;
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(vi.mocked(eventService.createTemplate).mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({ event_type: 'training', training_details: expected })
      );
      expect(trainingSessionService.getSessionByEvent).not.toHaveBeenCalled();
    });

    it('does not mount the linkage card or request training details when Training is disabled', async () => {
      mockModules.on = false;
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(mockCardProps).not.toHaveBeenCalled();
      expect(trainingSessionService.getSessionByEvent).not.toHaveBeenCalled();
    });

    it('still reads the session while module settings are loading', async () => {
      mockModules.loading = true;
      vi.mocked(trainingSessionService.getSessionByEvent).mockResolvedValue(session);
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(trainingSessionService.getSessionByEvent).toHaveBeenCalledWith('evt-1');
      expect(vi.mocked(eventService.createTemplate).mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({ training_details: expected })
      );
    });

    it('reads the session itself when the card has not reported one', async () => {
      vi.mocked(trainingSessionService.getSessionByEvent).mockResolvedValue(session);
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(trainingSessionService.getSessionByEvent).toHaveBeenCalledWith('evt-1');
      expect(vi.mocked(eventService.createTemplate).mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({ training_details: expected })
      );
    });

    it("carries a restricted meeting's positions, attendance mode and link, never its members", async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...training,
        is_restricted: true,
        attendance_mode: 'virtual',
        virtual_meeting_url: 'https://meet.example.org/board',
        audience_position_ids: ['pos-trustee'],
        audience_added_member_ids: ['member-guest'],
        audience_removed_member_ids: ['member-recused'],
      });
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      const saved = vi.mocked(eventService.createTemplate).mock.calls[0]?.[0];
      expect(saved).toEqual(
        expect.objectContaining({
          is_restricted: true,
          audience_position_ids: ['pos-trustee'],
          attendance_mode: 'virtual',
          virtual_meeting_url: 'https://meet.example.org/board',
        })
      );
      expect(saved).not.toHaveProperty('audience_added_member_ids');
      expect(saved).not.toHaveProperty('audience_removed_member_ids');
    });

    it('saves no training details for a Training event without a session', async () => {
      await saveAsTemplate();

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(vi.mocked(eventService.createTemplate).mock.calls[0]?.[0]).not.toHaveProperty('training_details');
    });

    it('says so, and saves nothing, when the session cannot be read', async () => {
      const toastModule = await import('react-hot-toast');
      vi.mocked(trainingSessionService.getSessionByEvent).mockRejectedValue(new Error('offline'));
      await saveAsTemplate();

      await waitFor(() =>
        expect(toastModule.default.error).toHaveBeenCalledWith(
          "Could not read this event's training details, so the template was not saved. Try again."
        )
      );
      expect(eventService.createTemplate).not.toHaveBeenCalled();
      expect(toastModule.default.success).not.toHaveBeenCalledWith('Template saved');
    });
  });

  // Owner request 2026-12-11: an outreach template carries the event's signup
  // sheet, and every template the event's own length.
  describe('Save as Template on an outreach event', () => {
    const { eventRequestService } = apiModule;
    // mockEvent runs 18:00 to 20:00.
    const openHouse: Event = {
      ...mockEvent,
      title: 'Open House',
      event_type: 'public_education',
      can_staff_event: true,
    };
    const vocabulary = {
      roles: [
        { value: 'tour_guide', label: 'Tour Guide' },
        { value: 'greeter', label: 'Greeter' },
      ],
      staffableEventTypes: ['public_education'],
    };
    const sheet = {
      shift_id: 'shift-1',
      roles: [
        { role: 'tour_guide', total: 2, filled: 1, essential: true },
        { role: 'greeter', total: 1, filled: 0, essential: false },
        // Somebody holds a seat the sheet no longer asks for.
        { role: 'cook', total: 0, filled: 1, essential: true },
      ],
    };

    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(openHouse);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.createTemplate).mockReset();
      vi.mocked(eventService.createTemplate).mockResolvedValue({ id: 'tpl-new' } as never);
      vi.mocked(eventService.getStaffing).mockReset();
      vi.mocked(eventService.getStaffing).mockResolvedValue(sheet as never);
      vi.mocked(eventRequestService.getStaffingVocabulary).mockReset();
      vi.mocked(eventRequestService.getStaffingVocabulary).mockResolvedValue(vocabulary);
    });

    const saveAsTemplate = async (title: string) => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title));
      await user.click(screen.getByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: 'Save as Template' }));
      await user.click(await screen.findByRole('button', { name: 'Save Template' }));
    };
    const savedTemplate = () => vi.mocked(eventService.createTemplate).mock.calls[0]?.[0];

    it('saves the roles the sheet asks for, at the size it asks for', async () => {
      await saveAsTemplate('Open House');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(eventService.getStaffing).toHaveBeenCalledWith('evt-1');
      expect(savedTemplate()).toEqual(
        expect.objectContaining({
          event_type: 'public_education',
          staffing_roles: [
            { role: 'tour_guide', count: 2, essential: true },
            { role: 'greeter', count: 1, essential: false },
          ],
        })
      );
    });

    it('saves the roles an event is still waiting to open', async () => {
      vi.mocked(eventService.getStaffing).mockResolvedValue({
        shift_id: null,
        roles: [],
        planned_roles: [{ role: 'greeter', count: 3, essential: true }],
      } as never);
      await saveAsTemplate('Open House');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(savedTemplate()).toEqual(
        expect.objectContaining({ staffing_roles: [{ role: 'greeter', count: 3, essential: true }] })
      );
    });

    it("saves the event's volunteer setup time, and none for an event without one", async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...openHouse, volunteer_setup_minutes: 45 });
      await saveAsTemplate('Open House');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(savedTemplate()).toEqual(expect.objectContaining({ default_volunteer_setup_minutes: 45 }));
    });

    it('saves no roles for an outreach event without a sheet', async () => {
      vi.mocked(eventService.getStaffing).mockResolvedValue({ shift_id: null, roles: [] } as never);
      await saveAsTemplate('Open House');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(savedTemplate()).not.toHaveProperty('staffing_roles');
      expect(savedTemplate()).not.toHaveProperty('default_volunteer_setup_minutes');
    });

    it('says so, and saves nothing, when the sheet cannot be read', async () => {
      const toastModule = await import('react-hot-toast');
      vi.mocked(eventService.getStaffing).mockRejectedValue(new Error('offline'));
      await saveAsTemplate('Open House');

      await waitFor(() =>
        expect(toastModule.default.error).toHaveBeenCalledWith(
          "Could not read this event's volunteer signup sheet, so the template was not saved. Try again."
        )
      );
      expect(eventService.createTemplate).not.toHaveBeenCalled();
    });

    it("saves the event's own length, and reads no sheet for an event that cannot have one", async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      await saveAsTemplate('Monthly Business Meeting');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(savedTemplate()).toEqual(expect.objectContaining({ default_duration_minutes: 120 }));
      expect(savedTemplate()).not.toHaveProperty('staffing_roles');
      expect(eventService.getStaffing).not.toHaveBeenCalled();
    });

    it("saves the event's category, member types, answers and guest sign-in", async () => {
      const settings = {
        custom_category: 'open_house',
        is_mandatory: true,
        mandatory_membership_types: ['senior'],
        allowed_rsvp_statuses: ['going' as const, 'maybe' as const],
        allow_guest_check_in: true,
        guest_check_in_creates_prospect: true,
      };
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...openHouse, ...settings });
      await saveAsTemplate('Open House');

      await waitFor(() => expect(eventService.createTemplate).toHaveBeenCalledTimes(1));
      expect(savedTemplate()).toEqual(expect.objectContaining(settings));
    });

    it('says what a template does not keep, and only that', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Open House'));
      await user.click(screen.getByRole('button', { name: /more/i }));
      await user.click(screen.getByRole('button', { name: 'Save as Template' }));

      expect(
        await screen.findByText(
          'Not kept in a template: the date, the RSVP deadline, the organizers, members invited or left out by name, and attached files. Set those on each event you create from it.'
        )
      ).toBeInTheDocument();
    });
  });

  describe('Event summary strip', () => {
    it('should show RSVP required info', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      const summary = await screen.findByRole('region', { name: 'Event summary' });
      expect(within(summary).getByText('RSVP Required')).toBeInTheDocument();
      expect(within(summary).getByText('Capacity')).toBeInTheDocument();
      expect(within(summary).getByText('0 / 50 spots filled')).toBeInTheDocument();
    });

    it('should show guests allowed info', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText('Guests Allowed')).toBeInTheDocument();
      });
    });

    it('should not show RSVP info when not required', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        requires_rsvp: false,
        allow_guests: false,
      });

      renderWithRouter(<EventDetailPage />);

      const summary = await screen.findByRole('region', { name: 'Event summary' });
      expect(within(summary).getByText('Capacity')).toBeInTheDocument();
      expect(within(summary).queryByText('RSVP Required')).not.toBeInTheDocument();
      expect(within(summary).queryByText('Guests Allowed')).not.toBeInTheDocument();
    });
  });

  describe('Non-Manager View', () => {
    it('should not show management buttons for non-managers', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /duplicate/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /check in members/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cancel event/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
    });
  });

  describe('Accessibility', () => {
    it('should have accessible error alerts', async () => {
      vi.mocked(eventService.getEvent).mockRejectedValue(makeApiError('Event not found', 404));

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeInTheDocument();
      });
    });

    it('should have accessible modal dialogs', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;

      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });

      // Open More dropdown, then cancel modal
      await user.click(screen.getByRole('button', { name: /more/i }));
      const firstCancelButton = screen.getAllByRole('button', { name: /cancel event/i })[0] ?? document.body;
      await user.click(firstCancelButton);

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
    });
  });

  describe('Custom Fields', () => {
    // `custom_fields` is shared between what a coordinator typed and what the
    // scheduled tasks write to remember what they have already sent. The
    // Event Details list dumped the whole column, so members opening an event
    // were shown "Validation Notification Sent: true" beside the description.
    const withCustomFields = (custom: Record<string, unknown>) => ({
      ...mockEvent,
      custom_fields: custom,
    });

    beforeEach(() => {
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('shows a field the coordinator entered', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withCustomFields({ dress_code: 'Class B uniform' }) as unknown as Event
      );

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Dress Code')).toBeInTheDocument();
      expect(screen.getByText('Class B uniform')).toBeInTheDocument();
    });

    it('shows training details when only training fields are present', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...withCustomFields({ course_name: 'Fire Behavior', credit_hours: 4, instructor: 'Alex Rivera' }),
        event_type: 'training',
      } as unknown as Event);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Training Session Details')).toBeInTheDocument();
      expect(screen.getByText('Fire Behavior')).toBeInTheDocument();
      expect(screen.getByText('4 hours')).toBeInTheDocument();
      expect(screen.getByText('Alex Rivera')).toBeInTheDocument();
    });

    it.each([
      ['validation_notification_sent', true],
      ['series_end_reminder_sent', true],
      ['reminders_sent', [24]],
    ])('hides the scheduler bookkeeping key %s', async (key, value) => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withCustomFields({ [key]: value, dress_code: 'Class B uniform' }) as unknown as Event
      );

      renderWithRouter(<EventDetailPage />);

      // The visible field proves the block rendered at all.
      expect(await screen.findByText('Dress Code')).toBeInTheDocument();
      const label = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    });

    describe('once the card reports a training session', () => {
      const trainingEvent = (custom: Record<string, unknown>) =>
        ({ ...withCustomFields(custom), event_type: 'training' }) as unknown as Event;

      // The ids still list a link to a deactivated requirement (the editor
      // removes it), so the badge follows the server's answer, not their count.
      it('drops the attendance badge when every link is to an inactive requirement', async () => {
        mockReportedSession = {
          id: 'sess-1',
          require_completion_confirmation: false,
          attendance_requirement_ids: ['retired'],
          counts_toward_attendance: false,
        };
        vi.mocked(eventService.getEvent).mockResolvedValue({
          ...trainingEvent({ dress_code: 'Class B uniform' }),
          counts_toward_attendance: true,
        });

        renderWithRouter(<EventDetailPage />);

        expect(await screen.findByText('Class B uniform')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByText('Counts toward attendance')).not.toBeInTheDocument());
      });

      it('shows the attendance badge once the session reports it counts', async () => {
        mockReportedSession = {
          id: 'sess-1',
          require_completion_confirmation: false,
          attendance_requirement_ids: ['active'],
          counts_toward_attendance: true,
        };
        vi.mocked(eventService.getEvent).mockResolvedValue({
          ...trainingEvent({ dress_code: 'Class B uniform' }),
          counts_toward_attendance: false,
        });

        renderWithRouter(<EventDetailPage />);

        expect(await screen.findByText('Counts toward attendance')).toBeInTheDocument();
      });

      // The card now reports the instructor, certification and record
      // settings from the session as well, and the training form edits them
      // there, so the copies the event was created with would contradict it.
      it("leaves the session's fields to the card, which shows them live", async () => {
        mockReportedSession = { id: 'sess-1', require_completion_confirmation: false };
        vi.mocked(eventService.getEvent).mockResolvedValue(
          trainingEvent({
            course_name: 'Fire Behavior',
            course_code: 'FB-1',
            credit_hours: 4,
            training_type: 'skills_practice',
            instructor: 'Alex Rivera',
            issuing_agency: 'State Fire Training',
            expiration_months: 24,
            issues_certification: true,
            auto_create_records: true,
            dress_code: 'Class B uniform',
          })
        );

        renderWithRouter(<EventDetailPage />);

        // A field the coordinator typed is still listed.
        expect(await screen.findByText('Class B uniform')).toBeInTheDocument();
        // Drawn until the card's fetch settles and reports the session.
        await waitFor(() => expect(screen.queryByText('Fire Behavior')).not.toBeInTheDocument());
        expect(screen.queryByText('FB-1')).not.toBeInTheDocument();
        expect(screen.queryByText('4 hours')).not.toBeInTheDocument();
        expect(screen.queryByText('Training Type')).not.toBeInTheDocument();
        expect(screen.queryByText('Alex Rivera')).not.toBeInTheDocument();
        expect(screen.queryByText('State Fire Training')).not.toBeInTheDocument();
        expect(screen.queryByText('24 months')).not.toBeInTheDocument();
        expect(screen.queryByText(/issues a certification upon completion/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Credited to members' training records/)).not.toBeInTheDocument();
      });

      it('draws no card when those were the only training fields', async () => {
        mockReportedSession = { id: 'sess-1', require_completion_confirmation: false };
        vi.mocked(eventService.getEvent).mockResolvedValue(
          trainingEvent({ course_name: 'Fire Behavior', credit_hours: 4 })
        );

        renderWithRouter(<EventDetailPage />);

        await waitFor(() => expect(mockCardProps).toHaveBeenCalled());
        await waitFor(() => expect(screen.queryByText('Training Session Details')).not.toBeInTheDocument());
        expect(screen.queryByText('Fire Behavior')).not.toBeInTheDocument();
      });

      // With no session the event's own copies are all there is to show.
      it('says credit is written at finalize when there is no session to say so', async () => {
        vi.mocked(eventService.getEvent).mockResolvedValue(trainingEvent({ auto_create_records: true }));

        renderWithRouter(<EventDetailPage />);

        expect(
          await screen.findByText("Credited to members' training records when attendance is finalized")
        ).toBeInTheDocument();
      });
    });

    it('draws no card at all when only bookkeeping keys are present', async () => {
      // Otherwise every event the scheduler has touched carries an empty
      // purple "Training Session Details" box.
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withCustomFields({ validation_notification_sent: true }) as unknown as Event
      );

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      expect(screen.queryByText('Training Session Details')).not.toBeInTheDocument();
    });
  });

  describe('Training events', () => {
    // Pitfall #28: this block states every mock it depends on.
    const pastTraining: Event = {
      ...mockEvent,
      title: 'Hose drill',
      event_type: 'training',
      start_datetime: '2025-04-15T18:00:00Z',
      end_datetime: '2025-04-15T20:00:00Z',
    };

    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(pastTraining);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.finalizeAttendance).mockReset();
      vi.mocked(eventService.endEvent).mockReset();
      vi.mocked(eventService.recordActualTimes).mockReset();
    });

    const finalizeWith = async (result: Awaited<ReturnType<typeof eventService.finalizeAttendance>>) => {
      vi.mocked(eventService.finalizeAttendance).mockResolvedValue(result);
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'Finalize Attendance' }));
      await user.click(await screen.findByRole('button', { name: /finalize and close/i }));
      await waitFor(() => expect(eventService.finalizeAttendance).toHaveBeenCalledWith('evt-1'));
    };

    it('gives the card what it needs to describe the event', async () => {
      mockCheckPermission.mockImplementation((perm: string) => perm === 'training.manage');
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...pastTraining,
        attendance_finalized_at: '2025-04-15T20:30:00Z',
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() =>
        expect(mockCardProps).toHaveBeenLastCalledWith(
          expect.objectContaining({
            eventId: 'evt-1',
            eventTitle: 'Hose drill',
            canManage: false,
            canApprove: true,
            attendanceFinalized: true,
            refreshKey: 0,
          })
        )
      );
    });

    it('states how finalizing credits a Training event before it does so', async () => {
      mockReportedSession = { id: 'sess-1', require_completion_confirmation: true };
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'Finalize Attendance' }));

      expect(
        await screen.findByText(/writes a training record for each checked-in member with time to credit/)
      ).toBeInTheDocument();
      expect(screen.getByText(/comes from Edit Times first, then a real check-out or End Event/)).toBeInTheDocument();
      expect(
        screen.getByText('Members with no credited time get no training record, so set their times first.')
      ).toBeInTheDocument();
      expect(screen.getByText(/Credit waits for a training officer's approval/)).toBeInTheDocument();
      expect(screen.getByText('Earlier admin-hours entries for this event are removed.')).toBeInTheDocument();
    });

    it('does not mention an approval the session does not need', async () => {
      mockReportedSession = { id: 'sess-1', require_completion_confirmation: false };
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'Finalize Attendance' }));

      expect(
        await screen.findByText(/writes a training record for each checked-in member with time to credit/)
      ).toBeInTheDocument();
      expect(screen.queryByText(/Credit waits for a training officer's approval/)).not.toBeInTheDocument();
    });

    it('reports the records completed and the admin-hours entries removed', async () => {
      await finalizeWith({
        updated_count: 3,
        training_credit: true,
        training_records_completed: 3,
        training_approval_pending: false,
        training_attendees_uncredited: 0,
        training_uncredited_names: [],
        admin_hours_entries_removed: 2,
      });

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'Attendance finalized. 3 training records completed. 2 admin-hours entries removed'
        )
      );
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('reports credit waiting on a training officer', async () => {
      await finalizeWith({
        updated_count: 4,
        training_credit: true,
        training_records_completed: 0,
        training_approval_pending: true,
        training_attendees_pending: 4,
      });

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'Attendance finalized. Waiting for training officer approval (4 members)'
        )
      );
    });

    it('names the members who got no record, as an error', async () => {
      await finalizeWith({
        updated_count: 3,
        training_credit: true,
        training_records_completed: 1,
        training_attendees_uncredited: 2,
        training_uncredited_names: ['Sam Lee', 'Ana Ortiz'],
      });

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'No time to credit for: Sam Lee, Ana Ortiz — reopen attendance, set their times with Edit Times, then finalize again'
        )
      );
      expect(toast.success).toHaveBeenCalledWith('Attendance finalized. 1 training record completed');
    });

    it('counts the rest rather than naming a long list', async () => {
      const names = ['A One', 'B Two', 'C Three', 'D Four', 'E Five', 'F Six', 'G Seven'];
      await finalizeWith({
        updated_count: 7,
        training_credit: true,
        training_attendees_uncredited: 7,
        training_uncredited_names: names,
      });

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'No time to credit for: A One, B Two, C Three, D Four, E Five and 2 more — reopen attendance, set their times with Edit Times, then finalize again'
        )
      );
    });

    it('keeps the member count for an event that credits no training', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...pastTraining, event_type: 'business_meeting' });
      await finalizeWith({ updated_count: 2, training_credit: false });

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Attendance finalized for 2 members'));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('has the card refetch after a finalize', async () => {
      await finalizeWith({ updated_count: 1, training_credit: true, training_records_completed: 1 });

      await waitFor(() => expect(mockCardProps).toHaveBeenLastCalledWith(expect.objectContaining({ refreshKey: 1 })));
    });

    describe('End Event', () => {
      const ongoingTraining: Event = { ...pastTraining, end_datetime: '2099-04-15T20:00:00Z' };

      const endWith = async (result: Awaited<ReturnType<typeof eventService.endEvent>>) => {
        vi.mocked(eventService.getEvent).mockResolvedValue(ongoingTraining);
        vi.mocked(eventService.endEvent).mockResolvedValue(result);
        const user = userEvent.setup();
        renderWithRouter(<EventDetailPage />);
        await user.click(await screen.findByRole('button', { name: 'End Event' }));
        await user.click(await screen.findByRole('button', { name: 'End Event Now' }));
        await waitFor(() => expect(eventService.endEvent).toHaveBeenCalledWith('evt-1'));
      };

      it('reports the training credit alongside the check-outs', async () => {
        await endWith({
          checked_out_count: 2,
          actual_end_time: '2026-09-29T20:00:00Z',
          training_credit: true,
          training_records_completed: 2,
          training_attendees_uncredited: 1,
          training_uncredited_names: ['Sam Lee'],
        });

        await waitFor(() =>
          expect(toast.success).toHaveBeenCalledWith(
            'Event ended — 2 members checked out. 2 training records completed'
          )
        );
        expect(toast.error).toHaveBeenCalledWith(
          'No time to credit for: Sam Lee — reopen attendance, set their times with Edit Times, then finalize again'
        );
        await waitFor(() => expect(mockCardProps).toHaveBeenLastCalledWith(expect.objectContaining({ refreshKey: 1 })));
      });

      it('keeps the plain wording when no training is credited', async () => {
        await endWith({ checked_out_count: 1, actual_end_time: '2026-09-29T20:00:00Z', training_credit: false });

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event ended — 1 member checked out'));
      });
    });

    describe('Record Times', () => {
      const saveTimes = async () => {
        const user = userEvent.setup();
        renderWithRouter(<EventDetailPage />);
        await user.click(await screen.findByRole('button', { name: /more/i }));
        await user.click(screen.getByRole('button', { name: /record times/i }));
        await user.click(screen.getByRole('button', { name: 'Save Times' }));
        await waitFor(() => expect(eventService.recordActualTimes).toHaveBeenCalled());
      };

      it('warns when an end time was saved but attendance stayed open', async () => {
        vi.mocked(eventService.recordActualTimes).mockResolvedValue({ ...pastTraining, attendance_finalized_at: null });

        await saveTimes();

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            'Times recorded, but attendance could not be finalized. Try Finalize Attendance.'
          )
        );
        await waitFor(() => expect(mockCardProps).toHaveBeenLastCalledWith(expect.objectContaining({ refreshKey: 1 })));
      });

      it('stays quiet when the end time finalized attendance', async () => {
        vi.mocked(eventService.recordActualTimes).mockResolvedValue({
          ...pastTraining,
          attendance_finalized_at: '2025-04-15T20:30:00Z',
        });

        await saveTimes();

        await waitFor(() => expect(eventService.getEvent).toHaveBeenCalledTimes(2));
        expect(toast.error).not.toHaveBeenCalled();
      });
    });

    describe('once attendance is finalized', () => {
      beforeEach(() => {
        vi.mocked(eventService.getEvent).mockResolvedValue({
          ...pastTraining,
          attendance_finalized_at: '2025-04-15T20:30:00Z',
          attendance_finalized_by_name: 'Pat Ramirez',
        });
      });

      it('describes the lock in training terms', async () => {
        renderWithRouter(<EventDetailPage />);

        expect(
          await screen.findByText(
            /training records are written from this attendance, and attendance can no longer be changed/
          )
        ).toBeInTheDocument();
        expect(screen.getByText(/Use Reopen Attendance to correct times or training details/)).toBeInTheDocument();
      });

      it('says what a reopen does to the training records and the approval', async () => {
        const user = userEvent.setup();
        renderWithRouter(<EventDetailPage />);

        await user.click(await screen.findByRole('button', { name: /reopen attendance/i }));

        expect(
          await screen.findByText(/updates the training records already written rather than adding to them/)
        ).toBeInTheDocument();
        expect(screen.getByText(/finalizing again issues a new one/)).toBeInTheDocument();
      });
    });
  });

  describe('Member-visible attendee list', () => {
    // Pitfall #28: vi.clearAllMocks() does not reset implementations, so this
    // block states every mock it depends on rather than inheriting whatever
    // the manager blocks above left configured.
    beforeEach(() => {
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, going_count: 2, can_view_attendees: true });
      vi.mocked(eventService.getEventAttendees).mockReset();
      vi.mocked(eventService.getEventAttendees).mockResolvedValue([
        { user_id: 'user-1', user_name: 'John Doe', status: 'going' },
        { user_id: 'user-2', user_name: 'Jane Smith', status: 'going' },
      ]);
      mockCheckPermission.mockReturnValue(false);
    });

    it('shows the going list to a member when the event shares it', async () => {
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('John Doe')).toBeInTheDocument();
      expect(screen.getByText('Jane Smith')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /who's going/i })).toBeInTheDocument();
    });

    it('does not ask for a roster the event does not share', async () => {
      // The server says whether the roster will answer this member. Asking
      // anyway took a 403, logged twice, on every visit.
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, going_count: 2, can_view_attendees: false });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      expect(screen.queryByRole('heading', { name: /who's going/i })).not.toBeInTheDocument();
      expect(eventService.getEventAttendees).not.toHaveBeenCalled();
    });

    it('never renders contact details even if the payload carries them', async () => {
      // The API allowlists three fields and the type allows three, but the
      // component is the last line of that defence: a widened payload must
      // still not put an email address on a member's screen.
      vi.mocked(eventService.getEventAttendees).mockResolvedValue([
        {
          user_id: 'user-1',
          user_name: 'John Doe',
          status: 'going',
          user_email: 'john@example.com',
          notes: 'Peanut allergy',
        } as never,
      ]);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('John Doe')).toBeInTheDocument();
      expect(screen.queryByText('john@example.com')).not.toBeInTheDocument();
      expect(screen.queryByText('Peanut allergy')).not.toBeInTheDocument();
    });

    it('hides the card when the roster genuinely fails to load', async () => {
      // getEventAttendees already turns 403/404 into an empty list, so a
      // rejection here is a real failure. Rendering an empty roster for one
      // would tell the member nobody is coming, which is a wrong answer rather
      // than a safe one.
      vi.mocked(eventService.getEventAttendees).mockRejectedValue(new Error('network'));

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      expect(screen.queryByRole('heading', { name: /who's going/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/nobody yet/i)).not.toBeInTheDocument();
    });

    it('refreshes the roster after the member responds', async () => {
      // fetchAttendees otherwise runs only on mount, so a member who joined
      // stayed absent from the list they were looking at until a reload.
      const user = userEvent.setup();
      vi.mocked(eventService.createOrUpdateRSVP).mockResolvedValue({ status: 'going' } as never);

      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: /rsvp now|^going$/i }));
      await user.click(await screen.findByRole('button', { name: /submit rsvp/i }));

      await waitFor(() => {
        expect(eventService.getEventAttendees).toHaveBeenCalledTimes(2);
      });
    });

    it('does not fetch the member roster for a manager', async () => {
      // Managers get EventRSVPSection, which is strictly richer. Two rosters
      // on one page reads as a bug.
      mockCheckPermission.mockReturnValue(true);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      expect(eventService.getEventAttendees).not.toHaveBeenCalled();
    });
  });

  describe('Optional RSVP and waitlist standing', () => {
    beforeEach(() => {
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventAttendees).mockReset();
      vi.mocked(eventService.getEventAttendees).mockResolvedValue([]);
      mockCheckPermission.mockReturnValue(false);
    });

    it('offers an RSVP on an event that does not require one', async () => {
      // requires_rsvp means a response is expected, not that responses are
      // accepted. Gating the button on it left members with nothing to do on
      // the majority of events.
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            requires_rsvp: false,
          },
          'rsvp_deadline'
        )
      );

      renderWithRouter(<EventDetailPage />);

      // "Going", the word the list card's button uses for the same action.
      expect(await screen.findByRole('button', { name: /^going$/i })).toBeInTheDocument();
    });

    it('still refuses an RSVP on a cancelled event', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        requires_rsvp: false,
        is_cancelled: true,
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monthly Business Meeting');
      });
      expect(screen.queryByRole('button', { name: /i'm coming|rsvp now/i })).not.toBeInTheDocument();
    });

    it('tells a waitlisted member exactly where they stand', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'waitlisted',
        user_waitlist_position: 2,
        waitlist_count: 5,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/#2 of 5 on the waitlist/i)).toBeInTheDocument();
    });

    it('tells a party too large for the event the truth, not a promise', async () => {
      // Promotion passes such a party over, so "you'll be moved up
      // automatically" is a promise the server will never keep. Arises when an
      // organizer lowers the cap below a party that had already queued.
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'waitlisted',
        user_waitlist_exceeds_capacity: true,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/larger than this event can hold/i)).toBeInTheDocument();
      expect(screen.queryByText(/automatically moved/i)).not.toBeInTheDocument();
    });

    it('tells a party waiting with guests the event no longer takes to drop them', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'waitlisted',
        user_waitlist_held_for_guests: true,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/Remove your guests from your response/)).toBeInTheDocument();
      expect(screen.queryByText(/automatically moved/i)).not.toBeInTheDocument();
    });

    it('lets that party drop its guests by saving Going again', async () => {
      const user = userEvent.setup();
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        allow_guests: false,
        user_rsvp_status: 'waitlisted',
        user_waitlist_held_for_guests: true,
        user_rsvp: { status: 'waitlisted', guest_count: 2, notes: null },
      });

      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: /update rsvp/i }));

      expect(await screen.findByText(/Saving this response removes your 2 guests/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /submit rsvp/i }));
      await waitFor(() => {
        expect(eventService.createOrUpdateRSVP).toHaveBeenCalledWith(
          mockEvent.id,
          expect.objectContaining({ status: 'going', guest_count: 0 })
        );
      });
    });

    it('falls back to the vaguer sentence when no position came back', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'waitlisted',
      });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => {
        expect(screen.getByText(/on the waitlist/i)).toBeInTheDocument();
      });
      expect(screen.queryByText(/#\d+ of/)).not.toBeInTheDocument();
    });

    it('opens the RSVP modal prefilled from the existing response', async () => {
      // Before this the form reset on every open, so "Update RSVP" came up
      // blank and submitting discarded the member's notes — and, once guests
      // consumed capacity, silently released the seats they were holding.
      const user = userEvent.setup();
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'going',
        user_rsvp: {
          status: 'going',
          guest_count: 2,
          notes: 'Bringing the projector',
        },
      });

      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: /update rsvp/i }));

      expect(await screen.findByDisplayValue('Bringing the projector')).toBeInTheDocument();
      expect(screen.getByLabelText(/number of guests/i)).toHaveValue(2);
    });

    it('opens a waitlisted member on Going rather than an unselectable status', async () => {
      // `waitlisted` is server-generated and absent from allowed_rsvp_statuses,
      // so seeding it left no radio selected and submitting was rejected as a
      // disallowed status. A waitlisted member is queued *for* going.
      const user = userEvent.setup();
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        user_rsvp_status: 'waitlisted',
        user_rsvp: { status: 'waitlisted', guest_count: 1, notes: null },
      });

      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: /update rsvp/i }));

      // Exact name: /going/i would also match "Not Going".
      const going = await screen.findByRole('radio', { name: 'Going' });
      expect(going).toBeChecked();
      expect(screen.getByLabelText(/number of guests/i)).toHaveValue(1);
    });
  });

  describe('the event organizer', () => {
    // The server names the pair and sets can_manage_organizers only for a
    // caller who may transfer the event; the page renders what it is told.
    const organizedEvent: Event = {
      ...mockEvent,
      created_by: 'organizer-1',
      created_by_name: 'Sam Ortiz',
      organizer_id: 'organizer-1',
      organizer_name: 'Sam Ortiz',
      alternate_organizer_id: 'alt-1',
      alternate_organizer_name: 'Ana Reyes',
      can_manage_organizers: true,
    };

    // mockReset, not the file-level vi.clearAllMocks: clearAllMocks drops
    // recorded calls but not implementations, and nested blocks in this file
    // install mockImplementation on mockCheckPermission. Without the reset,
    // whichever of these two ran second would inherit the other's answer and
    // pass for the wrong reason.
    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(false);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('names the organizer for a manager', async () => {
      mockCheckPermission.mockImplementation((p: string) => p === 'events.manage');
      vi.mocked(eventService.getEvent).mockResolvedValue(organizedEvent);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Organized by')).toBeInTheDocument();
      expect(screen.getByText('Sam Ortiz')).toBeInTheDocument();
      expect(screen.getByText('Alternate: Ana Reyes')).toBeInTheDocument();
    });

    it('shows nothing to a member who may not transfer it', async () => {
      // The server withholds the names and the flag from this caller.
      // Asserted with the names present anyway: the row follows the flag, so
      // a member is never told who organized it whichever layer withheld it.
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...organizedEvent, can_manage_organizers: false });

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1, name: mockEvent.title });
      expect(screen.queryByText('Organized by')).not.toBeInTheDocument();
      expect(screen.queryByText('Sam Ortiz')).not.toBeInTheDocument();
    });

    it('says plainly when no organizer is set, and offers to set one', async () => {
      // An event whose organizer was never recorded or has since been removed.
      // The row is the way to assign one, so it stays, saying so rather than
      // inventing a name.
      mockCheckPermission.mockImplementation((p: string) => p === 'events.manage');
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        organizer_id: null,
        organizer_name: null,
        can_manage_organizers: true,
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('No organizer set')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Transfer event' })).toBeInTheDocument();
    });

    it('opens the transfer dialog on the current pair', async () => {
      vi.mocked(userService.getUsers).mockReset();
      vi.mocked(userService.getUsers).mockResolvedValue([
        { id: 'organizer-1', first_name: 'Sam', last_name: 'Ortiz', username: 'sam', status: 'active' },
        { id: 'alt-1', first_name: 'Ana', last_name: 'Reyes', username: 'ana', status: 'active' },
      ] as unknown as Awaited<ReturnType<typeof userService.getUsers>>);
      vi.mocked(eventService.getEvent).mockResolvedValue(organizedEvent);
      const user = userEvent.setup();

      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'Transfer event' }));

      const dialog = await screen.findByRole('dialog', { name: 'Transfer Event' });
      await waitFor(() => expect(within(dialog).getByLabelText(/^organizer/i)).toHaveValue('organizer-1'));
      expect(within(dialog).getByLabelText(/^alternate/i)).toHaveValue('alt-1');
    });
  });

  describe('Event summary strip for a member', () => {
    // A member: no stats, so the strip carries only what the event itself says.
    beforeEach(() => {
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
    });

    it('is not drawn when the event has nothing for it to say', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            requires_rsvp: false,
            allow_guests: false,
          },
          'rsvp_deadline',
          'max_attendees'
        )
      );

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(screen.getByText('Event Details')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Event summary' })).not.toBeInTheDocument();
    });

    // The RSVP path waitlists past the cap whether or not a response is
    // required, so the capacity that explains a waitlist has to show too.
    it('shows capacity on a capped event that does not require an RSVP', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            requires_rsvp: false,
            max_attendees: 3,
            occupied_seats: 3,
            allow_guests: false,
          },
          'rsvp_deadline'
        )
      );

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('region', { name: 'Event summary' })).toBeInTheDocument();
      expect(screen.getByText('Capacity')).toBeInTheDocument();
      expect(screen.getByText('3 / 3 spots filled')).toBeInTheDocument();
      expect(screen.getByText('Event Full')).toBeInTheDocument();
      expect(screen.queryByText('RSVP Required')).not.toBeInTheDocument();
    });

    it('draws capacity once for someone who also sees the response tally', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      await screen.findByText('20 going');
      expect(screen.getAllByText('Capacity')).toHaveLength(1);
      expect(screen.getByText('RSVP Required')).toBeInTheDocument();
    });
  });

  describe('Calendar and check-in QR actions', () => {
    const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

    beforeEach(() => {
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      // The QR code is the display copy for whoever runs the event.
      mockCheckPermission.mockReturnValue(true);
    });

    // Every case opens More first, so an absence is asserted against the open
    // menu and not against one nobody opened.
    const openMore = async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
    };

    it('offers both under More on an upcoming event, and neither in the header', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, check_in_closes_at: mockEvent.end_datetime });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await screen.findByRole('button', { name: 'More' });
      expect(screen.queryByRole('button', { name: /Add to Calendar/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /View QR Code/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: /Add to Calendar/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /View QR Code/ })).toBeInTheDocument();
    });

    it('keeps Add to Calendar in the header for a member, who has no More menu', async () => {
      mockCheckPermission.mockReturnValue(false);
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, check_in_closes_at: mockEvent.end_datetime });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: /Add to Calendar/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    });

    it('offers neither once the event is over and check-in has closed', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            start_datetime: '2020-04-15T18:00:00Z',
            end_datetime: '2020-04-15T20:00:00Z',
            check_in_closes_at: '2020-04-15T20:00:00Z',
          },
          'rsvp_deadline'
        )
      );

      await openMore();

      expect(screen.queryByRole('button', { name: /Add to Calendar/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /View QR Code/ })).not.toBeInTheDocument();
    });

    // A "window" event keeps accepting check-ins after its scheduled end, so
    // the QR code outlives the calendar button until the backend's close.
    it('keeps the QR code while check-in is still open past the scheduled end', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            start_datetime: minutesFromNow(-120),
            end_datetime: minutesFromNow(-5),
            check_in_window_type: 'window',
            check_in_minutes_after: 15,
            check_in_closes_at: minutesFromNow(10),
          },
          'rsvp_deadline'
        )
      );

      await openMore();

      expect(screen.getByRole('button', { name: /View QR Code/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Add to Calendar/ })).not.toBeInTheDocument();
    });

    it('hides the QR code once attendance is finalized', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        check_in_closes_at: mockEvent.end_datetime,
        attendance_finalized_at: '2026-01-21T10:00:00Z',
      });

      await openMore();

      expect(screen.queryByRole('link', { name: /View QR Code/ })).not.toBeInTheDocument();
    });
  });

  describe('Optional cards that have nothing in them yet', () => {
    const anHourAgo = () => new Date(Date.now() - 60 * 60_000).toISOString();
    const inAnHour = () => new Date(Date.now() + 60 * 60_000).toISOString();

    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('folds empty attachments to one line and opens the upload on request', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, attachments: [] });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      const folded = await screen.findByRole('region', { name: 'Attachments' });
      expect(folded).toHaveTextContent('Attachments · None yet');
      expect(screen.queryByRole('heading', { name: 'Attachments' })).not.toBeInTheDocument();

      await user.click(within(folded).getByRole('button', { name: 'Attach file' }));
      expect(screen.getByRole('heading', { name: 'Attachments' })).toBeInTheDocument();
    });

    it('shows attachments in full when the event has one', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attachments: [
          {
            id: 'att-1',
            file_name: 'agenda.pdf',
            file_path: 'events/evt-1/agenda.pdf',
            file_size: 1024,
            file_type: 'application/pdf',
            uploaded_by: 'admin-1',
            uploaded_at: '2026-03-10T10:00:00Z',
          },
        ],
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('agenda.pdf')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Attach file' })).not.toBeInTheDocument();
    });

    it('offers no message to members at a shared station', async () => {
      mockAuthState.user = {
        id: 'manager-1',
        permissions: ['events.manage'],
        station: { id: 's-1', name: 'Meeting hall', areas: ['events'] },
      } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('tab', { name: 'Overview' })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Messages' })).not.toBeInTheDocument();
    });

    it('offers no reminder to members at a shared station', async () => {
      mockAuthState.user = {
        id: 'manager-1',
        permissions: ['events.manage'],
        station: { id: 's-1', name: 'Meeting hall', areas: ['events'] },
      } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Add to Calendar' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remind Non-respondents' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remind All Members' })).not.toBeInTheDocument();
    });

    it('keeps the notification composer on its own Messages tab', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('tab', { name: 'Messages' });
      expect(screen.queryByRole('button', { name: /send notification/i })).not.toBeInTheDocument();

      await openTab(/^Messages$/);
      expect(screen.getByRole('button', { name: /send notification/i })).toBeInTheDocument();
    });

    it('folds an unrecorded headcount and an unwritten close-out on an outreach event', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        event_type: 'public_education',
        start_datetime: anHourAgo(),
        end_datetime: inAnHour(),
        can_record_guest_headcount: true,
        guest_headcount: null,
      });

      renderWithRouter(<EventDetailPage />);
      await openTab(/^Staffing & outreach$/);

      expect(await screen.findByRole('button', { name: 'Record headcount' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Guest headcount' })).toHaveTextContent('Not recorded');
      expect(screen.getByRole('button', { name: 'Write it up' })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'How it went' })).toHaveTextContent('Not written up');
    });

    it('shows a recorded headcount and a written close-out in full', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        event_type: 'public_education',
        start_datetime: anHourAgo(),
        end_datetime: inAnHour(),
        can_record_guest_headcount: true,
        guest_headcount: 40,
        outreach_outcome_note: 'Forty neighbours came through.',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByDisplayValue('Forty neighbours came through.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Record headcount' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Write it up' })).not.toBeInTheDocument();
    });
  });

  describe('Linked elections', () => {
    beforeEach(() => {
      mockAuthState.checkPermission = mockCheckPermission;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(electionService.getElectionsByEvent).mockReset();
      vi.mocked(electionService.getElectionsByEvent).mockResolvedValue([]);
    });

    it('are not requested while the Elections module is off', async () => {
      mockModules.on = false;
      mockCheckPermission.mockReturnValue(true);

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('button', { name: 'More' });
      expect(electionService.getElectionsByEvent).not.toHaveBeenCalled();
    });

    it('are not requested before the module switch is known', async () => {
      mockModules.loading = true;
      mockCheckPermission.mockReturnValue(true);

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('button', { name: 'More' });
      expect(electionService.getElectionsByEvent).not.toHaveBeenCalled();
    });

    // The endpoint requires elections.view, so asking without it is a 403 on
    // every load of every event.
    it('are not requested by someone who may not list elections', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission === 'events.manage');

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('button', { name: 'More' });
      expect(electionService.getElectionsByEvent).not.toHaveBeenCalled();
    });

    it('are requested by someone who may', async () => {
      mockCheckPermission.mockImplementation((permission: string) => permission === 'elections.view');

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      await waitFor(() => expect(electionService.getElectionsByEvent).toHaveBeenCalledWith('evt-1'));
    });
  });

  describe('A draft event', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    // The API serves no QR payload for a draft, so the page behind the button
    // could only show an error.
    it('offers no QR code until it is published', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_draft: true });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /View QR Code/ })).not.toBeInTheDocument();
    });

    // The API refuses reminders for a draft ("Cannot send reminders for an
    // unpublished event"): members cannot see the event yet. Offering the two
    // items only produced that refusal.
    it('offers no reminders until it is published', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_draft: true });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remind Non-respondents' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remind All Members' })).not.toBeInTheDocument();
    });

    it('offers both reminders once it is published', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_draft: false });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Remind Non-respondents' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remind All Members' })).toBeInTheDocument();
    });
  });

  describe('Sections', () => {
    beforeEach(() => {
      mockAuthState.checkPermission = mockCheckPermission;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
    });

    it('gives a manager Overview, Attendance and Messages, and no tab for a section with nothing in it', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('tab', { name: 'Attendance (2)' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: 'Messages' })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Staffing & outreach' })).not.toBeInTheDocument();
    });

    it('gives a member on an ordinary event one page and no tab bar', async () => {
      mockCheckPermission.mockReturnValue(false);
      mockAuthState.user = { id: 'member-1', permissions: [] } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, attendance_access: null });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Event Details')).toBeVisible();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    });

    it('opens on the roster when the address names Attendance', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      window.history.replaceState({}, '', '/?tab=attendance');

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'Actions for John Doe' })).toBeVisible();
      expect(screen.getByRole('tab', { name: 'Attendance (2)' })).toHaveAttribute('aria-selected', 'true');
    });
  });

  describe('Header actions for an events manager', () => {
    const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.sendReminders).mockReset();
      vi.mocked(eventService.sendReminders).mockResolvedValue({ message: 'queued', sent_count: 3 });
    });

    it('keeps Edit in the header and Check In under More before check-in opens', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check In' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Check In Members' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Event' })).not.toBeInTheDocument();
    });

    it('moves Check In to the header and Edit under More while the event runs', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys(
          {
            ...mockEvent,
            start_datetime: minutesFromNow(-30),
            end_datetime: minutesFromNow(90),
            check_in_opens_at: minutesFromNow(-90),
            check_in_closes_at: minutesFromNow(90),
          },
          'rsvp_deadline'
        )
      );

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'Check In' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'End Event' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Edit Event' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check In Members' })).not.toBeInTheDocument();
    });

    it('sends reminders from the More menu', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('button', { name: 'More' });
      expect(screen.queryByRole('button', { name: /Send Reminders/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'More' }));
      await user.click(screen.getByRole('button', { name: 'Remind Non-respondents' }));

      await waitFor(() => expect(eventService.sendReminders).toHaveBeenCalledWith('evt-1', 'non_respondents'));
    });

    it('offers no reminders once attendance is finalized', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attendance_finalized_at: '2026-01-21T10:00:00Z',
      });

      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Remind/ })).not.toBeInTheDocument();
    });
  });

  describe('Attendance requests', () => {
    const pastEvent: Event = withoutKeys(
      {
        ...mockEvent,
        start_datetime: '2020-04-15T18:00:00Z',
        end_datetime: '2020-04-15T20:00:00Z',
        check_in_closes_at: '2020-04-15T20:00:00Z',
        created_by: 'organizer-1',
      },
      'rsvp_deadline'
    );

    beforeEach(() => {
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getMyAttendancePetition).mockReset();
      vi.mocked(eventService.getMyAttendancePetition).mockResolvedValue({ petition: null, can_request: true });
      vi.mocked(eventService.getAttendancePetitions).mockReset();
      vi.mocked(eventService.getAttendancePetitions).mockResolvedValue([]);
    });

    it('offers a member the request once check-in has closed', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(pastEvent);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: /I was there/ })).toBeInTheDocument();
      expect(eventService.getAttendancePetitions).not.toHaveBeenCalled();
    });

    it('does not ask while check-in is still open', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, check_in_closes_at: mockEvent.end_datetime });

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(eventService.getMyAttendancePetition).not.toHaveBeenCalled();
    });

    it('shows the organizer the requests without events.manage', async () => {
      mockAuthState.user = { id: 'organizer-1', permissions: [] } as unknown as CurrentUser;
      // The server's answer for its organizer (or alternate): no
      // events.manage, but this event's requests are theirs to decide.
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...pastEvent, can_manage_organizers: true });
      vi.mocked(eventService.getAttendancePetitions).mockResolvedValue([
        {
          id: 'pet-1',
          event_id: 'evt-1',
          user_id: 'user-2',
          user_name: 'Sam Member',
          status: 'pending',
          reason: 'Phone died at the door',
          created_at: '2020-04-15T21:00:00Z',
        },
      ]);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('heading', { name: 'Attendance Requests' })).toBeInTheDocument();
      expect(screen.getByText('Phone died at the door')).toBeInTheDocument();
    });
    it('keeps the requests off a shared station', async () => {
      mockAuthState.user = {
        id: 'organizer-1',
        permissions: [],
        station: { id: 's-1', name: 'Meeting hall', areas: ['events'] },
      } as unknown as CurrentUser;
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...pastEvent, can_manage_organizers: true });

      renderWithRouter(<EventDetailPage />);

      await waitFor(() => expect(eventService.getMyAttendancePetition).toHaveBeenCalled());
      expect(eventService.getAttendancePetitions).not.toHaveBeenCalled();
    });

    it.each([
      ['training', false],
      ['business_meeting', true],
    ] as const)('closes out a %s event at a shared station: %s', async (event_type, offered) => {
      mockAuthState.user = {
        id: 'manager-1',
        permissions: ['events.manage'],
        station: { id: 's-1', name: 'Meeting hall', areas: ['events'] },
      } as unknown as CurrentUser;
      mockAuthState.checkPermission = vi.fn(() => true);
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...pastEvent, event_type });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();

      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Monitoring Dashboard' })).toBeInTheDocument();
      expect(screen.queryAllByRole('button', { name: 'Finalize Attendance' })).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByRole('button', { name: 'Record Times' })).toHaveLength(offered ? 1 : 0);
      expect(screen.queryAllByText(/Close out this training event from your own phone/)).toHaveLength(offered ? 0 : 1);
    });

    it.each([
      [undefined, 1],
      [{ id: 's-1', name: 'Meeting hall', areas: ['events'] }, 0],
    ])('offers setting an event up and calling it off away from a shared station only (%o)', async (station, count) => {
      mockAuthState.user = {
        id: 'manager-1',
        permissions: ['events.manage'],
        ...(station ? { station } : {}),
      } as unknown as CurrentUser;
      mockAuthState.checkPermission = vi.fn(() => true);
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_recurring: true,
        can_manage_organizers: true,
      });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      const user = userEvent.setup();

      renderWithRouter(<EventDetailPage />);

      await user.click(await screen.findByRole('button', { name: 'More' }));
      expect(screen.getByRole('button', { name: 'Monitoring Dashboard' })).toBeInTheDocument();
      for (const name of ['Postpone Event', 'Cancel Event', 'Cancel Entire Series', 'Delete Event']) {
        expect(screen.queryAllByRole('button', { name })).toHaveLength(count);
      }
      for (const name of ['Duplicate Event', 'Create Meeting', 'Save as Template', 'Transfer event']) {
        expect(screen.queryAllByRole('button', { name })).toHaveLength(count);
      }
      expect(screen.queryAllByRole('link', { name: 'Edit' })).toHaveLength(count);
      expect(screen.queryAllByText('Attachments')).toHaveLength(count);
    });

    it.each([
      [undefined, 1],
      [{ id: 's-1', name: 'Meeting hall', areas: ['events'] }, 0],
    ])('publishes a draft away from a shared station only (%o)', async (station, count) => {
      mockAuthState.user = {
        id: 'manager-1',
        permissions: ['events.manage'],
        ...(station ? { station } : {}),
      } as unknown as CurrentUser;
      mockAuthState.checkPermission = vi.fn(() => true);
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_draft: true });
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'More' })).toBeInTheDocument();
      expect(screen.queryAllByRole('button', { name: 'Publish' })).toHaveLength(count);
    });

    it('shows a fallback holder the request they were sent', async () => {
      mockAuthState.user = { id: 'secretary-1', permissions: [] } as unknown as CurrentUser;
      // The Secretary was sent the request because the organizer has left.
      // They do not run the event, but the server says they may decide it.
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...pastEvent,
        can_manage_organizers: false,
        can_review_attendance_requests: true,
      });
      vi.mocked(eventService.getAttendancePetitions).mockResolvedValue([
        {
          id: 'pet-1',
          event_id: 'evt-1',
          user_id: 'user-2',
          user_name: 'Sam Member',
          status: 'pending',
          reason: 'Phone died at the door',
          created_at: '2020-04-15T21:00:00Z',
        },
      ]);

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('heading', { name: 'Attendance Requests' })).toBeInTheDocument();
      expect(screen.getByText('Phone died at the door')).toBeInTheDocument();
    });
  });

  // Workflow review W80-8: once check-in has closed, the officer can record
  // one named member with their times instead of adding the whole roster.
  describe('Recording a member after check-in closes', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.getEligibleMembers).mockReset();
      vi.mocked(eventService.getEligibleMembers).mockResolvedValue([
        { id: 'm-1', first_name: 'Blair', last_name: 'Carter', email: null },
      ]);
      vi.mocked(eventService.getEvent).mockReset();
    });

    const openCheckIn = async (from: 'header' | 'more') => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      if (from === 'more') {
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('button', { name: 'Check In Members' }));
      } else {
        await user.click(await screen.findByRole('button', { name: 'Check In' }));
      }
      await waitFor(() => expect(eventService.getEligibleMembers).toHaveBeenCalledWith('evt-1'));
    };

    it('offers Add a member once check-in has closed', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        check_in_closes_at: '2020-01-01T00:00:00Z',
      });

      await openCheckIn('header');

      expect(await screen.findByRole('heading', { name: 'Add a member' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Blair Carter' })).toBeInTheDocument();
    });

    it('does not offer it while check-in is open', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        check_in_closes_at: '2999-01-01T00:00:00Z',
      });

      await openCheckIn('more');

      expect(await screen.findByRole('button', { name: /Add All Eligible as Going/ })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Add a member' })).not.toBeInTheDocument();
    });
  });

  describe('Add all eligible attendees', () => {
    // BulkAddAttendees.user_ids is capped at 200; one request carrying every
    // eligible id 422'd for any roster above that.
    const members = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `m-${i}`,
        first_name: 'Member',
        last_name: String(i),
        email: null,
      }));

    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.getEligibleMembers).mockReset();
      vi.mocked(eventService.getEligibleMembers).mockResolvedValue(members(450));
      vi.mocked(eventService.bulkAddAttendees).mockReset();
      vi.mocked(eventService.bulkAddAttendees).mockImplementation((_eventId, userIds) =>
        Promise.resolve({ created_count: userIds.length, skipped_count: 0, errors: [] })
      );
      vi.mocked(toast.success).mockReset();
      vi.mocked(toast.error).mockReset();
    });

    const addAll = async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await user.click(await screen.findByRole('button', { name: 'More' }));
      await user.click(screen.getByRole('button', { name: 'Check In Members' }));
      await waitFor(() => expect(eventService.getEligibleMembers).toHaveBeenCalledWith('evt-1'));
      await user.click(await screen.findByRole('button', { name: /Add All Eligible as Going/ }));
    };

    it('sends at most 200 ids per request and sums what each batch created', async () => {
      await addAll();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Added 450 members to the event'));
      const calls = vi.mocked(eventService.bulkAddAttendees).mock.calls;
      expect(calls.map((call) => call[1].length)).toEqual([200, 200, 50]);
      expect(calls.every((call) => call[0] === 'evt-1' && call[2] === 'going')).toBe(true);
      // Every member is sent exactly once across the batches.
      expect(new Set(calls.flatMap((call) => call[1])).size).toBe(450);
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('names the members the backend refused instead of dropping its errors', async () => {
      vi.mocked(eventService.getEligibleMembers).mockResolvedValue(members(3));
      vi.mocked(eventService.bulkAddAttendees).mockResolvedValue({
        created_count: 2,
        skipped_count: 0,
        errors: [{ user_id: 'm-1', error: 'Event is at capacity' }],
      });

      await addAll();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Added 2 members to the event'));
      expect(toast.error).toHaveBeenCalledWith('1 member was not added. Member 1: Event is at capacity');
    });

    it('says who had already answered and was left alone', async () => {
      vi.mocked(eventService.getEligibleMembers).mockResolvedValue(members(3));
      vi.mocked(eventService.bulkAddAttendees).mockResolvedValue({ created_count: 1, skipped_count: 2, errors: [] });

      await addAll();

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'Added 1 member to the event. 2 members had already responded and were left as they are.'
        )
      );
    });

    it('reports a failed batch and how many members it left unadded', async () => {
      vi.mocked(eventService.bulkAddAttendees)
        .mockResolvedValueOnce({ created_count: 200, skipped_count: 0, errors: [] })
        .mockRejectedValueOnce(makeApiError('Attendance has been finalized.', 409));

      await addAll();

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Attendance has been finalized. 250 members were not added.')
      );
      expect(toast.success).toHaveBeenCalledWith('Added 200 members to the event');
      // The run stops at the refusal rather than repeating it for the last batch.
      expect(eventService.bulkAddAttendees).toHaveBeenCalledTimes(2);
    });
  });

  describe('a cancelled event', () => {
    beforeEach(() => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue([]);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue({ ...mockEvent, is_cancelled: true });
    });

    it('can be duplicated or deleted by a manager, and not edited', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^edit/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Delete Event' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('keeps the delete away once its attendance is finalized', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        is_cancelled: true,
        attendance_finalized_at: '2026-04-16T00:00:00Z',
      });
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('button', { name: 'Duplicate Event' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete Event' })).not.toBeInTheDocument();
    });

    it('offers a member neither', async () => {
      mockCheckPermission.mockReturnValue(false);
      mockAuthState.user = { id: 'user-9', permissions: [] } as unknown as CurrentUser;
      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText('Cancelled')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Duplicate Event' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Delete Event' })).not.toBeInTheDocument();
    });
  });

  describe('checking in from the event page', () => {
    const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const happeningNow = {
      ...mockEvent,
      start_datetime: minutesFromNow(-10),
      end_datetime: minutesFromNow(110),
      check_in_opens_at: minutesFromNow(-70),
      check_in_closes_at: minutesFromNow(110),
    };

    beforeEach(() => {
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEventAttendees).mockReset();
      vi.mocked(eventService.getEventAttendees).mockResolvedValue([]);
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(false);
    });

    it('offers Check In while check-in is open, as the list card does', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(withoutKeys(happeningNow, 'rsvp_deadline'));

      renderWithRouter(<EventDetailPage />);

      const link = await screen.findByRole('link', { name: /check in/i });
      expect(link).toHaveAttribute('href', `/events/${mockEvent.id}/check-in`);
    });

    it('says so once the member has checked in, instead of offering it again', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys({ ...happeningNow, user_attended: true }, 'rsvp_deadline')
      );

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/you're checked in/i)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /check in/i })).not.toBeInTheDocument();
    });

    it('allows check-in when a checkout was recorded without a check-in', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys({ ...happeningNow, user_attended: false, user_checked_out: true }, 'rsvp_deadline')
      );

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByRole('link', { name: /check in/i })).toHaveAttribute(
        'href',
        `/events/${mockEvent.id}/check-in`
      );
      expect(screen.queryByText(/you're checked out/i)).not.toBeInTheDocument();
    });

    it('does not offer it before check-in opens', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        check_in_opens_at: minutesFromNow(60),
        check_in_closes_at: minutesFromNow(240),
      });

      renderWithRouter(<EventDetailPage />);

      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByRole('link', { name: /check in/i })).not.toBeInTheDocument();
    });

    it('shows that the member checked out rather than that they are still checked in', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue(
        withoutKeys({ ...happeningNow, user_attended: true, user_checked_out: true }, 'rsvp_deadline')
      );

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/you're checked out/i)).toBeInTheDocument();
      expect(screen.queryByText(/you're checked in/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /check in/i })).not.toBeInTheDocument();
    });

    it('states the credit the list card states', async () => {
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        credited_hours: 2,
        hour_category_label: 'Meetings & Governance',
      });

      renderWithRouter(<EventDetailPage />);

      expect(await screen.findByText(/Meetings & Governance hours/)).toHaveTextContent(
        /Up to 2(\.0)?\s*Meetings & Governance hours/
      );
    });
  });

  // App review B17 pass 8 (EV2-58): an officer's Check In had no in-flight
  // guard, so a second tap while the first was on its way sent the check-in
  // again, which the server refuses as already checked in.
  describe('an officer checking a member in', () => {
    beforeEach(() => {
      mockCheckPermission.mockReset();
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEvent).mockReset();
      vi.mocked(eventService.getEvent).mockResolvedValue(mockEvent);
      vi.mocked(eventService.getEventRSVPs).mockReset();
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockReset();
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.checkInAttendee).mockReset();
    });

    it('sends one check-in for a double tap', async () => {
      vi.mocked(eventService.checkInAttendee).mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);
      await openTab(/^Attendance/);

      const button = await screen.findByRole('button', { name: 'Check in John Doe' });
      await user.click(button);
      await user.click(button);

      expect(eventService.checkInAttendee).toHaveBeenCalledTimes(1);
    });
  });

  // App review B17 pass 7: the upload and the list reload shared one try, so
  // a file that was attached read "could not be attached" when only the
  // reload failed, and the officer attached it again.
  describe('attaching a file', () => {
    it('reports an upload that worked even when the list cannot be reloaded', async () => {
      mockCheckPermission.mockReturnValue(true);
      mockAuthState.checkPermission = mockCheckPermission;
      mockAuthState.user = { id: 'admin-1', permissions: ['events.manage'] } as CurrentUser;
      vi.mocked(eventService.getEventRSVPs).mockResolvedValue(mockRSVPs);
      vi.mocked(eventService.getEventStats).mockResolvedValue(mockStats);
      vi.mocked(eventService.getEvent).mockResolvedValue({
        ...mockEvent,
        attachments: [{ id: 'a1', file_name: 'map.pdf', file_size: 2048, file_type: 'application/pdf' }],
      } as unknown as Event);
      vi.mocked(eventService.uploadAttachment).mockResolvedValue(undefined as never);
      vi.mocked(eventService.getAttachments).mockRejectedValue(new Error('Server error'));
      const user = userEvent.setup();
      renderWithRouter(<EventDetailPage />);

      const input = await screen.findByLabelText('Attach a file');
      await user.upload(input, new File(['x'], 'roster.pdf', { type: 'application/pdf' }));

      await waitFor(() => expect(eventService.uploadAttachment).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('roster.pdf')));
      expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('could not be attached'));
    });
  });
});
