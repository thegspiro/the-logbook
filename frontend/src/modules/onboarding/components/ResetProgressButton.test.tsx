/**
 * Start setup over (app review B25 pass 8, ONB2-23).
 *
 * The dialog's own Escape handler ignored the key while a reset was running,
 * but the shared useDialog hook closed the dialog on Escape regardless. The
 * reset carried on out of sight, and a failure was reported inside a dialog no
 * longer on screen, so the administrator was told nothing. The failure message
 * itself was not announced either.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { resetOnboarding } = vi.hoisted(() => ({ resetOnboarding: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: {
    resetOnboarding: (...args: unknown[]) => resetOnboarding(...args) as unknown,
    clearSession: vi.fn(),
  },
}));

import { ResetProgressButton } from './ResetProgressButton';

describe('Start setup over', () => {
  let finishReset: (value: { error?: string }) => void = () => {};

  beforeEach(() => {
    resetOnboarding.mockReset();
    resetOnboarding.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishReset = resolve;
        })
    );
  });

  it('stays open through Escape while the reset is running, and announces a failure', async () => {
    const user = userEvent.setup();
    render(<ResetProgressButton />);

    await user.click(screen.getByRole('button', { name: 'Reset Progress' }));
    await user.click(screen.getByRole('button', { name: 'Yes, start over' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: 'Start setup over?' })).toBeInTheDocument();

    finishReset({ error: 'The server could not reset setup' });

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not reset setup');
  });

  it('still closes on Escape when nothing is running', async () => {
    const user = userEvent.setup();
    render(<ResetProgressButton />);

    await user.click(screen.getByRole('button', { name: 'Reset Progress' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
