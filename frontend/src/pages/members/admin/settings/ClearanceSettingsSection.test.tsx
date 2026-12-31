/**
 * The Clearance to Staff settings: what each reason for being not cleared stops.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getSettings = vi.fn();
const updateClearanceSettings = vi.fn();
const isModuleOn = vi.fn();

vi.mock('../../../../services/userServices', () => ({
  organizationService: {
    getSettings: (...args: unknown[]) => getSettings(...args) as unknown,
  },
}));
vi.mock('../../../../services/staffingClearanceService', () => ({
  staffingClearanceService: {
    updateClearanceSettings: (...args: unknown[]) => updateClearanceSettings(...args) as unknown,
  },
}));
vi.mock('../../../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({
    enabledModules: null,
    isLoading: false,
    isModuleOn: (key: string) => isModuleOn(key) as boolean,
  }),
}));

// Each has its own file; here they would only add switches.
vi.mock('./ClearanceLapsesSettings', () => ({ default: () => null }));
vi.mock('./ClearanceTrainingSettings', () => ({ default: () => null }));

import ClearanceSettingsSection from './ClearanceSettingsSection';

const OTHERS = { events: false, reimbursements: false, store_orders: false };
const STOPS = {
  in_training: { training_seats: false, ...OTHERS },
  out_of_compliance: { training_seats: true, ...OTHERS },
  officer_decision: { training_seats: true, ...OTHERS },
  on_leave: { shift_signup: true, ...OTHERS },
};

const save = vi.fn((saver: () => Promise<unknown>) => void saver());

describe('ClearanceSettingsSection', () => {
  beforeEach(() => {
    getSettings.mockReset();
    getSettings.mockResolvedValue({ clearance: { stops: STOPS } });
    updateClearanceSettings.mockReset();
    updateClearanceSettings.mockResolvedValue({});
    isModuleOn.mockReset();
    isModuleOn.mockReturnValue(true);
    save.mockClear();
  });

  it('shows what the department has chosen for each reason', async () => {
    render(<ClearanceSettingsSection save={save} saveDebounced={vi.fn()} />);

    expect(await screen.findByRole('switch', { name: 'Out of compliance: Stop training seats' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Still in training: Stop training seats' })).not.toBeChecked();
    expect(
      screen.getByRole('switch', { name: 'On a leave of absence: Stop shift sign-up during the leave' })
    ).toBeChecked();
    expect(
      screen.queryByRole('switch', { name: 'On a leave of absence: Stop training seats' })
    ).not.toBeInTheDocument();
  });

  it('saves every choice when one changes', async () => {
    const user = userEvent.setup();
    render(<ClearanceSettingsSection save={save} saveDebounced={vi.fn()} />);

    await user.click(await screen.findByRole('switch', { name: 'Out of compliance: Stop events' }));

    expect(updateClearanceSettings).toHaveBeenCalledWith({
      stops: { ...STOPS, out_of_compliance: { ...STOPS.out_of_compliance, events: true } },
    });
    expect(screen.getByRole('switch', { name: 'Out of compliance: Stop events' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Still in training: Stop events' })).not.toBeChecked();
  });

  it('leaves out a module the department does not use, and keeps its stored choice', async () => {
    isModuleOn.mockImplementation((key: string) => key !== 'finance');
    getSettings.mockResolvedValue({
      clearance: { stops: { ...STOPS, in_training: { ...STOPS.in_training, reimbursements: true } } },
    });
    const user = userEvent.setup();
    render(<ClearanceSettingsSection save={save} saveDebounced={vi.fn()} />);

    await user.click(await screen.findByRole('switch', { name: 'Still in training: Stop department store orders' }));

    expect(screen.queryByRole('switch', { name: /reimbursement/ })).not.toBeInTheDocument();
    expect(updateClearanceSettings).toHaveBeenCalledWith({
      stops: { ...STOPS, in_training: { ...STOPS.in_training, reimbursements: true, store_orders: true } },
    });
  });

  it('a retried save sends the choices as they are now', async () => {
    const savers: (() => Promise<unknown>)[] = [];
    const user = userEvent.setup();
    render(<ClearanceSettingsSection save={(saver) => savers.push(saver)} saveDebounced={vi.fn()} />);

    await user.click(await screen.findByRole('switch', { name: 'Still in training: Stop events' }));
    await user.click(screen.getByRole('switch', { name: 'Out of compliance: Stop events' }));
    await savers[0]?.();

    expect(updateClearanceSettings).toHaveBeenCalledWith({
      stops: {
        ...STOPS,
        in_training: { ...STOPS.in_training, events: true },
        out_of_compliance: { ...STOPS.out_of_compliance, events: true },
      },
    });
  });

  it('shows no switches when the choices do not load, and tries again', async () => {
    getSettings.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    render(<ClearanceSettingsSection save={save} saveDebounced={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('These settings did not load');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('switch', { name: 'Out of compliance: Stop events' })).toBeInTheDocument();
  });
});
