/**
 * A member's earlier offices and committee seats, with adding, correcting and
 * removing for those who may (`members.manage`, or the historian's
 * `history.manage`). Each change is saved as it is made; the server answers
 * with the member's whole list.
 */

import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PositionKind } from '../../constants/enums';
import { useConfirm } from '../../contexts/ConfirmContext';
import { formatPartialDate } from '../../modules/history/utils/historyFormat';
import { memberPastPositionService } from '../../services/api';
import type { PastPosition } from '../../types/role';
import { getErrorMessage } from '../../utils/errorHandling';
import { PastPositionDialog } from './PastPositionDialog';

export interface PastPositionsEditorProps {
  userId: string;
  positions: readonly PastPosition[];
  canEdit: boolean;
  onChange: (positions: PastPosition[]) => void;
}

const datesOf = (position: PastPosition): string => {
  const start = formatPartialDate(position.started_on, position.started_precision, position.started_circa);
  const end = formatPartialDate(position.ended_on, position.ended_precision, position.ended_circa);
  return start === end ? start : `${start} – ${end}`;
};

export const PastPositionsEditor: React.FC<PastPositionsEditorProps> = ({ userId, positions, canEdit, onChange }) => {
  const { confirm } = useConfirm();
  /** The position being corrected, 'new' for one being added. */
  const [editing, setEditing] = useState<PastPosition | 'new' | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const remove = async (position: PastPosition) => {
    const agreed = await confirm({
      title: 'Remove earlier position?',
      message: `${position.name}, ${datesOf(position)}, is taken off this member’s record. The change is logged.`,
      confirmLabel: 'Remove',
      cancelLabel: 'Keep it',
    });
    if (!agreed) return;
    setRemovingId(position.id);
    try {
      onChange(await memberPastPositionService.remove(userId, position.id));
      toast.success('Earlier position removed');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to remove the earlier position.'));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div>
      {positions.length > 0 && (
        <ul className="space-y-1">
          {positions.map((position) => (
            <li key={position.id} className="text-theme-text-secondary flex flex-wrap items-center gap-x-2 text-sm">
              <span>
                <span className="text-theme-text-primary font-medium">{position.name}</span>
                {position.kind === PositionKind.COMMITTEE && (
                  <span className="text-theme-text-muted"> (committee)</span>
                )}
                <span className="text-theme-text-muted"> · {datesOf(position)}</span>
              </span>
              {canEdit && (
                <span className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setEditing(position)}
                    className="btn-icon-sm text-theme-text-muted hover:text-theme-text-primary"
                    aria-label={`Edit ${position.name}, ${datesOf(position)}`}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(position)}
                    disabled={removingId === position.id}
                    className="btn-icon-sm text-theme-text-muted hover:text-theme-text-primary"
                    aria-label={`Remove ${position.name}, ${datesOf(position)}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => setEditing('new')}
          className={`text-theme-text-primary touch-target-phone inline-flex items-center gap-1 text-sm font-medium hover:underline ${
            positions.length > 0 ? 'mt-2' : ''
          }`}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add earlier position
        </button>
      )}
      {editing && (
        <PastPositionDialog
          userId={userId}
          position={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            onChange(saved);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
};
