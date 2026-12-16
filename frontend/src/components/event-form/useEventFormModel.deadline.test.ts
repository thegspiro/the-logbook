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
  renderHook(() => useEventFormModel({ initialData, onSubmit: vi.fn(), editingEventId: 'evt-1' }));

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

  it('leaves an event with no deadline without one', () => {
    const { rsvp_deadline: _none, ...noDeadline } = dinner;
    const { result } = openForm({ ...noDeadline, requires_rsvp: false });

    act(() => result.current.handleStartDateChange('2026-10-17T19:00'));

    expect(result.current.formData.rsvp_deadline).toBeUndefined();
  });
});
