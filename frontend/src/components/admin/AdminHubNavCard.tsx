import React, { useState } from 'react';

/**
 * The card every administration page draws its section tabs in, with one line
 * beneath them saying what the open section is for.
 *
 * Every tab or link inside carries `data-hub-label` and `data-hub-hint`.
 * Pointing at one, or moving keyboard focus to it, shows its own description
 * on the line, so an officer can read what each section holds before opening
 * any of them (owner decision, 2026-12-26: the cards the tabs replaced each
 * carried a description, and losing it was the one objection).
 */

export interface AdminHubHint {
  label: string;
  hint: string;
}

interface AdminHubNavCardProps {
  /** What the line says when nothing is pointed at: the open section. */
  current: AdminHubHint | undefined;
  className?: string;
  children: React.ReactNode;
}

const hintAt = (target: EventTarget): AdminHubHint | null => {
  const element = target instanceof Element ? target.closest<HTMLElement>('[data-hub-hint]') : null;
  const { hubLabel, hubHint } = element?.dataset ?? {};
  return hubLabel && hubHint ? { label: hubLabel, hint: hubHint } : null;
};

export const AdminHubNavCard: React.FC<AdminHubNavCardProps> = ({ current, className = '', children }) => {
  const [preview, setPreview] = useState<AdminHubHint | null>(null);
  const shown = preview ?? current;
  // Each tab already carries its description for a screen reader, so only a
  // change of the open section is announced, never a preview.
  const previewing = preview !== null && (preview.label !== current?.label || preview.hint !== current.hint);

  return (
    <div
      className={`card overflow-hidden ${className}`}
      onPointerOver={(event) => {
        // A finger has no hover: its pointerover comes with the tap that opens the page.
        if (event.pointerType !== 'touch') setPreview(hintAt(event.target));
      }}
      onPointerLeave={() => setPreview(null)}
      onFocus={(event) => {
        // Keyboard focus only. A tap or click focuses the tab too, and would
        // leave the area's description up in place of the page it opened.
        if (event.target.matches(':focus-visible')) setPreview(hintAt(event.target));
      }}
      onBlur={() => setPreview(null)}
    >
      {children}
      {shown && (
        <p
          data-testid="admin-hub-hint"
          aria-live={previewing ? 'off' : 'polite'}
          className="border-theme-surface-border text-theme-text-muted border-t px-5 py-2 text-sm sm:truncate"
        >
          <span className="text-theme-text-primary font-semibold">{shown.label}:</span> <span>{shown.hint}</span>
        </p>
      )}
    </div>
  );
};

export default AdminHubNavCard;
