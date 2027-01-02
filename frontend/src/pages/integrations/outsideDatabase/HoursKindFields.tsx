/**
 * What kind of hours each row is: one answer for the whole table, or one for
 * each activity its rows name.
 */

import React, { useState } from 'react';
import { FormField } from '../../../components/ux';
import {
  HOURS_KINDS,
  type HoursKind,
  type HoursMapping,
  type OutsideTable,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { ColumnSelect } from './ColumnSelect';
import { KIND_LABEL } from './hoursMapping';
import { useColumnValues } from './useColumnValues';

interface HoursKindFieldsProps {
  table: OutsideTable | undefined;
  mapping: HoursMapping;
  onChange: (changes: Partial<HoursMapping>) => void;
}

export const HoursKindFields: React.FC<HoursKindFieldsProps> = ({ table, mapping, onChange }) => {
  const [byActivity, setByActivity] = useState(mapping.fixed_kind === null);
  const { values, error } = useColumnValues(mapping.table, byActivity ? mapping.kind_column : null);

  const chooseKind = (activity: string, kind: string) => {
    const kinds = { ...mapping.kinds };
    if (kind) kinds[activity] = kind as HoursKind | 'ignore';
    else delete kinds[activity];
    onChange({ kinds });
  };

  // An activity answered for earlier stays listed when no row has it now.
  const listed = values?.values ?? [];
  const activities = [
    ...listed,
    ...Object.keys(mapping.kinds)
      .filter((name) => !listed.some((entry) => entry.value === name))
      .map((value) => ({ value, rows: 0 })),
  ];

  return (
    <div className="space-y-4">
      <FormField label="Are all rows the same kind of hours?">
        {(field) => (
          <select
            {...field}
            className="form-input sm:max-w-md"
            value={byActivity ? 'column' : (mapping.fixed_kind ?? '')}
            onChange={(e) => {
              const fixed = HOURS_KINDS.find((kind) => kind === e.target.value) ?? null;
              setByActivity(fixed === null);
              onChange({ fixed_kind: fixed, kind_column: null, kinds: {} });
            }}
          >
            <option value="column">No, a column says which</option>
            {HOURS_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                Yes, all are {KIND_LABEL[kind].toLowerCase()} hours
              </option>
            ))}
          </select>
        )}
      </FormField>

      {byActivity && (
        <div className="sm:max-w-md">
          <ColumnSelect
            label="Activity column"
            table={table}
            value={mapping.kind_column}
            required
            onChange={(kind_column) => onChange({ kind_column, kinds: {} })}
          />
        </div>
      )}

      {byActivity && mapping.kind_column && (
        <div role="group" aria-label="What each activity is">
          {error ? (
            <p className="alert-danger" role="alert">
              {error}
            </p>
          ) : !values ? (
            <p className="text-theme-text-secondary text-sm" role="status">
              Reading the activities
            </p>
          ) : (
            <>
              <p className="text-theme-text-secondary text-sm">
                {values.truncated
                  ? 'This column holds more than 100 different values, so it may not be the activity. The most used are listed.'
                  : 'Say what each activity is. One left unanswered is not brought over until you answer.'}
              </p>
              <ul className="divide-theme-surface-border mt-2 divide-y">
                {activities.map(({ value, rows }) => (
                  <li key={value} className="split-row gap-2 py-2 sm:items-center">
                    <span className="split-row-main text-sm">
                      <span className="text-theme-text-primary font-medium wrap-anywhere">{value || '(blank)'}</span>
                      <span className="text-theme-text-secondary"> · {countOf(rows, 'row')}</span>
                    </span>
                    <select
                      className="split-row-aside form-input sm:w-48"
                      aria-label={`What ${value || 'a blank activity'} is`}
                      value={mapping.kinds[value] ?? ''}
                      onChange={(e) => chooseKind(value, e.target.value)}
                    >
                      <option value="">Not answered</option>
                      {[...HOURS_KINDS, 'ignore' as const].map((kind) => (
                        <option key={kind} value={kind}>
                          {KIND_LABEL[kind]}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
};
