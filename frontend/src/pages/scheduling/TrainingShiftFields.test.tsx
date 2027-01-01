/**
 * Building a shift as a training shift (owner decision, 2026-12-22): the
 * officer sees the crew it will have, in riding order, and never a fifth seat
 * on a four-seat rig.
 */

import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ORDINARY_SHIFT,
  trainingSeatRequests,
  type TrainingShiftChoice,
} from '../../modules/scheduling/utils/trainingShift';
import { TrainingShiftFields } from './TrainingShiftFields';

vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve(),
  getCachedShiftSettings: () => ({ customPositions: [] }),
}));

const crew = (...names: string[]) => names.map((position) => ({ position, required: true }));

const setup = (names: string[], hasSpare: boolean, seatsShort = 0) => {
  const latest = vi.fn<(value: TrainingShiftChoice) => void>();
  const Harness = () => {
    const [value, setValue] = useState(ORDINARY_SHIFT);
    return (
      <TrainingShiftFields
        slots={crew(...names)}
        hasSpare={hasSpare}
        seatsShort={seatsShort}
        apparatusChosen
        value={value}
        onChange={(next) => {
          latest(next);
          setValue(next);
        }}
      />
    );
  };
  render(<Harness />);
  return latest;
};

const seats = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

describe('TrainingShiftFields', () => {
  it.each([
    ['an engine', ['officer', 'driver', 'firefighter', 'firefighter'], 'Firefighter'],
    ['an ambulance', ['officer', 'driver', 'ems', 'ems'], 'EMT'],
  ])('lists the crew of a training shift on %s', async (_rig, names, last) => {
    setup(names, false);
    await userEvent.selectOptions(screen.getByLabelText('Training shift'), 'driver');
    expect(seats()).toEqual(['Officer', 'Driver Trainer', 'Driving Candidate', last]);
  });

  it('uses a spare seat first and gives nobody’s up', async () => {
    const latest = setup(['officer', 'driver', 'firefighter'], true);
    await userEvent.selectOptions(screen.getByLabelText('Training shift'), 'driver');
    expect(seats()).toEqual(['Officer', 'Driver Trainer', 'Driving Candidate', 'Firefighter']);
    expect(trainingSeatRequests(latest.mock.lastCall?.[0] ?? ORDINARY_SHIFT)).toEqual([{ position: 'driver' }]);
  });

  it('sends the crew seat the officer picks', async () => {
    const latest = setup(['officer', 'driver', 'firefighter'], false);
    await userEvent.selectOptions(screen.getByLabelText('Training shift'), 'driver');
    expect(within(screen.getByLabelText('The trainee uses')).queryByText('A spare seat')).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('The trainee uses'), 'officer');
    expect(trainingSeatRequests(latest.mock.lastCall?.[0] ?? ORDINARY_SHIFT)).toEqual([
      { position: 'driver', in_place_of: 'officer' },
    ]);
  });

  it('says where to add the seat when the apparatus names no crew seats', () => {
    setup([], false);
    expect(screen.queryByLabelText('Training shift')).not.toBeInTheDocument();
    expect(screen.getByText(/lists no crew positions/)).toBeInTheDocument();
  });

  it('offers no training seat when the crew is bigger than the apparatus', () => {
    setup(['officer', 'driver', 'ems', 'ems'], false, 1);
    expect(screen.queryByLabelText('Training shift')).not.toBeInTheDocument();
    expect(screen.getByText(/needs 1 more seat than the apparatus has/)).toBeInTheDocument();
  });

  it('is an ordinary shift until the officer says otherwise', () => {
    setup(['officer', 'driver'], false);
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(trainingSeatRequests(ORDINARY_SHIFT)).toEqual([]);
  });
});
