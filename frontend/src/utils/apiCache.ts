/**
 * API Response Cache
 *
 * In-memory cache for GET request responses with stale-while-revalidate
 * semantics. Eliminates redundant network requests when navigating between
 * pages, making repeated page visits feel instant.
 *
 * - FRESH window (0-30s): return cached data, skip network request entirely.
 * - STALE window (30s-90s): return cached data immediately, trigger a
 *   background revalidation so the next caller gets fresh data.
 * - EXPIRED (>90s): cache miss, make a normal network request.
 *
 * Mutations (POST/PUT/PATCH/DELETE) automatically invalidate related cache
 * entries by URL prefix to ensure data consistency.
 */

/** How long a cached response is considered fresh (no network request). */
const FRESH_TTL_MS = 30_000; // 30 seconds

/** How long a cached response can be served while revalidating in background. */
const STALE_TTL_MS = 90_000; // 90 seconds (kept short to limit authorization-revocation gap)

/** Maximum number of entries before the oldest are evicted. */
const MAX_CACHE_ENTRIES = 200;

/**
 * URL prefixes for endpoints that must NEVER be cached.
 * These carry PII, PHI, credentials, or security-sensitive data
 * and caching them — even in-memory — conflicts with HIPAA §164.312.
 */
const UNCACHEABLE_PREFIXES = [
  '/auth/', // credentials, session tokens, password ops
  '/users', // roster + profiles, contact info, emergency contacts (no trailing slash so GET /users list is covered too)
  '/locations/check-in-tag-keys', // the codes written on room tags: each lets a member check in
  '/station', // shared stations: who is signed in where, and one-use sign-in codes (covers /stations and /station-*)
  '/member-badges', // badge codes are credentials: a cached one keeps scanning after a reissue
  '/security/', // alerts, audit log integrity, monitoring
  '/audit-logs', // org audit trail: who did what, when, from where
  '/ip-security/', // IP exceptions, blocked attempts, country rules
  '/medical-screening/', // member medical screening records & compliance (PHI)
  '/finance/screening-', // screening invoices and visits: which named member had a screening and when (health-adjacent PII); a stale list would also show a visit as unbilled after it was matched
  '/message-history', // sent-message log: recipient emails, subjects (PII)
  '/signup-reviews', // named members' missed shifts and events, with officers' notes; a stale list would also offer settled ones
  '/roles/my/', // current user's permissions (security-sensitive)
  '/notifications/my', // user-specific notification state (list too, not just sub-paths)
  '/notifications/logs', // delivery logs: recipient identities (PII)
  '/email-templates/scheduled', // scheduled emails: recipient PII
  '/email-templates/member-email-opt-outs', // which named members turned off which emails (per-member preferences)
  '/hours-board', // members' names beside their hours; which lists a member sees depends on their grants, and a settings save must show at once
  '/officers', // office holders: member names, emails, phone numbers (PII)
  '/label-printers', // whether a printer is ready is asked live: a cached answer still says "out of labels" after the roll is changed
  '/nfc-tags', // member ID card credentials: names, card state, usage (PII + security)
  '/nfc-activity', // card taps by room and by event: who checked in where and when (PII)
  '/grants/zeffy/', // Zeffy payers' names (PII); a stale ledger would also hide what a sync or a new link just applied
  '/integrations/google-workspace/', // a member's Google account address and its provisioning state (PII); a stale one hides a retry's result
  '/apparatus/operators', // per-member driving qualification: name, licence restrictions, restriction notes (PII)
  '/apparatus/driver-exceptions', // name + the justification and restrictions behind an exception — health-adjacent free text (PII); covers /approvers too
  '/apparatus/evoc-check/', // GET /evoc-check/{apparatus_id}/{user_id}: a named member's driving eligibility
  '/inventory/reorder-requests', // requester_name on the list and the detail (PII)
  '/operational-ranks/validate', // resolves member_name for each rank being validated (PII)
  '/organization/settings/it-team', // IT contacts: names, emails, phone numbers (PII)
  '/organization/settings/file-storage/status', // where uploads go right now: a stale answer hides the result of a connection test or a settings save
  '/training/programs/milestone-options', // member names and membership numbers for the milestone recipient picker (PII)
  '/suggestions', // suggestion boxes: complaints, anonymous submissions and follow-up threads — never cached, and a cached thread would hide a reply
  '/testing-checklist', // shared testing run: another tester's mark can land at any moment, and a stale one reads as a lost result
  '/training/waivers', // medical/health waivers (PHI)
  '/training/submissions/', // user-specific training submissions
  '/training/double-credit', // members' names beside their records (possible double credit)
  '/training/shift-reports/', // attendance/location data
  '/training/shift-evaluations/', // a member's ratings and the officer's comments on them
  '/training/stats/user/', // individual compliance stats
  '/training/reports/user/', // individual training reports
  '/training/compliance-summary/', // per-member compliance status
  '/training/requirements/progress/', // per-member requirement progress
  '/training/category-hours/', // per-member hours by category (GET /category-hours/{user_id})
  '/training/competency/', // per-member competency evaluations
  '/training/recertification/tasks/', // per-member renewal tasks
  '/training/module-config/my-training', // current user's full training record
  '/training/module-config/members/', // a named member's requirements and leave dates/types (leave type can be medical)
  '/training/programs/enrollments/', // per-member program enrollment & progress
  '/training/instructors/qualifications', // per-member instructor credentials
  '/training/instructors/validate/', // GET /validate/{user_id}/{course_id}: a named member's qualification verdict
  '/training/compliance-matrix', // org-wide per-member compliance rollup (names + status)
  '/training/dashboard-summary', // dashboard widgets: per-member names on at-risk/needs-intervention lists
  '/training/sessions/approve/', // approval-token roster: attendee names + emails (GET /sessions/approve/{token})
  // An event's session and approval summary: the summary can carry the approval
  // link's token, and event mutations (finalize, reopen) invalidate only /events.
  '/training/sessions/by-event/',
  '/training/certifications/expiring', // member cert-expiry list (names, numbers)
  '/training/expiring-certifications', // under-gated twin of the above (member certs)
  '/training/reports/compliance-forecast', // per-member compliance projection
  '/training/effectiveness/evaluations', // per-member evaluation: user_id + free-text comments/behavior/results notes (PII)
  '/training/records', // individual training records (scores, certs) — member PHI-adjacent
  '/training/skills-testing/tests', // per-member skills-test scores + evaluator notes (PHI)
  '/training/skills-testing/candidates', // disambiguating member references for training officers
  '/training/knowledge-tests', // answer keys (officers) and members' test scores
  '/training/knowledge-test-library', // reusable question banks with their answer keys (officers)
  '/training/skill-evaluations', // evaluator_members on list + detail: a specific-users evaluator
  // rule's permitted evaluators, resolved to id + display_name (PII), even though the rest of the
  // row is an org-wide skill definition (no trailing slash so GET /training/skill-evaluations list
  // is covered too)
  '/training/cohorts/', // cohort detail carries a resolved-name+email member roster (bare list is roster-free)
  '/training/programs/programs/', // per-program enrollment eligibility carries a full member roster + reason
  '/training/external/providers', // provider list itself: config.additional_headers can carry an
  // integration auth token; sub-paths carry internal member name + email. No trailing slash — the
  // bare GET list is the same shape and was missed by a prefix that only matched sub-paths.
  '/training/multi-agency', // joint-exercise records: participating_organizations[].contact_name/
  // contact_email, ics_position_assignments (user ids), created_by, free-text after_action_report
  '/facilities/emergency-contacts', // emergency contact PII
  '/messages', // department messages: targeted announcements + per-member inbox/read state (no trailing slash covers GET /messages)
  '/admin-hours/', // individual work hours and clock-in records
  '/prospective-members/', // applicant PII (name, contact, documents)
  '/scheduling/', // member shift assignments and availability
  '/errors', // error logs (incl. GET /errors list) may contain user context and tracebacks
  '/organization/', // org settings including auth config, API keys
  '/elections', // voter lists, ballots, election results (no trailing slash so the list endpoint GET /elections is covered too)
  '/minutes-records', // meeting minutes with potentially sensitive discussions; no
  // trailing slash so GET /minutes-records (the list — titles can name a member,
  // e.g. a disciplinary matter) is covered too, not just a specific record's detail
  '/past-meetings', // past meetings' rolls: who was absent, and excusal reasons that may be medical
  '/meetings', // meeting list + detail: attendee PII, notes/motions/agenda (no trailing slash covers both)
  '/event-requests', // external event-request intake: contact name/email/phone, venue address (PII)
  '/crr/', // CRR activities carry residents' addresses and contact details (PII), and the activity form's member list
  '/youth-firesetter/', // juvenile firesetter cases: a child's first name and age, a guardian's contact (minors' PII)
  '/apparatus-events/', // crew boards and seat pickers: which member holds which seat, member names (PII)
  '/events/missed-mandatory', // caller's own missed mandatory attendance (per-member compliance)
  '/forms', // form defs carry admin notification emails + creator id; no trailing slash so GET /forms list is covered too
  '/inventory/users/', // member-specific inventory, issuances & history (PII)
  '/dashboard/action-items', // unified meeting/minutes action items: assignee_name + free-text description (RPT-29)
  '/inventory/checkout/', // GET active/overdue: who currently holds equipment (PII)
  '/reports/saved', // saved-report configs list their recipients' email addresses (PII)
  '/public-portal/access-logs', // external callers' IP addresses, user agents and referers; a stale page hides a new flagged entry
  '/inventory/members-summary', // per-member inventory roster (names, membership numbers)
  '/inventory/members/', // member size preferences — body measurements (PII)
  '/inventory/my/', // current user's own size preferences (PII)
  '/inventory/requestable-catalog', // request form: embeds the caller's own size preferences (PII)
  '/inventory/items/colors', // free-text colour, unconstrained past a 50-char cap (normalize_color
  // only collapses whitespace) -- whatever an inventory manager or a CSV import
  // puts in the colour column, this dropdown-options endpoint echoes back
  '/inventory/nfc', // NFC tag switch and tag records (also covers /inventory/nfc-tags/): the switch
  // must read fresh the moment an administrator flips it, not 90s later, and a
  // tag record names the member who linked it. Also covers /inventory/nfc/audits
  // (who audited a shelf) and /nfc/resolve-member (a member found by their card)
  '/inventory/not-seen', // reconciliation report: an item put away a minute ago must drop
  // off it on the next load, and a stale copy sends somebody hunting for it
  '/inventory/charges', // per-member cost-recovery / financial liability (PII)
  '/inventory/allowances/check/', // GET /allowances/check/{user_id}/{category_id}: a named member's entitlement
  '/inventory/clearances', // departure clearances: who is leaving, departure type, notes, value still owed (PII)
  '/inventory/requests', // equipment requests: requesting member + their free-text notes (PII)
  '/inventory/return-requests', // requester_name, member_notes, reviewer_name, review_notes (PII)
  '/inventory/write-offs', // requester_name, reviewer_name, review_notes (PII)
  '/store/', // member orders: names, email/phone, shipping addresses, payment references, amounts owed (PII)
  '/documents', // private organizational documents (list + detail)
  '/compliance/', // compliance attestations, member compliance data (PII)
  '/integrations', // integration config (list + detail): API keys, webhook URLs, secrets
  '/mcp-oauth/', // the signed-in member's own live Claude (MCP) connections and pending consent
  // requests — self-scoped, but an authorization-state read that must not serve "still connected"
  // for up to 90s after the member revokes it, matching '/roles/admin-access' below
  '/finance/', // budgets, purchase/expense/check requests & reimbursements tied to members (PII)
  '/grants', // grant applications and donor/fundraising records (PII); no trailing slash so GET /grants list is covered too
  '/roles/user/', // an arbitrary user's full permission set (authz data)
  '/roles/admin-access', // admin-status probe (authz decision — must not go stale)
  '/facilities/occupants', // facility occupant PII
  '/facilities/access-keys', // physical building access-key inventory
  '/dashboard/work', // carries the admin-hub queues below, screening lapses included
  '/admin-hub/', // module attention queues: medical-screening lapses, applicant backlogs (PHI/PII-adjacent)
  '/equipment-checks', // reporter/member names, free-text restock notes, deployed-lot detail (PII)
  '/analytics/export', // raw analytics events: per-event user_id + free-form metadata
  '/analytics/metrics', // not PII: the analytics dashboard polls it every 10s, and a 30s fresh
  // copy answered two polls in three from memory, so the figures it calls live lagged (RPT2-75)
  '/evaluations', // member performance evaluations: ratings, the evaluator's free-text
  // comments, signatures and deletion/amendment records (evaluator_name,
  // display_name, amended_by_name, deleted_by_name, signed_name — none of which
  // match PII_FIELDS in test_api_cache_pii_exclusions.py, so that ratchet cannot
  // see this module; pinned there too). No trailing slash so GET /evaluations
  // (the list) is covered as well as /evaluations/mine and /evaluations/{id}.
] as const;

