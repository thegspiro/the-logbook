import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ComponentProps } from 'react';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { EventForm } from './EventForm';
import * as apiModule from '../services/api';
import type { Location } from '../services/api';
import type { EventCategoryConfig, EventType } from '../types/event';
import { ATTENDANCE_LOCKED_EVENT_FIELDS } from '../utils/eventAttendanceLock';

// Mock the useTimezone hook
vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

// Mock the API module
vi.mock('../services/api', () => ({
  eventService: {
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
    // Installed per test in the top-level beforeEach, so a block that adds
    // categories cannot leave them behind for the next one (pitfall #28).
    getVisibleEventTypesWithCategories: vi.fn(),
  },
  locationsService: {
    getLocations: vi.fn(),
  },
  // Behind the organizer pickers, which only the create page turns on.
  userService: {
    getUsers: vi.fn(),
  },
  // Which event types can have a volunteer signup sheet, and so a setup time.
  eventRequestService: {
    getStaffingVocabulary: vi.fn(),
  },
}));

// The form reads only who is signed in, for the organizer default.
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: { id: string }; checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ user: { id: 'me' }, checkPermission: () => false }),
}));

/** The org's event settings, with whatever custom categories a test needs. */
function visibleTypesWith(categories: EventCategoryConfig[] = []) {
  return {
    visible_event_types: [
      'business_meeting',
      'public_education',
      'training',
      'social',
      'fundraiser',
      'ceremony',
      'other',
    ] as EventType[],
    custom_event_categories: categories,
    visible_custom_categories: categories.map((c) => c.value),
    membership_types: [
      { value: 'cadet', label: 'Cadet' },
      { value: 'active', label: 'Active Member' },
    ],
  };
}

const mockLocations = [
  { id: 'loc-1', name: 'Station 1 Conference Room', is_active: true },
  { id: 'loc-2', name: 'Training Center', is_active: true },
];

