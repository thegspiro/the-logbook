import React from 'react';
import { CANNOT_ASSIGN_REASON } from '../utils/positions';
import type { SelectOption } from '../utils/storedOption';

interface RankOptionsProps {
  options: SelectOption[];
  /**
   * The rank the member already has. Saving it again gives them nothing new,
   * so it stays a choice for an officer who could not hand it out.
   */
  held?: string | null | undefined;
}

/**
 * The `<option>`s of a rank picker. A rank that carries access the officer does
 * not have is listed but not offered: the server refuses it with a security
 * alert, and leaving it out would read as a rank missing from the ladder.
 */
export const RankOptions: React.FC<RankOptionsProps> = ({ options, held }) => (
  <>
    {options.map(({ value, label, disabled }) => {
      const refused = disabled === true && value !== held;
      return (
        <option key={value} value={value} disabled={refused}>
          {refused ? `${label} (${CANNOT_ASSIGN_REASON})` : label}
        </option>
      );
    })}
  </>
);
