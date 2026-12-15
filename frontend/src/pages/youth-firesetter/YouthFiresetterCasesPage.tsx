/**
 * Youth Firesetter Cases: the department's juvenile firesetter intervention
 * referrals (owner decisions, 2026-11-29).
 *
 * Gated on youth_firesetter.manage alone — held by the Youth Firesetter
 * Interventionist position and the Chief — so it is a page of its own
 * (/events/youth-firesetter) as well as a page of the Community Outreach area
 * in Events Administration, where only a holder is offered it. Every list and
 * case the server returns is audited by case id.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Flame, Lock, Plus } from 'lucide-react';
import { youthFiresetterService } from '../../services/youthFiresetterServices';
import type { YouthFiresetterCase, YouthFiresetterFormOptions } from '../../types/youthFiresetter';
import { EventsPageHeader } from '../../components/events/EventsPageHeader';
import { EmptyState } from '../../components/ux';
import { useTimezone } from '../../hooks/useTimezone';
import { asArray } from '../../utils/asArray';
import { formatCalendarDate, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { childLabel, labelOf } from './caseForm';
import YouthFiresetterCaseDialog from './YouthFiresetterCaseDialog';

const PAGE_SIZE = 50;

const FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
] as const;
type Filter = (typeof FILTERS)[number]['value'];

interface YouthFiresetterCasesPageProps {
  /** Drawn inside the Events Administration hub, which has its own header. */
  embedded?: boolean;
}

const RetentionSetting: React.FC<{ months: number; onSaved: (months: number) => void }> = ({ months, onSaved }) => {
  // Seeded once; the parent remounts this by `months` (its key) when a save
  // lands. A sync effect here ran after the first paint and could put the
  // stored figure back over what had just been typed ("24" + "12" = "2412").
  const [value, setValue] = useState(String(months));
  const [saving, setSaving] = useState(false);
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 120;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || parsed === months) return;
        setSaving(true);
        youthFiresetterService
          .updateRetention(parsed)
          .then((saved) => {
            toast.success('Saved.');
            onSaved(saved);
          })
          .catch((err: unknown) => toast.error(getErrorMessage(err, 'The setting could not be saved.')))
          .finally(() => setSaving(false));
      }}
    >
      <div>
        <label htmlFor="yfs-retention" className="form-label">
          Keep a closed case&apos;s details for (months)
        </label>
        <input
          id="yfs-retention"
          type="number"
          min={1}
          max={120}
          inputMode="numeric"
          className="form-input-sm w-28"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <button type="submit" className="btn-secondary btn-sm" disabled={saving || !valid || parsed === months}>
        Save
      </button>
    </form>
  );
};

