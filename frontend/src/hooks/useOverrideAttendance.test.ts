import type React from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RSVP } from '../types/event';

const mockOverrideAttendance = vi.fn();
vi.mock('../services/api', () => ({
  eventService: {
    overrideAttendance: (...args: unknown[]) => mockOverrideAttendance(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const mockConfirm = vi.fn();
vi.mock('../contexts/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: mockConfirm }),
}));

import { useOverrideAttendance } from './useOverrideAttendance';

const rsvp = (times: Partial<RSVP> = {}): RSVP => ({
  id: 'rsvp-1',
  event_id: 'event-1',
  user_id: 'user-1',
  status: 'going',
  guest_count: 0,
  responded_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
  checked_in: false,
  ...times,
});

describe('useOverrideAttendance openModal', () => {
  it('falls back to the effective official event times', () => {
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn(),
      })
    );

    act(() => result.current.openModal(rsvp()));

    expect(result.current.overrideCheckIn).toBe('2030-04-15T18:00');
    // A missing check-out opens empty, with the scheduled end offered as a
    // choice: a filled box read as a check-out the member never had.
    expect(result.current.overrideCheckOut).toBe('');
    expect(result.current.suggestedCheckOut).toBe('2030-04-15T20:00');
  });

  it('preserves overrides and recorded attendee times ahead of official defaults', () => {
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn(),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          override_check_in_at: '2030-04-15T17:40:00Z',
          checked_in_at: '2030-04-15T17:50:00Z',
          checked_out_at: '2030-04-15T20:10:00Z',
        })
      )
    );

    expect(result.current.overrideCheckIn).toBe('2030-04-15T17:40');
    expect(result.current.overrideCheckOut).toBe('2030-04-15T20:10');
  });

  it('pre-fills the credited check-in, not an early tap', () => {
    // An override is never clamped to the scheduled start, so pre-filling the
    // 17:20 tap would make an unchanged save credit forty extra minutes.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn(),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T17:20:00Z',
          credited_check_in_at: '2030-04-15T18:00:00Z',
        })
      )
    );

    expect(result.current.overrideCheckIn).toBe('2030-04-15T18:00');
  });

  it('pre-fills the credited check-out, not a tap after the end', () => {
    // An override is never clamped to the event's end either, so pre-filling
    // the 20:15 tap would make an unchanged save credit fifteen extra minutes.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn(),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T18:00:00Z',
          checked_out_at: '2030-04-15T20:15:00Z',
          credited_check_out_at: '2030-04-15T20:00:00Z',
        })
      )
    );

    expect(result.current.overrideCheckOut).toBe('2030-04-15T20:00');
  });
});

