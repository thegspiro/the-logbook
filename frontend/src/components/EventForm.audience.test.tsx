/**
 * Who a restricted event is for, and how members attend, as the event form
 * sets them (owner decisions, 2026-12-19).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { EventForm } from './EventForm';
import * as apiModule from '../services/api';
import type { Location } from '../services/api';
import type { EventCreate, EventType } from '../types/event';
import type { User } from '../types/user';

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('../services/api', () => ({
  eventService: {
    getVisibleEventTypesWithCategories: vi.fn(),
    getFallbackPositionOptions: vi.fn(),
  },
  locationsService: {
    getLocations: vi.fn(),
  },
  userService: {
    getUsers: vi.fn(),
  },
  eventRequestService: {
    getStaffingVocabulary: vi.fn(),
  },
}));

const mockPermissions = new Set<string>();
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: { id: string }; checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ user: { id: 'me' }, checkPermission: (p: string) => mockPermissions.has(p) }),
}));

const POSITIONS = [
  { id: 'pos-board', name: 'Board of Directors', slug: 'board' },
  { id: 'pos-chief', name: 'Assistant Chief', slug: 'assistant_chief' },
];
const MEMBERS = [
  { id: 'm-ada', first_name: 'Ada', last_name: 'Lane', username: 'ada', status: 'active' },
  { id: 'm-bo', first_name: 'Bo', last_name: 'Reyes', username: 'bo', status: 'active' },
  { id: 'm-cy', first_name: 'Cy', last_name: 'Moss', username: 'cy', status: 'suspended' },
  { id: 'm-dee', first_name: 'Dee', last_name: 'Park', username: 'dee', status: 'deceased' },
] as unknown as User[];

const submitted = (onSubmit: ReturnType<typeof vi.fn>): EventCreate => onSubmit.mock.calls[0]?.[0] as EventCreate;

const fillRequired = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/title/i), 'Board meeting');
  fireEvent.change(screen.getByLabelText(/start date & time/i), { target: { value: '2026-04-01' } });
  fireEvent.change(screen.getByLabelText(/end date & time/i), { target: { value: '2026-04-01' } });
};

describe('EventForm audience and attendance mode', () => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockPermissions.clear();
    mockPermissions.add('events.manage');
    onSubmit.mockReset();
    onSubmit.mockResolvedValue(undefined);
    vi.mocked(apiModule.locationsService.getLocations).mockReset();
    vi.mocked(apiModule.locationsService.getLocations).mockResolvedValue([
      { id: 'loc-1', name: 'Station 1 Conference Room', is_active: true },
    ] as unknown as Location[]);
    vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockReset();
    vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockResolvedValue({
      roles: [],
      staffableEventTypes: [],
    });
    vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockReset();
    vi.mocked(apiModule.eventService.getVisibleEventTypesWithCategories).mockResolvedValue({
      visible_event_types: ['business_meeting', 'other'] as EventType[],
      custom_event_categories: [],
      visible_custom_categories: [],
      membership_types: [],
    });
    vi.mocked(apiModule.eventService.getFallbackPositionOptions).mockReset();
    vi.mocked(apiModule.eventService.getFallbackPositionOptions).mockResolvedValue(POSITIONS);
    vi.mocked(apiModule.userService.getUsers).mockReset();
    vi.mocked(apiModule.userService.getUsers).mockResolvedValue(MEMBERS);
  });

  describe('restricting a new event', () => {
    it('loads nothing until the event is restricted, then sends its positions and members', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await fillRequired(user);

      expect(apiModule.eventService.getFallbackPositionOptions).not.toHaveBeenCalled();
      await user.click(screen.getByLabelText(/only invited members/i));
      await user.click(await screen.findByLabelText('Board of Directors'));
      await user.selectOptions(await screen.findByLabelText('Also invite'), 'm-bo');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({
        is_restricted: true,
        audience_position_ids: ['pos-board'],
        audience_added_member_ids: ['m-bo'],
        audience_removed_member_ids: [],
      });
    });

    it('does not offer a member already left out as one to invite', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await user.click(screen.getByLabelText(/only invited members/i));
      await user.selectOptions(await screen.findByLabelText('Leave out'), 'm-ada');

      const invite = screen.getByLabelText('Also invite');
      expect(within(invite).queryByRole('option', { name: 'Ada Lane' })).not.toBeInTheDocument();
      expect(within(invite).getByRole('option', { name: 'Bo Reyes' })).toBeInTheDocument();
    });

    it('offers no volunteer signup sheet once the event is restricted', async () => {
      vi.mocked(apiModule.eventRequestService.getStaffingVocabulary).mockResolvedValue({
        roles: [{ value: 'greeter', label: 'Greeter' }],
        staffableEventTypes: ['business_meeting'],
      });
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);

      expect(await screen.findByRole('heading', { name: /volunteer sign-up/i })).toBeInTheDocument();
      await user.click(screen.getByLabelText(/only invited members/i));
      expect(screen.queryByRole('heading', { name: /volunteer sign-up/i })).not.toBeInTheDocument();
    });

    it('offers any current member, one on leave included, but not one who has left', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await user.click(screen.getByLabelText(/only invited members/i));

      const leaveOut = await screen.findByLabelText('Leave out');
      expect(await within(leaveOut).findByRole('option', { name: 'Cy Moss' })).toBeInTheDocument();
      expect(within(leaveOut).queryByRole('option', { name: 'Dee Park' })).not.toBeInTheDocument();
    });

    it('says when no one is invited', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await user.click(screen.getByLabelText(/only invited members/i));

      expect(await screen.findByText(/only the organizers and event managers will see/i)).toBeInTheDocument();
    });

    it('sends no audience for an open event', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const data = submitted(onSubmit);
      expect(data.is_restricted).toBe(false);
      expect(data.audience_position_ids).toBeUndefined();
      expect(data.audience_added_member_ids).toBeUndefined();
      expect(data.audience_removed_member_ids).toBeUndefined();
    });
  });

  // The positions list may be cached and behind the event; a save that does
  // not touch the audience must send what the event holds, or a series save
  // would read the difference as a change and replace later dates' lists.
  it('sends a saved position its positions list does not show', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <EventForm
        onSubmit={onSubmit}
        onCancel={onCancel}
        editingEventId="evt-1"
        initialData={{
          title: 'Board meeting',
          start_datetime: '2026-04-01T23:00:00Z',
          end_datetime: '2026-04-02T01:00:00Z',
          is_restricted: true,
          audience_position_ids: ['pos-board', 'pos-new'],
        }}
      />
    );

    expect(await screen.findByLabelText('Board of Directors')).toBeChecked();
    await user.click(screen.getByRole('button', { name: /create event/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(submitted(onSubmit).audience_position_ids).toEqual(['pos-board', 'pos-new']);
  });

  // A rank mirror (the seeded Firefighter position, say) is held by almost
  // nobody: a member carries the rank, not the position, so inviting it would
  // invite no one. It is offered only to show and remove one already saved.
  describe('rank mirrors', () => {
    const withMirror = [...POSITIONS, { id: 'pos-ff', name: 'Firefighter', slug: 'firefighter', mirrors_rank: true }];

    it('does not offer a rank mirror', async () => {
      vi.mocked(apiModule.eventService.getFallbackPositionOptions).mockResolvedValue(withMirror);
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await user.click(screen.getByLabelText(/only invited members/i));

      expect(await screen.findByLabelText('Board of Directors')).toBeInTheDocument();
      expect(screen.queryByLabelText('Firefighter')).not.toBeInTheDocument();
    });

    it('shows a saved rank mirror so it can be removed', async () => {
      vi.mocked(apiModule.eventService.getFallbackPositionOptions).mockResolvedValue(withMirror);
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm
          onSubmit={onSubmit}
          onCancel={onCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Board meeting',
            start_datetime: '2026-04-01T23:00:00Z',
            end_datetime: '2026-04-02T01:00:00Z',
            is_restricted: true,
            audience_position_ids: ['pos-board', 'pos-ff'],
          }}
        />
      );

      const mirror = await screen.findByLabelText('Firefighter');
      expect(mirror).toBeChecked();
      await user.click(mirror);
      expect(screen.getByLabelText('Firefighter')).not.toBeChecked();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit).audience_position_ids).toEqual(['pos-board']);
    });
  });

  describe('editing', () => {
    const restricted: Partial<EventCreate> = {
      title: 'Board meeting',
      start_datetime: '2026-04-01T23:00:00Z',
      end_datetime: '2026-04-02T01:00:00Z',
      is_restricted: true,
      audience_position_ids: ['pos-board'],
      audience_added_member_ids: ['m-gone'],
      audience_removed_member_ids: [],
    };

    it('keeps a saved member who has left the roster, and sends the lists whole', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm onSubmit={onSubmit} onCancel={onCancel} editingEventId="evt-1" initialData={restricted} />
      );

      expect(await screen.findByText('A member no longer on the roster')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({
        is_restricted: true,
        audience_position_ids: ['pos-board'],
        audience_added_member_ids: ['m-gone'],
        audience_removed_member_ids: [],
      });
    });

    it('clears the audience when the event is opened up', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm onSubmit={onSubmit} onCancel={onCancel} editingEventId="evt-1" initialData={restricted} />
      );
      await user.click(screen.getByLabelText(/only invited members/i));
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({
        is_restricted: false,
        audience_position_ids: [],
        audience_added_member_ids: [],
        audience_removed_member_ids: [],
      });
    });

    it('leaves the restriction alone for an editor without events.manage', async () => {
      mockPermissions.clear();
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm onSubmit={onSubmit} onCancel={onCancel} editingEventId="evt-1" initialData={restricted} />
      );

      expect(screen.queryByLabelText(/only invited members/i)).not.toBeInTheDocument();
      expect(screen.getByText(/an event manager changes who is invited/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const data = submitted(onSubmit);
      expect('is_restricted' in data).toBe(false);
      expect('audience_position_ids' in data).toBe(false);
      expect('audience_added_member_ids' in data).toBe(false);
      expect('audience_removed_member_ids' in data).toBe(false);
      expect('minutes_publish_target' in data).toBe(false);
      expect(apiModule.eventService.getFallbackPositionOptions).not.toHaveBeenCalled();
    });
  });

  describe('where the final minutes publish', () => {
    const publishTo = () => screen.getByLabelText('When final minutes are approved, publish to');

    it('is offered only for a private meeting, keeping them with the audience by default', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      expect(screen.queryByLabelText('When final minutes are approved, publish to')).not.toBeInTheDocument();

      await user.click(screen.getByLabelText(/only invited members/i));

      expect(publishTo()).toHaveValue('none');
    });

    it('sends the place chosen', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await fillRequired(user);
      await user.click(screen.getByLabelText(/only invited members/i));
      await user.selectOptions(publishTo(), 'library');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({ is_restricted: true, minutes_publish_target: 'library' });
    });

    it('opens an edit on the place saved', async () => {
      renderWithRouter(
        <EventForm
          onSubmit={onSubmit}
          onCancel={onCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Board meeting',
            start_datetime: '2026-04-01T23:00:00Z',
            end_datetime: '2026-04-02T01:00:00Z',
            is_restricted: true,
            minutes_publish_target: 'both',
          }}
        />
      );

      expect(publishTo()).toHaveValue('both');
    });
  });

  describe('how members attend', () => {
    it('hides the room for a virtual meeting and sends none', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm
          onSubmit={onSubmit}
          onCancel={onCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Board meeting',
            start_datetime: '2026-04-01T23:00:00Z',
            end_datetime: '2026-04-02T01:00:00Z',
            location_id: 'loc-1',
            location_details: 'Upstairs',
          }}
        />
      );
      await user.click(screen.getByRole('radio', { name: 'Virtual' }));

      expect(screen.queryByLabelText(/^location$/i)).not.toBeInTheDocument();
      await user.type(screen.getByLabelText(/meeting link/i), 'https://meet.example.org/board');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({
        attendance_mode: 'virtual',
        virtual_meeting_url: 'https://meet.example.org/board',
        location_id: null,
        location: null,
        location_details: null,
      });
    });

    it('refuses a link that is not https, under the field', async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventForm onSubmit={onSubmit} onCancel={onCancel} />);
      await fillRequired(user);
      await user.click(screen.getByRole('radio', { name: 'Both' }));
      await user.type(screen.getByLabelText(/meeting link/i), 'http://meet.example.org/board');
      await user.click(screen.getByRole('button', { name: /create event/i }));

      const link = screen.getByLabelText(/meeting link/i);
      await waitFor(() => expect(link).toHaveAttribute('aria-invalid', 'true'));
      expect(link).toHaveAccessibleDescription(/full https:\/\/ address/i);
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('clears a stored link when the meeting goes back to in person', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <EventForm
          onSubmit={onSubmit}
          onCancel={onCancel}
          editingEventId="evt-1"
          initialData={{
            title: 'Board meeting',
            start_datetime: '2026-04-01T23:00:00Z',
            end_datetime: '2026-04-02T01:00:00Z',
            attendance_mode: 'hybrid',
            virtual_meeting_url: 'https://meet.example.org/board',
          }}
        />
      );
      await user.click(screen.getByRole('radio', { name: 'In person' }));
      expect(screen.queryByLabelText(/meeting link/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /create event/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(submitted(onSubmit)).toMatchObject({ attendance_mode: 'in_person', virtual_meeting_url: null });
    });
  });
});
