/**
 * Printable Training Program / Pipeline Record
 *
 * Paper-formatted training program details showing structure,
 * phases, requirements, and enrolled members with progress.
 *
 * URL: /training/print/program?id=<program_id>
 */

import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { trainingProgramService } from '../../services/api';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDate, formatDateCustom } from '../../utils/dateFormatting';
import { enumLabel } from '../../utils/displayValue';
import type { ProgramWithDetails, ProgramEnrollmentWithUser, ProgramRequirement } from '../../types/training';
import PrintPageStyles from '../../components/print/PrintPageStyles';
import { departmentSeatLabel, useDepartmentSeats } from '../../components/training/targetPositions';

const ProgramPrintPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const programId = searchParams.get('id') || '';
  const tz = useTimezone();
  const departmentSeats = useDepartmentSeats();

  const [program, setProgram] = useState<ProgramWithDetails | null>(null);
  // null, like the roster below: they could not be read, not that there are none.
  const [programRequirements, setProgramRequirements] = useState<ProgramRequirement[] | null>([]);
  // null means the roster could not be read, which is not the same as nobody
  // being enrolled — see the fetch below.
  const [enrollments, setEnrollments] = useState<ProgramEnrollmentWithUser[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!programId) {
      setError('No program ID provided');
      setLoading(false);
      return;
    }
    Promise.all([
      trainingProgramService.getProgram(programId),
      trainingProgramService.getProgramRequirements(programId).catch(() => null),
      // The programme response carries phases, requirements and milestones but
      // no enrollments, so the roster is a separate call. It needs
      // training.view_all/training.manage while this route is gated on the
      // module alone, so a member without it must still get the rest of the
      // sheet — and withholding the roster from them is the right outcome, not
      // merely a convenience. null distinguishes "could not read" from "nobody
      // enrolled" so the header does not print a confident 0.
      trainingProgramService.getProgramEnrollments(programId).catch(() => null),
    ])
      .then(([p, reqs, enrolled]) => {
        setProgram(p);
        setProgramRequirements(reqs);
        setEnrollments(enrolled);
      })
      .catch(() => setError('Failed to load program'))
      .finally(() => setLoading(false));
  }, [programId]);

  useEffect(() => {
    if (loading || error) return;
    const timer = setTimeout(() => window.print(), 600);
    return () => clearTimeout(timer);
  }, [loading, error]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-500">Loading program…</p>
      </div>
    );
  }
  if (error || !program) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-red-600">{error || 'Program not found'}</p>
      </div>
    );
  }

  const fmtDate = (d?: string) =>
    d ? formatDateCustom(d, { month: 'short', day: 'numeric', year: 'numeric' }, tz) : '—';

  const phases = program.phases || [];
  const requirements = programRequirements ?? [];
  const inProgram = enrollments?.filter((e) => e.status === 'active' || e.status === 'on_hold').length;

  const sectionHeading: React.CSSProperties = {
    fontSize: '11pt',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    borderBottom: '1px solid #ddd',
    paddingBottom: '3pt',
    marginBottom: '6pt',
    marginTop: '16pt',
  };
  const cellStyle: React.CSSProperties = {
    border: '1px solid #ccc',
    padding: '3pt 6pt',
    fontSize: '9pt',
    verticalAlign: 'top',
  };
  const headerCell: React.CSSProperties = {
    ...cellStyle,
    fontWeight: 600,
    backgroundColor: '#f5f5f5',
    fontSize: '8pt',
    textTransform: 'uppercase',
    letterSpacing: '0.03em',
  };

  return (
    <>
      <PrintPageStyles margin="0.5in 0.6in" />

      <div className="mx-auto my-8 max-w-[8.5in] bg-white shadow-lg print:my-0 print:shadow-none">
        <div
          className="p-8 print:p-0"
          style={{
            fontFamily: 'Georgia, "Times New Roman", serif',
            color: '#111',
            fontSize: '10pt',
            lineHeight: '1.5',
          }}
        >
          {/* Header */}
          <div style={{ borderBottom: '3px solid #111', paddingBottom: '10pt', marginBottom: '14pt' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h1 style={{ fontSize: '18pt', fontWeight: 'bold', margin: '0 0 2pt 0' }}>Training Program</h1>
                <p style={{ fontSize: '14pt', margin: '0 0 4pt 0' }}>{program.name}</p>
                {program.description && (
                  <p style={{ fontSize: '10pt', color: '#555', margin: 0, maxWidth: '5in' }}>{program.description}</p>
                )}
              </div>
              <div style={{ textAlign: 'right', fontSize: '9pt', color: '#666' }}>
                <p style={{ margin: 0 }}>Generated: {formatDate(new Date(), tz)}</p>
                {program.code && <p style={{ margin: 0 }}>Code: {program.code}</p>}
                {program.version && <p style={{ margin: 0 }}>Version: {program.version}</p>}
              </div>
            </div>
          </div>

          {/* Program Details Grid */}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '14pt' }}>
            <tbody>
              <tr>
                <td style={cellStyle}>
                  <strong>Structure:</strong> {enumLabel(program.structure_type) || '—'}
                </td>
                <td style={cellStyle}>
                  <strong>Target Position:</strong>{' '}
                  {departmentSeatLabel(program.target_position, departmentSeats) || program.target_position || 'All'}
                </td>
                <td style={cellStyle}>
                  <strong>Time Limit:</strong>{' '}
                  {program.time_limit_days
                    ? `${program.time_limit_days} ${program.time_limit_days === 1 ? 'day' : 'days'}`
                    : 'None'}
                </td>
                <td style={cellStyle}>
                  <strong>Enrolled:</strong> {inProgram ?? '—'}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Phases */}
          {phases.length > 0 && (
            <div>
              <h2 style={sectionHeading}>Program Phases</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ ...headerCell, width: '40pt' }}>
                      #
                    </th>
                    <th scope="col" style={headerCell}>
                      Phase Name
                    </th>
                    <th scope="col" style={headerCell}>
                      Description
                    </th>
                    <th scope="col" style={{ ...headerCell, width: '80pt' }}>
                      Time Limit
                    </th>
                    <th scope="col" style={{ ...headerCell, width: '80pt' }}>
                      Requirements
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {phases
                    .sort((a, b) => a.phase_number - b.phase_number)
                    .map((phase) => {
                      const phaseReqs = requirements.filter((r) => r.phase_id === phase.id);
                      return (
                        <tr key={phase.id}>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>{phase.phase_number}</td>
                          <td style={{ ...cellStyle, fontWeight: 600 }}>{phase.name}</td>
                          <td style={cellStyle}>{phase.description || '—'}</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>
                            {phase.time_limit_days ? `${phase.time_limit_days}d` : '—'}
                          </td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>
                            {programRequirements === null ? '—' : phaseReqs.length}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          {/* Requirements */}
          {programRequirements === null && (
            <p style={{ border: '1px solid #111', padding: '6pt', marginTop: '16pt' }}>
              The program&rsquo;s requirements could not be loaded, so this sheet leaves them out. Reload the page
              before printing.
            </p>
          )}
          {requirements.length > 0 && (
            <div>
              <h2 style={sectionHeading}>Program Requirements</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th scope="col" style={headerCell}>
                      Requirement
                    </th>
                    <th scope="col" style={headerCell}>
                      Phase
                    </th>
                    <th scope="col" style={{ ...headerCell, width: '60pt' }}>
                      Required
                    </th>
                    <th scope="col" style={headerCell}>
                      Description
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {requirements
                    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
                    .map((req) => {
                      const phase = phases.find((p) => p.id === req.phase_id);
                      return (
                        <tr key={req.id}>
                          <td style={cellStyle}>{req.requirement?.name || '—'}</td>
                          <td style={cellStyle}>{phase?.name || '—'}</td>
                          <td style={{ ...cellStyle, textAlign: 'center' }}>
                            {req.requirement?.active === false
                              ? 'Not currently required'
                              : req.is_required
                                ? 'Yes'
                                : 'Optional'}
                          </td>
                          <td style={cellStyle}>
                            {req.program_specific_description || req.requirement?.description || '—'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          {/* Enrolled Members */}
          {enrollments !== null && enrollments.length > 0 && (
            <div style={{ pageBreakBefore: phases.length > 3 ? 'always' : 'auto' }}>
              <h2 style={sectionHeading}>Enrolled Members</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th scope="col" style={headerCell}>
                      Member
                    </th>
                    <th scope="col" style={headerCell}>
                      Status
                    </th>
                    <th scope="col" style={{ ...headerCell, width: '70pt' }}>
                      Progress
                    </th>
                    <th scope="col" style={headerCell}>
                      Enrolled
                    </th>
                    <th scope="col" style={headerCell}>
                      Target
                    </th>
                    <th scope="col" style={headerCell}>
                      Current Phase
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {enrollments.map((e) => (
                    <tr key={e.id}>
                      <td style={cellStyle}>{e.user_name || e.user_id}</td>
                      <td style={cellStyle}>{enumLabel(e.status)}</td>
                      <td style={{ ...cellStyle, textAlign: 'center' }}>{Math.round(e.progress_percentage)}%</td>
                      <td style={cellStyle}>{fmtDate(e.enrolled_at)}</td>
                      <td style={cellStyle}>{fmtDate(e.target_completion_date)}</td>
                      {/* ProgramEnrollmentResponse serializes current_phase_id
                          and no nested phase, so the name is resolved from the
                          programme's own phases — the same way the requirements
                          table above resolves its phase column. */}
                      <td style={cellStyle}>{phases.find((p) => p.id === e.current_phase_id)?.name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer */}
          <div
            style={{
              marginTop: '24pt',
              borderTop: '1px solid #ddd',
              paddingTop: '6pt',
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '8pt',
              color: '#aaa',
            }}
          >
            <span>The Logbook — Training Program Record</span>
            <span>Generated {formatDate(new Date(), tz)}</span>
          </div>
        </div>
      </div>
    </>
  );
};

export default ProgramPrintPage;
