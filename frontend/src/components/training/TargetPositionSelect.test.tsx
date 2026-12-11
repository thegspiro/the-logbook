/**
 * The Target Position select (owner decision, 2026-12-11): a program can be
 * aimed at one of the department's own seats, by that seat's value, because
 * that value is what makes the program train for the seat.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const settings = vi.hoisted((): { customPositions: { value: string; label: string }[]; loaded: Promise<unknown> } => ({
  customPositions: [],
  loaded: Promise.resolve(),
}));
vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => settings.loaded,
  getCachedShiftSettings: () => ({ customPositions: settings.customPositions }),
}));

import { TargetPositionSelect } from './TargetPositionSelect';
import { departmentSeatLabel } from './targetPositions';

const FIXED = [
  'All Positions',
  'Probationary',
  'Firefighter',
  'Driver Candidate',
  'Driver',
  'Officer',
  'AIC (Attendant in Charge)',
  'EMT',
  'Paramedic',
];

const optionNames = () =>
  within(screen.getByRole('combobox'))
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('TargetPositionSelect', () => {
  beforeEach(() => {
    settings.customPositions = [];
    settings.loaded = Promise.resolve();
  });

  it('offers the fixed positions alone when the department has defined no seats', async () => {
    render(<TargetPositionSelect id="target" value="" onChange={vi.fn()} />);
    await settings.loaded;

    expect(optionNames()).toEqual(FIXED);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('offers the department’s own seats after the fixed ones, by label, and hands back the seat’s value', async () => {
    settings.customPositions = [
      { value: 'rope_team', label: 'Rope Team' },
      { value: 'tillerman', label: 'Tillerman' },
    ];
    const onChange = vi.fn();
    render(<TargetPositionSelect id="target" value="" onChange={onChange} />);

    expect(optionNames()).toEqual([...FIXED, 'Rope Team', 'Tillerman']);
    const group = screen.getByRole('group', { name: 'This department’s own seats' });
    expect(within(group).getAllByRole('option')).toHaveLength(2);

    await userEvent.selectOptions(screen.getByRole('combobox'), 'Rope Team');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('rope_team');
  });

  it('picks up seats that arrive once the settings have loaded', async () => {
    let finish: () => void = () => {};
    settings.loaded = new Promise<void>((resolve) => {
      finish = resolve;
    });
    render(<TargetPositionSelect id="target" value="" onChange={vi.fn()} />);
    expect(optionNames()).toEqual(FIXED);

    settings.customPositions = [{ value: 'rope_team', label: 'Rope Team' }];
    finish();

    expect(await screen.findByRole('option', { name: 'Rope Team' })).toBeInTheDocument();
  });

  it('keeps the fixed positions when the settings cannot be loaded', async () => {
    settings.loaded = Promise.reject(new Error('offline'));
    render(<TargetPositionSelect id="target" value="driver" onChange={vi.fn()} />);
    await settings.loaded.catch(() => undefined);

    expect(optionNames()).toEqual(FIXED);
    expect(screen.getByRole('combobox')).toHaveValue('driver');
  });

  it('shows a department seat as the saved choice', () => {
    settings.customPositions = [{ value: 'rope_team', label: 'Rope Team' }];
    render(<TargetPositionSelect id="target" value="rope_team" onChange={vi.fn()} />);

    expect(screen.getByRole('combobox')).toHaveDisplayValue('Rope Team');
    expect(optionNames()).toEqual([...FIXED, 'Rope Team']);
  });

  it('keeps a saved value neither list names selectable, as it is', () => {
    settings.customPositions = [{ value: 'rope_team', label: 'Rope Team' }];
    render(<TargetPositionSelect id="target" value="tiller" onChange={vi.fn()} />);

    expect(screen.getByRole('combobox')).toHaveValue('tiller');
    expect(optionNames()).toEqual([...FIXED, 'tiller', 'Rope Team']);
  });

  it('does not offer a department seat that spells a fixed position a second time', () => {
    settings.customPositions = [
      { value: 'driver', label: 'Engineer' },
      { value: 'rope_team', label: 'Rope Team' },
    ];
    render(<TargetPositionSelect id="target" value="" onChange={vi.fn()} />);

    expect(optionNames()).toEqual([...FIXED, 'Rope Team']);
  });
});

describe('departmentSeatLabel', () => {
  const seats = [{ value: 'rope_team', label: 'Rope Team' }];

  it('names a department seat, and nothing else', () => {
    expect(departmentSeatLabel('rope_team', seats)).toBe('Rope Team');
    expect(departmentSeatLabel('driver', seats)).toBeUndefined();
    expect(departmentSeatLabel('', seats)).toBeUndefined();
    expect(departmentSeatLabel(null, seats)).toBeUndefined();
    expect(departmentSeatLabel(undefined, seats)).toBeUndefined();
  });
});
