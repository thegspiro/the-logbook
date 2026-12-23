/**
 * The member roster's Time in seat filter, for officers holding
 * scheduling.report (owner decisions, 2026-11-26): choose a seat and a period
 * and the roster narrows to the members with credited time in it. The
 * figures come from /scheduling/seat-hours, the same numbers Reports, Hours by
 * Position shows. Everyone else never sees this, and nothing about another
 * member's hours reaches them.
 */

import React, { useEffect, useId, useState } from 'react';
import { POSITION_LABELS } from '../../constants/enums';
import { getPositionOptions } from '../../modules/scheduling/components/shiftTemplateTypes';
import { ensureShiftSettingsLoaded } from '../../modules/scheduling/services/shiftSettingsApi';
import { SEAT_PERIOD_LABELS, SeatPeriod } from './rosterSeatPeriod';

interface Props {
  position: string;
  period: SeatPeriod;
  onChange: (next: { position: string; period: SeatPeriod }) => void;
}

/**
 * Every seat a member can have time in: the ones a template offers, plus
 * Captain and Lieutenant, which crews made before the seat list was settled
 * hold and which the seat-hours figures count.
 */
const seatChoices = () => {
  const offered = getPositionOptions();
  return [
    ...offered,
    ...['captain', 'lieutenant']
      .filter((seat) => !offered.some((option) => option.value === seat))
      .map((seat) => ({ value: seat, label: POSITION_LABELS[seat] ?? seat })),
  ];
};

export const RosterSeatFilter: React.FC<Props> = ({ position, period, onChange }) => {
  const id = useId();
  const [seats, setSeats] = useState(seatChoices);
  // The department's own seats arrive with its settings, which nothing else on
  // the roster loads.
  useEffect(() => {
    let mounted = true;
    void ensureShiftSettingsLoaded().then(() => {
      if (mounted) setSeats(seatChoices());
    });
    return () => {
      mounted = false;
    };
  }, []);
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={`${id}-seat`} className="sr-only">
        Time in seat
      </label>
      <select
        id={`${id}-seat`}
        className="form-input"
        value={position}
        onChange={(e) => onChange({ position: e.target.value, period })}
      >
        <option value="">Any time in seat</option>
        {seats.map((seat) => (
          <option key={seat.value} value={seat.value}>
            Time as {seat.label}
          </option>
        ))}
      </select>
      {position && (
        <>
          <label htmlFor={`${id}-period`} className="sr-only">
            Period
          </label>
          <select
            id={`${id}-period`}
            className="form-input"
            value={period}
            onChange={(e) =>
              onChange({
                position,
                period: (Object.values(SeatPeriod) as SeatPeriod[]).find((v) => v === e.target.value) ?? period,
              })
            }
          >
            {(Object.values(SeatPeriod) as SeatPeriod[]).map((value) => (
              <option key={value} value={value}>
                {SEAT_PERIOD_LABELS[value]}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
};

export default RosterSeatFilter;
