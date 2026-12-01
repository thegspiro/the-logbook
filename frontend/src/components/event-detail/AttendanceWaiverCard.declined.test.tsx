/**
 * The card opens the request dialog itself after the member declines the
 * session on the RSVP form, with their note as the explanation (owner
 * decision, 2026-11-29), but only when the server says they may ask.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { AttendanceWaiverEligibility } from '../../types/attendanceWaiver';

const mockEligibility = vi.fn();
const mockGet = vi.fn();
vi.mock('../../services/attendanceWaiverService', () => ({
  attendanceWaiverService: {
    getEligibility: (...args: unknown[]) => mockEligibility(...args) as unknown,
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    submit: vi.fn(),
    withdraw: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import AttendanceWaiverCard from './AttendanceWaiverCard';

const eligibility = (over: Partial<AttendanceWaiverEligibility> = {}): AttendanceWaiverEligibility => ({
  event_id: 'evt-1',
  allowed: true,
  refusal_code: null,
  refusal: null,
  deadline: '2026-11-20T23:00:00Z',
  deadline_preset: 'before_start',
  session_date: '2026-11-20',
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
  ...over,
});

const renderCard = (prompt: { note: string } | null, onHandled = vi.fn()) =>
  renderWithRouter(
    <AttendanceWaiverCard
      eventId="evt-1"
      eventTitle="Ladder Drill"
      timezone="UTC"
      declinePrompt={prompt}
      onDeclinePromptHandled={onHandled}
    />
  );

describe('AttendanceWaiverCard after a decline', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockGet.mockReset();
    mockEligibility.mockResolvedValue(eligibility());
  });

  it('opens the dialog with the RSVP note as the explanation', async () => {
    const onHandled = vi.fn();
    renderCard({ note: 'Working a double that night.' }, onHandled);
    const dialog = await screen.findByRole('dialog', { name: 'Ask to be excused' });
    expect(within(dialog).getByText(/Your RSVP is saved as Not going/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Explanation/)).toHaveValue('Working a double that night.');
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('opens nothing, but still reports the prompt used, when the session does not count', async () => {
    mockEligibility.mockResolvedValue(
      eligibility({ allowed: false, refusal_code: 'not_counted', refusal: 'This session does not count.' })
    );
    const onHandled = vi.fn();
    renderCard({ note: 'Away' }, onHandled);
    await vi.waitFor(() => expect(onHandled).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
  });

  it('opens nothing for a member already on leave, but warns on the card', async () => {
    const notice = 'You are already on an approved leave of absence for this training session.';
    mockEligibility.mockResolvedValue(eligibility({ on_leave: true, leave_notice: notice }));
    const onHandled = vi.fn();
    renderCard({ note: 'On an approved leave of absence' }, onHandled);
    await vi.waitFor(() => expect(onHandled).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(notice);
    expect(screen.getByRole('button', { name: /Request to be excused/ })).toBeInTheDocument();
  });

  it('opens nothing without a prompt', async () => {
    const onHandled = vi.fn();
    renderCard(null, onHandled);
    expect(await screen.findByRole('button', { name: /Request to be excused/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
    expect(onHandled).not.toHaveBeenCalled();
  });

  it('closes an untouched prefilled dialog without asking to discard', async () => {
    const user = userEvent.setup();
    renderCard({ note: 'Family wedding' });
    const dialog = await screen.findByRole('dialog', { name: 'Ask to be excused' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
  });

  it('does not carry the note into a dialog opened later from the button', async () => {
    const user = userEvent.setup();
    renderCard({ note: 'Family wedding' });
    const first = await screen.findByRole('dialog', { name: 'Ask to be excused' });
    await user.click(within(first).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: /Request to be excused/ }));
    const second = screen.getByRole('dialog', { name: 'Ask to be excused' });
    expect(within(second).getByLabelText(/Explanation/)).toHaveValue('');
    expect(within(second).queryByText(/Your RSVP is saved as Not going/)).not.toBeInTheDocument();
  });
});

describe('AttendanceWaiverCard eligibility report', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockGet.mockReset();
  });

  it('hands the page the server answer', async () => {
    const answer = eligibility({ allowed: true });
    mockEligibility.mockResolvedValue(answer);
    const onEligibility = vi.fn();
    renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" onEligibility={onEligibility} />
    );
    await vi.waitFor(() => expect(onEligibility).toHaveBeenCalledWith(answer));
  });

  it('reports null when the answer cannot be read', async () => {
    mockEligibility.mockRejectedValue(new Error('offline'));
    const onEligibility = vi.fn();
    renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" onEligibility={onEligibility} />
    );
    await vi.waitFor(() => expect(onEligibility).toHaveBeenCalledWith(null));
  });
});

describe('AttendanceWaiverCard when its event changes', () => {
  beforeEach(() => {
    mockEligibility.mockReset();
    mockGet.mockReset();
  });

  it('reads a decline prompt against the new event, not the old one', async () => {
    let answerForNewEvent: (value: AttendanceWaiverEligibility) => void = () => undefined;
    mockEligibility.mockImplementation((id: string) =>
      id === 'evt-1'
        ? Promise.resolve(eligibility())
        : new Promise<AttendanceWaiverEligibility>((resolve) => {
            answerForNewEvent = resolve;
          })
    );
    const onHandled = vi.fn();
    const { rerender } = renderWithRouter(
      <AttendanceWaiverCard eventId="evt-1" eventTitle="Ladder Drill" timezone="UTC" />
    );
    expect(await screen.findByRole('button', { name: /Request to be excused/ })).toBeInTheDocument();

    rerender(
      <AttendanceWaiverCard
        eventId="evt-2"
        eventTitle="Pump Drill"
        timezone="UTC"
        declinePrompt={{ note: 'Away' }}
        onDeclinePromptHandled={onHandled}
      />
    );
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
    expect(onHandled).not.toHaveBeenCalled();

    answerForNewEvent(eligibility({ event_id: 'evt-2', allowed: false, refusal_code: 'not_counted', refusal: 'No.' }));
    await vi.waitFor(() => expect(onHandled).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Ask to be excused' })).not.toBeInTheDocument();
  });
});