const YouthFiresetterCasesPage: React.FC<YouthFiresetterCasesPageProps> = ({ embedded = false }) => {
  const tz = useTimezone();
  const today = getTodayLocalDate(tz);
  const [options, setOptions] = useState<YouthFiresetterFormOptions | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [cases, setCases] = useState<YouthFiresetterCase[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<Filter>('open');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ open: boolean; found: YouthFiresetterCase | null }>({
    open: false,
    found: null,
  });
  // One level below the page's own title: h2 standalone, h3 inside the hub's
  // tab, whose own heading is an h2 (axe heading-order).
  const CaseHeading = embedded ? 'h3' : 'h2';
  // Only the latest load may land, so a slow answer for one filter cannot
  // replace the list for the filter chosen after it.
  const latestLoad = useRef(0);

  useEffect(() => {
    void youthFiresetterService
      .getFormOptions()
      .then((data) =>
        setOptions({
          ...data,
          referral_sources: asArray(data?.referral_sources),
          referred_on_to: asArray(data?.referred_on_to),
          outcomes: asArray(data?.outcomes),
          members: asArray(data?.members),
        })
      )
      .catch((err: unknown) =>
        setOptionsError(getErrorMessage(err, 'The case form could not be loaded, so cases cannot be opened.'))
      );
  }, []);

  const load = useCallback(
    async (offset: number) => {
      const ticket = ++latestLoad.current;
      setLoading(true);
      try {
        const data = await youthFiresetterService.listCases({
          status: filter === 'all' ? undefined : filter,
          limit: PAGE_SIZE,
          offset,
        });
        if (ticket !== latestLoad.current) return;
        const items = asArray(data?.items);
        setCases((current) => (offset === 0 ? items : [...current, ...items]));
        setTotal(typeof data?.total === 'number' ? data.total : items.length);
        setError(null);
      } catch (err: unknown) {
        if (ticket !== latestLoad.current) return;
        setError(getErrorMessage(err, 'Cases could not be loaded.'));
      } finally {
        if (ticket === latestLoad.current) setLoading(false);
      }
    },
    [filter]
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  const openButton = (
    <button
      type="button"
      className="btn-primary inline-flex items-center gap-2"
      disabled={!options}
      aria-describedby={optionsError ? 'yfs-options-error' : undefined}
      onClick={() => setDialog({ open: true, found: null })}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      Open a case
    </button>
  );

  const onSaved = (saved: YouthFiresetterCase) => {
    // A changed status can move the case out of the filter in view; reloading
    // puts it where the server says it belongs.
    setDialog({ open: true, found: saved });
    void load(0);
  };

  return (
    <div className={embedded ? 'space-y-5 py-6' : 'mx-auto max-w-5xl space-y-5 p-4 sm:p-6'}>
      {embedded ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-bold">
              <Flame className="h-5 w-5 text-red-700 dark:text-red-400" aria-hidden="true" />
              Youth Firesetter Cases
            </h2>
            <p className="text-theme-text-muted mt-1 text-sm">Juvenile firesetter intervention referrals.</p>
          </div>
          {openButton}
        </div>
      ) : (
        <EventsPageHeader
          adminHeader
          icon={Flame}
          title="Youth Firesetter Cases"
          subtitle="Juvenile firesetter intervention referrals, their sessions and outcomes."
          actions={openButton}
        />
      )}

      <p className="text-theme-text-secondary flex items-start gap-2 text-sm">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        These records concern children. Only those who work these cases, the Chief and system administrators can see
        this page, and every view is recorded. Outreach Impact shows counts only.
      </p>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="segmented-group flex flex-wrap gap-1" role="group" aria-label="Cases to show">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={f.value === filter}
              className={`touch:min-h-11 touch:min-w-11 rounded-md px-3 py-1.5 text-sm font-medium ${
                f.value === filter ? 'bg-red-800 text-white' : 'text-theme-text-secondary hover:bg-theme-surface-hover'
              }`}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        {options && (
          <RetentionSetting
            key={options.retention_months}
            months={options.retention_months}
            onSaved={(months) =>
              setOptions((current) => (current ? { ...current, retention_months: months } : current))
            }
          />
        )}
      </div>

      {optionsError && (
        <p id="yfs-options-error" className="alert-danger text-sm" role="alert">
          {optionsError}
        </p>
      )}
      {error && (
        <p className="alert-danger text-sm" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && cases.length === 0 ? (
        <EmptyState
          icon={Flame}
          title={filter === 'all' ? 'No cases yet' : `No ${filter} cases`}
          description={
            filter === 'all' ? 'Open a case when a child is referred.' : 'Choose another filter, or open a case.'
          }
        />
      ) : (
        <ul className="space-y-3" aria-busy={loading}>
          {cases.map((c) => (
            <li key={c.id} className="card-secondary p-4" aria-labelledby={`yfs-case-${c.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <CaseHeading id={`yfs-case-${c.id}`} className="text-theme-text-primary font-semibold break-words">
                    {childLabel(c)}
                  </CaseHeading>
                  <p className="text-theme-text-secondary text-sm">
                    Referred {formatCalendarDate(c.referred_on)}
                    {options ? ` by ${labelOf(options.referral_sources, c.referral_source).toLowerCase()}` : ''}
                    {` · ${c.sessions.length} ${c.sessions.length === 1 ? 'session' : 'sessions'}`}
                  </p>
                  {c.status === 'closed' && (
                    <p className="text-theme-text-secondary text-sm">
                      Closed {formatCalendarDate(c.closed_on)}
                      {options && c.outcome ? ` · ${labelOf(options.outcomes, c.outcome)}` : ''}
                    </p>
                  )}
                  {options && c.referred_on_to !== 'none' && (
                    <p className="text-theme-text-muted text-sm">
                      Referred on to {labelOf(options.referred_on_to, c.referred_on_to).toLowerCase()}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="badge bg-theme-surface-secondary text-theme-text-primary">
                    {c.status === 'open' ? 'Open' : 'Closed'}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary touch:min-h-11 px-2.5 py-1 text-sm"
                    disabled={!options}
                    aria-label={`${c.details_cleared ? 'View' : 'Open'} the case for ${childLabel(c)}`}
                    onClick={() => setDialog({ open: true, found: c })}
                  >
                    {c.details_cleared ? 'View' : 'Open'}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {cases.length < total && (
        <button
          type="button"
          className="btn-secondary touch:min-h-11"
          disabled={loading}
          onClick={() => void load(cases.length)}
        >
          Show more
        </button>
      )}

      {options && (
        <YouthFiresetterCaseDialog
          isOpen={dialog.open}
          found={dialog.found}
          options={options}
          today={today}
          onClose={() => setDialog({ open: false, found: null })}
          onSaved={onSaved}
          onDeleted={() => {
            setDialog({ open: false, found: null });
            void load(0);
          }}
        />
      )}
    </div>
  );
};

export default YouthFiresetterCasesPage;
