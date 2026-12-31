/**
 * Owner decisions 2026-12-02: a member who is not going is not asked what
 * they need, and dietary restrictions are asked only on an event that serves
 * food (ask_dietary_restrictions).
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import Modal from './EventRSVPModal';
import type { Event } from '../../types/event';
import type { RSVPStatus } from '../../constants/enums';
import { useAuthStore } from '../../stores/authStore';
import type { CurrentUser } from '../../types/auth';

const event: Event = {
  id: 'evt-1',
  organization_id: 'org-1',
  title: 'Monthly Business Meeting',
  event_type: 'business_meeting',
  start_datetime: '2030-04-15T18:00:00Z',
  end_datetime: '2030-04-15T20:00:00Z',
  requires_rsvp: true,
  allowed_rsvp_statuses: ['going', 'not_going'],
  is_mandatory: false,
  allow_guests: true,
  ask_dietary_restrictions: false,
  send_reminders: true,
  reminder_target: 'all',
  reminder_schedule: [24],
  is_cancelled: false,
  created_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-20T10:00:00Z',
};

const render = (status: RSVPStatus, over: Partial<Event> = {}) =>
  renderWithRouter(
    <Modal
      event={{ ...event, ...over }}
      rsvpStatus={status}
      onRsvpStatusChange={vi.fn()}
      guestCount={0}
      onGuestCountChange={vi.fn()}
      rsvpNotes=""
      onRsvpNotesChange={vi.fn()}
      rsvpDietaryRestrictions=""
      onRsvpDietaryRestrictionsChange={vi.fn()}
      rsvpAccessibilityNeeds="Ramp access"
      onRsvpAccessibilityNeedsChange={vi.fn()}
      rsvpApplyToSeries={false}
      onRsvpApplyToSeriesChange={vi.fn()}
      submitting={false}
      submitError={null}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
    />
  );

describe('EventRSVPModal needs', () => {
  afterEach(() => useAuthStore.setState({ user: null }));

  it('asks a member going only for accessibility needs when no food is served', () => {
    render('going');

    expect(screen.queryByLabelText(/Dietary Restrictions/)).not.toBeInTheDocument();
    const access = screen.getByLabelText(/Accessibility Needs/);
    expect(access).toHaveValue('Ramp access');
    expect(access).toHaveAccessibleDescription(/Saved to your profile, so your next RSVP starts with it/);
    // Owner decision 2026-12-03: said here, where the sharing happens.
    expect(access).toHaveAccessibleDescription(/The people running this event will see what you enter here/);
  });

  it('asks about dietary restrictions where the event serves food', () => {
    render('going', { ask_dietary_restrictions: true });

    expect(screen.getByLabelText(/Dietary Restrictions/)).toBeInTheDocument();
  });

  it('asks a member who is not going for neither, nor for guests', () => {
    render('not_going', { ask_dietary_restrictions: true });

    expect(screen.queryByLabelText(/Dietary Restrictions/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Accessibility Needs/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Number of Guests')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Notes/)).toBeInTheDocument();
  });

  it('says at a station that saved needs go along without being shown', () => {
    useAuthStore.setState({
      user: { id: 'u1', station: { id: 's1', name: 'Lobby', areas: ['events'] } } as CurrentUser,
    });
    render('going');

    expect(screen.getByLabelText(/Accessibility Needs/)).toHaveAccessibleDescription(
      /not shown at a station, but goes with this RSVP/
    );
    expect(screen.queryByRole('link', { name: 'your profile' })).not.toBeInTheDocument();
  });
});
