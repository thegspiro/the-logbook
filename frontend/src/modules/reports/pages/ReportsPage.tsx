/**
 * Reports Page
 *
 * Central hub for viewing and generating departmental reports.
 * Report types are listed in REPORT_CARDS, with export,
 * period comparison, and saved report functionality.
 */

import React, { useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import { DialogPanel } from '../../../components/ux/DialogPanel';
import {
  FileText,
  Calendar as CalendarIcon,
  Users,
  TrendingUp,
  Download,
  Filter,
  AlertCircle,
  X,
  Loader2,
  ClipboardList,
  BarChart3,
  Briefcase,
  Building,
  Shield,
  Truck,
  Package,
  Award,
  PhoneCall,
  GitCompareArrows,
  UserPlus,
} from 'lucide-react';
import { HelpLink } from '../../../components/HelpLink';
import { useTimezone } from '../../../hooks/useTimezone';
import { addCalendarDays, calendarDaysBetween, formatCalendarDate } from '../../../utils/dateFormatting';
import { useRanks } from '../../../hooks/useRanks';
import { useAuthStore } from '../../../stores/authStore';
import { useReportsStore } from '../store/reportsStore';
import type { ReportCardDefinition, ReportData, ReportExportSource, DatePreset } from '../types';
import { ExportControls } from '../components/ExportControls';
import { ReportContentBoundary } from '../components/ReportContentBoundary';
import {
  MemberRosterRenderer,
  getMemberRosterExportData,
  TrainingSummaryRenderer,
  getTrainingSummaryExportData,
  EventAttendanceRenderer,
  getEventAttendanceExportData,
  TrainingProgressRenderer,
  getTrainingProgressExportData,
  AnnualTrainingRenderer,
  getAnnualTrainingExportData,
  AdminHoursRenderer,
  getAdminHoursExportData,
  PositionHoursRenderer,
  getPositionHoursExportData,
  EventRequirementsRenderer,
  getEventRequirementsExportData,
  DepartmentOverviewRenderer,
  getDepartmentOverviewExportData,
  CertExpirationRenderer,
  getCertExpirationExportData,
  ApparatusStatusRenderer,
  getApparatusStatusExportData,
  InventoryStatusRenderer,
  getInventoryStatusExportData,
  ComplianceStatusRenderer,
  getComplianceStatusExportData,
  CallVolumeRenderer,
  getCallVolumeExportData,
  PipelineOverviewRenderer,
  getPipelineOverviewExportData,
} from '../components/renderers';
import type {
  MemberRosterReport,
  TrainingSummaryReport,
  EventAttendanceReport,
  TrainingProgressReport,
  AnnualTrainingReport,
  AdminHoursReport,
  PositionHoursReport,
  EventRequirementsReport,
  DepartmentOverviewReport,
  CertExpirationReport,
  ApparatusStatusReport,
  InventoryStatusReport,
  ComplianceStatusReport,
  CallVolumeReport,
  PipelineOverviewReport,
} from '../types';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';

// ============================================================================
// Report type → API mapping
// ============================================================================

const REPORT_TYPE_MAP: Record<string, string> = {
  'member-roster': 'member_roster',
  'training-summary': 'training_summary',
  'event-attendance': 'event_attendance',
  'training-progress': 'training_progress',
  'annual-training': 'annual_training',
  'admin-hours': 'admin_hours',
  'position-hours': 'position_hours',
  'event-requirements': 'event_requirements',
  'department-overview': 'department_overview',
  'certification-expiration': 'certification_expiration',
  'apparatus-status': 'apparatus_status',
  'inventory-status': 'inventory_status',
  'compliance-status': 'compliance_status',
  'call-volume': 'call_volume',
  'pipeline-overview': 'pipeline_overview',
};

// ============================================================================
// Icon mapping
// ============================================================================

const ICON_MAP: Record<string, React.ElementType> = {
  Users,
  TrendingUp,
  CalendarIcon,
  ClipboardList,
  BarChart3,
  Briefcase,
  Building,
  Shield,
  Truck,
  Package,
  Award,
  PhoneCall,
  UserPlus,
};

// ============================================================================
// Report definitions
// ============================================================================

const REPORT_CARDS: ReportCardDefinition[] = [
  {
    id: 'member-roster',
    title: 'Member Roster',
    description: 'Every member, active and inactive, with email, rank, station, and roles',
    icon: 'Users',
    category: 'member',
  },
  {
    id: 'training-summary',
    title: 'Training & Program Progress Summary',
    description:
      'Training hours and course completion by member and course, and training-program progress by requirement — not requirement compliance',
    icon: 'TrendingUp',
    category: 'training',
    usesDateRange: true,
  },
  {
    id: 'event-attendance',
    title: 'Event Attendance',
    description: 'RSVPs and attendance for each event in the reporting period',
    icon: 'CalendarIcon',
    category: 'event',
    usesDateRange: true,
  },
  {
    id: 'training-progress',
    title: 'Training Progress',
    description: "Each member's progress through their training programs and requirements",
    icon: 'ClipboardList',
    category: 'training',
  },
  {
    id: 'annual-training',
    title: 'Annual Training Report',
    description: 'Training hours, shift experience, calls, and performance ratings for each active member',
    icon: 'BarChart3',
    category: 'training',
    usesDateRange: true,
  },
  {
    id: 'admin-hours',
    title: 'Admin Hours Report',
    description: 'Administrative hours logged by members, broken down by category',
    icon: 'Briefcase',
    category: 'admin',
    usesDateRange: true,
  },
  {
    id: 'event-requirements',
    title: 'Event Attendance Requirements',
    description:
      "Each member's check-ins against their event attendance requirements, such as 3 community outreach events a year, with the events that counted",
    icon: 'CalendarIcon',
    category: 'compliance',
    usesDateRange: true,
  },
  {
    id: 'department-overview',
    title: 'Department Overview',
    description: 'Department totals for members, training, events, and open action items',
    icon: 'Building',
    category: 'compliance',
    usesDateRange: true,
  },
  {
    id: 'certification-expiration',
    title: 'Certification Expiration',
    description: "Every member's certifications and expiration dates, flagging expired and expiring ones",
    icon: 'Award',
    category: 'compliance',
  },
  {
    id: 'compliance-status',
    title: 'Program Requirement Progress',
    description:
      "Each member's progress on training requirements through their training programs, with outstanding items and upcoming deadlines — not requirement compliance",
    icon: 'Shield',
    category: 'compliance',
  },
  {
    id: 'apparatus-status',
    title: 'Fleet / Apparatus Status',
    description: 'Vehicle status, inspection due dates, mileage, and open work orders',
    icon: 'Truck',
    category: 'operations',
  },
  {
    id: 'inventory-status',
    title: 'Inventory Status',
    description: 'Stock levels, assigned equipment, and low-stock alerts',
    icon: 'Package',
    category: 'operations',
  },
  {
    id: 'call-volume',
    title: 'Incident / Call Volume',
    description: 'Call volume trends, incident type breakdown, and peak activity',
    icon: 'PhoneCall',
    category: 'operations',
    usesDateRange: true,
  },
  {
    id: 'position-hours',
    title: 'Hours by Position',
    description: "Each member's credited shift hours, shifts, and calls by the seat they held",
    icon: 'Truck',
    category: 'operations',
    usesDateRange: true,
  },
  {
    id: 'pipeline-overview',
    title: 'Pipeline Overview',
    description: 'Applicants in the prospective member pipeline, by stage, year, and referral source',
    icon: 'UserPlus',
    category: 'member',
    usesDateRange: true,
  },
];

const CATEGORIES = [
  { id: 'all', label: 'All Reports' },
  { id: 'member', label: 'Member' },
  { id: 'training', label: 'Training' },
  { id: 'event', label: 'Events' },
  { id: 'admin', label: 'Admin' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'operations', label: 'Operations' },
];

const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'this-year', label: 'This Year' },
  { id: 'last-year', label: 'Last Year' },
  { id: 'this-quarter', label: 'This Quarter' },
  { id: 'last-quarter', label: 'Last Quarter' },
  { id: 'last-90', label: 'Last 90 Days' },
  { id: 'last-30', label: 'Last 30 Days' },
  { id: 'custom', label: 'Custom' },
];

