import { describe, it, expect, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useFocusTrap } from './useFocusTrap';

const Dialog: React.FC<{ autoFocusField?: boolean; marked?: boolean; onClose: () => void }> = ({
  autoFocusField = false,
  marked = false,
  onClose,
}) => {
  const ref = useFocusTrap<HTMLDivElement>(true);
  return (
    <div ref={ref} role="dialog" aria-label="Edit">
      <button type="button" data-dialog-close onClick={onClose}>
        Close
      </button>
      <input aria-label="Name" autoFocus={autoFocusField} />
      <button type="button" data-autofocus={marked ? '' : undefined}>
        Keep it
      </button>
    </div>
  );
};

const Harness: React.FC<{ autoFocusField?: boolean; marked?: boolean }> = (props) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && <Dialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
};

describe('useFocusTrap', () => {
  it('starts on the first control that is not the close button', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('prefers an element marked data-autofocus', async () => {
    const user = userEvent.setup();
    render(<Harness marked />);

    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
  });

  it('returns focus to the opener even when a field inside took focus first', async () => {
    const user = userEvent.setup();
    render(<Harness autoFocusField />);

    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(opener).toHaveFocus();
  });

  it('keeps Tab inside the container', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  describe('with an error notice open in the toaster', () => {
    // An error notice stays until it is closed, and the toaster sits outside
    // every dialog; a keyboard user in a dialog must still be able to reach
    // the notice's close button.
    const withNotice = () =>
      render(
        <>
          <Harness />
          <div data-rht-toaster="">
            <button type="button">Close this notice</button>
          </div>
        </>
      );

    it('reaches the notice after the last control, then wraps back into the dialog', async () => {
      const user = userEvent.setup();
      withNotice();

      await user.click(screen.getByRole('button', { name: 'Open' }));
      await user.tab();
      expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Close this notice' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    });

    it('reaches the notice backwards from the first control', async () => {
      const user = userEvent.setup();
      withNotice();

      await user.click(screen.getByRole('button', { name: 'Open' }));
      await user.tab({ shift: true });
      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
      await user.tab({ shift: true });
      expect(screen.getByRole('button', { name: 'Close this notice' })).toHaveFocus();
      await user.tab({ shift: true });
      expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
    });

    it('skips a notice pushed below the screen', async () => {
      const user = userEvent.setup();
      render(
        <>
          <Harness />
          <div data-rht-toaster="">
            <button type="button">Close this notice</button>
            <button type="button">Close the hidden notice</button>
          </div>
        </>
      );
      const hidden = screen.getByRole('button', { name: 'Close the hidden notice' });
      vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 0, y: window.innerHeight + 40, width: 40, height: 40 })
      );

      await user.click(screen.getByRole('button', { name: 'Open' }));
      await user.tab();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Close this notice' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    });
  });

  it('includes an iframe in the trap only when it explicitly opts in', async () => {
    const user = userEvent.setup();
    function FrameDialog() {
      const ref = useFocusTrap<HTMLDivElement>(true);
      return (
        <div ref={ref} role="dialog" aria-label="Preview">
          <button type="button" data-dialog-close>
            Close
          </button>
          <iframe title="Not tabbable" tabIndex={-1} />
          <iframe title="Preview document" tabIndex={0} />
          <iframe title="Default iframe" />
        </div>
      );
    }
    render(<FrameDialog />);

    expect(screen.getByTitle('Preview document')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.tab({ shift: true });
    expect(screen.getByTitle('Preview document')).toHaveFocus();
  });

  it('survives StrictMode running the effect twice on mount', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <Harness autoFocusField />
      </StrictMode>
    );

    const opener = screen.getByRole('button', { name: 'Open' });
    await user.click(opener);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("falls back to the parent dialog's opener when its own opener is gone", async () => {
    const user = userEvent.setup();

    const Picker: React.FC<{ onPick: () => void }> = ({ onPick }) => {
      const ref = useFocusTrap<HTMLDivElement>(true);
      return (
        <div ref={ref} role="dialog" aria-label="Pick">
          <button type="button" onClick={onPick}>
            Jordan
          </button>
        </div>
      );
    };
    const Confirm: React.FC<{ onClose: () => void }> = ({ onClose }) => {
      const ref = useFocusTrap<HTMLDivElement>(true);
      return (
        <div ref={ref} role="dialog" aria-label="Confirm">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      );
    };
    const Flow: React.FC = () => {
      const [step, setStep] = useState<'idle' | 'pick' | 'confirm'>('idle');
      return (
        <>
          <button type="button" onClick={() => setStep('pick')}>
            Issue
          </button>
          {step === 'pick' && <Picker onPick={() => setStep('confirm')} />}
          {step === 'confirm' && <Confirm onClose={() => setStep('idle')} />}
        </>
      );
    };

    render(<Flow />);
    const issue = screen.getByRole('button', { name: 'Issue' });
    await user.click(issue);
    await user.click(screen.getByRole('button', { name: 'Jordan' }));

    // The picker's own restore must not pull focus out of the confirm.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(issue).toHaveFocus());
  });
});
