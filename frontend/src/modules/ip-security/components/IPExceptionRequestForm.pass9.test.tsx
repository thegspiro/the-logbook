/**
 * App review B23 pass 9 — the IP exception request form's submit button.
 *
 * SEC9-F2: Submit Request was a hand-typed 36px button (Pitfall #17), under
 * the 44px touch minimum `btn-primary` carries on a phone or touch screen.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IPExceptionRequestForm } from './IPExceptionRequestForm';

describe('IPExceptionRequestForm — app review B23 pass 9', () => {
  it('submits from the shared primary button, which meets the touch minimum', () => {
    render(<IPExceptionRequestForm onSubmit={vi.fn()} isSaving={false} />);

    const submit = screen.getByRole('button', { name: 'Submit Request' });
    expect(submit).toHaveClass('btn-primary');
    expect(submit).not.toHaveClass('py-2');
  });

  it('is disabled and says so while the request is being filed', () => {
    render(<IPExceptionRequestForm onSubmit={vi.fn()} isSaving />);

    expect(screen.getByRole('button', { name: 'Submitting...' })).toBeDisabled();
  });
});
