/**
 * The department's positions, as a stage's settings offer them: every one but
 * the baseline Member position, which everyone holds, highest priority first.
 *
 * The server grades by the position's slug, so that is the key. A stored value
 * the department no longer has stays in the list, marked, so a requirement is
 * never dropped without someone removing it.
 */

import { useEffect, useMemo, useState } from 'react';
import { roleService } from '../../../../services/api';
import type { Role } from '../../../../types/role';

interface PositionOptions {
  options: { key: string; label: string }[];
  isLoading: boolean;
  failed: boolean;
}

const humanize = (key: string): string =>
  key
    .trim()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

export function usePositionOptions(value: string[]): PositionOptions {
  const [roles, setRoles] = useState<Role[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    roleService
      .getRoles()
      .then((loaded) => {
        if (!cancelled) setRoles(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(() => {
    const offered = roles
      .filter((role) => role.slug !== 'member')
      .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
      .map((role) => ({ key: role.slug, label: role.name }));
    const known = new Set(offered.map((o) => o.key.toLowerCase()));
    const orphans = value
      .filter((key) => key.trim() && !known.has(key.trim().toLowerCase()))
      .map((key) => ({ key, label: `${humanize(key)} (not a current position)` }));
    return [...offered, ...orphans];
  }, [roles, value]);

  return { options, isLoading, failed };
}
