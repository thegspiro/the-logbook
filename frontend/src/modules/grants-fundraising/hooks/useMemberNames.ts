/**
 * Names for the member ids grant records store (`assigned_to`).
 *
 * W68: the applications list printed `assignedTo` as given — once the form
 * stored a member's id, that was a UUID. The list needs members.view or
 * users.view, which fundraising.manage does not imply, so a refusal leaves the
 * map empty and callers fall back to a neutral label rather than the id.
 *
 * Read from `GET /users`, not the member directory: the directory lists
 * current members only (owner decision, 2026-12-20), and a grant or task
 * assigned to somebody who has since been dropped or retired must still name
 * them. Both answer to the same permissions.
 */

import { useEffect, useState } from 'react';
import { userService } from '@/services/userServices';
import type { MemberDirectoryEntry } from '@/services/memberDirectoryService';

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

  const nameOf = (id: string | null | undefined, fallback = 'Assigned member'): string => {
    if (!id) return '--';
    const match = members?.find((m) => m.id === id);
    return match ? memberLabel(match) : fallback;
  };

  return { members, nameOf };
};
