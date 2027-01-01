/**
 * Compliance Matrix Tab (TC2)
 *
 * A triage queue rather than a grid. The member × requirement table it
 * replaced could be read but not worked: it said who was short without saying
 * by how much, and offered nowhere to go next. This view groups members by
 * standing, orders the queue worst-first, and steps through it one at a time,
 * with the numbers behind each status on the row.
 *
 * Arrives filtered when linked from the dashboard's non-compliant widget
 * (`?status=noncompliant`); the chip in the meta bar says so and clears it.
 *
 * A member-class switch (`?class=operational|administrative|social`) narrows
 * the roster to one class, and the requirement axis to the requirements that
 * grade someone in it, so operational and administrative members can be
 * reviewed apart rather than read off one combined list.
 *
 * Lazy-loaded as a tab in TrainingAdminPage.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Info,
  Printer,
  Search,
  ShieldCheck,
} from 'lucide-react';
import ChiefOverrideControl from '../components/training/ChiefOverrideControl';
import { trainingService } from '../services/api';
import type { ComplianceMatrix } from '../services/api';
import { useTimezone } from '../hooks/useTimezone';
import { formatCalendarDate, formatShortDateTime } from '../utils/dateFormatting';
import { buildCsv, downloadCsv } from '../utils/csv';
import { EmptyState } from '../components/ux/EmptyState';
import { STANDING_TEXT_COLORS } from '../constants/statusColors';
import { SkeletonPage } from '../components/ux/Skeleton';
import {
  CellTone,
  MEMBER_CLASS_LABELS,
  MEMBER_CLASS_ORDER,
  Standing,
  cellFor,
  certificationExpiryText,
  evaluateMatrix,
  isCertificationRequirement,
  parseClassFilter,
  rankMembers,
  requirementMeta,
  requirementStanding,
  requirementsApplyingTo,
  rollUpRequirements,
} from './training/complianceMatrixModel';
import type { ClassFilter, EvaluatedCell, EvaluatedMember, RequirementRollup } from './training/complianceMatrixModel';
import { useTablist } from '../hooks/useTablist';
import { useAuthStore } from '../stores/authStore';

type Axis = 'members' | 'requirements';
type Sort = 'worst' | 'az';
/** A rail entry — a member or a requirement, reduced to what the rail draws. */
interface QueueItem {
  id: string;
  title: string;
  sub: string;
  badge: string;
  pips: CellTone[];
  standing: Standing;
}

interface QueueGroup {
  key: string;
  label: string;
  standing: Standing;
  items: QueueItem[];
}

/**
 * Tone classes, one string per cell state.
 *
 * Kept as complete class strings rather than assembled from parts: Tailwind
 * scans source text, and a class built by interpolation is not in the build.
 */
const TONE_CLASSES: Record<CellTone, { pill: string; bar: string; pip: string }> = {
  [CellTone.MET]: {
    pill: 'border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-300',
    bar: 'bg-green-600 dark:bg-green-400',
    pip: 'bg-green-600 dark:bg-green-400',
  },
  [CellTone.SHORT]: {
    pill: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    bar: 'bg-amber-500 dark:bg-amber-400',
    pip: 'bg-amber-500 dark:bg-amber-400',
  },
  [CellTone.SOON]: {
    pill: 'border-orange-500/30 bg-orange-500/10 text-orange-800 dark:text-orange-300',
    bar: 'bg-orange-500 dark:bg-orange-400',
    pip: 'bg-orange-500 dark:bg-orange-400',
  },
  [CellTone.LAPSED]: {
    pill: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
    bar: 'bg-red-800 dark:bg-red-400',
    pip: 'bg-red-800 dark:bg-red-400',
  },
  [CellTone.MISSING]: {
    pill: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
    bar: 'bg-red-800 dark:bg-red-400',
    pip: 'bg-red-800 dark:bg-red-400',
  },
  // Neutral rather than amber or red: nothing is held against the member yet.
  [CellTone.CATCH_UP]: {
    pill: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
    bar: 'bg-blue-800 dark:bg-blue-400',
    pip: 'bg-blue-800 dark:bg-blue-400',
  },
  // No session held yet: there is nothing to grade, so no colour of judgement.
  [CellTone.NOT_YET_HELD]: {
    pill: 'border-theme-surface-border bg-theme-surface-hover text-theme-text-secondary',
    bar: 'bg-theme-surface-border',
    pip: 'bg-theme-text-muted',
  },
  // Excused for the whole period: counted as met, but never coloured as met
  // (owner decision 2026-12-01), so it takes the neutral surface.
  [CellTone.EXCUSED]: {
    pill: 'border-theme-surface-border bg-theme-surface-hover text-theme-text-primary',
    bar: 'bg-theme-surface-border',
    pip: 'bg-theme-text-secondary',
  },
};

