import React, { useRef, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { WorkAreaId } from '../../services/communicationsServices';
import { WORK_AREAS } from './workAreas';

/**
 * One thing the signed-in member has to do. The panel renders rows in the
 * order it is given them — the caller decides what outranks what.
 */
export interface NeedsYouItem {
  id: string;
  icon: LucideIcon;
  title: string;
  detail?: string | undefined;
  actionLabel: string;
  onAction: () => void;
  /** Colors the row's icon, as that part of the page is colored elsewhere. */
  area: WorkAreaId;
  /** Already past due, so the edge is red rather than amber. */
  urgent?: boolean | undefined;
  busy?: boolean | undefined;
}

interface DashboardNeedsYouProps {
  items: NeedsYouItem[];
}

/**
 * Rows a phone shows before collapsing the rest onto one tap-through line.
 * A 44px action button per row is most of a small screen: at three rows the
 * three quick actions below the week fall past the fold, which is the reach
 * a member has at 2am. Every row is still one tap away.
 */
const MOBILE_ROWS_SHOWN = 2;

/**
 * The dashboard's single call-to-action panel.
 *
 * Everything the member is on the hook for — an expiring certification, a
 * message awaiting acknowledgement, an overdue action item — is collected here
 * instead of being restated by each feature's own banner. It disappears
 * entirely when the list is empty, so a quiet week costs no vertical space.
 */
const DashboardNeedsYou: React.FC<DashboardNeedsYouProps> = ({ items }) => {
  // Collapsing is a phone concern only, and which rows are on screen is decided
  // by CSS rather than a measured viewport — the rows exist in the markup at
  // every width, so a resize can never leave the panel showing a summary line
  // for rows that are already visible beside it.
  const [showAllOnMobile, setShowAllOnMobile] = useState(false);
  const collapsedOnMobile = !showAllOnMobile && items.length > MOBILE_ROWS_SHOWN;
  const hiddenOnMobile = collapsedOnMobile ? items.slice(MOBILE_ROWS_SHOWN) : [];
  const firstHidden = hiddenOnMobile[0];

  // The summary line unmounts the moment it is activated. Without moving focus
  // onto the first row it reveals, focus drops to the document body and the
  // action the member just asked for is a whole page away again.
  const firstCollapsedRowRef = useRef<HTMLLIElement>(null);
  const revealAllOnMobile = () => {
    setShowAllOnMobile(true);
    window.requestAnimationFrame(() => firstCollapsedRowRef.current?.focus());
  };

  if (items.length === 0) return null;

  return (
    <section aria-labelledby="needs-you-heading" className="card overflow-hidden">
      <div className="border-theme-surface-border flex items-center gap-2.5 border-b px-4 py-3 sm:px-5">
        <h2 id="needs-you-heading" className="text-theme-text-primary text-base font-bold">
          Needs you
        </h2>
        <span
          className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-100 px-1.5 text-[13px] font-bold text-amber-950 tabular-nums dark:bg-amber-900 dark:text-amber-100"
          aria-label={`${items.length} item${items.length === 1 ? '' : 's'} need your attention`}
        >
          {items.length}
        </span>
      </div>

      <ul>
        {items.map((item, index) => (
          <li
            key={item.id}
            ref={index === MOBILE_ROWS_SHOWN ? firstCollapsedRowRef : undefined}
            tabIndex={index === MOBILE_ROWS_SHOWN ? -1 : undefined}
            className={`border-theme-surface-hover focus:ring-theme-focus-ring flex-wrap items-center gap-x-3 gap-y-2 border-t border-l-4 px-3 py-3 first:border-t-0 focus:ring-2 focus:outline-hidden focus:ring-inset sm:flex-nowrap sm:gap-4 sm:px-4 ${
              item.urgent ? 'border-l-theme-alert-danger-icon' : 'border-l-theme-alert-warning-icon'
            } ${collapsedOnMobile && index >= MOBILE_ROWS_SHOWN ? 'hidden sm:flex' : 'flex'}`}
          >
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${WORK_AREAS[item.area].tint}`}
            >
              <item.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            {/* The button wraps beneath the text on a phone, as in Your work. */}
            <div className="min-w-0 grow basis-[calc(100%-4rem)] sm:basis-0">
              <p className="text-theme-text-primary text-[15px] leading-snug font-semibold sm:text-base">
                {item.title}
              </p>
              {item.detail && <p className="text-theme-text-muted mt-0.5 text-xs sm:text-sm">{item.detail}</p>}
            </div>
            <button
              type="button"
              onClick={item.onAction}
              disabled={item.busy}
              className="btn-secondary btn-auto ml-13 inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 text-sm font-semibold whitespace-nowrap disabled:pointer-events-none disabled:opacity-60 sm:ml-0"
            >
              {item.busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {item.actionLabel}
            </button>
          </li>
        ))}

        {firstHidden && (
          <li className="border-theme-surface-hover bg-theme-surface-secondary border-t sm:hidden">
            <button
              type="button"
              onClick={revealAllOnMobile}
              className="focus:ring-theme-focus-ring flex min-h-[44px] w-full items-center gap-2 px-4 text-left focus:ring-2 focus:outline-hidden focus:ring-inset"
            >
              <span className="text-theme-text-secondary min-w-0 flex-1 truncate text-[13px]">
                {firstHidden.title}
                {hiddenOnMobile.length > 1 && `, and ${hiddenOnMobile.length - 1} more`}
              </span>
              <span className="text-theme-accent-red inline-flex shrink-0 items-center gap-0.5 text-[13px] font-semibold">
                Show all
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
};

export default DashboardNeedsYou;
