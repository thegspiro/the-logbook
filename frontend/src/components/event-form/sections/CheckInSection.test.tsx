import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CheckInSection } from './CheckInSection';
import { DEFAULT_FORM_DATA } from '../eventFormConstants';

const renderWindow = (minutesAfter: number) => {
  const update = vi.fn();
  render(
    <CheckInSection
      model={{
        formData: { ...DEFAULT_FORM_DATA, check_in_window_type: 'window', check_in_minutes_after: minutesAfter },
        update,
        attendanceLocked: false,
        checkInLockHintId: 'lock-hint',
        handleCheckInMinutesBeforeChange: vi.fn(),
        updateGuestSwitches: vi.fn(),
      }}
    />
  );
  return { update, input: screen.getByLabelText('Minutes after end') };
};

describe('CheckInSection, minutes after end', () => {
  it('shows a window that closes when the event ends as 0, not as the default', () => {
    const { input } = renderWindow(0);

    expect(input).toHaveValue(0);
  });

  it('saves 0 when the organizer types 0', () => {
    const { update, input } = renderWindow(15);

    fireEvent.change(input, { target: { value: '0' } });

    expect(update).toHaveBeenCalledWith({ check_in_minutes_after: 0 });
  });

  it('saves the number typed', () => {
    const { update, input } = renderWindow(15);

    fireEvent.change(input, { target: { value: '30' } });

    expect(update).toHaveBeenCalledWith({ check_in_minutes_after: 30 });
  });
});
