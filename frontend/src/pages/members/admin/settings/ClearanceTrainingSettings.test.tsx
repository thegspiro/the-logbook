/**
 * How a member in training starts and which programs clear them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const updateClearanceSettings = vi.fn();
const getPrograms = vi.fn();
const isModuleOn = vi.fn();
const checkPermission = vi.fn();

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

vi.mock('../../../../stores/authStore', () => ({
  useAuthStore: (pick: (state: { checkPermission: (permission: string) => boolean }) => unknown) =>
    pick({ checkPermission: (permission) => checkPermission(permission) as boolean }),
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
      { id: 'p1', name: 'Recruit School', active: true },
      { id: 'p2', name: 'Driver Operator', active: true },
      { id: 'p3', name: 'Old Academy', active: false },
    ]);
    isModuleOn.mockReset();
    isModuleOn.mockReturnValue(true);
    checkPermission.mockReset();
    checkPermission.mockReturnValue(true);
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

  it('lets a chosen program that was deactivated or deleted be taken off', async () => {
    const user = userEvent.setup();
    show(['p3', 'gone']);

    expect(await screen.findByRole('checkbox', { name: 'Old Academy (inactive)' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'A program that no longer exists' }));
    expect(updateClearanceSettings).toHaveBeenLastCalledWith({
      new_members_start_not_cleared: true,
      clearing_program_ids: ['p3'],
    });
    await user.click(screen.getByRole('checkbox', { name: 'Old Academy (inactive)' }));
    expect(updateClearanceSettings).toHaveBeenLastCalledWith({
      new_members_start_not_cleared: true,
      clearing_program_ids: [],
    });
  });

  it('does not offer an inactive program nobody chose', async () => {
    show(['p1']);
    await screen.findByRole('checkbox', { name: 'Recruit School' });
    expect(screen.queryByText(/Old Academy/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no longer exists/)).not.toBeInTheDocument();
  });

  it('lets only someone who confirms clearance add a program, and anyone here take one off', async () => {
    checkPermission.mockImplementation((permission: string) => permission !== 'members.confirm_clearance');
    const user = userEvent.setup();
    show(['p2']);

    expect(await screen.findByRole('checkbox', { name: 'Recruit School' })).toBeDisabled();
    expect(
      screen.getByText('Only someone who confirms clearance can add a program. You can take one off.')
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Driver Operator' }));
    expect(updateClearanceSettings).toHaveBeenLastCalledWith({
      new_members_start_not_cleared: true,
      clearing_program_ids: [],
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
