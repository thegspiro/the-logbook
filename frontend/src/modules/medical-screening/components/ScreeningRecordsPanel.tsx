/**
 * Screening Records Panel
 *
 * The Records tab: every screening record, a page at a time, narrowed by
 * person or screening type (MS2-19, owner decision 2026-12-15).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Loader2, Mail, Stethoscope, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { medicalScreeningService } from '../services/api';
import { SelfRecordedBadge } from './SelfRecordedBadge';
import { Pagination } from '../../../components/ux/Pagination';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { DEFAULT_PAGE_SIZE } from '../../../constants/config';
import { getErrorMessage } from '../../../utils/errorHandling';
import { formatCalendarDate, formatTimeOfDay, getTodayLocalDate } from '../../../utils/dateFormatting';
import { ScreeningStatus, SCREENING_TYPE_LABELS, SCREENING_STATUS_LABELS, SCREENING_STATUS_COLORS } from '../types';
import type { ScreeningRecord, ScreeningSubjects } from '../types';

interface ScreeningRecordsPanelProps {
  canManage: boolean;
  canViewNarrative: boolean;
  onEdit: (record: ScreeningRecord) => void;
  onDelete: (record: ScreeningRecord) => void;
}

const typeLabel = (record: ScreeningRecord) => SCREENING_TYPE_LABELS[record.screening_type] ?? record.screening_type;

/** The person filter's value: which kind of subject, then the id. */
const personParams = (person: string): { user_id?: string; prospect_id?: string } => {
  const [kind, id] = person.split(':');
  if (!id) return {};
  return kind === 'prospect' ? { prospect_id: id } : { user_id: id };
};

