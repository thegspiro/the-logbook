import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'react-hot-toast';
import { afterEach, describe, expect, it } from 'vitest';

import { AppToast } from './AppToast';

function renderToaster() {
  return render(
    <Toaster toastOptions={{ duration: 4000, error: { duration: Infinity } }}>{(t) => <AppToast toast={t} />}</Toaster>
  );
}

describe('AppToast', () => {
  afterEach(() => {
    act(() => {
      toast.remove();
    });
  });

  it('gives an error a close button that removes it', async () => {
    renderToaster();
    act(() => {
      toast.error('Could not save the event');
    });

    expect(await screen.findByText('Could not save the event')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close this notice' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    expect(screen.queryByText('Could not save the event')).not.toBeInTheDocument();
  });

  it('puts focus back where it was when the notice is closed by keyboard', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Save</button>
        <Toaster toastOptions={{ error: { duration: Infinity } }}>{(t) => <AppToast toast={t} />}</Toaster>
      </>
    );
    act(() => {
      toast.error('Could not save the event');
    });
    await screen.findByText('Could not save the event');

    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close this notice' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(save).toHaveFocus();
  });

  it('puts focus back on the page after closing two notices one after the other', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Save</button>
        <Toaster toastOptions={{ error: { duration: Infinity } }}>{(t) => <AppToast toast={t} />}</Toaster>
      </>
    );
    act(() => {
      toast.error('First problem');
      toast.error('Second problem');
    });
    await screen.findByText('Second problem');

    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(save).toHaveFocus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(save).toHaveFocus();
  });

  it('keeps the close button out of the announced text', async () => {
    renderToaster();
    act(() => {
      toast.error('Could not save the event');
    });

    const message = await screen.findByText('Could not save the event');
    expect(message).toHaveAttribute('role', 'status');
    expect(message).not.toHaveTextContent('Close');
  });

  it('gives a success notice no close button', async () => {
    renderToaster();
    act(() => {
      toast.success('Saved');
    });

    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close this notice' })).not.toBeInTheDocument();
  });
});
