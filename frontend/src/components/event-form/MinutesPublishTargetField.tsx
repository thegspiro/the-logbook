import React from 'react';
import type { MinutesPublishTarget } from '../../types/event';
import { labelClass, selectClass } from './eventFormConstants';

/** The choices, in the order a department moves through them. */
const TARGET_OPTIONS: ReadonlyArray<{ value: MinutesPublishTarget; label: string }> = [
  { value: 'none', label: 'Nowhere: they stay with the audience' },
  { value: 'library', label: "The members' document library" },
  { value: 'public', label: 'The public minutes page' },
  { value: 'both', label: 'The library and the public minutes page' },
];

interface MinutesPublishTargetFieldProps {
  id: string;
  value: MinutesPublishTarget;
  onChange: (value: MinutesPublishTarget) => void;
}

const isTarget = (value: string): value is MinutesPublishTarget => TARGET_OPTIONS.some((o) => o.value === value);

/**
 * Where a private meeting's final minutes publish (owner decision,
 * 2026-12-19: the department chooses). Shared by the event and template
 * forms, so both offer the same choices in the same words.
 */
export const MinutesPublishTargetField: React.FC<MinutesPublishTargetFieldProps> = ({ id, value, onChange }) => (
  <div>
    <label htmlFor={id} className={labelClass}>
      When final minutes are approved, publish to
    </label>
    <p id={`${id}-hint`} className="text-theme-text-muted mb-2 text-sm">
      Only the published copy is shared. The working minutes, their drafts and any closed session stay with this
      meeting&apos;s audience. A public copy also needs public posting turned on under Minutes → Publishing.
    </p>
    <select
      id={id}
      value={value}
      aria-describedby={`${id}-hint`}
      onChange={(e) => {
        if (isTarget(e.target.value)) onChange(e.target.value);
      }}
      className={selectClass}
    >
      {TARGET_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  </div>
);

export default MinutesPublishTargetField;
