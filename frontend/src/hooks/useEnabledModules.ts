import { useState, useEffect } from 'react';
import { organizationService } from '../services/api';
import { subscribeToEnabledModules, type EnabledModulesResponse } from '../services/userServices';

export interface EnabledModules {
  /**
   * null while loading, on error, or when the organization has no module
   * configuration at all — never merely because everything optional is off.
   */
  enabledModules: Set<string> | null;
  /** Should this module's navigation be shown? Permissive when unconfigured. */
  isModuleOn: (key: string) => boolean;
  /**
   * True until the request settles, either way. `enabledModules` conflates
   * "still loading" with "nothing to gate on", which is right for navigation —
   * a nav bar renders immediately and fills in — but wrong for a route gate,
   * which would flash the page and then replace it with a refusal. Callers
   * that must not render before the answer is known wait on this instead.
   */
  isLoading: boolean;
}

/**
 * Loads the organization's enabled modules for navigation gating.
 *
 * Shared by every navigation surface (side, top and bottom) so the
 * "unconfigured means show everything" heuristic lives in one place.
 *
 * Mounting this in several components costs one round trip, but that is the
 * service's de-duplication doing it, not the response cache: these all mount
 * together, and a cache can only serve a caller that arrives after the first
 * response has landed. This comment used to credit the cache, and the
 * navigation surfaces were quietly making a request each.
 */
export function useEnabledModules(): EnabledModules {
  const [enabledModules, setEnabledModules] = useState<Set<string> | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let receivedUpdate = false;
    const apply = (res: EnabledModulesResponse) => {
      // An essentials-only list can be deliberately configured; only the
      // backend's configured flag distinguishes it from the permissive case.
      setEnabledModules(res.configured ? new Set(res.enabled_modules) : null);
      setIsLoading(false);
    };
    const unsubscribe = subscribeToEnabledModules((res) => {
      receivedUpdate = true;
      apply(res);
    });
    organizationService
      .getEnabledModules()
      .then((res) => {
        if (!cancelled && !receivedUpdate) apply(res);
      })
      .catch(() => {
        // Without an answer, leave gates permissive rather than loading forever.
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const isModuleOn = (key: string) => enabledModules === null || enabledModules.has(key);

  return { enabledModules, isModuleOn, isLoading };
}