const TONE_LABELS: Record<CellTone, string> = {
  [CellTone.MET]: 'Met',
  [CellTone.SHORT]: 'Short',
  [CellTone.SOON]: 'Due soon',
  [CellTone.LAPSED]: 'Lapsed',
  [CellTone.MISSING]: 'Not recorded',
  [CellTone.CATCH_UP]: 'Catching up',
  [CellTone.NOT_YET_HELD]: 'No sessions yet',
  [CellTone.EXCUSED]: 'Excused',
};

const STANDING_CLASSES: Record<Standing, { pill: string; dot: string; head: string }> = {
  [Standing.NON_COMPLIANT]: {
    pill: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
    dot: 'bg-red-800 dark:bg-red-400',
    head: 'bg-red-500/10 text-red-700 dark:text-red-300',
  },
  [Standing.AT_RISK]: {
    pill: 'border-orange-500/30 bg-orange-500/10 text-orange-800 dark:text-orange-300',
    dot: 'bg-orange-500 dark:bg-orange-400',
    head: 'bg-orange-500/10 text-orange-800 dark:text-orange-300',
  },
  [Standing.COMPLIANT]: {
    pill: 'border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-300',
    dot: 'bg-green-600 dark:bg-green-400',
    head: 'bg-green-500/10 text-green-800 dark:text-green-300',
  },
  // Muted, not green: nothing grades these, so there is no standing to colour.
  [Standing.NOT_APPLICABLE]: {
    pill: 'border-theme-surface-border bg-theme-surface-secondary text-theme-text-muted',
    dot: 'bg-slate-400 dark:bg-slate-500',
    head: 'bg-theme-surface-secondary text-theme-text-muted',
  },
  // Muted too: graded, but held against no one and counted in nothing.
  [Standing.EXEMPT]: {
    pill: 'border-theme-surface-border bg-theme-surface-secondary text-theme-text-muted',
    dot: 'bg-slate-400 dark:bg-slate-500',
    head: 'bg-theme-surface-secondary text-theme-text-muted',
  },
};

const STANDING_LABELS: Record<Standing, string> = {
  [Standing.NON_COMPLIANT]: 'Non-compliant',
  [Standing.AT_RISK]: 'At risk',
  [Standing.COMPLIANT]: 'Compliant',
  [Standing.NOT_APPLICABLE]: 'Not applicable',
  [Standing.EXEMPT]: 'Exempt',
};

const Pips: React.FC<{ tones: CellTone[] }> = ({ tones }) => (
  <div className="flex gap-0.5" aria-hidden="true">
    {tones.slice(0, 8).map((tone, i) => (
      <span key={i} className={`h-1.5 w-4 rounded-xs ${TONE_CLASSES[tone].pip}`} />
    ))}
  </div>
);

const StatTile: React.FC<{ label: string; value: string; note: string }> = ({ label, value, note }) => (
  <div className="border-theme-surface-border bg-theme-surface-secondary flex-1 rounded-lg border p-3">
    <p className="text-theme-text-muted text-[11px] font-bold tracking-wider uppercase">{label}</p>
    <p className="text-theme-text-primary mt-1 text-2xl leading-none font-bold tabular-nums">{value}</p>
    <p className="text-theme-text-muted mt-1 text-[11px]">{note}</p>
  </div>
);