export const ScreeningRecordsPanel: React.FC<ScreeningRecordsPanelProps> = ({
  canManage,
  canViewNarrative,
  onEdit,
  onDelete,
}) => {
  const { records, recordsTotal, recordsVersion, recordsLoading, recordsError, fetchRecords } =
    useMedicalScreeningStore();
  const { confirm } = useConfirm();
  const today = getTodayLocalDate(useTimezone());

  const [person, setPerson] = useState('');
  const [screeningType, setScreeningType] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [subjects, setSubjects] = useState<ScreeningSubjects | null>(null);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchRecords({
        ...personParams(person),
        ...(screeningType ? { screening_type: screeningType } : {}),
        skip: (page - 1) * pageSize,
        limit: pageSize,
      }),
    [fetchRecords, person, screeningType, page, pageSize]
  );

  useEffect(() => {
    void load();
  }, [load, recordsVersion]);

  // Deleting the last record on the last page leaves that page empty.
  const lastPage = Math.max(1, Math.ceil(recordsTotal / pageSize));
  useEffect(() => {
    if (!recordsLoading && !recordsError && page > lastPage) setPage(lastPage);
  }, [recordsLoading, recordsError, page, lastPage]);

  // The list of people is a manager's read, so only a manager gets the filter.
  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    medicalScreeningService
      .listSubjects(true)
      .then((loaded) => {
        if (!cancelled) setSubjects(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) setSubjectsError(getErrorMessage(err, 'Could not load members and applicants'));
      });
    return () => {
      cancelled = true;
    };
  }, [canManage]);

  const resend = async (record: ScreeningRecord) => {
    const name = record.user_name ?? record.prospect_name ?? 'this person';
    const agreed = await confirm({
      title: 'Send the appointment email again?',
      message: `${name} is emailed the appointment on ${formatCalendarDate(record.scheduled_date ?? '')} and a link to the physicals page again. The date does not change.`,
      confirmLabel: 'Send Email',
      cancelLabel: 'Not Now',
    });
    if (!agreed) return;
    setResendingId(record.id);
    try {
      await medicalScreeningService.resendScheduleNotice(record.id);
      toast.success(`Appointment email sent to ${name}`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not send the appointment email'));
    } finally {
      setResendingId(null);
    }
  };

  const isFiltered = person !== '' || screeningType !== '';
  const isFirstLoad = recordsLoading && records.length === 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        {canManage && (
          <div className="sm:w-72">
            <label htmlFor="records-person" className="form-label">
              Person
            </label>
            <select
              id="records-person"
              className="form-input"
              value={person}
              disabled={!subjects}
              aria-describedby={subjectsError ? 'records-person-error' : undefined}
              onChange={(e) => {
                setPerson(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Everyone</option>
              {subjects && subjects.members.length > 0 && (
                <optgroup label="Members">
                  {subjects.members.map((subject) => (
                    <option key={subject.id} value={`member:${subject.id}`}>
                      {subject.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {subjects && subjects.prospects.length > 0 && (
                <optgroup label="Applicants">
                  {subjects.prospects.map((subject) => (
                    <option key={subject.id} value={`prospect:${subject.id}`}>
                      {subject.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {subjectsError && (
              <p id="records-person-error" role="alert" className="mt-1 text-xs text-red-800 dark:text-red-300">
                {subjectsError}
              </p>
            )}
          </div>
        )}
        <div className="sm:w-60">
          <label htmlFor="records-type" className="form-label">
            Screening type
          </label>
          <select
            id="records-type"
            className="form-input"
            value={screeningType}
            onChange={(e) => {
              setScreeningType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All types</option>
            {Object.entries(SCREENING_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {recordsError && (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <span className="text-sm">{recordsError}</span>
          <button type="button" onClick={() => void load()} className="btn-secondary text-sm">
            Try again
          </button>
        </div>
      )}

      {isFirstLoad && (
        <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
          <span className="sr-only">Loading records</span>
        </div>
      )}

      {!isFirstLoad && !recordsError && records.length === 0 && (
        <div className="border-theme-surface-border rounded-lg border border-dashed py-12 text-center">
          <Stethoscope className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
          {isFiltered ? (
            <p className="text-theme-text-muted">No records match these filters.</p>
          ) : (
            <>
              <p className="text-theme-text-muted mb-1">No screening records yet.</p>
              <p className="text-theme-text-muted text-sm">Add a record when a screening is scheduled or completed.</p>
            </>
          )}
        </div>
      )}

      {!recordsError && records.length > 0 && (
        <div className="space-y-3" aria-busy={recordsLoading}>
          {records.map((record) => {
            const subjectName = record.user_name ?? record.prospect_name ?? 'unlinked';
            const canResend =
              canManage &&
              record.status === ScreeningStatus.SCHEDULED &&
              Boolean(record.user_id || record.prospect_id) &&
              (record.scheduled_date ?? '') >= today;
            return (
              <div key={record.id} className="card flex items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-theme-text-primary text-sm font-medium">{typeLabel(record)}</h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${SCREENING_STATUS_COLORS[record.status] ?? ''}`}
                    >
                      {SCREENING_STATUS_LABELS[record.status] ?? record.status}
                    </span>
                    {record.self_recorded && <SelfRecordedBadge />}
                    {!record.requirement_id && (
                      <span
                        className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                        title="A record counts only toward the requirement it is linked to. Edit it to link one."
                      >
                        Not linked to a requirement
                      </span>
                    )}
                  </div>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {record.user_name ??
                      record.prospect_name ??
                      (record.user_id || record.prospect_id ? 'Unknown' : 'Not linked to a member or prospect')}
                    {record.requirement_name ? ` — ${record.requirement_name}` : ''}
                    {canViewNarrative && record.provider_name ? ` — ${record.provider_name}` : ''}
                    {/* Calendar dates, spelled out (W71: these printed as "2026-11-01"). */}
                    {record.scheduled_date
                      ? ` — Scheduled: ${formatCalendarDate(record.scheduled_date)}${
                          record.scheduled_time ? ` at ${formatTimeOfDay(record.scheduled_time)}` : ''
                        }`
                      : ''}
                    {record.completed_date ? ` — Completed: ${formatCalendarDate(record.completed_date)}` : ''}
                    {record.expiration_date ? ` — Expires: ${formatCalendarDate(record.expiration_date)}` : ''}
                  </p>
                </div>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-2">
                    {canResend && (
                      <button
                        type="button"
                        onClick={() => void resend(record)}
                        disabled={resendingId === record.id}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone transition-colors disabled:opacity-50"
                        title="Send the appointment email again"
                        aria-label={`Resend ${subjectName} ${typeLabel(record)} appointment email`}
                      >
                        <Mail className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onEdit(record)}
                      className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone transition-colors"
                      aria-label={`Edit ${subjectName} ${typeLabel(record)} record`}
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(record)}
                      className="text-theme-text-muted touch-target-phone transition-colors hover:text-red-700 dark:hover:text-red-400"
                      aria-label={`Delete ${subjectName} ${typeLabel(record)} record`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          <Pagination
            currentPage={page}
            totalItems={recordsTotal}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      )}
    </div>
  );
};
