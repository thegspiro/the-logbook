/**
 * Compliance Officer Dashboard
 *
 * Comprehensive compliance management view with:
 * - Annual compliance report with executive summary
 * - ISO/FSRS readiness scoring by category
 * - NFPA 1401 record completeness validation
 * - Formal compliance attestation workflow
 * - Compliance forecast integration
 *
 * Lazy-loaded as a tab in TrainingAdminPage.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import { useAuthStore } from '../stores/authStore';
import { STANDING_TEXT_COLORS } from '../constants/enums';
import type { Standing } from '../constants/enums';
import { COMPLIANCE_CONFIG_HREF, COMPLIANCE_CONFIG_PERMISSIONS } from '../components/training/trainingAdminAreas';
import {
  Shield,
  FileText,
  CheckCircle,
  AlertTriangle,
  Download,
  ClipboardCheck,
  BarChart3,
  Loader2,
  XCircle,
  Users,
  Award,
  TrendingUp,
  Settings,
} from 'lucide-react';
import { complianceOfficerService, reportExportService } from '../services/trainingServices';
import { formatCalendarDate, formatDate } from '../utils/dateFormatting';
import { formatHours, formatHoursExact, sumHoursToQuarter } from '../utils/hoursFormatting';
import { getErrorMessage } from '../utils/errorHandling';
import { expectArray } from '../utils/asArray';
import { isForecastReport } from '../utils/complianceForecast';
import { useTimezone } from '../hooks/useTimezone';
import type {
  ISOReadiness,
  AnnualComplianceReport,
  RecordCompleteness,
  ReportStanding,
  ComplianceAttestation,
  ComplianceForecastAverage,
  ComplianceForecastReport,
} from '../types/training';
import { refuseFileAtStation } from '@/utils/stationFiles';

/*
 * Every section on this dashboard reports a figure an officer acts on — a
 * compliance percentage, an ISO readiness score, a forecast — so a response
 * that is not its declared shape (a captive portal's HTML page answering 200)
 * is verified here and sent to the section's own error message. Substituting
 * empty values would print "0% compliant" as though it were measured, and
 * reading the body unchecked took the whole Training hub down instead.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isAnnualReport = (value: unknown): value is AnnualComplianceReport => {
  if (!isRecord(value)) return false;
  const summary = value.executive_summary;
  const adminHours = value.admin_hours_summary;
  return (
    isRecord(summary) &&
    // Null is a real answer: no member is graded against any requirement.
    (typeof summary.overall_compliance_pct === 'number' || summary.overall_compliance_pct === null) &&
    Array.isArray(value.member_compliance) &&
    Array.isArray(value.requirement_analysis) &&
    isRecord(adminHours) &&
    Array.isArray(adminHours.by_category) &&
    [
      'effectiveness_summary',
      'instructor_summary',
      'recertification_summary',
      'multi_agency_summary',
      'record_completeness',
    ].every((key) => isRecord(value[key]))
  );
};

type ActiveSection = 'annual-report' | 'iso-readiness' | 'record-completeness' | 'attestations' | 'forecast';

interface ComplianceOfficerDashboardProps {
  // Section is driven by the parent Training Admin Hub's tab bar so the two
  // stay in sync with the ?tab= URL param. Falls back to the annual report
  // when an unrecognized tab id is supplied.
  activeTab?: string;
}

const KNOWN_SECTIONS: ActiveSection[] = [
  'annual-report',
  'iso-readiness',
  'record-completeness',
  'attestations',
  'forecast',
];

const ComplianceOfficerDashboard: React.FC<ComplianceOfficerDashboardProps> = ({ activeTab }) => {
  const navigate = useNavigate();
  // The hub admits `training.manage`; the configuration page does not, so a
  // training officer without either of these is not shown a way into it.
  const canConfigure = useAuthStore((s) => COMPLIANCE_CONFIG_PERMISSIONS.some((p) => s.checkPermission(p)));
  const activeSection: ActiveSection =
    activeTab && (KNOWN_SECTIONS as string[]).includes(activeTab) ? (activeTab as ActiveSection) : 'annual-report';

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Configure action — section selection is handled by the admin hub tabs */}
      {canConfigure && (
        <div className="mb-6 flex justify-end">
          <button
            onClick={() => void navigate(COMPLIANCE_CONFIG_HREF)}
            className="bg-theme-input-bg text-theme-text-secondary hover:bg-theme-surface-hover flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
            title="Compliance Settings"
          >
            <Settings className="h-4 w-4" />
            Configure
          </button>
        </div>
      )}

      {/* Section Content */}
      {activeSection === 'annual-report' && <AnnualReportSection />}
      {activeSection === 'iso-readiness' && <ISOReadinessSection />}
      {activeSection === 'record-completeness' && <RecordCompletenessSection />}
      {activeSection === 'attestations' && <AttestationsSection />}
      {activeSection === 'forecast' && <ForecastSection />}
    </div>
  );
};

