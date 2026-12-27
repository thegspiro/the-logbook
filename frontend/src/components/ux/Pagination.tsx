/**
 * Pagination Component (#11)
 *
 * Provides page numbers, page size selector, and total count display
 * for list views with large data sets. When the list shrinks below the page it
 * is on, it moves back to the last page by itself. A screen that hides it for a
 * single page must keep it while the page is past 1, or it cannot.
 */

import React, { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
  /** Names the page buttons for a screen reader; two on one screen need different names. */
  label?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage: requestedPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  className = '',
  label = 'Pagination',
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  // Drawn as the last page straight away; the list follows once it is told.
  const currentPage = Math.min(requestedPage, totalPages);
  const changePage = useRef(onPageChange);
  useEffect(() => {
    changePage.current = onPageChange;
  });
  // Not on an empty list: a page opened at ?page=3 has no total until it loads.
  const isPastTheEnd = totalItems > 0 && requestedPage > totalPages;
  useEffect(() => {
    if (isPastTheEnd) changePage.current(totalPages);
  }, [isPastTheEnd, totalPages]);

  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(currentPage * pageSize, totalItems);

  const pageSizeId = React.useId();

  const getPageNumbers = (): (number | 'ellipsis')[] => {
    const pages: (number | 'ellipsis')[] = [];
    const maxVisible = 5;

    if (totalPages <= maxVisible + 2) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push('ellipsis');

      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) pages.push(i);

      if (currentPage < totalPages - 2) pages.push('ellipsis');
      pages.push(totalPages);
    }
    return pages;
  };

  if (totalItems === 0) return null;

  return (
    <div className={`flex flex-col items-center justify-between gap-3 py-3 sm:flex-row sm:px-2 ${className}`}>
      {/* Info text */}
      <div className="text-theme-text-muted text-sm">
        Showing <span className="text-theme-text-secondary font-medium">{startItem}</span> &ndash;{' '}
        <span className="text-theme-text-secondary font-medium">{endItem}</span> of{' '}
        <span className="text-theme-text-secondary font-medium">{totalItems}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
        {/* Page size selector. One height for the whole bar with a mouse: the
            select, the arrows and the page numbers are all 40px, and all 44px
            on a phone or touch screen. The arrows used to keep an
            unconditional 44px beside 40px numbers and a 33px select. */}
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <label htmlFor={pageSizeId} className="text-theme-text-muted text-sm whitespace-nowrap">
              Per page:
            </label>
            <select
              id={pageSizeId}
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="form-input-sm md:pointer-fine:min-h-10"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Page buttons. The edge buttons use aria-disabled, not disabled: a
            disabled button drops focus to <body>, so pressing Next onto the
            last page used to throw a keyboard user out of the list. A phone
            has no room for First and Last beside the page numbers, which
            always include 1 and the last page, so it leaves those two out. */}
        <nav aria-label={label} className="flex flex-wrap items-center justify-center sm:gap-0.5">
          <button
            type="button"
            onClick={() => {
              if (currentPage === 1) return;
              onPageChange(1);
            }}
            aria-disabled={currentPage === 1}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] inline-flex min-h-10 min-w-10 items-center justify-center rounded-md transition-all duration-150 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-30 max-sm:hidden"
            aria-label="First page"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (currentPage === 1) return;
              onPageChange(currentPage - 1);
            }}
            aria-disabled={currentPage === 1}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] inline-flex min-h-10 min-w-10 items-center justify-center rounded-md transition-all duration-150 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-30"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          {getPageNumbers().map((page, idx) =>
            page === 'ellipsis' ? (
              <span key={`e${idx}`} className="text-theme-text-muted max-[375px]:hidden sm:px-1" aria-hidden="true">
                &hellip;
              </span>
            ) : (
              <button
                type="button"
                key={page}
                onClick={() => onPageChange(page)}
                className={`touch:h-11 touch:min-w-[44px] inline-flex h-10 min-w-[40px] items-center justify-center rounded-md text-sm font-medium transition-all duration-150 ${
                  page === currentPage
                    ? 'scale-105 bg-red-800 text-white shadow-sm'
                    : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover hover:shadow-sm active:scale-95'
                }`}
                aria-current={page === currentPage ? 'page' : undefined}
              >
                {page}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => {
              if (currentPage === totalPages) return;
              onPageChange(currentPage + 1);
            }}
            aria-disabled={currentPage === totalPages}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] inline-flex min-h-10 min-w-10 items-center justify-center rounded-md transition-all duration-150 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-30"
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (currentPage === totalPages) return;
              onPageChange(totalPages);
            }}
            aria-disabled={currentPage === totalPages}
            className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-[44px] touch:min-w-[44px] inline-flex min-h-10 min-w-10 items-center justify-center rounded-md transition-all duration-150 active:scale-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-30 max-sm:hidden"
            aria-label="Last page"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
        </nav>
      </div>
    </div>
  );
};
