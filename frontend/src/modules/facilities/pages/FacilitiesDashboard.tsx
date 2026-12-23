/**
 * Facilities Dashboard — Landing page for the facilities module.
 *
 * Shows summary cards (total facilities, operational, overdue maintenance,
 * inspections due), an action-items list, and a quick-access facility grid.
 */

import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Building2,
  Plus,
  Printer,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Wrench,
  ArrowRight,
  Loader2,
  MapPin,
  Activity,
  Calendar,
  Search,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useFacilitiesStore } from '../store/facilitiesStore';
import { enumLabel } from '../types';
import type { Facility } from '../types';
import type { ComplianceChecklist } from '../../../services/facilitiesServices';
import CreateFacilityModal from '../components/CreateFacilityModal';
import { useTimezone } from '../../../hooks/useTimezone';
import { calendarDaysFromToday, formatDate } from '../../../utils/dateFormatting';
import { facilitiesService } from '../../../services/api';
import { useFacilitiesAccess } from '../hooks/useFacilitiesAccess';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';

const PREVIEW_ITEM_COUNT = 5;
const FACILITIES_PAGE_SIZE = 24;
// The dashboard's "Compliance deadlines" tile counts open checklists overdue
// or due through this many days ahead, and links here as ?compliance=due.
const COMPLIANCE_DUE_WINDOW_DAYS = 30;
// The cap both the checklist and the facility list endpoints put on one request.
const LIST_REQUEST_MAX = 500;

interface DueCompliance {
  checklists: ComplianceChecklist[];
  facilityNames: Map<string, string>;
}

