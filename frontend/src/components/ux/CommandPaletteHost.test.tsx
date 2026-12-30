/**
 * The shortcut that opens the command palette, and loading it on first use.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import { CommandPaletteHost } from './CommandPaletteHost';
import { ConfirmDialog } from './ConfirmDialog';

const loaded = vi.fn();
const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({ default: { error: (...args: unknown[]) => toastError(...args) as unknown } }));
vi.mock('./CommandPalette', () => ({
  get CommandPalette() {
    loaded();
    return ({ onClose }: { onClose: () => void }) => <button onClick={onClose}>The palette</button>;
  },
}));

const press = () => fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
const settle = () => act(() => vi.dynamicImportSettled());
const palette = () => screen.queryByRole('button', { name: 'The palette' });

describe('CommandPaletteHost', () => {
  beforeEach(() => {
    loaded.mockReset();
    toastError.mockReset();
  });

  it('loads the palette when it is first opened, not before', async () => {
    renderWithRouter(<CommandPaletteHost />);
    await settle();
    expect(loaded).not.toHaveBeenCalled();
    press();
    expect(await screen.findByRole('button', { name: 'The palette' })).toBeInTheDocument();
    press();
    expect(palette()).not.toBeInTheDocument();
    press();
    expect(palette()).toBeInTheDocument();
  });

  it('closes when the palette asks to', async () => {
    renderWithRouter(<CommandPaletteHost />);
    press();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'The palette' }));
    expect(palette()).not.toBeInTheDocument();
  });

  // Under a confirmation, the palette would take the keyboard while out of sight.
  it('does nothing while a dialog is open', async () => {
    const page = (asking: boolean) => (
      <>
        <CommandPaletteHost />
        <ConfirmDialog isOpen={asking} onClose={vi.fn()} onConfirm={vi.fn()} message="Sign out?" />
      </>
    );
    const { rerender } = renderWithRouter(page(true));
    press();
    await settle();
    expect(palette()).not.toBeInTheDocument();
    rerender(page(false));
    press();
    expect(await screen.findByRole('button', { name: 'The palette' })).toBeInTheDocument();
  });

  it('says so when the palette cannot be downloaded, and can be tried again', async () => {
    loaded.mockImplementationOnce(() => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    renderWithRouter(<CommandPaletteHost />);
    press();
    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Search could not be loaded. Check your connection, or reload the page.')
    );
    expect(palette()).not.toBeInTheDocument();
    press();
    expect(await screen.findByRole('button', { name: 'The palette' })).toBeInTheDocument();
  });
});
