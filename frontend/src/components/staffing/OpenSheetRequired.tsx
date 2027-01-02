/**
 * Change how many people an open signup sheet requires, role by role. The
 * seats and whoever holds them stay as they are; only the number that must be
 * filled for the event to count as staffed moves (owner request, 2027-01-02).
 */

import React, { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { SlidersHorizontal } from 'lucide-react';
import type { StaffingRoleRequired, StaffingRoleStatus } from '../../types/event';
import { getErrorMessage } from '../../utils/errorHandling';
import { requiredCount } from '../../utils/outreachRoles';

interface OpenSheetRequiredProps {
  roles: StaffingRoleStatus[];
  /** Saves the changed roles and shows the sheet the server returns. */
  onSave: (roles: StaffingRoleRequired[]) => Promise<void>;
}

const optionLabel = (required: number, total: number): string => {
  if (required === 0) return 'Optional';
  if (total === 1) return 'Required';
  return required === total ? `All ${total} required` : `${required} of ${total} required`;
};

const OpenSheetRequired: React.FC<OpenSheetRequiredProps> = ({ roles, onSave }) => {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  // A role somebody holds that the sheet no longer asks for has a total of zero.
  const asked = roles
    .filter((role) => role.total > 0)
    .map((role) => ({
      ...role,
      current: requiredCount({ count: role.total, essential: role.essential, required: role.required }),
    }));
  if (asked.length === 0) return null;
  const changes = asked.flatMap((role) => {
    const pick = picks[role.role];
    return pick !== undefined && pick !== role.current ? [{ role: role.role, required: pick }] : [];
  });

  const close = () => {
    setOpen(false);
    setPicks({});
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(changes);
      toast.success('Required positions updated.');
      close();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not change how many are required.'));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-secondary flex items-center gap-1.5 text-sm font-medium"
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        Change how many are required
      </button>
    );
  }

  return (
    <fieldset className="card-secondary w-full space-y-3 p-4">
      <legend className="legend-inside text-theme-text-primary text-sm font-semibold">How many are required</legend>
      <p className="text-theme-text-muted text-xs">
        The event counts as staffed once the required positions are filled. Nobody already signed up is affected.
      </p>
      {asked.map((role) => (
        <div key={role.role} className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={`${baseId}-${role.role}`} className="text-theme-text-primary min-w-0 text-sm">
            {role.label}
          </label>
          <select
            id={`${baseId}-${role.role}`}
            value={picks[role.role] ?? role.current}
            onChange={(e) => setPicks((prev) => ({ ...prev, [role.role]: Number(e.target.value) }))}
            className="form-input w-auto"
          >
            {Array.from({ length: role.total + 1 }, (_, i) => role.total - i).map((n) => (
              <option key={n} value={n}>
                {optionLabel(n, role.total)}
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || changes.length === 0}
          className="btn-primary text-sm font-medium"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={close} disabled={saving} className="btn-secondary text-sm font-medium">
          Cancel
        </button>
      </div>
    </fieldset>
  );
};

export default OpenSheetRequired;
