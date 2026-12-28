import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, ClipboardX, UserRoundPlus } from 'lucide-react';
import { useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import DashboardStatCard from './DashboardStatCard';
import {
  schedulingService,
  type SchedulingWidgetFilters,
  type SchedulingWidgetPreferences,
  type SchedulingWidgetSummary,
} from '../../modules/scheduling/services/api';
import { addCalendarDays, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

const DEFAULT_FILTERS: SchedulingWidgetFilters = { horizon_days: 14 };
const WIDGETS = [
  ['future_coverage_gaps', 'Future Coverage Gaps', 'future_coverage_gaps', AlertTriangle, 'tab=open-shifts'],
  ['open_slots', 'Open Slots', 'open_slots', UserRoundPlus, 'tab=open-shifts'],
  ['pending_staffing_changes', 'Pending Changes', 'pending_staffing_changes', CalendarClock, 'tab=requests'],
  ['incomplete_closeouts', 'Incomplete Closeouts', 'incomplete_closeouts', ClipboardX, ''],
] as const;

const SchedulingWidgets: React.FC<{ timezone: string }> = ({ timezone }) => {
  const navigate = useNavigate();
  const [preferences, setPreferences] = useState<SchedulingWidgetPreferences>({ widgets: {} });
  // The backend refuses a platoon no shift carries, so the filter offers only
  // these.
  const [platoonOptions, setPlatoonOptions] = useState<string[]>([]);
  const [summaries, setSummaries] = useState<Record<string, SchedulingWidgetSummary>>({});
  const [editing, setEditing] = useState('future_coverage_gaps');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const saved = await schedulingService.getWidgetPreferences();
      setPreferences({ widgets: saved.widgets });
      setPlatoonOptions(saved.available_platoons ?? []);
      const today = getTodayLocalDate(timezone);
      const filterGroups = new Map<
        string,
        {
          widgetKeys: string[];
          params: Parameters<typeof schedulingService.getWidgetSummary>[0];
        }
      >();

      for (const [widgetKey] of WIDGETS) {
        const filters = saved.widgets[widgetKey] ?? DEFAULT_FILTERS;
        const params = {
          start_date: today,
          end_date: addCalendarDays(today, filters.horizon_days - 1),
          ...(filters.platoon ? { platoon: filters.platoon } : {}),
        };
        const filterKey = JSON.stringify([params.start_date, params.end_date, params.platoon ?? null]);
        const group = filterGroups.get(filterKey);
        if (group) group.widgetKeys.push(widgetKey);
        else filterGroups.set(filterKey, { widgetKeys: [widgetKey], params });
      }

      const groupedResults = await Promise.all(
        [...filterGroups.values()].map(async ({ widgetKeys, params }) => ({
          widgetKeys,
          summary: await schedulingService.getWidgetSummary(params),
        }))
      );
      setSummaries(
        Object.fromEntries(
          groupedResults.flatMap(({ widgetKeys, summary }) => widgetKeys.map((widgetKey) => [widgetKey, summary]))
        )
      );
    } catch (error) {
      const message = getErrorMessage(error, 'Scheduling summaries could not be loaded.');
      setSummaries({});
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [timezone]);

  useEffect(() => void load(), [load]);

  const current = preferences.widgets[editing] ?? DEFAULT_FILTERS;
  const updateCurrent = (patch: Partial<SchedulingWidgetFilters>) => {
    setPreferences((value) => ({
      widgets: { ...value.widgets, [editing]: { ...current, ...patch } },
    }));
  };
  const updatePlatoon = (value: string) => {
    const next = { ...current };
    if (value) next.platoon = value;
    else delete next.platoon;
    setPreferences((saved) => ({ widgets: { ...saved.widgets, [editing]: next } }));
  };
  const save = async () => {
    try {
      await schedulingService.saveWidgetPreferences(preferences);
      toast.success('Widget defaults saved');
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Those filters are no longer available.'));
    }
  };

  const enabled = Object.values(summaries)[0]?.scheduling_enabled ?? true;
  const widgetLink = (key: string, baseQuery: string) => {
    // Shifts that already ended are on Shift Close-Out; the schedule's tabs
    // start from today and list none of them.
    if (key === 'incomplete_closeouts') return '/scheduling/admin/closeout';
    const params = new URLSearchParams(baseQuery);
    const filters = preferences.widgets[key] ?? DEFAULT_FILTERS;
    params.set('date', getTodayLocalDate(timezone));
    params.set('horizon_days', String(filters.horizon_days));
    if (filters.platoon) params.set('platoon', filters.platoon);
    return `/scheduling?${params.toString()}`;
  };
  const closeoutPlatoon = preferences.widgets.incomplete_closeouts?.platoon;
  const closeoutScope = closeoutPlatoon ? `Platoon ${closeoutPlatoon}, all ended shifts` : 'All ended shifts';
  return (
    <section aria-labelledby="scheduling-widgets-heading">
      <div className="split-row mb-4 gap-3 sm:items-end">
        <div className="split-row-main">
          <h3 id="scheduling-widgets-heading" className="text-theme-text-primary text-lg font-semibold">
            Scheduling Operations
          </h3>
          <p className="text-theme-text-muted text-sm">Coverage and requests to settle in the window you choose.</p>
        </div>
        <div className="split-row-aside flex flex-wrap items-end gap-2">
          <label className="text-theme-text-secondary text-xs">
            Widget
            <select
              className="form-input mt-1 block"
              value={editing}
              onChange={(event) => setEditing(event.target.value)}
            >
              {WIDGETS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {platoonOptions.length > 0 && (
            <label className="text-theme-text-secondary text-xs">
              Platoon
              <select
                className="form-input mt-1 block"
                value={current.platoon ?? ''}
                onChange={(event) => updatePlatoon(event.target.value)}
              >
                <option value="">All platoons</option>
                {platoonOptions.map((platoon) => (
                  <option key={platoon} value={platoon}>
                    {platoon}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="text-theme-text-secondary text-xs">
            Days
            <select
              className="form-input mt-1 block"
              value={current.horizon_days}
              onChange={(event) => updateCurrent({ horizon_days: Number(event.target.value) })}
            >
              {[7, 14, 30, 60, 90].map((days) => (
                <option key={days} value={days}>
                  {days}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => void save()}>
            Save defaults
          </button>
        </div>
      </div>
      {loadError ? (
        <div className="card p-5 text-sm text-red-700 dark:text-red-400" role="alert">
          {loadError}
        </div>
      ) : !enabled ? (
        <div className="card p-5 text-sm" role="status">
          Scheduling is disabled for this organization.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {WIDGETS.map(([key, label, field, Icon, query]) => {
            const summary = summaries[key];
            return (
              <DashboardStatCard
                key={key}
                label={label}
                value={summary?.[field] ?? 0}
                icon={Icon}
                iconColor="text-red-600 dark:text-red-400"
                // Closeouts count every shift left open, however old.
                description={
                  key === 'incomplete_closeouts'
                    ? closeoutScope
                    : `${preferences.widgets[key]?.horizon_days ?? 14}-day window`
                }
                loading={loading}
                onClick={() => void navigate(widgetLink(key, query))}
                ariaLabel={`${label}: ${summary?.[field] ?? 0}. ${
                  key === 'incomplete_closeouts' ? 'Open Shift Close-Out.' : 'View filtered schedule.'
                }`}
              />
            );
          })}
        </div>
      )}
    </section>
  );
};

export default SchedulingWidgets;
