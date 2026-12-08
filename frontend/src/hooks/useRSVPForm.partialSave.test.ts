/**
 * App review B17 pass 8 (EV2-51, EV2-52): the RSVP saved as Not going but its
 * request to be excused did not. The form stays open so the request can be
 * sent again; what the member does next must still reach the server, and
 * leaving the form must still show the answer that was saved.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type React from 'react';

const mockCreateOrUpdateRSVP = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    rsvpToSeries: vi.fn(),
    createOrUpdateRSVP: (...a: unknown[]) => mockCreateOrUpdateRSVP(...a) as unknown,
  },
  userService: { getMyEventNeeds: () => Promise.resolve({}) },
}));

vi.mock('../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('./useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { useRSVPForm } from './useRSVPForm';
import type { Event } from '../types/event';
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';
import type { AttendanceWaiverWorkflow } from '../utils/attendanceWaiverWorkflows';

const submitEvent = { preventDefault: vi.fn() } as unknown as React.FormEvent;

const mockSubmit = vi.fn();
const workflow = {
  service: {
    submit: (...a: unknown[]) => mockSubmit(...a) as unknown,
    submitWithAttachments: vi.fn(),
    declinedWithoutAsking: () => Promise.resolve(),
  },
  takesDocuments: false,
  sessionWord: 'session',
} as unknown as AttendanceWaiverWorkflow;

const eligibility: AttendanceWaiverEligibility = {
  event_id: 'e1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2030-01-10T23:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2030-01-10',
  cap: null,
  cap_period: 'calendar_year',
  cap_used: null,
  cap_remaining: null,
  on_leave: false,
  leave_notice: null,
  categories: [],
  category_required: false,
  reason_text: 'optional',
  existing_request_id: null,
  existing_request_status: null,
};

/** Declines with a request whose send fails, leaving the RSVP saved. */
const declineAndFailTheRequest = async () => {
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() =>
    useRSVPForm({
      eventId: 'e1',
      event: { id: 'e1' } as unknown as Event,
      onSuccess,
      excuse: { eligibility, workflow },
    })
  );
  act(() => result.current.openModal());
  act(() => result.current.setRsvpStatus('not_going'));
  mockSubmit.mockRejectedValueOnce(new Error('No waivers left'));
  await act(async () => {
    await result.current.handleSubmit(submitEvent);
  });
  expect(result.current.submitError).toMatch(/Your RSVP is saved as Not going/);
  return { result, onSuccess };
};

describe('useRSVPForm after the RSVP saved but its request did not', () => {
  beforeEach(() => {
    mockCreateOrUpdateRSVP.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1' });
    mockSubmit.mockReset();
    mockSubmit.mockResolvedValue({ id: 'req-1' });
  });

  it('saves a change of mind to Going instead of closing on the earlier decline', async () => {
    const { result } = await declineAndFailTheRequest();

    act(() => result.current.setRsvpStatus('going'));
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(2);
    expect(mockCreateOrUpdateRSVP).toHaveBeenLastCalledWith('e1', expect.objectContaining({ status: 'going' }));
  });

  it('refreshes the page when the member leaves the form, so it shows the saved decline', async () => {
    const { result, onSuccess } = await declineAndFailTheRequest();
    expect(onSuccess).not.toHaveBeenCalled();

    await act(async () => {
      result.current.closeModal();
      await Promise.resolve();
    });

    expect(result.current.showRSVPModal).toBe(false);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('saves a changed note and guest count instead of retrying only the request', async () => {
    const { result } = await declineAndFailTheRequest();

    act(() => {
      result.current.setRsvpNotes('Covering at Station 2');
      result.current.setGuestCount(1);
    });
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(2);
    expect(mockCreateOrUpdateRSVP).toHaveBeenLastCalledWith(
      'e1',
      expect.objectContaining({ status: 'not_going', notes: 'Covering at Station 2', guest_count: 1 })
    );
  });

  it('refreshes the saved decline when the member leaves after an unsaved edit', async () => {
    const { result, onSuccess } = await declineAndFailTheRequest();

    act(() => result.current.setRsvpNotes('An unsaved edit'));
    expect(onSuccess).not.toHaveBeenCalled();
    act(() => result.current.closeModal());

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('retries only the request when the saved RSVP has not changed', async () => {
    const { result } = await declineAndFailTheRequest();

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
  });

  it('does not refresh on leaving a form that saved nothing', async () => {
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useRSVPForm({
        eventId: 'e1',
        event: { id: 'e1' } as unknown as Event,
        onSuccess,
        excuse: { eligibility, workflow },
      })
    );
    act(() => result.current.openModal());

    act(() => result.current.closeModal());

    expect(onSuccess).not.toHaveBeenCalled();
  });
});
