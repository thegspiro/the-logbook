import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EventOverrideAttendanceModal from './EventOverrideAttendanceModal';
import type { RSVP } from '../../types/event';

const editingRsvp = { user_id: 'user-1', user_name: 'Jordan Reyes' } as RSVP;

const renderModal = (
  overrideCheckOut: string,
  suggestedCheckOut: string | null,
  overrideCheckIn = '2030-04-15T19:00',
  rsvp: RSVP = editingRsvp
) => {
  const onOverrideCheckOutChange = vi.fn();
  render(
    <EventOverrideAttendanceModal
      editingRsvp={rsvp}
      organizerName={null}
      overrideCheckIn={overrideCheckIn}
      onOverrideCheckInChange={vi.fn()}
      overrideCheckOut={overrideCheckOut}
      onOverrideCheckOutChange={onOverrideCheckOutChange}
      suggestedCheckOut={suggestedCheckOut}
      submitting={false}
      submitError={null}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
    />
  );
  return { onOverrideCheckOutChange };
};

describe('EventOverrideAttendanceModal check-out', () => {
  it('says a member with no check-out is credited to the end, and offers the scheduled end', async () => {
    const { onOverrideCheckOutChange } = renderModal('', '2030-04-15T21:00');

    expect(screen.getByText(/No check-out recorded/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use the scheduled end' }));

    expect(onOverrideCheckOutChange).toHaveBeenCalledWith('2030-04-15T21:00');
  });

  it("says clearing a corrected check-out falls back to the member's own tap", () => {
    // Clearing the box sends override_check_out_at: null, and the backend
    // then credits checked_out_at, not the event's end.
    renderModal('', null, '2030-04-15T19:00', { ...editingRsvp, checked_out_at: '2030-04-16T00:00:00Z' });

    expect(screen.queryByText(/No check-out recorded/)).not.toBeInTheDocument();
    expect(screen.getByText(/Left empty, the check-out they tapped is credited/)).toBeInTheDocument();
  });

  it('offers nothing once a check-out is in the box', () => {
    renderModal('2030-04-15T20:30', '2030-04-15T21:00');

    expect(screen.queryByText(/No check-out recorded/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the scheduled end' })).not.toBeInTheDocument();
  });

  it('dates a departure picked hour-first on the check-in day of an overnight event', async () => {
    // 21:00 Monday to 01:00 Tuesday: a 22:00 departure belongs to Monday. On
    // the scheduled end's date it read as Tuesday 22:00, 25 hours of credit.
    const { onOverrideCheckOutChange } = renderModal('', '2030-04-16T01:00', '2030-04-15T21:00');

    await userEvent.selectOptions(screen.getByLabelText('Check-out time hour'), '10');

    expect(onOverrideCheckOutChange).toHaveBeenCalledWith(expect.stringMatching(/^2030-04-15T/));
  });

  it('keeps the missing check-out note when there is no scheduled end to offer', () => {
    renderModal('', null);

    expect(screen.getByText(/No check-out recorded/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the scheduled end' })).not.toBeInTheDocument();
  });
});

describe('EventOverrideAttendanceModal duration', () => {
  it('shows no negative duration when the times are the wrong way round', () => {
    renderModal('2030-04-15T17:30', null);

    expect(screen.queryByText(/Duration:/)).not.toBeInTheDocument();
    expect(screen.getByText('The check-out time is not after the check-in time.')).toBeInTheDocument();
  });

  it('shows the minutes between them', () => {
    renderModal('2030-04-15T20:30', null);

    expect(screen.getByText('90 minutes')).toBeInTheDocument();
  });
});
