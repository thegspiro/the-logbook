/**
 * Declining a session hands the member's note to `onDeclined`, which the
 * event page uses to open the request to be excused (owner decision,
 * 2026-11-29). Only a change to Not going counts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type React from 'react';

const mockRsvpToSeries = vi.fn();
const mockCreateOrUpdateRSVP = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    rsvpToSeries: (...a: unknown[]) => mockRsvpToSeries(...a) as unknown,
    createOrUpdateRSVP: (...a: unknown[]) => mockCreateOrUpdateRSVP(...a) as unknown,
  },
}));

vi.mock('../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('./useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { useRSVPForm } from './useRSVPForm';
import type { Event } from '../types/event';

const submitEvent = { preventDefault: vi.fn() } as unknown as React.FormEvent;

const setup = (event: Event) => {
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const onDeclined = vi.fn();
  const { result } = renderHook(() => useRSVPForm({ eventId: 'e1', event, onSuccess, onDeclined }));
  return { result, onSuccess, onDeclined };
};

describe('useRSVPForm onDeclined', () => {
  beforeEach(() => {
    mockRsvpToSeries.mockReset();
    mockCreateOrUpdateRSVP.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1' });
    mockRsvpToSeries.mockResolvedValue({ rsvp_count: 4 });
  });

  it('passes the trimmed note when a member with no RSVP declines', async () => {
    const { result, onDeclined } = setup({ id: 'e1' } as unknown as Event);
    act(() => {
      result.current.setRsvpStatus('not_going');
      result.current.setRsvpNotes('  On shift at work  ');
    });
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    expect(onDeclined).toHaveBeenCalledTimes(1);
    expect(onDeclined).toHaveBeenCalledWith('On shift at work');
  });

  it('fires for a series decline too', async () => {
    const { result, onDeclined } = setup({ id: 'e1', is_recurring: true } as unknown as Event);
    act(() => {
      result.current.setRsvpStatus('not_going');
      result.current.setRsvpApplyToSeries(true);
    });
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    expect(mockRsvpToSeries).toHaveBeenCalledTimes(1);
    expect(onDeclined).toHaveBeenCalledWith('');
  });

  it('does not fire when the RSVP already said Not going', async () => {
    const event = {
      id: 'e1',
      user_rsvp: { id: 'r1', event_id: 'e1', user_id: 'u1', status: 'not_going', guest_count: 0, notes: 'Away' },
    } as unknown as Event;
    const { result, onDeclined, onSuccess } = setup(event);
    act(() => result.current.openModal());
    act(() => result.current.setRsvpNotes('Away all week'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onDeclined).not.toHaveBeenCalled();
  });

  it('does not fire for Going, or when the save fails', async () => {
    const { result, onDeclined } = setup({ id: 'e1' } as unknown as Event);
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    mockCreateOrUpdateRSVP.mockRejectedValueOnce(new Error('offline'));
    act(() => result.current.setRsvpStatus('not_going'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    expect(onDeclined).not.toHaveBeenCalled();
  });
});
