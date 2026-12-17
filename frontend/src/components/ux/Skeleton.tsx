/**
 * Skeleton Loading Component (#4)
 *
 * Content placeholder screens that reduce perceived load time
 * and prevent layout shift during data fetching.
 */

import React from 'react';

interface SkeletonProps {
  className?: string;
  width?: string;
  height?: string;
  rounded?: 'none' | 'sm' | 'md' | 'lg' | 'full';
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = '', width, height, rounded = 'md' }) => {
  const roundedClasses = {
    none: '',
    sm: 'rounded-xs',
    md: 'rounded-md',
    lg: 'rounded-lg',
    full: 'rounded-full',
  };

  return (
    <div
      className={`shimmer-skeleton ${roundedClasses[rounded]} ${className}`}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
};

/**
 * A placeholder for a value inside a line of text — a figure under a stat
 * label, an event name in a subtitle. A `<span>`, so it is valid inside a
 * heading or a paragraph, and it sits on the line the real text will occupy:
 * the parent's font size sets the line height, so the box is the same height
 * loaded or not and nothing below it moves when the value arrives.
 */
export const SkeletonText: React.FC<{ className?: string }> = ({ className = 'w-16' }) => (
  <span className={`shimmer-skeleton inline-block h-[0.8em] rounded align-middle ${className}`} aria-hidden="true" />
);

/** Skeleton row for table loading states */
export const SkeletonRow: React.FC<{ columns?: number }> = ({ columns = 5 }) => (
  <div className="flex items-center gap-4 p-4">
    {Array.from({ length: columns }).map((_, i) => (
      <Skeleton key={i} className="h-4 flex-1" />
    ))}
  </div>
);

/** Skeleton card for grid loading states */
export const SkeletonCard: React.FC = () => (
  <div className="card animate-fade-in space-y-3 p-5">
    <Skeleton className="h-5 w-3/4" />
    <Skeleton className="h-3 w-1/2" />
    <div className="flex gap-2 pt-2">
      <Skeleton className="h-6 w-16" rounded="full" />
      <Skeleton className="h-6 w-20" rounded="full" />
    </div>
    <div className="space-y-2 pt-2">
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-2/3" />
    </div>
  </div>
);

/** Skeleton for list page loading (stat cards + table rows) */
export const SkeletonPage: React.FC<{ rows?: number; showStats?: boolean }> = ({ rows = 5, showStats = true }) => (
  <div className="space-y-6" aria-label="Loading content" role="status" aria-live="polite" data-loading-indicator="">
    <span className="sr-only">Loading...</span>
    {showStats && (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card space-y-2 p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-8 w-14" />
          </div>
        ))}
      </div>
    )}
    <div className="card overflow-hidden">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="border-theme-surface-border border-b last:border-b-0">
          <SkeletonRow />
        </div>
      ))}
    </div>
  </div>
);

/** Skeleton for event card grid */
export const SkeletonCardGrid: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="card-grid gap-4" role="status" aria-live="polite" data-loading-indicator="">
    <span className="sr-only">Loading...</span>
    {Array.from({ length: count }).map((_, i) => (
      <SkeletonCard key={i} />
    ))}
  </div>
);
