/**
 * A quorum figure as it is typed and described. The server applies it
 * (`QuorumService`) and refuses what `quorumFigureProblem` refuses.
 */

import type { QuorumRuleType } from '../types/minutes';

export const QUORUM_COUNT_MAX = 100_000;

/** Why a typed figure cannot be saved, or null when it can. */
export const quorumFigureProblem = (type: QuorumRuleType, typed: string): string | null => {
  const text = typed.trim();
  if (type === 'count') {
    const whole = /^\d+$/.test(text) ? Number(text) : 0;
    return whole >= 1 && whole <= QUORUM_COUNT_MAX ? null : 'Enter a whole number of members, 1 or more.';
  }
  const percent = /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : 0;
  return percent > 0 && percent <= 100
    ? null
    : 'Enter a percentage above 0 and up to 100, with at most two decimal places.';
};

export const describeQuorumRule = (type: QuorumRuleType | null | undefined, threshold: number | null | undefined) => {
  if (!type || threshold === null || threshold === undefined) return 'no quorum is set';
  if (type === 'percentage') return `${threshold}% of current members`;
  return threshold === 1 ? '1 member' : `${threshold} members`;
};

/** Members needed for a percentage, rounded up as the server rounds it. */
export const membersNeeded = (percentage: number, membership: number): number =>
  Math.max(1, Math.ceil((percentage * membership) / 100 - 1e-9));
