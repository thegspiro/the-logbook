/**
 * Opens the command palette on Cmd+K (Mac) or Ctrl+K (Windows/Linux).
 *
 * Mounted on every page, so it holds only the shortcut. The palette itself,
 * with its list of every page and the admin hubs' tab lists, is downloaded the
 * first time somebody opens it.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { isOverlaySurfaceOpen } from '../../hooks/useOverlaySurface';

type Palette = React.ComponentType<{ onClose: () => void }>;

export const CommandPaletteHost: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [palette, setPalette] = useState<{ Component: Palette } | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // Not over a dialog: choosing a page there would leave what it holds,
        // and a confirmation is drawn above the palette.
        const dialogOpen = isOverlaySurfaceOpen();
        setIsOpen((prev) => !prev && !dialogOpen);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Not lazyWithRetry: that reloads the page when a chunk is gone after an
  // update, and the page behind the shortcut may hold a half-filled form.
  useEffect(() => {
    if (!isOpen || palette) return;
    let cancelled = false;
    import('./CommandPalette')
      .then((module) => {
        if (!cancelled) setPalette({ Component: module.CommandPalette });
      })
      .catch(() => {
        if (cancelled) return;
        setIsOpen(false);
        toast.error('Search could not be loaded. Check your connection, or reload the page.');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, palette]);

  if (!isOpen || !palette) return null;

  return <palette.Component onClose={() => setIsOpen(false)} />;
};
