import { useRef, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { dashboardService } from '../../services/api';
import type { DashboardWork as Work, WorkAreaId, WorkAreaPreference } from '../../services/communicationsServices';
import { joinClauses } from '../../utils/readiness';
import type Customizer from './DashboardWorkCustomizer';
import { WORK_AREAS } from './workAreas';

/** Rows shown before the rest fold into one chip per area. */
const ROWS_SHOWN = 4;
/** More positions than this make a heading nobody reads. */
const TITLES_SHOWN = 3;
/** Figures that stand in for a card which opened a page, and that page. */
const FIGURE_LINKS: Record<string, string> = {
  compliance_rate: '/training/admin?page=dashboard&tab=overview',
};

interface DashboardWorkProps {
  work: Work;
  /** Read the section again after the member's choice changed, or to retry. */
  onReload: () => Promise<unknown>;
  busy: boolean;
}

/**
 * What is waiting on the member because of the positions they hold.
 *
 * Every number here is something to act on or progress against a target (owner
 * rule, 2026-12-26). The server decides which areas they have and in what order
 * the rows come; this only draws them.
 */
export default function DashboardWork({ work, onReload, busy }: DashboardWorkProps) {
  // The panel itself, while it is open. Fetched on the click: the Dashboard is
  // in the first load, which has a size budget, and most visits never open it.
  const [Panel, setPanel] = useState<typeof Customizer | null>(null);
  const customizing = Panel !== null;
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<WorkAreaId>>(new Set());
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const customizeButton = useRef<HTMLButtonElement>(null);

  if (work.areas.length === 0) return null;

  const urgent = work.items.filter((item) => item.severity === 'critical').length;
  const shown = work.items.filter((item, index) => index < ROWS_SHOWN || opened.has(item.area));
  const waiting = new Map<WorkAreaId, number>();
  for (const item of work.items) {
    if (!shown.includes(item)) waiting.set(item.area, (waiting.get(item.area) ?? 0) + 1);
  }
  const allHidden = work.areas.every((area) => !area.visible);

  // The chip unmounts as its rows appear, so focus moves to the first of them
  // rather than falling to the document body.
  const reveal = (area: WorkAreaId) => {
    const first = work.items.find((item) => item.area === area && !shown.includes(item));
    setOpened((current) => new Set(current).add(area));
    window.requestAnimationFrame(() => {
      if (first) rowRefs.current.get(first.key)?.focus();
    });
  };

  const openCustomizer = async () => {
    try {
      const { default: Loaded } = await import('./DashboardWorkCustomizer');
      setPanel(() => Loaded);
    } catch {
      toast.error('Could not open your choices. Check your connection and try again.');
    }
  };

  const closeCustomizer = () => {
    setPanel(null);
    window.requestAnimationFrame(() => customizeButton.current?.focus());
  };

  const change = async (write: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try {
      await write();
    } catch {
      toast.error('Could not save your choice.');
      return;
    } finally {
      setSaving(false);
    }
    toast.success(done);
    closeCustomizer();
    await onReload();
  };

  return (
    <section className="card overflow-hidden" aria-labelledby="your-work-heading">
      <div className="border-theme-surface-border flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5 sm:px-5">
        <h2 id="your-work-heading" className="text-theme-text-primary min-w-0 text-base font-bold">
          {work.titles.length === 0 || work.titles.length > TITLES_SHOWN
            ? 'Your department work'
            : `Your work as ${joinClauses(work.titles)}`}
        </h2>
        {urgent > 0 && (
          <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[13px] font-bold text-red-900 dark:bg-red-950 dark:text-red-100">
            {urgent} urgent
          </span>
        )}
        <button
          ref={customizeButton}
          type="button"
          aria-expanded={customizing}
          aria-controls={customizing ? 'work-customizer' : undefined}
          onClick={() => (customizing ? closeCustomizer() : void openCustomizer())}
          className="text-theme-text-secondary hover:text-theme-text-primary ml-auto inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Choose areas
        </button>
      </div>

      {Panel && (
        <Panel
          areas={work.areas}
          personal={work.personal}
          isSaving={saving}
          onSave={(areas: WorkAreaPreference[]) =>
            void change(() => dashboardService.saveWorkLayout({ areas }), 'Your choice was saved')
          }
          onReset={() => void change(() => dashboardService.resetWorkLayout(), 'Back to the order for your positions')}
          onClose={closeCustomizer}
        />
      )}

      {work.unavailable.length > 0 && (
        <div role="alert" className="text-theme-text-primary flex items-center gap-3 px-4 py-2 text-sm sm:px-5">
          <span className="min-w-0 flex-1">
            Could not check {joinClauses(work.unavailable.map((area) => WORK_AREAS[area].label.toLowerCase()))}.
          </span>
          <button
            type="button"
            className="btn-secondary mobile-touch-target shrink-0 px-3 py-1 text-xs font-semibold"
            disabled={busy}
            aria-label="Retry your work"
            onClick={() => void onReload()}
          >
            {busy ? 'Retrying' : 'Retry'}
          </button>
        </div>
      )}

      {shown.length > 0 ? (
        <ul>
          {shown.map((item) => {
            const { label, icon: Icon, tint } = WORK_AREAS[item.area];
            const critical = item.severity === 'critical';
            return (
              <li
                key={item.key}
                ref={(node) => {
                  if (node) rowRefs.current.set(item.key, node);
                  else rowRefs.current.delete(item.key);
                }}
                tabIndex={-1}
                className={`border-theme-surface-hover focus:ring-theme-focus-ring flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-l-4 px-3 py-3 first:border-t-0 focus:ring-2 focus:outline-hidden focus:ring-inset sm:flex-nowrap sm:gap-x-4 sm:px-4 ${
                  critical ? 'border-l-theme-alert-danger-icon' : 'border-l-theme-alert-warning-icon'
                }`}
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${tint}`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span className="sr-only">{label}: </span>
                </span>
                {/* On a phone the text takes the rest of the first line, so the
                    button wraps beneath it instead of squeezing it. */}
                <span className="min-w-0 grow basis-[calc(100%-4rem)] sm:basis-0">
                  <span className="text-theme-text-primary block text-[15px] font-semibold break-words">
                    {item.title}
                  </span>
                  {(critical || item.detail) && (
                    <span className="text-theme-text-secondary mt-0.5 block text-sm">
                      {critical && (
                        <span className="mr-1.5 rounded-sm bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-900 dark:bg-red-950 dark:text-red-100">
                          Urgent
                        </span>
                      )}
                      {item.detail}
                    </span>
                  )}
                </span>
                <Link
                  to={item.href}
                  className="btn-secondary btn-auto ml-13 inline-flex min-h-11 shrink-0 items-center text-sm font-semibold sm:ml-0"
                  aria-label={`${item.action_label}: ${item.title}`}
                >
                  {item.action_label}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : allHidden ? (
        <p className="text-theme-text-secondary px-4 py-4 text-sm sm:px-5">
          Every area is hidden. Use Choose areas to show some.
        </p>
      ) : (
        work.unavailable.length === 0 && (
          <p className="text-theme-text-secondary flex items-center gap-2 px-4 py-4 text-sm sm:px-5">
            <CheckCircle2 className="text-theme-alert-success-icon h-5 w-5 shrink-0" aria-hidden="true" />
            Nothing is waiting on you.
          </p>
        )
      )}

      {waiting.size > 0 && (
        <div className="border-theme-surface-hover flex flex-wrap items-center gap-2 border-t px-4 py-3 sm:px-5">
          <span className="text-theme-text-secondary text-sm">Also waiting</span>
          {[...waiting].map(([area, count]) => {
            const { label, icon: Icon, tint } = WORK_AREAS[area];
            return (
              <button
                key={area}
                type="button"
                onClick={() => reveal(area)}
                className={`focus:ring-theme-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-3.5 text-sm font-semibold focus:ring-2 focus:outline-hidden ${tint}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label} <span className="tabular-nums">{count}</span>{' '}
                {/* Follows the visible words, so voice control finds the button by them. */}
                <span className="sr-only">more to show</span>
              </button>
            );
          })}
        </div>
      )}

      {work.figures.length > 0 && (
        <dl className="border-theme-surface-border grid grid-cols-2 border-t sm:flex">
          {work.figures.map((figure) => (
            <div key={figure.key} className="min-w-0 px-4 py-3 sm:flex-1 sm:px-5">
              <dt className="text-theme-text-secondary text-sm">
                {FIGURE_LINKS[figure.key] ? (
                  <Link
                    to={FIGURE_LINKS[figure.key] ?? ''}
                    className="touch:min-h-11 inline-flex items-center underline"
                  >
                    {figure.label}
                  </Link>
                ) : (
                  figure.label
                )}
              </dt>
              <dd className="text-theme-text-primary text-xl font-bold tabular-nums">
                {figure.value}
                {figure.context && (
                  <span className="text-theme-text-secondary block text-sm font-normal">{figure.context}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
