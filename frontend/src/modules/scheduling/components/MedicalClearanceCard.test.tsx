/**
 * The Medical clearance card (owner decisions, 2026-12-14).
 *
 * What is asserted is the settings the card hands back, because they are saved
 * whole and the server enforces whatever they say: a tick lands on its own
 * seat, unticking removes it, and the enforcement choice is stored as given.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { DEFAULT_SETTINGS } from '../types/shiftSettings';
import type { ShiftSettings } from '../types/shiftSettings';
import { MedicalClearanceCard } from './MedicalClearanceCard';

type Updater = (prev: ShiftSettings) => ShiftSettings;

const setup = (settings: ShiftSettings) => {
  const onSettingsChange = vi.fn<(updater: Updater) => void>();
  render(<MedicalClearanceCard settings={settings} onSettingsChange={onSettingsChange} />);
  const lastChange = () => {
    const { calls } = onSettingsChange.mock;
    return calls[calls.length - 1]?.[0]?.(settings);
  };
  return { lastChange };
};

describe('MedicalClearanceCard', () => {
  it('is off with no seat ticked by default', () => {
    setup(DEFAULT_SETTINGS);

    expect(screen.getByRole('radio', { name: /^Off/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Firefighter' })).not.toBeChecked();
  });

  it('marks a seat, the department’s own included, and stores its value', async () => {
    const user = userEvent.setup();
    const settings = {
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'rescue_tech', label: 'Rescue Technician' }],
    };
    const { lastChange } = setup(settings);

    await user.click(screen.getByRole('checkbox', { name: 'Rescue Technician' }));
    expect(lastChange()?.medicalClearancePositions).toEqual(['rescue_tech']);
  });

  it('unticking a seat removes it', async () => {
    const user = userEvent.setup();
    const { lastChange } = setup({ ...DEFAULT_SETTINGS, medicalClearancePositions: ['firefighter', 'officer'] });

    await user.click(screen.getByRole('checkbox', { name: 'Firefighter' }));
    expect(lastChange()?.medicalClearancePositions).toEqual(['officer']);
  });

  it('stores the enforcement chosen', async () => {
    const user = userEvent.setup();
    const { lastChange } = setup(DEFAULT_SETTINGS);

    await user.click(screen.getByRole('radio', { name: /^Block/ }));
    expect(lastChange()?.medicalClearanceEnforcement).toBe('block');
  });

  it('lists a built-in seat that is not enabled but still marked, so it can be unmarked', () => {
    setup({ ...DEFAULT_SETTINGS, enabledPositions: [], medicalClearancePositions: ['captain'] });

    expect(screen.getByRole('checkbox', { name: 'Captain' })).toBeChecked();
  });

  it('says nobody is checked while enforcement is on but no seat is marked', () => {
    setup({ ...DEFAULT_SETTINGS, medicalClearanceEnforcement: 'warn' });

    expect(screen.getByRole('status')).toHaveTextContent('No seat is marked, so nobody is checked yet.');
  });
});
