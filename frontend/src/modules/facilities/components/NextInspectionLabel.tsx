import React from 'react';
import type { Inspection } from '../types';
import { formatCalendarDate } from '../../../utils/dateFormatting';

const NUMERIC_DATE: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric' };

interface NextInspectionLabelProps {
  inspection: Pick<Inspection, 'nextInspectionDate' | 'nextInspectionOverdue' | 'nextInspectionSuperseded'>;
}

/**
 * When the next inspection falls due, and whether that date still counts.
 *
 * Both verdicts are the server's: it is also what the dashboard counts by, so
 * a row that reads "overdue" is always one the "Inspections due" card holds.
 */
const NextInspectionLabel: React.FC<NextInspectionLabelProps> = ({ inspection }) => {
  if (!inspection.nextInspectionDate) return null;
  const day = formatCalendarDate(inspection.nextInspectionDate, NUMERIC_DATE);
  if (inspection.nextInspectionSuperseded) return <span>Next: {day} (replaced by a later inspection)</span>;
  if (inspection.nextInspectionOverdue) {
    return <span className="font-medium text-red-800 dark:text-red-300">Next inspection overdue · due {day}</span>;
  }
  return <span>Next: {day}</span>;
};

export default NextInspectionLabel;
