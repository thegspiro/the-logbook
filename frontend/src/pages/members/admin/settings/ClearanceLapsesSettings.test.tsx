/**
 * Which lapses count against clearance, with the days for each.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClearanceLapseSettings } from '../../../../types/staffingClearance';

const mocks = vi.hoisted(() => ({
  getLapseSettings: vi.fn(),
  updateLapseSettings: vi.fn(),
  getRequirements: vi.fn(),
  isModuleOn: vi.fn(),
  checkPermission: vi.fn(),
}));

vi.mock('../../../../services/staffingClearanceService', () => ({
  staffingClearanceService: {
    getLapseSettings: mocks.getLapseSettings,
    updateLapseSettings: mocks.updateLapseSettings,
  },
}));
vi.mock('../../../../services/api', () => ({ trainingService: { getRequirements: mocks.getRequirements } }));
vi.mock('../../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ enabledModules: null, isLoading: false, isModuleOn: mocks.isModuleOn }),
}));
vi.mock('../../../../stores/authStore', () => ({
  useAuthStore: (select: (state: unknown) => unknown) => select({ checkPermission: mocks.checkPermission }),
}));

import ClearanceLapsesSettings from './ClearanceLapsesSettings';

const SETTINGS: ClearanceLapseSettings = {
  minimum_notice_days: 14,
  automatic_return: false,
  certification: { enabled: true, warn_days: 90, grace_days: 0, requirement_ids: ['cpr'] },
  training: { enabled: false, warn_days: 30, grace_days: 30, requirement_ids: [] },
  activity: { enabled: false, warn_days: 30, grace_days: 30, requirement_ids: [] },
  physical: { enabled: false, warn_days: 90 },
  meetings: { enabled: false, min_pct: 50, months: 12, grace_days: 30 },
  dues: { enabled: false, warn_days: 7, grace_days: 60 },
};
const REQUIREMENTS = [
  { id: 'cpr', name: 'CPR', requirement_type: 'certification', active: true },
  { id: 'emt', name: 'EMT', requirement_type: 'certification', active: true },
  { id: 'old', name: 'Old card', requirement_type: 'certification', active: false },
  { id: 'hours', name: 'Annual hours', requirement_type: 'hours', active: true },
  { id: 'shifts', name: 'Two shifts a month', requirement_type: 'evaluated_shifts', active: true },
];

const save = vi.fn((saver: () => Promise<unknown>) => void saver());
const saveDebounced = vi.fn((_key: string, saver: () => Promise<unknown>) => void saver());
const show = () => render(<ClearanceLapsesSettings save={save} saveDebounced={saveDebounced} />);
const section = (name: string) => screen.findByRole('region', { name });

describe('ClearanceLapsesSettings', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.getLapseSettings.mockResolvedValue(structuredClone(SETTINGS));
    mocks.updateLapseSettings.mockResolvedValue({});
    mocks.getRequirements.mockResolvedValue(structuredClone(REQUIREMENTS));
    mocks.isModuleOn.mockReturnValue(true);
    mocks.checkPermission.mockReturnValue(true);
    save.mockClear();
    saveDebounced.mockClear();
  });

  it('offers each lapse only the requirements of its own kind', async () => {
    const user = userEvent.setup();
    show();
    const certification = within(await section('A certification expires'));
    expect(await certification.findByRole('checkbox', { name: 'CPR' })).toBeChecked();
    expect(certification.getByRole('checkbox', { name: 'EMT' })).not.toBeChecked();
    expect(certification.getAllByRole('checkbox')).toHaveLength(2);

    await user.click(screen.getByRole('switch', { name: 'Training is behind' }));
    await user.click(screen.getByRole('switch', { name: 'Too few shifts or calls' }));
    expect(within(await section('Training is behind')).getByRole('checkbox')).toHaveAccessibleName('Annual hours');
    const activity = within(await section('Too few shifts or calls'));
    expect(activity.getByRole('checkbox')).toHaveAccessibleName('Two shifts a month');
    expect(activity.getByText(/Choose at least one/)).toBeInTheDocument();
  });

  it('sends every choice when one changes', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('checkbox', { name: 'EMT' }));
    expect(mocks.updateLapseSettings).toHaveBeenLastCalledWith({
      ...SETTINGS,
      certification: { ...SETTINGS.certification, requirement_ids: ['cpr', 'emt'] },
    });
  });

  it('lets only someone who confirms clearance make returns automatic, and anyone here stop it', async () => {
    mocks.checkPermission.mockImplementation((permission: string) => permission !== 'members.confirm_clearance');
    const user = userEvent.setup();
    const { unmount } = show();
    const name = 'Clear a member as soon as everything is fixed';
    expect(await screen.findByRole('switch', { name })).toBeDisabled();
    expect(screen.getByText('Only someone who confirms clearance can turn this on.')).toBeInTheDocument();
    unmount();

    mocks.getLapseSettings.mockResolvedValue({ ...SETTINGS, automatic_return: true });
    show();
    const off = await screen.findByRole('switch', { name });
    // A looser rule would clear a member too, so the rest waits for that officer.
    expect(screen.getByRole('switch', { name: 'Dues are unpaid' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'EMT' })).toBeDisabled();
    expect(screen.getByLabelText('Shortest notice anyone gets')).toBeDisabled();
    expect(screen.getByText(/^While this is on, only someone who confirms clearance/)).toBeInTheDocument();
    await user.click(off);
    expect(mocks.updateLapseSettings).toHaveBeenLastCalledWith(SETTINGS);
    expect(screen.getByRole('switch', { name: 'Dues are unpaid' })).toBeEnabled();
  });

  it('saves a typed number only while it is one the server accepts', async () => {
    const user = userEvent.setup();
    show();
    const notice = await screen.findByLabelText('Shortest notice anyone gets');
    await user.clear(notice);
    expect(notice).toBeInvalid();
    expect(saveDebounced).not.toHaveBeenCalled();
    await user.type(notice, '21');
    expect(notice).toHaveValue(21);
    expect(mocks.updateLapseSettings).toHaveBeenLastCalledWith({ ...SETTINGS, minimum_notice_days: 21 });
    await user.type(notice, '00');
    expect(screen.getByText('Enter a whole number from 1 to 365. Still 210 until you do.')).toBeInTheDocument();
  });

  it('leaves out a deleted requirement, which the server would refuse, and keeps a paused one', async () => {
    mocks.getLapseSettings.mockResolvedValue({
      ...SETTINGS,
      certification: { ...SETTINGS.certification, requirement_ids: ['cpr', 'gone', 'old'] },
    });
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('checkbox', { name: 'Old card (switched off)' })).toBeChecked();
    await user.click(screen.getByRole('switch', { name: 'Clear a member as soon as everything is fixed' }));
    expect(mocks.updateLapseSettings).toHaveBeenLastCalledWith({
      ...SETTINGS,
      automatic_return: true,
      certification: { ...SETTINGS.certification, requirement_ids: ['cpr', 'old'] },
    });
  });

  it('keeps what was picked when the requirements do not load', async () => {
    mocks.getRequirements.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('did not load');
    await user.click(screen.getByRole('switch', { name: 'Dues are unpaid' }));
    expect(mocks.updateLapseSettings).toHaveBeenLastCalledWith({
      ...SETTINGS,
      dues: { ...SETTINGS.dues, enabled: true },
    });
  });

  it('leaves out a lapse from a module the department does not use', async () => {
    mocks.isModuleOn.mockImplementation((module: string) => module !== 'finance');
    show();
    expect(await screen.findByRole('switch', { name: 'Meeting attendance is too low' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Dues are unpaid' })).not.toBeInTheDocument();
  });

  it('shows no switches when the choices do not load, and tries again', async () => {
    mocks.getLapseSettings.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('switch', { name: 'Dues are unpaid' })).toBeInTheDocument();
  });
});
