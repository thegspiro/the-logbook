import type { MembershipTier, TierAdvancement } from '../types/user';
import { formatNumber } from './dateFormatting';

const counted = (value: number, one: string, many: string): string =>
  `${formatNumber(value)} ${value === 1 ? one : many}`;

type Criteria = Pick<MembershipTier, 'years_required' | 'hours_required' | 'calls_required' | 'criteria_match'>;

/**
 * What a tier asks for, in one sentence. Mirrors `reaches_tier` in
 * `membership_tier_service.py`: years of 0 are not a way in when the tier asks
 * for hours or calls.
 */
export function describeTierCriteria(tier: Criteria): string {
  const parts: string[] = [];
  if (tier.years_required > 0) parts.push(counted(tier.years_required, 'year', 'years') + ' of service');
  if (tier.hours_required) parts.push(counted(tier.hours_required, 'hour', 'hours'));
  if (tier.calls_required) parts.push(counted(tier.calls_required, 'call', 'calls'));
  if (parts.length === 0) return 'Nothing more is asked of a member to reach this tier.';
  const joiner = tier.criteria_match === 'any' ? 'or' : 'and';
  const last = parts[parts.length - 1] ?? '';
  const list = parts.length === 1 ? last : `${parts.slice(0, -1).join(', ')} ${joiner} ${last}`;
  return `Reached with ${list}.`;
}

/** What a waiting member has against each thing the tier asks for. */
export function describeTierProgress(member: TierAdvancement): string {
  const parts: string[] = [];
  const asksMore = Boolean(member.hours_required || member.calls_required);
  if (member.years_required > 0 || !asksMore) {
    parts.push(`${formatNumber(member.credited_years)} of ${formatNumber(member.years_required)} years`);
  }
  if (member.hours_required) {
    parts.push(`${formatNumber(member.credited_hours ?? 0)} of ${formatNumber(member.hours_required)} hours`);
  }
  if (member.calls_required) {
    parts.push(`${formatNumber(member.credited_calls ?? 0)} of ${formatNumber(member.calls_required)} calls`);
  }
  const rule = parts.length > 1 ? (member.criteria_match === 'any' ? ' (any one is enough)' : ' (all are needed)') : '';
  return parts.join(' · ') + rule;
}
