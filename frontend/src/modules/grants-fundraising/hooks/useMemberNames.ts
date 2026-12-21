/**
 * Names for the member ids grant records store (`assigned_to`).
 *
 * W68: the applications list printed `assignedTo` as given — once the form
 * stored a member's id, that was a UUID. The list needs members.view or
 * users.view, which fundraising.manage does not imply, so a refusal leaves the
 * map empty and callers fall back to a neutral label rather than the id.
 *
 * Read from `GET /users`, not the member directory. Both list current
 * members only for a caller without members.manage (owner decision,
 * 2026-12-20), but `GET /users` lists former ones too for a membership
 * manager, who then sees who a grant or task was assigned to. Everybody
 * else reads "Former member" for an assignee who has left.
 */

import { useEffect, useState } from 'react';
import { userService } from '@/services/userServices';
import type { MemberDirectoryEntry } from '@/services/memberDirectoryService';
import { FORMER_MEMBER_LABEL } from '@/utils/memberName';

export const memberLabel = (m: MemberDirectoryEntry): string =>
  m.display_name || m.full_name || `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() || 'Unnamed member';

export interface MemberNames {
  /** Every member, former ones included, or null while loading / when the list is refused. */
  members: MemberDirectoryEntry[] | null;
  /** The member's name, or `fallback` for an id the directory does not list. */
  nameOf: (id: string | null | undefined, fallback?: string) => string;
}

export const useMemberNames = (): MemberNames => {
  const [members, setMembers] = useState<MemberDirectoryEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    userService
      .getUsers()
      .then((list) => {
        if (!cancelled) setMembers(list);
      })
      .catch(() => {
        if (!cancelled) setMembers(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const nameOf = (id: string | null | undefined, fallback = FORMER_MEMBER_LABEL): string => {
    if (!id) return '--';
    const match = members?.find((m) => m.id === id);
    return match ? memberLabel(match) : fallback;
  };

  return { members, nameOf };
};
