/** Who a row is about: on the row itself, or in a table it points to. */

import React from 'react';
import type { MemberColumns, OutsideTable } from '../../../modules/integrations/types/outsideDatabase';
import { ColumnSelect } from './ColumnSelect';
import { TableSelect } from './TableSelect';
import { NO_MEMBER_COLUMNS } from './memberColumns';

interface MemberFieldsProps {
  tables: OutsideTable[];
  table: OutsideTable | undefined;
  value: MemberColumns;
  onChange: (changes: Partial<MemberColumns>) => void;
}

const TWO_COLUMNS = 'grid gap-4 sm:grid-cols-2';

export const MemberFields: React.FC<MemberFieldsProps> = ({ tables, table, value, onChange }) => {
  const memberTable = value.member_table ? tables.find((t) => t.name === value.member_table) : table;
  return (
    <>
      <div className={TWO_COLUMNS}>
        <ColumnSelect
          label="Column that points to a member"
          table={table}
          value={value.link_column}
          none="None, the member is named on each row"
          onChange={(link_column) => onChange(link_column ? { link_column } : NO_MEMBER_COLUMNS)}
        />
        {value.link_column && (
          <>
            <TableSelect
              label="Table that lists the members"
              tables={tables}
              value={value.member_table ?? ''}
              onChange={(name) =>
                onChange({ ...NO_MEMBER_COLUMNS, link_column: value.link_column, member_table: name || null })
              }
            />
            <ColumnSelect
              label="Column it matches there"
              table={memberTable}
              value={value.member_key}
              required
              onChange={(member_key) => onChange({ member_key })}
            />
          </>
        )}
      </div>
      <p className="text-theme-text-secondary text-sm">
        Members are matched by membership number first, then email, then name. Choose every one that is there.
      </p>
      <div className={TWO_COLUMNS}>
        <ColumnSelect
          label="Membership number"
          table={memberTable}
          value={value.membership_number}
          onChange={(membership_number) => onChange({ membership_number })}
        />
        <ColumnSelect label="Email" table={memberTable} value={value.email} onChange={(email) => onChange({ email })} />
        <ColumnSelect
          label="First name"
          table={memberTable}
          value={value.first_name}
          onChange={(first_name) => onChange({ first_name })}
        />
        <ColumnSelect
          label="Last name"
          table={memberTable}
          value={value.last_name}
          onChange={(last_name) => onChange({ last_name })}
        />
        <ColumnSelect
          label="Full name"
          table={memberTable}
          value={value.member_name}
          hint="Only if first and last name share one column."
          onChange={(member_name) => onChange({ member_name })}
        />
      </div>
    </>
  );
};
