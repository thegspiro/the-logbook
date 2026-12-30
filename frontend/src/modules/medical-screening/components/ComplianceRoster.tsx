/**
 * The department's screening standing, one row per member and open prospect,
 * with a filter — "Not compliant" is the overdue view an officer works from.
 *
 * Rows and totals come from `GET /medical-screening/compliance`, graded by the
 * same rule as the per-subject summary a row opens, so the two cannot
 * disagree. The filter is applied on the server; the totals always describe
 * everyone.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Loader2 } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import type { ComplianceRoster as Roster, ComplianceRosterFilter, ComplianceRowStanding } from '../types';
import type { ComplianceSubject } from './SubjectCompliancePanel';
import { getErrorMessage } from '../../../utils/errorHandling';

const FILTERS: ReadonlyArray<readonly [ComplianceRosterFilter | '', string]> = [
  ['', 'Everyone'],
  ['not_compliant', 'Not compliant (overdue or missing)'],
  ['expiring_soon', 'Expiring within 30 days'],
  ['compliant', 'Compliant'],
  ['awaiting_result', 'Waiting on the doctor'],
  ['follow_up', 'Follow-up needed'],
  ['missing_birthday', 'Birthday needed'],
];

const STANDING_LABELS: Record<ComplianceRowStanding, string> = {
  not_compliant: 'Not compliant',
  expiring_soon: 'Expiring soon',
  compliant: 'Compliant',
  not_applicable: 'Not applicable',
};

const STANDING_CLASSES: Record<ComplianceRowStanding, string> = {
  not_compliant: 'text-red-700 dark:text-red-300',
  expiring_soon: 'text-amber-700 dark:text-amber-300',
  compliant: 'text-green-700 dark:text-green-300',
  not_applicable: 'text-theme-text-muted',
};

interface ComplianceRosterProps {
  onOpen: (subject: ComplianceSubject) => void;
  /** Changes when something outside the roster has changed what it shows. */
  reloadKey?: number | undefined;
}

export const ComplianceRoster: React.FC<ComplianceRosterProps> = ({ onOpen, reloadKey = 0 }) => {
  // In the URL, so the reminder email can open the list of people waiting on
  // the doctor.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('standing');
  const standing = FILTERS.find(([value]) => value === requested)?.[0] ?? '';
  const setStanding = (value: string) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set('standing', value);
        else next.delete('standing');
        return next;
      },
      { replace: true }
    );
  const [roster, setRoster] = useState<Roster | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Switching the filter while a request is in flight must not let the older
  // response land last and show its rows under the newer filter's name.
  const latestRequest = useRef(0);

  const load = useCallback(async (filter: ComplianceRosterFilter | '') => {
    const request = ++latestRequest.current;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await medicalScreeningService.getComplianceRoster(filter || undefined);
      if (request === latestRequest.current) setRoster(result);
    } catch (err: unknown) {
      if (request === latestRequest.current) setLoadError(getErrorMessage(err, 'Could not load compliance.'));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(standing);
  }, [load, standing, reloadKey]);

  const noRequirements = roster?.total_requirements === 0;

  return (
    <section aria-labelledby="compliance-roster-heading" className="space-y-3">
      <h3 id="compliance-roster-heading" className="text-theme-text-primary text-sm font-medium">
        Department compliance
      </h3>

      {roster && !noRequirements && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ['Requirements', roster.total_requirements],
              ['Compliant', roster.compliant],
              ['Not compliant', roster.not_compliant],
              ['Expiring soon', roster.expiring_soon],
              ['Waiting on the doctor', roster.awaiting_result],
              ['Follow-up needed', roster.follow_up],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="card-secondary p-3">
              <dt className="text-theme-text-muted text-xs">{label}</dt>
              <dd className="text-theme-text-primary text-lg font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {noRequirements ? (
        // An empty requirement set is not a compliant department.
        <p className="text-theme-text-muted text-sm">
          No screening requirements are active, so nobody is graded. Add one on the Requirements tab.
        </p>
      ) : (
        <>
          <label className="form-label block">
            Show
            <select
              className="form-input mt-1 block w-full sm:max-w-xs"
              value={standing}
              onChange={(event) => setStanding(event.target.value)}
            >
              {FILTERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          {roster && roster.missing_birthday > 0 && standing !== 'missing_birthday' && (
            <div className="alert-warning mt-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm">
                {roster.missing_birthday === 1
                  ? '1 person has no birthday on file, so their due date can’t be worked out.'
                  : `${roster.missing_birthday} people have no birthday on file, so their due dates can’t be worked out.`}
              </span>
              <button type="button" className="btn-secondary btn-sm" onClick={() => setStanding('missing_birthday')}>
                Show them
              </button>
            </div>
          )}

          {loadError && (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {loadError}
            </p>
          )}
          {loading && !roster && (
            <p className="text-theme-text-muted flex items-center gap-2 text-sm" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
            </p>
          )}

          {roster && roster.rows.length === 0 && !loading && (
            <p className="text-theme-text-muted text-sm">
              {standing ? 'Nobody matches this filter.' : 'No members or open prospects to grade.'}
            </p>
          )}

          {roster && roster.rows.length > 0 && (
            <ul className="divide-theme-surface-border card divide-y" aria-busy={loading}>
              {roster.rows.map((row) => (
                <li
                  key={`${row.subject_type}:${row.subject_id}`}
                  className="flex flex-wrap items-center justify-between gap-2 p-3"
                >
                  <div>
                    <p className="text-theme-text-primary text-sm font-medium">
                      {row.subject_name || 'Unnamed'}
                      {row.subject_type === 'prospect' && (
                        <span className="text-theme-text-muted ml-2 text-xs">Prospect</span>
                      )}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {/* Out of the requirements that apply to this person (the
                          backend grades each row on its position-scoped set),
                          not the department's total: a non-driver meeting both
                          of his read "2 of 3" beside "Compliant". */}
                      {row.standing === 'not_applicable'
                        ? 'No requirement applies'
                        : `${row.compliant_count} of ${row.compliant_count + row.non_compliant_count} met`}
                      {row.non_compliant_count > 0 ? ` · ${row.non_compliant_count} not met` : ''}
                      {row.expiring_soon_count > 0 ? ` · ${row.expiring_soon_count} expiring soon` : ''}
                      {row.awaiting_result_count > 0 ? ' · waiting on the doctor' : ''}
                      {row.follow_up_count > 0 ? ' · follow-up needed' : ''}
                      {row.missing_birthday ? ' · birthday needed' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-medium ${STANDING_CLASSES[row.standing]}`}>
                      {STANDING_LABELS[row.standing]}
                    </span>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      aria-label={`View ${row.subject_name || 'unnamed'} compliance`}
                      onClick={() =>
                        onOpen({ type: row.subject_type, id: row.subject_id, name: row.subject_name || 'Unnamed' })
                      }
                    >
                      View
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
};
