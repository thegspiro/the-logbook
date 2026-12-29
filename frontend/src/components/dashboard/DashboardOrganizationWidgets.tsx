import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { dashboardService } from '../../services/api';
import type {
  DashboardPulseResponse,
  DashboardWork,
  MainDashboardWidgets,
  PulseCardId,
  PulseCardPreference,
  WorkAreaId,
  WidgetPeriod,
} from '../../services/communicationsServices';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useAuthStore } from '../../stores/authStore';
import { formatCurrencyWhole } from '../../utils/currencyFormatting';
import DashboardSectionUnavailable from './DashboardSectionUnavailable';
import DashboardPulseCustomizer, { type PulseSaveScope } from './DashboardPulseCustomizer';

const periods: Array<{ value: WidgetPeriod; label: string }> = [
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
  { value: 'rolling_30', label: 'Rolling 30 days' },
];

const BUILT_IN_TITLES: Record<PulseCardId, string> = {
  dues: 'Dues',
  budget_threshold: 'Budget threshold',
  grant_deadlines: 'Grant deadlines',
  campaign_progress: 'Campaign progress',
  public_requests: 'Public requests',
};

interface CardContent {
  value: string;
  detail: string;
  to: string | undefined;
}

function Card({ title, value, detail, to }: { title: string; value: string; detail: string; to: string | undefined }) {
  // Every card covers the one period the section header names, so a per-card
  // badge repeated it eight times and wrapped narrow titles onto two lines.
  const content = (
    <>
      <h3 className="text-theme-text-primary text-sm font-semibold">{title}</h3>
      <p className="text-theme-text-primary mt-3 text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-theme-text-muted mt-1 text-xs">{detail}</p>
    </>
  );
  return to ? (
    <Link to={to} className="card block p-4 transition-shadow hover:shadow-md">
      {content}
    </Link>
  ) : (
    <div className="card p-4">{content}</div>
  );
}

/**
 * The cards the server returned data for, keyed by id. A block it returned as
 * null — no permission, or the department switched the module off — yields no
 * card, whatever a saved layout says.
 *
 * Neither does a count of nothing, or a percentage with no target behind it: a
 * card is something to follow up or progress against a goal (owner rule,
 * 2026-12-26).
 */
function availableCards(
  data: MainDashboardWidgets,
  period: WidgetPeriod,
  canViewFinance: boolean
): Partial<Record<PulseCardId, CardContent>> {
  const f = data.finance;
  const g = data.fundraising;
  const c = data.community;
  const cards: Partial<Record<PulseCardId, CardContent>> = {};
  if (f) {
    const budgeted = Number(f.budgeted ?? 0);
    const spent = Number(f.spent ?? 0);
    const encumbered = Number(f.encumbered ?? 0);
    if (f.overdue_dues > 0) {
      cards.dues = {
        value: `${f.overdue_dues} overdue`,
        detail: `${formatCurrencyWhole(f.dues_due)} expected · ${formatCurrencyWhole(f.dues_paid)} paid`,
        to: canViewFinance ? `/finance?period=${period}#dues` : undefined,
      };
    }
    if (budgeted > 0) {
      cards.budget_threshold = {
        value: `${Math.round(((spent + encumbered) / budgeted) * 100)}%`,
        detail: `of the budget used · ${formatCurrencyWhole(f.spent)} spent · ${formatCurrencyWhole(f.encumbered)} committed`,
        to: canViewFinance ? `/finance?period=${period}#budget-health` : undefined,
      };
    }
  }
  if (g) {
    const goal = Number(g.campaign_goal);
    if (g.grant_deadlines_30_days > 0) {
      cards.grant_deadlines = {
        value: String(g.grant_deadlines_30_days),
        detail: 'Due in the next 30 days',
        to: `/grants?period=${period}#deadlines`,
      };
    }
    if (goal > 0) {
      cards.campaign_progress = {
        value: `${Math.round((Number(g.campaign_raised) / goal) * 100)}%`,
        detail: `${formatCurrencyWhole(g.campaign_raised)} of ${formatCurrencyWhole(g.campaign_goal)}`,
        to: `/grants?period=${period}#campaigns`,
      };
    }
  }
  if (c && c.pending_public_requests > 0) {
    cards.public_requests = {
      value: String(c.pending_public_requests),
      detail: 'Pending outreach requests',
      to: `/events/admin?tab=requests&period=${period}`,
    };
  }
  return cards;
}

