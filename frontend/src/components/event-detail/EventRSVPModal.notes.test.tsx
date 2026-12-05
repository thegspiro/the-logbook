/**
 * The RSVP note is optional and capped at what the server accepts. Since
 * 2026-12-05 a reason for not attending goes into the request to be excused
 * (EventRSVPModal.excuse.test.tsx), not this note, which organizers see.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { renderWithRouter } from '../../test/utils';
import Modal from './EventRSVPModal';
import type { Event } from '../../types/event';

const event = {
  id: 'evt-1',
  organization_id: 'org-1',
  title: 'Hose Drill',
  event_type: 'training',
  start_datetime: '2030-04-15T18:00:00Z',
  end_datetime: '2030-04-15T20:00:00Z',
  requires_rsvp: true,
  allowed_rsvp_statuses: ['going', 'not_going'],
  is_mandatory: true,
  allow_guests: false,
  is_cancelled: false,
  created_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-20T10:00:00Z',
} as unknown as Event;

const renderModal = (props: {
  eventType?: string;
  allowGuests?: boolean;
  guestCount?: number;
  onSubmit?: (e: React.FormEvent) => void;
}) =>
  renderWithRouter(
    <Modal
      event={{ ...event, allow_guests: props.allowGuests ?? false, event_type: props.eventType ?? 'training' } as Event}
      rsvpStatus={props.allowGuests ? 'going' : 'not_going'}
      onRsvpStatusChange={vi.fn()}
      guestCount={props.guestCount ?? 0}
      onGuestCountChange={vi.fn()}
      rsvpNotes=""
      onRsvpNotesChange={vi.fn()}
      rsvpDietaryRestrictions=""
      onRsvpDietaryRestrictionsChange={vi.fn()}
      rsvpAccessibilityNeeds=""
      onRsvpAccessibilityNeedsChange={vi.fn()}
      rsvpApplyToSeries={false}
      onRsvpApplyToSeriesChange={vi.fn()}
      submitting={false}
      submitError={null}
      onSubmit={props.onSubmit ?? vi.fn()}
      onClose={vi.fn()}
    />
  );

describe('EventRSVPModal notes', () => {
  it('is an optional note when nothing requires it', () => {
    renderModal({});
    const notes = screen.getByRole('textbox', { name: /^Notes/ });
    expect(notes).not.toHaveAttribute('aria-required');
    expect(screen.getByText('(optional)')).toBeInTheDocument();
  });
});

describe('EventRSVPModal limits', () => {
  it('caps the note at the 500 characters the server accepts', () => {
    renderModal({});
    expect(screen.getByRole('textbox', { name: /^Notes/ })).toHaveAttribute('maxlength', '500');
  });

  it('lets the browser stop a guest count over 10 before anything is sent', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    renderModal({ allowGuests: true, guestCount: 15, onSubmit });
    expect(screen.getByLabelText('Number of Guests')).toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Submit RSVP' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
