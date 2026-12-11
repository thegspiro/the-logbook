/**
 * The training seats on a shift (owner decision, 2026-12-10).
 *
 * What is asserted here is what each viewer is offered, because the server
 * decides everything else: a candidate sees a way into a seat that is theirs
 * to take, an officer sees the two switches that make a shift a training
 * shift and the one-step move for a shift that is already filled, and a
 * member who is neither sees no controls at all.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { AssignmentStatus } from '../../constants/enums';
import type { Assignment } from '../../types/scheduling';
import { TrainingSeatsSection } from './TrainingSeatsSection';

vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve(),
  getCachedShiftSettings: () => ({ customPositions: [] }),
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
  return { props, ...render(<TrainingSeatsSection {...props} />) };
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

    expect(screen.getByText('Driver/Operator (training)')).toBeInTheDocument();
    expect(screen.getByText('Officer (training)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign myself up as Officer (training)' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sign myself up as Driver/Operator (training)' }));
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
    expect(screen.queryByText('Driver/Operator (training)')).not.toBeInTheDocument();
    expect(screen.getByText('Officer (training)')).toBeInTheDocument();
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
    expect(onSetSeats).toHaveBeenCalledWith(['driver']);
  });

  it('adds the officer seat beside the driver seat rather than replacing it', async () => {
    const onSetSeats = vi.fn(() => Promise.resolve());
    setup({ canManageSeats: true, trainingSeats: [DRIVER_SEAT], onSetSeats });

    await userEvent.click(screen.getByRole('checkbox', { name: /Officer training seat/ }));
    expect(onSetSeats).toHaveBeenCalledTimes(1);
    expect(onSetSeats).toHaveBeenCalledWith(['driver', 'officer']);
  });

  it('takes an empty seat away, and only that one', async () => {
    const onSetSeats = vi.fn(() => Promise.resolve());
    setup({ canManageSeats: true, trainingSeats: [DRIVER_SEAT, OFFICER_SEAT], onSetSeats });

    await userEvent.click(screen.getByRole('checkbox', { name: /Driver\/Operator training seat/ }));
    expect(onSetSeats).toHaveBeenCalledTimes(1);
    expect(onSetSeats).toHaveBeenCalledWith(['officer']);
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

  it('opens the assign form on the seat an officer picks', async () => {
    const onAssign = vi.fn();
    setup({ canManageSeats: true, trainingSeats: [OFFICER_SEAT], onAssign });

    await userEvent.click(screen.getByRole('button', { name: 'Assign someone as Officer (training)' }));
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

    it('says nothing about a trainer on a seat nobody is training in', () => {
      setup({ trainingSeats: [DRIVER_SEAT] });

      expect(screen.queryByText(/trainer needed/)).not.toBeInTheDocument();
      expect(screen.queryByText(/trainer:/)).not.toBeInTheDocument();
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
