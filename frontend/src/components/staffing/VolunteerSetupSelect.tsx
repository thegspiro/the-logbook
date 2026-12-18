import React from 'react';
import { VOLUNTEER_SETUP_CHOICES, setupLabel, setupMinutes } from '../../utils/volunteerSetup';

interface VolunteerSetupSelectProps {
  id: string;
  /** Minutes before the start that volunteers arrive; null or 0 is none. */
  value: number | null | undefined;
  onChange: (minutes: number | null) => void;
  className?: string | undefined;
  disabled?: boolean | undefined;
  'aria-describedby'?: string | undefined;
}

/**
 * How long before the start volunteers are asked to arrive and set up. The
 * event form, the request's scheduling form and the template form all offer
 * the same choices; a stored value outside them (set through the API) is
 * listed too, so opening a form never changes it.
 */
export const VolunteerSetupSelect: React.FC<VolunteerSetupSelectProps> = ({
  id,
  value,
  onChange,
  className,
  disabled,
  'aria-describedby': describedBy,
}) => {
  const current = setupMinutes(value);
  const choices =
    VOLUNTEER_SETUP_CHOICES.includes(current) || current === 0
      ? VOLUNTEER_SETUP_CHOICES
      : [...VOLUNTEER_SETUP_CHOICES, current].sort((a, b) => a - b);
  return (
    <select
      id={id}
      value={String(current)}
      onChange={(e) => {
        const minutes = parseInt(e.target.value, 10);
        onChange(minutes > 0 ? minutes : null);
      }}
      className={className}
      disabled={disabled}
      aria-describedby={describedBy}
    >
      <option value="0">No setup time</option>
      {choices.map((minutes) => (
        <option key={minutes} value={String(minutes)}>
          {setupLabel(minutes)} before the start
        </option>
      ))}
    </select>
  );
};
