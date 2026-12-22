/**
 * A number box for the template builder that keeps what is typed.
 *
 * The builder's numbers are stored as numbers, so a controlled box bound
 * straight to one cannot be empty: clearing it to type a new value put a 0
 * (or the old value) back under the cursor, and the digits typed next were
 * appended to it. This holds the text while it is edited, hands on only a
 * value that parses, and shows the stored value again when the box is left
 * empty or holding something that is not a number.
 */
import React, { useEffect, useRef, useState } from 'react';

type NativeProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'>;

interface DraftNumberInputProps extends NativeProps {
  value: number;
  onCommit: (value: number) => void;
  /** Turns a typed number into the one stored, such as a clamp to the allowed range. */
  normalize?: (value: number) => number;
}

export const DraftNumberInput: React.FC<DraftNumberInputProps> = ({
  value,
  onCommit,
  normalize = (n) => n,
  onBlur,
  ...rest
}) => {
  const [text, setText] = useState(String(value));

  const normalizeRef = useRef(normalize);
  normalizeRef.current = normalize;

  // A change from elsewhere (a reload) replaces the text; the value this box
  // just committed does not, so "4." stays while "4.5" is typed. What was
  // committed is the typed number after normalize, so the text is compared
  // through it: a box that rounds must keep "12.6" while "12.67" is typed, or
  // the next digit lands on the rounded 13 and reads 137.
  useEffect(() => {
    setText((current) =>
      current.trim() !== '' && normalizeRef.current(Number(current)) === value ? current : String(value)
    );
  }, [value]);

  return (
    <input
      {...rest}
      type="number"
      value={text}
      onChange={(e) => {
        const typed = e.target.value;
        setText(typed);
        const parsed = Number(typed);
        if (typed.trim() !== '' && Number.isFinite(parsed)) onCommit(normalize(parsed));
      }}
      onBlur={(e) => {
        setText(String(value));
        onBlur?.(e);
      }}
    />
  );
};
