import { FieldType } from '../../constants/enums';
import type { FormField } from '../../services/api';
import { formatCalendarDate, formatDate, formatShortDateTime, formatTimeOfDay } from '../../utils/dateFormatting';

/** "2026-12-05T14:30", as a datetime-local control submits it: no zone. */
const WALL_CLOCK_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;

/**
 * A Date & Time answer is the time the submitter picked, stored exactly as the
 * control sent it, with no zone. Formatting it as an instant read it as the
 * viewer's browser time and then converted it to the department's, so anyone
 * whose computer is set to another zone saw a different time from the one
 * submitted. It is shown as written. A value that does carry a zone (an API
 * client) is a real instant and is still converted.
 */
const formatDateTimeAnswer = (value: string, tz: string): string => {
  const match = WALL_CLOCK_DATETIME.exec(value.trim());
  if (match) return `${formatCalendarDate(match[1] ?? '')}, ${formatTimeOfDay(match[2] ?? '')}`;
  const formatted = formatShortDateTime(value, tz);
  return formatted === 'N/A' ? value : formatted;
};

/** A Date, Time or Date & Time answer as a person reads it; anything else as it is. */
export const formatDateAnswer = (type: string, value: string, tz: string): string => {
  switch (type) {
    case FieldType.DATE:
      try {
        return formatDate(value, tz);
      } catch {
        return value;
      }
    case FieldType.TIME:
      return formatTimeOfDay(value);
    case FieldType.DATETIME:
      return formatDateTimeAnswer(value, tz);
    default:
      return value;
  }
};

/** The label of the choice an answer names, or the answer when no choice has it. */
export const choiceLabel = (field: FormField | undefined, value: string): string =>
  field?.options?.find((o) => o.value === value)?.label ?? value;
