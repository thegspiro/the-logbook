import React from 'react';
import type { MemberProfileTab } from '../../pages/memberProfileTabs';

export interface ProfileFigure {
  label: string;
  value: string;
  note?: string | undefined;
  /** The note is a problem, not a detail. */
  warns?: boolean | undefined;
  /** The section that explains the figure, opened by pressing it. */
  tab: MemberProfileTab;
}

interface ProfileFiguresProps {
  figures: ProfileFigure[];
  onOpen: (tab: MemberProfileTab) => void;
}

/** The headline numbers on a member's overview, each a way into the section behind it. */
export const ProfileFigures: React.FC<ProfileFiguresProps> = ({ figures, onOpen }) =>
  figures.length === 0 ? null : (
    <div
      role="group"
      aria-label="At a glance"
      className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]"
    >
      {figures.map((figure) => (
        <button
          key={figure.label}
          type="button"
          onClick={() => onOpen(figure.tab)}
          className="card hover:bg-theme-surface-hover focus-visible:ring-theme-focus-ring flex min-w-0 flex-col items-start p-4 text-left focus:outline-hidden focus-visible:ring-2"
        >
          <span className="text-theme-text-secondary text-sm">{figure.label}</span>
          <span className="text-theme-text-primary mt-1 text-xl font-bold">{figure.value}</span>
          {figure.note && (
            <span
              className={
                figure.warns
                  ? 'badge bg-theme-alert-danger-bg text-theme-alert-danger-text border-theme-alert-danger-border mt-1 border'
                  : 'text-theme-text-secondary mt-1 text-sm'
              }
            >
              {figure.note}
            </span>
          )}
        </button>
      ))}
    </div>
  );

export default ProfileFigures;
