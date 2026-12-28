/** How the inventory work queues word a deadline and a filing date. */
import { formatDate } from '../../../utils/dateFormatting';
import type { EquipmentRequestItem } from '../types';
import { sizeLabel } from '../types';

export const DAY_MS = 86_400_000;

/** A deadline that is an instant (a loan's return time, a clearance deadline). */
export const deadlineLabel = (
  value: string | undefined,
  fallback: string,
  tz: string,
  formatter: (date: string, tz: string) => string = formatDate
) => {
  if (!value) return fallback;
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / DAY_MS);
  const formatted = formatter(value, tz);
  return days > 0 ? `${days}d overdue · due ${formatted}` : `Due ${formatted}`;
};

/**
 * When something was raised — a gear request, a return, a write-off, a
 * clearance opened. A filing date is not a deadline, so it is never worded
 * as overdue: "3d overdue" on a request filed three days ago told the officer
 * it had missed a due date it never had.
 */
export const raisedLabel = (value: string | undefined, verb: string, fallback: string, tz: string) => {
  if (!value) return fallback;
  const date = new Date(value);
  const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / DAY_MS));
  return `${verb} ${days === 0 ? 'today' : `${days}d ago`} · ${formatDate(date, tz)}`;
};

export const times = (quantity: number, name: string) => (quantity > 1 ? `${quantity} × ${name}` : name);

/** What a gear request asks for: "Wants to borrow 2 × Portable radio". */
export const askingFor = (request: EquipmentRequestItem): string => {
  const verb = request.requested_duration === 'temporary' ? 'Wants to borrow' : 'Wants';
  const size = request.requested_size ? `, size ${sizeLabel(request.requested_size)}` : '';
  return `${verb} ${times(request.quantity, request.item_name)}${size}`;
};
