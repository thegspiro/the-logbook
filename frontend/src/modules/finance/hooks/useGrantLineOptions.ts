/**
 * The open grants' budget lines a request form may charge. The server
 * validates the line on save, so a failed read does not block the form, but
 * it is reported (`loadFailed`) with a `retry`: read as an empty list it would
 * hide the picker, and a member meaning to charge a grant would save the
 * request charged to nothing.
 */

import { useCallback, useEffect, useState } from 'react';
import { grantLinesService } from '../services/api';
import type { GrantChargeOption } from '../types';

export interface GrantLineOptions {
  grants: GrantChargeOption[];
  loadFailed: boolean;
  retry: () => void;
}

export function useGrantLineOptions(): GrantLineOptions {
  const [grants, setGrants] = useState<GrantChargeOption[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    grantLinesService
      .list()
      .then((next) => {
        if (!current) return;
        setGrants(next);
        setLoadFailed(false);
      })
      .catch(() => {
        if (current) setLoadFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { grants, loadFailed, retry };
}
