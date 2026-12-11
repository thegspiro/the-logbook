/**
 * Seat Trainers Card
 *
 * Which qualification is each seat's "trainer card" (owner decision,
 * 2026-12-11). While a shift has a training seat beside a seat, the server
 * lets only holders of that seat's trainer card sign up for the real seat, and
 * reports on the shift whether one is aboard. This card only records the
 * department's choice in `trainerQualifications`; the rule itself is the
 * server's.
 */

import React, { useEffect, useId, useState } from 'react';
import { COURSE_QUALIFICATIONS, POSITION_LABELS } from '../../../constants/enums';
import { qualificationCatalogueService } from '../../../services/api';
import type { PositionOption, ShiftSettings } from '../types/shiftSettings';
import { BUILTIN_POSITIONS } from '../types/shiftSettings';
import { BUILTIN_POSITION_OPTIONS } from './shiftTemplateTypes';

interface SeatTrainersCardProps {
  settings: ShiftSettings;
  onSettingsChange: (updater: (prev: ShiftSettings) => ShiftSettings) => void;
}

type CatalogueState = 'loading' | 'loaded' | 'failed';

/**
 * The seats the card lists: the built-in seats a shift can always be given
 * and any others the department has enabled, then its own.
 *
 * A built-in seat that is not enabled but still has a card stored is listed
 * too. The rule is in force for it either way, and a rule nobody can see is
 * one nobody can take off.
 */
const seatsOf = (settings: ShiftSettings): PositionOption[] => {
  const cards = settings.trainerQualifications;
  // Captain and Lieutenant are built-in seats the Position Names card has no
  // tick box for, though both are enabled by default.
  const builtIn: PositionOption[] = [...BUILTIN_POSITIONS];
  for (const [value, label] of Object.entries(POSITION_LABELS)) {
    if (!builtIn.some((seat) => seat.value === value)) builtIn.push({ value, label });
  }
  // The seats a template or shift can always be given are listed whether or
  // not they are ticked in Position Names: that list has no reader yet, so an
  // unticked seat (Other is never ticked, having no box) is still staffed.
  const listed = builtIn.filter(
    (seat) =>
      BUILTIN_POSITION_OPTIONS.some((offered) => offered.value === seat.value) ||
      settings.enabledPositions.includes(seat.value) ||
      Boolean(cards[seat.value])
  );
  for (const custom of settings.customPositions) {
    if (builtIn.some((seat) => seat.value === custom.value)) continue;
    if (listed.some((seat) => seat.value === custom.value)) continue;
    listed.push({ value: custom.value, label: custom.label });
  }
  return listed;
};

export const SeatTrainersCard: React.FC<SeatTrainersCardProps> = ({ settings, onSettingsChange }) => {
  const idPrefix = useId();
  const helpId = useId();
  const [departmentQualifications, setDepartmentQualifications] = useState<PositionOption[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueState>('loading');

  useEffect(() => {
    let cancelled = false;
    qualificationCatalogueService
      .get()
      .then((result) => {
        if (cancelled) return;
        setDepartmentQualifications(result.department.map((q) => ({ value: q.code, label: q.label })));
        setCatalogue('loaded');
      })
      .catch(() => {
        if (!cancelled) setCatalogue('failed');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const chooseCard = (seat: string, code: string) => {
    onSettingsChange((prev) => {
      const cards = { ...prev.trainerQualifications };
      if (code) cards[seat] = code;
      else delete cards[seat];
      return { ...prev, trainerQualifications: cards };
    });
  };

  const seats = seatsOf(settings);

  return (
    <div className="card-secondary p-4 sm:p-5">
      <h3 className="text-theme-text-primary mb-1 text-base font-semibold">Seat trainers</h3>
      <p id={helpId} className="text-theme-text-muted mb-4 text-xs">
        Choose the qualification that makes a member a designated trainer for each seat. While a shift has a training
        seat for a seat, only members holding that seat&rsquo;s trainer card can sign up for the real seat, and the
        shift shows &ldquo;trainer needed&rdquo; until one does. The trainer must also be qualified for the seat. A seat
        with no trainer card has no such rule.
      </p>

      {catalogue === 'failed' && (
        <p className="text-theme-text-muted mb-3 text-xs" role="status">
          This department&rsquo;s own qualifications could not be loaded, so only the built-in ones are offered. A card
          already chosen is kept.
        </p>
      )}

      <ul className="space-y-3">
        {seats.map((seat) => {
          const selectId = `${idPrefix}-${seat.value}`;
          const stored = settings.trainerQualifications[seat.value] || '';
          const storedIsListed =
            !stored || [...COURSE_QUALIFICATIONS, ...departmentQualifications].some((q) => q.value === stored);
          return (
            <li key={seat.value} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label htmlFor={selectId} className="text-theme-text-primary w-48 max-w-full text-sm font-medium">
                {seat.label} trainer card
              </label>
              <select
                id={selectId}
                className="form-input min-w-0 flex-1 basis-56 text-sm"
                aria-describedby={helpId}
                value={stored}
                onChange={(e) => chooseCard(seat.value, e.target.value)}
              >
                <option value="">No trainer card</option>
                <optgroup label="Built-in">
                  {COURSE_QUALIFICATIONS.map((q) => (
                    <option key={q.value} value={q.value}>
                      {q.label}
                    </option>
                  ))}
                </optgroup>
                {/* A stored code neither list names keeps an option of its
                    own: without one the select would show "No trainer card"
                    and the next save would take the rule off the seat. It is
                    called "no longer defined" only once the department's list
                    has actually been read. */}
                {!storedIsListed && (
                  <option value={stored}>{catalogue === 'loaded' ? `${stored} (no longer defined)` : stored}</option>
                )}
                {departmentQualifications.length > 0 && (
                  <optgroup label="This department’s own">
                    {departmentQualifications.map((q) => (
                      <option key={q.value} value={q.value}>
                        {q.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default SeatTrainersCard;
