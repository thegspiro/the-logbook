import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster, toast } from 'react-hot-toast';
import { afterEach, describe, expect, it } from 'vitest';

import { useFocusTrap } from '../hooks/useFocusTrap';
import { AppToast } from './AppToast';

const TrappedDialog: React.FC<{ withRow: boolean }> = ({ withRow }) => {
  const ref = useFocusTrap<HTMLDivElement>(true);
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Missed classes">
      {withRow && <button type="button">Make up class 3</button>}
      <button type="button">Schedule</button>
    </div>
  );
};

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

  it('lets later notices time out after an error is closed with the mouse', async () => {
    renderToaster();
    act(() => {
      toast.error('Could not save the event');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Close this notice' }));

    act(() => {
      toast.success('Saved', { duration: 50, removeDelay: 1 });
    });
    // Read before anything is awaited: on a busy machine drawing the notice can
    // use up its 50 ms, and it is then removed while findByText is returning it.
    expect(screen.getByText('Saved')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Saved')).not.toBeInTheDocument());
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

  it('leaves focus alone when a click closes a notice without focusing it', async () => {
    // Safari does not focus a button it clicks; fireEvent.click does the same.
    render(
      <>
        <main id="main-content" tabIndex={-1}>
          <input aria-label="Start time" />
        </main>
        <Toaster toastOptions={{ error: { duration: Infinity } }}>{(t) => <AppToast toast={t} />}</Toaster>
      </>
    );
    act(() => {
      toast.error('Enter a start time');
    });
    await screen.findByText('Enter a start time');

    const field = screen.getByRole('textbox', { name: 'Start time' });
    field.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Close this notice' }));
    expect(field).toHaveFocus();
  });

  it('gives focus to the open dialog, not the page behind it, when its own control is gone', async () => {
    const user = userEvent.setup();
    const page = (withRow: boolean) => (
      <>
        <main id="main-content" tabIndex={-1} />
        <TrappedDialog withRow={withRow} />
        <Toaster toastOptions={{ error: { duration: Infinity } }}>{(t) => <AppToast toast={t} />}</Toaster>
      </>
    );
    const { rerender } = render(page(true));
    act(() => {
      toast.error('Enter a start time');
    });
    await screen.findByText('Enter a start time');

    screen.getByRole('button', { name: 'Make up class 3' }).focus();
    act(() => {
      screen.getByRole('button', { name: 'Close this notice' }).focus();
    });
    rerender(page(false));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Schedule' })).toHaveFocus();
  });

  it('keeps the close button out of the announced text', async () => {
    renderToaster();
    act(() => {
      toast.error('Could not save the event');
    });

    const message = await screen.findByText('Could not save the event');
    expect(message).toHaveAttribute('role', 'alert');
    expect(message).not.toHaveTextContent('Close');
  });

  it('announces an error as an alert and a success as a status', async () => {
    renderToaster();
    act(() => {
      toast.error('Could not save the event');
      toast.success('Saved');
    });

    const error = await screen.findByText('Could not save the event');
    expect(error).toHaveAttribute('role', 'alert');
    // The alert role is assertive already; repeating it as aria-live can make
    // VoiceOver on iOS read the message twice.
    expect(error).not.toHaveAttribute('aria-live');
    const success = await screen.findByText('Saved');
    expect(success).toHaveAttribute('role', 'status');
    expect(success).toHaveAttribute('aria-live', 'polite');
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