/**
 * Substring patterns for sensitive SUB-resources whose parent path IS cacheable
 * (e.g. event list/detail may be cached, but a specific event's attendance
 * roster must not be). These are matched with `includes` because the resource
 * id sits mid-path, so a `startsWith` prefix cannot target them.
 */
const UNCACHEABLE_SUBSTRINGS = [
  '/rsvps', // event attendance roster (member names/status — PII)
  '/attendees', // the member-facing half of the same roster: going-only member
  // names. Served under a different noun, so '/rsvps' does not cover it, and a
  // cached copy would stay readable for 90s after an organizer restricts the
  // event's attendee visibility.
  '/rsvp-history', // per-member attendance/decline history (PII) — not matched by '/rsvps'
  '/overrides', // a Chief's requirement overrides: member names and reasons that may be medical (PHI)
  '/attendance-petitions', // members' requests to be marked present: names and
  // their free-text reasons (PII), and a pending/decided state that a 30s-stale
  // copy would misreport right after the organizer acts on it.
  '/stock-movements', // a supply's stock ledger names who it was issued to, on the gear and medical routes (PII)
  '/eligible-members', // returns member first/last name + email (PII)
  '/staffing', // an outreach signup sheet's volunteers by name (GET /events/{id}/staffing,
  // /event-requests/{id}/staffing) and the historical import's staffing previews,
  // which list members too; a cached copy would also hide a signup for 30s.
  '/issue-plan', // kit issue preview: embeds the member's recorded garment sizes (PII)
  '/external-attendees', // external attendee PII
  '/check-in-monitoring', // live attendee/location check-in data (PII)
  // The PII sub-resources of an inventory item (five below). Substrings rather
  // than an '/inventory/items/' prefix on purpose: the item list and item
  // detail carry no member data and are the module's hottest reads, so
  // excluding the whole subtree would cost every screen in Inventory to
  // protect a handful of routes.
  '/issuances', // who currently holds a pool item (member names) — the same
  // disclosure '/inventory/checkout/' and '/inventory/users/' are already
  // excluded for, reached through the item instead of through the member.
  '/nfc-scans', // GET /inventory/items/{id}/nfc-scans: who tapped the item, when and where (PII)
  '/nfc-tags', // GET /inventory/items/{id}/nfc-tags — reached through the item, like
  // '/issuances'; the '/inventory/nfc' prefix above cannot see it
  '/exposures', // NFPA exposure records: user_id, exposure type, incident
  // number, decon status and free-text description — a member's contamination
  // history, which is health data however it is filed.
  '/maintenance', // GET /inventory/items/{id}/maintenance: performed_by (a member
  // id) plus free-text description/notes/issues_found — the same
  // member-attributed-record shape as '/history' below. Also covers
  // GET /facilities/maintenance, whose own performed_by is a typed-in name
  // (FacilityMaintenanceBase.performed_by: str), not an id.
  '/users', // any sub-resource that enumerates members — GET /roles/{id}/users
  // returns each holder's first/last name and email. The '/users' *prefix*
  // above only covers the top-level roster; a nested one is a different URL
  // disclosing the same columns.
  '/history', // "who did what to this, and why": /inventory/items/{id}/history
  // resolves user_name, assignment reason and return notes. Deliberately broad
  // — a history endpoint is a member-attributed audit trail by construction, so
  // a new one should have to opt *in* to caching rather than silently inherit it.
  '/fulfillment-options', // not PII: the picker reports what is issuable *right now*, and
  // a 30s-stale count is how a quartermaster is offered stock another one just issued.
  // Nothing in the cache's URL-prefix invalidation connects an issuance recorded under
  // /inventory/checkout to this request's option list.
  '/ical-feed', // the department events feed URL carries its bearer token; a cached
  // copy would keep showing the old link for 90s after a reset.
  '/guest-check-in-link', // an event's guest QR code token: the same bearer
  // credential, and the same stale-after-reset problem.
] as const;

