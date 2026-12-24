import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, renderHook } from '@testing-library/react';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { useOverlaySurface } from './useOverlaySurface';

describe('useKeyboardShortcuts', () => {
  const goToNotifications = vi.fn();

  beforeEach(() => {
    goToNotifications.mockReset();
    renderHook(() => useKeyboardShortcuts([{ key: 'n', handler: goToNotifications }]));
  });

  it('runs the shortcut for its key', () => {
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(goToNotifications).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone while a dialog is open over it', () => {
    // Focus sits on a dialog's button, not in a field, so a stray letter used
    // to navigate away and discard whatever the dialog held.
    const dialog = renderHook(() => useOverlaySurface());
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(goToNotifications).not.toHaveBeenCalled();

    dialog.unmount();
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(goToNotifications).toHaveBeenCalledTimes(1);
  });

  it('leaves Alt combinations to the browser', () => {
    fireEvent.keyDown(document.body, { key: 'n', altKey: true });
    expect(goToNotifications).not.toHaveBeenCalled();
  });
});
