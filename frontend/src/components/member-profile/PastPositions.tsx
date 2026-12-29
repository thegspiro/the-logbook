/**
 * Offices and committee seats the member held earlier, with their dates.
 *
 * Shown to everyone who sees the member's current positions: the server sends
 * the list with the profile, already without the baseline Member position and
 * the rank mirrors (owner decision 2026-11-06). The app records a position
 * when it is taken away; one held before that record began is entered by hand
 * (owner request 2026-12-26). Collapsed by default so a long-serving member's
 * header stays short.
 */

import React from 'react';
import { PastPositionsEditor, type PastPositionsEditorProps } from './PastPositionsEditor';

export const PastPositions: React.FC<PastPositionsEditorProps> = (props) => {
  const { positions, canEdit } = props;
  if (positions.length === 0) {
    return canEdit ? (
      <div className="mt-3 first:mt-0">
        <PastPositionsEditor {...props} />
      </div>
    ) : null;
  }
  return (
    <details className="mt-3 first:mt-0">
      <summary className="text-theme-text-muted touch-target-phone cursor-pointer text-xs font-medium uppercase">
        Earlier positions ({positions.length})
      </summary>
      <div className="mt-2">
        <PastPositionsEditor {...props} />
      </div>
    </details>
  );
};
