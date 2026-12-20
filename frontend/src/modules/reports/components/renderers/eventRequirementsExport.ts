/**
 * The Event Attendance Requirements report's export rows and columns. The
 * columns must equal `event_requirements` in
 * backend/app/data/report_export_columns.json, which the server's CSV and PDF
 * are built from (exportColumnsParity.test.ts).
 */

import { formatCalendarDate } from '@/utils/dateFormatting';
import type { EventRequirementEntry, EventRequirementsReport } from '../../types';

const COLUMNS = [
  { key: 'member_name', header: 'Member' },
  { key: 'requirement_name', header: 'Requirement' },
  { key: 'period_text', header: 'Period' },
  { key: 'attended_count', header: 'Attended' },
  { key: 'target', header: 'Target' },
  { key: 'status_label', header: 'Status' },
  { key: 'events_text', header: 'Events that counted' },
];

/** "Jan 1, 2026 – Dec 31, 2026", as the server's export spells it. */
export const eventRequirementPeriod = (entry: Pick<EventRequirementEntry, 'period_start' | 'period_end'>): string =>
  `${formatCalendarDate(entry.period_start)} – ${formatCalendarDate(entry.period_end)}`;

export const eventRequirementRow = (entry: EventRequirementEntry): Record<string, unknown> => ({
  member_name: entry.member_name,
  requirement_name: entry.requirement_name,
  period_text: eventRequirementPeriod(entry),
  attended_count: entry.attended_count,
  target: entry.target,
  status_label: entry.status_label,
  events_text: entry.events_text,
});

export function getEventRequirementsExportData(data: EventRequirementsReport) {
  return { rows: data.entries.map(eventRequirementRow), columns: COLUMNS };
}
