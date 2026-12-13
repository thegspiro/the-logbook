import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OutreachRemindersSection from './OutreachRemindersSection';
import type { EventModuleSettings, OutreachReminderSettings } from '../../types/event';

const defaults: OutreachReminderSettings = {
  unfilled_roles_enabled: true,
  unfilled_roles_days_before: 3,
  closeout_enabled: true,
  closeout_days_after: 1,
};

const onChange = vi.fn();

const renderSection = (reminders: Partial<OutreachReminderSettings> = {}) =>
  render(
    <OutreachRemindersSection
      settings={{ outreach_reminders: { ...defaults, ...reminders } } as unknown as EventModuleSettings}
      saving={false}
      onChange={onChange}
    />
  );

describe('OutreachRemindersSection', () => {
  beforeEach(() => {
    onChange.mockReset();
  });

  it('shows both reminders on, with their days', () => {
    renderSection();

    expect(screen.getByRole('switch', { name: /roles still open/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: /close-out/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('When', { selector: '#outreach-unfilled-roles-days' })).toHaveValue(3);
    expect(screen.getByLabelText('When', { selector: '#outreach-closeout-days' })).toHaveValue(1);
  });

  it('shows the defaults when the settings carry no reminder block, or only part of one', () => {
    // A settings payload cached before the block existed, or a partial one,
    // put the whole Events settings screen behind the error page.
    const { unmount } = render(
      <OutreachRemindersSection settings={{} as unknown as EventModuleSettings} saving={false} onChange={onChange} />
    );
    expect(screen.getByRole('switch', { name: /roles still open/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('When', { selector: '#outreach-unfilled-roles-days' })).toHaveValue(3);
    unmount();

    render(
      <OutreachRemindersSection
        settings={{ outreach_reminders: { closeout_enabled: false } } as unknown as EventModuleSettings}
        saving={false}
        onChange={onChange}
      />
    );
    expect(screen.getByRole('switch', { name: /close-out/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByLabelText('When', { selector: '#outreach-unfilled-roles-days' })).toHaveValue(3);
  });

  it('turns one reminder off by itself', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(screen.getByRole('switch', { name: /close-out/i }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ closeout_enabled: false });
  });

  it('hides the days of a reminder that is off', () => {
    renderSection({ unfilled_roles_enabled: false });

    expect(screen.queryByLabelText('When', { selector: '#outreach-unfilled-roles-days' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('When', { selector: '#outreach-closeout-days' })).toBeInTheDocument();
  });

  it('saves the days once, when the field is left, not on every keystroke', async () => {
    const user = userEvent.setup();
    renderSection();
    const field = screen.getByLabelText('When', { selector: '#outreach-unfilled-roles-days' });

    await user.clear(field);
    await user.type(field, '14');
    expect(onChange).not.toHaveBeenCalled();
    await user.tab();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ unfilled_roles_days_before: 14 });
  });

  it('refuses days outside 1 to 30 and says why', async () => {
    const user = userEvent.setup();
    renderSection();
    const field = screen.getByLabelText('When', { selector: '#outreach-closeout-days' });

    await user.clear(field);
    await user.type(field, '45{Enter}');

    expect(onChange).not.toHaveBeenCalled();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 30.');
  });
});
