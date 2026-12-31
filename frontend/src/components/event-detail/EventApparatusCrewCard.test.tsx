const mockGetBoard = vi.fn();
const mockClaim = vi.fn();
const mockRelease = vi.fn();
const mockAssign = vi.fn();
const mockRemovePlan = vi.fn();
const mockUpdatePlan = vi.fn();
const mockEditorOptions = vi.fn();
const mockSendSeatCall = vi.fn();
const mockMessageCrew = vi.fn();
const mockApprove = vi.fn();
const mockDecline = vi.fn();
const mockWithdraw = vi.fn();
const mockAudienceOptions = vi.fn();
const mockAudiencePreview = vi.fn();
const mockDriverCandidates = vi.fn();

vi.mock('../../services/api', () => ({
  apparatusEventService: {
    getCrewBoard: (...args: unknown[]) => mockGetBoard(...args) as unknown,
    claimSeat: (...args: unknown[]) => mockClaim(...args) as unknown,
    releaseSeat: (...args: unknown[]) => mockRelease(...args) as unknown,
    assignSeat: (...args: unknown[]) => mockAssign(...args) as unknown,
    removePlan: (...args: unknown[]) => mockRemovePlan(...args) as unknown,
    updateNightPlan: (...args: unknown[]) => mockUpdatePlan(...args) as unknown,
    sendSeatCall: (...args: unknown[]) => mockSendSeatCall(...args) as unknown,
    messageCrew: (...args: unknown[]) => mockMessageCrew(...args) as unknown,
    approveRequest: (...args: unknown[]) => mockApprove(...args) as unknown,
    declineRequest: (...args: unknown[]) => mockDecline(...args) as unknown,
    withdrawRequest: (...args: unknown[]) => mockWithdraw(...args) as unknown,
    getAssignableMembers: () => Promise.resolve([]),
    getDriverCandidates: (...args: unknown[]) => mockDriverCandidates(...args) as unknown,
    getEditorOptions: (...args: unknown[]) => mockEditorOptions(...args) as unknown,
  },
  memberAudienceService: {
    getOptions: (...args: unknown[]) => mockAudienceOptions(...args) as unknown,
    preview: (...args: unknown[]) => mockAudiencePreview(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { nth, renderWithRouter } from '../../test/utils';
import {
  ApparatusEventEvocMode,
  ApparatusEventSeatType,
  type CrewBoard,
  type SeatRequest,
} from '../../types/apparatusEvent';
import { useAuthStore } from '../../stores/authStore';
import EventApparatusCrewCard from './EventApparatusCrewCard';
import { seatLabels } from './apparatus-crew/seatLabels';

const FUTURE_START = new Date(Date.now() + 5 * 86_400_000).toISOString();
const FUTURE_END = new Date(Date.now() + 5 * 86_400_000 + 3 * 3_600_000).toISOString();

/** The server's refusal for a member who crews another night then (AP2-23). */
const overlap = () =>
  new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 409,
    data: {
      detail: {
        code: 'seat_overlap',
        message: 'This member is already on the crew for Parade at the same time.',
      },
    },
  } as AxiosResponse);

const board = (overrides: Partial<CrewBoard> = {}): CrewBoard => ({
  event_id: 'night-1',
  title: 'Santamobile 2026',
  event_type: 'public_education',
  start_datetime: FUTURE_START,
  end_datetime: FUTURE_END,
  location: 'Route A',
  is_cancelled: false,
  is_draft: false,
  attendance_finalized: false,
  template_id: 'tpl-1',
  template_name: 'Santamobile — Full',
  evoc_mode: ApparatusEventEvocMode.ENFORCE,
  allow_self_signup: true,
  require_signup_approval: false,
  show_on_schedule: true,
  admin_hours_category_id: 'cat-1',
  admin_hours_category_name: 'Community Outreach',
  night_number: 1,
  night_count: 2,
  series: [
    { event_id: 'night-1', start_datetime: FUTURE_START, filled: 1, total: 4, essential_filled: 1, essential_total: 4 },
    { event_id: 'night-2', start_datetime: FUTURE_END, filled: 0, total: 4, essential_filled: 0, essential_total: 4 },
  ],
  units: [
    {
      id: 'unit-1',
      apparatus_id: 'engine-1',
      unit_number: 'E1',
      apparatus_name: null,
      required_evoc_level_name: 'EVOC 3',
      seats: [
        {
          id: 'seat-driver',
          name: 'Driver',
          seat_type: ApparatusEventSeatType.DRIVER,
          note: null,
          is_essential: true,
          user_id: 'u-driver',
          user_name: 'J. Ramirez',
          assignment_method: 'self_signup',
          is_me: false,
          checked_in: false,
          requests: [],
        },
        {
          id: 'seat-santa',
          name: 'Santa',
          seat_type: ApparatusEventSeatType.GENERAL,
          note: 'Suit is in the Station 1 closet',
          is_essential: true,
          user_id: null,
          user_name: null,
          assignment_method: null,
          is_me: false,
          checked_in: false,
          requests: [],
        },
        {
          id: 'seat-elf-1',
          name: 'Elf',
          seat_type: ApparatusEventSeatType.GENERAL,
          note: null,
          is_essential: true,
          user_id: null,
          user_name: null,
          assignment_method: null,
          is_me: false,
          checked_in: false,
          requests: [],
        },
        {
          id: 'seat-elf-2',
          name: 'Elf',
          seat_type: ApparatusEventSeatType.GENERAL,
          note: null,
          is_essential: true,
          user_id: null,
          user_name: null,
          assignment_method: null,
          is_me: false,
          checked_in: false,
          requests: [],
        },
      ],
    },
  ],
  my_seat_id: null,
  my_request: null,
  can_manage: false,
  can_sign_up: true,
  warnings: [],
  last_seat_call: null,
  last_crew_message: null,
  crew_recipients: 1,
  ...overrides,
});

const REQUESTS: SeatRequest[] = [
  { id: 'req-1', user_id: 'u-kim', user_name: 'A. Kim', requested_at: FUTURE_START },
  { id: 'req-2', user_id: 'u-lee', user_name: 'B. Lee', requested_at: FUTURE_START },
];

/** The board with *requests* waiting on the Santa seat. */
const withRequests = (requests: SeatRequest[], overrides: Partial<CrewBoard> = {}): CrewBoard => {
  const base = board({ require_signup_approval: true, ...overrides });
  const unit = nth(base.units, 0);
  return {
    ...base,
    units: [{ ...unit, seats: unit.seats.map((s) => (s.id === 'seat-santa' ? { ...s, requests } : s)) }],
  };
};

describe('EventApparatusCrewCard', () => {
  beforeEach(() => {
    mockGetBoard.mockReset();
    mockClaim.mockReset();
    mockRelease.mockReset();
    mockAssign.mockReset();
    mockRemovePlan.mockReset();
    mockEditorOptions.mockReset();
    mockEditorOptions.mockResolvedValue({ apparatus: [], categories: [], mapped_event_types: [] });
    mockSendSeatCall.mockReset();
    mockMessageCrew.mockReset();
    mockApprove.mockReset();
    mockDriverCandidates.mockReset();
    mockDriverCandidates.mockResolvedValue(null);
    mockDecline.mockReset();
    mockWithdraw.mockReset();
    mockAudienceOptions.mockReset();
    mockAudiencePreview.mockReset();
    mockAudienceOptions.mockResolvedValue({
      member_classes: ['operational', 'administrative', 'social'],
      member_statuses: [{ value: 'regular', label: null }],
      positions: [],
    });
    mockAudiencePreview.mockResolvedValue({ recipients: 9, skipped_opted_out: 1 });
  });

  it('renders nothing on an event that is not an apparatus night', async () => {
    mockGetBoard.mockRejectedValue(
      new AxiosError('Not found', 'ERR_BAD_REQUEST', undefined, undefined, { status: 404 } as AxiosResponse)
    );
    const { container } = renderWithRouter(<EventApparatusCrewCard eventId="plain" timezone="America/New_York" />);

    await waitFor(() => expect(mockGetBoard).toHaveBeenCalledWith('plain'));
    expect(container).toBeEmptyDOMElement();
  });

  it('numbers repeated seats and labels a lone one plainly', () => {
    expect([...seatLabels(nth(board().units, 0)).values()]).toEqual(['Driver', 'Santa', 'Elf 1', 'Elf 2']);
  });

  it('lets a member take an open seat', async () => {
    mockGetBoard.mockResolvedValue(board());
    mockClaim.mockResolvedValue(board({ my_seat_id: 'seat-santa' }));
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    expect(await screen.findByText('Outreach · not a shift')).toBeInTheDocument();
    expect(screen.getByText('Night 1 of 2 · from “Santamobile — Full” · 1 of 4 seats filled')).toBeInTheDocument();
    const signUps = screen.getAllByRole('button', { name: /^Sign myself up as/ });
    expect(signUps).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /Assign/ })).not.toBeInTheDocument();

    await user.click(signUps[0] as HTMLElement);

    expect(mockClaim).toHaveBeenCalledWith('night-1', 'seat-santa');
  });

  it('offers no second seat to a member who already has one', async () => {
    mockGetBoard.mockResolvedValue(board({ my_seat_id: 'seat-driver' }));
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await screen.findByText('Outreach · not a shift');
    expect(screen.queryByRole('button', { name: /^Sign myself up/ })).not.toBeInTheDocument();
  });

  it('gives a coordinator assignment and night editing', async () => {
    mockGetBoard.mockResolvedValue(board({ can_manage: true }));
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await screen.findByText('Outreach · not a shift');
    expect(screen.getAllByRole('button', { name: /^Assign someone as/ })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Change…' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit this night/ })).toBeInTheDocument();
  });

  it('is read-only once attendance is finalized', async () => {
    mockGetBoard.mockResolvedValue(board({ can_manage: true, attendance_finalized: true }));
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    expect(await screen.findByText(/crew’s hours are posted/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Sign myself up|Assign someone|Change…|Edit this night/ })
    ).not.toBeInTheDocument();
  });

  it('links the other nights of the run', async () => {
    mockGetBoard.mockResolvedValue(board());
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    const nav = await screen.findByRole('navigation', { name: 'Other nights in this run' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/events/night-2']);
  });

  it('will not remove the crew while someone holds a seat', async () => {
    mockGetBoard.mockResolvedValue(board({ can_manage: true }));
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await user.click(await screen.findByRole('button', { name: /Edit this night/ }));

    expect(await screen.findByRole('button', { name: 'Remove crew' })).toBeDisabled();
  });

  it('removes an empty crew and leaves the event page without the card', async () => {
    const empty = board({ can_manage: true });
    empty.units = empty.units.map((unit) => ({
      ...unit,
      seats: unit.seats.map((seat) => ({ ...seat, user_id: null, user_name: null })),
    }));
    mockGetBoard.mockResolvedValue(empty);
    mockRemovePlan.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await user.click(await screen.findByRole('button', { name: /Edit this night/ }));
    await user.click(await screen.findByRole('button', { name: 'Remove crew' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove the apparatus crew?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove crew' }));

    await waitFor(() => expect(mockRemovePlan).toHaveBeenCalledWith('night-1'));
    await waitFor(() => expect(screen.queryByText('Outreach · not a shift')).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Apparatus & Crew' })).not.toBeInTheDocument();
  });

  it('offers the open-seat email to a coordinator only', async () => {
    mockGetBoard.mockResolvedValue(board());
    const { unmount } = renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
    await screen.findByText('Outreach · not a shift');
    expect(screen.queryByRole('button', { name: /Email members/ })).not.toBeInTheDocument();
    unmount();

    mockGetBoard.mockResolvedValue(board({ can_manage: true }));
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
    expect(await screen.findByRole('button', { name: /Email members/ })).toBeInTheDocument();
  });

  it('emails the chosen members about the run and shows the last send', async () => {
    mockGetBoard.mockResolvedValueOnce(board({ can_manage: true }));
    mockGetBoard.mockResolvedValue(
      board({
        can_manage: true,
        last_seat_call: { sent_at: '2026-12-01T15:00:00Z', recipients: 9, sent_by_name: 'Coordinator Tester' },
      })
    );
    mockSendSeatCall.mockResolvedValue({
      message: 'Emailed 9 members about 2 nights.',
      recipients: 9,
      failed: 0,
      skipped_opted_out: 1,
      nights_listed: 2,
      sent_at: '2026-12-01T15:00:00Z',
    });
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await user.click(await screen.findByRole('button', { name: /Email members/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Email members about open seats' });
    const send = within(dialog).getByRole('button', { name: /Send email/ });
    expect(send).toBeDisabled();
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Administrative' }));
    expect(await within(dialog).findByText('9 members will be emailed')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Note (optional)'), '  Bring a coat  ');
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);

    await waitFor(() =>
      expect(mockSendSeatCall).toHaveBeenCalledWith('night-1', {
        member_classes: ['administrative'],
        member_statuses: [],
        position_ids: [],
        message: 'Bring a coat',
      })
    );
    expect(await screen.findByText(/Members last emailed about open seats/)).toHaveTextContent(
      '9 members · by Coordinator Tester'
    );
  });

  it('warns in Edit this night when clearing the category would credit nothing', async () => {
    mockGetBoard.mockResolvedValue(board({ can_manage: true }));
    mockEditorOptions.mockResolvedValue({
      apparatus: [],
      categories: [{ id: 'cat-1', name: 'Community Outreach' }],
      mapped_event_types: [],
    });
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await user.click(await screen.findByRole('button', { name: /Edit this night/ }));
    const category = await screen.findByLabelText('Admin Hours category');
    await screen.findByRole('option', { name: 'Community Outreach' });
    expect(screen.queryByText(/hours won’t be credited/)).not.toBeInTheDocument();

    await user.selectOptions(category, '');

    expect(await screen.findByText(/hours won’t be credited/)).toBeInTheDocument();
  });

  it('draws each seat as the crew board does, with "Open position" for an empty one', async () => {
    mockGetBoard.mockResolvedValue(board());
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    expect(await screen.findByText('J. Ramirez')).toBeInTheDocument();
    expect(screen.getAllByText('Open position')).toHaveLength(3);
  });

  it('leaves where the hours go to the badges rather than repeating it below', async () => {
    mockGetBoard.mockResolvedValue(board());
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    expect(await screen.findByText('Hours: Community Outreach')).toBeInTheDocument();
    expect(screen.queryByText(/Admin Hours → Community Outreach/)).not.toBeInTheDocument();
    expect(screen.queryByText(/never count as shift hours/)).not.toBeInTheDocument();
  });

  it('marks a non-essential seat optional and counts the essential seats first', async () => {
    const base = board();
    const unit = nth(base.units, 0);
    mockGetBoard.mockResolvedValue({
      ...base,
      units: [
        {
          ...unit,
          // The last Elf is welcome but optional.
          seats: unit.seats.map((seat, index) =>
            index === unit.seats.length - 1 ? { ...seat, is_essential: false } : seat
          ),
        },
      ],
    });
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    expect(
      await screen.findByText('Night 1 of 2 · from “Santamobile — Full” · Essential 1/3 · 1 of 4 filled')
    ).toBeInTheDocument();
    expect(screen.getByText('Optional position')).toBeInTheDocument();
    expect(screen.getAllByText('Open position')).toHaveLength(2);
  });

  it('sends whether each seat is essential when a night is edited', async () => {
    mockGetBoard.mockResolvedValue(board({ can_manage: true }));
    mockEditorOptions.mockResolvedValue({ apparatus: [], categories: [], mapped_event_types: [] });
    mockUpdatePlan.mockReset();
    mockUpdatePlan.mockResolvedValue(board({ can_manage: true }));
    const user = userEvent.setup();
    renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

    await user.click(await screen.findByRole('button', { name: /Edit this night/ }));
    const essential = await screen.findAllByRole('checkbox', { name: /Essential/ });
    expect(essential).toHaveLength(4);
    await user.click(nth(essential, 3));
    await user.click(screen.getByRole('button', { name: 'Save this night' }));

    await waitFor(() => expect(mockUpdatePlan).toHaveBeenCalledTimes(1));
    const payload = mockUpdatePlan.mock.calls[0]?.[1] as { units: { seats: { is_essential: boolean }[] }[] };
    expect(nth(payload.units, 0).seats.map((seat) => seat.is_essential)).toEqual([true, true, true, false]);
  });

  describe('when sign-ups need approval', () => {
    it('asks for a seat instead of taking it, and says so', async () => {
      mockGetBoard.mockResolvedValue(board({ require_signup_approval: true }));
      mockClaim.mockResolvedValue(
        board({
          require_signup_approval: true,
          my_request: { id: 'req-9', seat_id: 'seat-santa', seat_name: 'Santa', requested_at: FUTURE_START },
        })
      );
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      expect(await screen.findByText('Sign-ups need approval')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
      await user.click(nth(screen.getAllByRole('button', { name: /Ask for this seat/ }), 0));

      expect(mockClaim).toHaveBeenCalledWith('night-1', 'seat-santa');
      expect(await screen.findByText('Your request is waiting')).toBeInTheDocument();
      expect(screen.getByText(/You asked for the Santa seat/)).toBeInTheDocument();
      // One waiting request per night: no second seat is offered.
      expect(screen.queryByRole('button', { name: /Ask for this seat/ })).not.toBeInTheDocument();
    });

    it('lets the member withdraw their request', async () => {
      const mine = { id: 'req-9', seat_id: 'seat-santa', seat_name: 'Santa', requested_at: FUTURE_START };
      mockGetBoard.mockResolvedValue(board({ require_signup_approval: true, my_request: mine }));
      mockWithdraw.mockResolvedValue(board({ require_signup_approval: true }));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Withdraw request' }));

      expect(mockWithdraw).toHaveBeenCalledWith('night-1', 'req-9');
      expect(await screen.findAllByRole('button', { name: /Ask for this seat/ })).toHaveLength(3);
    });

    it('shows a coordinator who is waiting, and approves one', async () => {
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true }));
      mockApprove.mockResolvedValue(board({ can_manage: true, require_signup_approval: true }));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      expect(await screen.findByText('2 requests waiting')).toBeInTheDocument();
      expect(screen.getByText('A. Kim')).toBeInTheDocument();
      expect(screen.getByText('B. Lee')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Approve B. Lee for Santa' }));

      expect(mockApprove).toHaveBeenCalledWith('night-1', 'req-2', false);
    });

    it('asks before seating someone who crews another night at the same time', async () => {
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true }));
      mockApprove
        .mockRejectedValueOnce(overlap())
        .mockResolvedValueOnce(board({ can_manage: true, require_signup_approval: true }));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Approve B. Lee for Santa' }));
      expect(await screen.findByText(/already on the crew for Parade at the same time/)).toBeInTheDocument();
      expect(mockApprove).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole('button', { name: 'Assign anyway' }));

      await waitFor(() => expect(mockApprove).toHaveBeenLastCalledWith('night-1', 'req-2', true));
      await waitFor(() => expect(screen.queryByText('B. Lee')).not.toBeInTheDocument());
    });

    it('leaves the request waiting when the coordinator chooses someone else', async () => {
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true }));
      mockApprove.mockRejectedValueOnce(overlap());
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Approve B. Lee for Santa' }));
      await user.click(await screen.findByRole('button', { name: 'Choose someone else' }));

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign anyway' })).not.toBeInTheDocument());
      expect(mockApprove).toHaveBeenCalledTimes(1);
      expect(screen.getByText('B. Lee')).toBeInTheDocument();
    });

    it('declines with the coordinator’s note', async () => {
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true }));
      mockDecline.mockResolvedValue(withRequests([nth(REQUESTS, 1)], { can_manage: true }));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Decline A. Kim for Santa' }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByRole('textbox'), 'Santa is already booked.');
      await user.click(within(dialog).getByRole('button', { name: 'Decline request' }));

      expect(mockDecline).toHaveBeenCalledWith('night-1', 'req-1', 'Santa is already booked.');
      await waitFor(() => expect(screen.queryByText('A. Kim')).not.toBeInTheDocument());
    });

    it('offers no answer once the night has started', async () => {
      const started = new Date(Date.now() - 600_000).toISOString();
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true, start_datetime: started }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      expect(await screen.findByText('A. Kim')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Ask for this seat/ })).not.toBeInTheDocument();
    });

    it('shows a member nobody else’s request', async () => {
      mockGetBoard.mockResolvedValue(withRequests([], { can_manage: false }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await screen.findByText('Sign-ups need approval');
      expect(screen.queryByText(/requests? waiting/)).not.toBeInTheDocument();
    });
  });

  describe('taking and leaving a seat closes when the night starts', () => {
    const started = () => new Date(Date.now() - 600_000).toISOString();
    const mine = (overrides: Partial<CrewBoard> = {}): CrewBoard => {
      const base = board({ my_seat_id: 'seat-santa', ...overrides });
      const unit = nth(base.units, 0);
      return {
        ...base,
        units: [
          {
            ...unit,
            seats: unit.seats.map((s) =>
              s.id === 'seat-santa' ? { ...s, user_id: 'u-me', user_name: 'Me', is_me: true } : s
            ),
          },
        ],
      };
    };

    it('offers neither to a member on a started night', async () => {
      mockGetBoard.mockResolvedValue(board({ start_datetime: started() }));
      const { unmount } = renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
      await screen.findByText('J. Ramirez');
      expect(screen.queryByRole('button', { name: /Sign myself up|Sign me up/ })).not.toBeInTheDocument();
      unmount();

      mockGetBoard.mockResolvedValue(mine({ start_datetime: started(), can_manage: false }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
      await screen.findByText('J. Ramirez');
      expect(screen.queryByRole('button', { name: /Give up my spot as/ })).not.toBeInTheDocument();
    });

    it('lets a member leave before it starts and tells the page', async () => {
      mockGetBoard.mockResolvedValue(mine());
      mockRelease.mockResolvedValue(board());
      const onMySeatChange = vi.fn();
      const user = userEvent.setup();
      renderWithRouter(
        <EventApparatusCrewCard eventId="night-1" timezone="America/New_York" onMySeatChange={onMySeatChange} />
      );

      await user.click(nth(await screen.findAllByRole('button', { name: /Give up my spot as/ }), 0));
      await user.click(await screen.findByRole('button', { name: 'Give up my spot' }));

      await waitFor(() => expect(onMySeatChange).toHaveBeenCalledTimes(1));
    });
  });

  describe('app review B2 pass 7', () => {
    /** Waiting requests on two different seats: Santa and the second Elf. */
    const twoSeatsWaiting = (): CrewBoard => {
      const base = board({ require_signup_approval: true, can_manage: true });
      const unit = nth(base.units, 0);
      return {
        ...base,
        units: [
          {
            ...unit,
            seats: unit.seats.map((s) =>
              s.id === 'seat-santa'
                ? { ...s, requests: [nth(REQUESTS, 0)] }
                : s.id === 'seat-elf-2'
                  ? {
                      ...s,
                      requests: [{ id: 'req-3', user_id: 'u-ray', user_name: 'C. Ray', requested_at: FUTURE_START }],
                    }
                  : s
            ),
          },
        ],
      };
    };

    // AP2-19: one pending slot per board, set per action, let a second
    // seat's action free the first's buttons while it was still in flight.
    it('holds every seat action while one is answering', async () => {
      mockGetBoard.mockResolvedValue(twoSeatsWaiting());
      mockApprove.mockReturnValue(new Promise(() => undefined));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Approve A. Kim for Santa' }));

      expect(screen.getByRole('button', { name: /^Approve C\. Ray for Elf/ })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: /^Approve C\. Ray for Elf/ }));
      expect(mockApprove).toHaveBeenCalledTimes(1);
    });

    // AP2-20: the requests block kept a grid span from before the row became
    // a flex row, so it sat beside the seat on a wide card.
    it('sets the waiting requests out under the seat, full width', async () => {
      mockGetBoard.mockResolvedValue(withRequests(REQUESTS, { can_manage: true }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      const block = await screen.findByRole('group', { name: 'Requests waiting for Santa' });
      expect(block).toHaveClass('basis-full');
    });

    // AP2-21: a failed driver check left the list reading "Checking…" for good.
    it('says the driver check failed instead of checking forever', async () => {
      mockGetBoard.mockResolvedValue(board({ can_manage: true }));
      mockRelease.mockResolvedValue(board({ can_manage: true }));
      mockDriverCandidates.mockRejectedValue(new Error('500'));
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: 'Change…' }));

      expect(await screen.findByText('Could not check who can drive. Assigning still checks it.')).toBeInTheDocument();
      expect(screen.queryByText('Checking…')).not.toBeInTheDocument();
    });
  });

  it('changes no plan and messages nobody from a shared station', async () => {
    useAuthStore.setState({ user: { station: { id: 's1', name: 'Hall', areas: ['events'] } } as never });
    try {
      mockGetBoard.mockResolvedValue(board({ can_manage: true }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      expect(await screen.findByText(/One night|Night 1 of/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Edit this night/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Message crew/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Email members/ })).not.toBeInTheDocument();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  describe('Message crew', () => {
    it('sends this night’s crew a message and shows it as the last one', async () => {
      const sentAt = new Date().toISOString();
      mockGetBoard.mockResolvedValueOnce(board({ can_manage: true })).mockResolvedValueOnce(
        board({
          can_manage: true,
          last_crew_message: { sent_at: sentAt, recipients: 1, sent_by_name: 'A. Chief', message: 'Meet at 5:30.' },
        })
      );
      mockMessageCrew.mockResolvedValue({
        message: 'Messaged 1 crew member.',
        recipients: 1,
        emailed: 1,
        sent_at: sentAt,
      });
      const user = userEvent.setup();
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await user.click(await screen.findByRole('button', { name: /Message crew/ }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Goes to the 1 member with a seat on this night/)).toBeInTheDocument();
      const send = within(dialog).getByRole('button', { name: /Send to crew/ });
      expect(send).toBeDisabled();
      await user.type(within(dialog).getByRole('textbox', { name: 'Message' }), '  Meet at 5:30.  ');
      await user.click(send);

      expect(mockMessageCrew).toHaveBeenCalledWith('night-1', 'Meet at 5:30.');
      expect(await screen.findByText(/Crew last messaged/)).toBeInTheDocument();
      expect(screen.getByText('“Meet at 5:30.”')).toBeInTheDocument();
    });

    it('is not offered with nobody seated, or to a member', async () => {
      const unit = nth(board().units, 0);
      const empty = board({
        can_manage: true,
        crew_recipients: 0,
        units: [{ ...unit, seats: unit.seats.map((s) => ({ ...s, user_id: null, user_name: null })) }],
      });
      mockGetBoard.mockResolvedValue(empty);
      const { unmount } = renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
      await screen.findByText('Outreach · not a shift');
      expect(screen.queryByRole('button', { name: /Message crew/ })).not.toBeInTheDocument();
      unmount();

      mockGetBoard.mockResolvedValue(board({ can_manage: false }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);
      await screen.findByText('Outreach · not a shift');
      expect(screen.queryByRole('button', { name: /Message crew/ })).not.toBeInTheDocument();
    });

    it('is not offered when the only seat holder has left the department', async () => {
      // The seat is still filled, but the server counts no one a send reaches.
      mockGetBoard.mockResolvedValue(board({ can_manage: true, crew_recipients: 0 }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await screen.findByText('Outreach · not a shift');
      expect(screen.queryByRole('button', { name: /Message crew/ })).not.toBeInTheDocument();
    });

    it('is not offered on a draft night, which the server refuses to message', async () => {
      mockGetBoard.mockResolvedValue(board({ can_manage: true, is_draft: true }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      await screen.findByText('Outreach · not a shift');
      expect(screen.queryByRole('button', { name: /Message crew/ })).not.toBeInTheDocument();
    });

    it('is still offered once attendance is finalized, for a thank-you', async () => {
      mockGetBoard.mockResolvedValue(board({ can_manage: true, attendance_finalized: true }));
      renderWithRouter(<EventApparatusCrewCard eventId="night-1" timezone="America/New_York" />);

      expect(await screen.findByRole('button', { name: /Message crew/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Edit this night/ })).not.toBeInTheDocument();
    });
  });
});
