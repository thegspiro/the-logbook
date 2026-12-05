/**
 * Declining a session that counts asks to be excused in the RSVP form itself
 * (owner decisions 2026-12-05): a section with the request's fields, ticked
 * by default and showing the waivers left; the RSVP note is for organizers
 * and says so. Saying Going warns that a pending request will be withdrawn.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import Modal from './EventRSVPModal';
import { useExcuseRequestForm } from '../../hooks/useExcuseRequestForm';
import type { Event } from '../../types/event';
import type { RSVPStatus } from '../../constants/enums';
import type { AttendanceWaiverEligibility } from '../../types/attendanceWaiver';
import type { AttendanceWaiverWorkflow } from '../../utils/attendanceWaiverWorkflows';

const event = {
  id: 'evt-1',
  title: 'Hose Drill',
  event_type: 'training',
  start_datetime: '2030-04-15T18:00:00Z',
  end_datetime: '2030-04-15T20:00:00Z',
  allowed_rsvp_statuses: ['going', 'not_going'],
  allow_guests: false,
  ask_dietary_restrictions: false,
} as unknown as Event;

const workflow = { service: {}, takesDocuments: false, sessionWord: 'session' } as unknown as AttendanceWaiverWorkflow;

const eligibility = (over: Partial<AttendanceWaiverEligibility> = {}): AttendanceWaiverEligibility => ({
  event_id: 'evt-1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2030-04-15T18:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2030-04-15',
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

interface HarnessProps {
  status: RSVPStatus;
  answer?: AttendanceWaiverEligibility;
  ask?: boolean;
  withdraws?: boolean;
  eventType?: string;
}

const Harness: React.FC<HarnessProps> = ({
  status,
  answer = eligibility(),
  ask = true,
  withdraws = false,
  eventType,
}) => {
  const form = useExcuseRequestForm(answer, workflow);
  return (
    <Modal
      event={{ ...event, event_type: eventType ?? 'training' } as Event}
      rsvpStatus={status}
      onRsvpStatusChange={vi.fn()}
      guestCount={0}
      onGuestCountChange={vi.fn()}
      rsvpNotes=""
      onRsvpNotesChange={vi.fn()}
      excuse={{ form, offered: answer.allowed, ask, setAsk: vi.fn(), withdrawsPendingRequest: withdraws }}
      rsvpDietaryRestrictions=""
      onRsvpDietaryRestrictionsChange={vi.fn()}
      rsvpAccessibilityNeeds=""
      onRsvpAccessibilityNeedsChange={vi.fn()}
      rsvpApplyToSeries={false}
      onRsvpApplyToSeriesChange={vi.fn()}
      submitting={false}
      submitError={null}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
    />
  );
};

describe('EventRSVPModal asking to be excused', () => {
  it('asks on a decline, ticked, with the waivers left and the fields the department uses', () => {
    renderWithRouter(<Harness status="not_going" />);

    expect(screen.getByRole('heading', { name: 'Ask to be excused' })).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: 'Ask to be excused from this session' });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription(/You have used 1 of 3 waivers/);
    expect(screen.getByLabelText(/Reason category/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Explanation/)).toHaveAccessibleDescription(
      /Seen only by you and the officers who decide requests/
    );
  });

  it('says the RSVP note is for the organizers, and the reason goes in the request', () => {
    renderWithRouter(<Harness status="not_going" />);

    expect(screen.getByRole('textbox', { name: /^Notes/ })).toHaveAccessibleDescription(
      /Seen by the event organizers. Your reason for not attending goes in the request below/
    );
  });

  it('hides the request fields when unticked', () => {
    renderWithRouter(<Harness status="not_going" ask={false} />);

    expect(screen.getByRole('checkbox', { name: /Ask to be excused/ })).not.toBeChecked();
    expect(screen.queryByLabelText(/Reason category/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Explanation/)).not.toBeInTheDocument();
  });

  it('warns a member already on leave', () => {
    renderWithRouter(
      <Harness
        status="not_going"
        ask={false}
        answer={eligibility({ on_leave: true, leave_notice: 'You are already on an approved leave of absence.' })}
      />
    );

    expect(screen.getByText('You are already on an approved leave of absence.')).toBeInTheDocument();
  });

  it('calls a business meeting a meeting', () => {
    renderWithRouter(<Harness status="not_going" eventType="business_meeting" />);

    expect(screen.getByRole('checkbox', { name: 'Ask to be excused from this meeting' })).toBeInTheDocument();
  });

  it('offers nothing where the member may not ask, or is coming', () => {
    const { unmount } = renderWithRouter(
      <Harness status="not_going" answer={eligibility({ allowed: false, refusal_code: 'not_counted' })} />
    );
    expect(screen.queryByRole('heading', { name: 'Ask to be excused' })).not.toBeInTheDocument();
    unmount();

    renderWithRouter(<Harness status="going" />);
    expect(screen.queryByRole('heading', { name: 'Ask to be excused' })).not.toBeInTheDocument();
  });

  it('warns that Going withdraws a pending request', () => {
    renderWithRouter(<Harness status="going" withdraws />);

    expect(screen.getByRole('note')).toHaveTextContent(
      'Your request to be excused from this session will be withdrawn when you save.'
    );
  });
});
