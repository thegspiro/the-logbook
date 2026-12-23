/**
 * What the member is told after saving their own appointment follows what the
 * server did with the confirmation, not the box they ticked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getTodayLocalDate } from '../../../utils/dateFormatting';
import type { MyScreeningItem } from '../types';

const setMyAppointment = vi.fn();
vi.mock('../services/api', () => ({
  medicalScreeningService: {
    setMyAppointment: (...args: unknown[]) => setMyAppointment(...args) as unknown,
  },
}));

const toastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: (...args: unknown[]) => toastSuccess(...args) as unknown, error: vi.fn() },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import { MyAppointmentDialog } from './MyAppointmentDialog';

const item: MyScreeningItem = {
  requirement_id: 'req-1',
  requirement_name: 'Annual physical',
  is_compliant: false,
  expiring_soon: false,
  due_date: null,
  in_grace_period: false,
  last_done: null,
  self_recorded: false,
  appointment: null,
};

const onSaved = vi.fn();

const save = async (options: { untickConfirmation: boolean }) => {
  const user = userEvent.setup();
  render(<MyAppointmentDialog item={item} onClose={vi.fn()} onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: getTodayLocalDate('UTC') } });
  const clicks = [screen.getByRole('checkbox')].filter(() => options.untickConfirmation);
  for (const box of clicks) await user.click(box);
  await user.click(screen.getByRole('button', { name: 'Save appointment' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
};

describe('MyAppointmentDialog', () => {
  beforeEach(() => {
    setMyAppointment.mockReset();
    toastSuccess.mockReset();
    onSaved.mockReset();
  });

  it('says a confirmation is coming when one was sent', async () => {
    setMyAppointment.mockResolvedValue({ confirmation_sent: true });
    await save({ untickConfirmation: false });
    expect(toastSuccess).toHaveBeenCalledWith('Appointment saved. A confirmation is on its way.');
  });

  it('says so when the confirmation it was asked for did not go out', async () => {
    setMyAppointment.mockResolvedValue({ confirmation_sent: false });
    await save({ untickConfirmation: false });
    expect(toastSuccess).toHaveBeenCalledWith(
      'Appointment saved. No confirmation was emailed, so note the date and time yourself.'
    );
  });

  it('does not mention a confirmation nobody asked for', async () => {
    setMyAppointment.mockResolvedValue({ confirmation_sent: null });
    await save({ untickConfirmation: true });
    expect(setMyAppointment).toHaveBeenCalledWith('req-1', expect.objectContaining({ notify: false }));
    expect(toastSuccess).toHaveBeenCalledWith('Appointment saved.');
  });
});
