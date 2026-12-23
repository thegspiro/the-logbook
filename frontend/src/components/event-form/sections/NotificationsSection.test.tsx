import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NotificationsSection } from './NotificationsSection';
import { DEFAULT_FORM_DATA } from '../eventFormConstants';

const withSchedule = (schedule: number[]) => {
  const model = {
    formData: {
      ...DEFAULT_FORM_DATA,
      send_reminders: true,
      reminder_target: 'all',
      reminder_schedule: schedule,
    },
    update: vi.fn(),
    handleReminderTargetChange: vi.fn(),
  };
  render(
    <NotificationsSection model={model as unknown as React.ComponentProps<typeof NotificationsSection>['model']} />
  );
  return model;
};

describe('NotificationsSection reminder times', () => {
  it('names every part of a lead time', () => {
    withSchedule([36, 240]);

    expect(screen.getByText(/1 day 12 hours before/)).toBeInTheDocument();
    expect(screen.getByText(/1 week 3 days before/)).toBeInTheDocument();
  });

  it('turns reminders off when the last time is removed', async () => {
    const model = withSchedule([24]);

    await userEvent.setup().click(screen.getByRole('button', { name: /Remove/ }));

    expect(model.handleReminderTargetChange).toHaveBeenCalledWith('none');
    expect(model.update).not.toHaveBeenCalledWith({ reminder_schedule: [] });
  });
});