const PULSE_AREA: Record<PulseCardId, WorkAreaId> = {
  dues: 'finance',
  budget_threshold: 'finance',
  grant_deadlines: 'grants',
  campaign_progress: 'grants',
  public_requests: 'events',
};
// The row in "Your work" that says the same thing as a card.
const SAME_WORK: Partial<Record<PulseCardId, string>> = {
  dues: 'finance:finance_dues_overdue',
  grant_deadlines: 'grant-deadlines',
  public_requests: 'events:pending_event_requests',
};

interface DashboardOrganizationWidgetsProps {
  /** "Your work" on the same screen, whose rows are not said twice. */
  work?: DashboardWork | null | undefined;
}

export default function DashboardOrganizationWidgets({ work }: DashboardOrganizationWidgetsProps) {
  const { confirm } = useConfirm();
  const canViewFinance = useAuthStore((state) => state.checkPermission('finance.view'));
  // The same pair the server accepts on /dashboard/pulse-layout/default.
  const canSetDepartmentDefault = useAuthStore(
    (state) => state.checkPermission('settings.manage') || state.checkPermission('organization.update_settings')
  );
  const [period, setPeriod] = useState<WidgetPeriod>('month');
  const [data, setData] = useState<MainDashboardWidgets | null>(null);
  // The period `data` could not be replaced for. The last answer decides only
  // whether the member has this section at all; its figures are for another
  // period, so they are not shown.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pulse, setPulse] = useState<DashboardPulseResponse | null>(null);
  // The widgets wait for the layout so a saved period is the first one fetched
  // rather than a second request after a Month one.
  const [layoutSettled, setLayoutSettled] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    if (typeof dashboardService.getPulseLayout !== 'function') {
      setLayoutSettled(true);
      return () => {
        live = false;
      };
    }
    dashboardService
      .getPulseLayout()
      .then((v) => {
        if (!live) return;
        setPulse(v);
        if (v.layout.period) setPeriod(v.layout.period);
      })
      // A layout that cannot load costs the customisation, not the section.
      .catch(() => undefined)
      .finally(() => live && setLayoutSettled(true));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    if (!layoutSettled || typeof dashboardService.getWidgets !== 'function')
      return () => {
        live = false;
      };
    dashboardService
      .getWidgets(period)
      .then((v) => {
        if (!live) return;
        setData(v);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [period, layoutSettled, attempt]);

  if (failed && !data)
    return (
      <DashboardSectionUnavailable
        title="Department pulse could not be loaded"
        message="The summaries for the areas you can access are missing until it loads."
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  if (!data || (!data.finance && !data.fundraising && !data.community)) return null;

  const available = availableCards(data, period, canViewFinance);
  const duesExpected = Number(data.finance?.dues_due ?? 0);
  if (available.dues && duesExpected > 0 && work?.items.some((item) => item.key === SAME_WORK.dues)) {
    // The work row says who is overdue. How much of the period's dues is in is
    // only here, so the card keeps that and drops the count.
    // In whole cents: 580 / 1000 * 100 is 57.99…, which would floor to 57.
    const paidCents = Math.round(Number(data.finance?.dues_paid ?? 0) * 100);
    available.dues.value = `${Math.floor((paidCents * 100) / Math.round(duesExpected * 100))}% paid`;
    available.dues.detail = `${formatCurrencyWhole(data.finance?.dues_paid ?? 0)} of ${formatCurrencyWhole(duesExpected)} expected`;
  }
  const shows = (id: PulseCardId) => {
    const listed = work?.items.find((item) => item.key === SAME_WORK[id]);
    if (!listed || (id === 'dues' && duesExpected > 0)) return true;
    // The work lists only requests nobody has answered; the card also counts
    // those in progress or postponed, so it stays while there are any.
    return id === 'public_requests' && (data.community?.pending_public_requests ?? 0) > listed.count;
  };
  // What the member may arrange: by the sections they were sent, not by which
  // cards have something to say today or are in the work above.
  const availableIds = new Set(
    (Object.keys(BUILT_IN_TITLES) as PulseCardId[]).filter((id) => {
      const area = PULSE_AREA[id];
      const sent = area === 'finance' ? data.finance : area === 'grants' ? data.fundraising : data.community;
      return Boolean(sent);
    })
  );
  const layoutCards: PulseCardPreference[] =
    pulse?.layout.cards ??
    (Object.keys(BUILT_IN_TITLES) as PulseCardId[]).map((id) => ({ id, visible: true, title: null }));
  const visibleCards = layoutCards.filter(
    (card) => card.visible && availableIds.has(card.id) && available[card.id] && shows(card.id)
  );
  const everyCardHidden = layoutCards.every((card) => !card.visible || !availableIds.has(card.id));
  // Beside "Your work" an empty pulse adds nothing, so it makes no room for
  // itself. Once somebody has saved a layout it stays: hidden cards or a chosen
  // period may be why it is empty, and Customize is the only way back.
  const arranged = Boolean(pulse?.personal || pulse?.organization_default);
  const besideWork = work?.areas.some((area) => area.visible) ?? false;
  if (besideWork && visibleCards.length === 0 && !arranged && !customizing && !failed) return null;

  const apply = (response: DashboardPulseResponse) => {
    setPulse(response);
  };

  const changePeriod = (next: WidgetPeriod) => {
    setPeriod(next);
    // Resends the member's own cards, not the resolved ones: a period choice
    // must not freeze the department's current order into a personal layout.
    dashboardService
      .savePulseLayout({ period: next, cards: pulse?.personal_layout?.cards ?? [] })
      .then(apply)
      .catch(() => undefined);
  };

  const save = async (cards: PulseCardPreference[], scope: PulseSaveScope) => {
    if (
      scope === 'department' &&
      !(await confirm({
        title: 'Change the department default?',
        message: 'Every member who has not set their own layout will see these cards in this order, with these titles.',
        confirmLabel: 'Save for everyone',
        cancelLabel: 'Cancel',
      }))
    )
      return;
    setSaving(true);
    try {
      apply(
        scope === 'department'
          ? await dashboardService.saveDepartmentPulseLayout({ period: null, cards })
          : await dashboardService.savePulseLayout({ period, cards })
      );
      toast.success(scope === 'department' ? 'Department default saved' : 'Your layout was saved');
      setCustomizing(false);
    } catch {
      toast.error('Could not save the layout.');
    } finally {
      setSaving(false);
    }
  };

  const reset = async (scope: PulseSaveScope) => {
    if (
      scope === 'department' &&
      !(await confirm({
        title: 'Clear the department default?',
        message: 'Members without their own layout will see the built-in cards and order again.',
        confirmLabel: 'Clear default',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setSaving(true);
    try {
      apply(
        scope === 'department'
          ? await dashboardService.resetDepartmentPulseLayout()
          : await dashboardService.resetPulseLayout()
      );
      toast.success(scope === 'department' ? 'Department default cleared' : 'Layout reset');
      setCustomizing(false);
    } catch {
      toast.error('Could not reset the layout.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="dashboard-widgets-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="dashboard-widgets-title" className="text-theme-text-primary font-bold">
            Department pulse
          </h2>
          <p className="text-theme-text-muted text-sm">
            Summaries for the areas you can access{failed ? '' : ` · ${data.period_label}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-theme-text-secondary text-sm">
            Period{' '}
            <select
              value={period}
              onChange={(e) => changePeriod(e.target.value as WidgetPeriod)}
              className="form-input ml-2 min-h-11 w-auto"
              aria-label="Reporting period"
            >
              {periods.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn-secondary btn-md"
            aria-expanded={customizing}
            onClick={() => setCustomizing((open) => !open)}
          >
            Customize
          </button>
        </div>
      </div>
      {customizing && (
        <DashboardPulseCustomizer
          cards={layoutCards}
          availableIds={availableIds}
          builtInTitles={BUILT_IN_TITLES}
          hasPersonalLayout={Boolean(pulse?.personal)}
          hasDepartmentDefault={Boolean(pulse?.organization_default)}
          canSetDepartmentDefault={canSetDepartmentDefault}
          isSaving={saving}
          onSave={(cards, scope) => void save(cards, scope)}
          onReset={(scope) => void reset(scope)}
          onClose={() => setCustomizing(false)}
        />
      )}
      {failed ? (
        <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span className="min-w-0 flex-1">The figures for this period did not load.</span>
          <button
            type="button"
            className="mobile-touch-target px-2 font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      ) : visibleCards.length === 0 ? (
        <p className="text-theme-text-muted text-sm">
          {everyCardHidden
            ? 'All cards are hidden. Choose Customize to show some.'
            : 'Nothing to follow up for this period.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {visibleCards.map((card) => {
            const content = available[card.id];
            return content ? (
              <Card
                key={card.id}
                title={card.title || BUILT_IN_TITLES[card.id]}
                value={content.value}
                detail={content.detail}
                to={content.to}
              />
            ) : null;
          })}
        </div>
      )}
    </section>
  );
}