// ============================================
// Annual Report Section
// ============================================

const AnnualReportSection: React.FC = () => {
  const tz = useTimezone();
  const [report, setReport] = useState<AnnualComplianceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const [exporting, setExporting] = useState(false);
  const loadSeq = useRef(0);

  const loadReport = useCallback(async () => {
    // A year change fires a load while the last may still be out; only the
    // latest may write, or one year's figures land under another's heading.
    const seq = ++loadSeq.current;
    try {
      setLoading(true);
      setError(null);
      const data = await complianceOfficerService.getAnnualReport(year);
      if (!isAnnualReport(data)) throw new TypeError('The annual report response was not a report');
      if (seq === loadSeq.current) setReport(data);
    } catch {
      if (seq === loadSeq.current) setError('Failed to load annual compliance report');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExport = async () => {
    if (exporting) return;
    if (refuseFileAtStation()) return;

    try {
      setExporting(true);
      const blob = await complianceOfficerService.exportAnnualReport(year);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `annual_compliance_${year}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to export annual compliance report');
    } finally {
      setExporting(false);
    }
  };

  // Drawn whatever the load's outcome: a failed year that replaced the header
  // took the year picker with it, leaving the officer no way to try another.
  const header = (
    <div className="split-row gap-3 sm:items-center">
      <div className="split-row-main">
        <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold">
          <FileText className="h-5 w-5 shrink-0 text-red-500" />
          Annual Compliance Report — {year}
        </h2>
        {!loading && !error && report && (
          <p className="text-theme-text-muted mt-1 text-sm">Generated {formatDate(report.generated_at, tz)}</p>
        )}
      </div>
      <div className="split-row-aside flex flex-wrap items-center gap-3">
        <select
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className="form-input-sm"
          aria-label="Report year"
        >
          {[0, 1, 2].map((offset) => {
            const y = new Date().getFullYear() - offset;
            return (
              <option key={y} value={y}>
                {y}
              </option>
            );
          })}
        </select>
        <button
          onClick={() => {
            void handleExport();
          }}
          className="btn-primary flex items-center gap-2 text-sm"
          disabled={exporting}
        >
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {header}
        <LoadingSpinner />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorMessage message={error || 'No data available'} onRetry={() => void loadReport()} />
      </div>
    );
  }

  const { executive_summary: summary } = report;

  return (
    <div className="space-y-6">
      {header}

      {/* Executive Summary Cards */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <SummaryCard
          label="Overall Compliance"
          value={summary.overall_compliance_pct === null ? 'N/A' : `${summary.overall_compliance_pct}%`}
          color={STANDING_COLOR[summary.overall_status]}
          icon={Shield}
        />
        <SummaryCard
          label="Members Compliant"
          // Out of the members something grades: a member no requirement
          // applies to is outside the percentage, so not in this count either.
          value={`${summary.fully_compliant_members}/${summary.graded_members ?? summary.total_members}`}
          color="blue"
          icon={Users}
        />
        <SummaryCard
          label="Training Hours"
          value={formatHours(summary.total_training_hours)}
          color="purple"
          icon={Award}
        />
        <SummaryCard label="Admin Hours" value={formatHours(summary.total_admin_hours)} color="orange" icon={Award} />
        <SummaryCard
          label="Total Contributed"
          // The backend defines this as training + admin, so deriving it from
          // the two cards beside it is both faithful and guaranteed to add up.
          value={formatHours(sumHoursToQuarter([summary.total_training_hours, summary.total_admin_hours]))}
          color="green"
          icon={Award}
        />
        <SummaryCard
          label="ISO Training Readiness"
          value={`${summary.iso_readiness_pct}%`}
          color={summary.iso_readiness_pct >= 80 ? 'green' : summary.iso_readiness_pct >= 50 ? 'yellow' : 'red'}
          icon={BarChart3}
        />
      </div>

      {/* Certification Status */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-2 text-sm font-medium">Active Certifications</h3>
          <p className="text-2xl font-bold text-green-500">{summary.total_certifications_active}</p>
        </div>
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-2 text-sm font-medium">Expired Certifications</h3>
          <p className="text-2xl font-bold text-red-500">{summary.total_certifications_expired}</p>
        </div>
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-2 text-sm font-medium">ISO Readiness</h3>
          <p className="text-theme-text-primary text-2xl font-bold">{summary.iso_readiness_pct}%</p>
        </div>
      </div>

      {/* Admin Hours by Category */}
      {report.admin_hours_summary.by_category.length > 0 && (
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Admin Hours by Category</h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {report.admin_hours_summary.by_category.map((cat) => (
              <div key={cat.category_id} className="bg-theme-input-bg/50 rounded-lg p-3">
                <p className="text-theme-text-muted mb-1 text-xs">{cat.category_name}</p>
                <p className="text-theme-text-primary text-lg font-bold">{formatHours(cat.approved_hours)} hrs</p>
                {cat.pending_hours > 0 && (
                  <p className="text-xs text-yellow-500">{formatHours(cat.pending_hours)} hrs pending</p>
                )}
                <p className="text-theme-text-muted text-xs">{cat.total_entries} entries</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-section summaries */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Recertification</h3>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Active Pathways</span>
              <span className="text-theme-text-primary font-medium">
                {report.recertification_summary.active_pathways}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Completed</span>
              <span className="font-medium text-green-500">{report.recertification_summary.tasks_completed}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Pending</span>
              <span className="font-medium text-yellow-500">{report.recertification_summary.tasks_pending}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Expired</span>
              <span className="font-medium text-red-500">{report.recertification_summary.tasks_expired}</span>
            </div>
          </div>
        </div>
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Instructors</h3>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Active Instructors</span>
              <span className="text-theme-text-primary font-medium">
                {report.instructor_summary.active_instructors}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Qualifications</span>
              <span className="text-theme-text-primary font-medium">
                {report.instructor_summary.active_qualifications}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Expiring</span>
              <span className="font-medium text-yellow-500">{report.instructor_summary.expiring_qualifications}</span>
            </div>
          </div>
        </div>
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Multi-Agency</h3>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Total Exercises</span>
              <span className="text-theme-text-primary font-medium">{report.multi_agency_summary.total_exercises}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">NIMS Compliant</span>
              <span className="font-medium text-green-500">{report.multi_agency_summary.nims_compliant_exercises}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Participants</span>
              <span className="text-theme-text-primary font-medium">
                {report.multi_agency_summary.total_participants}
              </span>
            </div>
          </div>
        </div>
        <div className="card p-4">
          <h3 className="text-theme-text-secondary mb-3 text-sm font-medium">Effectiveness</h3>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Evaluations</span>
              <span className="text-theme-text-primary font-medium">
                {report.effectiveness_summary.total_evaluations}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Avg Rating</span>
              <span className="text-theme-text-primary font-medium">
                {report.effectiveness_summary.avg_reaction_rating ?? 'N/A'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-theme-text-muted">Knowledge Gain</span>
              <span className="text-theme-text-primary font-medium">
                {report.effectiveness_summary.avg_knowledge_gain != null
                  ? `${report.effectiveness_summary.avg_knowledge_gain}%`
                  : 'N/A'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Record Completeness */}
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-theme-text-secondary text-sm font-medium">Record Completeness (NFPA 1401)</h3>
          <span
            className={`rounded px-2 py-1 text-xs font-semibold ${report.record_completeness.nfpa_1401_compliant ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-500'}`}
          >
            {report.record_completeness.nfpa_1401_compliant ? 'NFPA 1401 Compliant' : 'Below NFPA 1401 Standard'}
          </span>
        </div>
        <div className="mb-3 flex items-center gap-4">
          <span className="text-theme-text-muted text-sm">{report.record_completeness.total_records} records</span>
          <div className="bg-theme-surface-secondary h-2 flex-1 overflow-hidden rounded-full">
            <div
              className={`h-full rounded-full ${report.record_completeness.completeness_pct >= 90 ? 'bg-green-500' : report.record_completeness.completeness_pct >= 70 ? 'bg-yellow-500' : 'bg-red-500'}`}
              style={{ width: `${report.record_completeness.completeness_pct}%` }}
            />
          </div>
          <span className="text-theme-text-primary text-sm font-semibold">
            {report.record_completeness.completeness_pct}%
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {report.record_completeness.field_details.map((field) => (
            <div key={field.field_name} className="text-center">
              <p className="text-theme-text-muted text-xs capitalize">{field.field_name.replace('_', ' ')}</p>
              <p
                className={`text-sm font-semibold ${field.fill_rate_pct >= 90 ? 'text-green-500' : field.fill_rate_pct >= 70 ? 'text-yellow-500' : 'text-red-500'}`}
              >
                {field.fill_rate_pct}%
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Requirement Analysis Table */}
      {report.requirement_analysis.length > 0 && (
        <div className="card-secondary overflow-hidden">
          <div className="border-theme-surface-border border-b px-4 py-3">
            <h3 className="text-theme-text-secondary text-sm font-medium">Requirement Compliance Analysis</h3>
          </div>
          <div className="rwd-table-container overflow-x-auto">
            <table className="rwd-table rwd-table-narrow min-w-full text-sm">
              <thead>
                <tr className="border-theme-surface-border border-b">
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-left text-xs font-medium uppercase"
                  >
                    Requirement
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-left text-xs font-medium uppercase"
                  >
                    Type
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Compliant
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Compliance %
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.requirement_analysis.map((req) => (
                  <tr
                    key={req.requirement_id}
                    className="border-theme-surface-border hover:bg-theme-surface-hover border-b"
                  >
                    <td className="rwd-table-lead text-theme-text-primary px-4 py-2" data-label="Requirement">
                      {req.name}
                    </td>
                    <td className="text-theme-text-secondary px-4 py-2 capitalize" data-label="Type">
                      {req.type.replace('_', ' ')}
                    </td>
                    <td className="text-theme-text-primary px-4 py-2 text-center" data-label="Compliant">
                      {req.members_compliant}/{req.members_total}
                    </td>
                    <td className="px-4 py-2 text-center" data-label="Compliance %">
                      {/* No member is held to it (a program-only requirement, say):
                          0 of 0 is not a 0% failure. */}
                      {req.members_total === 0 ? (
                        <span className="text-theme-text-muted">Not applicable</span>
                      ) : (
                        <span className={`font-semibold ${STANDING_TEXT[req.status]}`}>{req.compliance_pct}%</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Member Compliance Table */}
      {report.member_compliance.length > 0 && (
        <div className="card-secondary overflow-hidden">
          <div className="border-theme-surface-border border-b px-4 py-3">
            <h3 className="text-theme-text-secondary text-sm font-medium">Member Compliance Status</h3>
          </div>
          <div className="rwd-table-container overflow-x-auto">
            <table className="rwd-table rwd-table-wide min-w-full text-sm">
              <thead>
                <tr className="border-theme-surface-border border-b">
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-left text-xs font-medium uppercase"
                  >
                    Member
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Training Hrs
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Admin Hrs
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Total Hrs
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Requirements
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Expired Certs
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                  >
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.member_compliance.map((member) => (
                  <tr
                    key={member.user_id}
                    className="border-theme-surface-border hover:bg-theme-surface-hover border-b"
                  >
                    <td data-label="Member" className="text-theme-text-primary px-4 py-2 font-medium">
                      {member.name}
                    </td>
                    <td data-label="Training Hrs" className="text-theme-text-secondary px-4 py-2 text-center">
                      {formatHours(member.hours_completed)}
                    </td>
                    <td data-label="Admin Hrs" className="text-theme-text-secondary px-4 py-2 text-center">
                      {formatHours(member.admin_hours_approved)}
                    </td>
                    <td data-label="Total Hrs" className="px-4 py-2 text-center font-semibold text-green-500">
                      {formatHours(sumHoursToQuarter([member.hours_completed, member.admin_hours_approved]))}
                    </td>
                    <td data-label="Requirements" className="text-theme-text-secondary px-4 py-2 text-center">
                      {member.requirements_met}/{member.requirements_total}
                    </td>
                    <td data-label="Expired Certs" className="px-4 py-2 text-center">
                      <span
                        className={
                          member.expired_certifications > 0 ? 'font-semibold text-red-500' : 'text-theme-text-muted'
                        }
                      >
                        {member.expired_certifications}
                      </span>
                    </td>
                    <td data-label="Status" className="px-4 py-2 text-center">
                      <StatusBadge status={member.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================
// ISO Readiness Section
// ============================================

const ISOReadinessSection: React.FC = () => {
  const [data, setData] = useState<ISOReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Also the section's Try again.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await complianceOfficerService.getISOReadiness();
      if (!isRecord(result) || !Array.isArray(result.categories)) {
        throw new TypeError('The ISO readiness response was not a readiness summary');
      }
      setData(result);
    } catch {
      setError('Failed to load ISO readiness data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSpinner />;
  if (error || !data) return <ErrorMessage message={error || 'No data available'} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold">
          <BarChart3 className="h-5 w-5 text-blue-500" />
          ISO/FSRS Readiness Assessment — {data.year}
        </h2>
        <p className="text-theme-text-muted mt-1 text-sm">
          Training hours measured against Insurance Services Office (ISO) Fire Suppression Rating Schedule requirements
        </p>
        <div className="alert-warning mt-3 text-sm">
          <strong>This is not a PPC rating.</strong> {data.scope_note}
        </div>
      </div>

      {/* Overall Score */}
      <div className="split-row card gap-4 p-6 sm:items-center">
        <div className="split-row-main">
          <p className="text-theme-text-muted text-sm">Overall ISO Readiness</p>
          <p className="text-theme-text-primary text-4xl font-bold">{data.overall_readiness_pct}%</p>
        </div>
        <div className="split-row-aside sm:text-right">
          <p className="text-theme-text-muted text-sm">Est. FSRS training credit</p>
          <p
            className={`text-4xl font-bold ${
              data.overall_readiness_pct >= 80
                ? 'text-green-500'
                : data.overall_readiness_pct >= 50
                  ? 'text-yellow-500'
                  : 'text-red-500'
            }`}
          >
            {data.training_points_estimate}
            <span className="text-theme-text-muted text-xl font-normal"> / {data.training_points_possible} pts</span>
          </p>
          <p className="text-theme-text-muted mt-1 text-xs">Section 580 only — of ~105.5 FSRS points total</p>
        </div>
      </div>

      {/* Category Breakdown */}
      <div className="space-y-4">
        {data.categories.map((cat) => (
          <div key={cat.name} className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <h3 className="text-theme-text-primary text-sm font-semibold">{cat.name}</h3>
                <p className="text-theme-text-muted text-xs">
                  {cat.nfpa_standard} — {cat.required_hours} hrs/year required per member
                </p>
              </div>
              <div className="text-right">
                <p
                  className={`text-lg font-bold ${cat.compliance_pct >= 80 ? 'text-green-500' : cat.compliance_pct >= 50 ? 'text-yellow-500' : 'text-red-500'}`}
                >
                  {cat.compliance_pct}%
                </p>
                <p className="text-theme-text-muted text-xs">
                  {cat.members_meeting_requirement}/{cat.total_members} members
                </p>
              </div>
            </div>
            <div className="bg-theme-surface-secondary h-2 overflow-hidden rounded-full">
              <div
                className={`h-full rounded-full transition-all ${cat.compliance_pct >= 80 ? 'bg-green-500' : cat.compliance_pct >= 50 ? 'bg-yellow-500' : 'bg-red-500'}`}
                style={{ width: `${Math.min(100, cat.compliance_pct)}%` }}
              />
            </div>
            <div className="text-theme-text-muted mt-2 flex justify-between text-xs">
              <span>Avg: {formatHoursExact(cat.avg_hours_completed)} hrs/member</span>
              <span>Dept Total: {formatHours(cat.total_department_hours)} hrs</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ============================================
// Record Completeness Section
// ============================================

const RecordCompletenessSection: React.FC = () => {
  const [data, setData] = useState<RecordCompleteness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Also the section's Try again.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await complianceOfficerService.getRecordCompleteness();
      if (!isRecord(result) || !Array.isArray(result.fields)) {
        throw new TypeError('The record completeness response was not a summary');
      }
      setData(result);
    } catch {
      setError('Failed to load record completeness data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSpinner />;
  if (error || !data) return <ErrorMessage message={error || 'No data available'} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold">
          <ClipboardCheck className="h-5 w-5 text-purple-500" />
          Training Record Quality (NFPA 1401)
        </h2>
        <p className="text-theme-text-muted mt-1 text-sm">
          Record completeness evaluation per NFPA 1401 training records management standard
        </p>
      </div>

      {/* Overall Score */}
      <div className="card p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-theme-text-muted text-sm">{data.total_records} training records evaluated</p>
            <p className="text-theme-text-muted text-sm">
              {data.period_start} — {data.period_end}
            </p>
          </div>
          <div
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${data.nfpa_1401_compliant ? 'border border-green-500/20 bg-green-500/10 text-green-500' : 'border border-red-500/20 bg-red-500/10 text-red-500'}`}
          >
            {data.nfpa_1401_compliant ? 'NFPA 1401 Compliant' : 'Below NFPA 1401 Standard (requires 90%)'}
          </div>
        </div>

        <div className="mb-6 flex items-center gap-4">
          <span className="text-theme-text-primary text-3xl font-bold">{data.overall_completeness_pct}%</span>
          <div className="bg-theme-surface-secondary h-3 flex-1 overflow-hidden rounded-full">
            <div
              className={`h-full rounded-full ${data.overall_completeness_pct >= 90 ? 'bg-green-500' : data.overall_completeness_pct >= 70 ? 'bg-yellow-500' : 'bg-red-500'}`}
              style={{ width: `${data.overall_completeness_pct}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {data.fields.map((field) => (
            <div key={field.field_name} className="bg-theme-input-bg/50 rounded-lg p-3">
              <p className="text-theme-text-muted mb-1 text-xs capitalize">{field.field_name.replace(/_/g, ' ')}</p>
              <p
                className={`text-xl font-bold ${field.fill_rate_pct >= 90 ? 'text-green-500' : field.fill_rate_pct >= 70 ? 'text-yellow-500' : 'text-red-500'}`}
              >
                {field.fill_rate_pct}%
              </p>
              <p className="text-theme-text-muted text-xs">
                {field.records_with_value}/{data.total_records} records
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// ============================================
// Attestations Section
// ============================================

const AttestationsSection: React.FC = () => {
  const tz = useTimezone();
  const [attestations, setAttestations] = useState<ComplianceAttestation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [periodType, setPeriodType] = useState<'annual' | 'quarterly'>('annual');

  // Also the section's Try again.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await complianceOfficerService.getAttestations();
      setAttestations(expectArray(data, 'attestation history'));
    } catch {
      setError('Failed to load attestation history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    try {
      setSubmitting(true);
      const result = await complianceOfficerService.createAttestation({
        period_type: periodType,
        period_year: Number(formData.get('period_year')),
        ...(periodType === 'quarterly' ? { period_quarter: Number(formData.get('period_quarter')) } : {}),
        notes: (formData.get('notes') as string) || '',
        areas_reviewed: ((formData.get('areas_reviewed') as string) || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        exceptions: [],
      });
      setAttestations((prev) => [result, ...prev]);
      setShowForm(false);
      setSubmitError(null);
    } catch (err: unknown) {
      // Kept out of the page-level `error`, which replaces the whole dashboard
      // with an ErrorMessage — that would discard the form the officer just
      // filled in. Shown inline instead, above the submit button.
      setSubmitError(getErrorMessage(err, 'Failed to record attestation'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <LoadingSpinner />;
  if (error) return <ErrorMessage message={error} onRetry={() => void load()} />;

  const inputClass = 'form-input';
  const labelClass = 'form-label';

  return (
    <div className="space-y-6">
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main">
          <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold">
            <Shield className="h-5 w-5 shrink-0 text-green-500" />
            Compliance Attestations
          </h2>
          <p className="text-theme-text-muted mt-1 text-sm">Formal sign-off records certifying department compliance</p>
        </div>
        <button onClick={() => setShowForm(!showForm)} className="split-row-aside btn-primary shrink-0 text-sm">
          {showForm ? 'Cancel' : 'New Attestation'}
        </button>
      </div>

      {/* Attestation Form */}
      {showForm && (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="card space-y-4 p-6"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="attestation-period-type" className={labelClass}>
                Period Type
              </label>
              <select
                id="attestation-period-type"
                name="period_type"
                value={periodType}
                onChange={(e) => setPeriodType(e.target.value === 'quarterly' ? 'quarterly' : 'annual')}
                className={inputClass}
                required
                aria-required="true"
              >
                <option value="annual">Annual</option>
                <option value="quarterly">Quarterly</option>
              </select>
            </div>
            <div>
              <label htmlFor="attestation-year" className={labelClass}>
                Year
              </label>
              <input
                id="attestation-year"
                type="number"
                name="period_year"
                defaultValue={new Date().getFullYear()}
                className={inputClass}
                required
                aria-required="true"
              />
            </div>
            {periodType === 'quarterly' && (
              <div>
                <label htmlFor="attestation-quarter" className={labelClass}>
                  Quarter
                </label>
                <select
                  id="attestation-quarter"
                  name="period_quarter"
                  defaultValue="1"
                  className={inputClass}
                  required
                  aria-required="true"
                >
                  <option value="1">Q1 (Jan–Mar)</option>
                  <option value="2">Q2 (Apr–Jun)</option>
                  <option value="3">Q3 (Jul–Sep)</option>
                  <option value="4">Q4 (Oct–Dec)</option>
                </select>
              </div>
            )}
          </div>
          <p className="text-theme-text-muted text-sm">
            The compliance percentage is calculated when you submit: the department figure as of the period&apos;s last
            day, or today for a period still running. It is the same figure the compliance dashboard reports.
          </p>
          <div>
            <label htmlFor="attestation-areas" className={labelClass}>
              Areas Reviewed (comma-separated)
            </label>
            <input
              id="attestation-areas"
              type="text"
              name="areas_reviewed"
              placeholder="Training records, Certifications, ISO compliance, NFPA 1401"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="attestation-notes" className={labelClass}>
              Notes
            </label>
            <textarea
              id="attestation-notes"
              name="notes"
              rows={3}
              className={inputClass}
              placeholder="Observations, exceptions, recommendations..."
            />
          </div>
          {submitError && (
            <p className="alert-danger" role="alert">
              {submitError}
            </p>
          )}
          <button type="submit" disabled={submitting} className="btn-success flex items-center gap-2 text-sm">
            <CheckCircle className="h-4 w-4" />
            {submitting ? 'Submitting...' : 'Submit Attestation'}
          </button>
        </form>
      )}

      {/* Attestation History */}
      {attestations.length === 0 ? (
        <div className="text-theme-text-muted py-12 text-center">
          <Shield className="mx-auto mb-3 h-12 w-12 opacity-50" />
          <p>No attestations on file. Create one to formally certify compliance.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {attestations.map((att) => (
            <div key={att.attestation_id} className="card p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <CheckCircle className="h-5 w-5 text-green-500" />
                  <div>
                    <p className="text-theme-text-primary text-sm font-semibold">
                      {att.period_type === 'annual' ? 'Annual' : `Q${att.period_quarter}`} Attestation —{' '}
                      {att.period_year}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {att.timestamp
                        ? formatDate(att.timestamp, tz)
                        : att.created_at
                          ? formatDate(att.created_at, tz)
                          : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  {att.compliance_percentage == null ? (
                    <span className="text-theme-text-muted text-lg font-bold">N/A</span>
                  ) : (
                    <span
                      className={`text-lg font-bold ${att.compliance_percentage >= 80 ? 'text-green-500' : att.compliance_percentage >= 50 ? 'text-yellow-500' : 'text-red-500'}`}
                    >
                      {att.compliance_percentage}%
                    </span>
                  )}
                  {att.compliance_as_of && (
                    <p className="text-theme-text-muted text-xs">as of {formatCalendarDate(att.compliance_as_of)}</p>
                  )}
                </div>
              </div>
              {att.notes && <p className="text-theme-text-muted mt-2 text-sm">{att.notes}</p>}
              {att.areas_reviewed && att.areas_reviewed.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {att.areas_reviewed.map((area) => (
                    <span
                      key={area}
                      className="bg-theme-input-bg text-theme-text-secondary rounded px-2 py-0.5 text-xs"
                    >
                      {area}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ============================================
// Forecast Section
// ============================================

const ForecastSection: React.FC = () => {
  const [report, setReport] = useState<ComplianceForecastReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Also the section's Try again.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data: unknown = await reportExportService.getComplianceForecast();
      if (!isForecastReport(data)) throw new Error('Unexpected compliance forecast response');
      setReport(data);
    } catch {
      setError('Failed to load compliance forecast');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSpinner />;
  if (error) return <ErrorMessage message={error} onRetry={() => void load()} />;

  const forecasts = report?.members ?? [];
  if (!report || forecasts.length === 0) {
    return (
      <div className="text-theme-text-muted py-12 text-center">
        <TrendingUp className="mx-auto mb-3 h-12 w-12 opacity-50" />
        <p>No forecast data available.</p>
      </div>
    );
  }

  // The department's averages and their standings are the server's: the mean
  // over graded members, classified by the department's thresholds and
  // threshold type (CLAUDE.md pitfall #29).
  const { averages } = report;
  // Certificates, not members: the server's at-risk standing is a separate
  // judgement, already coloured on each row, and a card titled "At Risk" that
  // counted only expiring certificates contradicted it (pitfall #29).
  const expiringCerts = forecasts.reduce((sum, f) => sum + f.expiring_certifications.length, 0);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold">
          <TrendingUp className="h-5 w-5 text-orange-500" />
          Predictive Compliance Forecast
        </h2>
        <p className="text-theme-text-muted mt-1 text-sm">
          Each member's standing 30, 60 and 90 days from now if nothing new is logged
        </p>
      </div>

      {/* Department Averages */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <StandingCard label="Current" average={averages.current} icon={Shield} />
        <StandingCard label="30 Days" average={averages.days_30} icon={TrendingUp} />
        <StandingCard label="60 Days" average={averages.days_60} icon={TrendingUp} />
        <StandingCard label="90 Days" average={averages.days_90} icon={TrendingUp} />
        <SummaryCard
          label="Certs Expiring in 90 Days"
          value={String(expiringCerts)}
          color={expiringCerts > 0 ? 'red' : 'green'}
          icon={AlertTriangle}
        />
      </div>

      {/* Per-Member Forecast */}
      <div className="card-secondary overflow-hidden">
        <div className="border-theme-surface-border border-b px-4 py-3">
          <h3 className="text-theme-text-secondary text-sm font-medium">Member Compliance Projections</h3>
        </div>
        <div className="rwd-table-container overflow-x-auto">
          <table className="rwd-table rwd-table-wide min-w-full text-sm">
            <thead>
              <tr className="border-theme-surface-border border-b">
                <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left text-xs font-medium uppercase">
                  Member
                </th>
                <th
                  scope="col"
                  className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                >
                  Current
                </th>
                <th
                  scope="col"
                  className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                >
                  30 Days
                </th>
                <th
                  scope="col"
                  className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                >
                  60 Days
                </th>
                <th
                  scope="col"
                  className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                >
                  90 Days
                </th>
                <th
                  scope="col"
                  className="text-theme-text-secondary px-4 py-2 text-center text-xs font-medium uppercase"
                >
                  Expiring Certs
                </th>
              </tr>
            </thead>
            <tbody>
              {forecasts.map((f) => (
                <tr key={f.user_id} className="border-theme-surface-border hover:bg-theme-surface-hover border-b">
                  <td data-label="Member" className="text-theme-text-primary px-4 py-2 font-medium">
                    {f.user_name}
                  </td>
                  <td data-label="Current" className="px-4 py-2 text-center">
                    <StandingPct pct={f.current_compliance_percentage} standing={f.current_standing} />
                  </td>
                  <td data-label="30 Days" className="px-4 py-2 text-center">
                    <StandingPct pct={f.forecast_30_days} standing={f.forecast_30_standing} />
                  </td>
                  <td data-label="60 Days" className="px-4 py-2 text-center">
                    <StandingPct pct={f.forecast_60_days} standing={f.forecast_60_standing} />
                  </td>
                  <td data-label="90 Days" className="px-4 py-2 text-center">
                    <StandingPct pct={f.forecast_90_days} standing={f.forecast_90_standing} />
                  </td>
                  <td data-label="Expiring Certs" className="px-4 py-2 text-center">
                    <span
                      className={
                        f.expiring_certifications.length > 0 ? 'font-semibold text-red-500' : 'text-theme-text-muted'
                      }
                    >
                      {f.expiring_certifications.length}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

// ============================================
// Shared Components
// ============================================

const LoadingSpinner: React.FC = () => (
  <div role="status" aria-live="polite" className="flex h-64 items-center justify-center">
    <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
  </div>
);

const ErrorMessage: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="mx-auto max-w-7xl px-4 py-8">
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-4 text-red-700 dark:text-red-400"
    >
      <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
      {/* A basis, not flex-1's zero: from zero the message shares one line
          with the button and is squeezed to a few characters at 320px, where
          a long word runs out of its box. From 12rem the button wraps below. */}
      <span className="min-w-0 flex-[1_1_12rem]">{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover mobile-touch-target inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium"
        >
          Try again
        </button>
      )}
    </div>
  </div>
);

interface SummaryCardProps {
  label: string;
  value: string;
  color: 'green' | 'yellow' | 'red' | 'blue' | 'purple' | 'orange' | 'muted';
  icon: React.ElementType;
}

const STANDING_TEXT: Record<ReportStanding, string> = {
  compliant: 'text-green-500',
  at_risk: 'text-yellow-500',
  non_compliant: 'text-red-500',
  not_applicable: 'text-theme-text-muted',
};

/** The server's own standing, so the report and the dashboard cannot disagree. */
const STANDING_COLOR: Record<ReportStanding, NonNullable<SummaryCardProps['color']>> = {
  compliant: 'green',
  at_risk: 'yellow',
  non_compliant: 'red',
  not_applicable: 'muted',
};

const SummaryCard: React.FC<SummaryCardProps> = ({ label, value, color, icon: Icon }) => {
  const colorMap = {
    green: 'text-green-500',
    yellow: 'text-yellow-500',
    red: 'text-red-500',
    blue: 'text-blue-500',
    purple: 'text-purple-500',
    orange: 'text-orange-500',
    muted: 'text-theme-text-muted',
  };

  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2">
        <Icon className={`h-4 w-4 ${colorMap[color]}`} />
        <p className="text-theme-text-muted text-xs">{label}</p>
      </div>
      <p className={`text-xl font-bold ${colorMap[color]}`}>{value}</p>
    </div>
  );
};

/**
 * A forecast average card, coloured by the standing the server classified it
 * with (the department's thresholds), not by bands of this screen's own.
 */
const StandingCard: React.FC<{ label: string; average: ComplianceForecastAverage; icon: React.ElementType }> = ({
  label,
  average,
  icon: Icon,
}) => {
  const colour = average.pct === null ? 'text-theme-text-muted' : STANDING_TEXT_COLORS[average.standing];
  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2">
        <Icon className={`h-4 w-4 ${colour}`} />
        <p className="text-theme-text-muted text-xs">{label}</p>
      </div>
      <p className={`text-xl font-bold ${colour}`}>{average.pct === null ? 'N/A' : `${average.pct.toFixed(1)}%`}</p>
    </div>
  );
};

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const config: Record<string, { bg: string; text: string; label: string }> = {
    compliant: { bg: 'bg-green-500/10', text: 'text-green-500', label: 'Compliant' },
    at_risk: { bg: 'bg-yellow-500/10', text: 'text-yellow-500', label: 'At Risk' },
    non_compliant: { bg: 'bg-red-500/10', text: 'text-red-500', label: 'Non-Compliant' },
    not_applicable: { bg: 'bg-theme-surface-secondary', text: 'text-theme-text-muted', label: 'Not Applicable' },
  };
  const c = config[status] ?? { bg: 'bg-theme-surface-secondary', text: 'text-theme-text-muted', label: status };
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${c.bg} ${c.text}`}>
      {c.label}
    </span>
  );
};

/**
 * A forecast figure, coloured by the standing the server classified it with
 * (the member's profile or the department's thresholds), so this table and the Training Enhancements tab cannot disagree about a
 * member (CLAUDE.md pitfall #29).
 */
const StandingPct: React.FC<{ pct: number | null; standing: Standing }> = ({ pct, standing }) =>
  pct === null ? (
    <span className="text-theme-text-muted text-sm">N/A</span>
  ) : (
    <span className={`text-sm font-semibold ${STANDING_TEXT_COLORS[standing]}`}>{pct.toFixed(1)}%</span>
  );

export default ComplianceOfficerDashboard;