// ============================================================================
// Component
// ============================================================================

/** "Jan 1, 2026 — Mar 31, 2026", or the half of it the report was run with. */
const periodLabel = (start: string, end: string): string => {
  if (start && end) return `${formatCalendarDate(start)} — ${formatCalendarDate(end)}`;
  if (start) return `From ${formatCalendarDate(start)}`;
  if (end) return `Through ${formatCalendarDate(end)}`;
  return 'All dates';
};

const BACKWARDS_PERIOD = 'The end date is before the start date.';

// ---- Export data resolver ----
function getExportData(data: ReportData, reportType: string) {
  const exportMap: Record<
    string,
    (d: ReportData) => { rows: Array<Record<string, unknown>>; columns: Array<{ key: string; header: string }> }
  > = {
    member_roster: (d) => getMemberRosterExportData(d as MemberRosterReport),
    training_summary: (d) => getTrainingSummaryExportData(d as TrainingSummaryReport),
    event_attendance: (d) => getEventAttendanceExportData(d as EventAttendanceReport),
    training_progress: (d) => getTrainingProgressExportData(d as TrainingProgressReport),
    annual_training: (d) => getAnnualTrainingExportData(d as AnnualTrainingReport),
    admin_hours: (d) => getAdminHoursExportData(d as AdminHoursReport),
    position_hours: (d) => getPositionHoursExportData(d as PositionHoursReport),
    event_requirements: (d) => getEventRequirementsExportData(d as EventRequirementsReport),
    department_overview: (d) => getDepartmentOverviewExportData(d as DepartmentOverviewReport),
    certification_expiration: (d) => getCertExpirationExportData(d as CertExpirationReport),
    apparatus_status: (d) => getApparatusStatusExportData(d as ApparatusStatusReport),
    inventory_status: (d) => getInventoryStatusExportData(d as InventoryStatusReport),
    compliance_status: (d) => getComplianceStatusExportData(d as ComplianceStatusReport),
    call_volume: (d) => getCallVolumeExportData(d as CallVolumeReport),
    pipeline_overview: (d) => getPipelineOverviewExportData(d as PipelineOverviewReport),
  };

  const fn = exportMap[reportType];
  if (!fn) return { rows: [], columns: [] };
  const exported = fn(data);
  // Each helper hands back the report's own list (`entries`, `members`,
  // ...) as its rows, so a report body without that list would reach
  // ExportControls as undefined; export nothing rather than crash.
  return { ...exported, rows: Array.isArray(exported.rows) ? exported.rows : [] };
}

