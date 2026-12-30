import React, { useState, useEffect } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { organizationService } from '../services/userServices';
import { useAuthStore } from '../stores/authStore';
import { isStationPage } from '../modules/stations/stationPages';
import {
  ClipboardList,
  Clock,
  Phone,
  Calendar,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Plus,
  Send,
  FileText,
  TrendingUp,
} from 'lucide-react';
import { shiftCompletionService, userService } from '../services/api';
import { useTimezone } from '../hooks/useTimezone';
import { formatCalendarDate, formatDate } from '../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../utils/errorHandling';
import { formatHours } from '../utils/hoursFormatting';
import type { ShiftCompletionReport, TraineeShiftStats } from '../types/training';
import { StarRating } from '../modules/scheduling/components/StarRating';
import { ReportContentDisplay } from '../modules/scheduling/components/ReportContentDisplay';
import { FORMER_MEMBER_LABEL, attributionName } from '../utils/memberName';
import { evaluationAverageLabel, formatEvaluationAverage } from '../utils/shiftEvaluations';
import { StatGrid } from '@/components/ux/StatGrid';
import { countOf } from '@/utils/countOf';

// ==================== Report Card ====================

const ReportCard: React.FC<{
  report: ShiftCompletionReport;
  memberMap: Record<string, string>;
}> = ({ report, memberMap }) => {
  const tz = useTimezone();
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="card overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="hover:bg-theme-surface-hover w-full p-4 text-left transition-colors"
      >
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="mb-1 flex items-center space-x-2">
              <span className="text-theme-text-primary font-medium">
                {memberMap[report.trainee_id] || FORMER_MEMBER_LABEL}
              </span>
              {report.performance_rating && (
                <StarRating value={report.performance_rating} onChange={() => {}} size="sm" />
              )}
              {report.trainee_acknowledged && <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-400" />}
            </div>
            <div className="text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="flex items-center space-x-1">
                <Calendar className="h-3 w-3" />
                <span>{formatCalendarDate(report.shift_date)}</span>
              </span>
              <span className="flex items-center space-x-1">
                <Clock className="h-3 w-3" />
                <span>{formatHours(report.hours_on_shift)}h</span>
              </span>
              {report.calls_responded > 0 && (
                <span className="flex items-center space-x-1">
                  <Phone className="h-3 w-3" />
                  <span>{report.calls_responded} calls</span>
                </span>
              )}
            </div>
          </div>
          {expanded ? (
            <ChevronUp className="text-theme-text-muted h-5 w-5" />
          ) : (
            <ChevronDown className="text-theme-text-muted h-5 w-5" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-theme-surface-border space-y-3 border-t px-4 pt-3 pb-4">
          <ReportContentDisplay report={report} />
          {report.requirements_progressed && report.requirements_progressed.length > 0 && (
            <div className="rounded-sm border border-blue-500/30 bg-blue-500/10 p-2 text-xs text-blue-700 dark:text-blue-300">
              Updated {countOf(report.requirements_progressed.length, 'pipeline requirement')}
            </div>
          )}
          <div className="text-theme-text-muted text-xs">
            Filed by:{' '}
            {attributionName(
              report.officer_id ? memberMap[report.officer_id] : null,
              report.officer_id,
              FORMER_MEMBER_LABEL
            )}{' '}
            on {formatDate(report.created_at, tz)}
          </div>
          {(report.reviewer_name || report.reviewed_by) && (
            <div className="text-theme-text-muted text-xs">
              Reviewed by: {report.reviewer_name || memberMap[report.reviewed_by || ''] || FORMER_MEMBER_LABEL}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ==================== Main Page ====================

interface SimpleUser {
  id: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
  username: string;
}

const ShiftReportPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'new' | 'filed' | 'received'>('new');
  const [filedReports, setFiledReports] = useState<ShiftCompletionReport[]>([]);
  const [receivedReports, setReceivedReports] = useState<ShiftCompletionReport[]>([]);
  const [myStats, setMyStats] = useState<TraineeShiftStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [memberMap, setMemberMap] = useState<Record<string, string>>({});
  const [schedulingEnabled, setSchedulingEnabled] = useState(true);
  // A shared station set up without Scheduling refuses the page the filing
  // form is on.
  const schedulingClosed = useAuthStore((s) =>
    Boolean(s.user?.station && !isStationPage(s.user.station.areas, '/scheduling'))
  );
  // A failed load is said, not shown as "No reports filed yet".
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acknowledging, setAcknowledging] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    void loadData();
    organizationService
      .isModuleEnabled('scheduling')
      .then((enabled) => setSchedulingEnabled(enabled))
      .catch(() => {});
  }, []);

  const loadData = async () => {
    setLoading(true);
    let failure: unknown = null;
    // A 403 means this member may not see that list, which an empty list
    // reports correctly; anything else is a failure to say so.
    const listOrEmpty = (request: Promise<ShiftCompletionReport[]>) =>
      request.catch((err: unknown) => {
        if (toAppError(err).status !== 403) failure = failure ?? err;
        return [] as ShiftCompletionReport[];
      });
    try {
      const [membersData, filedData, receivedData, statsData] = await Promise.all([
        userService.getUsers(),
        listOrEmpty(shiftCompletionService.getReportsByOfficer()),
        listOrEmpty(shiftCompletionService.getMyReports()),
        shiftCompletionService.getMyStats().catch(() => null),
      ]);

      const map: Record<string, string> = {};
      (membersData as SimpleUser[]).forEach((m) => {
        map[m.id] = m.full_name || `${m.first_name || ''} ${m.last_name || ''}`.trim() || m.username;
      });
      setMemberMap(map);
      setFiledReports(filedData);
      setReceivedReports(receivedData);
      setMyStats(statsData);
    } catch (err) {
      failure = err;
    } finally {
      setLoadError(failure ? getErrorMessage(failure, 'Could not load shift reports.') : null);
      setLoading(false);
    }
  };

  const handleAcknowledge = async (reportId: string) => {
    // A second tap while the first is in flight showed the success toast
    // and then "Failed to acknowledge report".
    if (acknowledging.has(reportId)) return;
    setAcknowledging((prev) => new Set(prev).add(reportId));
    try {
      await shiftCompletionService.acknowledgeReport(reportId);
      toast.success('Report acknowledged');
      void loadData();
    } catch {
      toast.error('Failed to acknowledge report');
    } finally {
      setAcknowledging((prev) => {
        const next = new Set(prev);
        next.delete(reportId);
        return next;
      });
    }
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-4xl py-8">
        {/* Rendered only inside Training Administration, whose section nav already
          names this page; the title stays for heading navigation only, and the
          old back link pointed at the hub the user is already on. */}
        <h2 className="sr-only">Shift Completion Reports</h2>

        {/* Stats Bar */}
        {myStats && myStats.total_reports > 0 && (
          <StatGrid columns={4} className="mb-6">
            <div className="bg-theme-surface rounded-lg p-3 text-center">
              <div className="text-theme-text-primary text-2xl font-bold">{myStats.total_reports}</div>
              <div className="text-theme-text-muted text-xs">Reports</div>
            </div>
            <div className="bg-theme-surface rounded-lg p-3 text-center">
              <div className="text-theme-text-primary text-2xl font-bold">{formatHours(myStats.total_hours)}</div>
              <div className="text-theme-text-muted text-xs">Shift Hours</div>
            </div>
            <div className="bg-theme-surface rounded-lg p-3 text-center">
              <div className="text-theme-text-primary text-2xl font-bold">{myStats.total_calls}</div>
              <div className="text-theme-text-muted text-xs">Calls</div>
            </div>
            <div className="bg-theme-surface rounded-lg p-3 text-center">
              <div className="text-theme-text-primary text-2xl font-bold">{myStats.avg_rating || '-'}</div>
              <div className="text-theme-text-muted text-xs">Avg Rating</div>
            </div>
            {(myStats.evaluation_averages ?? []).map((average) => (
              <div
                key={`${average.template_id ?? average.form_name}-${average.scale_max}`}
                className="bg-theme-surface rounded-lg p-3 text-center"
              >
                <div className="text-theme-text-primary text-2xl font-bold">{formatEvaluationAverage(average)}</div>
                <div className="text-theme-text-muted text-xs">{evaluationAverageLabel(average)}</div>
              </div>
            ))}
          </StatGrid>
        )}

        {/* Tabs */}
        <div
          className="bg-theme-surface hscroll mb-6 flex space-x-1 rounded-lg p-1"
          role="group"
          aria-label="Shift report views"
          data-mobile-scroll-region
        >
          <button
            onClick={() => setActiveTab('new')}
            className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'new'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            <Plus className="mr-1 inline h-4 w-4" /> New Report
          </button>
          <button
            onClick={() => setActiveTab('filed')}
            className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'filed'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            <FileText className="mr-1 inline h-4 w-4" /> Filed ({filedReports.length})
          </button>
          <button
            onClick={() => setActiveTab('received')}
            className={`touch:min-h-11 flex-1 rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === 'received'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
            }`}
          >
            <TrendingUp className="mr-1 inline h-4 w-4" /> My Reports ({receivedReports.length})
          </button>
        </div>

        {/* New Report — route to scheduling or manual entry */}
        {activeTab === 'new' && (
          <div className="card space-y-4 p-8 text-center">
            <ClipboardList className="mx-auto h-12 w-12 text-red-500" />
            <h2 className="text-theme-text-primary text-lg font-semibold">File Shift Completion Report</h2>
            {schedulingEnabled && schedulingClosed ? (
              <p className="text-theme-text-secondary mx-auto max-w-md text-sm">
                Shift reports are filed from Scheduling, which this station does not open. File it from your own phone
                or computer, or at a station that has Scheduling.
              </p>
            ) : schedulingEnabled ? (
              <>
                <p className="text-theme-text-secondary mx-auto max-w-md text-sm">
                  File shift reports from Scheduling: pick a shift, confirm hours and calls for the crew, and evaluate
                  trainees in one form.
                </p>
                <Link
                  to="/scheduling?tab=shift-reports&view=create"
                  className="btn-primary inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium"
                >
                  <Send className="h-4 w-4" />
                  Go to Shift Reports
                </Link>
              </>
            ) : (
              <>
                <p className="text-theme-text-secondary mx-auto max-w-md text-sm">
                  Log shift hours, calls, and evaluations for your crew members. Hours and calls will be credited to
                  each selected member.
                </p>
                <Link
                  to="/training/log-shift"
                  className="btn-primary inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium"
                >
                  <Send className="h-4 w-4" />
                  Log Shift Report
                </Link>
              </>
            )}
          </div>
        )}

        {/* Filed Reports */}
        {loadError && !loading && (
          <div className="alert-danger mb-4 flex flex-wrap items-center justify-between gap-3" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={() => void loadData()} className="btn-secondary">
              Retry
            </button>
          </div>
        )}

        {activeTab === 'filed' && (
          <div className="space-y-3">
            {loading ? (
              <div className="py-12 text-center">
                <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-red-500" />
              </div>
            ) : filedReports.length === 0 && !loadError ? (
              <div className="bg-theme-surface rounded-lg py-12 text-center">
                <ClipboardList className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
                <p className="text-theme-text-muted">No reports filed yet.</p>
              </div>
            ) : (
              filedReports.map((r) => <ReportCard key={r.id} report={r} memberMap={memberMap} />)
            )}
          </div>
        )}

        {/* Received Reports (trainee view) */}
        {activeTab === 'received' && (
          <div className="space-y-3">
            {loading ? (
              <div className="py-12 text-center">
                <div className="inline-block h-8 w-8 animate-spin rounded-full border-b-2 border-red-500" />
              </div>
            ) : receivedReports.length === 0 && !loadError ? (
              <div className="bg-theme-surface rounded-lg py-12 text-center">
                <TrendingUp className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
                <p className="text-theme-text-muted">No shift reports about you yet.</p>
              </div>
            ) : (
              receivedReports.map((r) => (
                <div key={r.id}>
                  <ReportCard report={r} memberMap={memberMap} />
                  {!r.trainee_acknowledged && (
                    <div className="mt-1 flex justify-end">
                      <button
                        onClick={() => {
                          void handleAcknowledge(r.id);
                        }}
                        disabled={acknowledging.has(r.id)}
                        className="btn-success rounded-sm px-3 py-1 text-xs"
                      >
                        Acknowledge
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ShiftReportPage;
