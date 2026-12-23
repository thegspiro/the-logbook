/**
 * A number box that keeps what is being typed.
 *
 * Reading a cleared box straight back as a default put "12" there the moment it
 * was emptied, so clearing it to type 8 gave 128. The text stays as typed; each
 * usable number is reported as it appears, and leaving the box on anything else
 * puts the last usable number back.
 */

import React, { useState } from 'react';

interface DraftNumberInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'onBlur' | 'min' | 'max'
> {
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  /** Whole numbers only. */
  whole?: boolean;
}

export const DraftNumberInput: React.FC<DraftNumberInputProps> = ({
  value,
  onValueChange,
  min,
  max,
  whole = false,
  ...input
}) => {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      {...input}
      type="number"
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(e) => {
        const typed = e.target.value;
        setDraft(typed);
        const next = Number(typed);
        if (typed.trim() !== '' && next >= min && next <= max && (!whole || Number.isInteger(next))) {
          onValueChange(next);
        }
      }}
      onBlur={() => setDraft(null)}
    />
  );
};
