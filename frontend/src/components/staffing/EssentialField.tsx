/**
 * Whether the event can run without a role, and, for an essential role that
 * asks for more than one person, how many of them it needs: three tour guides
 * wanted, two required. Shared by every form that describes a signup sheet.
 */

import React from 'react';
import type { StaffingRoleNeed } from '../../types/event';
import { requiredCount } from '../../utils/outreachRoles';

export const ESSENTIAL_HELP =
  'Essential roles are required: the event counts as staffed once they are filled. Where a role asks for more than one person, choose how many of them are required. Untick a role that is welcome but optional.';

interface EssentialFieldProps {
  need: StaffingRoleNeed;
  /** The row's place in the list, counted from 1, for the controls' names. */
  rowNumber: number;
  onChange: (patch: Pick<StaffingRoleNeed, 'essential' | 'required'>) => void;
  /** The form's own control size. */
  selectClass?: string;
}

const EssentialField: React.FC<EssentialFieldProps> = ({ need, rowNumber, onChange, selectClass = 'form-input' }) => {
  const essential = need.essential !== false;
  return (
    <>
      <label className="text-theme-text-secondary flex shrink-0 items-center gap-1.5 text-sm">
        <input
          type="checkbox"
          className="form-checkbox"
          checked={essential}
          onChange={(e) => onChange({ essential: e.target.checked, required: undefined })}
          aria-label={`Role ${rowNumber} is essential`}
        />
        Essential
      </label>
      {essential && need.count > 1 && (
        <select
          value={requiredCount(need)}
          onChange={(e) => {
            const chosen = Number(e.target.value);
            // "All" is stored as no number, so it stays all when the count changes.
            onChange({ essential: true, required: chosen < need.count ? chosen : undefined });
          }}
          aria-label={`How many are required for role ${rowNumber}`}
          className={`${selectClass} w-auto`}
        >
          <option value={need.count}>All {need.count} required</option>
          {Array.from({ length: need.count - 1 }, (_, i) => need.count - 1 - i).map((n) => (
            <option key={n} value={n}>
              {n} of {need.count} required
            </option>
          ))}
        </select>
      )}
    </>
  );
};

export default EssentialField;
