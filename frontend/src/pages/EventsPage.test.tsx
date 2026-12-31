import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import { PAST_EVENTS_PAGE_SIZE } from '../constants/config';
import { renderWithRouter } from '../test/utils';
import { EventsPage } from './EventsPage';
import * as apiModule from '../services/api';
import type { EventListItem, PendingAttendancePetition } from '../types/event';

// The quick decline's own behaviour is tested in useDeclineWithWaiver.test;
// here only whether the page hands it a decline. Off by default (the one-tap
// decline goes through), so every other test sees the page as it was.
const { mockStartDecline } = vi.hoisted(() => ({ mockStartDecline: vi.fn() }));
vi.mock('../hooks/useDeclineWithWaiver', () => ({
  useDeclineWithWaiver: () => ({ start: mockStartDecline, element: null }),
}));

// Mock the API module
vi.mock('../services/api', () => ({
  eventService: {
    getEvents: vi.fn(),
    createOrUpdateRSVP: vi.fn(),
    getMissedMandatoryEvents: vi.fn().mockResolvedValue([]),
    getPendingAttendancePetitions: vi.fn().mockResolvedValue([]),
    getVisibleEventTypes: vi
      .fn()
      .mockResolvedValue([
        'business_meeting',
        'public_education',
        'training',
        'social',
        'fundraiser',
        'ceremony',
        'other',
      ]),
    getVisibleEventTypesWithCategories: vi.fn().mockResolvedValue({
      visible_event_types: [
        'business_meeting',
        'public_education',
        'training',
        'social',
        'fundraiser',
        'ceremony',
        'other',
      ],
      custom_event_categories: [],
      visible_custom_categories: [],
    }),
  },
}));

// Mock auth store with selector support
const mockAuthState: Record<string, unknown> = {
  checkPermission: vi.fn().mockReturnValue(false),
  user: null,
};
const downloadCsv = vi.fn();
vi.mock('../utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/csv')>();
  return { ...actual, downloadCsv: (...args: unknown[]) => downloadCsv(...args) as unknown };
});

vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

const mockEvents: EventListItem[] = [
  {
    id: 'evt-1',
    title: 'Monthly Business Meeting',
    event_type: 'business_meeting',
    start_datetime: '2026-03-15T18:00:00Z',
    end_datetime: '2026-03-15T20:00:00Z',
    location: 'Conference Room A',
    requires_rsvp: true,
    is_mandatory: false,
    is_cancelled: false,
    going_count: 15,
  },
  {
    id: 'evt-2',
    title: 'CPR Training',
    event_type: 'training',
    start_datetime: '2026-03-20T09:00:00Z',
    end_datetime: '2026-03-20T12:00:00Z',
    location: 'Station 1',
    requires_rsvp: true,
    is_mandatory: true,
    is_cancelled: false,
    going_count: 30,
  },
  {
    id: 'evt-3',
    title: 'Annual Fundraiser Gala',
    event_type: 'fundraiser',
    start_datetime: '2026-04-01T19:00:00Z',
    end_datetime: '2026-04-01T23:00:00Z',
    location: 'Banquet Hall',
    requires_rsvp: true,
    is_mandatory: false,
    is_cancelled: true,
    going_count: 50,
  },
];

