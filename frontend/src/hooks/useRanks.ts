import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ranksService } from '../services/api';
import type { OperationalRankResponse } from '../services/api';
import { getCachedRanks, setCachedRanks, invalidateRanksCache } from './ranksCache';
import { getResourcePrefix, invalidateByPrefix } from '../utils/apiCache';
import type { RanksCacheKey } from './ranksCache';
import { useAuthStore } from '../stores/authStore';
import { canAssign } from '../utils/positions';
import type { SelectOption } from '../utils/storedOption';

export { invalidateRanksCache } from './ranksCache';

export interface UseRanksOptions {
  /**
   * When false, nothing is requested: `ranks` is whatever is already cached
   * (else empty) and `loading` is false. For components that render on public
   * pages and need ranks only in some states. `/operational-ranks` needs a
   * session, and a 401 from it sends a signed-out visitor to /login.
   */
  enabled?: boolean;
}

/**
 * Hook that fetches operational ranks from the API and caches them.
 * Returns { ranks, loading, refetch }.
 *
 * The `ranks` array is sorted by sort_order (highest rank first).
 * Retired ranks are left out by default, since `ranks` and `rankOptions` fill
 * pickers. `formatRank` names every rank on the ladder either way: a member who
 * holds a retired rank keeps it, and their profile must not show its code.
 */
export function useRanks(activeOnly = true, { enabled = true }: UseRanksOptions = {}) {
  const organizationId = useAuthStore((state) => state.user?.organization_id ?? null);
  const cacheKey = useMemo<RanksCacheKey>(() => ({ organizationId }), [organizationId]);
  const cacheKeyString = JSON.stringify([organizationId]);
  const currentKeyRef = useRef(cacheKeyString);
  currentKeyRef.current = cacheKeyString;

  const initialCachedRanks = getCachedRanks(cacheKey);
  const [rankState, setRankState] = useState<{ key: string; ranks: OperationalRankResponse[] }>(() => ({
    key: cacheKeyString,
    ranks: initialCachedRanks ?? [],
  }));
  const [loadingState, setLoadingState] = useState({ key: cacheKeyString, loading: initialCachedRanks === null });
  // Keyed like `rankState` and `loadingState`, and for the same reason: a
  // failure belongs to the organization it happened under. Left as a
  // bare boolean, a hook that failed for one key and then switched to one whose
  // ranks are already cached took the cache-hit path — which sets ranks and
  // loading and returns — and never cleared it, so `ITTeamBackupAccess` hid a
  // perfectly good ladder behind the load-error alert.
  const [failedState, setFailedState] = useState({ key: cacheKeyString, failed: false });
  const failed = failedState.key === cacheKeyString && failedState.failed;
  const setFailed = useCallback((value: boolean) => setFailedState({ key: currentKeyRef.current, failed: value }), []);

  // Never expose results belonging to the previous organization,
  // even during the render before the key-change effect runs.
  const ladder = useMemo(
    () => (rankState.key === cacheKeyString ? rankState.ranks : (getCachedRanks(cacheKey) ?? [])),
    [cacheKey, cacheKeyString, rankState]
  );
  const ranks = useMemo(() => (activeOnly ? ladder.filter((r) => r.is_active) : ladder), [activeOnly, ladder]);
  const loading =
    enabled && (loadingState.key === cacheKeyString ? loadingState.loading : getCachedRanks(cacheKey) === null);

  const fetchRanks = useCallback(async () => {
    try {
      setLoadingState({ key: cacheKeyString, loading: true });
      // `getRankLadder`, not `getRanks`. The latter funnels the body through
      // `asArray`, which turns a captive portal's or proxy's HTTP 200 HTML page
      // into `[]` — so the catch below never runs, `failed` stays false, and
      // the caller is handed an empty list that looks like a department with no
      // ranks. `ranksService.test.ts` names that shape exactly: a guard above
      // `asArray` never fires.
      //
      // Nothing a consumer *renders* changes. The reason `getRanks` is lenient
      // — a dropdown showing nothing beats a page dying through the
      // ErrorBoundary — is satisfied by this catch rather than by the
      // normalization, and `ranks` is still `[]` afterwards. What changes is
      // that the failure is now knowable, and that a garbage body is no longer
      // written into the shared cache as a legitimate empty ladder for every
      // later consumer to read.
      const data = await ranksService.getRankLadder();
      setCachedRanks(cacheKey, data);
      if (currentKeyRef.current === cacheKeyString) {
        setRankState({ key: cacheKeyString, ranks: data });
      }
      if (currentKeyRef.current === cacheKeyString) setFailed(false);
    } catch {
      // Reported, not only swallowed. Falling back to an empty list renders a
      // dropdown that looks like a department with no ranks rather than a read
      // that did not answer — and on the onboarding IT step that reads as a
      // valid "No rank" choice, so every contact is created without the rank
      // the administrator picked. Consumers that do not care may ignore this.
      if (currentKeyRef.current === cacheKeyString) setFailed(true);
    } finally {
      if (currentKeyRef.current === cacheKeyString) {
        setLoadingState({ key: cacheKeyString, loading: false });
      }
    }
  }, [cacheKey, cacheKeyString, setFailed]);

  useEffect(() => {
    if (!enabled) return;
    const cachedRanks = getCachedRanks(cacheKey);
    if (cachedRanks !== null) {
      setRankState({ key: cacheKeyString, ranks: cachedRanks });
      setLoadingState({ key: cacheKeyString, loading: false });
      return;
    }
    setRankState({ key: cacheKeyString, ranks: [] });
    void fetchRanks();
  }, [cacheKey, cacheKeyString, enabled, fetchRanks]);

  const refetch = useCallback(async () => {
    // Both caches, not just this hook's. `/operational-ranks` is not in
    // `UNCACHEABLE_PREFIXES`, so the shared axios interceptor has already
    // stored the response — and when the failure being retried is an HTTP 200
    // with a malformed body, that body is what the retry is served for the
    // 30-second fresh window. "Try again" would be a dead button in exactly the
    // case the strict read exists to catch.
    invalidateByPrefix(getResourcePrefix('/operational-ranks'));
    invalidateRanksCache(cacheKey);
    await fetchRanks();
  }, [cacheKey, fetchRanks]);

  const rankOptions: SelectOption[] = ranks.map((r: OperationalRankResponse) => ({
    value: r.rank_code,
    label: r.display_name,
    ...(canAssign(r) ? {} : { disabled: true }),
  }));

  const formatRank = useCallback(
    (code: string | null | undefined): string => {
      if (!code) return '';
      const found = ladder.find((r: OperationalRankResponse) => r.rank_code === code);
      if (found) return found.display_name;
      return code.replace(/_/g, ' ');
    },
    [ladder]
  );

  return { ranks, rankOptions, loading, failed, refetch, formatRank };
}
