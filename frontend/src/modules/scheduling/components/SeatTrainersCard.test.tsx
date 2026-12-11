/**
 * The Seat trainers card (owner decision, 2026-12-11).
 *
 * What is asserted is the map the card hands back, because that map is saved
 * whole and the server enforces whatever it says: a choice must land on its
 * own seat, clearing one must remove the key rather than store an empty code,
 * and a stored code the card cannot name must survive being looked at.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCatalogue = vi.fn();
vi.mock('../../../services/api', () => ({
  qualificationCatalogueService: {
    get: (...args: unknown[]) => mockCatalogue(...args) as unknown,
  },
}));

import { COURSE_QUALIFICATIONS } from '../../../constants/enums';
import { DEFAULT_SETTINGS } from '../types/shiftSettings';
import type { ShiftSettings } from '../types/shiftSettings';
import { SeatTrainersCard } from './SeatTrainersCard';

const ROPE = {
  id: 'd1',
  code: 'dept_rope_rescue',
  label: 'Rope Rescue Trainer',
  description: null,
  holders: 0,
  seats: [],
};

type Updater = (prev: ShiftSettings) => ShiftSettings;

const setup = (settings: ShiftSettings) => {
  const onSettingsChange = vi.fn<(updater: Updater) => void>();
  render(<SeatTrainersCard settings={settings} onSettingsChange={onSettingsChange} />);
  const lastChange = () => {
    const { calls } = onSettingsChange.mock;
    return calls[calls.length - 1]?.[0]?.(settings).trainerQualifications;
  };
  return { onSettingsChange, lastChange };
};

const optionNames = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('SeatTrainersCard', () => {
  beforeEach(() => {
    mockCatalogue.mockReset();
    mockCatalogue.mockResolvedValue({ built_in: [], department: [ROPE] });
  });

  it('lists the seats a shift can be given and then the department’s own, each by its label', async () => {
    setup({
      ...DEFAULT_SETTINGS,
      enabledPositions: ['officer', 'driver', 'ems'],
      customPositions: [{ value: 'rope_team', label: 'Rope Team' }],
    });

    expect(
      screen.getAllByRole('combobox').map((select) => (select as HTMLSelectElement).labels[0]?.textContent)
    ).toEqual([
      'Officer trainer card',
      'Driver/Operator trainer card',
      'Firefighter trainer card',
      'EMT trainer card',
      'Probationary trainer card',
      'Volunteer trainer card',
      'Other trainer card',
      'Rope Team trainer card',
    ]);
    // Paramedic is not offered to a shift and this department has not enabled it.
    expect(screen.queryByLabelText('Paramedic trainer card')).not.toBeInTheDocument();
  });

  it('shows the stored cards, with no card on a seat that has none', () => {
    setup({ ...DEFAULT_SETTINGS });

    expect(screen.getByLabelText('Driver/Operator trainer card')).toHaveValue('driver_trainer');
    expect(screen.getByLabelText('Officer trainer card')).toHaveValue('officer_trainer');
    expect(screen.getByLabelText('EMT trainer card')).toHaveValue('');
    expect(screen.getByLabelText('EMT trainer card')).toHaveDisplayValue('No trainer card');
  });

  it('offers no card first, then the built-in qualifications, then the department’s own', async () => {
    setup({ ...DEFAULT_SETTINGS });

    const select = screen.getByLabelText('EMT trainer card');
    await within(select).findByRole('option', { name: 'Rope Rescue Trainer' });

    expect(optionNames(select)).toEqual([
      'No trainer card',
      ...COURSE_QUALIFICATIONS.map((q) => q.label),
      'Rope Rescue Trainer',
    ]);
    expect(within(select).getByRole('group', { name: 'Built-in' })).toBeInTheDocument();
    expect(
      within(within(select).getByRole('group', { name: 'This department’s own' })).getByRole('option', {
        name: 'Rope Rescue Trainer',
      })
    ).toBeInTheDocument();
  });

  it('leaves the department group out when the department has defined none', async () => {
    mockCatalogue.mockResolvedValue({ built_in: [], department: [] });
    setup({ ...DEFAULT_SETTINGS, trainerQualifications: { ems: 'dept_retired_card' } });

    const select = screen.getByLabelText('EMT trainer card');
    // The group is also absent before the read lands, so wait for what only
    // the landed read produces.
    await within(select).findByRole('option', { name: 'dept_retired_card (no longer defined)' });

    expect(within(select).queryByRole('group', { name: 'This department’s own' })).not.toBeInTheDocument();
    expect(within(select).getByRole('group', { name: 'Built-in' })).toBeInTheDocument();
  });

  it('gives one of the department’s own seats a department qualification as its card', async () => {
    const user = userEvent.setup();
    const { lastChange } = setup({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'rope_team', label: 'Rope Team' }],
    });

    const select = screen.getByLabelText('Rope Team trainer card');
    await user.selectOptions(select, await within(select).findByRole('option', { name: 'Rope Rescue Trainer' }));

    expect(lastChange()).toEqual({
      driver: 'driver_trainer',
      officer: 'officer_trainer',
      rope_team: 'dept_rope_rescue',
    });
  });

  it('takes the key out of the map when a seat is set back to no trainer card', async () => {
    const user = userEvent.setup();
    const { lastChange } = setup({ ...DEFAULT_SETTINGS });

    await user.selectOptions(screen.getByLabelText('Driver/Operator trainer card'), '');

    expect(lastChange()).toEqual({ officer: 'officer_trainer' });
  });

  it('keeps a stored code neither list defines, and says so once the department’s list is in', async () => {
    const user = userEvent.setup();
    const { lastChange, onSettingsChange } = setup({
      ...DEFAULT_SETTINGS,
      trainerQualifications: { driver: 'dept_retired_card', officer: 'officer_trainer' },
    });

    const select = screen.getByLabelText('Driver/Operator trainer card');
    expect(select).toHaveValue('dept_retired_card');
    expect(
      await within(select).findByRole('option', { name: 'dept_retired_card (no longer defined)' })
    ).toBeInTheDocument();
    expect(select).toHaveValue('dept_retired_card');
    expect(onSettingsChange).not.toHaveBeenCalled();

    // Another seat's change leaves it exactly as it was stored.
    await user.selectOptions(screen.getByLabelText('EMT trainer card'), 'paramedic');
    expect(lastChange()).toEqual({ driver: 'dept_retired_card', officer: 'officer_trainer', ems: 'paramedic' });
  });

  it('does not call a department card undefined when the department’s list could not be read', async () => {
    mockCatalogue.mockRejectedValue(new Error('offline'));
    setup({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'rope_team', label: 'Rope Team' }],
      trainerQualifications: { rope_team: 'dept_rope_rescue' },
    });

    expect(await screen.findByRole('status')).toHaveTextContent(/could not be loaded/);
    const select = screen.getByLabelText('Rope Team trainer card');
    expect(select).toHaveValue('dept_rope_rescue');
    expect(within(select).getByRole('option', { name: 'dept_rope_rescue' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: /no longer defined/ })).not.toBeInTheDocument();
    expect(within(select).getByRole('group', { name: 'Built-in' })).toBeInTheDocument();
  });

  it('still lists a built-in seat that is not enabled while a card is stored for it', () => {
    setup({
      ...DEFAULT_SETTINGS,
      enabledPositions: ['officer'],
      trainerQualifications: { paramedic: 'driver_trainer' },
    });

    expect(screen.getByLabelText('Paramedic trainer card')).toHaveValue('driver_trainer');
    expect(screen.queryByLabelText('Captain trainer card')).not.toBeInTheDocument();
  });

  it('explains the rule the cards set', () => {
    setup({ ...DEFAULT_SETTINGS });

    expect(screen.getByRole('heading', { name: 'Seat trainers' })).toBeInTheDocument();
    const select = screen.getByLabelText('Officer trainer card');
    expect(select).toHaveAccessibleDescription(
      /only members holding that seat’s trainer card can sign up for the real seat/
    );
    expect(select).toHaveAccessibleDescription(/must also be qualified for the seat/);
    expect(select).toHaveAccessibleDescription(/A seat with no trainer card has no such rule/);
  });
});
