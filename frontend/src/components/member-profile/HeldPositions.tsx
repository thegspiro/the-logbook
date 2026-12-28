import React from 'react';

const CHIP = {
  Offices: 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-100',
  Committees: 'bg-teal-100 text-teal-900 dark:bg-teal-500/20 dark:text-teal-100',
};

interface HeldPositionsProps {
  label: keyof typeof CHIP;
  roles: readonly { id: string; name: string }[];
}

/** One kind of position a member holds now, named and listed on a single row. */
export const HeldPositions: React.FC<HeldPositionsProps> = ({ label, roles }) => {
  if (roles.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <dt className="text-theme-text-muted text-xs font-medium uppercase">{label}</dt>
      {roles.map((role) => (
        <dd key={role.id} className={`badge ${CHIP[label]}`}>
          {role.name}
        </dd>
      ))}
    </div>
  );
};
