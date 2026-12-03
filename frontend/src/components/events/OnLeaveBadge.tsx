/**
 * "On leave" for a training session or business meeting the member is on
 * leave for (owner decision 2026-12-01). Shown where the screen would
 * otherwise ask whether they are going; the server decides it
 * (`user_on_leave`, backend event_leave), this only words it.
 */

import React from 'react';
import { CalendarOff } from 'lucide-react';

interface OnLeaveBadgeProps {
  className?: string;
}

export const OnLeaveBadge: React.FC<OnLeaveBadgeProps> = ({ className = '' }) => (
  <span
    className={`border-theme-surface-border bg-theme-surface-hover text-theme-text-secondary inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${className}`}
  >
    <CalendarOff className="h-3.5 w-3.5" aria-hidden="true" />
    On leave
  </span>
);

export default OnLeaveBadge;
