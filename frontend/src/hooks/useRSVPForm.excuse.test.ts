/**
 * Declining a session that counts asks to be excused in the same form (owner
 * decisions 2026-12-05): the request is checked before anything is saved,
 * sent after the RSVP saves, and resent alone if only it failed. Unticking
 * "Ask to be excused" records that the member chose not to ask, and saying
 * Going warns that a pending request will be withdrawn.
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
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';
import type { AttendanceWaiverWorkflow } from '../utils/attendanceWaiverWorkflows';

const submitEvent = { preventDefault: vi.fn() } as unknown as React.FormEvent;

const mockSubmit = vi.fn();
const mockDeclinedWithoutAsking = vi.fn();
const workflow = {
  service: {
    submit: (...a: unknown[]) => mockSubmit(...a) as unknown,
    submitWithAttachments: vi.fn(),
    declinedWithoutAsking: (...a: unknown[]) => mockDeclinedWithoutAsking(...a) as unknown,
  },
  takesDocuments: false,
  sessionWord: 'session',
} as unknown as AttendanceWaiverWorkflow;

const eligibility = (over: Partial<AttendanceWaiverEligibility> = {}): AttendanceWaiverEligibility => ({
  event_id: 'e1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2030-01-10T23:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2030-01-10',
  cap: 3,
  cap_period: 'calendar_year',
  cap_used: 1,
  cap_remaining: 2,
  on_leave: false,
  leave_notice: null,
  categories: ['Work', 'Family'],
  category_required: true,
  reason_text: 'required',
  existing_request_id: null,
  existing_request_status: null,
  ...over,
});

const setup = (answer = eligibility(), event = { id: 'e1' } as unknown as Event) => {
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() =>
    useRSVPForm({ eventId: 'e1', event, onSuccess, excuse: { eligibility: answer, workflow } })
  );
  act(() => result.current.openModal());
  act(() => result.current.setRsvpStatus('not_going'));
  return { result, onSuccess };
};

const submit = async (result: ReturnType<typeof setup>['result']) => {
  await act(async () => {
    await result.current.handleSubmit(submitEvent);
  });
};

describe('useRSVPForm asking to be excused', () => {
  beforeEach(() => {
    for (const m of [mockCreateOrUpdateRSVP, mockRsvpToSeries, mockSubmit, mockDeclinedWithoutAsking]) m.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1' });
    mockSubmit.mockResolvedValue({ id: 'req-1' });
    mockDeclinedWithoutAsking.mockResolvedValue(undefined);
  });

  it('starts ticked, and saves nothing while the request is incomplete', async () => {
    const { result } = setup();
    expect(result.current.excuse.offered).toBe(true);
    expect(result.current.excuse.ask).toBe(true);

    await submit(result);

    expect(mockCreateOrUpdateRSVP).not.toHaveBeenCalled();
    expect(result.current.excuse.form.errors.category).toBe('Choose a category.');
  });

  it('saves the RSVP and sends the request, keeping the reason out of the RSVP note', async () => {
    const { result, onSuccess } = setup();
    act(() => {
      result.current.setRsvpNotes('Covering at Station 2');
      result.current.excuse.form.setCategory('Work');
      result.current.excuse.form.setReason('  Mandatory overtime  ');
    });

    await submit(result);

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledWith(
      'e1',
      expect.objectContaining({ status: 'not_going', notes: 'Covering at Station 2' })
    );
    expect(mockSubmit).toHaveBeenCalledWith({ event_id: 'e1', category: 'Work', reason: 'Mandatory overtime' });
    expect(mockDeclinedWithoutAsking).not.toHaveBeenCalled();
    expect(result.current.showRSVPModal).toBe(false);
    expect(onSuccess).toHaveBeenCalled();
  });

  it('keeps the form open when the request fails, then resends only the request', async () => {
    const { result } = setup();
    act(() => {
      result.current.excuse.form.setCategory('Work');
      result.current.excuse.form.setReason('Mandatory overtime');
    });
    mockSubmit.mockRejectedValueOnce(new Error('No waivers left'));

    await submit(result);

    expect(result.current.showRSVPModal).toBe(true);
    expect(result.current.submitError).toMatch(/Your RSVP is saved as Not going, but your request/);

    await submit(result);

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(result.current.showRSVPModal).toBe(false);
  });

  it('unticked: sends no request and records that the member chose not to ask', async () => {
    const { result } = setup();
    act(() => result.current.excuse.setAsk(false));

    await submit(result);

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(1);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockDeclinedWithoutAsking).toHaveBeenCalledWith('e1');
  });

  it('starts unticked for a member already on leave', () => {
    const { result } = setup(eligibility({ on_leave: true, leave_notice: 'You are already on leave.' }));

    expect(result.current.excuse.ask).toBe(false);
  });

  it('offers nothing where the member may not ask', async () => {
    const { result } = setup(eligibility({ allowed: false, refusal_code: 'not_counted' }));

    await submit(result);

    expect(result.current.excuse.offered).toBe(false);
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockDeclinedWithoutAsking).not.toHaveBeenCalled();
  });

  it('warns that Going withdraws a pending request', () => {
    const { result } = setup(
      eligibility({ allowed: false, refusal_code: 'already_requested', existing_request_status: 'pending' })
    );
    expect(result.current.excuse.withdrawsPendingRequest).toBe(false);

    act(() => result.current.setRsvpStatus('going'));

    expect(result.current.excuse.withdrawsPendingRequest).toBe(true);
  });
});

describe('useRSVPForm after the RSVP saved but its request did not', () => {
  beforeEach(() => {
    for (const m of [mockCreateOrUpdateRSVP, mockRsvpToSeries, mockSubmit, mockDeclinedWithoutAsking]) m.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1' });
    mockSubmit.mockResolvedValue({ id: 'req-1' });
    mockDeclinedWithoutAsking.mockResolvedValue(undefined);
  });

  const partlySaved = async () => {
    const ctx = setup();
    act(() => {
      ctx.result.current.excuse.form.setCategory('Work');
      ctx.result.current.excuse.form.setReason('Mandatory overtime');
    });
    mockSubmit.mockRejectedValueOnce(new Error('No waivers left'));
    await submit(ctx.result);
    expect(ctx.result.current.submitError).toMatch(/Your RSVP is saved as Not going/);
    return ctx;
  };

  // FE2-22: the "send only the request" shortcut outlived the answer it was
  // for, so a member who switched to Going saw the form close as if saved.
  it('saves a changed answer rather than skipping the RSVP', async () => {
    const { result, onSuccess } = await partlySaved();

    act(() => result.current.setRsvpStatus('going'));
    await submit(result);

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(2);
    expect(mockCreateOrUpdateRSVP).toHaveBeenLastCalledWith('e1', expect.objectContaining({ status: 'going' }));
    expect(onSuccess).toHaveBeenCalled();
  });

  it('saves an edited note rather than skipping the RSVP', async () => {
    const { result } = await partlySaved();

    act(() => result.current.setRsvpNotes('Covering at Station 2'));
    await submit(result);

    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledTimes(2);
    expect(mockCreateOrUpdateRSVP).toHaveBeenLastCalledWith(
      'e1',
      expect.objectContaining({ status: 'not_going', notes: 'Covering at Station 2' })
    );
  });

  // FE2-23: the decline is stored, so closing the form must refresh the page
  // or it keeps showing the answer the member replaced.
  it('refreshes the page when the member closes the form instead', async () => {
    const { result, onSuccess } = await partlySaved();
    expect(onSuccess).not.toHaveBeenCalled();

    await act(async () => {
      result.current.closeModal();
      await Promise.resolve();
    });

    expect(result.current.showRSVPModal).toBe(false);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});

describe('useRSVPForm declineNoteDefault', () => {
  const LEAVE = 'On an approved leave of absence';
  const setupWithDefault = (event: Event) => {
    const onSuccess = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useRSVPForm({ eventId: 'e1', event, onSuccess, declineNoteDefault: LEAVE }));
    return result;
  };

  beforeEach(() => {
    mockCreateOrUpdateRSVP.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1' });
  });

  it('fills an empty note when the member chooses Not going, and saves it', async () => {
    const result = setupWithDefault({ id: 'e1' } as unknown as Event);
    act(() => result.current.openModal());
    expect(result.current.rsvpNotes).toBe('');
    act(() => result.current.setRsvpStatus('not_going'));
    expect(result.current.rsvpNotes).toBe(LEAVE);
    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });
    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledWith(
      'e1',
      expect.objectContaining({ status: 'not_going', notes: LEAVE })
    );
  });

  it('keeps a note the member already wrote', () => {
    const event = {
      id: 'e1',
      user_rsvp: { id: 'r1', event_id: 'e1', user_id: 'u1', status: 'going', guest_count: 0, notes: 'Bringing coffee' },
    } as unknown as Event;
    const result = setupWithDefault(event);
    act(() => result.current.openModal());
    act(() => result.current.setRsvpStatus('not_going'));
    expect(result.current.rsvpNotes).toBe('Bringing coffee');
  });

  it('leaves the note alone for Going', () => {
    const result = setupWithDefault({ id: 'e1' } as unknown as Event);
    act(() => result.current.openModal());
    act(() => result.current.setRsvpStatus('maybe'));
    expect(result.current.rsvpNotes).toBe('');
  });
});
