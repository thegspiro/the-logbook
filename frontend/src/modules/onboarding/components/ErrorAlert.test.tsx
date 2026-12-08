/**
 * The setup error banner's buttons meet the 44px touch minimum
 * (app review B25 pass 8, ONB2-24).
 *
 * Every wizard step shows this banner when a save fails, and Retry is the way
 * on. Retry and Dismiss were about 32px tall and the close cross was its 16px
 * icon alone — on a phone, which is where a department often runs setup, the
 * cross was easy to miss and Dismiss sat close enough to Retry to take its tap.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ErrorAlert } from './ErrorAlert';

describe('ErrorAlert touch targets', () => {
  it('gives Retry, Dismiss and the close cross the phone touch minimum', () => {
    render(<ErrorAlert message="Could not save" canRetry onRetry={vi.fn()} onDismiss={vi.fn()} />);

    for (const name of ['Retry', 'Dismiss error', 'Close error message']) {
      expect(screen.getByRole('button', { name })).toHaveClass('touch-target-phone');
    }
  });
});