/**
 * The export buttons for one report. The file is built on the server from
 * *source*; the page's own export rows only decide whether there is anything
 * to download. Computed where a malformed body can be contained: each helper
 * reads its report's own shape, and one that throws must not take the page
 * down with it (ReportContentBoundary around it).
 */
const ReportExport: React.FC<{
  title: string;
  data: ReportData;
  reportType: string;
  source: ReportExportSource | null;
}> = ({ title, data, reportType, source }) => {
  const exportData = getExportData(data, reportType);
  return <ExportControls reportTitle={title} source={source} disabled={exportData.rows.length === 0} />;
};

/** The dates a report says it covers, or null when it says neither. */
const reportedPeriod = (data: ReportData | null): { start: string; end: string } | null => {
  if (!data) return null;
  const { period_start: start, period_end: end } = data as { period_start?: string | null; period_end?: string | null };
  return start || end ? { start: start ?? '', end: end ?? '' } : null;
};

/** A saved report's filters without the ones that choose its dates. */
const DATE_FILTERS = new Set(['period', 'start_date', 'end_date', 'year']);
const narrowingFilters = (filters: Record<string, unknown> | null): Record<string, unknown> | null =>
  filters && Object.fromEntries(Object.entries(filters).filter(([name]) => !DATE_FILTERS.has(name)));

