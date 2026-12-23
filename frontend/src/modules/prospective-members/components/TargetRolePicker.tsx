/**
 * Target Role Picker
 *
 * One control, three surfaces: the add-applicant form, the drawer's contact
 * editor, and the conversion dialog. The role an applicant is being brought in
 * to hold is decided during the pipeline and applied by the transfer, so every
 * screen that shows it can also set it — a read-only display was how the field
 * ended up with three readers and no producer.
 *
 * Positions are org-scoped by the API. The backend re-validates the chosen id
 * against the caller's organization before storing it (XC-1), so this list is
 * a convenience, not the check.
 */

import React, { useEffect, useState } from 'react';
import { roleService } from '../../../services/api';
import type { Role } from '../../../types/role';
import { canAssign, CANNOT_ASSIGN_REASON, mirrorsRank } from '../../../utils/positions';

interface TargetRolePickerProps {
  /** Selected position id, or '' for none. */
  value: string;
  onChange: (roleId: string) => void;
  /** Rendered above the control; omitted where a caller supplies its own. */
  label?: string | undefined;
  /** Help text under the control. */
  hint?: string | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  /** A refusal for this field, announced on the select as FormField does. */
  error?: string | undefined;
}

const TargetRolePicker: React.FC<TargetRolePickerProps> = ({
  value,
  onChange,
  label = 'Target Role',
  hint,
  disabled = false,
  id = 'target-role',
  error,
}) => {
  const [allRoles, setRoles] = useState<Role[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const loaded = await roleService.getRoles();
        if (!cancelled) setRoles(loaded);
      } catch {
        // A failed lookup must not block the form it sits in: the role is
        // optional everywhere it appears, and the rest of the dialog still
        // saves. Say so rather than rendering an empty picker that looks
        // like a department with no positions.
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // A rank is given in the Rank field. One already chosen here stays visible.
  const roles = allRoles.filter((role) => !mirrorsRank(role) || role.id === value);

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const showsHint = failed || Boolean(hint);
  const describedBy = [error ? errorId : null, showsHint ? hintId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div>
      {label && (
        <label htmlFor={id} className="form-label">
          {label}
        </label>
      )}
      <select
        id={id}
        className="form-input"
        value={value}
        disabled={disabled || isLoading || failed}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      >
        <option value="">
          {isLoading ? 'Loading positions…' : failed ? 'Positions unavailable' : 'No specific role'}
        </option>
        {roles.map((role) => (
          // The one already chosen, perhaps by another officer, stays enabled:
          // a disabled choice would read as cleared. Its label says why the
          // server would refuse it from this one.
          <option key={role.id} value={role.id} disabled={!canAssign(role) && role.id !== value}>
            {canAssign(role) ? role.name : `${role.name} (${CANNOT_ASSIGN_REASON})`}
          </option>
        ))}
      </select>
      {error && (
        <p id={errorId} className="mt-1 text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      {failed ? (
        <p id={hintId} className="text-theme-text-muted mt-1 text-xs">
          Positions could not be loaded. The applicant can be saved without one and it can be set later.
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-theme-text-muted mt-1 text-xs">
            {hint}
          </p>
        )
      )}
    </div>
  );
};

export default TargetRolePicker;