describe('EventForm', () => {
  const mockOnSubmit = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue(mockLocations as unknown as Location[]);
    vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockReset();
    vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockResolvedValue({
      roles: [],
      staffableEventTypes: [],
    });
    vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockReset();
    vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockResolvedValue(visibleTypesWith());
  });

  describe('Rendering', () => {
    it('should render all form sections', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(0);
      });

      const headings = screen.getAllByRole('heading', { level: 2 });
      const headingTexts = headings.map((h) => h.textContent);
      expect(headingTexts).toContain('Event Details');
      expect(headingTexts).toContain('Notifications');
      expect(headingTexts).toContain('Check-In Settings');
      expect(headingTexts).toContain('RSVP Settings');
      expect(headingTexts).toContain('Attendance');
      expect(headingTexts).toContain('Location');
      expect(headingTexts).toContain('Schedule');
    });

    // Nothing in the form can add a file, so the section appears only to list
    // files an event already has rather than to say none can be added.
    it('has no Attachments section on a new event', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await screen.findAllByRole('heading', { level: 2 });
      expect(screen.queryByText('Attachments')).not.toBeInTheDocument();
      expect(screen.queryByText(/can't be attached/i)).not.toBeInTheDocument();
    });

    it("lists an event's existing attachments when editing", () => {
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Hose drill',
            attachments: [
              {
                id: 'att-1',
                file_name: 'drill-plan.pdf',
                file_path: 'events/evt-1/drill-plan.pdf',
                file_size: 2048,
                file_type: 'application/pdf',
                uploaded_by: 'user-1',
                uploaded_at: '2026-10-01T12:00:00Z',
              },
            ],
          }}
        />
      );

      expect(screen.getByText('Attachments')).toBeInTheDocument();
      expect(screen.getByText('drill-plan.pdf')).toBeInTheDocument();
      expect(screen.queryByText(/can't be attached/i)).not.toBeInTheDocument();
    });

    it("names an attachment's type rather than printing its MIME type (W53-6)", () => {
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Hose drill',
            attachments: [
              {
                id: 'att-1',
                file_name: 'drill-plan.pdf',
                file_path: 'events/evt-1/drill-plan.pdf',
                file_size: 2048,
                file_type: 'application/pdf',
                uploaded_by: 'user-1',
                uploaded_at: '2026-10-01T12:00:00Z',
              },
            ],
          }}
        />
      );

      expect(screen.getByText(/· PDF$/)).toBeInTheDocument();
      expect(screen.queryByText(/application\/pdf/)).not.toBeInTheDocument();
    });

    it('should render submit and cancel buttons', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} submitLabel="Create Event" />);

      expect(screen.getByRole('button', { name: /create event/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
    });

    it('should use custom submit label', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} submitLabel="Save Changes" />);

      expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
    });

    it('should show Saving... when isSubmitting is true', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} isSubmitting={true} />);

      expect(screen.getByRole('button', { name: /saving\.\.\./i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /saving\.\.\./i })).toBeDisabled();
    });
  });

  describe('Accessible names (workflow review W18)', () => {
    // The start and end pickers both announced "Time hour", and the series
    // end date, the date to skip and the reminder picker had no name at all.
    it('names every schedule control a screen reader reaches', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} showRecurrence />);

      expect(screen.getByLabelText('Start time hour')).toBeInTheDocument();
      expect(screen.getByLabelText('End time hour')).toBeInTheDocument();
      expect(screen.getByLabelText('Add a reminder')).toBeInTheDocument();

      await user.click(screen.getByLabelText('Make this a recurring event'));
      // A visible <label>, not an aria-label: its text carries the required
      // marker, hence the prefix match.
      const seriesEnd = screen.getByLabelText(/^Series end date/);
      expect(seriesEnd).not.toHaveAttribute('aria-label');
      expect(seriesEnd).toHaveAttribute('aria-required', 'true');
      await user.type(screen.getByLabelText('Date to skip'), '2026-10-12');
      await user.click(screen.getByRole('button', { name: 'Add' }));
      expect(screen.getByRole('button', { name: 'Remove 2026-10-12' })).toBeInTheDocument();
    });
  });

  describe('Event Details Section', () => {
    it('should render title input', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const titleInput = screen.getByLabelText(/title/i);
      expect(titleInput).toBeInTheDocument();
      expect(titleInput).toBeRequired();
    });

    it('should render description textarea', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
    });

    it('should render event type dropdown with all options', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const typeSelect = screen.getByLabelText(/event type/i);
      expect(typeSelect).toBeInTheDocument();
    });
  });

  // A Training event's details are the training-event form's: on the Events
  // page EventComposer hands off to it (EventComposer.test.tsx), and the edit
  // page will draw it too. EventForm itself no longer carries a cut-down copy.
  describe('Training events', () => {
    beforeEach(() => {
      mockOnSubmit.mockReset();
      mockOnSubmit.mockResolvedValue(undefined);
    });

    it('draws no training details block and sends none', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await user.type(screen.getByLabelText(/title/i), 'Hose drill');
      await user.selectOptions(screen.getByLabelText(/event type/i), 'training');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });

      expect(screen.queryByText('Training details (optional)')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Training Type')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(1));
      const submitted = mockOnSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(submitted.event_type).toBe('training');
      expect(submitted).not.toHaveProperty('training_details');
    });

    it('no longer points an edit at the event page for training details', () => {
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          initialData={{ title: 'Hose drill', event_type: 'training' }}
        />
      );

      expect(screen.queryByText(/Training details are edited on the event page/)).not.toBeInTheDocument();
    });
  });

  describe('Schedule Section', () => {
    it('should render start and end datetime inputs', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/start date & time/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/end date & time/i)).toBeInTheDocument();
    });

    it('should render quick duration buttons', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByRole('button', { name: /1 hour/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /2 hours/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /4 hours/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /8 hours/i })).toBeInTheDocument();
    });
  });

  describe('Location Section', () => {
    it('should load and display locations', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByText('Station 1 Conference Room')).toBeInTheDocument();
        expect(screen.getByText('Training Center')).toBeInTheDocument();
      });
    });

    it('shows only room names when all facility rooms belong to one facility', async () => {
      vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue([
        {
          id: 'room-1',
          name: 'Quartermaster Storage — Volunteer Office — Station 1',
          facility_id: 'facility-1',
          facility_room_id: 'room-1',
          building: 'Station 1',
          address: '1 Main Street',
          is_active: true,
        },
        {
          id: 'room-2',
          name: 'Conference Room — Station 1',
          facility_id: 'facility-1',
          facility_room_id: 'room-2',
          is_active: true,
        },
      ] as unknown as Location[]);

      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const locationSelect = await screen.findByLabelText(/location/i, { selector: 'select' });
      const labels = Array.from((locationSelect as HTMLSelectElement).options).map((option) => option.text);
      expect(labels).toContain('Quartermaster Storage');
      expect(labels).toContain('Conference Room');
      expect(labels).not.toContain('Quartermaster Storage (Station 1) — 1 Main Street');
    });

    it('keeps room hierarchy when rooms span multiple facilities', async () => {
      vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue([
        {
          id: 'room-1',
          name: 'Storage — Office — Station 1',
          facility_id: 'facility-1',
          facility_room_id: 'room-1',
          is_active: true,
        },
        {
          id: 'room-2',
          name: 'Storage — Office — Station 2',
          facility_id: 'facility-2',
          facility_room_id: 'room-2',
          is_active: true,
        },
      ] as unknown as Location[]);

      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const locationSelect = await screen.findByLabelText(/location/i, { selector: 'select' });
      expect(locationSelect).toHaveTextContent('Storage — Office — Station 1');
      expect(locationSelect).toHaveTextContent('Storage — Office — Station 2');
    });

    // A facility room's location is named "Room — Facility" by the backend and
    // carries that facility as its building, so the label must not add it again.
    it("does not repeat a facility room's building when rooms span facilities", async () => {
      vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue([
        {
          id: 'room-1',
          name: 'Volunteer Office — Station 1 - Headquarters',
          facility_id: 'facility-1',
          facility_room_id: 'room-1',
          building: 'Station 1 - Headquarters',
          is_active: true,
        },
        {
          id: 'room-2',
          name: 'Day Room — Station 3 - Eastside',
          facility_id: 'facility-2',
          facility_room_id: 'room-2',
          building: 'Station 3 - Eastside',
          is_active: true,
        },
        { id: 'loc-3', name: 'Training Room', building: 'Annex', is_active: true },
      ] as unknown as Location[]);

      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const locationSelect = await screen.findByLabelText(/location/i, { selector: 'select' });
      await waitFor(() => expect((locationSelect as HTMLSelectElement).options.length).toBeGreaterThan(3));
      const labels = Array.from((locationSelect as HTMLSelectElement).options).map((option) => option.text);
      expect(labels).toContain('Volunteer Office — Station 1 - Headquarters');
      expect(labels).toContain('Day Room — Station 3 - Eastside');
      expect(labels).toContain('Training Room (Annex)');
    });

    it('should toggle between select and manual location modes', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByLabelText(/location/i)).toBeInTheDocument();
      });

      const user = userEvent.setup();
      const locationSelect = screen.getByLabelText(/location/i);
      await user.selectOptions(locationSelect, '__other__');

      await waitFor(() => {
        expect(screen.getByPlaceholderText(/city hall/i)).toBeInTheDocument();
      });
    });

    it('should fall back to text input when no locations are available', async () => {
      vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue([]);

      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByPlaceholderText(/station 1 conference room/i)).toBeInTheDocument();
      });
    });
  });

  describe('RSVP Settings', () => {
    it('hides only the deadline until a response is required', () => {
      // Capacity, guests and roster visibility apply to an event that merely
      // *accepts* RSVPs, so they stay available. Only a deadline is
      // meaningless without an expectation to be late for.
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.queryByLabelText(/rsvp deadline(?! time)/i)).not.toBeInTheDocument();
      expect(screen.getByLabelText(/max attendees/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/allow guests/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/who can see who's going/i)).toBeInTheDocument();
    });

    it('should show the deadline when Require RSVP is checked', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      const rsvpCheckbox = screen.getByLabelText(/require rsvp/i);
      await user.click(rsvpCheckbox);

      await waitFor(() => {
        expect(screen.getByLabelText(/rsvp deadline(?! time)/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/max attendees/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/allow guests/i)).toBeInTheDocument();
      });
    });

    it('asks for a deadline before creating an event that requires RSVPs', async () => {
      // The API refuses to create one without it (EventCreate.validate_dates),
      // so catching it here keeps the member on a form that says what to fix.
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/title/i), 'RSVP drill');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
      await user.click(screen.getByLabelText(/require rsvp/i));

      expect(screen.getByLabelText(/rsvp deadline\s*\*/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /create event/i }));

      expect(screen.getByLabelText(/rsvp deadline\s*\*/i)).toHaveAccessibleDescription(/Set an RSVP deadline/);
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('does not demand a deadline when editing, where the API does not either', async () => {
      mockOnSubmit.mockResolvedValue(undefined);
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          submitLabel="Save Changes"
          initialData={{ title: 'RSVP drill', requires_rsvp: true }}
        />
      );

      const user = userEvent.setup();
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });

      expect(screen.getByLabelText(/rsvp deadline(?! time)/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/rsvp deadline\s*\*/i)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ requires_rsvp: true }));
      });
    });

    it('keeps capacity and guests when Require RSVP is turned back off', async () => {
      // The submit path used to wipe max_attendees and allow_guests whenever
      // requires_rsvp was false, which silently uncapped a voluntary event and
      // revoked its guests on every save.
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/max attendees/i), '10');
      await user.click(screen.getByLabelText(/allow guests/i));
      await user.click(screen.getByLabelText(/require rsvp/i));
      await user.click(screen.getByLabelText(/require rsvp/i));

      expect(screen.getByLabelText(/max attendees/i)).toHaveValue(10);
      expect(screen.getByLabelText(/allow guests/i)).toBeChecked();
    });

    it('should show RSVP status options when RSVP is enabled', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await user.click(screen.getByLabelText(/require rsvp/i));

      await waitFor(() => {
        expect(screen.getByText('RSVP Status Options')).toBeInTheDocument();
        expect(screen.getByLabelText('Going')).toBeInTheDocument();
        expect(screen.getByLabelText('Not Going')).toBeInTheDocument();
        expect(screen.getByLabelText('Maybe')).toBeInTheDocument();
      });
    });
  });

  describe('Check-In Settings', () => {
    it('should render check-in window dropdown', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const checkinSelect = screen.getByLabelText(/check-in window/i);
      expect(checkinSelect).toBeInTheDocument();
    });

    it('should show the standard 60-minute lead time for flexible check-in', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/minutes before/i)).toHaveValue(60);
    });

    it('should shorten the lead time when a business meeting immediately precedes it', async () => {
      renderWithRouter(
        <EventForm
          initialData={{ start_datetime: '2026-08-13T18:00:00Z' }}
          userEvents={[
            {
              id: 'previous-meeting',
              title: 'Previous meeting',
              event_type: 'business_meeting',
              start_datetime: '2026-08-13T16:45:00Z',
              end_datetime: '2026-08-13T17:45:00Z',
            },
          ]}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      await waitFor(() => expect(screen.getByLabelText(/minutes before/i)).toHaveValue(15));
    });

    it('should derive the lead time from the gap when the preceding meeting is back-to-back', async () => {
      renderWithRouter(
        <EventForm
          initialData={{ start_datetime: '2026-08-13T18:00:00Z' }}
          userEvents={[
            {
              id: 'previous-meeting',
              title: 'Previous meeting',
              event_type: 'business_meeting',
              start_datetime: '2026-08-13T17:00:00Z',
              end_datetime: '2026-08-13T18:00:00Z',
            },
          ]}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      // Gap of 0 — check-in must not open during the earlier meeting at all.
      await waitFor(() => expect(screen.getByLabelText(/minutes before/i)).toHaveValue(0));
    });

    it('should derive the lead time from the gap when it is under 15 minutes', async () => {
      renderWithRouter(
        <EventForm
          initialData={{ start_datetime: '2026-08-13T18:00:00Z' }}
          userEvents={[
            {
              id: 'previous-meeting',
              title: 'Previous meeting',
              event_type: 'business_meeting',
              start_datetime: '2026-08-13T16:50:00Z',
              end_datetime: '2026-08-13T17:50:00Z',
            },
          ]}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      // Gap of 10 minutes — lead is the gap, not the 15-minute standard.
      await waitFor(() => expect(screen.getByLabelText(/minutes before/i)).toHaveValue(10));
    });

    it('should cap the shortened lead time at 15 minutes for larger gaps', async () => {
      renderWithRouter(
        <EventForm
          initialData={{ start_datetime: '2026-08-13T18:00:00Z' }}
          userEvents={[
            {
              id: 'previous-meeting',
              title: 'Previous meeting',
              event_type: 'business_meeting',
              start_datetime: '2026-08-13T16:30:00Z',
              end_datetime: '2026-08-13T17:30:00Z',
            },
          ]}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      // Gap of 30 minutes — the shortened standard (15) applies, not the gap.
      await waitFor(() => expect(screen.getByLabelText(/minutes before/i)).toHaveValue(15));
    });

    it('should keep the standard 60-minute lead when no meeting precedes within the hour', async () => {
      renderWithRouter(
        <EventForm
          initialData={{ start_datetime: '2026-08-13T18:00:00Z' }}
          userEvents={[
            {
              id: 'distant-meeting',
              title: 'Distant meeting',
              event_type: 'business_meeting',
              start_datetime: '2026-08-13T15:00:00Z',
              end_datetime: '2026-08-13T16:00:00Z',
            },
          ]}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      await waitFor(() => expect(screen.getByLabelText(/minutes before/i)).toHaveValue(60));
    });

    it('should show window options when Window type is selected', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      const checkinSelect = screen.getByLabelText(/check-in window/i);
      await user.selectOptions(checkinSelect, 'window');

      await waitFor(() => {
        expect(screen.getByLabelText(/minutes before/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/minutes after/i)).toBeInTheDocument();
      });
    });

    it('should render require checkout checkbox', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/require manual check-out/i)).toBeInTheDocument();
    });
  });

  describe('Recruitment events', () => {
    /** The type picker regroups once org settings load: recruitment is not a
     *  visible type, so it moves into the "Other" optgroup. Selecting before
     *  that re-render lands on the pre-fetch option list and is discarded. */
    const selectRecruitment = async (user: ReturnType<typeof userEvent.setup>) => {
      await screen.findByRole('group', { name: 'Other' });
      await user.selectOptions(screen.getByLabelText(/event type/i), 'recruitment');
    };

    const guestSignIn = () => screen.getByLabelText(/allow guest \(non-member\) sign-in/i);
    const createsProspect = () => screen.getByLabelText(/add guests to the prospective members pipeline/i);

    it('turns both guest sign-in switches on for a new recruitment event', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await selectRecruitment(userEvent.setup());

      await waitFor(() => {
        expect(guestSignIn()).toBeChecked();
        expect(createsProspect()).toBeChecked();
      });
      // The default is stated, not silent.
      expect(screen.getByText(/will have it recorded on their application/i)).toBeInTheDocument();
    });

    it('withdraws its own defaults when the type changes away again', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await selectRecruitment(user);
      await waitFor(() => expect(guestSignIn()).toBeChecked());

      await user.selectOptions(screen.getByLabelText(/event type/i), 'social');

      await waitFor(() => expect(guestSignIn()).not.toBeChecked());
    });

    it('leaves a hand-set guest choice alone when the type changes', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await screen.findByRole('group', { name: 'Other' });
      await user.click(guestSignIn());
      await waitFor(() => expect(guestSignIn()).toBeChecked());

      await user.selectOptions(screen.getByLabelText(/event type/i), 'recruitment');
      await user.selectOptions(screen.getByLabelText(/event type/i), 'social');

      // Auto-defaults never applied, so nothing may be withdrawn either.
      expect(guestSignIn()).toBeChecked();
    });

    it('does not change guest settings on an event that already exists', async () => {
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="event-1"
          initialData={{
            title: 'Standing open house',
            event_type: 'social',
            start_datetime: '2026-09-01T18:00:00Z',
            end_datetime: '2026-09-01T20:00:00Z',
            allow_guest_check_in: false,
            guest_check_in_creates_prospect: false,
          }}
        />
      );

      const user = userEvent.setup();
      await selectRecruitment(user);

      expect(guestSignIn()).not.toBeChecked();
      expect(await screen.findByRole('button', { name: /enable guest sign-in/i })).toBeInTheDocument();
    });

    it('turns on both switches from the prompt when they are off', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await selectRecruitment(user);
      await waitFor(() => expect(guestSignIn()).toBeChecked());

      await user.click(guestSignIn());
      await waitFor(() => expect(guestSignIn()).not.toBeChecked());

      await user.click(await screen.findByRole('button', { name: /enable guest sign-in/i }));

      await waitFor(() => {
        expect(guestSignIn()).toBeChecked();
        expect(createsProspect()).toBeChecked();
      });
      expect(screen.queryByRole('button', { name: /enable guest sign-in/i })).not.toBeInTheDocument();
    });

    it('does not prompt for other event types', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await screen.findByRole('group', { name: 'Other' });
      await user.selectOptions(screen.getByLabelText(/event type/i), 'social');

      expect(screen.queryByRole('button', { name: /enable guest sign-in/i })).not.toBeInTheDocument();
    });
  });

  describe('Notifications Section', () => {
    it('defaults mandatory events to all-member reminders', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await user.click(screen.getByLabelText(/mandatory attendance/i));

      expect(screen.getByLabelText(/who should receive reminders/i)).toHaveValue('all');
    });

    it('should remind signed-up members by default', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/who should receive reminders/i)).toHaveValue('going');
    });

    it('should show reminder schedule when reminders enabled', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByText(/reminder schedule/i)).toBeInTheDocument();
    });

    it('should hide reminder schedule when reminders disabled', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await user.selectOptions(screen.getByLabelText(/who should receive reminders/i), 'none');

      await waitFor(() => {
        expect(screen.queryByText(/reminder schedule/i)).not.toBeInTheDocument();
      });
    });
  });

  describe('Attendance Section', () => {
    it('should render mandatory checkbox', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/mandatory attendance/i)).toBeInTheDocument();
    });

    it('should render attendance section with mandatory checkbox', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const heading = screen.getAllByRole('heading', { level: 2 }).find((h) => h.textContent?.includes('Attendance'));
      expect(heading).toBeInTheDocument();
      expect(screen.getByLabelText(/mandatory attendance/i)).toBeInTheDocument();
    });

    it('allows multiple mandatory member types to be selected', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      expect(screen.queryByText('Mandatory for')).not.toBeInTheDocument();

      await user.click(screen.getByLabelText(/mandatory attendance/i));

      expect(screen.getByText('Mandatory for')).toBeInTheDocument();
      expect(screen.getByLabelText('Active Member')).toBeInTheDocument();
      expect(screen.getByLabelText('Cadet')).toBeInTheDocument();

      await user.click(screen.getByLabelText('Active Member'));
      await user.click(screen.getByLabelText('Cadet'));

      expect(screen.getByLabelText('Active Member')).toBeChecked();
      expect(screen.getByLabelText('Cadet')).toBeChecked();
    });

    it('requires a member type for mandatory attendance', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      await user.click(screen.getByLabelText(/mandatory attendance/i));
      await user.type(screen.getByLabelText(/title/i), 'Required drill');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
      await user.click(screen.getByRole('button', { name: /create event/i }));

      expect(screen.getByLabelText('Cadet')).toHaveAccessibleDescription(
        'Select at least one member type, or choose All members.'
      );
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });
  });

  // The backend reads a mandatory event with no member types as every member;
  // the form now offers that as a choice instead of refusing an empty list
  // (owner decision, 2026-11-10).
  describe('Mandatory for: All members', () => {
    beforeEach(() => {
      mockOnSubmit.mockReset();
      mockOnSubmit.mockResolvedValue(undefined);
    });

    const fillRequired = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(screen.getByLabelText(/title/i), 'Required drill');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
    };

    it('offers All members beside Only these member types, opening on the narrower choice', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await user.click(screen.getByLabelText(/mandatory attendance/i));

      const group = screen.getByRole('group', { name: 'Mandatory for' });
      expect(within(group).getByRole('radio', { name: 'All members' })).not.toBeChecked();
      expect(within(group).getByRole('radio', { name: 'Only these member types' })).toBeChecked();
      expect(within(group).getByText('Select one or more member types required to attend.')).toBeInTheDocument();
      await user.click(within(group).getByRole('radio', { name: 'All members' }));
      expect(within(group).queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('creates an event mandatory for every member with no member types', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await fillRequired(user);
      await user.click(screen.getByLabelText(/mandatory attendance/i));
      await user.click(screen.getByLabelText('Active Member'));
      await user.click(screen.getByRole('radio', { name: 'All members' }));
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(1));
      const submitted = mockOnSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(submitted.is_mandatory).toBe(true);
      // A create leaves the key out; the tick behind All members is not sent.
      expect(submitted.mandatory_membership_types).toBeUndefined();
    });

    it('keeps the ticks when All members is chosen and then undone', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await fillRequired(user);
      await user.click(screen.getByLabelText(/mandatory attendance/i));
      await user.click(screen.getByLabelText('Cadet'));
      await user.click(screen.getByRole('radio', { name: 'All members' }));
      await user.click(screen.getByRole('radio', { name: 'Only these member types' }));

      expect(screen.getByLabelText('Cadet')).toBeChecked();
      await user.click(screen.getByRole('button', { name: /create event/i }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(1));
      expect(mockOnSubmit.mock.calls[0]?.[0]).toMatchObject({ mandatory_membership_types: ['cadet'] });
    });

    it('puts the refusal under Mandatory for and focuses its first box', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await fillRequired(user);
      await user.click(screen.getByLabelText(/mandatory attendance/i));
      await user.click(screen.getByRole('button', { name: /create event/i }));

      const first = screen.getByLabelText('Cadet');
      expect(first).toHaveAccessibleDescription('Select at least one member type, or choose All members.');
      expect(first).toHaveAttribute('aria-invalid', 'true');
      await waitFor(() => expect(first).toHaveFocus());
      expect(mockOnSubmit).not.toHaveBeenCalled();

      // Choosing All members answers it.
      await user.click(screen.getByRole('radio', { name: 'All members' }));
      expect(
        within(screen.getByRole('group', { name: 'Mandatory for' })).queryByText(
          'Select at least one member type, or choose All members.'
        )
      ).not.toBeInTheDocument();
    });

    it('sends an empty list when an edit widens saved member types to All members', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          submitLabel="Save Changes"
          initialData={{
            title: 'Monday drill',
            event_type: 'other',
            start_datetime: '2026-04-01T22:00:00Z',
            end_datetime: '2026-04-01T23:00:00Z',
            is_mandatory: true,
            mandatory_membership_types: ['active'],
          }}
        />
      );

      expect(screen.getByRole('radio', { name: 'Only these member types' })).toBeChecked();
      await user.click(screen.getByRole('radio', { name: 'All members' }));
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      // Left out, the update would keep ['active'] behind a success toast.
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(1));
      expect(mockOnSubmit.mock.calls[0]?.[0]).toMatchObject({ is_mandatory: true, mandatory_membership_types: [] });
    });

    // Administrative is a membership class, not a tier: as an event's member
    // type it canonicalizes to regular, and required every regular member.
    it('leaves Administrative out of the built-in list used when the department’s cannot load', async () => {
      vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockReset();
      vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await user.click(screen.getByLabelText(/mandatory attendance/i));

      expect(screen.getByLabelText('Active')).toBeInTheDocument();
      expect(screen.getByLabelText('Probationary')).toBeInTheDocument();
      expect(screen.queryByLabelText('Administrative')).not.toBeInTheDocument();
    });
  });

  describe('Form Submission', () => {
    it('should call onSubmit with form data', async () => {
      mockOnSubmit.mockResolvedValue(undefined);

      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();

      // Fill required fields
      await user.type(screen.getByLabelText(/title/i), 'Test Event');

      const startInput = screen.getByLabelText(/start date & time/i);
      fireEvent.change(startInput, { target: { value: '2026-04-01' } });

      const endInput = screen.getByLabelText(/end date & time/i);
      fireEvent.change(endInput, { target: { value: '2026-04-01' } });

      // Submit form
      const submitButton = screen.getByRole('button', { name: /create event/i });
      await user.click(submitButton);

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Test Event',
          })
        );
      });
    });

    it('should show error when end date is before start date', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/title/i), 'Test Event');

      const startInput = screen.getByLabelText(/start date & time/i);
      fireEvent.change(startInput, { target: { value: '2026-04-02' } });

      const endInput = screen.getByLabelText(/end date & time/i);
      fireEvent.change(endInput, { target: { value: '2026-04-01' } });

      const submitButton = screen.getByRole('button', { name: /create event/i });
      await user.click(submitButton);

      // On the field it is about, tied to it, as well as in the summary (forms review F-4),
      // which is not announced: the focused field reads it out (forms batch 17).
      await waitFor(() => {
        expect(endInput).toHaveAccessibleDescription('End must be after the start.');
      });
      expect(endInput).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getAllByText('End must be after the start.')).toHaveLength(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('should call onCancel when cancel button is clicked', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();
      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      await user.click(cancelButton);

      expect(mockOnCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('Finalized attendance', () => {
    // A finalized training event in a department with one listed category.
    const finalized = {
      title: 'Ladder drill',
      event_type: 'training' as const,
      custom_category: 'drills',
      start_datetime: '2026-09-12T13:00:00Z',
      end_datetime: '2026-09-12T16:00:00Z',
      check_in_window_type: 'window' as const,
      check_in_minutes_before: 30,
      check_in_minutes_after: 15,
      require_checkout: false,
      allow_guest_check_in: false,
    };

    beforeEach(() => {
      mockOnSubmit.mockReset();
      mockOnSubmit.mockResolvedValue(undefined);
      vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockResolvedValue(
        visibleTypesWith([{ value: 'drills', label: 'Drills', color: '#991b1b' }])
      );
    });

    const renderLocked = (props: Partial<ComponentProps<typeof EventForm>> = {}) =>
      renderWithRouter(
        <EventForm
          initialData={finalized}
          editingEventId="evt-1"
          attendanceLocked
          submitLabel="Save Changes"
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          {...props}
        />
      );

    it('explains which settings are locked and why', async () => {
      renderLocked();

      expect(await screen.findByText(/attendance for this event is finalized/i)).toBeInTheDocument();
      expect(screen.getByText(/credited hours were calculated from them/i)).toBeInTheDocument();
      expect(screen.getByText(/reopens it from the event page/i)).toBeInTheDocument();
      expect(screen.queryByText(/later events in the series/i)).not.toBeInTheDocument();
    });

    it('points a recurring series at an occurrence that is still open', async () => {
      renderLocked({ initialRecurrence: { is_recurring: true } });

      expect(await screen.findByText(/edit one whose attendance is still open/i)).toBeInTheDocument();
    });

    it('disables the type, category, schedule and check-in rule controls', async () => {
      renderLocked();

      expect(await screen.findByLabelText(/^category$/i)).toBeDisabled();
      expect(screen.getByLabelText(/event type/i)).toBeDisabled();
      for (const label of [/start date & time/i, /end date & time/i, /^start time hour$/i, /^end time minute$/i]) {
        expect(screen.getByLabelText(label)).toBeDisabled();
      }
      expect(screen.getByRole('button', { name: /^1 hour$/i })).toBeDisabled();
      expect(screen.getByLabelText(/check-in window/i)).toBeDisabled();
      expect(screen.getByLabelText(/minutes before start/i)).toBeDisabled();
      expect(screen.getByLabelText(/minutes after end/i)).toBeDisabled();
      expect(screen.getByLabelText(/require manual check-out/i)).toBeDisabled();
    });

    it('leaves the title, description and guest sign-in editable', async () => {
      renderLocked();

      expect(await screen.findByLabelText(/^title/i)).toBeEnabled();
      expect(screen.getByLabelText(/^description$/i)).toBeEnabled();
      expect(screen.getByLabelText(/allow guest \(non-member\) sign-in/i)).toBeEnabled();
    });

    it('still saves', async () => {
      const user = userEvent.setup();
      renderLocked();

      const title = await screen.findByLabelText(/^title/i);
      await user.clear(title);
      await user.type(title, 'Ladder drill (corrected)');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ladder drill (corrected)' }));
      });
    });

    it('disables the control behind every field the edit page leaves out', async () => {
      // Keyed by the list itself: a field added there fails to compile here
      // until its control is named, and then fails the test until it is locked.
      const controlFor: Record<(typeof ATTENDANCE_LOCKED_EVENT_FIELDS)[number], RegExp> = {
        start_datetime: /start date & time/i,
        end_datetime: /end date & time/i,
        event_type: /event type/i,
        custom_category: /^category$/i,
        check_in_window_type: /check-in window/i,
        check_in_minutes_before: /minutes before start/i,
        check_in_minutes_after: /minutes after end/i,
        require_checkout: /require manual check-out/i,
        volunteer_setup_minutes: /^volunteer setup$/i,
      };
      // The setup time is offered only for a type that can have a signup sheet.
      vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockResolvedValue({
        roles: [],
        staffableEventTypes: [finalized.event_type],
      });
      renderLocked();
      await screen.findByLabelText(/^category$/i);
      await screen.findByLabelText(/^volunteer setup$/i);

      for (const field of ATTENDANCE_LOCKED_EVENT_FIELDS) {
        expect(screen.getByLabelText(controlFor[field]), field).toBeDisabled();
      }
    });

    it('tells a screen reader why each locked control is unavailable', async () => {
      renderLocked();

      expect(await screen.findByLabelText(/^category$/i)).toHaveAccessibleDescription(
        /credited hours were calculated from them/i
      );
      expect(screen.getByLabelText(/event type/i)).toHaveAccessibleDescription(
        /credited hours were calculated from them/i
      );
      expect(screen.getByRole('group', { name: /schedule, locked while attendance is finalized/i })).toBeDisabled();
      expect(
        screen.getByRole('group', { name: /check-in rules, locked while attendance is finalized/i })
      ).toBeDisabled();
    });

    it('saves an event that ends in the hour the clocks fall back', async () => {
      // 01:00 EDT to 01:00 EST: one real hour that the pickers show as zero.
      // Its times are locked, so nothing the user can reach would clear an
      // end-before-start error.
      const user = userEvent.setup();
      renderLocked({
        initialData: { ...finalized, start_datetime: '2026-11-01T05:00:00Z', end_datetime: '2026-11-01T06:00:00Z' },
      });

      const title = await screen.findByLabelText(/^title/i);
      await user.clear(title);
      await user.type(title, 'Night drill (corrected)');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Night drill (corrected)' }));
      });
      expect(screen.queryByText(/end date must be after start date/i)).not.toBeInTheDocument();
    });

    it('shows a category no longer on the list by its stored value rather than None', async () => {
      renderLocked({ initialData: { ...finalized, custom_category: 'retired_category' } });

      expect(await screen.findByLabelText(/^category$/i)).toHaveValue('retired_category');
    });

    it.each([
      ['lists no categories', () => Promise.resolve(visibleTypesWith([]))],
      ['cannot load its categories', () => Promise.reject(new Error('offline'))],
    ])('shows a stored category when the department %s', async (_case, settings) => {
      // The save carries the stored category either way, so it has to be on
      // screen, and choosing None must not take away the way back to it.
      vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockImplementation(settings);
      const user = userEvent.setup();
      renderLocked({ attendanceLocked: false, initialData: { ...finalized, custom_category: 'retired_category' } });

      await waitFor(() => {
        expect(apiModule.eventService.getVisibleEventTypesWithCategories).toHaveBeenCalled();
      });
      const category = await screen.findByLabelText(/^category$/i);
      expect(category).toHaveValue('retired_category');
      expect(category).toBeEnabled();

      await user.selectOptions(category, '');
      expect(screen.getByLabelText(/^category$/i)).toHaveValue('');
      await user.selectOptions(screen.getByLabelText(/^category$/i), 'retired_category');
      expect(screen.getByLabelText(/^category$/i)).toHaveValue('retired_category');
    });

    it('locks nothing on an event whose attendance is open', async () => {
      renderLocked({ attendanceLocked: false });

      expect(await screen.findByLabelText(/^category$/i)).toBeEnabled();
      expect(screen.getByLabelText(/event type/i)).toBeEnabled();
      expect(screen.getByLabelText(/start date & time/i)).toBeEnabled();
      expect(screen.getByLabelText(/check-in window/i)).toBeEnabled();
      expect(screen.queryByText(/attendance for this event is finalized/i)).not.toBeInTheDocument();
    });
  });

  describe('Initial Data', () => {
    it('should pre-fill form with initial data', async () => {
      renderWithRouter(
        <EventForm
          initialData={{
            title: 'Existing Event',
            event_type: 'social',
            is_mandatory: true,
            requires_rsvp: true,
          }}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />
      );

      await waitFor(() => {
        expect(screen.getByLabelText(/title/i)).toHaveValue('Existing Event');
        expect(screen.getByLabelText(/event type/i)).toHaveValue('social');
        expect(screen.getByLabelText(/mandatory attendance/i)).toBeChecked();
        expect(screen.getByLabelText(/require rsvp/i)).toBeChecked();
      });
    });
  });

  describe('Accessibility', () => {
    it('should have proper form labels', () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/title/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/event type/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/start date & time/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/end date & time/i)).toBeInTheDocument();
    });

    // Tied to the field it is about, which focus reaches; a live banner
    // repeating it made a screen reader say it twice (forms batch 17).
    it('ties a validation message to its field rather than announcing it again', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/title/i), 'Test');

      const startInput = screen.getByLabelText(/start date & time/i);
      fireEvent.change(startInput, { target: { value: '2026-04-02' } });

      const endInput = screen.getByLabelText(/end date & time/i);
      fireEvent.change(endInput, { target: { value: '2026-04-01' } });

      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(endInput).toHaveFocus());
      expect(endInput).toHaveAttribute('aria-invalid', 'true');
      expect(endInput).toHaveAccessibleDescription('End must be after the start.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('Organizer pickers', () => {
    const roster = [
      { id: 'u-olive', first_name: 'Olive', last_name: 'Organizer', username: 'olive', status: 'active' },
      { id: 'u-alex', first_name: 'Alex', last_name: 'Alternate', username: 'alex', status: 'probationary' },
      { id: 'u-rita', first_name: 'Rita', last_name: 'Retired', username: 'rita', status: 'retired' },
    ];

    beforeEach(() => {
      vi.mocked(apiModule.userService.getUsers).mockReset();
      vi.mocked(apiModule.userService.getUsers).mockResolvedValue(
        roster as unknown as Awaited<ReturnType<typeof apiModule.userService.getUsers>>
      );
      mockOnSubmit.mockReset();
      mockOnSubmit.mockResolvedValue(undefined);
    });

    const fillRequired = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(screen.getByLabelText(/title/i), 'Drill Night');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
    };

    it('is not offered unless asked for, and sends no organizer keys', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const user = userEvent.setup();
      await fillRequired(user);

      expect(screen.queryByLabelText(/^organizer/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      const payload = mockOnSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('organizer_id');
      expect(apiModule.userService.getUsers).not.toHaveBeenCalled();
    });

    it('offers active and probationary members, and omits the organizer left on the default', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} showOrganizerPickers />);
      const user = userEvent.setup();

      const organizer = await screen.findByLabelText(/^organizer/i);
      await waitFor(() => expect(screen.getAllByRole('option', { name: 'Alex Alternate' }).length).toBeGreaterThan(0));
      expect(screen.queryByRole('option', { name: 'Rita Retired' })).not.toBeInTheDocument();
      expect(organizer).toHaveValue('');

      await fillRequired(user);
      await user.selectOptions(screen.getByLabelText(/^alternate/i), 'u-alex');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ organizer_id: undefined, alternate_organizer_id: 'u-alex' })
        )
      );
    });

    it('sends a chosen organizer, and drops an alternate who becomes the organizer', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} showOrganizerPickers />);
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getAllByRole('option', { name: 'Olive Organizer' }).length).toBeGreaterThan(0));

      await fillRequired(user);
      await user.selectOptions(screen.getByLabelText(/^alternate/i), 'u-olive');
      await user.selectOptions(screen.getByLabelText(/^organizer/i), 'u-olive');

      expect(screen.getByLabelText(/^alternate/i)).toHaveValue('');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ organizer_id: 'u-olive', alternate_organizer_id: undefined })
        )
      );
    });
  });

  // The update path reads an omitted key as "leave alone", so an edit that
  // left out what the user emptied kept the old value behind a success toast
  // (CLAUDE.md pitfall #1). A create still omits blanks.
  describe('clearing a field', () => {
    const stored: ComponentProps<typeof EventForm>['initialData'] = {
      title: 'Monday drill',
      event_type: 'other',
      description: 'Bring turnout gear',
      custom_category: 'drill',
      location_id: 'loc-1',
      location_details: 'Bay 2',
      start_datetime: '2026-04-01T22:00:00Z',
      end_datetime: '2026-04-01T23:00:00Z',
      requires_rsvp: true,
      rsvp_deadline: '2026-04-01T12:00:00Z',
      max_attendees: 20,
    };

    beforeEach(() => {
      mockOnSubmit.mockReset();
      mockOnSubmit.mockResolvedValue(undefined);
    });

    const renderEdit = (initialData = stored) =>
      renderWithRouter(
        <EventForm
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
          editingEventId="evt-1"
          submitLabel="Save Changes"
          initialData={initialData}
        />
      );

    const sent = () => mockOnSubmit.mock.calls[0]?.[0] as Record<string, unknown>;

    it('sends each emptied field as null when editing', async () => {
      renderEdit();
      const user = userEvent.setup();
      await screen.findByRole('option', { name: 'Station 1 Conference Room' });

      await user.clear(screen.getByLabelText(/description/i));
      await user.clear(screen.getByLabelText(/additional directions/i));
      await user.clear(screen.getByLabelText(/max attendees/i));
      await user.selectOptions(screen.getByLabelText(/^category$/i), '');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(sent()).toMatchObject({
        description: null,
        location_details: null,
        max_attendees: null,
        custom_category: null,
        location_id: 'loc-1',
        location: null,
      });
    });

    it('clears the RSVP deadline when Require RSVP is turned off', async () => {
      renderEdit();
      const user = userEvent.setup();

      await user.click(screen.getByLabelText(/require rsvp/i));
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(sent()).toMatchObject({ requires_rsvp: false, rsvp_deadline: null });
    });

    it('clears the listed location when switching to Other', async () => {
      renderEdit();
      const user = userEvent.setup();
      await screen.findByRole('option', { name: 'Station 1 Conference Room' });

      await user.selectOptions(screen.getByLabelText(/^location$/i), '__other__');
      await user.type(screen.getByLabelText(/location name/i), 'City Hall');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(sent()).toMatchObject({ location_id: null, location: 'City Hall' });
    });

    it('clears the free-text location when switching to a listed one', async () => {
      renderEdit({ ...stored, location_id: undefined, location: 'City Hall' });
      const user = userEvent.setup();
      await screen.findByRole('option', { name: 'Training Center' });

      await user.selectOptions(screen.getByLabelText(/^location$/i), 'loc-2');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(sent()).toMatchObject({ location_id: 'loc-2', location: null });
    });

    it('clears the location when it is unselected', async () => {
      renderEdit();
      const user = userEvent.setup();
      await screen.findByRole('option', { name: 'Station 1 Conference Room' });

      await user.selectOptions(screen.getByLabelText(/^location$/i), '');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(sent()).toMatchObject({ location_id: null, location: null });
    });

    it('still leaves blank fields out when creating', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/title/i), 'Bare');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      for (const field of [
        'description',
        'location_id',
        'location',
        'location_details',
        'rsvp_deadline',
        'max_attendees',
        'custom_category',
      ]) {
        expect(sent()[field]).toBeUndefined();
      }
    });
  });

  // Create Event crashed the whole Events hub when this lookup answered 200
  // with a body that was not the settings shape (a captive portal's HTML page):
  // `visibleTypes.includes` ran on undefined. It now gets the same fallback a
  // failed request already had — every event type offered.
  describe('a visible-types response that is not its declared shape', () => {
    it('keeps every event type on offer instead of crashing', async () => {
      const lookup = vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories);
      // Once, and asserted consumed below, so it cannot leak into a later test.
      lookup.mockResolvedValueOnce('<html>Sign in to Wi-Fi</html>' as never);
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => expect(lookup).toHaveBeenCalled());
      expect(await screen.findByRole('heading', { name: 'Event Details', level: 2 })).toBeInTheDocument();
      expect(screen.getAllByText('Business Meeting').length).toBeGreaterThan(0);
    });
  });

  // Forms batch 17: the focused field reads its refusal out through its
  // description, so a live summary repeating it made a screen reader say it
  // twice. Only a refusal no field owns is announced.
  describe('a refusal is announced once', () => {
    /** Everything a screen reader is told without moving to it. */
    const announcedText = () =>
      (['alert', 'status', 'log'] as const)
        .flatMap((role) => screen.queryAllByRole(role))
        .map((region) => region.textContent ?? '')
        .join('\n');

    async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText(/title/i), 'Test Event');
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
    }

    it('leaves a refused save to the focused field', async () => {
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const user = userEvent.setup();
      fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
      fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
      await user.click(screen.getByRole('button', { name: /create event/i }));

      const title = screen.getByLabelText(/title/i);
      await waitFor(() => expect(title).toHaveFocus());
      expect(title).toHaveAccessibleDescription(/Enter a title for the event\./);
      expect(announcedText()).not.toContain('Enter a title for the event.');
      // Still on screen in the summary, for whoever reads the form from the top.
      expect(screen.getAllByText('Enter a title for the event.')).toHaveLength(2);
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('leaves a mapped 422 to the focused field', async () => {
      mockOnSubmit.mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'title', message: 'String should have at most 200 characters' }] },
        },
      });
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const user = userEvent.setup();
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /create event/i }));

      const title = screen.getByLabelText(/title/i);
      await waitFor(() => expect(title).toHaveFocus());
      expect(title).toHaveAccessibleDescription(/Title is too long/);
      expect(announcedText()).not.toContain('Title is too long');
    });

    it('announces the part of a 422 no field owns, and only that part', async () => {
      mockOnSubmit.mockRejectedValueOnce({
        response: {
          status: 422,
          data: {
            detail: [
              { field: 'title', message: 'String should have at most 200 characters' },
              { field: 'nothing_here', message: 'The event could not be filed.' },
            ],
          },
        },
      });
      renderWithRouter(<EventForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      const user = userEvent.setup();
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /create event/i }));

      const title = screen.getByLabelText(/title/i);
      await waitFor(() => expect(title).toHaveFocus());
      expect(screen.getByRole('alert')).toHaveTextContent('The event could not be filed.');
      expect(announcedText()).not.toContain('Title is too long');
    });
  });
});
