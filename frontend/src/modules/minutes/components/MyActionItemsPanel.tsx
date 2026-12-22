/**
 * The caller's own action items across every approved set of minutes, and those
 * carried forward from them into minutes still being written.
 *
 * Shown to every member, since anyone can be assigned work at a meeting; it
 * lists only items assigned to the signed-in member, and renders nothing for
 * a member with none. An assignee may mark their own item in progress or done
 * (the server allows exactly that on approved minutes).
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckSquare } from 'lucide-react';
import { Link } from 'react-router';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { minutesService } from '../services/api';
import type { ActionItemStatus, MyActionItem } from '../types/minutes';
import { actionItemStatusLabel } from '../utils/actionItemStatus';

export const MyActionItemsPanel: React.FC = () => {
  const [items, setItems] = useState<MyActionItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  // A failed first load renders nothing, as for a member with no items (the
  // list may be one they cannot read). A failed reload keeps what is shown:
  // emptying it read as "nothing is assigned to you" (MM9-6).
  const load = useCallback(async (): Promise<boolean> => {
    try {
      setItems(await minutesService.getMyActionItems());
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = async (item: MyActionItem, status: ActionItemStatus) => {
    setBusy(item.id);
    try {
      await minutesService.updateActionItem(item.minutes_id, item.id, { status });
      if (!(await load())) {
        // The update was saved; show it without the reload. A finished item
        // leaves this list, which shows open items only.
        setItems((prev) =>
          status === 'completed'
            ? prev.filter((i) => i.id !== item.id)
            : prev.map((i) => (i.id === item.id ? { ...i, status } : i))
        );
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update the action item'));
    } finally {
      setBusy(null);
    }
  };

  if (items.length === 0) return null;

  return (
    <section className="card mb-6 p-4" aria-labelledby="my-action-items-heading">
      <h2
        id="my-action-items-heading"
        className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold"
      >
        <CheckSquare className="h-5 w-5" aria-hidden="true" />
        Assigned to me ({items.length})
      </h2>
      <ul className="mt-3 space-y-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="border-theme-surface-border flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
          >
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium">{item.description}</p>
              <p className="text-theme-text-muted text-xs">
                {/* An item carried forward is theirs at once, but members
                    cannot open minutes until they are approved. */}
                {!item.minutes_title ? (
                  'From minutes you cannot open'
                ) : item.minutes_status === 'approved' ? (
                  <Link to={`/minutes/${item.minutes_id}`} className="text-blue-600 hover:text-blue-800">
                    {item.minutes_title}
                  </Link>
                ) : (
                  `Carried to ${item.minutes_title}`
                )}
                {item.due_date ? ` · due ${formatCalendarDate(item.due_date)}` : ''}
                {` · ${actionItemStatusLabel(item.status)}`}
              </p>
            </div>
            <div className="flex gap-2">
              {item.status === 'pending' && (
                <button
                  type="button"
                  disabled={busy === item.id}
                  onClick={() => {
                    void setStatus(item, 'in_progress');
                  }}
                  className="btn-secondary touch:min-h-11 text-sm"
                >
                  Start
                </button>
              )}
              <button
                type="button"
                disabled={busy === item.id}
                onClick={() => {
                  void setStatus(item, 'completed');
                }}
                className="btn-success touch:min-h-11 text-sm"
              >
                Mark done
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default MyActionItemsPanel;
