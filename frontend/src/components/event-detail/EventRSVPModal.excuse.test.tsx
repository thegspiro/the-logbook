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
import type { AttendanceWaiverEligibility, AttendanceWaiverSeriesOccurrence } from '../../types/attendanceWaiver';
import type { RsvpExcuseSeries } from '../../hooks/useRSVPForm';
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
  series?: RsvpExcuseSeries | null;
}

const Harness: React.FC<HarnessProps> = ({
  status,
  answer = eligibility(),
  ask = true,
  withdraws = false,
  eventType,
  series = null,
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
      excuse={{ form, offered: answer.allowed, ask, setAsk: vi.fn(), withdrawsPendingRequest: withdraws, series }}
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

// Owner decision 2026-12-05: declining a series asks about each occurrence,
// and the form says how many requests that is before it sends them.
describe('EventRSVPModal asking to be excused from a series', () => {
  const occurrence = (
    eventId: string,
    date: string,
    over: Partial<AttendanceWaiverSeriesOccurrence> = {}
  ): AttendanceWaiverSeriesOccurrence => ({
    ...eligibility({ event_id: eventId, session_date: date }),
    beyond_cap: false,
    ...over,
  });

  it('says how many requests it sends, which sessions are left out and why, and warns past the limit', () => {
    renderWithRouter(
      <Harness
        status="not_going"
        series={{
          status: 'ready',
          allowed: [occurrence('e1', '2030-01-10'), occurrence('e2', '2030-01-17', { beyond_cap: true })],
          refused: [
            occurrence('e3', '2030-01-24', {
              allowed: false,
              refusal: 'You have already asked to be excused from this session.',
            }),
          ],
          beyondCap: 1,
        }}
      />
    );

    expect(screen.getByRole('checkbox', { name: 'Ask to be excused from each session in this series' })).toBeChecked();
    expect(
      screen.getByText('This sends 2 requests, one for each session. Each is decided on its own.')
    ).toBeInTheDocument();
    expect(screen.getByText(/if every request were approved, 1 would be past your limit/)).toBeInTheDocument();
    expect(screen.getByText('1/24/2030: You have already asked to be excused from this session.')).toBeInTheDocument();
  });

  it('says so when there is nothing in the series to ask about', () => {
    renderWithRouter(
      <Harness status="not_going" series={{ status: 'ready', allowed: [], refused: [], beyondCap: 0 }} />
    );

    expect(screen.getByText('There is no session in this series you can ask about.')).toBeInTheDocument();
  });

  it('says while it checks the series, and when the check failed', () => {
    const { unmount } = renderWithRouter(
      <Harness status="not_going" series={{ status: 'loading', allowed: [], refused: [], beyondCap: 0 }} />
    );
    expect(screen.getByText('Checking the sessions in this series…')).toBeInTheDocument();
    unmount();

    renderWithRouter(
      <Harness status="not_going" series={{ status: 'error', allowed: [], refused: [], beyondCap: 0 }} />
    );
    expect(
      screen.getByText('The sessions in this series could not be checked. Submitting will try again.')
    ).toBeInTheDocument();
  });

  it('shows nothing about the series when the member is not asking', () => {
    renderWithRouter(
      <Harness status="not_going" ask={false} series={{ status: 'ready', allowed: [], refused: [], beyondCap: 0 }} />
    );

    expect(screen.queryByText(/in this series you can ask about/)).not.toBeInTheDocument();
  });
});
