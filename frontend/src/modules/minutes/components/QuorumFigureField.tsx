/**
 * The number beside a quorum rule: a percentage of current members, or a
 * number of them. Shared by the department's setting and one meeting's own.
 */

import React from 'react';
import { FormField } from '../../../components/ux/FormField';
import type { QuorumRuleType } from '../types/minutes';
import { membersNeeded, quorumFigureProblem } from '../utils/quorumRule';

interface QuorumFigureFieldProps {
  type: QuorumRuleType;
  value: string;
  onChange: (value: string) => void;
  /** Current members, for what a percentage comes to today; null leaves it out. */
  membership: number | null;
  disabled?: boolean;
}

export const QuorumFigureField: React.FC<QuorumFigureFieldProps> = ({
  type,
  value,
  onChange,
  membership,
  disabled = false,
}) => {
  const problem = quorumFigureProblem(type, value);
  const today =
    problem === null && membership
      ? ` With ${membership} current ${membership === 1 ? 'member' : 'members'} today, ${membersNeeded(Number(value), membership)} must attend.`
      : '';

  return (
    <FormField
      label={type === 'percentage' ? 'Percentage of current members' : 'Members who must attend'}
      required
      error={value.trim() ? problem : null}
      hint={
        type === 'percentage'
          ? `50 is met by exactly half. For a majority, enter 50.01.${today}`
          : 'Quorum is met at this number or more, however many members the department has.'
      }
    >
      {(field) => (
        <input
          {...field}
          type="text"
          inputMode={type === 'percentage' ? 'decimal' : 'numeric'}
          autoComplete="off"
          className="form-input max-w-40"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </FormField>
  );
};
