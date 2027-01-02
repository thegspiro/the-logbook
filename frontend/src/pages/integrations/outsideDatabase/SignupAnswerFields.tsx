/** What each answer on a sign-up means, when the other application keeps one. */

import React from 'react';
import type { OutsideTable, SignupAnswer, SignupsMapping } from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { ColumnSelect } from './ColumnSelect';
import { ANSWER_LABEL, SIGNUP_ANSWERS } from './signupsMapping';
import { useColumnValues } from './useColumnValues';

interface SignupAnswerFieldsProps {
  table: OutsideTable | undefined;
  mapping: SignupsMapping;
  onChange: (changes: Partial<SignupsMapping>) => void;
}

export const SignupAnswerFields: React.FC<SignupAnswerFieldsProps> = ({ table, mapping, onChange }) => {
  const { values, error } = useColumnValues(mapping.table, mapping.answer_column);

  const choose = (written: string, answer: string) => {
    const answers = { ...mapping.answers };
    if (answer) answers[written] = answer as SignupAnswer;
    else delete answers[written];
    onChange({ answers });
  };

  const listed = values?.values ?? [];
  const rows = [
    ...listed,
    ...Object.keys(mapping.answers)
      .filter((name) => !listed.some((entry) => entry.value === name))
      .map((value) => ({ value, rows: 0 })),
  ];

  return (
    <>
      <div className="sm:max-w-md">
        <ColumnSelect
          label="Answer"
          table={table}
          value={mapping.answer_column}
          none="None, signing up means going"
          onChange={(answer_column) => onChange({ answer_column, answers: {} })}
        />
      </div>
      {mapping.answer_column &&
        (error ? (
          <p className="alert-danger" role="alert">
            {error}
          </p>
        ) : !values ? (
          <p className="text-theme-text-secondary text-sm" role="status">
            Reading the answers
          </p>
        ) : (
          <div role="group" aria-label="What each answer means">
            <p className="text-theme-text-secondary text-sm">
              Say what each answer means. A sign-up with one left unanswered is not brought over until you answer.
            </p>
            <ul className="divide-theme-surface-border mt-2 divide-y">
              {rows.map(({ value, rows: count }) => (
                <li key={value} className="split-row gap-2 py-2 sm:items-center">
                  <span className="split-row-main text-sm">
                    <span className="text-theme-text-primary font-medium wrap-anywhere">{value || '(blank)'}</span>
                    <span className="text-theme-text-secondary"> · {countOf(count, 'sign-up')}</span>
                  </span>
                  <select
                    className="split-row-aside form-input sm:w-48"
                    aria-label={`What ${value || 'a blank answer'} means`}
                    value={mapping.answers[value] ?? ''}
                    onChange={(e) => choose(value, e.target.value)}
                  >
                    <option value="">Not answered</option>
                    {SIGNUP_ANSWERS.map((answer) => (
                      <option key={answer} value={answer}>
                        {ANSWER_LABEL[answer]}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </>
  );
};
