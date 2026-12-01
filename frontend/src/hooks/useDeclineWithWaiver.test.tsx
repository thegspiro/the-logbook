/**
 * A quick decline from a list goes through the RSVP form on a session the
 * member may ask to be excused from (owner decision, 2026-11-30), and saves
 * in one tap anywhere else.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { renderWithRouter } from '../test/utils';
import type { AttendanceWaiverEligibility } from '../types/attendanceWaiver';

const mockEligibility = vi.fn();
const mockMeetingEligibility = vi.fn();
vi.mock('../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    getEligibility: (...a: unknown[]) => mockEligibility(...a) as unknown,
    get: vi.fn(),
    submit: vi.fn(),
  },
  meetingWaiverService: {
    getEligibility: (...a: unknown[]) => mockMeetingEligibility(...a) as unknown,
    get: vi.fn(),
    submit: vi.fn(),
  },
}));

const mockGetEvent = vi.fn();
const mockCreateOrUpdateRSVP = vi.fn();
vi.mock('../services/api', () => ({
  eventService: {
    getEvent: (...a: unknown[]) => mockGetEvent(...a) as unknown,
    createOrUpdateRSVP: (...a: unknown[]) => mockCreateOrUpdateRSVP(...a) as unknown,
    rsvpToSeries: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { useDeclineWithWaiver, type DeclineTarget } from './useDeclineWithWaiver';

// The hook loads the flow on demand; loading it once here keeps the first
// test that opens it from timing the import (and its compile) instead of the
// behaviour, which under a busy run outlasted findByRole's one-second wait.
beforeAll(async () => {
  await import('../components/event-detail/DeclineWithWaiverFlow');
});

const eligibility = (over: Partial<AttendanceWaiverEligibility> = {}): AttendanceWaiverEligibility => ({
  event_id: 'evt-1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2030-11-20T23:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2030-11-20',
  cap: null,
  cap_period: 'calendar_year',
  cap_used: null,
  cap_remaining: null,
  on_leave: false,
  leave_notice: null,
  categories: [],
  category_required: false,
  reason_text: 'required',
  existing_request_id: null,
  existing_request_status: null,
  ...over,
});

const fullEvent = {
  id: 'evt-1',
  organization_id: 'org-1',
  title: 'Ladder Drill',
  event_type: 'training',
  start_datetime: '2030-11-20T23:00:00Z',
  end_datetime: '2030-11-21T01:00:00Z',
  requires_rsvp: true,
  allowed_rsvp_statuses: ['going', 'not_going'],
  allow_guests: false,
  is_mandatory: true,
  is_cancelled: false,
  user_rsvp: null,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
};

let startDecline: (target: DeclineTarget) => Promise<boolean> = () => Promise.resolve(false);
const onSaved = vi.fn();

const Harness: React.FC = () => {
  const { start, element } = useDeclineWithWaiver('UTC', onSaved);
  startDecline = start;
  return <>{element}</>;
};

const training: DeclineTarget = { id: 'evt-1', event_type: 'training' };

describe('useDeclineWithWaiver', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockMeetingEligibility.mockReset();
    mockGetEvent.mockReset();
    mockCreateOrUpdateRSVP.mockReset();
    onSaved.mockReset();
    mockEligibility.mockResolvedValue(eligibility());
    mockGetEvent.mockResolvedValue(fullEvent);
    mockCreateOrUpdateRSVP.mockResolvedValue({ id: 'r1', status: 'not_going' });
  });

  it('leaves an event that is not a training session to the one-tap decline', async () => {
    renderWithRouter(<Harness />);
    await expect(startDecline({ id: 'evt-9', event_type: 'social' })).resolves.toBe(false);
    expect(mockEligibility).not.toHaveBeenCalled();
  });

  it('leaves a session the member may not ask about to the one-tap decline', async () => {
    mockEligibility.mockResolvedValue(eligibility({ allowed: false, refusal_code: 'not_counted' }));
    renderWithRouter(<Harness />);
    await expect(startDecline(training)).resolves.toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves leaving a waitlist to the one-tap decline', async () => {
    renderWithRouter(<Harness />);
    await expect(startDecline({ ...training, user_rsvp_status: 'waitlisted' })).resolves.toBe(false);
    expect(mockEligibility).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('falls back to the one-tap decline when the answer cannot be read', async () => {
    mockEligibility.mockRejectedValue(new Error('offline'));
    renderWithRouter(<Harness />);
    await expect(startDecline(training)).resolves.toBe(false);
  });

  it('opens the RSVP form on Not going, then the request with the note filled in', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Harness />);
    let taken = false;
    await act(async () => {
      taken = await startDecline(training);
    });
    expect(taken).toBe(true);
    const form = await screen.findByRole('dialog', { name: 'RSVP for Ladder Drill' });
    expect(within(form).getByRole('radio', { name: /Not Going/i })).toBeChecked();

    await user.click(within(form).getByRole('button', { name: 'Submit RSVP' }));
    expect(within(form).getByText('Say briefly why you cannot attend.')).toBeInTheDocument();
    expect(mockCreateOrUpdateRSVP).not.toHaveBeenCalled();

    await user.type(within(form).getByRole('textbox', { name: /Why can't you attend\?/ }), 'Working that night');
    await user.click(within(form).getByRole('button', { name: 'Submit RSVP' }));

    const request = await screen.findByRole('dialog', { name: 'Ask to be excused' });
    expect(within(request).getByRole('textbox', { name: /Explanation/ })).toHaveValue('Working that night');
    expect(mockCreateOrUpdateRSVP).toHaveBeenCalledWith(
      'evt-1',
      expect.objectContaining({ status: 'not_going', notes: 'Working that night' })
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('on leave: the note starts filled in, is not required, and no request follows', async () => {
    mockEligibility.mockResolvedValue(eligibility({ on_leave: true, leave_notice: 'On leave.' }));
    const user = userEvent.setup();
    renderWithRouter(<Harness />);
    await act(async () => {
      await startDecline(training);
    });
    const form = await screen.findByRole('dialog', { name: 'RSVP for Ladder Drill' });
    expect(within(form).getByRole('textbox', { name: /Notes/ })).toHaveValue('On an approved leave of absence');

    await user.click(within(form).getByRole('button', { name: 'Submit RSVP' }));

    await vi.waitFor(() =>
      expect(mockCreateOrUpdateRSVP).toHaveBeenCalledWith(
        'evt-1',
        expect.objectContaining({ status: 'not_going', notes: 'On an approved leave of absence' })
      )
    );
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('asks the meeting policy about a business meeting and opens its request', async () => {
    const user = userEvent.setup();
    mockMeetingEligibility.mockResolvedValue(eligibility({ event_id: 'mtg-1' }));
    mockGetEvent.mockResolvedValue({
      ...fullEvent,
      id: 'mtg-1',
      title: 'December Business Meeting',
      event_type: 'business_meeting',
    });
    renderWithRouter(<Harness />);
    let taken = false;
    await act(async () => {
      taken = await startDecline({ id: 'mtg-1', event_type: 'business_meeting' });
    });
    expect(taken).toBe(true);
    expect(mockMeetingEligibility).toHaveBeenCalledWith('mtg-1');
    expect(mockEligibility).not.toHaveBeenCalled();

    const form = await screen.findByRole('dialog', { name: 'RSVP for December Business Meeting' });
    await user.type(within(form).getByRole('textbox', { name: /Why can't you attend\?/ }), 'Out of town');
    await user.click(within(form).getByRole('button', { name: 'Submit RSVP' }));

    const request = await screen.findByRole('dialog', { name: 'Ask to be excused' });
    expect(within(request).getByText(/this meeting still counts against you/i)).toBeInTheDocument();
  });

  it('closes everything when the member cancels the form', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Harness />);
    await act(async () => {
      await startDecline(training);
    });
    const form = await screen.findByRole('dialog', { name: 'RSVP for Ladder Drill' });
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockCreateOrUpdateRSVP).not.toHaveBeenCalled();
  });
});
