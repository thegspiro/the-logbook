/**
 * Printable Compliance Matrix
 *
 * Paper-formatted department-wide compliance report showing all
 * members' training status against requirements. Designed for
 * annual reviews, audits, and regulatory compliance filing.
 *
 * URL: /training/print/compliance[?class=operational|administrative|social]
 *
 * With `?class=` (the matrix's Print button passes its class filter) only that
 * class prints, against the requirements that grade someone in it. Without it
 * the whole roster prints, listed under one heading per member class.
 */

import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { trainingService } from '../../services/api';
import type {
  ComplianceMatrix,
  ComplianceMatrixMember,
  ComplianceMatrixRequirement,
} from '../../services/communicationsServices';
import {
  MEMBER_CLASS_LABELS,
  MEMBER_CLASS_ORDER,
  isCertificationRequirement,
  membersOfClass,
  parseClassFilter,
  requirementsApplyingTo,
} from './complianceMatrixModel';
import { formatCalendarDate, formatDate } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';
import PrintPageStyles from '@/components/print/PrintPageStyles';

// A member's row carries a cell only for requirements that apply to them, so a
// missing cell is "does not apply". "Not started" printed the same dash, which
// made an unmet requirement indistinguishable from one the member is exempt from.
const cellMark = (status: string | undefined, excused?: boolean): string => {
  if (status === undefined) return '—';
  // Counted as met but never shown as met (owner decision 2026-12-01).
  if (status === 'completed' && excused) return 'Exc';
  if (status === 'completed') return '✓';
  if (status === 'in_progress') return '◐';
  if (status === 'expired') return 'Exp';
  // An existing member inside the requirement's catch-up period: not yet held
  // against them, so it must not print as a failure.
  if (status === 'catch_up') return 'Due';
  // No session held yet: nothing to have attended, so not a failure either.
  if (status === 'not_applicable') return 'None held';
  return '✗';
};

/**
 * A certification's expiry, short enough for a 60pt column ("3/14/27"). The
 * server sends it as a calendar date, so it is printed as one, never shifted
 * by the viewer's timezone.
 */
const shortExpiry = (expiry: string): string =>
  formatCalendarDate(expiry, { month: 'numeric', day: 'numeric', year: '2-digit' });

/** One printed table: a heading (when the roster is split) and its own columns. */
interface PrintSection {
  key: string;
  title: string | null;
  members: ComplianceMatrixMember[];
  requirements: ComplianceMatrixRequirement[];
}

/**
 * The whole roster, one section per member class, each with only the
 * requirements that grade someone in it, so an administrative member's row is
 * not printed beside a column of operational requirements. Members with no
 * class get a section of their own rather than a guessed class. A roster
 * holding a single group prints as one unheaded table against every
 * requirement, exactly as it did before classes existed.
 */
const sectionsByClass = (
  members: ComplianceMatrixMember[],
  requirements: ComplianceMatrixRequirement[]
): PrintSection[] => {
  const groups = [
    ...MEMBER_CLASS_ORDER.map((c) => ({
      key: c,
      title: `${MEMBER_CLASS_LABELS[c]} Members`,
      members: members.filter((m) => m.member_class === c),
    })),
    {
      key: 'unclassified',
      title: 'Unclassified Members',
      members: members.filter((m) => !MEMBER_CLASS_ORDER.some((c) => c === m.member_class)),
    },
  ].filter((g) => g.members.length > 0);
  if (groups.length <= 1) return [{ key: 'all', title: null, members, requirements }];
  return groups.map((g) => ({ ...g, requirements: requirementsApplyingTo(g.members, requirements) }));
};

