import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { EventCreate } from '../../types/event';

const mockGetVisibleTypes = vi.fn();
const mockGetLocations = vi.fn();
const mockGetStaffingVocabulary = vi.fn();

vi.mock('../../services/api', () => ({
  eventService: { getVisibleEventTypesWithCategories: (...args: unknown[]) => mockGetVisibleTypes(...args) as unknown },
  locationsService: { getLocations: (...args: unknown[]) => mockGetLocations(...args) as unknown },
  eventRequestService: { getStaffingVocabulary: (...args: unknown[]) => mockGetStaffingVocabulary(...args) as unknown },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../hooks/useOrganizerOptions', () => ({ useOrganizerOptions: () => [] }));

import { useEventFormModel } from './useEventFormModel';

// 7:00 PM on Sat 10 Oct 2026 in New York, for two hours.
const dinner: EventCreate = {
  title: 'Awards dinner',
  event_type: 'social',
  start_datetime: '2026-10-10T23:00:00Z',
  end_datetime: '2026-10-11T01:00:00Z',
  requires_rsvp: true,
  // 5:00 PM on Thu 8 Oct: two days and two hours before the start.
  rsvp_deadline: '2026-10-08T21:00:00Z',
  is_mandatory: false,
};

const openForm = (initialData: EventCreate) =>
  renderHook(() =>
    useEventFormModel({
      initialData,
      onSubmit: vi.fn(),
      editingEventId: 'evt-1',
      showOrganizerPickers: false,
      attendanceLocked: false,
      eventTypeLocked: false,
    })
  );

describe('the event form, when its start moves', () => {
  beforeEach(() => {
    mockGetVisibleTypes.mockReset();
    mockGetVisibleTypes.mockResolvedValue({});
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockGetStaffingVocabulary.mockReset();
    mockGetStaffingVocabulary.mockResolvedValue({ roles: [], staffableEventTypes: [] });
  });

  it('opens on the stored deadline', () => {
    const { result } = openForm(dinner);

    expect(result.current.formData.start_datetime).toBe('2026-10-10T19:00');
    expect(result.current.formData.rsvp_deadline).toBe('2026-10-08T17:00');
  });

  it('carries the RSVP deadline with the start, the same time ahead of it', () => {
    const { result } = openForm(dinner);

    act(() => result.current.handleStartDateChange('2026-10-17T19:00'));

    expect(result.current.formData.rsvp_deadline).toBe('2026-10-15T17:00');
  });

  it('keeps the deadline at the same time of day across a clock change', () => {
    const { result } = openForm(dinner);

    // The clocks go back on Sun 1 Nov 2026, between the new deadline and the new start.
    act(() => result.current.handleStartDateChange('2026-11-02T19:00'));

    expect(result.current.formData.rsvp_deadline).toBe('2026-10-31T17:00');
  });

  it('moves the deadline earlier when the start moves earlier', () => {
    const { result } = openForm(dinner);

    act(() => result.current.handleStartDateChange('2026-10-03T18:00'));

    expect(result.current.formData.rsvp_deadline).toBe('2026-10-01T16:00');
  });

  // The clocks go forward on Sun 14 Mar 2027: 2:30 AM does not happen that day.
  const earlyDrill: EventCreate = {
    ...dinner,
    title: 'Early drill',
    // 4:00 to 6:00 AM on Sun 7 Mar 2027, deadline 2:30 AM that morning.
    start_datetime: '2027-03-07T09:00:00Z',
    end_datetime: '2027-03-07T11:00:00Z',
    rsvp_deadline: '2027-03-07T07:30:00Z',
  };

  it('shows a deadline moved into the hour the clocks skip as the time it is saved as', () => {
    const { result } = openForm(earlyDrill);

    act(() => result.current.handleStartDateChange('2027-03-14T04:00'));

    // The server's rule for a postponement (rsvp_deadline_at): the skipped
    // 2:30 is read on the old offset, which is 3:30 on the new one.
    expect(result.current.formData.rsvp_deadline).toBe('2027-03-14T03:30');
    expect(result.current.buildSinglePayload().rsvp_deadline).toBe('2027-03-14T07:30:00.000Z');
  });

  it('holds a deadline that would cross the start to the start', () => {
    const { result } = openForm({ ...earlyDrill, start_datetime: '2027-03-07T08:00:00Z' });

    // A 3:00 AM start with a 2:30 deadline, moved to the day 2:30 is skipped.
    act(() => result.current.handleStartDateChange('2027-03-14T03:00'));

    expect(result.current.formData.rsvp_deadline).toBe('2027-03-14T03:00');
  });

  it('leaves an event with no deadline without one', () => {
    const { rsvp_deadline: _none, ...noDeadline } = dinner;
    const { result } = openForm({ ...noDeadline, requires_rsvp: false });

    act(() => result.current.handleStartDateChange('2026-10-17T19:00'));

    expect(result.current.formData.rsvp_deadline).toBeUndefined();
  });
});

describe('useEventFormModel messages and answers', () => {
  beforeEach(() => {
    mockGetVisibleTypes.mockReset();
    mockGetVisibleTypes.mockResolvedValue({
      visible_event_types: ['social'],
      custom_event_categories: [],
      visible_custom_categories: [],
    });
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockGetStaffingVocabulary.mockReset();
    mockGetStaffingVocabulary.mockResolvedValue({ roles: [], event_types: [] });
  });

  it('keeps the last answer members can give', async () => {
    const { result } = openForm({ ...dinner, allowed_rsvp_statuses: ['going', 'not_going'] });
    await act(() => Promise.resolve());

    act(() => result.current.toggleRsvpStatus('not_going', false));
    expect(result.current.formData.allowed_rsvp_statuses).toEqual(['going']);

    act(() => result.current.toggleRsvpStatus('going', false));
    expect(result.current.formData.allowed_rsvp_statuses).toEqual(['going']);
  });
});