describe('EventsPage', () => {
  const { eventService } = apiModule;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.checkPermission = vi.fn().mockReturnValue(false);
    mockAuthState.user = null;
  });

  describe('Loading State', () => {
    it('should display loading spinner initially', () => {
      vi.mocked(eventService.getEvents).mockImplementation(() => new Promise(() => {}));

      renderWithRouter(<EventsPage />);

      expect(screen.getByRole('status')).toBeInTheDocument();
    });
  });

  describe('Cancelling several at once', () => {
    it('counts only the events there are left to cancel', async () => {
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockReset();
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);
      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);
      await screen.findByText('CPR Training');

      await user.click(screen.getByRole('button', { name: /More/ }));
      await user.click(screen.getByRole('button', { name: 'Select Events' }));
      await user.click(screen.getByRole('button', { name: 'Select CPR Training' }));
      await user.click(screen.getByRole('button', { name: 'Select Annual Fundraiser Gala' }));
      await user.click(screen.getByRole('button', { name: 'Cancel Selected' }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Cancel 1 Event?');
      expect(dialog).toHaveTextContent('1 of the 2 selected is already cancelled.');
    });
  });

  describe('Error State', () => {
    it('should display error message when API call fails', async () => {
      vi.mocked(eventService.getEvents).mockRejectedValue(new Error('Network error'));

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Failed to load events.')).toBeInTheDocument();
      });
    });

    it('should show try again button on error', async () => {
      vi.mocked(eventService.getEvents).mockRejectedValue(new Error('Network error'));

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        const retryButton = screen.getByRole('button', { name: /try again/i });
        expect(retryButton).toBeInTheDocument();
      });
    });

    it('should retry loading when try again is clicked', async () => {
      let callCount = 0;
      vi.mocked(eventService.getEvents).mockImplementation(() => {
        callCount++;
        if (callCount === 1) return Promise.reject(new Error('fail'));
        return Promise.resolve(mockEvents);
      });

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Failed to load events.')).toBeInTheDocument();
      });

      const retryButton = screen.getByRole('button', { name: /try again/i });
      await user.click(retryButton);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });
    });
  });

  describe('Live event announcement', () => {
    it('mounts the live region even when nothing is happening', async () => {
      // The region has to exist *before* a check-in window opens, or the text
      // that appears in it is never announced.
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });

      const region = screen.getByRole('status');
      expect(region).toHaveAttribute('aria-live', 'polite');
      expect(region).toBeEmptyDOMElement();
    });

    it('announces an event whose check-in window is open', async () => {
      const now = Date.now();
      const live: EventListItem = {
        id: 'evt-live',
        title: 'Ladder Company Drill',
        event_type: 'training',
        start_datetime: new Date(now - 3_600_000).toISOString(),
        end_datetime: new Date(now + 3_600_000).toISOString(),
        check_in_opens_at: new Date(now - 7_200_000).toISOString(),
        check_in_closes_at: new Date(now + 3_600_000).toISOString(),
        requires_rsvp: true,
        is_mandatory: false,
        is_cancelled: false,
      };
      vi.mocked(eventService.getEvents).mockResolvedValue([live]);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          'Ladder Company Drill is happening now. Check-in is open.'
        );
      });
    });

    it('offers early check-in without calling the event live', async () => {
      const now = Date.now();
      const early: EventListItem = {
        id: 'evt-early',
        title: 'Early Check-in Drill',
        event_type: 'training',
        start_datetime: new Date(now + 1_800_000).toISOString(),
        end_datetime: new Date(now + 3_600_000).toISOString(),
        check_in_opens_at: new Date(now - 1_800_000).toISOString(),
        check_in_closes_at: new Date(now + 3_600_000).toISOString(),
        requires_rsvp: false,
        is_mandatory: false,
        is_cancelled: false,
      };
      vi.mocked(eventService.getEvents).mockResolvedValue([early]);

      renderWithRouter(<EventsPage />);

      expect(await screen.findByText('Check-in open')).toBeInTheDocument();
      expect(screen.getByText('Check-in is open for Early Check-in Drill')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Check-in is open for Early Check-in Drill.');
      expect(screen.queryByText(/happening now/i)).not.toBeInTheDocument();
      expect(screen.getAllByRole('link', { name: /^check in$/i })).toHaveLength(2);
    });
  });

  describe('Events List', () => {
    it('should display all events', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
        expect(screen.getByText('CPR Training')).toBeInTheDocument();
        expect(screen.getByText('Annual Fundraiser Gala')).toBeInTheDocument();
      });
    });

    it('should display event type badges', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        // Event type labels appear both as filter tabs and as badges on cards.
        // Verify at least 2 instances exist for types present in mockEvents
        // (one tab + one badge per type).
        expect(screen.getAllByText('Business Meeting').length).toBeGreaterThanOrEqual(2);
        expect(screen.getAllByText('Training').length).toBeGreaterThanOrEqual(2);
        expect(screen.getAllByText('Fundraiser').length).toBeGreaterThanOrEqual(2);
      });
    });

    it('should display mandatory badge for mandatory events', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Mandatory')).toBeInTheDocument();
      });
    });

    it('should display cancelled badge', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Cancelled')).toBeInTheDocument();
      });
    });

    it('should display attending count for RSVP events', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('15 going')).toBeInTheDocument();
        expect(screen.getByText('30 going')).toBeInTheDocument();
      });
    });

    it('should show empty state with a create prompt to a manager when no events', async () => {
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue([]);

      renderWithRouter(<EventsPage />);

      // "Found" reads as a search that came back empty; nothing was searched.
      await waitFor(() => {
        expect(screen.getByText('No upcoming events yet')).toBeInTheDocument();
        expect(screen.getByText('Get started by creating a new event.')).toBeInTheDocument();
      });
      expect(screen.queryByText('No events found')).not.toBeInTheDocument();
    });

    it('explains an empty list to a member without offering to create', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue([]);

      renderWithRouter(<EventsPage />);

      expect(await screen.findByText('No upcoming events yet')).toBeInTheDocument();
      expect(screen.getByText(/Open one to RSVP, add it to your calendar, and check in/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /walkthrough in the Learning Center/ })).toHaveAttribute(
        'href',
        '/learning/events'
      );
      expect(screen.queryByText('Get started by creating a new event.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create Event' })).not.toBeInTheDocument();
    });

    it('should still report an empty search result to a member', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);
      await screen.findByText('Monthly Business Meeting');

      await user.type(screen.getByPlaceholderText(/search events/i), 'nothing matches this');

      // Feedback on the term they typed, not an invitation to create.
      expect(await screen.findByText('No events found')).toBeInTheDocument();
      expect(screen.getByText('No events matching “nothing matches this”.')).toBeInTheDocument();
      expect(screen.queryByText('Get started by creating a new event.')).not.toBeInTheDocument();
    });

    it('should not prompt a member to create when My Events narrows the list to nothing', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);
      await screen.findByText('Monthly Business Meeting');

      // My Events narrows the list without changing the description branch, so
      // this is the path that reaches the create prompt with the card shown.
      await user.click(screen.getByRole('button', { name: /my events/i }));

      expect(await screen.findByText('No events found')).toBeInTheDocument();
      expect(screen.queryByText('Get started by creating a new event.')).not.toBeInTheDocument();
    });

    it('should link each event to its detail page', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        const eventLinks = screen.getAllByRole('link');
        const eventDetailLinks = eventLinks.filter((link) => link.getAttribute('href')?.startsWith('/events/evt-'));
        expect(eventDetailLinks.length).toBe(3);
      });
    });
  });

  describe('Type Filter', () => {
    it('should show all filter tabs', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        // Anchored: an event card's "Add <title> to calendar" button also
        // carries the type name, so a loose matcher now finds two elements.
        expect(screen.getByRole('button', { name: /^all events$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^business meeting$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^training$/i })).toBeInTheDocument();
      });
    });

    it('should filter by event type when tab is clicked', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });

      // Click Training tab
      const trainingTab = screen.getByRole('button', { name: /^training$/i });
      await user.click(trainingTab);

      await waitFor(() => {
        expect(screen.getByText('CPR Training')).toBeInTheDocument();
        expect(screen.queryByText('Monthly Business Meeting')).not.toBeInTheDocument();
        expect(screen.queryByText('Annual Fundraiser Gala')).not.toBeInTheDocument();
      });
    });

    it('should show all events when All Events tab is clicked', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });

      // Click training tab
      const trainingTab = screen.getByRole('button', { name: /^training$/i });
      await user.click(trainingTab);

      // Click all events tab
      const allTab = screen.getByRole('button', { name: /all events/i });
      await user.click(allTab);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
        expect(screen.getByText('CPR Training')).toBeInTheDocument();
        expect(screen.getByText('Annual Fundraiser Gala')).toBeInTheDocument();
      });
    });

    it('should show empty message for filtered type with no events', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });

      // Click Social tab (no social events exist)
      const socialTab = screen.getByRole('button', { name: /social/i });
      await user.click(socialTab);

      await waitFor(() => {
        expect(screen.getByText('No events found')).toBeInTheDocument();
      });
    });
  });

  // Owner decision 2026-11-23: a training manager sees Training drafts.
  // The page asks for drafts; the server returns only the types the caller
  // may see, so a member asking gets published events either way.
  describe('Drafts', () => {
    const grant = (...permissions: string[]) => {
      mockAuthState.checkPermission = vi.fn((permission: string) => permissions.includes(permission));
    };

    beforeEach(() => {
      vi.mocked(eventService.getEvents).mockReset();
      vi.mocked(eventService.getEvents).mockResolvedValue([]);
    });

    it('asks for drafts for a training manager without events.manage', async () => {
      grant('training.manage');
      renderWithRouter(<EventsPage />);

      await waitFor(() =>
        expect(eventService.getEvents).toHaveBeenCalledWith(expect.objectContaining({ include_drafts: true }))
      );
    });

    it('does not ask for drafts for a member', async () => {
      grant('events.view');
      renderWithRouter(<EventsPage />);

      await waitFor(() =>
        expect(eventService.getEvents).toHaveBeenCalledWith(expect.objectContaining({ include_drafts: false }))
      );
    });
  });

  describe('Manager Actions', () => {
    it('should show an edit badge on each event for managers', async () => {
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      expect(await screen.findByRole('link', { name: 'Edit Monthly Business Meeting' })).toHaveAttribute(
        'href',
        '/events/evt-1/edit'
      );
      expect(screen.getByRole('link', { name: 'Edit CPR Training' })).toHaveAttribute('href', '/events/evt-2/edit');
    });

    it('should not show edit badges to members without event management permission', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      expect(screen.queryByRole('link', { name: /edit monthly business meeting/i })).not.toBeInTheDocument();
    });

    it('should show Create Event button for managers', async () => {
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      const createLink = await screen.findByRole('link', { name: /create event/i });
      expect(createLink).toHaveAttribute('href', '/events/admin?tab=create');
    });

    it('loads past events newest first, a page at a time', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      const [template] = mockEvents;
      const page = Array.from({ length: PAST_EVENTS_PAGE_SIZE }, (_, i) => ({
        ...template,
        id: `past-${i}`,
        title: `Past ${i}`,
      })) as typeof mockEvents;
      vi.mocked(eventService.getEvents).mockReset();
      vi.mocked(eventService.getEvents).mockImplementation((params) => {
        if (!params?.newest_first) return Promise.resolve([]);
        return Promise.resolve(params.skip ? page.slice(0, 1).map((e) => ({ ...e, id: 'oldest' })) : page);
      });
      renderWithRouter(<EventsPage />);

      await user.click(await screen.findByRole('button', { name: /^Past/ }));
      await user.click(await screen.findByRole('button', { name: 'Load older events' }));

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Load older events' })).not.toBeInTheDocument());
      const past = vi
        .mocked(eventService.getEvents)
        .mock.calls.map((call) => call[0])
        .filter((params) => params?.newest_first);
      expect(past[0]).toMatchObject({ limit: PAST_EVENTS_PAGE_SIZE });
      expect(past[past.length - 1]).toMatchObject({
        skip: PAST_EVENTS_PAGE_SIZE,
        end_before: past[past.length - 2]?.end_before,
      });
    });

    it('should link managers directly to event module settings', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await user.click(await screen.findByRole('button', { name: /more event actions/i }));

      const settingsLink = await screen.findByRole('link', { name: /^event settings$/i });
      expect(settingsLink).toHaveAttribute('href', '/events/admin?tab=settings');
    });

    it('leaves Event Settings and the file import out at a shared station', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      mockAuthState.user = { station: { id: 's1', name: 'Bay desk', areas: ['events'] } };
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);
      renderWithRouter(<EventsPage />);

      await user.click(await screen.findByRole('button', { name: /more event actions/i }));

      expect(await screen.findByRole('button', { name: /select events/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /import from csv/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^event settings$/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /select events/i }));
      expect(await screen.findByRole('button', { name: /export csv/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /cancel selected/i })).not.toBeInTheDocument();
      mockAuthState.user = null;
    });

    it('offers Templates and Attendance Trends in the section strip, not the More menu', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      const strip = await screen.findByRole('navigation', { name: 'Events sections' });
      expect(within(strip).getByRole('link', { name: /event templates/i })).toHaveAttribute(
        'href',
        '/events/templates'
      );
      expect(within(strip).getByRole('link', { name: /attendance trends/i })).toHaveAttribute(
        'href',
        '/events/analytics'
      );

      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      // One way to each page: the menu no longer repeats the strip.
      expect(screen.getAllByRole('link', { name: /event templates/i })).toHaveLength(1);
      expect(screen.getAllByRole('link', { name: /attendance trends/i })).toHaveLength(1);
    });

    it('should not offer an overflow menu to a member with nothing to put in it', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue([]);

      renderWithRouter(<EventsPage />);

      await screen.findByRole('button', { name: 'Upcoming' });
      expect(screen.queryByRole('button', { name: /more event actions/i })).not.toBeInTheDocument();
    });

    it('should not show Create Event button for non-managers', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByText('Monthly Business Meeting')).toBeInTheDocument();
      });

      expect(screen.queryByRole('link', { name: /create event/i })).not.toBeInTheDocument();
    });
  });

  describe('Selection Mode', () => {
    it('should not put a checkbox on every card until selection mode is entered', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      expect(screen.queryByRole('button', { name: /select monthly business meeting/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));

      expect(screen.getByRole('button', { name: /select monthly business meeting/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /select cpr training/i })).toBeInTheDocument();
    });

    it('should show the bulk bar for the whole mode, so there is always a way out', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      expect(screen.queryByRole('region', { name: /bulk event actions/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));

      // Nothing ticked yet, but the bar is already there with Done on it.
      const bar = screen.getByRole('region', { name: /bulk event actions/i });
      expect(bar).toHaveTextContent('0 selected');
      expect(screen.getByRole('button', { name: /export csv/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /cancel selected/i })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: /select monthly business meeting/i }));
      expect(screen.getByRole('region', { name: /bulk event actions/i })).toHaveTextContent('1 selected');
      expect(screen.getByRole('button', { name: /export csv/i })).toBeEnabled();
    });

    it('exports where each selected event came from', async () => {
      const user = userEvent.setup();
      downloadCsv.mockReset();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue([
        { ...mockEvents[0], source: 'imported', source_label: 'Imported' } as EventListItem,
      ]);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));
      await user.click(screen.getByRole('button', { name: /select monthly business meeting/i }));
      await user.click(screen.getByRole('button', { name: /export csv/i }));

      expect(downloadCsv).toHaveBeenCalledTimes(1);
      const [csv] = downloadCsv.mock.calls[0] as [string];
      const [header, row] = csv.trim().split(/\r?\n/);
      expect(header).toBe('Title,Type,Date,Location,Mandatory,Cancelled,Source');
      expect(row?.endsWith(',Imported')).toBe(true);
    });

    it("exports a listed location's name", async () => {
      // A listed location is held as location_name with location null; the
      // export used location alone and left the column blank.
      const user = userEvent.setup();
      downloadCsv.mockReset();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(
        mockEvents.slice(0, 1).map(({ location: _freeText, ...meeting }) => ({
          ...meeting,
          location_name: 'Station 3 Bay',
        }))
      );

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));
      await user.click(screen.getByRole('button', { name: /select monthly business meeting/i }));
      await user.click(screen.getByRole('button', { name: /export csv/i }));

      const [csv] = downloadCsv.mock.calls[0] as [string];
      expect(csv).toContain('Station 3 Bay');
    });

    it('should drop the selection when Done leaves the mode', async () => {
      const user = userEvent.setup();
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));
      await user.click(screen.getByRole('button', { name: /select monthly business meeting/i }));

      await user.click(screen.getByRole('button', { name: /^done$/i }));

      expect(screen.queryByRole('region', { name: /bulk event actions/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /select monthly business meeting/i })).not.toBeInTheDocument();

      // Re-entering must start clean rather than restoring the old ticks.
      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      await user.click(screen.getByRole('button', { name: /select events/i }));
      expect(screen.getByRole('region', { name: /bulk event actions/i })).toHaveTextContent('0 selected');
    });

    it('should not offer selection mode to a member without event management', async () => {
      const user = userEvent.setup();
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      await user.click(screen.getByRole('button', { name: /more event actions/i }));
      expect(screen.queryByRole('button', { name: /select events/i })).not.toBeInTheDocument();
    });
  });

  describe('Filter Disclosure', () => {
    it('should hide the secondary filters behind the disclosure until it is opened', async () => {
      const user = userEvent.setup();
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      const toggle = await screen.findByRole('button', { name: /show filter options/i });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('event-filter-options')).toHaveClass('hidden');

      await user.click(toggle);

      const openToggle = screen.getByRole('button', { name: /hide filter options/i });
      expect(openToggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('event-filter-options')).toHaveClass('flex');
    });

    it('should count only the filters the disclosure hides', async () => {
      const user = userEvent.setup();
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      const toggle = await screen.findByRole('button', { name: /show filter options/i });
      expect(toggle).toHaveTextContent('');

      await user.click(toggle);
      await user.click(screen.getByRole('button', { name: /my events/i }));

      expect(screen.getByRole('button', { name: /hide filter options/i })).toHaveTextContent('1');
    });
  });

  describe('Page Header', () => {
    it('should display page title and description', async () => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);

      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Events');
        expect(screen.getByText(/department events, meetings, training sessions/i)).toBeInTheDocument();
      });
    });
  });

  describe('Quick RSVP refresh', () => {
    // Pitfall #28: this block installs the mocks it depends on rather than
    // inheriting whatever a previous block configured.
    // The shared fixtures are fixed dates that have since passed, and the card
    // withholds RSVP controls on an ended event, so this block needs events
    // that are still ahead of the real clock.
    const upcomingEvents: EventListItem[] = mockEvents.map((event, i) => ({
      ...event,
      start_datetime: new Date(Date.now() + (i + 1) * 86_400_000).toISOString(),
      end_datetime: new Date(Date.now() + (i + 1) * 86_400_000 + 3_600_000).toISOString(),
    }));

    beforeEach(() => {
      vi.mocked(eventService.getEvents).mockReset();
      vi.mocked(eventService.getEvents).mockResolvedValue(upcomingEvents);
      vi.mocked(eventService.createOrUpdateRSVP).mockReset();
      vi.mocked(eventService.createOrUpdateRSVP).mockResolvedValue({ status: 'going' } as never);
      mockStartDecline.mockReset();
      mockStartDecline.mockResolvedValue(false);
    });

    it('hands a decline to the waiver flow, which saves nothing itself here', async () => {
      const user = userEvent.setup();
      mockStartDecline.mockResolvedValue(true);
      renderWithRouter(<EventsPage />);

      const [notGoing] = await screen.findAllByRole('button', { name: /^not going$/i });
      expect(notGoing).toBeDefined();
      await user.click(notGoing as HTMLElement);

      await waitFor(() => expect(mockStartDecline).toHaveBeenCalledTimes(1));
      const handed = mockStartDecline.mock.calls[0]?.[0] as { id: string } | undefined;
      expect(upcomingEvents.map((e) => e.id)).toContain(handed?.id);
      expect(eventService.createOrUpdateRSVP).not.toHaveBeenCalled();
    });

    it('saves a one-tap decline when the waiver flow does not take it', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      const [notGoing] = await screen.findAllByRole('button', { name: /^not going$/i });
      expect(notGoing).toBeDefined();
      await user.click(notGoing as HTMLElement);

      await waitFor(() => expect(eventService.createOrUpdateRSVP).toHaveBeenCalledTimes(1));
      expect(vi.mocked(eventService.createOrUpdateRSVP).mock.calls[0]?.[1]).toEqual({ status: 'not_going' });
    });

    it('keeps the saved response on screen when the refresh fails', async () => {
      // The RSVP succeeded; a transient refresh failure must not replace it
      // with the full-page "Failed to load events" state, nor swap the grid
      // for skeletons. The only casualty of a failed background refresh is a
      // slightly stale seat count.
      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      // Let the initial load settle first, then break only the refresh. The
      // mount effect can fire fetchEvents more than once (canManage resolves
      // after auth), so a `...Once` chain would arm the rejection against a
      // foreground load and prove nothing about background mode.
      const [goingButton] = await screen.findAllByRole('button', { name: /^going$/i });
      expect(goingButton).toBeDefined();
      vi.mocked(eventService.getEvents).mockRejectedValue(new Error('network'));
      await user.click(goingButton as HTMLElement);

      await waitFor(() => {
        expect(eventService.createOrUpdateRSVP).toHaveBeenCalled();
      });
      expect(screen.queryByText(/failed to load events/i)).not.toBeInTheDocument();
      expect(await screen.findAllByRole('button', { name: /^going$/i })).not.toHaveLength(0);
    });

    it('refetches the list so the seat aggregates do not go stale', async () => {
      // going_count, occupied_seats and waitlist_count are interdependent, and
      // the client cannot derive occupied_seats at all — it does not know the
      // member's prior guest count. Patching two of three and guessing the
      // third is how the capacity label drifts.
      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      await waitFor(() => {
        expect(eventService.getEvents).toHaveBeenCalled();
      });
      const initialCalls = vi.mocked(eventService.getEvents).mock.calls.length;

      const [goingButton] = await screen.findAllByRole('button', { name: /^going$/i });
      // Asserted rather than `!`-ed: noUncheckedIndexedAccess types this as
      // possibly-undefined, and an assertion documents the expectation without
      // a non-null operator or a conditional in the test body.
      expect(goingButton).toBeDefined();
      await user.click(goingButton as HTMLElement);

      await waitFor(() => {
        expect(vi.mocked(eventService.getEvents).mock.calls.length).toBeGreaterThan(initialCalls);
      });
    });

    it("leaves the member's guests alone", async () => {
      // The server keeps the stored guest count when the key is omitted; an
      // explicit 0 released a member's guests' seats to the waitlist when
      // they tapped Going again from the list.
      const user = userEvent.setup();
      renderWithRouter(<EventsPage />);

      const [goingButton] = await screen.findAllByRole('button', { name: /^going$/i });
      expect(goingButton).toBeDefined();
      await user.click(goingButton as HTMLElement);

      await waitFor(() => expect(eventService.createOrUpdateRSVP).toHaveBeenCalled());
      const payload = vi.mocked(eventService.createOrUpdateRSVP).mock.calls[0]?.[1];
      expect(payload).toEqual({ status: 'going' });
    });

    describe('a session ahead of the member’s training phase', () => {
      const phaseGate = Object.assign(new Error('Request failed with status code 409'), {
        response: {
          status: 409,
          data: {
            detail: {
              warning_type: 'phase_gate',
              message: 'This session is part of Phase 3 (Live Fire), but you are currently in Phase 2 (Fundamentals).',
            },
          },
        },
      });

      beforeEach(() => {
        vi.mocked(eventService.createOrUpdateRSVP).mockReset();
        vi.mocked(eventService.createOrUpdateRSVP).mockRejectedValueOnce(phaseGate);
        vi.mocked(eventService.createOrUpdateRSVP).mockResolvedValue({ status: 'going' } as never);
      });

      it('asks before RSVPing and retries with the override when the member agrees', async () => {
        const user = userEvent.setup();
        renderWithRouter(<EventsPage />);

        const [goingButton] = await screen.findAllByRole('button', { name: /^going$/i });
        expect(goingButton).toBeDefined();
        await user.click(goingButton as HTMLElement);

        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText(/currently in Phase 2/)).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: /^rsvp$/i }));

        await waitFor(() => expect(eventService.createOrUpdateRSVP).toHaveBeenCalledTimes(2));
        const [eventId, payload, override] = vi.mocked(eventService.createOrUpdateRSVP).mock.calls[1] ?? [];
        expect(eventId).toBe(vi.mocked(eventService.createOrUpdateRSVP).mock.calls[0]?.[0]);
        expect(payload).toEqual({ status: 'going' });
        expect(override).toBe(true);
      });

      it('saves nothing when the member declines the warning', async () => {
        const user = userEvent.setup();
        renderWithRouter(<EventsPage />);

        const [goingButton] = await screen.findAllByRole('button', { name: /^going$/i });
        expect(goingButton).toBeDefined();
        await user.click(goingButton as HTMLElement);

        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: /^not now$/i }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(eventService.createOrUpdateRSVP).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Attendance requests link', () => {
    beforeEach(() => {
      vi.mocked(eventService.getEvents).mockResolvedValue(mockEvents);
      vi.mocked(eventService.getPendingAttendancePetitions).mockReset();
      vi.mocked(eventService.getPendingAttendancePetitions).mockResolvedValue([]);
    });

    it('is absent when nothing waits on the viewer', async () => {
      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      expect(eventService.getPendingAttendancePetitions).toHaveBeenCalledWith('mine');
      expect(screen.queryByRole('link', { name: /attendance request/ })).not.toBeInTheDocument();
    });

    it('does not ask for them at a shared station', async () => {
      vi.mocked(eventService.getPendingAttendancePetitions).mockClear();
      mockAuthState.user = { station: { id: 's1', name: 'Bay desk', areas: ['events'] } };

      renderWithRouter(<EventsPage />);

      await screen.findByText('Monthly Business Meeting');
      expect(eventService.getPendingAttendancePetitions).not.toHaveBeenCalled();
      expect(screen.queryByRole('link', { name: 'Attendance Requests' })).not.toBeInTheDocument();
    });

    it('counts the requests waiting and links to the list', async () => {
      vi.mocked(eventService.getPendingAttendancePetitions).mockResolvedValue([
        {} as PendingAttendancePetition,
        {} as PendingAttendancePetition,
      ]);

      renderWithRouter(<EventsPage />);

      expect(await screen.findByRole('link', { name: '2 attendance requests are waiting for you' })).toHaveAttribute(
        'href',
        '/events/attendance-requests'
      );
    });
  });

  // DASH-37: the operations dashboard's "Next 30 days" card counts
  // non-cancelled events starting from the department's midnight today up to,
  // not including, its midnight 30 days later, and links here with
  // ?range=next-30-days.
  describe('Opened from the Next 30 days card', () => {
    const LocationProbe: React.FC = () => <output data-testid="location">{useLocation().search}</output>;

    const renderAt = (url: string) =>
      render(
        <MemoryRouter initialEntries={[url]}>
          <ConfirmProvider>
            <EventsPage />
            <LocationProbe />
          </ConfirmProvider>
        </MemoryRouter>
      );

    const event = (id: string, title: string, start: string): EventListItem => ({
      id,
      title,
      event_type: 'training',
      start_datetime: start,
      end_datetime: start,
      requires_rsvp: false,
      is_mandatory: false,
      is_cancelled: false,
    });

    beforeEach(() => {
      // 10 PM on 31 October in Chicago; clocks go back on 1 November, inside
      // the window, so its end is a CST midnight and its start a CDT one.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-01T03:00:00Z') });
      mockAuthState.user = { timezone: 'America/Chicago' };
      mockAuthState.checkPermission = vi.fn().mockReturnValue(true);
      vi.mocked(eventService.getEvents).mockReset();
      vi.mocked(eventService.getEvents).mockResolvedValue([
        // Began this morning and already over: counted by the card.
        event('e1', 'Morning drill', '2026-10-31T13:00:00Z'),
        event('e2', 'Hose testing', '2026-11-20T14:00:00Z'),
        // Exactly the window's exclusive end, which start_before includes.
        event('e3', 'Midnight start', '2026-11-30T06:00:00Z'),
      ]);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('asks for events starting inside the department-calendar window', async () => {
      renderAt('/events?range=next-30-days');

      expect(await screen.findByText('Hose testing')).toBeInTheDocument();
      expect(eventService.getEvents).toHaveBeenCalledTimes(1);
      expect(eventService.getEvents).toHaveBeenCalledWith({
        start_after: '2026-10-31T05:00:00.000Z',
        start_before: '2026-11-30T06:00:00.000Z',
        include_drafts: true,
        limit: 500,
      });
      expect(screen.getByText('Morning drill')).toBeInTheDocument();
      expect(screen.queryByText('Midnight start')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear filter: next 30 days' })).toBeInTheDocument();
    });

    it('clears back to Upcoming from the chip, and drops the parameter', async () => {
      const user = userEvent.setup({ advanceTimers: () => undefined });
      renderAt('/events?range=next-30-days');
      await screen.findByText('Hose testing');

      await user.click(screen.getByRole('button', { name: 'Clear filter: next 30 days' }));

      await waitFor(() =>
        expect(eventService.getEvents).toHaveBeenLastCalledWith({
          end_after: '2026-11-01T03:00:00.000Z',
          include_drafts: true,
          skip: 0,
          limit: 500,
        })
      );
      expect(screen.queryByRole('button', { name: 'Clear filter: next 30 days' })).not.toBeInTheDocument();
      expect(screen.getByTestId('location')).toBeEmptyDOMElement();
    });

    it('opens on Upcoming without the parameter', async () => {
      renderAt('/events');

      await screen.findByText('Hose testing');
      expect(eventService.getEvents).toHaveBeenCalledWith({
        end_after: '2026-11-01T03:00:00.000Z',
        include_drafts: true,
        skip: 0,
        limit: 500,
      });
      expect(screen.queryByRole('button', { name: 'Clear filter: next 30 days' })).not.toBeInTheDocument();
    });
  });
});