const CompliancePrintPage: React.FC = () => {
  const tz = useTimezone();
  const [searchParams] = useSearchParams();
  const classFilter = parseClassFilter(searchParams.get('class'));
  const [matrix, setMatrix] = useState<ComplianceMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    trainingService
      .getComplianceMatrix()
      .then(setMatrix)
      .catch(() => setError('Failed to load compliance matrix'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (loading || error) return;
    const timer = setTimeout(() => window.print(), 600);
    return () => clearTimeout(timer);
  }, [loading, error]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-500">Loading compliance data…</p>
      </div>
    );
  }
  if (error || !matrix) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-red-600">{error || 'No data available'}</p>
      </div>
    );
  }

  const allRequirements = matrix.requirements || [];
  const members = membersOfClass(matrix.members || [], classFilter);
  const sections: PrintSection[] =
    classFilter === 'all'
      ? sectionsByClass(members, allRequirements)
      : [{ key: classFilter, title: null, members, requirements: requirementsApplyingTo(members, allRequirements) }];
  const requirementCount = classFilter === 'all' ? allRequirements.length : (sections[0]?.requirements.length ?? 0);
  // Counted from the standing the backend decided, as the on-screen matrix is.
  // Bucketing on completion_pct called a member with 4 of 6 hours "not
  // started", and ignored the department's thresholds entirely.
  const compliant = members.filter((m) => m.standing === 'compliant').length;
  const atRisk = members.filter((m) => m.standing === 'at_risk').length;
  const nonCompliant = members.filter((m) => m.standing === 'non_compliant').length;
  // Nothing grades these members, so they are in none of the three counts.
  const notApplicable = members.filter((m) => m.standing === 'not_applicable').length;
  // Graded and printed, counted in nothing (owner decision 2026-12-15).
  const exempt = members.filter((m) => m.standing === 'exempt').length;

  const cellStyle: React.CSSProperties = {
    border: '1px solid #ccc',
    padding: '3pt 6pt',
    fontSize: '8.5pt',
    verticalAlign: 'top',
  };
  const headerCell: React.CSSProperties = {
    ...cellStyle,
    fontWeight: 600,
    // The sheet is always paper-white; without this a <th> inherits the dark
    // theme's white heading colour and disappears into #f5f5f5.
    color: '#111',
    backgroundColor: '#f5f5f5',
    fontSize: '7.5pt',
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  };

  return (
    <>
      <PrintPageStyles size="letter landscape" margin="0.4in 0.5in" />

      <div className="mx-auto my-8 max-w-[11in] bg-white shadow-lg print:my-0 print:shadow-none">
        <div
          className="p-6 print:p-0"
          style={{ fontFamily: 'Georgia, "Times New Roman", serif', color: '#111', fontSize: '9pt', lineHeight: '1.4' }}
        >
          {/* Header */}
          <div style={{ borderBottom: '3px solid #111', paddingBottom: '8pt', marginBottom: '12pt' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h1 style={{ fontSize: '16pt', fontWeight: 'bold', margin: '0 0 2pt 0' }}>
                  Training Compliance Report
                </h1>
                <p style={{ fontSize: '10pt', color: '#555', margin: 0 }}>
                  {classFilter === 'all'
                    ? 'Department-Wide Compliance Matrix'
                    : `${MEMBER_CLASS_LABELS[classFilter]} Members — Compliance Matrix`}
                </p>
              </div>
              <div style={{ textAlign: 'right', fontSize: '9pt', color: '#666' }}>
                <p style={{ margin: 0 }}>Generated: {formatDate(new Date(), tz)}</p>
                <p style={{ margin: 0 }}>Total Members: {members.length - exempt}</p>
                {notApplicable > 0 && <p style={{ margin: 0 }}>Not Applicable: {notApplicable}</p>}
                {exempt > 0 && <p style={{ margin: 0 }}>Exempt: {exempt}</p>}
              </div>
            </div>
          </div>

          {/* Summary Stats */}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '12pt' }}>
            <tbody>
              <tr>
                <td style={{ border: '1px solid #ccc', padding: '6pt 10pt', width: '25%', textAlign: 'center' }}>
                  <div style={{ fontSize: '18pt', fontWeight: 'bold', color: '#166534' }}>{compliant}</div>
                  <div style={{ fontSize: '8pt', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#555' }}>
                    Compliant
                  </div>
                </td>
                <td style={{ border: '1px solid #ccc', padding: '6pt 10pt', width: '25%', textAlign: 'center' }}>
                  <div style={{ fontSize: '18pt', fontWeight: 'bold', color: '#92400e' }}>{atRisk}</div>
                  <div style={{ fontSize: '8pt', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#555' }}>
                    At Risk
                  </div>
                </td>
                <td style={{ border: '1px solid #ccc', padding: '6pt 10pt', width: '25%', textAlign: 'center' }}>
                  <div style={{ fontSize: '18pt', fontWeight: 'bold', color: '#991b1b' }}>{nonCompliant}</div>
                  <div style={{ fontSize: '8pt', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#555' }}>
                    Non-Compliant
                  </div>
                </td>
                <td style={{ border: '1px solid #ccc', padding: '6pt 10pt', width: '25%', textAlign: 'center' }}>
                  <div style={{ fontSize: '18pt', fontWeight: 'bold' }}>{requirementCount}</div>
                  <div style={{ fontSize: '8pt', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#555' }}>
                    Requirements
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Member Matrix, one table per section. Scrolls sideways on a screen
              narrower than the matrix; on paper it prints at full width. */}
          {sections.map((section) => (
            <div key={section.key} style={{ marginTop: section.title ? '10pt' : 0 }}>
              {section.title && (
                <h2 style={{ fontSize: '11pt', fontWeight: 'bold', margin: '0 0 4pt 0', breakAfter: 'avoid' }}>
                  {section.title} ({section.members.length})
                </h2>
              )}
              <div
                className="overflow-x-auto print:overflow-visible"
                tabIndex={0}
                role="region"
                aria-label={section.title ? `${section.title} compliance matrix` : 'Member compliance matrix'}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th scope="col" style={headerCell}>
                        Member
                      </th>
                      <th scope="col" style={{ ...headerCell, textAlign: 'center' }}>
                        Completion
                      </th>
                      {section.requirements.map((r) => (
                        <th
                          scope="col"
                          key={r.id}
                          style={{
                            ...headerCell,
                            textAlign: 'center',
                            fontSize: '6.5pt',
                            maxWidth: '60pt',
                            // Wrapped, not truncated: paper has no tooltip to recover
                            // "ANNUAL HAZMA…".
                            whiteSpace: 'normal',
                            overflowWrap: 'anywhere',
                          }}
                          title={r.name}
                        >
                          {r.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...section.members]
                      // Not-applicable members (no percentage) print after the
                      // graded ones, and exempt members last of all.
                      .sort(
                        (a, b) =>
                          Number(a.standing === 'exempt') - Number(b.standing === 'exempt') ||
                          (a.completion_pct ?? 101) - (b.completion_pct ?? 101)
                      )
                      .map((m) => (
                        <tr key={m.user_id}>
                          <td style={cellStyle}>{m.member_name}</td>
                          <td
                            style={{
                              ...cellStyle,
                              textAlign: 'center',
                              fontWeight: 600,
                              color:
                                m.completion_pct === null || m.standing === 'exempt'
                                  ? '#555'
                                  : m.completion_pct >= 100
                                    ? '#166534'
                                    : m.completion_pct > 0
                                      ? '#92400e'
                                      : '#991b1b',
                            }}
                          >
                            {m.standing === 'exempt'
                              ? `Exempt · ${m.completion_pct === null ? 'N/A' : `${Math.round(m.completion_pct)}%`}`
                              : m.completion_pct === null
                                ? 'N/A'
                                : `${Math.round(m.completion_pct)}%`}
                          </td>
                          {section.requirements.map((req) => {
                            const memberReq = m.requirements.find((r) => r.requirement_id === req.id);
                            const expiry =
                              isCertificationRequirement(req) && memberReq?.expiry_date
                                ? shortExpiry(memberReq.expiry_date)
                                : null;
                            return (
                              <td key={req.id} style={{ ...cellStyle, textAlign: 'center', fontSize: '8pt' }}>
                                {cellMark(memberReq?.status, memberReq?.excused)}
                                {expiry && (
                                  <div style={{ fontSize: '6.5pt', color: '#555', whiteSpace: 'nowrap' }}>{expiry}</div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <p style={{ margin: '4pt 0 0', fontSize: '7.5pt', color: '#555' }}>
            ✓ met · Exc excused for the whole period (counts as met) · ◐ in progress · ✗ not started · Exp expired · Due
            existing member, before their catch-up deadline · None held no session held yet · — does not apply to this
            member · a date under a certification is when it expires
          </p>

          {/* Signature Block */}
          <div style={{ marginTop: '24pt', pageBreakInside: 'avoid' }}>
            <div style={{ borderTop: '2px solid #111', paddingTop: '12pt' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                  <tr>
                    <td style={{ width: '50%', paddingRight: '20pt', verticalAlign: 'bottom' }}>
                      <p
                        style={{
                          margin: '0 0 24pt 0',
                          fontSize: '8pt',
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          color: '#555',
                        }}
                      >
                        Training Officer
                      </p>
                      <div style={{ borderBottom: '1px solid #999', marginBottom: '4pt' }} />
                      <p style={{ margin: 0, fontSize: '8pt', color: '#555' }}>Signature / Date</p>
                    </td>
                    <td style={{ width: '50%', paddingLeft: '20pt', verticalAlign: 'bottom' }}>
                      <p
                        style={{
                          margin: '0 0 24pt 0',
                          fontSize: '8pt',
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          color: '#555',
                        }}
                      >
                        Chief / Department Head
                      </p>
                      <div style={{ borderBottom: '1px solid #999', marginBottom: '4pt' }} />
                      <p style={{ margin: 0, fontSize: '8pt', color: '#555' }}>Signature / Date</p>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              marginTop: '12pt',
              borderTop: '1px solid #ddd',
              paddingTop: '4pt',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '7pt',
              color: '#666',
            }}
          >
            <span>The Logbook — Training Compliance Report</span>
            <span>Generated {formatDate(new Date(), tz)}</span>
          </div>
        </div>
      </div>
    </>
  );
};

export default CompliancePrintPage;
