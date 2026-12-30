/**
 * The roles a volunteer signup sheet asks for, one row per role: which role,
 * how many people, and whether the day can run without it. Shared by the
 * event page's staffing card, the Create Event form and the template form, so
 * a sheet is described the same way wherever it is planned.
 */

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { OutreachRole, StaffingRoleNeed } from '../../types/event';
import { MAX_SHEET_SEATS, totalSeats } from '../../utils/outreachRoles';

interface StaffingRolesEditorProps {
  /** The department's configured outreach roles. */
  roles: OutreachRole[];
  needs: StaffingRoleNeed[];
  onChange: (needs: StaffingRoleNeed[]) => void;
  /** Drawn on the "Add a role" row, after a spacer: the caller's own action. */
  action?: React.ReactNode;
  addLabel?: string | undefined;
  /** The roles could not be read: an empty list does not mean none exist. */
  rolesFailed?: boolean;
}

export const StaffingRolesEditor: React.FC<StaffingRolesEditorProps> = ({
  roles,
  needs,
  onChange,
  action,
  addLabel = 'Add a role',
  rolesFailed = false,
}) => {
  const update = (index: number, patch: Partial<StaffingRoleNeed>) =>
    onChange(needs.map((need, i) => (i === index ? { ...need, ...patch } : need)));

  const addRow = () => {
    const unused = roles.find((r) => !needs.some((need) => need.role === r.value));
    if (unused) onChange([...needs, { role: unused.value, count: 1 }]);
  };

  return (
    <>
      {/* Keyed by position, not by role: the role is what the row's
          select edits, and a key that changes with it rebuilt the row
          and dropped the select's focus. */}
      {needs.map((need, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <select
            value={need.role}
            onChange={(e) => update(index, { role: e.target.value })}
            aria-label={`Role ${index + 1}`}
            // Only the picker can shrink, so on a phone it takes its own
            // line rather than shrinking to a few letters of the role.
            className="form-input min-w-0 grow basis-full sm:basis-0"
          >
            {roles
              .filter((r) => r.value === need.role || !needs.some((other) => other.role === r.value))
              .map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
          </select>
          <input
            inputMode="decimal"
            type="number"
            min={1}
            max={MAX_SHEET_SEATS}
            value={need.count || ''}
            onChange={(e) =>
              update(index, {
                count: e.target.value === '' ? 0 : Math.max(1, Math.min(MAX_SHEET_SEATS, Number(e.target.value) || 1)),
              })
            }
            aria-label={`How many for role ${index + 1}`}
            className="form-input w-20"
          />
          <label className="text-theme-text-secondary flex shrink-0 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={need.essential !== false}
              onChange={(e) => update(index, { essential: e.target.checked })}
              aria-label={`Role ${index + 1} is essential`}
            />
            Essential
          </label>
          <button
            type="button"
            onClick={() => onChange(needs.filter((_, i) => i !== index))}
            className="btn-icon text-theme-text-muted hover:text-red-700"
            aria-label={`Remove role ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
      {roles.length === 0 && (
        <p className="text-theme-text-muted text-sm">
          {rolesFailed
            ? 'The outreach roles could not be loaded. Reload the page to choose them.'
            : 'No outreach roles are configured. Add them in Event settings → Public Requests → Types & roles.'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {needs.length < roles.length && (
          <button
            type="button"
            onClick={addRow}
            className="touch-target-phone inline-flex items-center gap-1 text-sm font-medium text-red-700 dark:text-red-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {addLabel}
          </button>
        )}
        {action && (
          <>
            <span className="flex-1" />
            {action}
          </>
        )}
      </div>
      {totalSeats(needs) > MAX_SHEET_SEATS && (
        <p className="text-sm text-red-800 dark:text-red-300">A signup sheet holds at most {MAX_SHEET_SEATS} people.</p>
      )}
    </>
  );
};

export default StaffingRolesEditor;
