/**
 * The training seats on a shift (owner decision, 2026-12-10).
 *
 * What is asserted here is what each viewer is offered, because the server
 * decides everything else: a candidate sees a way into a seat that is theirs
 * to take, an officer sees a switch for each seat that can make a shift a
 * training shift and the one-step move for a shift that is already filled,
 * and a member who is neither sees no controls at all.
 *
 * Whether a seat wants a designated trainer, and whether one is aboard, is
 * likewise the server's: these tests feed its `trainer_*` fields in and
 * assert only what is said about them (owner decision, 2026-12-11).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { AssignmentStatus } from '../../constants/enums';
import type { Assignment } from '../../types/scheduling';
import { ConfirmProvider } from '../../contexts/ConfirmContext';
import { TrainingSeatsSection } from './TrainingSeatsSection';

vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve(),
  getCachedShiftSettings: () => ({ customPositions: [{ value: 'rope_team', label: 'Rope Team' }] }),
}));

const assignment = (id: string, name: string, position: string): Assignment => ({
  id,
  user_id: `user-${id}`,
  shift_id: 'shift-1',
  position,
  status: AssignmentStatus.CONFIRMED,
  user_name: name,
});

const DRIVER_SEAT = { position: 'driver', seat: 'training:driver' };
const OFFICER_SEAT = { position: 'officer', seat: 'training:officer' };

type Props = ComponentProps<typeof TrainingSeatsSection>;

const setup = (overrides: Partial<Props> = {}) => {
  const props: Props = {
    trainingSeats: [],
    trainees: [],
    crew: [],
    shiftSeats: [],
    canManageSeats: false,
    canSelfSignUp: false,
    canSignUpFor: () => false,
    signingUp: false,
    onSignup: vi.fn(),
    onAssign: vi.fn(),
    onSetSeats: vi.fn(() => Promise.resolve()),
    onMove: vi.fn(() => Promise.resolve()),
    renderAssignmentRow: (a) => <div data-testid="trainee-row">{a.user_name}</div>,
    ...overrides,
  };
  return {
    props,
    ...render(
      <ConfirmProvider>
        <TrainingSeatsSection {...props} />
      </ConfirmProvider>
    ),
  };
};

describe('TrainingSeatsSection', () => {
  it('shows nothing on an ordinary shift to a member who cannot manage it', () => {
    const { container } = setup();
    expect(container).toBeEmptyDOMElement();
  });

  it('offers an open training seat to a member cleared for it, and to nobody else', async () => {
    const onSignup = vi.fn();
    setup({
      trainingSeats: [DRIVER_SEAT, OFFICER_SEAT],
      canSelfSignUp: true,
      canSignUpFor: (seat) => seat === 'training:driver',
      onSignup,
    });

    expect(screen.getByText('Driving Candidate')).toBeInTheDocument();
    expect(screen.getByText('Officer Candidate')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign myself up as Officer Candidate' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sign myself up as Driving Candidate' }));
    expect(onSignup).toHaveBeenCalledTimes(1);
    expect(onSignup).toHaveBeenCalledWith('training:driver');
  });

  it('withholds signup from a member already on the shift', () => {
    setup({ trainingSeats: [DRIVER_SEAT], canSelfSignUp: false, canSignUpFor: () => true });
    expect(screen.queryByRole('button', { name: /Sign myself up/ })).not.toBeInTheDocument();
  });

  it('lists a trainee in their seat and leaves the other seat open', () => {
    setup({
      trainingSeats: [DRIVER_SEAT, OFFICER_SEAT],
      trainees: [assignment('a1', 'Cody Candidate', 'training:driver')],
    });

    expect(screen.getByTestId('trainee-row')).toHaveTextContent('Cody Candidate');
    expect(screen.queryByText('Driving Candidate')).not.toBeInTheDocument();
    expect(screen.getByText('Officer Candidate')).toBeInTheDocument();
  });

  it('pairs two seats of one kind with two different members', () => {
    setup({
      trainingSeats: [DRIVER_SEAT, DRIVER_SEAT],
      trainees: [
        assignment('a1', 'Cody Candidate', 'training:driver'),
        assignment('a2', 'Cara Candidate', 'training:driver'),
      ],
    });

    expect(screen.getAllByTestId('trainee-row').map((row) => row.textContent)).toEqual([
      'Cody Candidate',
      'Cara Candidate',
    ]);
  });

  it('lets an officer make an ordinary shift a training shift in one tap', async () => {
    const onSetSeats = vi.fn(() => Promise.resolve());
    setup({ canManageSeats: true, onSetSeats });

    const driver = screen.getByRole('checkbox', { name: /Driver\/Operator training seat/ });
    expect(driver).not.toBeChecked();
    await userEvent.click(driver);

    expect(onSetSeats).toHaveBeenCalledTimes(1);
    expect(onSetSeats).toHaveBeenCalledWith([{ position: 'driver' }]);
  });

  it('adds the officer seat beside the driver seat rather than replacing it', async () => {
    const onSetSeats = vi.fn(() => Promise.resolve());
    setup({ canManageSeats: true, trainingSeats: [DRIVER_SEAT], onSetSeats });

    await userEvent.click(screen.getByRole('checkbox', { name: /Officer training seat/ }));
    expect(onSetSeats).toHaveBeenCalledTimes(1);
    expect(onSetSeats).toHaveBeenCalledWith([{ position: 'driver' }, { position: 'officer' }]);
  });

  it('takes an empty seat away, and only that one', async () => {
    const onSetSeats = vi.fn(() => Promise.resolve());
    setup({ canManageSeats: true, trainingSeats: [DRIVER_SEAT, OFFICER_SEAT], onSetSeats });

    await userEvent.click(screen.getByRole('checkbox', { name: /Driver\/Operator training seat/ }));
    expect(onSetSeats).toHaveBeenCalledTimes(1);
    expect(onSetSeats).toHaveBeenCalledWith([{ position: 'officer' }]);
  });

  it('will not offer to take away a seat somebody is sitting in', () => {
    setup({
      canManageSeats: true,
      trainingSeats: [DRIVER_SEAT],
      trainees: [assignment('a1', 'Cody Candidate', 'training:driver')],
    });

    const driver = screen.getByRole('checkbox', { name: /Driver\/Operator training seat/ });
    expect(driver).toBeChecked();
    expect(driver).toBeDisabled();
  });

  it('moves a seated crew member into a training seat the shift does not have yet', async () => {
    const onMove = vi.fn(() => Promise.resolve());
    setup({
      canManageSeats: true,
      crew: [assignment('a1', 'Cody Candidate', 'firefighter'), assignment('a2', 'Olive Officer', 'firefighter')],
      onMove,
    });

    const move = screen.getByRole('button', { name: 'Move' });
    expect(move).toBeDisabled();

    await userEvent.selectOptions(
      screen.getByLabelText('Move a crew member into a training seat'),
      screen.getByRole('option', { name: 'Olive Officer — Firefighter' })
    );
    await userEvent.selectOptions(screen.getByLabelText('Training seat'), 'officer');
    await userEvent.click(move);

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('a2', 'officer');
  });

  describe('which seats can have a training seat', () => {
    const boxNames = () =>
      screen.getAllByRole('checkbox').map((box) => (box as HTMLInputElement).labels?.[0]?.textContent);

    it('offers the driver and the officer on a shift that names no seats of its own', () => {
      setup({ canManageSeats: true });

      expect(boxNames()).toEqual(['Driver/Operator training seat', 'Officer training seat']);
    });

    it('offers each seat the crew carries once, after the driver and the officer', () => {
      setup({
        canManageSeats: true,
        shiftSeats: ['officer', 'Driver', 'firefighter', 'firefighter', 'ems', 'rope_team', 'FIREFIGHTER'],
      });

      expect(boxNames()).toEqual([
        'Driver/Operator training seat',
        'Officer training seat',
        'Firefighter training seat',
        'EMT training seat',
        'Rope Team training seat',
      ]);
    });

    it('never offers a training seat for a training seat', () => {
      setup({ canManageSeats: true, shiftSeats: ['firefighter', 'training:driver', 'Training: officer'] });

      expect(boxNames()).toEqual([
        'Driver/Operator training seat',
        'Officer training seat',
        'Firefighter training seat',
      ]);
    });

    it('adds a training seat beside one of the department’s own seats', async () => {
      const onSetSeats = vi.fn(() => Promise.resolve());
      setup({
        canManageSeats: true,
        shiftSeats: ['driver', 'rope_team'],
        trainingSeats: [DRIVER_SEAT],
        onSetSeats,
      });

      await userEvent.click(screen.getByRole('checkbox', { name: /Rope Team training seat/ }));
      expect(onSetSeats).toHaveBeenCalledTimes(1);
      expect(onSetSeats).toHaveBeenCalledWith([{ position: 'driver' }, { position: 'rope_team' }]);
    });

    it('keeps a box for a training seat the shift has beside a seat its crew does not carry', async () => {
      const onSetSeats = vi.fn(() => Promise.resolve());
      setup({
        canManageSeats: true,
        shiftSeats: ['driver'],
        trainingSeats: [{ position: 'rope_team', seat: 'training:rope_team' }],
        onSetSeats,
      });

      const box = screen.getByRole('checkbox', { name: /Rope Team training seat/ });
      expect(box).toBeChecked();
      await userEvent.click(box);
      expect(onSetSeats).toHaveBeenCalledTimes(1);
      expect(onSetSeats).toHaveBeenCalledWith([]);
    });

    it('offers the same seats to move a crew member into', async () => {
      const onMove = vi.fn(() => Promise.resolve());
      setup({
        canManageSeats: true,
        shiftSeats: ['officer', 'driver', 'firefighter', 'rope_team'],
        crew: [assignment('a1', 'Cody Candidate', 'firefighter')],
        onMove,
      });

      const seat = screen.getByLabelText('Training seat');
      expect(
        within(seat)
          .getAllByRole('option')
          .map((option) => option.textContent)
      ).toEqual(['Driver/Operator', 'Officer', 'Firefighter', 'Rope Team']);

      await userEvent.selectOptions(screen.getByLabelText('Move a crew member into a training seat'), 'a1');
      await userEvent.selectOptions(seat, 'rope_team');
      await userEvent.click(screen.getByRole('button', { name: 'Move' }));

      expect(onMove).toHaveBeenCalledTimes(1);
      expect(onMove).toHaveBeenCalledWith('a1', 'rope_team');
    });
  });

  it('says where a designated trainer comes into it, for any seat', () => {
    setup({ canManageSeats: true });

    const explanation = screen.getByText(/rides beside the qualified member/);
    expect(explanation).toHaveTextContent(
      'Where the department has named a trainer card for the seat, the real seat is for a designated trainer from the moment the training seat is added.'
    );
    expect(explanation).not.toHaveTextContent(/driver|officer/i);
  });

  it('opens the assign form on the seat an officer picks', async () => {
    const onAssign = vi.fn();
    setup({ canManageSeats: true, trainingSeats: [OFFICER_SEAT], onAssign });

    await userEvent.click(screen.getByRole('button', { name: 'Assign someone as Officer Candidate' }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onAssign).toHaveBeenCalledWith('training:officer');
  });

  describe('the trainer beside a trainee', () => {
    const trainee = assignment('t1', 'Cody Candidate', 'training:driver');

    it('says a trainer is needed when the trainee has none', () => {
      setup({ trainingSeats: [{ ...DRIVER_SEAT, trainer_needed: true, trainer_user_id: null }], trainees: [trainee] });

      expect(screen.getByRole('status')).toHaveTextContent('Driver/Operator trainer needed.');
      expect(screen.queryByRole('button', { name: /the evaluator/ })).not.toBeInTheDocument();
    });

    it('says a trainer is needed in the seat beside the trainee, by name', () => {
      setup({ trainingSeats: [{ ...DRIVER_SEAT, trainer_needed: true, trainer_user_id: null }], trainees: [trainee] });

      expect(screen.getByRole('status')).toHaveTextContent(
        'Driver/Operator trainer needed. No designated trainer is in the seat beside Cody Candidate.'
      );
    });

    it('names the trainer and offers an officer the evaluator switch, changing nothing until taken', async () => {
      const onSetEvaluator = vi.fn(() => Promise.resolve());
      setup({
        canManageSeats: true,
        trainingSeats: [
          {
            ...DRIVER_SEAT,
            trainer_needed: false,
            trainer_user_id: 'user-fern',
            trainer_name: 'Fern Trainer',
            trainer_can_evaluate: true,
          },
        ],
        trainees: [trainee],
        onSetEvaluator,
      });

      expect(screen.getByText('Driver/Operator trainer: Fern Trainer')).toBeInTheDocument();
      expect(screen.queryByText(/trainer needed/)).not.toBeInTheDocument();
      expect(onSetEvaluator).not.toHaveBeenCalled();

      await userEvent.click(
        screen.getByRole('button', { name: 'Make Fern Trainer the evaluator for Cody Candidate’s report' })
      );
      expect(onSetEvaluator).toHaveBeenCalledTimes(1);
      expect(onSetEvaluator).toHaveBeenCalledWith('t1', 'user-fern');
    });

    it('offers no switch once the trainer is the evaluator', () => {
      setup({
        canManageSeats: true,
        trainingSeats: [
          { ...DRIVER_SEAT, trainer_user_id: 'user-fern', trainer_name: 'Fern Trainer', trainer_can_evaluate: true },
        ],
        trainees: [{ ...trainee, training_evaluator_id: 'user-fern' }],
        onSetEvaluator: vi.fn(() => Promise.resolve()),
      });

      expect(screen.getByText('Driver/Operator trainer: Fern Trainer')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /the evaluator/ })).not.toBeInTheDocument();
    });

    it('offers no switch, and says why, when the trainer could not finish the report', () => {
      setup({
        canManageSeats: true,
        trainingSeats: [
          { ...DRIVER_SEAT, trainer_user_id: 'user-fern', trainer_name: 'Fern Trainer', trainer_can_evaluate: false },
        ],
        trainees: [trainee],
        onSetEvaluator: vi.fn(() => Promise.resolve()),
      });

      expect(screen.queryByRole('button', { name: /the evaluator/ })).not.toBeInTheDocument();
      expect(screen.getByText(/Fern Trainer cannot file trainee reports here/)).toBeInTheDocument();
    });

    it('offers a member who cannot manage the shift no switch', () => {
      setup({
        trainingSeats: [
          { ...DRIVER_SEAT, trainer_user_id: 'user-fern', trainer_name: 'Fern Trainer', trainer_can_evaluate: true },
        ],
        trainees: [trainee],
        onSetEvaluator: vi.fn(() => Promise.resolve()),
      });

      expect(screen.queryByRole('button', { name: /the evaluator/ })).not.toBeInTheDocument();
    });
  });

  describe('the trainer beside an open training seat', () => {
    it('says a trainer is needed as soon as the seat exists, without speaking of a trainee', () => {
      setup({ trainingSeats: [{ ...DRIVER_SEAT, trainer_needed: true, trainer_user_id: null }] });

      const notice = screen.getByRole('status');
      expect(notice).toHaveTextContent(
        'Driver/Operator trainer needed. No designated trainer is in the Driver/Operator seat.'
      );
      expect(notice).not.toHaveTextContent(/trainee|beside/);
      // The seat itself is still open and still drawn.
      expect(screen.getByText('Driving Candidate')).toBeInTheDocument();
    });

    it('names the trainer already in the real seat', () => {
      setup({
        trainingSeats: [
          { ...OFFICER_SEAT, trainer_needed: false, trainer_user_id: 'user-fern', trainer_name: 'Fern Trainer' },
        ],
      });

      expect(screen.getByText('Officer trainer: Fern Trainer')).toBeInTheDocument();
      expect(screen.queryByText(/trainer needed/)).not.toBeInTheDocument();
    });

    it('offers no evaluator switch, and no note about one, with nobody to evaluate', () => {
      for (const trainer_can_evaluate of [true, false]) {
        const { unmount } = setup({
          canManageSeats: true,
          trainingSeats: [
            { ...DRIVER_SEAT, trainer_user_id: 'user-fern', trainer_name: 'Fern Trainer', trainer_can_evaluate },
          ],
          onSetEvaluator: vi.fn(() => Promise.resolve()),
        });

        expect(screen.getByText('Driver/Operator trainer: Fern Trainer')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /the evaluator/ })).not.toBeInTheDocument();
        expect(screen.queryByText(/cannot file trainee reports/)).not.toBeInTheDocument();
        unmount();
      }
    });

    it('says nothing about a trainer for a seat the department named no trainer card for', () => {
      setup({
        trainingSeats: [
          { position: 'rope_team', seat: 'training:rope_team', trainer_needed: false, trainer_user_id: null },
        ],
      });

      expect(screen.getByText('Rope Team Candidate')).toBeInTheDocument();
      expect(screen.queryByText(/trainer needed/)).not.toBeInTheDocument();
      expect(screen.queryByText(/trainer:/)).not.toBeInTheDocument();
    });

    it('says nothing when the response carries no trainer fields at all', () => {
      setup({ trainingSeats: [DRIVER_SEAT] });

      expect(screen.queryByText(/trainer needed/)).not.toBeInTheDocument();
      expect(screen.queryByText(/trainer:/)).not.toBeInTheDocument();
    });

    it('speaks for one of the department’s own seats in its own name', () => {
      setup({
        trainingSeats: [
          { position: 'rope_team', seat: 'training:rope_team', trainer_needed: true, trainer_user_id: null },
        ],
      });

      expect(screen.getByRole('status')).toHaveTextContent(
        'Rope Team trainer needed. No designated trainer is in the Rope Team seat.'
      );
    });

    it('says it once for two open seats beside the same seat', () => {
      const open = { ...DRIVER_SEAT, trainer_needed: true, trainer_user_id: null };
      setup({ trainingSeats: [open, open] });

      expect(screen.getAllByText('Driving Candidate')).toHaveLength(2);
      expect(screen.getAllByRole('status')).toHaveLength(1);
    });

    it('leaves it to the trainee’s row when one of two seats is taken', () => {
      const seat = { ...DRIVER_SEAT, trainer_needed: true, trainer_user_id: null };
      setup({ trainingSeats: [seat, seat], trainees: [assignment('t1', 'Cody Candidate', 'training:driver')] });

      expect(screen.getAllByRole('status')).toHaveLength(1);
      expect(screen.getByRole('status')).toHaveTextContent('in the seat beside Cody Candidate');
    });
  });

  it('gives a member with no authority no switches and no move form', () => {
    setup({
      trainingSeats: [DRIVER_SEAT],
      crew: [assignment('a1', 'Cody Candidate', 'firefighter')],
    });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign someone/ })).not.toBeInTheDocument();
  });
});

// At 390px the member picker shared one line with the seat picker and the Move
// button, and was squeezed until it read "Cho". On a phone it takes the row.
describe('TrainingSeatsSection move form on a phone', () => {
  it('gives the member picker a line of its own under 640px', () => {
    setup({ canManageSeats: true, crew: [assignment('a-1', 'Lt. Morgan Fitzgerald', 'driver')] });
    const field = screen.getByTestId('training-move-member-field');
    expect(field).toContainElement(screen.getByLabelText('Move a crew member into a training seat'));
    expect(field).toHaveClass('basis-full');
    expect(field).toHaveClass('sm:basis-0');
  });
});

describe('TrainingSeatsSection on a full apparatus', () => {
  const ENGINE = ['officer', 'driver', 'firefighter', 'firefighter'];
  const FERN = assignment('a-fern', 'Fern Ito', 'firefighter');
  const OLIVE = assignment('a-olive', 'Olive Ray', 'firefighter');

  const full = (overrides: Partial<Props> = {}) =>
    setup({ canManageSeats: true, shiftSeats: ENGINE, spareSeats: 0, ...overrides });

  it('asks which crew seat the trainee uses, never the only driver seat', async () => {
    const { props } = full();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Driver/Operator training seat' }));

    expect(props.onSetSeats).not.toHaveBeenCalled();
    const options = within(screen.getByLabelText('The trainee uses')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Choose a seat…', 'Officer', 'Firefighter']);
  });

  it('gives up an open seat without taking anybody off', async () => {
    const { props } = full({ crew: [FERN] });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Driver/Operator training seat' }));
    await userEvent.selectOptions(screen.getByLabelText('The trainee uses'), 'firefighter');
    expect(screen.queryByLabelText(/Who comes off the shift/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add the training seat' }));

    expect(props.onSetSeats).toHaveBeenCalledWith([{ position: 'driver', in_place_of: 'firefighter' }]);
  });

  it('takes the member the officer names off the shift, once they confirm', async () => {
    const { props } = full({ crew: [FERN, OLIVE] });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Driver/Operator training seat' }));
    await userEvent.selectOptions(screen.getByLabelText('The trainee uses'), 'firefighter');
    expect(screen.getByRole('button', { name: 'Add the training seat' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText(/Who comes off the shift/), 'Olive Ray');
    await userEvent.click(screen.getByRole('button', { name: 'Add the training seat' }));

    const dialog = await screen.findByRole('dialog', { name: 'Take Olive Ray off this shift?' });
    expect(props.onSetSeats).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Take them off' }));
    expect(props.onSetSeats).toHaveBeenCalledWith([{ position: 'driver', in_place_of: 'firefighter' }], 'a-olive');
  });

  it('changes nothing when the officer keeps the member on', async () => {
    const { props } = full({ crew: [FERN, OLIVE] });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Driver/Operator training seat' }));
    await userEvent.selectOptions(screen.getByLabelText('The trainee uses'), 'firefighter');
    await userEvent.selectOptions(screen.getByLabelText(/Who comes off the shift/), 'Olive Ray');
    await userEvent.click(screen.getByRole('button', { name: 'Add the training seat' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep them on' }));
    expect(props.onSetSeats).not.toHaveBeenCalled();
  });

  it('keeps the seat an earlier trainee uses when another is added', async () => {
    const { props } = full({
      spareSeats: 1,
      trainingSeats: [{ ...DRIVER_SEAT, in_place_of: 'firefighter' }],
    });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Officer training seat' }));
    expect(props.onSetSeats).toHaveBeenCalledWith([
      { position: 'driver', in_place_of: 'firefighter' },
      { position: 'officer' },
    ]);
  });

  it('leaves the seats themselves to the crew board', () => {
    full({ trainingSeats: [{ ...DRIVER_SEAT, trainer_needed: true }], seatsOnBoard: true });
    expect(screen.queryByText('Driving Candidate')).not.toBeInTheDocument();
    expect(screen.getByText('Driver/Operator trainer needed.')).toBeInTheDocument();
  });
});

// Reported 2027-01-01: four crew seats on an ambulance whose record states fewer.
// The screen read "no spare seat", and every seat it then offered was refused.
describe('TrainingSeatsSection on a shift with more crew seats than the apparatus', () => {
  const AMBULANCE = ['officer', 'driver', 'ems', 'ems'];
  const NICKY = assignment('a-nicky', 'Nicky Lane', 'ems');

  const short = (overrides: Partial<Props> = {}) =>
    setup({
      canManageSeats: true,
      shiftSeats: AMBULANCE,
      spareSeats: 0,
      seatsShort: 1,
      crew: [NICKY],
      ...overrides,
    });

  it('says so and what to correct, before anything is tried', () => {
    short();
    expect(screen.getByRole('status')).toHaveTextContent(
      'This shift needs 1 more seat than the apparatus has, so a trainee cannot be added. ' +
        'Edit the shift to take off a crew seat, or correct the number of seats on the apparatus’s record: its Seating Capacity, or its crew positions when none is entered.'
    );
  });

  it('offers no training seat and no move, which the server would refuse', () => {
    short();
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
    expect(screen.queryByLabelText('The trainee uses')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument();
  });

  it('still lets a training seat come off, and a member move into the free one', async () => {
    const { props } = short({ trainingSeats: [{ ...OFFICER_SEAT, in_place_of: 'ems' }] });
    const seats = within(screen.getByLabelText('Training seat')).getAllByRole('option');
    expect(seats.map((option) => option.textContent)).toEqual(['Officer']);
    await userEvent.selectOptions(screen.getByLabelText('Move a crew member into a training seat'), 'a-nicky');
    await userEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(props.onMove).toHaveBeenCalledWith('a-nicky', 'officer');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Officer training seat' }));
    expect(props.onSetSeats).toHaveBeenCalledWith([]);
  });

  it('names the minimum staffing where the shift lists no crew seats', () => {
    short({ shiftSeats: [], seatsShort: 2 });
    expect(screen.getByRole('status')).toHaveTextContent(/needs 2 more seats .* lower the minimum staffing/);
  });

  it('says nothing to a member who cannot change the seats, or on a shift that fits', () => {
    const { unmount } = short({ canManageSeats: false, trainingSeats: [OFFICER_SEAT] });
    expect(screen.queryByText(/more seat/)).not.toBeInTheDocument();
    unmount();
    short({ seatsShort: 0 });
    expect(screen.queryByText(/more seat/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move' })).toBeInTheDocument();
  });
});
