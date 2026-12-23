import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';

// yellow-700 and blue-600 behind white text fell short of the app's 7:1
// contrast; these are the shades btn-warning, btn-info and btn-primary use.
describe('ConfirmDialog confirm button', () => {
  it.each([
    ['danger', 'bg-red-800'],
    ['warning', 'bg-amber-800'],
    ['info', 'bg-blue-800'],
  ] as const)('is filled like the shared %s button', (variant, fill) => {
    render(
      <ConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Go on?"
        message="This changes something."
        confirmLabel="Go on"
        variant={variant}
      />
    );

    const button = screen.getByRole('button', { name: 'Go on' });
    expect(button).toHaveClass(fill);
    expect(button).toHaveAttribute('type', 'button');
  });
});
