import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getCacheKey,
  getCached,
  setCache,
  isRevalidating,
  markRevalidating,
  clearRevalidating,
  invalidateByPrefix,
  invalidateAfterMutation,
  getResourcePrefix,
  isCacheable,
  clearCache,
} from './apiCache';

describe('apiCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ---- getCacheKey ----

  describe('getCacheKey', () => {
    it('returns the URL as-is when no params are provided', () => {
      expect(getCacheKey('/events')).toBe('/events');
    });

    it('returns the URL as-is when params is undefined', () => {
      expect(getCacheKey('/events', undefined)).toBe('/events');
    });

    it('returns the URL as-is when params is an empty object', () => {
      expect(getCacheKey('/events', {})).toBe('/events');
    });

    it('appends sorted params as query string', () => {
      const result = getCacheKey('/events', { page: 1, search: 'fire' });
      expect(result).toBe('/events?page=1&search=fire');
    });

    it('sorts params alphabetically', () => {
      const result = getCacheKey('/events', { z: 1, a: 2, m: 3 });
      expect(result).toBe('/events?a=2&m=3&z=1');
    });

    it('filters out undefined params', () => {
      const result = getCacheKey('/events', { page: 1, search: undefined });
      expect(result).toBe('/events?page=1');
    });

    it('filters out null params', () => {
      const result = getCacheKey('/events', { page: 1, search: null });
      expect(result).toBe('/events?page=1');
    });

    it('returns just URL when all params are null/undefined', () => {
      const result = getCacheKey('/events', { a: undefined, b: null });
      expect(result).toBe('/events');
    });

    it('converts non-string values to strings', () => {
      const result = getCacheKey('/events', { active: true, count: 42 });
      expect(result).toBe('/events?active=true&count=42');
    });
  });

  // ---- setCache / getCached ----

  describe('setCache / getCached', () => {
    it('returns null on cache miss', () => {
      expect(getCached('/events')).toBeNull();
    });

    it('stores and retrieves cached data', () => {
      const data = { items: [1, 2, 3] };
      setCache('/events', data);
      const result = getCached('/events');
      expect(result).toEqual(expect.objectContaining({ data }));
    });

    it('marks entry as fresh within 30 seconds', () => {
      setCache('/events', { items: [] });

      // At t=0, should be fresh
      const result = getCached('/events');
      expect(result).toEqual(expect.objectContaining({ fresh: true }));
    });

    it('marks entry as stale after 30 seconds but before 90 seconds', () => {
      setCache('/events', { items: [] });

      // Advance 31 seconds
      vi.advanceTimersByTime(31_000);

      const result = getCached('/events');
      expect(result).not.toBeNull();
      expect(result).toEqual(expect.objectContaining({ fresh: false }));
    });

    it('returns data during the stale window (30s-90s)', () => {
      const data = { name: 'test' };
      setCache('/events', data);

      // Advance to 60 seconds (within stale window)
      vi.advanceTimersByTime(60_000);

      const result = getCached('/events');
      expect(result).toEqual(expect.objectContaining({ data, fresh: false }));
    });

    it('returns null after 90 seconds (expired)', () => {
      setCache('/events', { items: [] });

      // Advance 91 seconds
      vi.advanceTimersByTime(91_000);

      const result = getCached('/events');
      expect(result).toBeNull();
    });

    it('deletes expired entries on access', () => {
      setCache('/events', { items: [] });

      vi.advanceTimersByTime(91_000);

      // First access should return null (expired) and delete the entry
      const result = getCached('/events');
      expect(result).toBeNull();

      // Verify the entry was actually cleaned up by checking it's still null
      // (not just lazily expired but physically removed from the cache)
      const secondResult = getCached('/events');
      expect(secondResult).toBeNull();
    });

    it('updates timestamp when overwriting an existing key', () => {
      setCache('/events', { v: 1 });

      // Advance 25 seconds (still fresh)
      vi.advanceTimersByTime(25_000);

      // Overwrite the entry
      setCache('/events', { v: 2 });

      // Advance another 10 seconds (35s from original, but only 10s from overwrite)
      vi.advanceTimersByTime(10_000);

      const result = getCached('/events');
      expect(result).toEqual(expect.objectContaining({ data: { v: 2 }, fresh: true })); // Only 10s old
    });

    // The TTL comparisons are inclusive/exclusive at exactly the boundary, and
    // every other test here sits a second either side of it. Mutating `>` to
    // `>=` (or `<=` to `<`) therefore changed nothing observable, so the
    // boundary was free to drift. These two pin it to the millisecond.
    it('still counts an entry as fresh at exactly the fresh TTL (30s)', () => {
      setCache('/events', { items: [] });

      vi.advanceTimersByTime(30_000);

      expect(getCached('/events')).toEqual(expect.objectContaining({ fresh: true }));
    });

    it('still returns an entry at exactly the stale TTL (90s), expiring only past it', () => {
      setCache('/events', { items: [] });

      vi.advanceTimersByTime(90_000);
      expect(getCached('/events')).toEqual(expect.objectContaining({ fresh: false }));

      vi.advanceTimersByTime(1);
      expect(getCached('/events')).toBeNull();
    });

    // setCache deletes before re-inserting so that overwriting a key moves it to
    // the end of the Map's insertion order, which is what makes eviction
    // least-recently-written rather than first-ever-written. Nothing observed
    // that ordering, so the delete could be removed without a test noticing.
    it('re-writing a key moves it to the back of the eviction queue', () => {
      for (let i = 0; i < 200; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // Re-write the oldest entry; it should now be the newest.
      setCache('/item/0', { id: 0, updated: true });

      // Push one over the limit — exactly one entry is evicted.
      setCache('/item/200', { id: 200 });

      expect(getCached('/item/0')).toEqual(expect.objectContaining({ data: { id: 0, updated: true } }));
      // /item/1 is now the oldest, so it is the one that goes.
      expect(getCached('/item/1')).toBeNull();
    });

    it('evicts exactly the overflow count, not one entry more', () => {
      for (let i = 0; i < 203; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // 203 written, cap is 200 — the three oldest go and nothing else.
      expect(getCached('/item/0')).toBeNull();
      expect(getCached('/item/1')).toBeNull();
      expect(getCached('/item/2')).toBeNull();
      expect(getCached('/item/3')).not.toBeNull();
      expect(getCached('/item/202')).not.toBeNull();
    });

    it('evicts oldest entries when exceeding MAX_CACHE_ENTRIES (200)', () => {
      // Fill cache with 200 entries
      for (let i = 0; i < 200; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // All 200 should be accessible
      expect(getCached('/item/0')).not.toBeNull();
      expect(getCached('/item/199')).not.toBeNull();

      // Add one more to exceed limit
      setCache('/item/200', { id: 200 });

      // The oldest (item/0) should be evicted
      expect(getCached('/item/0')).toBeNull();
      // The newest should be there
      expect(getCached('/item/200')).not.toBeNull();
      // A mid-range entry should still exist
      expect(getCached('/item/100')).not.toBeNull();
    });

    // The three tests below exist because the 2026-08-16 mutation-testing pilot
    // found the eviction path was 89% line-covered and yet could be deleted
    // wholesale with the suite still green. The test above executes eviction
    // without pinning it down: it never asserts *how many* entries went, so an
    // off-by-one in the loop bound (`i < excess` -> `i <= excess`) evicts an
    // extra entry undetected, and dropping the `oldest.done` guard changes
    // nothing it looks at. Counting survivors is what closes that.
    //
    // `countCached` probes through the public API rather than exporting the Map:
    // the point is the behaviour callers get, and a test that reaches inside
    // would keep passing if eviction moved somewhere else.
    const countCached = (total: number): number => {
      let alive = 0;
      for (let i = 0; i < total; i++) {
        if (getCached(`/item/${i}`) !== null) alive += 1;
      }
      return alive;
    };

    // Two mutants in this path are *equivalent* — no test can kill them, and
    // chasing them is wasted effort:
    //   `size > MAX` -> `size >= MAX`: at exactly the cap the loop bound
    //     becomes `size - MAX` = 0, so neither form evicts anything. The
    //     comparison is redundant with the excess arithmetic.
    //   `!oldest.done` -> `true`: unreachable at runtime; the check is there to
    //     narrow `string | undefined` for `cache.delete`. See the comment in
    //     apiCache.ts.
    it('evicts nothing while the cache is exactly at the cap', () => {
      for (let i = 0; i < 200; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // 200 entries is at the limit, not over it — eviction is gated on
      // `size > MAX_CACHE_ENTRIES`, so nothing may be discarded yet. Relaxing
      // that comparison to `>=` would throw away the oldest entry here.
      expect(countCached(200)).toBe(200);
      expect(getCached('/item/0')).not.toBeNull();
    });

    it('evicts exactly one entry per insert past the cap, oldest first', () => {
      for (let i = 0; i < 205; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // Five inserts past the cap: the five oldest are gone, and nothing else
      // is. The upper bound is what the earlier test left unguarded — an extra
      // iteration would silently take item/5 with it.
      for (let i = 0; i < 5; i++) {
        expect(getCached(`/item/${i}`)).toBeNull();
      }
      expect(getCached('/item/5')).not.toBeNull();
      expect(getCached('/item/204')).not.toBeNull();
      expect(countCached(205)).toBe(200);
    });

    it('re-caching a key makes it the newest, so it outlives older keys', () => {
      for (let i = 0; i < 200; i++) {
        setCache(`/item/${i}`, { id: i });
      }

      // setCache deletes before inserting specifically so a re-cached key moves
      // to the end of the Map's insertion order. Without that delete the write
      // updates in place, item/0 stays the oldest, and the wrong entry is
      // evicted next — the cache would keep discarding hot keys.
      setCache('/item/0', { id: 0, refreshed: true });
      setCache('/item/200', { id: 200 });

      expect(getCached('/item/0')).toEqual(expect.objectContaining({ data: { id: 0, refreshed: true } }));
      expect(getCached('/item/1')).toBeNull();
    });
  });

  // ---- Revalidation tracking ----

  describe('isRevalidating / markRevalidating / clearRevalidating', () => {
    it('returns false for keys not being revalidated', () => {
      expect(isRevalidating('/events')).toBe(false);
    });

    it('marks a key as revalidating', () => {
      markRevalidating('/events');
      expect(isRevalidating('/events')).toBe(true);
    });

    it('clears the revalidating flag', () => {
      markRevalidating('/events');
      clearRevalidating('/events');
      expect(isRevalidating('/events')).toBe(false);
    });

    it('tracks multiple keys independently', () => {
      markRevalidating('/events');
      markRevalidating('/users');

      expect(isRevalidating('/events')).toBe(true);
      expect(isRevalidating('/users')).toBe(true);

      clearRevalidating('/events');
      expect(isRevalidating('/events')).toBe(false);
      expect(isRevalidating('/users')).toBe(true);
    });
  });

  // ---- invalidateByPrefix ----

  describe('invalidateByPrefix', () => {
    it('removes entries matching the prefix', () => {
      setCache('/events/1', { id: 1 });
      setCache('/events/2', { id: 2 });
      setCache('/users/1', { id: 1 });

      invalidateByPrefix('/events');

      expect(getCached('/events/1')).toBeNull();
      expect(getCached('/events/2')).toBeNull();
      expect(getCached('/users/1')).not.toBeNull();
    });

    it('does not affect entries that do not match the prefix', () => {
      setCache('/events', { all: true });
      setCache('/training/programs', { data: [] });

      invalidateByPrefix('/events');

      expect(getCached('/events')).toBeNull();
      expect(getCached('/training/programs')).not.toBeNull();
    });

    it('handles an empty cache gracefully', () => {
      // Should not throw
      expect(() => invalidateByPrefix('/anything')).not.toThrow();
    });

    it('removes entries with query params that match the prefix', () => {
      setCache('/events?page=1', { page: 1 });
      setCache('/events?page=2', { page: 2 });

      invalidateByPrefix('/events');

      expect(getCached('/events?page=1')).toBeNull();
      expect(getCached('/events?page=2')).toBeNull();
    });
  });

  // ---- getResourcePrefix ----

  describe('getResourcePrefix', () => {
    it('extracts the first path segment', () => {
      expect(getResourcePrefix('/events/123/rsvp')).toBe('/events');
    });

    it('handles a root-level resource', () => {
      expect(getResourcePrefix('/users')).toBe('/users');
    });

    it('handles a URL with trailing slash', () => {
      expect(getResourcePrefix('/events/')).toBe('/events');
    });

    // The leading-slash strip is anchored (/^\//). Unanchored, it would eat the
    // first slash found anywhere, so a relative URL would collapse to a single
    // bogus segment ('events/123' -> 'events123') and silently invalidate the
    // wrong prefix. Every other case here starts with a slash, where anchored
    // and unanchored behave identically.
    it('extracts the first segment from a URL with no leading slash', () => {
      expect(getResourcePrefix('events/123')).toBe('/events');
    });

    it('handles deeply nested paths', () => {
      expect(getResourcePrefix('/training/programs/123/sessions')).toBe('/training');
    });

    it('handles empty string', () => {
      expect(getResourcePrefix('')).toBe('/');
    });

    it('handles root path', () => {
      expect(getResourcePrefix('/')).toBe('/');
    });
  });

  // ---- isCacheable ----

  describe('isCacheable', () => {
    it('never caches the dashboard work list, which carries screening lapses', () => {
      expect(isCacheable('/dashboard/work')).toBe(false);
    });

    it('returns true for general API endpoints', () => {
      expect(isCacheable('/events')).toBe(true);
      expect(isCacheable('/events/123')).toBe(true);
      expect(isCacheable('/apparatus')).toBe(true);
      expect(isCacheable('/training/programs')).toBe(true);
    });

    it('returns false for the polled analytics figures (RPT2-75)', () => {
      // Not PII: aggregate counts. The analytics dashboard polls them every
      // ten seconds, and a 30s fresh window answered two polls in three from
      // memory, so the figures it presents as live lagged.
      expect(isCacheable('/analytics/metrics')).toBe(false);
      expect(isCacheable('/analytics/metrics?event_id=abc')).toBe(false);
    });

    it("returns false for the caller's missed-mandatory attendance", () => {
      // Per-member compliance data: which mandatory drills this member skipped.
      // The plain /events list stays cacheable, so this needs its own entry.
      expect(isCacheable('/events/missed-mandatory')).toBe(false);
      expect(isCacheable('/events/missed-mandatory?since_days=30')).toBe(false);
    });

    it('returns false for /auth/ endpoints', () => {
      expect(isCacheable('/auth/login')).toBe(false);
      expect(isCacheable('/auth/refresh')).toBe(false);
      expect(isCacheable('/auth/me')).toBe(false);
    });

    it('returns false for /users/ endpoints', () => {
      expect(isCacheable('/users/123')).toBe(false);
      expect(isCacheable('/users/me')).toBe(false);
      // The photo-use consent roster is a member list (names, emails,
      // membership numbers) and rides on the prefix rather than an entry of
      // its own. Narrowing the prefix to '/users/' would still cover it, but
      // it is asserted here so a future tidy-up of that entry cannot make a
      // roster of the whole department cacheable in passing.
      expect(isCacheable('/users/consents/photo-use')).toBe(false);
    });

    it('returns false for /security/ endpoints', () => {
      expect(isCacheable('/security/alerts')).toBe(false);
    });

    it('returns false for /audit-logs endpoints (org audit trail)', () => {
      expect(isCacheable('/audit-logs')).toBe(false);
      expect(isCacheable('/audit-logs?skip=0&limit=50')).toBe(false);
      expect(isCacheable('/audit-logs/123')).toBe(false);
      expect(isCacheable('/audit-logs/stats')).toBe(false);
    });

    it('returns false for /medical-screening/ endpoints (PHI)', () => {
      expect(isCacheable('/medical-screening/records')).toBe(false);
      expect(isCacheable('/medical-screening/compliance/u1')).toBe(false);
      expect(isCacheable('/medical-screening/expiring')).toBe(false);
    });

    it('returns false for /message-history endpoints (recipient PII)', () => {
      expect(isCacheable('/message-history')).toBe(false);
      expect(isCacheable('/message-history?page=1')).toBe(false);
    });

    it("returns false for saved reports (recipients' email addresses)", () => {
      expect(isCacheable('/reports/saved')).toBe(false);
      expect(isCacheable('/reports/saved?x=1')).toBe(false);
      // The prefix has no trailing slash, so the whole subtree is excluded.
      expect(isCacheable('/reports/saved/abc-123')).toBe(false);
    });

    it('returns false for the public-portal access log (external IPs)', () => {
      expect(isCacheable('/public-portal/access-logs')).toBe(false);
      expect(isCacheable('/public-portal/access-logs?flagged=true')).toBe(false);
      expect(isCacheable('/public-portal/access-logs/abc-123')).toBe(false);
      expect(isCacheable('/public-portal/api-keys')).toBe(true);
    });

    it('returns false for /roles/my/ endpoints', () => {
      expect(isCacheable('/roles/my/permissions')).toBe(false);
    });

    it('returns false for /notifications/my/ endpoints', () => {
      expect(isCacheable('/notifications/my/')).toBe(false);
    });

    it('returns false for /training/waivers endpoints', () => {
      expect(isCacheable('/training/waivers')).toBe(false);
      expect(isCacheable('/training/waivers/123')).toBe(false);
    });

    it('returns false for the org-wide per-member training heat maps and dashboard', () => {
      expect(isCacheable('/training/compliance-matrix')).toBe(false);
      expect(isCacheable('/training/dashboard-summary')).toBe(false);
    });

    it('returns false for the training-session approval roster', () => {
      expect(isCacheable('/training/sessions/approve/some-token')).toBe(false);
    });

    it("returns false for an event's training session and approval summary", () => {
      // The summary can carry the approval link's token, and finalize/reopen
      // invalidate only /events, so a cached copy would outlive the change.
      expect(isCacheable('/training/sessions/by-event/evt-1')).toBe(false);
      expect(isCacheable('/training/sessions/by-event/evt-1/approval')).toBe(false);
    });

    it('returns false for /training/effectiveness/evaluations (per-member evaluation PII)', () => {
      expect(isCacheable('/training/effectiveness/evaluations')).toBe(false);
      expect(isCacheable('/training/effectiveness/evaluations?course_id=c1')).toBe(false);
    });

    it('returns false for /messages/ endpoints', () => {
      expect(isCacheable('/messages/inbox')).toBe(false);
    });

    it('returns false for /organization/ endpoints', () => {
      expect(isCacheable('/organization/settings')).toBe(false);
    });

    it('returns false for /elections/ endpoints', () => {
      expect(isCacheable('/elections/current')).toBe(false);
    });

    it('returns false for /forms/ endpoints', () => {
      expect(isCacheable('/forms/submissions')).toBe(false);
    });

    it('returns false for /prospective-members/ endpoints', () => {
      expect(isCacheable('/prospective-members/123')).toBe(false);
    });

    it('returns false for /scheduling/ endpoints', () => {
      expect(isCacheable('/scheduling/shifts')).toBe(false);
    });

    it('returns false for /admin-hours/ endpoints', () => {
      // Every GET path the admin-hours client issues -- all eleven, so that
      // narrowing the prefix to the paths named here cannot leave one of them
      // cacheable while this block still passes. This previously asserted only
      // '/admin-hours/report', which is not a route anywhere in the app: it
      // proved the prefix blocks *a* path without covering one that carries
      // hours.
      //
      // /summary is the one the dashboard's "My Hours" card reads, and it is
      // scoped to a single member (userId) over a date range, so a cached
      // body is one member's hours sitting in memory for the next caller.
      expect(isCacheable('/admin-hours/summary')).toBe(false);
      // With the query string the dashboard actually sends: isCacheable runs
      // on the raw URL, so a prefix that only matched the bare path would let
      // every real request through.
      expect(
        isCacheable(
          '/admin-hours/summary?user_id=u1&start_date=2026-09-01T04:00:00.000Z&end_date=2026-09-05T03:59:59.999Z'
        )
      ).toBe(false);
      expect(isCacheable('/admin-hours/entries/my')).toBe(false);
      expect(isCacheable('/admin-hours/entries')).toBe(false);
      expect(isCacheable('/admin-hours/entries/export')).toBe(false);
      expect(isCacheable('/admin-hours/active')).toBe(false);
      expect(isCacheable('/admin-hours/active-sessions')).toBe(false);
      expect(isCacheable('/admin-hours/pending-count')).toBe(false);
      expect(isCacheable('/admin-hours/compliance/u1')).toBe(false);
      expect(isCacheable('/admin-hours/categories')).toBe(false);
      // The clock-in QR payload for a category, and the event->category hour
      // mappings. Both are GETs the client issues and neither is reachable
      // from the paths above, so pinning only those would leave a narrowed
      // prefix passing this block while these two turned cacheable.
      expect(isCacheable('/admin-hours/categories/c1/qr-data')).toBe(false);
      expect(isCacheable('/admin-hours/event-mappings')).toBe(false);
    });

    it('returns false for /errors/ endpoints', () => {
      expect(isCacheable('/errors/recent')).toBe(false);
    });

    it('returns false for /minutes-records/ endpoints', () => {
      expect(isCacheable('/minutes-records/123')).toBe(false);
    });

    it("returns false for the bare /minutes-records list, not just a record's detail", () => {
      // MM-24-p17: the prefix used to carry a trailing slash, which excluded
      // every detail/sub-path but not the list endpoint itself
      // (listAllMinutes() calls GET /minutes-records with no suffix) — a
      // minutes title can name a member in a disciplinary matter.
      expect(isCacheable('/minutes-records')).toBe(false);
    });

    it('returns false for /facilities/emergency-contacts', () => {
      expect(isCacheable('/facilities/emergency-contacts')).toBe(false);
    });

    it('returns false for /training/submissions/ endpoints', () => {
      expect(isCacheable('/training/submissions/123')).toBe(false);
    });

    it('returns false for /training/shift-reports/ endpoints', () => {
      expect(isCacheable('/training/shift-reports/weekly')).toBe(false);
    });

    it('returns false for /training/stats/user/ endpoints', () => {
      expect(isCacheable('/training/stats/user/123')).toBe(false);
    });

    it('returns false for /training/reports/user/ endpoints', () => {
      expect(isCacheable('/training/reports/user/456')).toBe(false);
    });

    it('returns true for non-sensitive /training/ sub-paths', () => {
      expect(isCacheable('/training/programs')).toBe(true);
      expect(isCacheable('/training/courses')).toBe(true);
    });

    it('returns false for member-PII inventory endpoints', () => {
      // Per-member inventory, issuances, and history
      expect(isCacheable('/inventory/users/123/inventory')).toBe(false);
      expect(isCacheable('/inventory/users/123/issuances')).toBe(false);
      expect(isCacheable('/inventory/users/123/issuance-history')).toBe(false);
      // Member roster (names, membership numbers)
      expect(isCacheable('/inventory/members-summary')).toBe(false);
      // Size preferences — body measurements
      expect(isCacheable('/inventory/members/123/size-preferences')).toBe(false);
      expect(isCacheable('/inventory/my/size-preferences')).toBe(false);
      // Per-member cost-recovery charges (financial)
      expect(isCacheable('/inventory/charges')).toBe(false);
    });

    it('returns false for /dashboard/action-items (assignee names + free text)', () => {
      expect(isCacheable('/dashboard/action-items')).toBe(false);
      expect(isCacheable('/dashboard/action-items?status=open')).toBe(false);
      expect(isCacheable('/dashboard/action-items/page?limit=25')).toBe(false);
    });

    it('returns false for checkout possession endpoints (singular path)', () => {
      // Guards against a prior plural-prefix typo that matched nothing
      expect(isCacheable('/inventory/checkout/active')).toBe(false);
      expect(isCacheable('/inventory/checkout/overdue')).toBe(false);
    });

    it('returns false for storefront endpoints (member order PII)', () => {
      // Orders carry member names, shipping addresses, payment references and
      // outstanding balances — the same class as /inventory/charges.
      expect(isCacheable('/store/orders')).toBe(false);
      expect(isCacheable('/store/orders/abc123')).toBe(false);
      expect(isCacheable('/store/storefront')).toBe(false);
      expect(isCacheable('/store/payment-events')).toBe(false);
      expect(isCacheable('/store/dashboard')).toBe(false);
    });

    it('still caches the general inventory catalog', () => {
      expect(isCacheable('/inventory/items')).toBe(true);
      expect(isCacheable('/inventory/categories')).toBe(true);
      expect(isCacheable('/inventory/summary')).toBe(true);
    });

    it('returns false for /inventory/items/colors (unconstrained free-text field)', () => {
      // color is Optional[str] with only a 50-char cap and no fixed vocabulary
      // (backend/app/schemas/inventory.py); normalize_color only collapses
      // whitespace, so whatever an inventory manager or a CSV import puts in
      // the colour column is exactly what this dropdown-options endpoint
      // echoes back. Sibling of /inventory/requestable-catalog above: the
      // parent /inventory/items catalog stays cacheable.
      expect(isCacheable('/inventory/items/colors')).toBe(false);
    });

    it('returns true for /roles/ (non /roles/my/)', () => {
      expect(isCacheable('/roles/')).toBe(true);
      expect(isCacheable('/roles/list')).toBe(true);
    });

    it('returns false for per-user authorization data', () => {
      expect(isCacheable('/roles/user/123/permissions')).toBe(false);
      expect(isCacheable('/roles/admin-access/check')).toBe(false);
    });

    it('returns false for facility occupant/access-key PII', () => {
      expect(isCacheable('/facilities/occupants')).toBe(false);
      expect(isCacheable('/facilities/access-keys')).toBe(false);
    });

    it('returns false for equipment-check reporter/restock PII (EC-14)', () => {
      // ApparatusInventoryResponse and the check-log carry a reporter's full
      // name and a free-text restock note; a caller whose equipment-check
      // permission is later revoked must not keep reading them from cache.
      expect(isCacheable('/equipment-checks/apparatus/123/inventory')).toBe(false);
      expect(isCacheable('/equipment-checks/log')).toBe(false);
      expect(isCacheable('/equipment-checks/items/1/deployed-lots')).toBe(false);
      expect(isCacheable('/equipment-checks/supply/expiring-items')).toBe(false);
    });

    it('excludes event roster sub-resources but still caches event list/detail', () => {
      // Parent paths remain cacheable...
      expect(isCacheable('/events')).toBe(true);
      expect(isCacheable('/events/123')).toBe(true);
      // ...but PII sub-resources (id mid-path) are not.
      expect(isCacheable('/events/123/rsvps')).toBe(false);
      // The member-facing half of the same roster. It serves going-only member
      // names under a different noun, so '/rsvps' does not cover it, and a
      // cached copy would stay readable for 90s after an organizer restricts
      // the event's attendee visibility.
      expect(isCacheable('/events/123/attendees')).toBe(false);
      expect(isCacheable('/events/123/eligible-members')).toBe(false);
      expect(isCacheable('/inventory/kits/k-1/issue-plan?user_id=u-1')).toBe(false);
      expect(isCacheable('/events/123/external-attendees')).toBe(false);
      expect(isCacheable('/events/123/check-in-monitoring')).toBe(false);
    });

    it('excludes the bare PII list endpoints, not just their sub-paths (FE-2)', () => {
      // Regression: a trailing-slash prefix (e.g. '/users/') let the bare list
      // endpoint escape isCacheable and get cached with member/PII data.
      expect(isCacheable('/users')).toBe(false); // member roster
      expect(isCacheable('/messages')).toBe(false); // private messages
      expect(isCacheable('/integrations')).toBe(false); // configs with secrets
      expect(isCacheable('/documents')).toBe(false); // private documents
      expect(isCacheable('/errors')).toBe(false); // error logs
      expect(isCacheable('/notifications/my')).toBe(false); // user notifications
      expect(isCacheable('/meetings')).toBe(false); // attendee PII + minutes
      expect(isCacheable('/event-requests')).toBe(false); // external contact PII
      expect(isCacheable('/youth-firesetter/cases')).toBe(false); // minors' details
      expect(isCacheable('/forms')).toBe(false); // form defs: admin notification emails (Codex-round precedent)
      expect(isCacheable('/grants')).toBe(false); // grant/donor PII
      // Sub-paths stay excluded too...
      expect(isCacheable('/users/123')).toBe(false);
      expect(isCacheable('/meetings/123')).toBe(false);
      expect(isCacheable('/forms/submissions')).toBe(false);
      expect(isCacheable('/grants/donors')).toBe(false);
      // ...and a similarly-named non-PII path is not accidentally caught.
      expect(isCacheable('/message-history')).toBe(false); // (its own exclusion)
      expect(isCacheable('/events')).toBe(true); // event list stays cacheable
    });

    it('returns false for training cohort/program/provider member-roster sub-paths (FE2-34)', () => {
      // Cohort detail resolves a roster (name + email); the bare list is
      // roster-free and stays cacheable.
      expect(isCacheable('/training/cohorts/abc123')).toBe(false);
      expect(isCacheable('/training/cohorts/mine')).toBe(false);
      expect(isCacheable('/training/cohorts')).toBe(true);
      // Per-program eligibility carries the full member roster + a reason;
      // the program catalog list itself carries no member data.
      expect(isCacheable('/training/programs/programs/p1/eligibility')).toBe(false);
      expect(isCacheable('/training/programs/programs')).toBe(true);
      // Provider user-mappings carry internal member name + email, and the
      // provider list itself (TRX4-5) can carry config.additional_headers,
      // which may hold an integration auth token.
      expect(isCacheable('/training/external/providers/p1/user-mappings')).toBe(false);
      expect(isCacheable('/training/external/providers')).toBe(false);
      expect(isCacheable('/training/external/providers/p1')).toBe(false);
    });

    it('does not cache member references from the training candidate lookup', () => {
      expect(isCacheable('/training/skills-testing/candidates?q=smith')).toBe(false);
    });

    it('returns false for /training/multi-agency (TRX4-4)', () => {
      // participating_organizations[].contact_name/contact_email,
      // ics_position_assignments (user ids), created_by, and free-text
      // after_action_report/lessons_learned.
      expect(isCacheable('/training/multi-agency')).toBe(false);
      expect(isCacheable('/training/multi-agency/ex1')).toBe(false);
    });

    it('returns false for raw per-user analytics export (FE2-34)', () => {
      expect(isCacheable('/analytics/export')).toBe(false);
    });

    it('returns false for skill-evaluation rows carrying resolved evaluator names (FE8-34)', () => {
      // list + detail both resolve a specific-users evaluator rule's member
      // ids to id + display_name; the skill definition itself carries no PII.
      expect(isCacheable('/training/skill-evaluations')).toBe(false);
      expect(isCacheable('/training/skill-evaluations/s1')).toBe(false);
    });

    it('returns false for the member-scoped MCP OAuth connection state (FE8-34)', () => {
      // Self-scoped (not another member's data), but an authorization-state
      // read that must not say "still connected" for up to 90s after revoke.
      expect(isCacheable('/mcp-oauth/connections')).toBe(false);
      expect(isCacheable('/mcp-oauth/requests/req1')).toBe(false);
    });

    it('returns false for member-attributed maintenance records (FE9-34)', () => {
      // Inventory: performed_by is a member id; facilities: performed_by is a
      // typed-in name. Both also carry free-text description/notes/findings.
      expect(isCacheable('/inventory/items/item1/maintenance')).toBe(false);
      expect(isCacheable('/facilities/maintenance')).toBe(false);
      // Item list/detail themselves stay cacheable — only the sub-resource is excluded.
      expect(isCacheable('/inventory/items')).toBe(true);
      expect(isCacheable('/inventory/items/item1')).toBe(true);
    });

    it('returns false for the course-link history (named staff action) (FE16-34, verified)', () => {
      // Each row carries linked_by_name/undone_by_name — the officer who made
      // or undid the link — caught by the generic '/history' substring below,
      // not a route-specific entry. The live names list itself carries no
      // member PII (a course spelling plus a member count), so it stays
      // cacheable; only the history sub-route is excluded.
      expect(isCacheable('/training/course-links/history')).toBe(false);
      expect(isCacheable('/training/course-links')).toBe(true);
    });
  });

  // ---- clearCache ----

  describe('clearCache', () => {
    it('clears all cached entries', () => {
      setCache('/events', { items: [] });
      setCache('/users', { users: [] });

      clearCache();

      expect(getCached('/events')).toBeNull();
      expect(getCached('/users')).toBeNull();
    });

    it('clears pending revalidations', () => {
      markRevalidating('/events');

      clearCache();

      expect(isRevalidating('/events')).toBe(false);
    });

    it('clears both cache entries and revalidation flags', () => {
      setCache('/events', { items: [] });
      markRevalidating('/events');

      clearCache();

      expect(getCached('/events')).toBeNull();
      expect(isRevalidating('/events')).toBe(false);
    });
  });

  // ---- Stale-while-revalidate flow integration ----

  describe('stale-while-revalidate flow', () => {
    it('fresh -> stale -> expired lifecycle', () => {
      const data = { name: 'event' };
      setCache('/events/1', data);

      // t=0: FRESH
      let result = getCached('/events/1');
      expect(result).toEqual(expect.objectContaining({ fresh: true, data }));

      // t=31s: STALE (serves data but not fresh)
      vi.advanceTimersByTime(31_000);
      result = getCached('/events/1');
      expect(result).toEqual(expect.objectContaining({ fresh: false, data }));

      // t=91s: EXPIRED (cache miss)
      vi.advanceTimersByTime(60_000);
      result = getCached('/events/1');
      expect(result).toBeNull();
    });

    it('revalidation updates the entry with fresh data', () => {
      setCache('/events/1', { v: 1 });

      // Advance to stale window
      vi.advanceTimersByTime(35_000);

      // Stale data is served
      const stale = getCached('/events/1');
      expect(stale).toEqual(expect.objectContaining({ fresh: false }));

      // Background revalidation completes with new data
      markRevalidating('/events/1');
      setCache('/events/1', { v: 2 }); // overwrites with fresh data
      clearRevalidating('/events/1');

      // New data is fresh
      const fresh = getCached('/events/1');
      expect(fresh).toEqual(expect.objectContaining({ fresh: true, data: { v: 2 } }));
    });
  });
});

describe('invalidateAfterMutation', () => {
  beforeEach(() => {
    clearCache();
  });

  it('clears the mutated resource and the resources it is known to change', () => {
    setCache(getCacheKey('/scheduling/shifts'), [1]);
    setCache(getCacheKey('/events/ev-1'), { id: 'ev-1' });
    setCache(getCacheKey('/dashboard/operations'), { shifts: 1 });
    setCache(getCacheKey('/apparatus'), [1]);

    invalidateAfterMutation('/scheduling/shifts/sh-1/signup');

    expect(getCached(getCacheKey('/scheduling/shifts'))).toBeNull();
    expect(getCached(getCacheKey('/events/ev-1'))).toBeNull();
    expect(getCached(getCacheKey('/dashboard/operations'))).toBeNull();
    expect(getCached(getCacheKey('/apparatus'))).not.toBeNull();
  });

  it('clears Outreach Impact and Admin Hours after a CRR activity is saved', () => {
    setCache(getCacheKey('/dashboard/community-engagement', { period: 'year' }), { goals: [] });
    setCache(getCacheKey('/admin-hours/entries'), [1]);

    invalidateAfterMutation('/crr/activities');

    expect(getCached(getCacheKey('/dashboard/community-engagement', { period: 'year' }))).toBeNull();
    expect(getCached(getCacheKey('/admin-hours/entries'))).toBeNull();
  });

  it('clears the goals Outreach Impact and the Overview read after a goal is saved', () => {
    setCache(getCacheKey('/dashboard/community-engagement', { period: 'year' }), { goals: [] });

    invalidateAfterMutation('/outreach-goals/g-1');

    expect(getCached(getCacheKey('/dashboard/community-engagement', { period: 'year' }))).toBeNull();
  });

  // App review B27 pass 6, FE2-7: a seat claim marks the member going on the
  // event and scheduling nights creates events.
  it('clears the event and the dashboard after an apparatus-event seat change', () => {
    setCache(getCacheKey('/events/ev-1'), { id: 'ev-1', going_count: 3 });
    setCache(getCacheKey('/dashboard/operations'), { shifts: 1 });

    invalidateAfterMutation('/apparatus-events/ae-1/seats/s-1/claim');

    expect(getCached(getCacheKey('/events/ev-1'))).toBeNull();
    expect(getCached(getCacheKey('/dashboard/operations'))).toBeNull();
  });

  // The catalogue carries each department qualification's holder count and
  // the seats that list it, which decide whether it may be deleted.
  it.each([
    ['a member is granted one', '/users/u-1/qualifications/dept_swimmer'],
    ['a seat\u2019s certification ticks are saved', '/scheduling/shift-settings'],
    ['one is defined', '/qualifications/department'],
  ])('clears the qualification catalogue after %s', (_what, url) => {
    setCache(getCacheKey('/qualifications'), { built_in: [], department: [] });

    invalidateAfterMutation(url);

    expect(getCached(getCacheKey('/qualifications'))).toBeNull();
  });

  it('clears only its own resource when nothing else is listed', () => {
    setCache(getCacheKey('/apparatus/a-1'), { id: 'a-1' });
    setCache(getCacheKey('/events/ev-1'), { id: 'ev-1' });

    invalidateAfterMutation('/apparatus/a-1');

    expect(getCached(getCacheKey('/apparatus/a-1'))).toBeNull();
    expect(getCached(getCacheKey('/events/ev-1'))).not.toBeNull();
  });

  it.each([
    ['a room is added, renamed or removed', '/facilities/rooms', '/locations'],
    ['a member answers an event', '/events/ev-1/rsvp', '/dashboard/widgets'],
    ['a supply is counted', '/inventory/items/i-1', '/dashboard/operations'],
    ['an imported event sign-up is settled', '/signup-reviews/r-1/record', '/events/ev-1/stats'],
    ['an imported shift sign-up is settled', '/signup-reviews/r-1/covered', '/scheduling/reports'],
    ['admin hours answer a sign-up', '/admin-hours/entries/e-1/review', '/events/ev-1/stats'],
    ['a training record answers a sign-up', '/training/records', '/events/ev-1/stats'],
    ['outreach credit is taken back', '/crr/activities/a-1', '/events/ev-1/stats'],
    ['a roster is imported', '/integrations/historical-imports/i-1/staffing/commit', '/events/ev-1/stats'],
  ])('drops what else shows it after %s', (_what, url, shownOn) => {
    setCache(getCacheKey(shownOn), []);

    invalidateAfterMutation(url);

    expect(getCached(getCacheKey(shownOn))).toBeNull();
  });

  it('never caches whether a label printer is ready', () => {
    expect(isCacheable('/label-printers/p1/status')).toBe(false);
  });
});
