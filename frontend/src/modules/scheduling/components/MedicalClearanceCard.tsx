/**
 * Medical Clearance Card
 *
 * Which seats a member must be medically cleared for duty to take, and how
 * strictly (owner decisions, 2026-12-14). Cleared is decided by the medical
 * screening requirements marked "required for duty", grace periods included,
 * on the shift's date. This card only records the department's choice; the
 * rule is the server's.
 */

import React, { useId } from 'react';
import { MedicalClearanceEnforcement } from '../../../constants/enums';
import type { ShiftSettings } from '../types/shiftSettings';
import { listedSeatsOf } from './listedSeats';

interface MedicalClearanceCardProps {
  settings: ShiftSettings;
  onSettingsChange: (updater: (prev: ShiftSettings) => ShiftSettings) => void;
}

const ENFORCEMENT_OPTIONS: { value: MedicalClearanceEnforcement; label: string; description: string }[] = [
  {
    value: MedicalClearanceEnforcement.OFF,
    label: 'Off',
    description: 'Nobody is checked.',
  },
  {
    value: MedicalClearanceEnforcement.WARN,
    label: 'Warn',
    description: 'Anyone can take the seats. People who can view medical screening see who is not cleared.',
  },
  {
    value: MedicalClearanceEnforcement.BLOCK,
    label: 'Block',
    description:
      'A member who is not cleared cannot take the seats. A scheduling manager can seat them anyway with a reason, which is recorded in the audit log.',
  },
];

export const MedicalClearanceCard: React.FC<MedicalClearanceCardProps> = ({ settings, onSettingsChange }) => {
  const idPrefix = useId();
  const helpId = useId();
  const gated = settings.medicalClearancePositions;
  const isGated = (seat: string) => gated.includes(seat);
  const seats = listedSeatsOf(settings, isGated);

  const toggleSeat = (seat: string, checked: boolean) => {
    onSettingsChange((prev) => ({
      ...prev,
      medicalClearancePositions: checked
        ? [...prev.medicalClearancePositions.filter((s) => s !== seat), seat]
        : prev.medicalClearancePositions.filter((s) => s !== seat),
    }));
  };

  const chooseEnforcement = (value: MedicalClearanceEnforcement) => {
    onSettingsChange((prev) => ({ ...prev, medicalClearanceEnforcement: value }));
  };

  return (
    <div className="card-secondary p-4 sm:p-5">
      <h3 className="text-theme-text-primary mb-1 text-base font-semibold">Medical clearance</h3>
      <p id={helpId} className="text-theme-text-muted mb-4 text-xs">
        Choose the seats a member must be cleared for duty to take. A member is cleared when they meet every medical
        screening requirement marked &ldquo;required for duty&rdquo; that applies to them, on the day of the shift,
        grace periods included. A member no such requirement applies to can take the seat. Only people who can view
        medical screening see who is cleared; anyone else is told only that the member does not meet the seat&rsquo;s
        requirement.
      </p>

      <fieldset className="mb-4">
        <legend className="form-label">Enforcement</legend>
        <div className="space-y-2">
          {ENFORCEMENT_OPTIONS.map((option) => {
            const optionId = `${idPrefix}-enforcement-${option.value}`;
            return (
              // The label wraps the radio so the whole row, 44px or more, is
              // what a finger lands on; the radio alone is 16px.
              <label key={option.value} htmlFor={optionId} className="flex min-h-11 items-start gap-2 py-1 text-sm">
                <input
                  id={optionId}
                  type="radio"
                  name={`${idPrefix}-enforcement`}
                  className="form-checkbox mt-0.5 shrink-0 rounded-full"
                  value={option.value}
                  checked={settings.medicalClearanceEnforcement === option.value}
                  onChange={() => chooseEnforcement(option.value)}
                  aria-describedby={`${optionId}-description`}
                />
                <span>
                  <span className="text-theme-text-primary font-medium">{option.label}</span>
                  <span id={`${optionId}-description`} className="text-theme-text-muted block text-xs">
                    {option.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset aria-describedby={helpId}>
        <legend className="form-label">Seats that need clearance</legend>
        <ul className="grid gap-2 sm:grid-cols-2">
          {seats.map((seat) => {
            const checkboxId = `${idPrefix}-seat-${seat.value}`;
            return (
              <li key={seat.value}>
                <label
                  htmlFor={checkboxId}
                  className="text-theme-text-primary flex min-h-11 items-center gap-2 text-sm"
                >
                  <input
                    id={checkboxId}
                    type="checkbox"
                    className="form-checkbox shrink-0"
                    checked={isGated(seat.value)}
                    onChange={(e) => toggleSeat(seat.value, e.target.checked)}
                  />
                  {seat.label}
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      {settings.medicalClearanceEnforcement !== MedicalClearanceEnforcement.OFF && gated.length === 0 && (
        <p className="text-theme-text-muted mt-3 text-xs" role="status">
          No seat is marked, so nobody is checked yet.
        </p>
      )}
    </div>
  );
};
