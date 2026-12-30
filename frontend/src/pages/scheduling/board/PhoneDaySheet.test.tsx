import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ShiftRecord } from '../../../modules/scheduling';
import { PhoneDaySheet } from './PhoneDaySheet';

const ME = 'me-1';
const START = new Date(Date.now() + 6 * 60 * 60 * 1000);

const confirmed = (myPosition: string): ShiftRecord => ({
  id: 's1',
  organization_id: 'org',
  shift_date: START.toISOString().slice(0, 10),
  start_time: START.toISOString(),
  end_time: new Date(START.getTime() + 12 * 60 * 60 * 1000).toISOString(),
  positions: [
    { position: 'driver', required: true },
    { position: 'firefighter', required: true },
  ],
  training_positions: [{ position: 'driver', seat: 'training:driver' }],
  attendee_count: 0,
  call_count: 0,
  is_finalized: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
  roster: [{ assignment_id: 'a1', user_id: ME, user_name: 'Cody Park', position: myPosition, status: 'confirmed' }],
});

const renderConfirmation = (shift: ShiftRecord, atStation = false) =>
  render(
    <PhoneDaySheet
      selectedDate={START}
      shifts={[shift]}
      currentUserId={ME}
      timezone="UTC"
      eligibleByShift={{}}
      pendingShiftId={null}
      confirmedShift={shift}
      onClose={vi.fn()}
      onClaim={vi.fn()}
      onRelease={vi.fn()}
      onOpenStanding={vi.fn()}
      offersToMe={{}}
      offersFromMe={{}}
      onAnswerOffer={vi.fn()}
      onCancelOffer={vi.fn()}
      onAddToCalendar={atStation ? undefined : vi.fn()}
      onDismissConfirmation={vi.fn()}
    />
  );

describe('PhoneDaySheet confirmation', () => {
  it('offers to make a crew seat a standing shift', () => {
    renderConfirmation(confirmed('firefighter'));

    expect(screen.getByRole('button', { name: /make this a standing shift/i })).toBeInTheDocument();
  });

  it('offers the calendar link, except at a shared station', () => {
    const view = renderConfirmation(confirmed('firefighter'));
    expect(screen.getByRole('button', { name: 'Add to my calendar' })).toBeInTheDocument();
    view.unmount();

    renderConfirmation(confirmed('firefighter'), true);
    expect(screen.queryByRole('button', { name: 'Add to my calendar' })).not.toBeInTheDocument();
  });

  it('does not offer a standing shift for a training seat, which the server would refuse', () => {
    renderConfirmation(confirmed('training:driver'));

    expect(screen.getByText(/you’re on the roster/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /make this a standing shift/i })).not.toBeInTheDocument();
  });
});

const DOWN = { status_name: 'In the Shop', since: null, reason: null };

describe('PhoneDaySheet on a rig that cannot respond', () => {
  const downShift: ShiftRecord = {
    ...confirmed('firefighter'),
    apparatus_unit_number: 'Engine 1',
    apparatus_unavailable: DOWN,
  };

  it('warns on the confirmation that follows a signup', () => {
    renderConfirmation(downShift);

    expect(screen.getByRole('note')).toHaveTextContent('Engine 1 is In the Shop');
  });
});
