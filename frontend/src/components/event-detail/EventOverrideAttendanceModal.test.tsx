import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EventOverrideAttendanceModal from './EventOverrideAttendanceModal';
import type { RSVP } from '../../types/event';

const editingRsvp = { user_id: 'user-1', user_name: 'Jordan Reyes' } as RSVP;

const renderModal = (overrideCheckOut: string, suggestedCheckOut: string | null) => {
  const onOverrideCheckOutChange = vi.fn();
  render(
    <EventOverrideAttendanceModal
      editingRsvp={editingRsvp}
      organizerName={null}
      overrideCheckIn="2030-04-15T19:00"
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

  it('offers nothing once a check-out is in the box', () => {
    renderModal('2030-04-15T20:30', '2030-04-15T21:00');

    expect(screen.queryByText(/No check-out recorded/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the scheduled end' })).not.toBeInTheDocument();
  });
});
