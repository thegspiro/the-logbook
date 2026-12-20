/**
 * Prices on a screening requirement (owner decisions 2026-12-16 and
 * 2026-12-17): a standard price, prices for particular positions, and how
 * often the clinic bills.
 *
 * The API stores a cost as `Numeric(10, 2)` and sends it back as a decimal
 * string, so the form sends one too: a float would turn $125.10 into
 * 125.09999999999999 on the way.
 */

import { formatCurrency } from '../../../utils/currencyFormatting';
import { BILLING_CADENCE_LABELS, ScreeningStatus, type ScreeningRecord, type ScreeningRequirement } from '../types';

/** The largest price the column holds (`MAX_SCREENING_COST` in schemas/medical_screening.py). */
export const MAX_SCREENING_COST = 99_999_999.99;

/** As `MAX_POSITION_COSTS` in schemas/medical_screening.py. */
export const MAX_POSITION_COSTS = 50;

export type ParsedCost = { value: string | null } | { error: string };

/**
 * A typed price as the decimal string the API takes, `null` for a blank box,
 * or the reason it cannot be one. A leading `$` and thousands commas are
 * accepted because that is how people type money, but only commas that group
 * thousands: `125,50` is a decimal comma, and dropping it would save $12,550.
 */
export function parseCost(text: string, label = 'Cost'): ParsedCost {
  const trimmed = text.trim();
  if (!trimmed) return { value: null };
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(trimmed)) {
    return { error: `${label} must be an amount in dollars and cents, such as 125 or 125.50.` };
  }
  const cleaned = trimmed.replace(/^\$/, '').replace(/,/g, '');
  if (Number(cleaned) > MAX_SCREENING_COST) return { error: `${label} is too large.` };
  const [whole = '0', cents = ''] = cleaned.split('.');
  return { value: `${String(Number(whole))}.${cents.padEnd(2, '0')}` };
}

/**
 * One line saying what a requirement costs and how it is billed, or null when
 * it is not priced at all.
 */
export function costSummary(
  requirement: Pick<ScreeningRequirement, 'standard_cost' | 'position_costs' | 'billing_cadence'>
): string | null {
  const parts: string[] = [];
  if (requirement.standard_cost != null) parts.push(`${formatCurrency(requirement.standard_cost)} per visit`);
  for (const price of requirement.position_costs) {
    // A removed position's price applies to nobody; the editor shows it for repair.
    if (price.position_removed) continue;
    parts.push(`${price.position} ${formatCurrency(price.cost)}`);
  }
  if (parts.length === 0) return null;
  const billing = BILLING_CADENCE_LABELS[requirement.billing_cadence] ?? requirement.billing_cadence;
  return `Cost: ${parts.join(', ')}. Billed ${billing.toLowerCase()}.`;
}

/**
 * Whether a saved record says a paid visit took place: any outcome but a
 * booking or a waiver, once it has the date it happened and that date is not
 * after `today` (the department's `YYYY-MM-DD`). Mirrors `visit_held_on` in
 * services/medical_screening_service.py, which decides whether the visit has
 * a charge: a result dated next week is not charged, nor its cost set, until
 * next week.
 */
export function recordsAVisit(record: Pick<ScreeningRecord, 'status' | 'completed_date'>, today: string): boolean {
  if (record.status === ScreeningStatus.SCHEDULED || record.status === ScreeningStatus.WAIVED) return false;
  const day = record.completed_date?.slice(0, 10) ?? '';
  return day !== '' && day <= today;
}
