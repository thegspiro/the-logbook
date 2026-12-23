/**
 * Position Names Card
 *
 * Manages built-in position toggles and custom position creation/removal.
 */

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { COURSE_QUALIFICATIONS, POSITION_LABELS } from '../../../constants/enums';
import { qualificationCatalogueService } from '../../../services/api';
import type { PositionOption, ShiftSettings } from '../types/shiftSettings';
import { BUILTIN_POSITIONS } from '../types/shiftSettings';

interface PositionNamesCardProps {
  settings: ShiftSettings;
  onSettingsChange: (updater: (prev: ShiftSettings) => ShiftSettings) => void;
  allPositionOptions: PositionOption[];
}

export const PositionNamesCard: React.FC<PositionNamesCardProps> = ({
  settings,
  onSettingsChange,
  allPositionOptions,
}) => {
  const [newPositionValue, setNewPositionValue] = useState('');
  const [newPositionLabel, setNewPositionLabel] = useState('');
  // The department's own qualifications, offered for its own seats beside the
  // built-in ones. A failed read leaves the built-in ones, and a code already
  // ticked stays in the settings untouched either way.
  const [departmentQualifications, setDepartmentQualifications] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    qualificationCatalogueService
      .get()
      .then((catalogue) => {
        if (!cancelled) {
          setDepartmentQualifications(catalogue.department.map((q) => ({ value: q.code, label: q.label })));
        }
      })
      .catch(() => {
        if (!cancelled) setDepartmentQualifications([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const qualificationOptions = [...COURSE_QUALIFICATIONS, ...departmentQualifications];

  const togglePosition = (pos: string) => {
    onSettingsChange((prev) => ({
      ...prev,
      enabledPositions: prev.enabledPositions.includes(pos)
        ? prev.enabledPositions.filter((p) => p !== pos)
        : [...prev.enabledPositions, pos],
    }));
  };

  const addCustomPosition = () => {
    const val = newPositionValue.trim().toLowerCase().replace(/\s+/g, '_');
    const lbl = newPositionLabel.trim();
    if (!val || !lbl) return;
    if (allPositionOptions.some((p) => p.value === val)) return;
    onSettingsChange((prev) => ({
      ...prev,
      customPositions: [...prev.customPositions, { value: val, label: lbl }],
      enabledPositions: [...prev.enabledPositions, val],
    }));
    setNewPositionValue('');
    setNewPositionLabel('');
  };

  const toggleDrivesApparatus = (val: string) => {
    onSettingsChange((prev) => ({
      ...prev,
      customPositions: prev.customPositions.map((p) =>
        p.value === val ? { ...p, drivesApparatus: !p.drivesApparatus } : p
      ),
    }));
  };

  const toggleQualification = (val: string, code: string) => {
    onSettingsChange((prev) => ({
      ...prev,
      customPositions: prev.customPositions.map((p) => {
        if (p.value !== val) return p;
        const held = p.qualifications ?? [];
        return {
          ...p,
          qualifications: held.includes(code) ? held.filter((c) => c !== code) : [...held, code],
        };
      }),
    }));
  };

  const removeCustomPosition = (val: string) => {
    onSettingsChange((prev) => {
      // The seat's trainer card and medical clearance rule go with it. Left
      // behind they would be saved for a seat that no longer exists, and would
      // attach themselves to a different seat later added under the same key.
      // A custom entry that spells a built-in seat leaves that seat's be.
      const stillDefined = BUILTIN_POSITIONS.some((p) => p.value === val) || POSITION_LABELS[val] !== undefined;
      const trainerQualifications = { ...prev.trainerQualifications };
      if (!stillDefined) delete trainerQualifications[val];
      return {
        ...prev,
        customPositions: prev.customPositions.filter((p) => p.value !== val),
        enabledPositions: prev.enabledPositions.filter((p) => p !== val),
        trainerQualifications,
        medicalClearancePositions: stillDefined
          ? prev.medicalClearancePositions
          : prev.medicalClearancePositions.filter((p) => p !== val),
      };
    });
  };

  return (
    <div className="card-secondary p-4 sm:p-5">
      <h3 className="text-theme-text-primary mb-1 text-base font-semibold">Position Names</h3>
      <p className="text-theme-text-muted mb-4 text-xs">
        Add custom position types unique to your department. Custom positions appear everywhere built-in ones do. Tick{' '}
        <strong>Drives apparatus</strong> on a seat that drives the vehicle: members need the apparatus&rsquo;s EVOC
        level to take it, the same as the Driver seat. Tick a certification under a seat to make every member holding it
        eligible for that seat.
      </p>
      <p className="text-theme-text-muted mb-4 text-xs" role="note">
        Not in effect yet — the ticks below are saved, but templates and shifts offer the same fixed list of built-in
        positions, plus every custom position, whatever is ticked. To offer a position the built-in list lacks, add it
        as a custom position.
      </p>

      {/* Built-in positions toggle */}
      <div className="mb-4">
        <p className="text-theme-text-secondary mb-2 text-xs font-medium">Built-in Positions</p>
        {/* Columns follow the card's width, not the viewport's: beside the side
            navigation on an iPad in portrait, `sm:grid-cols-3` left each pill
            too narrow for "Driver/Operator". 9.5rem fits the longest built-in
            label; a phone gets one column, where two clipped it. */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
          {BUILTIN_POSITIONS.map((pos) => (
            <label
              key={pos.value}
              className={`mobile-touch-row cursor-pointer gap-2 rounded-lg border p-2.5 transition-colors ${
                settings.enabledPositions.includes(pos.value)
                  ? 'border-violet-500/30 bg-violet-500/5'
                  : 'border-theme-surface-border bg-theme-surface-hover/30'
              }`}
            >
              <input
                type="checkbox"
                checked={settings.enabledPositions.includes(pos.value)}
                onChange={() => togglePosition(pos.value)}
                className="border-theme-input-border rounded-sm"
              />
              <span className="text-theme-text-primary text-sm">{pos.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Custom positions */}
      {settings.customPositions.length > 0 && (
        <div className="mb-4">
          <p className="text-theme-text-secondary mb-2 text-xs font-medium">Custom Positions</p>
          <div className="space-y-1.5">
            {/* The <label> is the point here, and it was missing. The row used
                to be a <div> holding a bare checkbox, so the only thing that
                toggled the position would be the 16px box itself, and a screen
                reader would announce an unnamed checkbox. Sizing the surrounding
                <div> is not a substitute: a 44px box around a checkbox grows
                nothing a finger can land on, which is what form-checkbox in
                index.css means by "give a bare checkbox mobile-touch-target on
                its label, not padding on the box".

                Remove stays outside the label — nested in it, a click on the
                bin would toggle the checkbox on the way past. */}
            {settings.customPositions.map((cp) => (
              <div
                key={cp.value}
                className="bg-theme-surface-hover/50 border-theme-surface-border rounded-lg border p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="mobile-touch-row min-w-0 cursor-pointer gap-2">
                    <input
                      type="checkbox"
                      checked={settings.enabledPositions.includes(cp.value)}
                      onChange={() => togglePosition(cp.value)}
                      className="border-theme-input-border shrink-0 rounded-sm"
                    />
                    <span className="text-theme-text-primary truncate text-sm">{cp.label}</span>
                    <span className="text-theme-text-muted bg-theme-surface-hover shrink-0 rounded-sm px-1.5 py-0.5 text-[10px]">
                      {cp.value}
                    </span>
                  </label>
                  {/* The server holds a ticked seat to the driver seat's EVOC
                    check, so a department that calls its wheel seat
                    "Engineer" is covered (2026-10-31). */}
                  <label className="mobile-touch-row text-theme-text-secondary shrink-0 cursor-pointer gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={cp.drivesApparatus === true}
                      onChange={() => toggleDrivesApparatus(cp.value)}
                      className="border-theme-input-border rounded-sm"
                      aria-label={`${cp.label} drives apparatus`}
                    />
                    Drives apparatus
                  </label>
                  <button
                    onClick={() => removeCustomPosition(cp.value)}
                    className="mobile-touch-target shrink-0 rounded-sm text-red-500 hover:bg-red-500/10"
                    title="Remove custom position"
                    aria-label={`Remove ${cp.label}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {/* Certification -> seat mapping (SCHED-CUSTOM-SEAT owner
                    decision, 2026-11-01). The server reads it in every
                    eligibility answer as of the shift date, so a card that
                    lapses before the shift clears nobody for it. */}
                <fieldset className="mt-2">
                  <legend className="text-theme-text-muted mb-1 text-[11px]">Certifications that qualify</legend>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {qualificationOptions.map((q) => (
                      <label
                        key={q.value}
                        className="touch-target-phone text-theme-text-secondary inline-flex cursor-pointer items-center justify-start gap-1.5 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={(cp.qualifications ?? []).includes(q.value)}
                          onChange={() => toggleQualification(cp.value, q.value)}
                          className="border-theme-input-border rounded-sm"
                          aria-label={`${q.label} qualifies for ${cp.label}`}
                        />
                        {q.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add custom position */}
      <div className="bg-theme-surface-hover/30 border-theme-surface-border rounded-lg border border-dashed p-3">
        <p className="text-theme-text-secondary mb-2 text-xs font-medium">Add Custom Position</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newPositionLabel}
            onChange={(e) => {
              setNewPositionLabel(e.target.value);
              setNewPositionValue(e.target.value.trim().toLowerCase().replace(/\s+/g, '_'));
            }}
            placeholder="Display name (e.g., Tillerman)"
            aria-label="Custom position name"
            className="form-input flex-1"
          />
          <button
            onClick={addCustomPosition}
            disabled={!newPositionLabel.trim() || allPositionOptions.some((p) => p.value === newPositionValue)}
            className="mobile-touch-target shrink-0 rounded-lg bg-violet-700 px-4 text-sm text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add Position
          </button>
        </div>
        {newPositionLabel.trim() && (
          <p className="text-theme-text-muted mt-1 text-[10px]">
            Internal key: <code className="bg-theme-surface-hover rounded-sm px-1 py-0.5">{newPositionValue}</code>
            {allPositionOptions.some((p) => p.value === newPositionValue) && (
              <span className="ml-1 text-red-500">— already exists</span>
            )}
          </p>
        )}
      </div>
    </div>
  );
};

export default PositionNamesCard;
