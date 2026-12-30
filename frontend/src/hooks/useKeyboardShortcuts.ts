/**
 * Keyboard Shortcuts Hook (#39)
 *
 * Provides keyboard shortcuts for power users.
 * Registers global key handlers that respect focus context.
 */

import { useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useAuthStore } from '../stores/authStore';
import { isOverlaySurfaceOpen } from './useOverlaySurface';

interface ShortcutConfig {
  /** Key (e.g., 'n', 's', '?') */
  key: string;
  /** Handler function */
  handler: () => void;
  /** Require ctrl/cmd modifier */
  ctrlKey?: boolean;
  /** Require shift modifier */
  shiftKey?: boolean;
  /** Description for help display */
  description?: string;
}

export function useKeyboardShortcuts(shortcuts: ShortcutConfig[]): void {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // Don't fire shortcuts when typing in inputs
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return;
      }

      // A dialog covers the page these keys act on, and its focus is usually on
      // a button, which the check above lets through: a stray letter navigated
      // away and discarded the form. Alt combinations are the browser's.
      if (e.altKey || isOverlaySurfaceOpen()) return;

      for (const shortcut of shortcuts) {
        const ctrlMatch = shortcut.ctrlKey ? e.metaKey || e.ctrlKey : !(e.metaKey || e.ctrlKey);
        const shiftMatch = shortcut.shiftKey ? e.shiftKey : !e.shiftKey;

        if (e.key.toLowerCase() === shortcut.key.toLowerCase() && ctrlMatch && shiftMatch) {
          e.preventDefault();
          shortcut.handler();
          return;
        }
      }
    },
    [shortcuts]
  );

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
}

/** Pre-built navigation shortcuts */
export function useNavigationShortcuts(): void {
  const navigate = useNavigate();
  // The gear catalogue is manager-only. A bare keypress is the least
  // recoverable way to land on Access Denied — there is no label to gate and
  // nothing on screen that explains what just happened — so 'i' resolves to
  // whichever inventory page the member can actually open.
  const canManageInventory = useAuthStore((s) => s.checkPermission)('inventory.manage');
  const inventoryPath = canManageInventory ? '/inventory/admin/items' : '/inventory/my-equipment';

  useKeyboardShortcuts([
    { key: 'g', handler: () => void navigate('/dashboard'), description: 'Go to Dashboard' },
    { key: 'e', handler: () => void navigate('/events'), description: 'Go to Events' },
    { key: 'm', handler: () => void navigate('/members'), description: 'Go to Members' },
    { key: 't', handler: () => void navigate('/training/my-training'), description: 'Go to Training' },
    { key: 'i', handler: () => void navigate(inventoryPath), description: 'Go to Inventory' },
    { key: 'n', handler: () => void navigate('/notifications'), description: 'Go to Notifications' },
  ]);
}