const ComplianceMatrixTab: React.FC = () => {
  const tablist = useTablist();
  const tz = useTimezone();
  // An override's reason may be medical, so a shared station is refused it.
  const atStation = useAuthStore((state) => Boolean(state.user?.station));
  const [searchParams, setSearchParams] = useSearchParams();
  const [matrix, setMatrix] = useState<ComplianceMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [axis, setAxis] = useState<Axis>('members');
  const [sort, setSort] = useState<Sort>('worst');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Honour the dashboard's non-compliant deep link on arrival. Opened
  // directly, the matrix shows everyone — hiding members nobody asked to hide
  // is how a roster comes to look shorter than it is.
  const [onlyBehind, setOnlyBehind] = useState(() => searchParams.get('status') === 'noncompliant');
  const [classFilter, setClassFilter] = useState<ClassFilter>(() => parseClassFilter(searchParams.get('class')));

  // Bumped after a Chief's override changes a member's standing.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        const data = await trainingService.getComplianceMatrix();
        if (!cancelled) setMatrix(data);
      } catch {
        if (!cancelled) setError('Failed to load compliance matrix');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const clearStatusFilter = useCallback(() => {
    setOnlyBehind(false);
    // Drop the param too, or a refresh silently re-applies a filter the
    // coordinator just dismissed.
    if (searchParams.get('status')) {
      const next = new URLSearchParams(searchParams);
      next.delete('status');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const changeClass = useCallback(
    (value: ClassFilter) => {
      setClassFilter(value);
      setSelectedId(null);
      // Kept in the URL so a refresh or a shared link opens on the same class.
      const next = new URLSearchParams(searchParams);
      if (value === 'all') next.delete('class');
      else next.set('class', value);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const allEvaluated = useMemo(() => (matrix ? evaluateMatrix(matrix, tz) : []), [matrix, tz]);
  const allRequirements = useMemo(() => matrix?.requirements ?? [], [matrix]);
  // A member with no class is listed only under "All" (see membersOfClass).
  const evaluated = useMemo(
    () => (classFilter === 'all' ? allEvaluated : allEvaluated.filter((m) => m.member.member_class === classFilter)),
    [allEvaluated, classFilter]
  );
  // Under a class, a requirement that grades nobody in it is noise — an
  // operational requirement in the administrative view is exactly the mix
  // this filter exists to separate.
  const requirements = useMemo(
    () =>
      classFilter === 'all'
        ? allRequirements
        : requirementsApplyingTo(
            evaluated.map((m) => m.member),
            allRequirements
          ),
    [allRequirements, classFilter, evaluated]
  );
  const rollups = useMemo(() => rollUpRequirements(evaluated, requirements), [evaluated, requirements]);
  const classesPresent = useMemo(
    () => MEMBER_CLASS_ORDER.filter((c) => allEvaluated.some((m) => m.member.member_class === c)),
    [allEvaluated]
  );
  // A single-class roster has nothing to switch between. A class arriving in
  // the URL keeps the switch visible even if nobody holds it any more, so it
  // can still be cleared.
  const classOptions = MEMBER_CLASS_ORDER.filter((c) => classesPresent.includes(c) || c === classFilter);
  const showClassFilter = classesPresent.length > 1 || classFilter !== 'all';

  /** The members the filter and the search leave on the By member list. */
  const visibleMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Filter on open items, not standing. The dashboard's Members Needing
    // Intervention list — which is what links here with status=noncompliant —
    // is built from a non-empty unmet list with no threshold applied. Where
    // an org sets a compliant threshold below 100%, a member can hold unmet
    // requirements and still be labelled compliant, so filtering by standing
    // hid the very member the coordinator was sent to look at, and could
    // report that nobody is behind.
    // An exempt member is on no attention list (owner decision 2026-12-15).
    const people = onlyBehind ? evaluated.filter((m) => m.open > 0 && m.standing !== Standing.EXEMPT) : evaluated;
    return q ? people.filter((m) => m.member.member_name.toLowerCase().includes(q)) : people;
  }, [evaluated, onlyBehind, query]);

  const groups = useMemo<QueueGroup[]>(() => {
    if (axis === 'members') {
      const ordered =
        sort === 'az'
          ? [...visibleMembers].sort((a, b) => a.member.member_name.localeCompare(b.member.member_name))
          : rankMembers(visibleMembers);
      const toItem = (m: EvaluatedMember): QueueItem => ({
        id: m.member.user_id,
        title: m.member.member_name,
        sub: [m.member.membership_type, `${m.met} of ${m.total} met`].filter(Boolean).join(' · '),
        badge:
          m.standing === Standing.EXEMPT
            ? STANDING_LABELS[Standing.EXEMPT]
            : m.open > 0
              ? `${m.open} open`
              : m.pct === null
                ? 'n/a'
                : `${m.pct}%`,
        pips: m.cells.map((c) => c.tone),
        standing: m.standing,
      });
      return (
        [
          { key: 'nc', label: 'Non-compliant', standing: Standing.NON_COMPLIANT },
          { key: 'ar', label: 'At risk', standing: Standing.AT_RISK },
          { key: 'ok', label: 'Compliant', standing: Standing.COMPLIANT },
          { key: 'na', label: 'Not applicable', standing: Standing.NOT_APPLICABLE },
          { key: 'ex', label: 'Exempt', standing: Standing.EXEMPT },
        ] as const
      )
        .map((g) => ({
          ...g,
          items: ordered.filter((m) => m.standing === g.standing).map(toItem),
        }))
        .filter((g) => g.items.length > 0);
    }

    // The chip has to mean something on this axis too. Percentages stay
    // across the selected class — they are computed from every member in it,
    // not the behind-only set — but a requirement nobody is behind on is not
    // part of the queue.
    const q = query.trim().toLowerCase();
    let rolled = onlyBehind ? rollups.filter((r) => r.behind.length > 0) : rollups;
    if (q) rolled = rolled.filter((r) => r.requirement.name.toLowerCase().includes(q));
    const ordered =
      sort === 'az'
        ? [...rolled].sort((a, b) => a.requirement.name.localeCompare(b.requirement.name))
        : [...rolled].sort(
            (a, b) => (a.pct ?? 101) - (b.pct ?? 101) || a.requirement.name.localeCompare(b.requirement.name)
          );
    const toItem = (r: RequirementRollup): QueueItem => ({
      id: r.requirement.id,
      title: r.requirement.name,
      sub:
        r.pct === null
          ? 'No members are graded against this'
          : `${r.pct}% of ${r.total} member${r.total === 1 ? '' : 's'} met`,
      badge: r.total === 0 ? 'n/a' : `${r.behind.length} behind`,
      pips: Array.from({ length: 6 }, (_, i) =>
        i < Math.round(((r.pct ?? 0) / 100) * 6) ? CellTone.MET : CellTone.LAPSED
      ),
      standing: requirementStanding(r),
    });
    return [
      {
        key: 'behind',
        label: 'Behind',
        standing: Standing.AT_RISK,
        items: ordered.filter((r) => r.total > 0 && r.behind.length > 0).map(toItem),
      },
      {
        key: 'met',
        label: 'Fully met',
        standing: Standing.COMPLIANT,
        items: ordered.filter((r) => r.total > 0 && r.behind.length === 0).map(toItem),
      },
      {
        key: 'na',
        label: 'No applicable members',
        standing: Standing.NOT_APPLICABLE,
        items: ordered.filter((r) => r.total === 0).map(toItem),
      },
    ].filter((g) => g.items.length > 0);
  }, [axis, onlyBehind, query, rollups, sort, visibleMembers]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const activeId = flat.some((i) => i.id === selectedId) ? selectedId : (flat[0]?.id ?? null);
  const activeIndex = flat.findIndex((i) => i.id === activeId);

  const step = useCallback(
    (delta: number) => {
      if (flat.length === 0) return;
      const next = flat[(activeIndex + delta + flat.length) % flat.length];
      if (next) setSelectedId(next.id);
    },
    [activeIndex, flat]
  );

  const exportCsv = useCallback(() => {
    // One expiry column per certification requirement in view, so the export
    // answers "whose CPR runs out first" without opening every member.
    const certifications = requirements.filter(isCertificationRequirement);
    const header = [
      'Member',
      'Membership type',
      'Member class',
      'Standing',
      'Met',
      'Total',
      'Percent',
      ...certifications.map((r) => `${r.name} expiry`),
    ];
    // The members on screen. The requirement view searches requirements, not
    // people, so from there the export is the whole roster of the class.
    const exported = axis === 'members' ? visibleMembers : evaluated;
    const rows = exported.map((m) => [
      m.member.member_name,
      m.member.membership_type ?? '',
      m.member.member_class ?? '',
      STANDING_LABELS[m.standing],
      m.met,
      m.total,
      m.pct ?? '',
      ...certifications.map((r) => certificationExpiryText(cellFor(m, r.id))),
    ]);
    downloadCsv(buildCsv([header, ...rows]), 'compliance-matrix.csv');
  }, [axis, evaluated, requirements, visibleMembers]);

  if (loading) {
    // SkeletonPage is itself the live region. Wrapping it in a second
    // role="status" nests one status inside another, and a screen reader
    // announces only the inner one.
    return (
      <div className="py-6">
        <SkeletonPage rows={6} />
      </div>
    );
  }

  if (error || !matrix) {
    return (
      <div className="py-8">
        <div className="alert-danger" role="alert">
          {error || 'No data available'}
        </div>
      </div>
    );
  }

  if (allRequirements.length === 0) {
    return (
      <div className="py-8">
        <EmptyState
          icon={AlertTriangle}
          title="No active training requirements"
          description="Create a requirement before the compliance matrix has anything to evaluate."
        />
      </div>
    );
  }

  const nonCompliant = evaluated.filter((m) => m.standing === Standing.NON_COMPLIANT).length;
  const atRisk = evaluated.filter((m) => m.standing === Standing.AT_RISK).length;
  const notApplicable = evaluated.filter((m) => m.standing === Standing.NOT_APPLICABLE).length;
  const exempt = evaluated.filter((m) => m.standing === Standing.EXEMPT).length;

  const activeMember = axis === 'members' ? evaluated.find((m) => m.member.user_id === activeId) : undefined;
  const activeRollup = axis === 'requirements' ? rollups.find((r) => r.requirement.id === activeId) : undefined;

  const detailRows: Array<{
    key: string;
    title: string;
    sub: string;
    cell: EvaluatedCell;
    /** Present only where there is a real page to open. */
    href?: string;
    memberId: string;
    memberName: string;
  }> = activeMember
    ? activeMember.cells.map((c) => ({
        memberId: activeMember.member.user_id,
        memberName: activeMember.member.member_name,
        key: c.cell.requirement_id,
        title: c.cell.requirement_name,
        // The date is the row's last column here, so it must not repeat in
        // the sub-line — it printed twice and wrapped the title onto 3 lines.
        sub: requirementMeta(c.requirement),
        cell: c,
      }))
    : (activeRollup?.behind ?? []).flatMap((m) => {
        const c = cellFor(m, activeRollup?.requirement.id ?? '');
        if (!c) return [];
        return [
          {
            memberId: m.member.user_id,
            memberName: m.member.member_name,
            key: m.member.user_id,
            title: m.member.member_name,
            sub: [m.member.membership_type, c.dateLabel].filter(Boolean).join(' · '),
            cell: c,
            href: `/members/${m.member.user_id}/training`,
          },
        ];
      });

  const detailStandingKey: Standing = activeMember
    ? activeMember.standing
    : activeRollup
      ? requirementStanding(activeRollup)
      : Standing.COMPLIANT;

  const stepNoun = axis === 'members' ? 'Member' : 'Requirement';

  return (
    <div className="py-6">
      <div className="card overflow-hidden">
        {/* Header — what this is, and which way round it is being read */}
        <div className="split-row border-theme-surface-border gap-3 border-b p-4 sm:items-center">
          <div className="split-row-main flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-theme-text-primary text-lg font-bold">Compliance</h2>
            <p className="text-theme-text-muted text-sm">
              {evaluated.length - exempt} tracked{' '}
              {classFilter === 'all' ? '' : `${MEMBER_CLASS_LABELS[classFilter].toLowerCase()} `}
              member{evaluated.length - exempt === 1 ? '' : 's'} · {requirements.length} requirement
              {requirements.length === 1 ? '' : 's'} · {nonCompliant} non-compliant, {atRisk} at risk
              {notApplicable > 0 ? `, ${notApplicable} not applicable` : ''}
              {exempt > 0 ? `, ${exempt} exempt` : ''}
            </p>
          </div>
          <div className="split-row-aside flex flex-wrap items-center gap-2">
            {showClassFilter && (
              <div className="segmented-group-secondary hscroll flex" role="group" aria-label="Member class">
                {(['all', ...classOptions] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={classFilter === value}
                    onClick={() => changeClass(value)}
                    className={`mobile-touch-target rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
                      classFilter === value
                        ? 'bg-theme-surface text-theme-text-primary shadow-sm'
                        : 'text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    {value === 'all' ? 'All' : MEMBER_CLASS_LABELS[value]}
                  </button>
                ))}
              </div>
            )}
            <div
              className="segmented-group-secondary hscroll flex"
              role="tablist"
              {...tablist}
              aria-label="Matrix axis"
            >
              {(
                [
                  ['members', 'By member'],
                  ['requirements', 'By requirement'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={axis === value}
                  onClick={() => {
                    setAxis(value);
                    setSelectedId(null);
                  }}
                  className={`mobile-touch-target rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
                    axis === value
                      ? 'bg-theme-surface text-theme-text-primary shadow-sm'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                window.open(
                  classFilter === 'all'
                    ? '/training/print/compliance'
                    : `/training/print/compliance?class=${classFilter}`,
                  '_blank'
                )
              }
              className="btn-secondary btn-sm inline-flex items-center gap-1.5 print:hidden"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print
            </button>
          </div>
        </div>

        {/* Meta bar — the window everything below was judged against */}
        <div className="border-theme-surface-border bg-theme-surface-secondary flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5">
          <span className="text-theme-text-secondary inline-flex items-center gap-1.5 text-xs">
            <CalendarCheck className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
            Evaluated through <strong className="font-bold">{formatCalendarDate(matrix.as_of)}</strong>
          </span>
          <span className="text-theme-text-secondary text-xs">
            Threshold:{' '}
            <strong className="font-bold">
              {matrix.threshold_type === 'all_required' ? 'all requirements met' : 'org compliance thresholds'}
            </strong>
          </span>
          <span className="text-theme-text-muted text-xs">
            Waiver-adjusted targets are noted on the row they change
          </span>
          {onlyBehind && (
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 py-1 pr-1 pl-2.5 text-xs font-semibold text-red-700 dark:text-red-300">
              {axis === 'members' ? 'Only members with something open' : 'Only requirements someone is behind on'}
              <button
                type="button"
                onClick={clearStatusFilter}
                aria-label={axis === 'members' ? 'Show all members' : 'Show all requirements'}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-red-500/20 leading-none"
              >
                ×
              </button>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[22rem_minmax(0,1fr)]">
          {/* Rail — the queue */}
          <div className="border-theme-surface-border bg-theme-surface-secondary flex flex-col border-b lg:border-r lg:border-b-0">
            <div className="border-theme-surface-border relative border-b p-2">
              <Search
                className="text-theme-text-muted pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-label={axis === 'members' ? 'Search members' : 'Search requirements'}
                placeholder={axis === 'members' ? 'Search members' : 'Search requirements'}
                className="form-input-sm pr-3 pl-8"
              />
            </div>

            <div className="border-theme-surface-border flex items-center justify-between gap-2 border-b px-2 py-1.5">
              <div className="segmented-group flex">
                {(
                  [
                    ['worst', 'Worst first'],
                    ['az', 'A–Z'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={sort === value}
                    onClick={() => setSort(value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      sort === value ? 'bg-red-800 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-theme-text-muted text-[11px] font-bold tracking-wider uppercase">
                {flat.length} {axis === 'members' ? 'members' : 'requirements'}
              </span>
            </div>

            <nav aria-label="Compliance queue" className="max-h-[32rem] flex-1 scrollbar-thin overflow-y-auto">
              {flat.length === 0 ? (
                <p className="text-theme-text-muted p-6 text-center text-sm">Nothing matches the current filter.</p>
              ) : (
                groups.map((group) => (
                  <div key={group.key}>
                    <div
                      className={`border-theme-surface-border sticky top-0 z-10 flex items-center gap-2 border-b px-4 py-1.5 ${STANDING_CLASSES[group.standing].head}`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${STANDING_CLASSES[group.standing].dot}`}
                        aria-hidden="true"
                      />
                      <span className="text-[11px] font-bold tracking-widest uppercase">{group.label}</span>
                      <span className="ml-auto text-[11px] font-bold tabular-nums">{group.items.length}</span>
                    </div>
                    {group.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={item.id === activeId}
                        onClick={() => setSelectedId(item.id)}
                        className={`border-theme-surface-border block w-full border-b border-l-[3px] px-4 py-2.5 text-left transition-colors ${
                          item.id === activeId
                            ? 'bg-theme-surface border-l-red-800 dark:border-l-red-400'
                            : 'hover:bg-theme-surface-hover border-l-transparent'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-theme-text-primary truncate text-sm font-semibold">{item.title}</span>
                          <span
                            className={`shrink-0 text-xs font-bold tabular-nums ${STANDING_TEXT_COLORS[item.standing]}`}
                          >
                            {item.badge}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <Pips tones={item.pips} />
                          <span className="text-theme-text-muted truncate text-xs">{item.sub}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                ))
              )}
            </nav>

            <div className="border-theme-surface-border bg-theme-surface flex items-center gap-2 border-t p-2">
              <button
                type="button"
                onClick={exportCsv}
                className="btn-secondary btn-sm inline-flex flex-1 items-center justify-center gap-1.5"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </button>
            </div>
          </div>

          {/* Detail — one item at a time, with somewhere to go next */}
          <div className="flex flex-col">
            <div className="border-theme-surface-border bg-theme-surface-secondary flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
              <span className="text-theme-text-muted text-xs font-bold tracking-wider uppercase">
                {flat.length === 0
                  ? 'Nothing in the queue'
                  : `${stepNoun} ${activeIndex + 1} of ${flat.length} in the queue`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => step(-1)}
                  disabled={flat.length === 0}
                  className="btn-secondary btn-sm inline-flex items-center gap-1"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => step(1)}
                  disabled={flat.length === 0}
                  className="btn-primary btn-sm inline-flex items-center gap-1"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {flat.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={CalendarCheck}
                  title={onlyBehind && !query.trim() ? 'Nobody is behind' : 'Nothing to show'}
                  description={
                    query.trim()
                      ? `No ${axis === 'members' ? 'members' : 'requirements'} matched this search.`
                      : onlyBehind
                        ? 'Every tracked member meets their requirements as evaluated. Clear the filter to see the full roster.'
                        : classFilter !== 'all' && evaluated.length === 0
                          ? `No ${MEMBER_CLASS_LABELS[classFilter].toLowerCase()} members are tracked. Choose All to see the full roster.`
                          : 'No members or requirements are tracked.'
                  }
                />
              </div>
            ) : (
              <div className="p-4 sm:p-6">
                <div className="split-row gap-3 sm:items-start">
                  <div className="split-row-main">
                    <p className="text-theme-text-muted text-[11px] font-bold tracking-widest uppercase">
                      {activeMember
                        ? [activeMember.member.membership_type, 'member'].filter(Boolean).join(' ')
                        : requirementMeta(activeRollup?.requirement)}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2">
                      <h3 className="text-theme-text-primary text-xl font-bold">
                        {activeMember?.member.member_name ?? activeRollup?.requirement.name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${STANDING_CLASSES[detailStandingKey].pill}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${STANDING_CLASSES[detailStandingKey].dot}`}
                          aria-hidden="true"
                        />
                        {activeMember
                          ? STANDING_LABELS[activeMember.standing]
                          : activeRollup?.pct === null || activeRollup === undefined
                            ? 'Not applicable'
                            : `${activeRollup.pct}% met`}
                      </span>
                    </div>
                    <p className="text-theme-text-muted mt-1 text-sm">
                      {activeMember
                        ? `${activeMember.met} of ${activeMember.total} requirements met · ${
                            activeMember.open > 0
                              ? `${activeMember.open} open item${activeMember.open === 1 ? '' : 's'}`
                              : 'nothing outstanding'
                          }`
                        : activeRollup && activeRollup.total === 0
                          ? 'No tracked member is graded against this requirement'
                          : `${activeRollup?.met ?? 0} of ${activeRollup?.total ?? 0} members met · ${
                              activeRollup?.behind.length ?? 0
                            } behind${activeRollup?.waived ? ` · ${activeRollup.waived} on a waiver` : ''}`}
                    </p>
                  </div>
                  {activeMember && (
                    <Link
                      to={`/members/${activeMember.member.user_id}/training`}
                      className="split-row-aside btn-secondary btn-sm inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      Training record
                    </Link>
                  )}
                </div>

                {activeMember && (
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <StatTile
                      label="Met"
                      value={`${activeMember.met}/${activeMember.total}`}
                      note="of what applies to this member"
                    />
                    <StatTile
                      label="Open items"
                      value={String(activeMember.open)}
                      note="lapsed, short or nothing on file"
                    />
                    <StatTile
                      label="Standing"
                      value={activeMember.pct === null ? 'N/A' : `${activeMember.pct}%`}
                      note={STANDING_LABELS[activeMember.standing].toLowerCase()}
                    />
                  </div>
                )}

                <div className="mt-5 mb-2 flex items-center gap-2">
                  <p className="text-theme-text-muted text-[11px] font-bold tracking-widest uppercase">
                    {activeMember ? 'Requirements' : 'Members behind'}
                  </p>
                  <span className="bg-theme-surface-border h-px flex-1" aria-hidden="true" />
                </div>

                <div className="border-theme-surface-border @container overflow-hidden rounded-lg border">
                  {detailRows.length === 0 ? (
                    <p className="text-theme-text-muted p-5 text-center text-sm">
                      {activeMember
                        ? 'No requirements apply to this member.'
                        : activeRollup && activeRollup.total === 0
                          ? 'Nobody is graded against this requirement, so there is nothing to report.'
                          : 'Every member meets this requirement.'}
                    </p>
                  ) : (
                    detailRows.map((row, index) => (
                      <div key={row.key} className={`p-3 ${index > 0 ? 'border-theme-surface-border border-t' : ''}`}>
                        <div className="grid grid-cols-1 items-center gap-3 @2xl:grid-cols-[minmax(0,1.4fr)_10rem_7.5rem_minmax(0,0.85fr)]">
                          <div className="min-w-0">
                            <p className="text-theme-text-primary text-sm font-semibold">{row.title}</p>
                            <p className="text-theme-text-muted mt-0.5 text-xs">{row.sub}</p>
                          </div>
                          <div>
                            <div className="bg-theme-surface-hover h-2 overflow-hidden rounded-full">
                              <div
                                className={`h-full rounded-full ${TONE_CLASSES[row.cell.tone].bar}`}
                                style={{ width: `${Math.max(row.cell.pct, 2)}%` }}
                              />
                            </div>
                            <p className="text-theme-text-secondary mt-1 font-mono text-xs tabular-nums">
                              {row.cell.progressSpoken ? (
                                <>
                                  <span className="sr-only">{row.cell.progressSpoken}</span>
                                  <span aria-hidden="true">{row.cell.progressLabel}</span>
                                </>
                              ) : (
                                row.cell.progressLabel
                              )}
                            </p>
                            {row.cell.totalLabel && (
                              <p className="text-theme-text-muted font-mono text-xs tabular-nums">
                                {row.cell.totalLabel}
                              </p>
                            )}
                          </div>
                          <span
                            className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[row.cell.tone].pill}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${TONE_CLASSES[row.cell.tone].pip}`}
                              aria-hidden="true"
                            />
                            {TONE_LABELS[row.cell.tone]}
                          </span>
                          {row.href ? (
                            <Link
                              to={row.href}
                              className="btn-secondary btn-sm inline-flex w-fit items-center gap-1.5 @2xl:justify-self-end"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              Record
                            </Link>
                          ) : (
                            <span className="text-theme-text-muted text-xs @2xl:justify-self-end @2xl:text-right">
                              {row.cell.dateLabel}
                            </span>
                          )}
                        </div>
                        {row.cell.waiverNote && (
                          <p className="alert-info mt-2 flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
                            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {row.cell.waiverNote}
                          </p>
                        )}
                        {row.cell.overrideNote && (
                          <p className="alert-info mt-2 flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {row.cell.overrideNote}
                          </p>
                        )}
                        {row.cell.requirement?.can_override && !atStation && (
                          <ChiefOverrideControl
                            requirementId={row.cell.cell.requirement_id}
                            memberId={row.memberId}
                            memberName={row.memberName}
                            windowStart={row.cell.cell.window_start}
                            windowEnd={row.cell.cell.window_end}
                            onChanged={reload}
                          />
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Legend + provenance */}
        <div className="border-theme-surface-border bg-theme-surface-secondary text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2.5 text-xs">
          {(
            [
              CellTone.MET,
              CellTone.SHORT,
              CellTone.SOON,
              CellTone.LAPSED,
              CellTone.CATCH_UP,
              CellTone.NOT_YET_HELD,
              CellTone.EXCUSED,
            ] as const
          ).map((tone) => (
            <span key={tone} className="inline-flex items-center gap-1.5">
              <span className={`h-3 w-3 rounded-xs ${TONE_CLASSES[tone].pip}`} aria-hidden="true" />
              {TONE_LABELS[tone]}
            </span>
          ))}
          <span className="ml-auto">Generated {formatShortDateTime(matrix.generated_at, tz)}</span>
        </div>
      </div>
    </div>
  );
};

export default ComplianceMatrixTab;