export default function FacilitiesDashboard() {
  const navigate = useNavigate();
  const tz = useTimezone();
  const { canCreate, canManage } = useFacilitiesAccess();
  const {
    facilities,
    facilitiesTotal,
    facilityTypes,
    facilityStatuses,
    dashboardStats,
    dashboardError,
    isLoadingDashboard,
    error,
    loadDashboardStats,
    loadLookupData,
  } = useFacilitiesStore();

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [gridPage, setGridPage] = useState(0);
  const [gridResults, setGridResults] = useState<Facility[] | null>(null);
  const [gridTotal, setGridTotal] = useState(0);
  const [isGridLoading, setIsGridLoading] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // Only the exact value the tile sends turns the list on; anything else is
  // unrecognized and leaves the page as it was.
  const complianceDueOnly = searchParams.get('compliance') === 'due';
  const [dueCompliance, setDueCompliance] = useState<DueCompliance | null>(null);
  const [dueComplianceFailed, setDueComplianceFailed] = useState(false);

  useEffect(() => {
    if (!complianceDueOnly) {
      setDueCompliance(null);
      setDueComplianceFailed(false);
      return;
    }
    let active = true;
    setDueCompliance(null);
    setDueComplianceFailed(false);
    // The window is the server's, on the department's calendar, and leaves out
    // archived facilities exactly as the tile does — so it is asked for rather
    // than re-derived here. Names come from the full active-facility list
    // because the grid holds one page of it.
    void Promise.all([
      facilitiesService.getComplianceChecklists({
        is_completed: false,
        due_within_days: COMPLIANCE_DUE_WINDOW_DAYS,
        limit: LIST_REQUEST_MAX,
      }),
      facilitiesService.getFacilities({ is_archived: false, limit: LIST_REQUEST_MAX }),
    ])
      .then(([checklists, activeFacilities]) => {
        if (!active) return;
        setDueCompliance({
          checklists: [...checklists].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '')),
          facilityNames: new Map(activeFacilities.map((f) => [f.id, f.name])),
        });
      })
      .catch(() => {
        if (!active) return;
        setDueComplianceFailed(true);
        toast.error('Failed to load compliance deadlines');
      });
    return () => {
      active = false;
    };
  }, [complianceDueOnly]);

  const clearComplianceFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('compliance');
    setSearchParams(next, { replace: true });
  };

  useEffect(() => {
    void loadDashboardStats();
    void loadLookupData();
  }, [loadDashboardStats, loadLookupData]);

  useEffect(() => {
    if (error) toast.error(error);
  }, [error]);

  useEffect(() => {
    const query = searchQuery.trim();
    if (!query && gridPage === 0) {
      setGridResults(null);
      setGridTotal(0);
      setIsGridLoading(false);
      return;
    }
    let active = true;
    setIsGridLoading(true);
    const timeout = window.setTimeout(() => {
      void facilitiesService
        .getFacilitiesPage({
          is_archived: false,
          ...(query ? { search: query } : {}),
          skip: gridPage * FACILITIES_PAGE_SIZE,
          limit: FACILITIES_PAGE_SIZE,
        })
        .then((result) => {
          if (!active) return;
          setGridResults(result.items);
          setGridTotal(result.total);
          setIsGridLoading(false);
        })
        .catch(() => {
          if (!active) return;
          setGridResults([]);
          setGridTotal(0);
          setIsGridLoading(false);
          toast.error('Failed to search facilities');
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [gridPage, searchQuery]);

  const handleFacilityClick = (facility: Facility) => {
    void navigate(`/facilities/${facility.id}`);
  };

  const stats = dashboardStats;
  const displayedFacilities = gridResults ?? facilities;
  const displayedTotal = gridResults === null ? facilitiesTotal : gridTotal;
  const totalPages = Math.max(1, Math.ceil(displayedTotal / FACILITIES_PAGE_SIZE));

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <OperationsPageHeader
        icon={Building2}
        title="Facilities"
        subtitle="Manage stations, buildings, maintenance, and inspections"
        actions={
          <>
            {canManage && (
              <button
                onClick={() => void navigate('/facilities/settings')}
                className="btn-secondary flex items-center gap-2 text-sm"
              >
                <Settings className="h-4 w-4" /> Facility Settings
              </button>
            )}
            {displayedFacilities.length > 0 && (
              <button
                onClick={() =>
                  void navigate(`/facilities/print-labels?ids=${displayedFacilities.map((f) => f.id).join(',')}`)
                }
                className="btn-secondary flex items-center gap-2 text-sm"
              >
                <Printer className="h-4 w-4" />
                Print Labels
              </button>
            )}
            {canCreate && (
              <button onClick={() => setShowCreateModal(true)} className="btn-primary flex items-center gap-2 text-sm">
                <Plus className="h-4 w-4" />
                Add Facility
              </button>
            )}
          </>
        }
      />

      {complianceDueOnly && (
        <section className="card" aria-labelledby="compliance-due-heading">
          <div className="border-theme-surface-border flex flex-wrap items-center justify-between gap-2 border-b p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-500" />
              <h2 id="compliance-due-heading" className="text-theme-text-primary text-sm font-semibold">
                Compliance deadlines overdue or in the next {COMPLIANCE_DUE_WINDOW_DAYS} days
                {dueCompliance ? ` (${dueCompliance.checklists.length})` : ''}
              </h2>
            </div>
            <button
              type="button"
              onClick={clearComplianceFilter}
              className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone text-xs font-medium underline"
            >
              Hide compliance deadlines
            </button>
          </div>
          <div className="p-4">
            {dueComplianceFailed ? (
              <p className="text-theme-text-muted py-4 text-center text-sm">Failed to load compliance deadlines.</p>
            ) : !dueCompliance ? (
              <div className="flex justify-center py-4" role="status" aria-label="Loading compliance deadlines">
                <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
              </div>
            ) : dueCompliance.checklists.length === 0 ? (
              <p className="text-theme-text-muted py-4 text-center text-sm">
                No open compliance checklists are overdue or due in the next {COMPLIANCE_DUE_WINDOW_DAYS} days.
              </p>
            ) : (
              <ul className="space-y-2">
                {dueCompliance.checklists.map((checklist) => (
                  <li key={checklist.id}>
                    <button
                      type="button"
                      onClick={() => void navigate(`/facilities/${checklist.facilityId}`)}
                      className="flex w-full items-start gap-3 rounded-lg border border-amber-500/10 bg-amber-500/5 p-3 text-left"
                    >
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                      <div className="min-w-0 flex-1">
                        <p className="text-theme-text-primary truncate text-sm font-medium">
                          {checklist.checklistName}
                        </p>
                        <div className="text-theme-text-muted mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                          <span>{dueCompliance.facilityNames.get(checklist.facilityId) ?? 'Unknown facility'}</span>
                          <span>{enumLabel(checklist.complianceType)}</span>
                          {checklist.dueDate && (
                            <span
                              className={
                                (calendarDaysFromToday(checklist.dueDate, tz) ?? 0) < 0
                                  ? 'font-medium text-red-800 dark:text-red-300'
                                  : 'font-medium'
                              }
                            >
                              {(calendarDaysFromToday(checklist.dueDate, tz) ?? 0) < 0 ? 'Overdue · due ' : 'Due: '}
                              {formatDate(checklist.dueDate, tz)}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Loading, or failed with nothing to show: zeros would read as "all caught up" */}
      {dashboardError && !stats && !isLoadingDashboard ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The facilities dashboard could not be loaded, so its counts are not shown.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadDashboardStats()}>
            Try again
          </button>
        </div>
      ) : isLoadingDashboard && !stats ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      ) : (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard
              icon={Building2}
              label="Total Facilities"
              value={stats?.totalFacilities ?? 0}
              subtext={`${stats?.operationalCount ?? 0} operational`}
              color="blue"
            />
            <SummaryCard
              icon={CheckCircle2}
              label="Operational"
              value={stats?.operationalCount ?? 0}
              subtext={
                stats?.totalFacilities
                  ? `${Math.round((stats.operationalCount / stats.totalFacilities) * 100)}% of total`
                  : 'No facilities'
              }
              color="emerald"
            />
            <SummaryCard
              icon={AlertTriangle}
              label="Overdue Maintenance"
              value={stats?.overdueMaintenanceCount ?? 0}
              subtext={stats?.overdueMaintenanceCount ? 'Action required' : 'All caught up'}
              color={stats?.overdueMaintenanceCount ? 'red' : 'emerald'}
              onClick={() => void navigate('/facilities/maintenance?status=overdue')}
            />
            <SummaryCard
              icon={ClipboardCheck}
              label="Inspections Due"
              value={stats?.upcomingInspectionCount ?? 0}
              subtext={
                stats?.overdueInspectionCount
                  ? `${stats.overdueInspectionCount} overdue, the rest in 30 days`
                  : 'Next 30 days'
              }
              color={stats?.overdueInspectionCount ? 'red' : 'amber'}
              onClick={() => void navigate('/facilities/inspections?dueWithin=30')}
            />
          </div>

          {/* Action Items & Recent Activity */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Overdue Maintenance */}
            <div className="card">
              <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-500" />
                  <h2 className="text-theme-text-primary text-sm font-semibold">Overdue Maintenance</h2>
                </div>
                <button
                  onClick={() => void navigate('/facilities/maintenance?status=overdue')}
                  className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-[44px] flex items-center gap-1 text-xs transition-colors"
                >
                  View all <ArrowRight className="h-3 w-3" />
                </button>
              </div>
              <div className="p-4">
                {!stats?.overdueMaintenanceRecords?.length ? (
                  <div className="py-8 text-center">
                    <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-500" />
                    <p className="text-theme-text-muted text-sm">No overdue maintenance items</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {stats.overdueMaintenanceRecords.slice(0, PREVIEW_ITEM_COUNT).map((record) => {
                      const facilityName = record.facilityName;
                      return (
                        <div
                          key={record.id}
                          className="flex items-start gap-3 rounded-lg border border-red-500/10 bg-red-500/5 p-3"
                        >
                          <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                          <div className="min-w-0 flex-1">
                            <p className="text-theme-text-primary truncate text-sm font-medium">
                              {record.description || 'Untitled maintenance'}
                            </p>
                            <div className="text-theme-text-muted mt-0.5 flex items-center gap-2 text-xs">
                              <span>{facilityName}</span>
                              {record.dueDate && (
                                <span className="font-medium text-red-500">Due: {formatDate(record.dueDate, tz)}</span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Inspections due, missed ones first */}
            <div className="card">
              <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-amber-500" />
                  <h2 className="text-theme-text-primary text-sm font-semibold">Inspections Due</h2>
                </div>
                <button
                  onClick={() => void navigate('/facilities/inspections?dueWithin=30')}
                  className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-[44px] flex items-center gap-1 text-xs transition-colors"
                >
                  View all <ArrowRight className="h-3 w-3" />
                </button>
              </div>
              <div className="p-4">
                {!stats?.upcomingInspections?.length ? (
                  <div className="py-8 text-center">
                    <ClipboardCheck className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
                    <p className="text-theme-text-muted text-sm">No inspections overdue or due in the next 30 days</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {stats.upcomingInspections.slice(0, PREVIEW_ITEM_COUNT).map((insp) => {
                      const facilityName = insp.facilityName;
                      return (
                        <div
                          key={insp.id}
                          className="flex items-start gap-3 rounded-lg border border-amber-500/10 bg-amber-500/5 p-3"
                        >
                          <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <div className="min-w-0 flex-1">
                            <p className="text-theme-text-primary truncate text-sm font-medium">{insp.title}</p>
                            <div className="text-theme-text-muted mt-0.5 flex items-center gap-2 text-xs">
                              <span>{facilityName}</span>
                              {insp.nextInspectionDate && (
                                <span
                                  className={
                                    insp.isOverdue ? 'font-medium text-red-800 dark:text-red-300' : 'font-medium'
                                  }
                                >
                                  {insp.isOverdue ? 'Overdue · due ' : ''}
                                  {formatDate(insp.nextInspectionDate, tz)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent maintenance completions */}
          {stats?.recentActivity && stats.recentActivity.length > 0 && (
            <div className="card">
              <div className="border-theme-surface-border flex items-center gap-2 border-b p-4">
                <Activity className="text-theme-text-muted h-4 w-4" />
                <h2 className="text-theme-text-primary text-sm font-semibold">Recent Maintenance Completions</h2>
              </div>
              <div className="divide-theme-surface-border divide-y">
                {stats.recentActivity.map((record) => {
                  const facilityName = record.facilityName;
                  return (
                    <div key={record.id} className="flex items-center gap-3 px-4 py-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/10">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-theme-text-primary truncate text-sm">
                          {record.description || 'Maintenance completed'}
                        </p>
                        <p className="text-theme-text-muted text-xs">{facilityName}</p>
                      </div>
                      <span className="text-theme-text-muted shrink-0 text-xs">
                        {record.completedDate ? formatDate(record.completedDate, tz) : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Facility Grid */}
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-theme-text-primary text-lg font-semibold">All Facilities</h2>
              <div className="relative w-full sm:w-80">
                <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setGridPage(0);
                  }}
                  placeholder="Search name, number, or city"
                  aria-label="Search facilities"
                  className="form-input pl-10"
                />
              </div>
            </div>

            {isGridLoading ? (
              <div className="flex justify-center py-12" role="status" aria-label="Loading facilities">
                <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
              </div>
            ) : displayedFacilities.length === 0 ? (
              <div className="card px-4 py-12 text-center">
                <Building2 className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
                <p className="text-theme-text-muted mb-4">
                  {searchQuery
                    ? 'No facilities match your search.'
                    : canCreate
                      ? 'No facilities yet. Select Add Facility to add one.'
                      : 'No facilities yet.'}
                </p>
              </div>
            ) : (
              <div className="card-grid gap-4">
                {displayedFacilities.map((facility) => (
                  <FacilityCard key={facility.id} facility={facility} onClick={handleFacilityClick} />
                ))}
              </div>
            )}
            {displayedTotal > FACILITIES_PAGE_SIZE && (
              <nav className="mt-4 flex items-center justify-between" aria-label="Facilities pagination">
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  disabled={gridPage === 0 || isGridLoading}
                  onClick={() => setGridPage((page) => Math.max(0, page - 1))}
                >
                  Previous
                </button>
                <span className="text-theme-text-muted text-sm">
                  Page {gridPage + 1} of {totalPages} · {displayedTotal} facilities
                </span>
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  disabled={gridPage + 1 >= totalPages || isGridLoading}
                  onClick={() => setGridPage((page) => page + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </div>
        </>
      )}

      {/* Create Modal */}
      {canCreate && showCreateModal && (
        <CreateFacilityModal
          facilityTypes={facilityTypes}
          facilityStatuses={facilityStatuses}
          onClose={() => setShowCreateModal(false)}
          onCreated={(facility) => {
            setShowCreateModal(false);
            void navigate(`/facilities/${facility.id}`);
          }}
        />
      )}
    </div>
  );
}

/* ---------- Sub-components ---------- */

interface SummaryCardProps {
  icon: React.ElementType;
  label: string;
  value: number;
  subtext: string;
  color: 'blue' | 'emerald' | 'red' | 'amber';
  onClick?: () => void;
}

const COLOR_MAP: Record<string, { bg: string; icon: string }> = {
  blue: { bg: 'bg-blue-500/10', icon: 'text-blue-500' },
  emerald: { bg: 'bg-emerald-500/10', icon: 'text-emerald-500' },
  red: { bg: 'bg-red-500/10', icon: 'text-red-500' },
  amber: { bg: 'bg-amber-500/10', icon: 'text-amber-500' },
};

function SummaryCard({ icon: Icon, label, value, subtext, color, onClick }: SummaryCardProps) {
  const colors = COLOR_MAP[color] ?? { bg: 'bg-blue-500/10', icon: 'text-blue-500' };
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper onClick={onClick} className={`card p-4 text-left ${onClick ? 'cursor-pointer hover:shadow-md' : ''}`}>
      <div className="mb-3 flex items-center gap-3">
        <div className={`h-9 w-9 rounded-lg ${colors.bg} flex items-center justify-center`}>
          <Icon className={`h-5 w-5 ${colors.icon}`} />
        </div>
        <span className="text-theme-text-muted text-xs font-medium tracking-wide uppercase">{label}</span>
      </div>
      <p className="text-theme-text-primary text-2xl font-bold">{value}</p>
      <p className="text-theme-text-muted mt-1 text-xs">{subtext}</p>
    </Wrapper>
  );
}

interface FacilityCardProps {
  facility: Facility;
  onClick: (facility: Facility) => void;
}

function FacilityCard({ facility, onClick }: FacilityCardProps) {
  const address = [facility.addressLine1, facility.city, facility.state].filter(Boolean).join(', ');

  return (
    <button
      onClick={() => onClick(facility)}
      className={`card p-4 text-left transition-shadow duration-200 hover:shadow-md ${facility.isArchived ? 'border-amber-500/20 opacity-60' : 'border-theme-surface-border'}`}
    >
      <div className="mb-3 flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-500/10">
            <Building2 className="h-5 w-5 text-red-500" />
          </div>
          <div>
            <h3 className="text-theme-text-primary font-semibold">{facility.name}</h3>
            {facility.facilityNumber && <p className="text-theme-text-muted text-xs">{facility.facilityNumber}</p>}
          </div>
        </div>
        {facility.isArchived && (
          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-800 dark:text-amber-400">
            Archived
          </span>
        )}
      </div>

      {address && (
        <div className="text-theme-text-secondary mb-3 flex items-start gap-1.5 text-sm">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="line-clamp-2">{address}</span>
        </div>
      )}

      <div className="flex items-center justify-between">
        {facility.facilityType && (
          <span className="bg-theme-surface-hover text-theme-text-muted rounded-full px-2.5 py-1 text-xs">
            {facility.facilityType.name}
          </span>
        )}
        {facility.statusRecord && (
          // The status colour is the department's choice, stored as data, so it
          // cannot be trusted as text: "Operational" in its own #16a34a on a
          // tint of itself measured 2.87:1. The colour stays as a tint and a
          // dot; the label uses the theme's text colour.
          <span
            className="text-theme-text-primary inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
            style={{
              backgroundColor: facility.statusRecord.color ? `${facility.statusRecord.color}20` : undefined,
            }}
          >
            {facility.statusRecord.color && (
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: facility.statusRecord.color }}
                aria-hidden="true"
              />
            )}
            {facility.statusRecord.name}
          </span>
        )}
      </div>
    </button>
  );
}
