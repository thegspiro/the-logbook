import fs from 'node:fs';
import path from 'node:path';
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

// A question is asked over whatever dialog is open. One drawn above it, as the
// truck inventory's Lots dialog once was, covers both answers.
describe('ConfirmDialog layer', () => {
  const layerOf = (classes: string) => Number(/\bz-\[?(\d+)/.exec(classes)?.[1] ?? 0);

  it('is drawn above every page dialog', () => {
    render(<ConfirmDialog isOpen onClose={vi.fn()} onConfirm={vi.fn()} message="Go on?" />);
    const own = layerOf(screen.getByRole('dialog').className);

    const src = path.resolve(import.meta.dirname, '../..');
    const overlays = fs
      .readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
      .flatMap((file) =>
        [...fs.readFileSync(path.join(src, file), 'utf8').matchAll(/["'`](modal-overlay [^"'`]*\bz-[^"'`]*)/g)].map(
          (match) => ({ file, layer: layerOf(match[1] ?? '') })
        )
      );

    expect(overlays.length).toBeGreaterThan(50);
    expect(overlays.filter(({ layer }) => layer >= own)).toEqual([]);
  });
});
