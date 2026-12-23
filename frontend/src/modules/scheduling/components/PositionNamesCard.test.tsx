import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCatalogue = vi.fn();
vi.mock('../../../services/api', () => ({
  qualificationCatalogueService: {
    get: (...args: unknown[]) => mockCatalogue(...args) as unknown,
  },
}));

import { DEFAULT_SETTINGS } from '../types/shiftSettings';
import type { ShiftSettings } from '../types/shiftSettings';
import { PositionNamesCard } from './PositionNamesCard';

describe('PositionNamesCard', () => {
  beforeEach(() => {
    mockCatalogue.mockReset();
    mockCatalogue.mockResolvedValue({ built_in: [], department: [] });
  });

  it('offers the department’s own qualifications for a custom seat, and ticks one', async () => {
    mockCatalogue.mockResolvedValue({
      built_in: [],
      department: [
        { id: 'd1', code: 'dept_rescue_swimmer', label: 'Rescue Swimmer', description: null, holders: 0, seats: [] },
      ],
    });
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'swimmer', label: 'Swimmer', qualifications: ['emt'] }],
    };
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    const box = await screen.findByRole('checkbox', { name: 'Rescue Swimmer qualifies for Swimmer' });
    expect(box).not.toBeChecked();
    await user.click(box);

    const updater = onSettingsChange.mock.calls[0]?.[0];
    expect(updater?.(settings).customPositions).toEqual([
      { value: 'swimmer', label: 'Swimmer', qualifications: ['emt', 'dept_rescue_swimmer'] },
    ]);
  });

  it('keeps the built-in qualifications on offer when the catalogue cannot be read', async () => {
    mockCatalogue.mockRejectedValue(new Error('offline'));
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'swimmer', label: 'Swimmer' }],
    };
    render(<PositionNamesCard settings={settings} onSettingsChange={vi.fn()} allPositionOptions={[]} />);

    expect(await screen.findByRole('checkbox', { name: 'EMT qualifies for Swimmer' })).toBeInTheDocument();
  });

  it('names the custom position field and adds what is typed into it', async () => {
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(
      <PositionNamesCard settings={DEFAULT_SETTINGS} onSettingsChange={onSettingsChange} allPositionOptions={[]} />
    );

    await user.type(screen.getByRole('textbox', { name: 'Custom position name' }), 'Tillerman');
    await user.click(screen.getByRole('button', { name: 'Add Position' }));

    const { calls } = onSettingsChange.mock;
    const updater = calls[calls.length - 1]?.[0];
    expect(updater?.(DEFAULT_SETTINGS).customPositions).toContainEqual({ value: 'tillerman', label: 'Tillerman' });
  });

  it('marks a custom seat as driving the apparatus', async () => {
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'engineer', label: 'Engineer' }],
    };
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    const box = screen.getByRole('checkbox', { name: 'Engineer drives apparatus' });
    expect(box).not.toBeChecked();
    await user.click(box);

    const updater = onSettingsChange.mock.calls[0]?.[0];
    expect(updater?.(settings).customPositions).toEqual([
      { value: 'engineer', label: 'Engineer', drivesApparatus: true },
    ]);
  });

  it('maps a certification to a custom seat, and unmaps it', async () => {
    // SCHED-CUSTOM-SEAT owner decision (2026-11-01): a certification may
    // confer one of the department's own seats; the mapping is saved on the
    // seat's own entry, which the server reads in every eligibility answer.
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [
        { value: 'swiftwater', label: 'Swiftwater Rescuer', qualifications: ['paramedic'] },
        { value: 'rope_team', label: 'Rope Team' },
      ],
    };
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    expect(screen.getByRole('checkbox', { name: 'Paramedic qualifies for Swiftwater Rescuer' })).toBeChecked();
    const emt = screen.getByRole('checkbox', { name: 'EMT qualifies for Swiftwater Rescuer' });
    expect(emt).not.toBeChecked();
    await user.click(emt);
    await user.click(screen.getByRole('checkbox', { name: 'Paramedic qualifies for Swiftwater Rescuer' }));

    const [added, removed] = onSettingsChange.mock.calls.map((call) => call[0]);
    expect(added?.(settings).customPositions).toEqual([
      { value: 'swiftwater', label: 'Swiftwater Rescuer', qualifications: ['paramedic', 'emt'] },
      { value: 'rope_team', label: 'Rope Team' },
    ]);
    expect(removed?.(settings).customPositions[0]).toEqual({
      value: 'swiftwater',
      label: 'Swiftwater Rescuer',
      qualifications: [],
    });
  });

  it('takes a removed seat’s trainer card out of the map with it, and no other', async () => {
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [
        { value: 'tillerman', label: 'Tillerman' },
        { value: 'rope_team', label: 'Rope Team' },
      ],
      enabledPositions: [...DEFAULT_SETTINGS.enabledPositions, 'tillerman', 'rope_team'],
      trainerQualifications: {
        driver: 'driver_trainer',
        tillerman: 'dept_tiller_trainer',
        rope_team: 'dept_rope_trainer',
      },
    };
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    await user.click(screen.getByRole('button', { name: 'Remove Tillerman' }));

    const next = onSettingsChange.mock.calls[0]?.[0]?.(settings);
    expect(next?.customPositions).toEqual([{ value: 'rope_team', label: 'Rope Team' }]);
    expect(next?.trainerQualifications).toEqual({ driver: 'driver_trainer', rope_team: 'dept_rope_trainer' });
  });

  it('leaves a built-in seat’s trainer card alone when a custom entry spelling that seat is removed', async () => {
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'driver', label: 'Engineer' }],
      trainerQualifications: { driver: 'driver_trainer' },
    };
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    await user.click(screen.getByRole('button', { name: 'Remove Engineer' }));

    expect(onSettingsChange.mock.calls[0]?.[0]?.(settings).trainerQualifications).toEqual({
      driver: 'driver_trainer',
    });
  });

  it('labels the position ticks as not in effect yet', () => {
    // Nothing reads `enabledPositions`: the template and shift pickers offer a
    // fixed list. A tick that changes nothing must say so (CLAUDE.md #19).
    render(<PositionNamesCard settings={DEFAULT_SETTINGS} onSettingsChange={vi.fn()} allPositionOptions={[]} />);
    expect(screen.getByRole('note')).toHaveTextContent(/Not in effect yet/);
  });
});

describe('removing a custom position', () => {
  it('takes its medical clearance rule with it, and leaves the other seats', async () => {
    const settings: ShiftSettings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'swimmer', label: 'Swimmer' }],
      medicalClearancePositions: ['driver', 'swimmer'],
    };
    mockCatalogue.mockReset();
    mockCatalogue.mockResolvedValue({ built_in: [], department: [] });
    const onSettingsChange = vi.fn<(updater: (prev: ShiftSettings) => ShiftSettings) => void>();
    const user = userEvent.setup();
    render(<PositionNamesCard settings={settings} onSettingsChange={onSettingsChange} allPositionOptions={[]} />);

    await user.click(screen.getByRole('button', { name: /remove.*swimmer/i }));

    expect(onSettingsChange.mock.calls[0]?.[0](settings).medicalClearancePositions).toEqual(['driver']);
  });
});