export const ReportsPage: React.FC = () => {
  const tz = useTimezone();
  const { formatRank } = useRanks();
  const canSetUpEvaluations = useAuthStore(
    (state) => state.checkPermission('evaluations.configure') || state.checkPermission('evaluations.manage')
  );

  const {
    generatingReportType,
    activeReportData,
    activeReportType,
    activeReportLabel,
    activeReportFilters,
    activeReportExport,
    datePreset,
    startDate,
    endDate,
    selectedCategory,
    comparisonData,
    comparisonPeriod,
    comparing,
    comparisonError,
    error,
    generateReport,
    clearActiveReport,
    setDatePreset,
    setCustomDates,
    setSelectedCategory,
    setError,
    generateComparisonReport,
    clearComparison,
    availableReports,
    fetchAvailableReports,
  } = useReportsStore();

  // W72: the cards are a fixed list, but /available is what drops a report the
  // caller lacks the source permission for (RPT-3). Without it the chief was
  // offered the Admin Hours Report and refused on Generate. Until it loads, or
  // if it fails, every card shows and the server still refuses as before.
  useEffect(() => {
    void fetchAvailableReports();
  }, [fetchAvailableReports]);
  // The store's first dates are worked out before the department's time zone is
  // known; near midnight, or New Year, they can be a day or a year out.
  useEffect(() => {
    if (datePreset !== 'custom') setDatePreset(datePreset, tz);
  }, [datePreset, setDatePreset, tz]);

  // Calendar dates as YYYY-MM-DD sort as text.
  const periodIsBackwards = Boolean(startDate && endDate && endDate < startDate);

  const offered = useMemo(
    () => (availableReports.length > 0 ? new Set(availableReports.map((r) => r.id)) : null),
    [availableReports]
  );

  const filteredReports = useMemo(
    () =>
      REPORT_CARDS.filter(
        (r) =>
          (selectedCategory === 'all' || r.category === selectedCategory) &&
          (!offered || offered.has(REPORT_TYPE_MAP[r.id] ?? ''))
      ),
    [selectedCategory, offered]
  );

  // Find the active card definition
  const activeCard = useMemo(
    () => REPORT_CARDS.find((r) => REPORT_TYPE_MAP[r.id] === activeReportType),
    [activeReportType]
  );

  const handleGenerateReport = async (card: ReportCardDefinition) => {
    const reportType = REPORT_TYPE_MAP[card.id];
    if (!reportType) return;
    if (card.usesDateRange && periodIsBackwards) {
      // Nothing falls in it: the empty report would read as no activity.
      setError(`${BACKWARDS_PERIOD} Correct the reporting period and try again.`);
      return;
    }

    const params: { report_type: string; start_date?: string; end_date?: string } = {
      report_type: reportType,
    };

    if (card.usesDateRange && startDate) {
      params.start_date = startDate;
    }
    if (card.usesDateRange && endDate) {
      params.end_date = endDate;
    }

    try {
      await generateReport(params);
    } catch {
      // Error is already set in store
    }
  };

  // The period the open report was run for, not the picker's current dates. A
  // blank date is omitted from the request and the report runs open-ended, so
  // there is no previous period of the same length to step back to. A saved
  // report's dates are settled on the server when it runs, so its period is the
  // one the server reports in the result.
  const reported = activeReportLabel ? reportedPeriod(activeReportData) : null;
  const reportStart = reported?.start ?? activeReportExport?.start_date ?? '';
  const reportEnd = reported?.end ?? activeReportExport?.end_date ?? '';
  const comparablePeriodDays = calendarDaysBetween(reportEnd, reportStart);

  const handleComparePreviousPeriod = () => {
    if (!activeCard || !activeReportType || comparablePeriodDays === null) return;

    // The previous period of the same length, worked out on calendar dates:
    // read back through the department's zone, an instant a millisecond
    // before the start is already the start day east of UTC.
    const days = comparablePeriodDays;
    const prevEnd = addCalendarDays(reportStart, -1);
    const filters = narrowingFilters(activeReportFilters);

    void generateComparisonReport({
      report_type: activeReportType,
      start_date: addCalendarDays(prevEnd, -days),
      end_date: prevEnd,
      ...(filters && Object.keys(filters).length > 0 ? { filters } : {}),
    });
  };

  const handlePresetChange = (preset: DatePreset) => {
    setDatePreset(preset, tz);
    if (preset === 'custom') {
      // Keep current dates
    }
  };

  // ---- Report content renderer ----
  const renderReportContent = (data: ReportData, reportType: string) => {
    switch (reportType) {
      case 'member_roster':
        return <MemberRosterRenderer data={data as MemberRosterReport} />;
      case 'training_summary':
        return <TrainingSummaryRenderer data={data as TrainingSummaryReport} />;
      case 'event_attendance':
        return <EventAttendanceRenderer data={data as EventAttendanceReport} />;
      case 'training_progress':
        return <TrainingProgressRenderer data={data as TrainingProgressReport} />;
      case 'annual_training':
        return <AnnualTrainingRenderer data={data as AnnualTrainingReport} formatRank={formatRank} />;
      case 'admin_hours':
        return <AdminHoursRenderer data={data as AdminHoursReport} />;
      case 'position_hours':
        return <PositionHoursRenderer data={data as PositionHoursReport} />;
      case 'event_requirements':
        return <EventRequirementsRenderer data={data as EventRequirementsReport} />;
      case 'department_overview':
        return <DepartmentOverviewRenderer data={data as DepartmentOverviewReport} />;
      case 'certification_expiration':
        return <CertExpirationRenderer data={data as CertExpirationReport} />;
      case 'apparatus_status':
        return <ApparatusStatusRenderer data={data as ApparatusStatusReport} />;
      case 'inventory_status':
        return <InventoryStatusRenderer data={data as InventoryStatusReport} />;
      case 'compliance_status':
        return <ComplianceStatusRenderer data={data as ComplianceStatusReport} />;
      case 'call_volume':
        return <CallVolumeRenderer data={data as CallVolumeReport} />;
      case 'pipeline_overview':
        return <PipelineOverviewRenderer data={data as PipelineOverviewReport} />;
      default:
        return (
          <pre className="text-theme-text-secondary max-h-[50dvh] overflow-auto text-sm whitespace-pre-wrap">
            {JSON.stringify(data, null, 2)}
          </pre>
        );
    }
  };

  const closeModal = () => {
    clearActiveReport();
    clearComparison();
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl">
        <AdminPageHeader
          title="Reports"
          description="Run department reports and export them to CSV, Excel or PDF"
          actions={
            <>
              <Link to="/reports/saved" className="btn-secondary inline-flex items-center text-sm">
                Saved reports
              </Link>
              {canSetUpEvaluations && (
                <Link to="/reports/evaluations" className="btn-secondary inline-flex items-center text-sm">
                  Member evaluations
                </Link>
              )}
              <HelpLink
                topic="reports"
                variant="icon"
                tooltip="Select Generate Report on a card. Filter by category, set the reporting period for Date Range reports, then export to CSV, Excel or PDF."
                tooltipPosition="left"
              />
            </>
          }
          className="mb-8"
        />

        {/* Category Filter */}
        <div className="mb-6 flex items-center space-x-2">
          <Filter className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((category) => (
              <button
                key={category.id}
                onClick={() => setSelectedCategory(category.id)}
                className={`btn-md focus:ring-theme-focus-ring font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                  selectedCategory === category.id
                    ? 'bg-red-800 text-white'
                    : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
                }`}
              >
                {category.label}
              </button>
            ))}
          </div>
        </div>

        {/* Date Range Picker */}
        <div className="card-secondary mb-6 p-4">
          <div className="mb-3 flex items-center space-x-2">
            <CalendarIcon className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
            <span className="text-theme-text-secondary text-sm font-medium">Reporting Period</span>
            <span className="text-theme-text-muted text-xs">(applies to reports marked Date Range)</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() => handlePresetChange(preset.id)}
                className={`btn-sm focus:ring-theme-focus-ring text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden ${
                  datePreset === preset.id
                    ? 'bg-red-800 text-white'
                    : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
                }`}
              >
                {preset.label}
              </button>
            ))}

            {/* Full width on a phone, inline beside the presets from `sm` up.
                Two date inputs plus the "to" cannot fit beside a wrapped preset
                row at 390px: the second one ran to 403px, off the edge of the
                screen, so the custom range could be started and not finished.
                `min-w-0` is what lets a date input actually shrink — its
                intrinsic width otherwise keeps the row wider than its flex
                parent. From `sm` up the width is fixed: `form-input-sm` carries
                `w-full`, which on a `flex-none` item resolved to the whole
                row and pushed the end date ~180px off a tablet screen. */}
            <div className="flex w-full items-center gap-2 sm:ml-2 sm:w-auto">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setCustomDates(e.target.value, endDate)}
                className="form-input-sm min-w-0 flex-1 sm:w-40 sm:flex-none"
                aria-label="Reporting period start date"
              />
              <span className="text-theme-text-muted text-sm">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setCustomDates(startDate, e.target.value)}
                className="form-input-sm min-w-0 flex-1 sm:w-40 sm:flex-none"
                aria-label="Reporting period end date"
              />
            </div>
          </div>
          {periodIsBackwards && (
            <p className="text-theme-alert-danger-text mt-2 text-sm" role="alert">
              {BACKWARDS_PERIOD}
            </p>
          )}
        </div>

        {/* Error Banner */}
        {error && !activeCard && (
          <div
            className="border-theme-alert-danger-border bg-theme-alert-danger-bg mb-6 rounded-lg border p-4"
            role="alert"
          >
            <div className="flex items-start space-x-3">
              <AlertCircle className="text-theme-alert-danger-icon mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="flex-1">
                <p className="text-theme-alert-danger-text text-sm">{error}</p>
              </div>
              <button
                onClick={() => setError(null)}
                className="text-theme-alert-danger-icon hover:text-theme-alert-danger-title"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Reports Grid */}
        <div className="card-grid gap-6 [--card-grid-min:18rem]">
          {filteredReports.map((report) => {
            const Icon = ICON_MAP[report.icon] ?? FileText;
            const isGenerating = generatingReportType === REPORT_TYPE_MAP[report.id];
            return (
              <div
                key={report.id}
                className="card-secondary hover:bg-theme-surface hover:border-theme-surface-border cursor-pointer p-6 backdrop-blur-xs transition"
              >
                <div className="mb-4 flex items-start justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-red-600/20">
                    <Icon className="h-6 w-6 text-red-500" aria-hidden="true" />
                  </div>
                  {report.usesDateRange && (
                    <span className="rounded-sm bg-blue-500/20 px-2 py-1 text-xs font-medium text-blue-900 dark:text-blue-300">
                      Date Range
                    </span>
                  )}
                </div>

                <h2 className="text-theme-text-primary mb-2 text-lg font-semibold">{report.title}</h2>
                <p className="text-theme-text-secondary mb-4 text-sm">{report.description}</p>

                {/* aria-disabled rather than disabled: a disabled button drops
                    focus to <body>, so the results dialog would record <body>
                    as its opener and have nowhere to return focus on close. */}
                <button
                  type="button"
                  aria-disabled={isGenerating}
                  className="btn-primary flex w-full items-center justify-center space-x-2 text-sm font-medium aria-disabled:cursor-wait aria-disabled:opacity-70"
                  onClick={() => {
                    if (isGenerating) return;
                    void handleGenerateReport(report);
                  }}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Generating…</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Generate Report</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Empty State */}
        {filteredReports.length === 0 && (
          <div className="py-12 text-center">
            <FileText className="text-theme-text-muted mx-auto mb-4 h-16 w-16" aria-hidden="true" />
            <h2 className="text-theme-text-primary mb-2 text-xl font-semibold">No reports found</h2>
            <p className="text-theme-text-muted">Try selecting a different category</p>
          </div>
        )}

        {/* Info Banner */}
        <div className="border-theme-alert-info-border bg-theme-alert-info-bg mt-8 rounded-lg border p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="text-theme-alert-info-icon mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-theme-alert-info-title mb-1 text-sm font-medium">How Reports Work</h2>
              <p className="text-theme-alert-info-text text-sm">
                Reports use live data. Reports marked Date Range cover the reporting period above. Export any report to
                CSV, Excel or PDF, and use Compare in an open report to see the previous period of the same length below
                it.
              </p>
            </div>
          </div>
        </div>

        {/* Report Results Modal */}
        {activeCard && activeReportData && activeReportType && (
          <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel
                onClose={closeModal}
                className="relative w-full max-w-5xl"
                role="dialog"
                aria-modal="true"
                aria-labelledby="report-results-title"
              >
                {/* Modal header */}
                <div className="px-6 pt-5 pb-4">
                  <div className="split-row mb-4 gap-3 sm:items-start">
                    <div className="split-row-main flex items-center space-x-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-600/20">
                        {React.createElement(ICON_MAP[activeCard.icon] ?? FileText, {
                          className: 'w-5 h-5 text-red-500',
                          'aria-hidden': true,
                        })}
                      </div>
                      <div>
                        <h2 id="report-results-title" className="text-theme-text-primary text-lg font-medium">
                          {activeCard.title}
                        </h2>
                        {activeReportLabel ? (
                          <p className="text-theme-text-muted mt-0.5 text-xs">Saved report: {activeReportLabel}</p>
                        ) : (
                          activeCard.usesDateRange && (
                            <p className="text-theme-text-muted mt-0.5 text-xs">
                              {periodLabel(reportStart, reportEnd)}
                            </p>
                          )
                        )}
                      </div>
                    </div>
                    <div className="split-row-aside flex flex-wrap items-center gap-2">
                      {/* Export Controls */}
                      <ReportContentBoundary resetKey={activeReportData} fallback={null}>
                        <ReportExport
                          title={activeReportLabel ?? activeCard.title}
                          data={activeReportData}
                          reportType={activeReportType}
                          source={activeReportExport}
                        />
                      </ReportContentBoundary>
                      {activeCard.usesDateRange && !comparisonData && (
                        <>
                          <button
                            type="button"
                            onClick={handleComparePreviousPeriod}
                            disabled={comparing || comparablePeriodDays === null}
                            aria-describedby={comparablePeriodDays === null ? 'report-compare-unavailable' : undefined}
                            className="bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden disabled:opacity-50"
                          >
                            <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
                            {comparing ? 'Comparing…' : 'Compare'}
                          </button>
                          {comparablePeriodDays === null && (
                            <p id="report-compare-unavailable" className="text-theme-text-muted w-full text-xs">
                              Compare needs a report run with both a start and an end date.
                            </p>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={closeModal}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone"
                        aria-label="Close report"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Main report content */}
                  <ReportContentBoundary resetKey={activeReportData}>
                    {renderReportContent(activeReportData, activeReportType)}
                  </ReportContentBoundary>

                  {comparisonError && (
                    <div className="alert-danger mt-6" role="alert">
                      <p className="text-theme-alert-danger-text text-sm">{comparisonError}</p>
                    </div>
                  )}

                  {/* Comparison section */}
                  {comparisonData && comparisonPeriod && (
                    <div className="border-theme-surface-border mt-6 border-t pt-6">
                      <div className="split-row mb-3 gap-3 sm:items-center">
                        <h3 className="split-row-main text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
                          <GitCompareArrows className="h-4 w-4" />
                          Previous Period: {formatCalendarDate(comparisonPeriod.start)} —{' '}
                          {formatCalendarDate(comparisonPeriod.end)}
                        </h3>
                        <button
                          type="button"
                          onClick={clearComparison}
                          className="split-row-aside text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 text-xs"
                        >
                          Remove comparison
                        </button>
                      </div>
                      <ReportContentBoundary resetKey={comparisonData}>
                        {renderReportContent(comparisonData, activeReportType)}
                      </ReportContentBoundary>
                    </div>
                  )}
                </div>

                {/* Modal footer */}
                <div className="border-theme-surface-border flex justify-end border-t px-6 py-4">
                  <button
                    onClick={closeModal}
                    className="bg-theme-surface hover:bg-theme-surface-hover text-theme-text-primary focus:ring-theme-focus-ring touch:min-h-11 rounded-lg px-4 py-2 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden"
                  >
                    Close
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportsPage;
