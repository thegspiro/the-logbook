import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { adminHubService } from '../../services/adminHubService';
import { getErrorMessage } from '../../utils/errorHandling';
import { useFirstLoadHold } from '../../hooks/useFirstLoadHold';
import type { AdminHubSummary } from '../../types/adminHub';
import AdminAttentionQueue from './AdminAttentionQueue';
import AdminMetricsLine from './AdminMetricsLine';
import AdminStatLine, { type AdminStat } from './AdminStatLine';
import type { BreadcrumbItem } from '../ux/Breadcrumbs';
import AdminPageHeader from './AdminPageHeader';

/**
 * The shared administration-page frame.
 *
 * Title, the headline numbers and attention count on one line, section tabs,
 * body: in that order, in the same place, on every admin page. An officer who
 * works across Members, Training and Inventory learns the page once.
 *
 * The numbers used to be four tiles and the attention queue a list above the
 * tabs, which put 500 to 800px between the title and the work. The queue now
 * opens from the count (owner decision, 2026-12-26).
 *
 * A caller supplies its section navigation as `nav`: `AdminHubAreaNav` for tabs
 * of one route, or `AdminHubCardTabs` and `AdminHubLinkRow` in an
 * `AdminHubNavCard` for pages that are routes.
 */

export interface AdminHubAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  /** Spins the icon while the action's own work is in flight. */
  busy?: boolean | undefined;
}

interface AdminHubFrameProps {
  /** Module key the summary endpoint is keyed on. */
  moduleKey: string;
  /**
   * Whether to ask for the headline summary at all. Default true.
   *
   * `/admin-hub/{module}/summary` resolves the module to its manage grant, so
   * for a hub that admits more than one kind of administrator the request is a
   * guaranteed 404 for everyone but the manager -- and the frame reports that
   * as a failed summary with a Retry that repeats it. Pass false rather than
   * showing an error for a figure the viewer was never entitled to.
   */
  summary?: boolean;
  /**
   * Headline figures the caller works out itself, drawn in place of the
   * summary's. For a hub with no summary of its own on the server; pass
   * `summary={false}` with it.
   */
  stats?: AdminStat[] | undefined;
  title: string;
  description: string;
  /**
   * Overrides the trail above the title. Omit and it is generated from the
   * URL, which is what every hub wants: a hub's own path names its module and
   * itself, and `breadcrumbRoutes.ts` supplies the labels and decides which
   * crumbs this viewer may follow.
   *
   * Pass items only where the URL does not describe the hierarchy — a hub whose
   * route is a redirect target under another module's tree, say.
   */
  breadcrumbs?: BreadcrumbItem[] | undefined;
  /** Icon-only secondary actions, rendered before the primary. */
  actions?: AdminHubAction[];
  /** The single red action. */
  primaryAction?: AdminHubAction | undefined;
  /**
   * Anything else that belongs beside the actions — a HelpLink, say. Kept
   * separate from `actions` so the "never two red buttons" rule stays a rule
   * about buttons the frame itself renders.
   */
  headerAside?: React.ReactNode;

  /** The hub's section navigation, drawn in an `AdminHubNavCard`. */
  nav?: React.ReactNode;
  /**
   * The caller's `nav` cannot be drawn yet — Inventory and Scheduling build
   * theirs from the enabled modules — so what sits under it waits with it, as
   * it does for the summary.
   */
  navPending?: boolean | undefined;

  /**
   * Change this to make the frame refetch — a page that resolves an exception
   * in its own body passes a counter so the queue reflects the work.
   */
  refreshToken?: number | string | undefined;
  /** A module with a richer, record-level queue in its body can hide the aggregate queue. */
  showAttentionQueue?: boolean | undefined;
  /**
   * Hands the caller each summary the frame loads (null when none could be),
   * so a hub can badge its own navigation from the attention queue without a
   * second request for the same data.
   */
  onSummaryChange?: ((summary: AdminHubSummary | null) => void) | undefined;

  /**
   * Print the body alone. For a page whose body is a document an officer
   * prints, such as a board report, where the hub's title, metrics and queue
   * above it would land on the printout.
   */
  printBodyOnly?: boolean | undefined;

  children: React.ReactNode;
}