interface CacheEntry {
  data: unknown;
  timestamp: number;
}

export interface CacheLookupResult {
  data: unknown;
  /** True if the entry is within the fresh window. */
  fresh: boolean;
}

const cache = new Map<string, CacheEntry>();
const pendingRevalidations = new Set<string>();

/**
 * Build a deterministic cache key from a URL path and optional query params.
 */
export function getCacheKey(url: string, params?: Record<string, unknown>): string {
  if (!params || Object.keys(params).length === 0) return url;

  const sorted = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`);

  return sorted.length > 0 ? `${url}?${sorted.join('&')}` : url;
}

/**
 * Look up a cached response. Returns null on cache miss or expiry.
 */
export function getCached(key: string): CacheLookupResult | null {
  const entry = cache.get(key);
  if (!entry) return null;

  const age = Date.now() - entry.timestamp;
  if (age > STALE_TTL_MS) {
    cache.delete(key);
    return null;
  }

  return {
    data: entry.data,
    fresh: age <= FRESH_TTL_MS,
  };
}

/**
 * Store a response in the cache, evicting the oldest entries if the
 * cache exceeds MAX_CACHE_ENTRIES.
 */
export function setCache(key: string, data: unknown): void {
  // Delete first so re-insertion moves the key to the end (Map preserves insertion order)
  cache.delete(key);
  cache.set(key, { data, timestamp: Date.now() });

  // Evict oldest entries when over the limit
  if (cache.size > MAX_CACHE_ENTRIES) {
    const excess = cache.size - MAX_CACHE_ENTRIES;
    const iter = cache.keys();
    for (let i = 0; i < excess; i++) {
      const oldest = iter.next();
      // Unreachable at runtime: `excess` is `size - MAX_CACHE_ENTRIES` and the
      // cap is positive, so the iterator always yields at least `excess` keys.
      // The check is here for the type system — `next().value` is
      // `string | undefined`, and `cache.delete` takes a `string`. Removing it
      // fails typecheck with TS2345 rather than changing behaviour, which is
      // why mutation testing reports this branch as an equivalent mutant and
      // no test can kill it.
      if (!oldest.done) {
        cache.delete(oldest.value);
      }
    }
  }
}

/**
 * Check whether a background revalidation is already in progress for this key.
 */
export function isRevalidating(key: string): boolean {
  return pendingRevalidations.has(key);
}

/**
 * Mark a key as having a background revalidation in progress.
 */
export function markRevalidating(key: string): void {
  pendingRevalidations.add(key);
}

/**
 * Clear the revalidation flag for a key.
 */
export function clearRevalidating(key: string): void {
  pendingRevalidations.delete(key);
}

/**
 * Invalidate all cache entries whose key starts with the given prefix.
 * Used after mutations to ensure stale data is not served.
 */
export function invalidateByPrefix(prefix: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
    }
  }
  // Retires any request for this resource that is already in flight, so it
  // cannot put back what this call just removed.
  prefixEpochs.set(prefix, (prefixEpochs.get(prefix) ?? 0) + 1);
}

/**
 * Resources a mutation changes beyond its own, by the mutated URL's prefix.
 *
 * Invalidation is otherwise by first path segment, which misses a write whose
 * effect lands on another resource: a volunteer signup is a POST under
 * `/scheduling`, yet it fills a seat on an outreach event and marks the member
 * going, so `/events/{id}` kept answering from cache. Add an entry when a write is found to change
 * another resource; an extra invalidation only costs a refetch.
 */
const RELATED_PREFIXES: Readonly<Record<string, readonly string[]>> = {
  // Signups, assignments, swaps and closes: event RSVPs and outreach staffing.
  // Also a seat's certification ticks (shift settings): the qualification
  // catalogue reports which seats list each of the department's own.
  '/scheduling': ['/events', '/qualifications'],
  // Scheduling, postponing or cancelling a request creates, moves or cancels
  // its calendar event.
  '/event-requests': ['/events'],
  // A log entry credits or removes Admin Hours.
  '/crr': ['/admin-hours', '/events'],
  // Settling an imported sign-up checks the member in at the event or records
  // their time on the shift, and reopening it takes that back.
  '/signup-reviews': ['/events', '/scheduling'],
  // Recorded time can answer an imported event sign-up, which checks the member
  // in, and withdrawing it checks them out: approvals here, `/crr` above.
  '/admin-hours': ['/events'],
  '/training': ['/events'],
  // An imported history writes all four, and so does its undo.
  '/integrations': ['/events', '/scheduling', '/admin-hours', '/training'],
  // Claiming or leaving a seat marks the member going or not on the event, and
  // scheduling nights creates events, so the event page and the calendar
  // answered from cache for 90 seconds afterwards.
  '/apparatus-events': ['/events'],
  // Granting or removing a member's qualification changes the catalogue's
  // holder counts, which decide whether a department qualification can be
  // deleted.
  '/users': ['/qualifications'],
  // Every facility room is also a location: adding, renaming or removing one
  // changes the list that event and kiosk pickers read.
  '/facilities': ['/locations'],
};

/**
 * Invalidate what a successful POST/PUT/PATCH/DELETE to `url` changed: its own
 * resource, any listed in RELATED_PREFIXES, and the dashboard's figures. Called
 * by the global client and by every module client (`createApiClient`), which
 * share this one cache.
 */
export function invalidateAfterMutation(url: string): void {
  const prefix = getResourcePrefix(url);
  invalidateByPrefix(prefix);
  for (const related of RELATED_PREFIXES[prefix] ?? []) {
    invalidateByPrefix(related);
  }
  // Its cards count something from nearly every resource, so any change can
  // move one of them.
  invalidateByPrefix('/dashboard');
}

/**
 * Extract the base resource path for cache invalidation.
 * E.g. "/events/123/rsvp" → "/events", "/users/123" → "/users"
 */
export function getResourcePrefix(url: string): string {
  // Strip leading slash, split, take first segment, re-add slash
  const segments = url.replace(/^\//, '').split('/');
  return '/' + (segments[0] ?? '');
}

/**
 * Check whether a URL is eligible for caching.
 * Returns false for endpoints carrying sensitive/PII/PHI data.
 */
export function isCacheable(url: string): boolean {
  if (UNCACHEABLE_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return false;
  }
  return !UNCACHEABLE_SUBSTRINGS.some((pattern) => url.includes(pattern));
}

/**
 * Which "era" of the whole cache we are in. Bumped by every clearCache().
 *
 * SEC: cache keys carry no user identity, so clearCache() on logout is the
 * only thing standing between one member's responses and the next member to
 * sign in on the same tab. A request already in flight when logout happens
 * would otherwise write its result in after the purge.
 */
let generation = 0;

/**
 * Per-resource era, bumped by every invalidateByPrefix().
 *
 * A mutation deletes a prefix's entries, but a GET issued before it and
 * settling after it would put the pre-mutation body straight back -- and it
 * would then be served as fresh, so a successful edit reads as though it had
 * not happened. Bumping `generation` for this instead would work and is too
 * coarse: it would discard every unrelated in-flight response as well.
 *
 * Bounded by the API surface, not by user input: getResourcePrefix() returns
 * the first path segment, so this map holds one entry per resource.
 */
const prefixEpochs = new Map<string, number>();

/**
 * What a response must still be true of to be worth caching. Capture before
 * issuing the request, hand back on the write.
 */
export interface CacheWriteToken {
  generation: number;
  prefix: string;
  epoch: number;
}

/**
 * Narrow a value stamped onto a request config back to a token.
 *
 * The stamp rides on the axios config through an index-signature cast, so it
 * comes back as `unknown`; this is what lets the write path fail closed on
 * anything that is not a token rather than casting and hoping.
 */
export function isCacheWriteToken(value: unknown): value is CacheWriteToken {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'generation' in value &&
    typeof value.generation === 'number' &&
    'prefix' in value &&
    typeof value.prefix === 'string' &&
    'epoch' in value &&
    typeof value.epoch === 'number'
  );
}

/** Capture the cache state a request is being issued against. */
export function cacheWriteToken(url: string): CacheWriteToken {
  const prefix = getResourcePrefix(url);
  return { generation, prefix, epoch: prefixEpochs.get(prefix) ?? 0 };
}

/**
 * Cache a response only if the cache has not been purged since the request
 * that produced it was issued.
 */
export function setCacheIfCurrent(key: string, data: unknown, token: CacheWriteToken): void {
  if (token.generation !== generation) return;
  if ((prefixEpochs.get(token.prefix) ?? 0) !== token.epoch) return;
  setCache(key, data);
}

/**
 * Clear the entire cache. Useful on logout or session idle.
 */
export function clearCache(): void {
  cache.clear();
  pendingRevalidations.clear();
  // Every outstanding token carries the old generation, so the per-prefix
  // epochs it also carries can start over.
  prefixEpochs.clear();
  generation += 1;
}
