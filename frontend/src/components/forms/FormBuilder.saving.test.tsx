/**
 * A refused field save is explained in the editor, which covers the page, and
 * a second press while the first is being saved adds nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const getForm = vi.fn();
const addField = vi.fn();
vi.mock('../../services/api', () => ({
  formsService: {
    getForm: (...a: unknown[]) => getForm(...a) as unknown,
    addField: (...a: unknown[]) => addField(...a) as unknown,
  },
}));

import FormBuilder from './FormBuilder';

const openEditor = async (user: ReturnType<typeof userEvent.setup>) => {
  renderWithRouter(<FormBuilder formId="form-1" />);
  await user.click(await screen.findByRole('button', { name: 'Add Field' }));
  const dialog = screen.getByRole('dialog', { name: 'Add Field' });
  await user.type(within(dialog).getByLabelText('Field Label'), 'Unit');
  return dialog;
};

describe('FormBuilder saving a field', () => {
  beforeEach(() => {
    getForm.mockReset();
    addField.mockReset();
    getForm.mockResolvedValue({
      id: 'form-1',
      fields: [
        {
          id: 'who',
          form_id: 'form-1',
          label: 'Who',
          field_type: 'member_lookup',
          required: false,
          sort_order: 0,
          width: 'half',
          created_at: '2026-10-02T00:00:00Z',
          updated_at: '2026-10-02T00:00:00Z',
        },
      ],
    });
  });

  it('shows why the save was refused inside the editor', async () => {
    addField.mockRejectedValue(
      Object.assign(new Error('x'), {
        isAxiosError: true,
        response: { status: 400, data: { detail: 'Too many fields.' } },
      })
    );
    const user = userEvent.setup();
    const dialog = await openEditor(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add Field' }));

    expect(await within(dialog).findByText('Too many fields.')).toBeInTheDocument();
  });

  it('adds the field once however often the button is pressed', async () => {
    let finish: (value: unknown) => void = () => undefined;
    addField.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const user = userEvent.setup();
    const dialog = await openEditor(user);
    await user.dblClick(within(dialog).getByRole('button', { name: 'Add Field' }));
    finish({ id: 'new' });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(addField).toHaveBeenCalledTimes(1);
  });

  it('names the field type and width in words', async () => {
    renderWithRouter(<FormBuilder formId="form-1" />);

    expect(await screen.findByText('Member Lookup')).toBeInTheDocument();
    expect(screen.getByText('Half Width')).toBeInTheDocument();
    expect(screen.queryByText('member_lookup')).not.toBeInTheDocument();
  });
});
