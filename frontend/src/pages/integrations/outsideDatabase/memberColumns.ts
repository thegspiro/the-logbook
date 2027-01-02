/** The columns that say who a row is about, shared by every kind of record. */

import type { MemberColumns } from '../../../modules/integrations/types/outsideDatabase';

export const MEMBER_COLUMNS = ['membership_number', 'first_name', 'last_name', 'member_name', 'email'] as const;

export const NO_MEMBER_COLUMNS: MemberColumns = {
  link_column: null,
  member_table: null,
  member_key: null,
  membership_number: null,
  member_name: null,
  first_name: null,
  last_name: null,
  email: null,
};

export const missingMember = (columns: MemberColumns): string | null => {
  if (columns.link_column && !(columns.member_table && columns.member_key)) {
    return 'Choose the table that lists the members, and the column it matches there.';
  }
  if (
    !columns.membership_number &&
    !columns.member_name &&
    !columns.email &&
    !(columns.first_name && columns.last_name)
  ) {
    return 'Choose a membership number, an email or a name to recognize members by.';
  }
  return null;
};
