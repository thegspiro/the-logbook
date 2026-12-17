/**
 * The open grants' budget lines a request form may charge. Advice like the
 * restricted funds beside it: the server validates the line on save, so a
 * failed read leaves the picker empty (hidden) rather than blocking the form.
 */

import { useEffect, useState } from 'react';
import { grantLinesService } from '../services/api';
import type { GrantChargeOption } from '../types';

export function useGrantLineOptions(): GrantChargeOption[] {
  const [grants, setGrants] = useState<GrantChargeOption[]>([]);

  useEffect(() => {
    let current = true;
    grantLinesService
      .list()
      .then((next) => {
        if (current) setGrants(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  return grants;
}