export function AdminHubFrame({
  moduleKey,
  summary: wantsSummary = true,
  stats,
  title,
  description,
  breadcrumbs,
  actions = [],
  primaryAction,
  headerAside,
  nav,
  navPending = false,
  refreshToken,
  showAttentionQueue = true,
  onSummaryChange,
  printBodyOnly = false,
  children,
}: AdminHubFrameProps) {
  const [summary, setSummary] = useState<AdminHubSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The numbers line can wrap to a second row once its figures and attention
  // button arrive, and a nav the caller cannot build yet takes its rows then,
  // so what sits below waits for the first summary rather than being pushed
  // down by it. This hides with `visibility`, not by leaving the body out: see
  // useFirstLoadHold. The wrappers are ordinary boxes, not `display: contents`:
  // a hub card in a box-less wrapper stopped taking clicks in WebKit (the
  // Mobile Safari job), with or without the hold.
  const [summaryPending, setSummaryPending] = useState(wantsSummary && showAttentionQueue);
  const held = useFirstLoadHold(summaryPending || navPending);
  const [queueOpen, setQueueOpen] = useState(false);
  // Held in a ref so a caller passing an inline callback does not re-run the
  // fetch on every render.
  const onSummaryChangeRef = useRef(onSummaryChange);
  useEffect(() => {
    onSummaryChangeRef.current = onSummaryChange;
  });

  const load = useCallback(async () => {
    if (!wantsSummary) {
      setSummary(null);
      setError(null);
      setLoading(false);
      setSummaryPending(false);
      onSummaryChangeRef.current?.(null);
      return;
    }
    setLoading(true);
    try {
      const loaded = await adminHubService.getSummary(moduleKey);
      setSummary(loaded);
      setError(null);
      onSummaryChangeRef.current?.(loaded);
    } catch (err: unknown) {
      // The frame is a summary of the work, not the work. A failed summary
      // leaves a quiet line and the tab body below it still usable.
      setSummary(null);
      onSummaryChangeRef.current?.(null);
      setError(getErrorMessage(err, 'Could not load this page’s summary.'));
    } finally {
      setLoading(false);
      setSummaryPending(false);
    }
  }, [moduleKey, wantsSummary]);

  useEffect(() => {
    void load();
    // refreshToken is a deliberate re-run trigger, not a value load() reads.
  }, [load, refreshToken]);

  const attention = showAttentionQueue ? (summary?.attention ?? []) : [];
  const queueCount = attention.length;
  const queueId = `admin-hub-${moduleKey}-attention`;

  // The metrics take the description's line. A viewer with none -- a finance
  // officer without the manage grant, or a summary that failed -- reads the
  // description there instead.
  const underTitle = stats ? (
    <AdminStatLine stats={stats} label={`${title} figures`} />
  ) : loading && summary === null ? (
    <div className="shimmer-skeleton h-6 w-80 max-w-full rounded" aria-hidden="true" />
  ) : summary && ((summary.metrics ?? []).length > 0 || queueCount > 0) ? (
    <AdminMetricsLine
      metrics={summary.metrics ?? []}
      queueCount={queueCount}
      queueOpen={queueOpen}
      onToggleQueue={() => setQueueOpen((open) => !open)}
      queueId={queueId}
    />
  ) : (
    <>
      {description}
      {error && !loading && (
        <p className="mt-1 text-xs" role="status">
          {error}{' '}
          <button type="button" onClick={() => void load()} className="text-theme-accent-red font-semibold underline">
            Try again
          </button>
        </p>
      )}
    </>
  );

  return (
    <div>
      {/* No side padding: AppLayout's page gutter already supplies it at
          every width (1rem / 1.5rem / 2rem), and px-4 sm:px-6 lg:px-8 here
          doubled it — every hub sat 32px in on a phone and 64px on a desktop
          where ordinary pages sit at 16px and 32px. The hubs' own bodies and
          the Events tabs carried the same duplicate and lost it with this. */}
      <div
        data-testid="admin-hub-chrome"
        className={`mx-auto flex max-w-7xl flex-col gap-3 ${printBodyOnly ? 'print:hidden' : ''}`}
      >
        {/* 0 & 1 — Trail and header, shared with every non-hub admin page
            through AdminPageHeader so the two cannot drift. The trail ends at
            the PARENT: the <h1> already names this page, and a
            crumb repeating the <h1> immediately above it is a name announced
            twice to a screen reader. Icon actions and a single red primary;
            never two reds. */}
        <AdminPageHeader
          title={title}
          description={underTitle}
          breadcrumbs={breadcrumbs}
          actions={
            actions.length > 0 || primaryAction || headerAside ? (
              <>
                {actions.map((action) => (
                  <button
                    key={action.key}
                    type="button"
                    onClick={action.onClick}
                    aria-label={action.label}
                    title={action.label}
                    className="btn-icon border-theme-surface-border bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring border transition-colors focus:ring-2 focus:outline-hidden"
                  >
                    <action.icon className={`h-4.5 w-4.5 ${action.busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                  </button>
                ))}
                {primaryAction && (
                  <button
                    type="button"
                    onClick={primaryAction.onClick}
                    className="btn-primary flex items-center gap-2 text-sm font-semibold"
                  >
                    <primaryAction.icon className="h-4 w-4" aria-hidden="true" />
                    <span>{primaryAction.label}</span>
                  </button>
                )}
                {headerAside}
              </>
            ) : undefined
          }
        />

        {queueCount > 0 && queueOpen && (
          <div id={queueId}>
            <AdminAttentionQueue items={attention} moduleLabel={title} />
          </div>
        )}

        {/* The column's own gap, so the tabs and nav sit as they would without
            it; `empty:hidden` keeps a nav that renders nothing from adding one. */}
        <div data-held={held || undefined} className={`flex flex-col gap-5 empty:hidden ${held ? 'invisible' : ''}`}>
          {nav}
        </div>
      </div>

      {/* 5 — Body. Free: table, form, calendar, card grid — the module's own.
          The caller renders its own tabpanels. */}
      <div data-testid="admin-hub-body" data-held={held || undefined} className={held ? 'invisible' : undefined}>
        {children}
      </div>
    </div>
  );
}

export default AdminHubFrame;
