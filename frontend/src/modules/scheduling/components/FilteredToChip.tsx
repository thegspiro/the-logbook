import React from 'react';
import { Filter, X } from 'lucide-react';
import { describeStaffingTileFilter, type StaffingTileFilter } from '../utils/staffingTileFilter';

interface FilteredToChipProps {
  filter: StaffingTileFilter;
  onClear: () => void;
}

/**
 * Says a list was narrowed by the dashboard tile that opened it. The filter
 * lives in the link, so without this a short list reads as the whole schedule.
 */
export const FilteredToChip: React.FC<FilteredToChipProps> = ({ filter, onClear }) => (
  <div
    className="border-theme-surface-border bg-theme-surface inline-flex max-w-full items-center gap-2 rounded-full border py-1 pr-1 pl-3 text-sm"
    role="group"
    aria-label="Dashboard filter"
  >
    <Filter className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
    <span className="text-theme-text-primary min-w-0 break-words">
      Filtered to {describeStaffingTileFilter(filter)}
    </span>
    <button
      type="button"
      onClick={onClear}
      aria-label="Clear filter"
      className="text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary touch:min-h-11 inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full px-3 font-medium"
    >
      <X className="h-4 w-4" aria-hidden="true" />
      Clear
    </button>
  </div>
);
