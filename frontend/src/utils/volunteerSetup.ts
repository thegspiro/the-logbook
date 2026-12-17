/**
 * The volunteer setup time of an outreach event (owner decision, 2026-12-17).
 *
 * The public is told when the event starts; the members staffing it are asked
 * to arrive some minutes earlier to set up, and their signup sheet starts
 * then. The server does the same arithmetic in
 * backend/app/utils/volunteer_setup.py, and its limit is the one here.
 */

/** The schema's upper bound (MAX_VOLUNTEER_SETUP_MINUTES): eight hours. */
export const MAX_VOLUNTEER_SETUP_MINUTES = 480;

/** The setup times the forms offer. A stored value outside them is kept and shown. */
export const VOLUNTEER_SETUP_CHOICES: readonly number[] = [15, 30, 45, 60, 90, 120];

/** Stored setup minutes as a number: null, zero, junk and negatives are none. */
export function setupMinutes(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return 0;
  return Math.min(value, MAX_VOLUNTEER_SETUP_MINUTES);
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function setupLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (rest > 0 || hours === 0) parts.push(`${rest} ${rest === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}

/**
 * When volunteers are asked to arrive, as a UTC ISO string, or null when the
 * event has no setup time or no usable start: the callers add an arrival line
 * only when it says something the start time does not.
 */
export function volunteerArrival(
  startIso: string | null | undefined,
  minutes: number | null | undefined
): string | null {
  const lead = setupMinutes(minutes);
  if (!startIso || lead === 0) return null;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() - lead * 60 * 1000).toISOString();
}
