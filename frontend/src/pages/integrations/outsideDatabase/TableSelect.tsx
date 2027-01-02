/** A choice of one of the other database's tables. */

import React from 'react';
import { FormField } from '../../../components/ux';
import type { OutsideTable } from '../../../modules/integrations/types/outsideDatabase';

interface TableSelectProps {
  label: string;
  tables: OutsideTable[];
  value: string;
  onChange: (table: string) => void;
  hint?: string | undefined;
  disabled?: boolean;
}

export const TableSelect: React.FC<TableSelectProps> = ({ label, tables, value, onChange, hint, disabled }) => (
  <FormField label={label} required hint={hint}>
    {(field) => (
      <select
        {...field}
        className="form-input"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose a table</option>
        {value && !tables.some((table) => table.name === value) && (
          <option value={value}>{value} (no longer there)</option>
        )}
        {tables.map((table) => (
          <option key={table.name} value={table.name}>
            {table.name}
          </option>
        ))}
      </select>
    )}
  </FormField>
);
