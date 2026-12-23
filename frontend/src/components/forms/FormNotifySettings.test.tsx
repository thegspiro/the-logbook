import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormDetailDef } from '../../services/api';

const mockUpdateForm = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: { updateForm: (...args: unknown[]) => mockUpdateForm(...args) as unknown },
}));

import { FormNotifySettings } from './FormNotifySettings';

const form = (values: Partial<FormDetailDef> = {}) =>
  ({ id: 'form-1', notify_on_submission: false, notification_emails: [], ...values }) as FormDetailDef;

describe('FormNotifySettings', () => {
  beforeEach(() => {
    mockUpdateForm.mockReset();
    mockUpdateForm.mockResolvedValue({});
  });

  it('saves the addresses, separated by commas or spaces and without repeats', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<FormNotifySettings form={form()} onSaved={onSaved} />);

    await user.click(screen.getByRole('checkbox', { name: /Email someone about each response/ }));
    await user.type(screen.getByRole('textbox', { name: /Send to/ }), 'a@example.org, b@example.org a@example.org');
    await user.click(screen.getByRole('button', { name: 'Save email setting' }));

    const saved = { notify_on_submission: true, notification_emails: ['a@example.org', 'b@example.org'] };
    expect(mockUpdateForm).toHaveBeenCalledWith('form-1', saved);
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it('asks for an address instead of saving a setting that emails nobody', async () => {
    const user = userEvent.setup();
    render(<FormNotifySettings form={form()} onSaved={vi.fn()} />);

    await user.click(screen.getByRole('checkbox', { name: /Email someone about each response/ }));
    await user.click(screen.getByRole('button', { name: 'Save email setting' }));

    expect(await screen.findByText('Enter at least one email address.')).toBeInTheDocument();
    expect(mockUpdateForm).not.toHaveBeenCalled();
  });

  it('turns the emails off and keeps the addresses', async () => {
    const user = userEvent.setup();
    render(
      <FormNotifySettings
        form={form({ notify_on_submission: true, notification_emails: ['a@example.org'] })}
        onSaved={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'Save email setting' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Email someone about each response/ }));
    await user.click(screen.getByRole('button', { name: 'Save email setting' }));

    expect(mockUpdateForm).toHaveBeenCalledWith('form-1', {
      notify_on_submission: false,
      notification_emails: ['a@example.org'],
    });
  });

  it('shows why a save was refused', async () => {
    const user = userEvent.setup();
    mockUpdateForm.mockRejectedValue(new Error('That address is not valid.'));
    render(
      <FormNotifySettings
        form={form({ notify_on_submission: true, notification_emails: ['a@example.org'] })}
        onSaved={vi.fn()}
      />
    );
    await user.type(screen.getByRole('textbox', { name: /Send to/ }), ', bad');
    await user.click(screen.getByRole('button', { name: 'Save email setting' }));

    expect(await screen.findByText('That address is not valid.')).toBeInTheDocument();
  });
});
