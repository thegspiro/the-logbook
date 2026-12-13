/**
 * The Target Position select, shared by the program wizard and the program
 * edit dialog so both offer the same positions.
 */

import React from 'react';
import { TARGET_POSITIONS, useDepartmentSeats } from './targetPositions';

interface TargetPositionSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
}

export const TargetPositionSelect: React.FC<TargetPositionSelectProps> = ({ id, value, onChange }) => {
  const departmentSeats = useDepartmentSeats();
  const isListed =
    !value ||
    TARGET_POSITIONS.some((position) => position.value === value) ||
    departmentSeats.some((seat) => seat.value === value);

  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="form-input">
      <option value="">All Positions</option>
      {TARGET_POSITIONS.map((position) => (
        <option key={position.value} value={position.value}>
          {position.label}
        </option>
      ))}
      {/* A saved value neither list names — typed before this was a select, or
          a seat the department has since removed — keeps an option of its
          own. Without one the select would show "All Positions" and the next
          save would clear it. */}
      {!isListed && <option value={value}>{value}</option>}
      {departmentSeats.length > 0 && (
        <optgroup label="This department’s own seats">
          {departmentSeats.map((seat) => (
            <option key={seat.value} value={seat.value}>
              {seat.label}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
};

export default TargetPositionSelect;
