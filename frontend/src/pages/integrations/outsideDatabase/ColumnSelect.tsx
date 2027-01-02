/** A choice of one of a table's columns. */

import React from 'react';
import { FormField } from '../../../components/ux';
import type { OutsideTable } from '../../../modules/integrations/types/outsideDatabase';

interface ColumnSelectProps {
  label: string;
  table: OutsideTable | undefined;
  value: string | null;
  onChange: (column: string | null) => void;
  hint?: string;
  required?: boolean;
  disabled?: boolean;
  /** What choosing nothing means. */
  none?: string;
}

export const ColumnSelect: React.FC<ColumnSelectProps> = ({
  label,
  table,
  value,
  onChange,
  hint,
  required,
  disabled,
  none = 'None',
}) => {
  const columns = (table?.columns ?? []).filter((column) => column.readable);
  return (
    <FormField label={label} hint={hint} required={required}>
      {(field) => (
        <select
          {...field}
          className="form-input"
          value={value ?? ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">{required ? 'Choose a column' : none}</option>
          {value && !columns.some((column) => column.name === value) && (
            <option value={value}>{value} (no longer there)</option>
          )}
          {columns.map((column) => (
            <option key={column.name} value={column.name}>
              {column.name}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
};
