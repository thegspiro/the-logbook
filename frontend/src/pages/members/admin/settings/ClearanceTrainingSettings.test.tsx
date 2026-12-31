/**
 * How a member in training starts and which programs clear them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const updateClearanceSettings = vi.fn();
const getPrograms = vi.fn();
const isModuleOn = vi.fn();

vi.mock('../../../../services/staffingClearanceService', () => ({
  staffingClearanceService: {
    updateClearanceSettings: (...args: unknown[]) => updateClearanceSettings(...args) as unknown,
  },
}));
vi.mock('../../../../services/trainingServices', () => ({
  trainingProgramService: { getPrograms: (...args: unknown[]) => getPrograms(...args) as unknown },
}));
vi.mock('../../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isLoading: false,
    isModuleOn: (key: string) => isModuleOn(key) as boolean,
  }),
}));

import ClearanceTrainingSettings from './ClearanceTrainingSettings';

const save = vi.fn((saver: () => Promise<unknown>) => void saver());
const START = 'New probationary members start not cleared';

const show = (clearing: string[] = []) =>
  render(
    <ClearanceTrainingSettings
      initial={{ new_members_start_not_cleared: true, clearing_program_ids: clearing }}
      save={save}
    />
  );

describe('ClearanceTrainingSettings', () => {
  beforeEach(() => {
    updateClearanceSettings.mockReset();
    updateClearanceSettings.mockResolvedValue({});
    getPrograms.mockReset();
    getPrograms.mockResolvedValue([
      { id: 'p1', name: 'Recruit School' },
      { id: 'p2', name: 'Driver Operator' },
    ]);
    isModuleOn.mockReset();
    isModuleOn.mockReturnValue(true);
    save.mockClear();
  });

  it('saves the start rule and the chosen programs together', async () => {
    const user = userEvent.setup();
    show(['p2']);

    expect(await screen.findByRole('checkbox', { name: 'Driver Operator' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Recruit School' }));
    expect(updateClearanceSettings).toHaveBeenLastCalledWith({
      new_members_start_not_cleared: true,
      clearing_program_ids: ['p2', 'p1'],
    });

    await user.click(screen.getByRole('switch', { name: START }));
    expect(updateClearanceSettings).toHaveBeenLastCalledWith({
      new_members_start_not_cleared: false,
      clearing_program_ids: ['p2', 'p1'],
    });
  });

  it('offers no programs while Training is off, and keeps the stored choice', async () => {
    isModuleOn.mockImplementation((key: string) => key !== 'training');
    const user = userEvent.setup();
    show(['p1']);

    expect(getPrograms).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: START }));
    expect(updateClearanceSettings).toHaveBeenCalledWith({
      new_members_start_not_cleared: false,
      clearing_program_ids: ['p1'],
    });
  });

  it('can load the programs again after a failure', async () => {
    getPrograms.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    show();

    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('checkbox', { name: 'Recruit School' })).not.toBeChecked();
  });
});