describe('useOverrideAttendance handleSubmit', () => {
  beforeEach(() => {
    mockOverrideAttendance.mockReset();
    mockOverrideAttendance.mockResolvedValue(rsvp());
  });

  const submitEvent = { preventDefault: () => undefined } as React.FormEvent;

  it('sends an emptied time as null so the stored override is cleared', async () => {
    const { result } = renderHook(() =>
      useOverrideAttendance({ eventId: 'event-1', timezone: 'UTC', onSuccess: vi.fn().mockResolvedValue(undefined) })
    );

    act(() =>
      result.current.openModal(
        rsvp({ override_check_in_at: '2030-04-15T18:10:00Z', override_check_out_at: '2030-04-15T19:25:00Z' })
      )
    );
    act(() => result.current.setOverrideCheckOut(''));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_out_at: null,
    });
  });

  it('sends both times when both are filled', async () => {
    const { result } = renderHook(() =>
      useOverrideAttendance({ eventId: 'event-1', timezone: 'UTC', onSuccess: vi.fn().mockResolvedValue(undefined) })
    );

    act(() => result.current.openModal(rsvp()));
    act(() => {
      result.current.setOverrideCheckIn('2030-04-15T18:00');
      result.current.setOverrideCheckOut('2030-04-15T20:00');
    });
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_in_at: '2030-04-15T18:00:00.000Z',
      override_check_out_at: '2030-04-15T20:00:00.000Z',
    });
  });

  // A 20:00 event whose check-in window stays open to 20:15: the member
  // tapped in at 20:04 and out at 20:10, so neither tap is credited past the
  // end and the check-out pre-fills as 20:00, before the check-in.
  const lateTaps = rsvp({
    checked_in: true,
    checked_in_at: '2030-04-15T20:04:00Z',
    credited_check_in_at: '2030-04-15T20:04:00Z',
    checked_out_at: '2030-04-15T20:10:00Z',
    credited_check_out_at: '2030-04-15T20:00:00Z',
  });

  it('sends only the time the manager changed', async () => {
    const { result } = renderHook(() =>
      useOverrideAttendance({ eventId: 'event-1', timezone: 'UTC', onSuccess: vi.fn().mockResolvedValue(undefined) })
    );

    act(() => result.current.openModal(lateTaps));
    act(() => result.current.setOverrideCheckIn('2030-04-15T20:03'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_in_at: '2030-04-15T20:03:00.000Z',
    });
  });

  it('sends only the corrected arrival for a member still checked in', async () => {
    // A 19:00-21:00 drill, still running: the member tapped in at 19:20 and
    // has not checked out, so the check-out box opens on the scheduled end.
    // Sending that untouched 21:00 stored a fixed duration and showed the
    // member as checked out while the drill was still going.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T19:00:00Z',
        scheduledEndTime: '2030-04-15T21:00:00Z',
        onSuccess: vi.fn().mockResolvedValue(undefined),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T19:20:00Z',
          credited_check_in_at: '2030-04-15T19:20:00Z',
        })
      )
    );
    expect(result.current.overrideCheckOut).toBe('');
    act(() => result.current.setOverrideCheckIn('2030-04-15T19:05'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_in_at: '2030-04-15T19:05:00.000Z',
    });
  });

  it('sends a check-out the manager sets to the scheduled end', async () => {
    // A member who left at the scheduled end without tapping out, at a drill
    // that ran late: the manager must be able to record the end as their
    // check-out, or finalize credits them to the later actual end.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T19:00:00Z',
        scheduledEndTime: '2030-04-15T21:00:00Z',
        onSuccess: vi.fn().mockResolvedValue(undefined),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T19:00:00Z',
          credited_check_in_at: '2030-04-15T19:00:00Z',
        })
      )
    );
    act(() => result.current.setOverrideCheckOut('2030-04-15T21:00'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_out_at: '2030-04-15T21:00:00.000Z',
    });
  });

  it('refuses a check-out set before the check-in rather than crediting nothing', async () => {
    // An overnight drill, 21:00 Monday to 01:00 Tuesday: a departure typed
    // as 00:30 on the check-in's date lands before the check-in, and the API
    // takes it against a tapped check-in and credits zero minutes.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T21:00:00Z',
        scheduledEndTime: '2030-04-16T01:00:00Z',
        onSuccess: vi.fn().mockResolvedValue(undefined),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T21:00:00Z',
          credited_check_in_at: '2030-04-15T21:00:00Z',
        })
      )
    );
    act(() => result.current.setOverrideCheckOut('2030-04-15T00:30'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).not.toHaveBeenCalled();
    expect(result.current.submitError).toMatch(/after the check-in/);
  });

  it('offers no scheduled end to a member who tapped in after it', async () => {
    // A drill scheduled to 20:00 ran late and a member tapped in at 20:10:
    // the scheduled end would be a check-out before their check-in.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn().mockResolvedValue(undefined),
      })
    );

    act(() =>
      result.current.openModal(
        rsvp({
          checked_in: true,
          checked_in_at: '2030-04-15T20:10:00Z',
          credited_check_in_at: '2030-04-15T20:10:00Z',
        })
      )
    );

    expect(result.current.overrideCheckOut).toBe('');
    expect(result.current.suggestedCheckOut).toBeNull();
  });

  it('saves nothing when no time was changed', async () => {
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useOverrideAttendance({ eventId: 'event-1', timezone: 'UTC', onSuccess }));

    act(() => result.current.openModal(lateTaps));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).not.toHaveBeenCalled();
    expect(result.current.showOverrideModal).toBe(false);
  });

  it('checks in a member with no taps from the suggested start, leaving the check-out open', async () => {
    // The suggested check-in is what checks the member in, so it is sent. The
    // suggested check-out is not: the backend credits a missing check-out to
    // the event's effective end, so sending the scheduled end would only
    // freeze the minutes and show the member as checked out mid-event.
    const { result } = renderHook(() =>
      useOverrideAttendance({
        eventId: 'event-1',
        timezone: 'UTC',
        officialStartTime: '2030-04-15T18:00:00Z',
        scheduledEndTime: '2030-04-15T20:00:00Z',
        onSuccess: vi.fn().mockResolvedValue(undefined),
      })
    );

    act(() => result.current.openModal(rsvp()));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockOverrideAttendance).toHaveBeenCalledWith('event-1', 'user-1', {
      override_check_in_at: '2030-04-15T18:00:00.000Z',
    });
  });
});

describe('useOverrideAttendance times that do not match the event', () => {
  const refusal = {
    response: {
      status: 409,
      data: {
        detail: {
          warning_type: 'correction_outside_event',
          message: 'These times are not on the day of the event, which was April 15, 2030.',
        },
      },
    },
  };
  const early = '2030-04-14T18:00';

  beforeEach(() => {
    mockConfirm.mockReset();
    mockOverrideAttendance.mockReset();
    mockOverrideAttendance.mockResolvedValue({});
    mockOverrideAttendance.mockRejectedValueOnce(refusal);
  });

  const submitEarly = async () => {
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useOverrideAttendance({ eventId: 'event-1', timezone: 'UTC', onSuccess }));
    act(() => result.current.openModal(rsvp({ checked_in_at: '2030-04-15T18:00:00Z' })));
    act(() => result.current.setOverrideCheckIn(early));
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: vi.fn() } as unknown as React.FormEvent);
    });
    return { result, onSuccess };
  };

  it('saves them once the officer confirms', async () => {
    mockConfirm.mockResolvedValue(true);

    const { result, onSuccess } = await submitEarly();

    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('not on the day of the event') as string })
    );
    expect(mockOverrideAttendance).toHaveBeenLastCalledWith('event-1', 'user-1', {
      override_check_in_at: '2030-04-14T18:00:00.000Z',
      confirm_outside_event: true,
    });
    expect(onSuccess).toHaveBeenCalled();
    expect(result.current.showOverrideModal).toBe(false);
  });

  it('keeps the dialog open on the typed times when they go back', async () => {
    mockConfirm.mockResolvedValue(false);

    const { result, onSuccess } = await submitEarly();

    expect(mockOverrideAttendance).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.showOverrideModal).toBe(true);
    expect(result.current.overrideCheckIn).toBe(early);
    expect(result.current.submitError).toBeNull();
  });
});
