import type { MemberInventorySummary } from '../../../services/api';
import { displayNameOf } from '../../../utils/memberName';

export const memberDisplayName = (member: MemberInventorySummary): string => displayNameOf(member) || member.username;

/**
 * What the member holds, by kind, in the Members page's words ("1 permanent ·
 * 2 issued"). The total adds assignments, loans and issued pool units, so
 * calling it "items assigned" told a quartermaster that two boxes of gloves
 * issued from a pool were two assigned items (workflow review W40-9).
 */
export const holdingsSummary = (member: MemberInventorySummary): string => {
  const parts: Array<[number, string]> = [
    [member.permanent_count, 'permanent'],
    [member.checkout_count, 'checked out'],
    [member.issued_count, 'issued'],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}`)
    .join(' · ');
};

/** The members a typed name, username or membership number finds, in name order. Everyone, when nothing is typed. */
export const searchMembers = (members: MemberInventorySummary[], search: string): MemberInventorySummary[] => {
  const q = search.trim().toLowerCase();
  const sorted = [...members].sort((a, b) => memberDisplayName(a).localeCompare(memberDisplayName(b)));
  if (!q) return sorted;
  return sorted.filter((member) => {
    // The legal name too, so a member can be found by either name.
    const name = `${memberDisplayName(member)} ${member.full_name ?? ''}`.toLowerCase();
    return (
      name.includes(q) ||
      (member.membership_number ?? '').toLowerCase().includes(q) ||
      member.username.toLowerCase().includes(q)
    );
  });
};
