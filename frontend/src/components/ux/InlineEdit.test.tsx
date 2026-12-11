import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InlineEdit } from './InlineEdit';

describe('InlineEdit', () => {
  it('names the edit field', async () => {
    const user = userEvent.setup();
    render(<InlineEdit value="Engine 1" onSave={vi.fn()} label="Apparatus name" />);

    await user.click(screen.getByRole('button', { name: /Engine 1/ }));
    expect(screen.getByRole('textbox', { name: 'Apparatus name' })).toHaveFocus();
  });

  it('returns focus to the value after saving with Enter', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<InlineEdit value="Engine 1" onSave={onSave} />);

    await user.click(screen.getByRole('button', { name: /Engine 1/ }));
    await user.keyboard('{Control>}a{/Control}Engine 2{Enter}');

    expect(onSave).toHaveBeenCalledWith('Engine 2');
    expect(await screen.findByRole('button', { name: /Engine 1/ })).toHaveFocus();
  });

  it('cancels on Escape without letting the key reach a surrounding dialog', async () => {
    const user = userEvent.setup();
    const onDocumentEscape = vi.fn();
    document.addEventListener('keydown', onDocumentEscape);
    render(<InlineEdit value="Engine 1" onSave={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Engine 1/ }));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Engine 1/ })).toHaveFocus();
    expect(onDocumentEscape).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onDocumentEscape);
  });

  // InlineEdit sits beside form fields (#37 names status, titles and
  // quantities), so it is likely to end up inside a <form>. Its own Save,
  // Cancel and Enter must finish the edit only, not submit the form around it.
  describe('inside a form', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onSave = vi.fn();

    beforeEach(() => {
      onSubmit.mockReset();
      onSubmit.mockImplementation((e: React.FormEvent) => e.preventDefault());
      onSave.mockReset();
    });

    const renderInForm = () =>
      render(
        <form onSubmit={onSubmit}>
          <InlineEdit value="Engine 1" onSave={onSave} label="Apparatus name" />
        </form>
      );

    it('saves with the Save button without submitting the form', async () => {
      const user = userEvent.setup();
      renderInForm();

      await user.click(screen.getByRole('button', { name: /Engine 1/ }));
      await user.keyboard('{Control>}a{/Control}Engine 2');
      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith('Engine 2');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('cancels with the Cancel button without submitting the form', async () => {
      const user = userEvent.setup();
      renderInForm();

      await user.click(screen.getByRole('button', { name: /Engine 1/ }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(onSave).not.toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('saves once with Enter without submitting the form', async () => {
      const user = userEvent.setup();
      renderInForm();

      await user.click(screen.getByRole('button', { name: /Engine 1/ }));
      await user.keyboard('{Control>}a{/Control}Engine 2{Enter}');

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith('Engine 2');
      expect(onSubmit).not.toHaveBeenCalled();
    });
  });
});
