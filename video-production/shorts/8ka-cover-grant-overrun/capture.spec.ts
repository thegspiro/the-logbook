import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8KA — "Covering a Grant Overrun", on a phone.
 *
 * A member holding only finance.request (Sam Delgado, invented; a Lieutenant)
 * has a New Purchase Request open with its title, description and vendor
 * typed. On camera, GrantLineSelect's Paid from grant takes the Regional
 * Communications Grant and Grant budget line its Portable radios line. An
 * estimate of $2,400 against the $1,800 the line can still pay makes
 * GrantCoverPicker ask POST /finance/grant-lines/<line>/shortfall-check
 * (asserted: exactly { amount: "2400.00" }, once, after the typing), which
 * answers { short: true } and nothing else; the form then shows
 * GRANT_COVER_COPY and Cover the difference from, filled from
 * GET /finance/cover-lines. The draft autosave is asserted to POST
 * createPurchaseRequestPayload's body; Communications is chosen and the
 * autosave is asserted to PUT updatePurchaseRequestPayload's body with
 * coverBudgetId. Save draft adds nothing; Submit for Approval is asserted to
 * POST …/submit with no body. The request page reads Pending Approval,
 * Covered by Communications, "Waiting on the line's owner", and the
 * figure-free grant warning.
 *
 * Off camera the line's owner signs in (Casey Marlow, invented; the
 * Communications Officer, finance.request only, so the navigation offers
 * Approvals because they own a line). Finance › Approvals shows only
 * CoverApprovalsSection: its heading and text, and one card with the title
 * link, "Purchase request · PR-…", "Requested by Sam Delgado" and the full
 * $2,400.00. Approve is asserted to POST /finance/cover-approvals/<id>/approve
 * with exactly {}; the toast reads "Covered. The request goes on to
 * approval." and the section falls back to "Nothing is waiting on you.".
 *
 * The stand-in server applies the backend's rules to the records below:
 * list_cover_lines (the requester's chargeable lines in active categories,
 * with an effective owner from resolve_owner, none owned by a position the
 * requester holds; named by list_budget_options' label); the shortfall check
 * (amount above what the line can still pay; a member without grant figures
 * gets ten checks a line a day); create_purchase_request and
 * update_purchase_request (one charge target, a cover only beside a grant
 * line, _assert_cover_line_allowed on a newly named cover, drafts and
 * submitted requests only); submit_purchase_request (_hold_for_cover: a
 * cover makes it pending_approval with a pending cover and no steps);
 * pending_cover_approvals (lines whose owner the caller holds) with
 * cover_approval_subjects (the request's own amount, never the split);
 * approve_cover (_authorize_cover_actor: not the requester, the owner
 * resolved now, a reason only for an override; then _route_purchase_request
 * into the one-step chain); and redact_grant_figures (one figure-free warning
 * for a viewer with no grant-figure permission).
 *
 * Asserted: exactly five writes, in order, each body exactly; the form's,
 * the request page's and the queue's wording; no GET left unmocked. Every
 * name and amount is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const REQUESTER = {
  ...TEST_USER,
  id: 'member-sdelgado',
  username: 'sdelgado',
  email: 'sam.delgado@example.com',
  first_name: 'Sam',
  last_name: 'Delgado',
  full_name: 'Sam Delgado',
  display_name: 'Sam Delgado',
  permissions: ['finance.request'],
};
const OWNER = {
  ...TEST_USER,
  id: 'member-cmarlow',
  username: 'cmarlow',
  email: 'casey.marlow@example.com',
  first_name: 'Casey',
  last_name: 'Marlow',
  full_name: 'Casey Marlow',
  display_name: 'Casey Marlow',
  permissions: ['finance.request'],
};
type Who = 'requester' | 'owner';
const person = (who: Who) => (who === 'owner' ? OWNER : REQUESTER);

const LIEUTENANT = 'pos-lieutenant';
const COMMS_OFFICER = 'pos-communications-officer';
const FLEET_OFFICER = 'pos-fleet-officer';
const TRAINING_OFFICER = 'pos-training-officer';
const QUARTERMASTER = 'pos-quartermaster';
/** finance_budget_ownership.held_position_ids, for each signed-in person. */
const HELD: Record<string, string[]> = {
  [REQUESTER.id]: [LIEUTENANT],
  [OWNER.id]: [COMMS_OFFICER],
};

// UUID-shaped, as the backend's are.
const GRANT = 'a0000000-0000-4000-8000-000000000021';
const RADIOS_LINE = 'a0000000-0000-4000-8000-000000000211';
const TRAINING_LINE = 'a0000000-0000-4000-8000-000000000212';
const COMMS = 'b0000000-0000-4000-8000-000000000042';
const NEW_PR = 'd0000000-0000-4000-8000-000000000074';
const COVER = 'e0000000-0000-4000-8000-000000000074';
const TITLE = 'Four portable radios for Engine 2';
const DESCRIPTION = 'Portable radios with chargers, to replace the four that failed their last battery test.';
const VENDOR = 'Example Radio Supply Co.';
/** What the radios line can still pay: the lesser of its remaining and the award's (available_for). */
const RADIOS_AVAILABLE = 1800;
const GRANT_COVER_COPY =
  'This request is more than this grant line has left. Add a second account to cover the difference.';
const FIGURE_FREE_WARNING = 'This request is more than its grant line has left.';
const SECTION_TEXT =
  'These requests are more than their grant line has left and name a budget line you own to cover the difference. Approving sends the request on to its normal approval; denying denies the request.';

const money = (n: number) => n.toFixed(2);

interface Line {
  id: string;
  category: string;
  /** The line's own owner, else its category's (resolve_owner). */
  ownerPositionId: string | null;
  categoryOwner: string | null;
  /** assert_may_charge: a restricted category the requester's positions may not charge. */
  restricted: boolean;
  categoryActive: boolean;
}

interface Purchase {
  id: string;
  number: string;
  title: string;
  description: string | null;
  vendor: string | null;
  estimated: number;
  priority: string;
  fiscalYearId: string;
  budgetId: string | null;
  fundCampaignId: string | null;
  grantLine: string | null;
  coverBudgetId: string | null;
  status: string;
  requestedBy: string;
  created: string;
  updated: string;
}

interface CoverRecord {
  id: string;
  entityId: string;
  coverBudgetId: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  actedBy: string | null;
  actedAt: string | null;
  reason: string | null;
  overridden: boolean;
  created: string;
}

const state = {
  who: 'requester' as Who,
  lines: [] as Line[],
  purchases: [] as Purchase[],
  covers: [] as CoverRecord[],
  writes: [] as string[],
  checks: [] as { path: string; body: unknown; who: Who }[],
  creates: [] as { path: string; body: unknown; who: Who }[],
  updates: [] as { path: string; body: unknown; who: Who }[],
  submits: [] as { path: string; query: Record<string, string>; body: string | null; who: Who }[],
  decisions: [] as { path: string; body: unknown; who: Who }[],
  checksToday: new Map<string, number>(),
  unmocked: new Set<string>(),
};

function fixtures() {
  const today = zoneDay(0);
  const year = today.getUTCFullYear();
  const stamp = zoned(zoneDay(-120), 9, 0).toISOString();
  return {
    year,
    now: zoned(today, 10, 0),
    later: zoned(today, 13, 20),
    stamp,
    fy: {
      id: `fy-${String(year)}`,
      organizationId: ORG,
      name: `FY ${String(year)}`,
      startDate: `${String(year)}-01-01`,
      endDate: `${String(year)}-12-31`,
      status: 'active',
      isLocked: false,
      closeDue: false,
      planningStage: null,
      requestDeadline: null,
      requestsOpen: false,
      createdBy: OWNER.id,
      createdAt: stamp,
      updatedAt: stamp,
    },
  };
}
type Fixtures = ReturnType<typeof fixtures>;

function seed() {
  const line = (id: string, category: string, categoryOwner: string | null, extra: Partial<Line> = {}): Line => ({
    id,
    category,
    ownerPositionId: null,
    categoryOwner,
    restricted: false,
    categoryActive: true,
    ...extra,
  });
  state.lines = [
    line('b0000000-0000-4000-8000-000000000041', 'Apparatus', FLEET_OFFICER),
    line(COMMS, 'Communications', COMMS_OFFICER),
    // No owner, so nobody could approve covering from it.
    line('b0000000-0000-4000-8000-000000000043', 'Public Education', null),
    // The requester's own position owns it.
    line('b0000000-0000-4000-8000-000000000044', 'Station Supplies', null, { ownerPositionId: LIEUTENANT }),
    line('b0000000-0000-4000-8000-000000000045', 'Training', TRAINING_OFFICER),
    // Restricted to the Quartermaster's position.
    line('b0000000-0000-4000-8000-000000000046', 'Turnout Gear', QUARTERMASTER, { restricted: true }),
  ];
  state.purchases = [];
  state.covers = [];
}

/** resolve_owner. */
const ownerOf = (l: Line) => l.ownerPositionId ?? l.categoryOwner;

/** list_budget_options for a charger: the lines they may charge, labelled by category path. */
const chargeable = (who: Who) =>
  state.lines
    .filter((l) => !l.restricted || HELD[person(who).id]?.includes(QUARTERMASTER))
    .sort((a, b) => a.category.toLowerCase().localeCompare(b.category.toLowerCase()));

/** FinanceService.list_cover_lines. */
const coverLines = (who: Who) =>
  chargeable(who)
    .filter((l) => l.categoryActive)
    .filter((l) => {
      const owner = ownerOf(l);
      return owner !== null && !(HELD[person(who).id] ?? []).includes(owner);
    })
    .map((l) => ({ id: l.id, name: l.category, categoryName: l.category }));

type Outcome = { status: number; body: unknown };
const refuse = (detail: string): Outcome => ({ status: 400, body: { detail } });
const invalid = (field: string, msg: string): Outcome => ({
  status: 422,
  body: { detail: [{ loc: ['body', field], msg }] },
});

/** FinanceService._assert_cover_line_allowed, for a requester held to the charge rule. */
function coverRefusal(f: Fixtures, requester: string, coverId: string, fiscalYearId: string): string | null {
  const l = state.lines.find((x) => x.id === coverId);
  if (!l) return 'That budget line was not found.';
  if (fiscalYearId !== f.fy.id) return 'That budget line belongs to a different fiscal year.';
  const owner = ownerOf(l);
  if (owner === null) return 'That budget line has no owner to approve covering this request.';
  if ((HELD[requester] ?? []).includes(owner)) {
    return 'You answer for that budget line, so it cannot cover your own request.';
  }
  if (l.restricted && !(HELD[requester] ?? []).includes(QUARTERMASTER)) {
    return 'You cannot charge that budget line.';
  }
  // _assert_budget_open_for_new_charges.
  if (!l.categoryActive) return 'That budget line is in an inactive category.';
  return null;
}

/** _assert_single_charge_target and _assert_cover_needs_grant_line, over a whole charge. */
function chargeRefusal(charge: {
  budgetId: string | null;
  fundCampaignId: string | null;
  grantLine: string | null;
  coverBudgetId: string | null;
}): string | null {
  if ([charge.budgetId, charge.fundCampaignId, charge.grantLine].filter(Boolean).length > 1) {
    return 'Charge a payment to one budget line, restricted fund or grant line.';
  }
  if (charge.coverBudgetId && !charge.grantLine) return 'A second account only covers a grant line.';
  if (charge.grantLine && ![RADIOS_LINE, TRAINING_LINE].includes(charge.grantLine)) return 'Invalid Grant line';
  return null;
}

/** PurchaseRequestCreate, then FinanceService.create_purchase_request. */
function createRequest(f: Fixtures, body: Record<string, unknown>): Outcome {
  const title = body.title;
  if (typeof title !== 'string' || title.length < 1 || title.length > 300) {
    return invalid('title', 'String should have 1 to 300 characters');
  }
  const raw = String(body.estimatedAmount ?? '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
    return invalid('estimated_amount', 'Input should be greater than 0');
  }
  const charge = {
    budgetId: (body.budgetId as string | undefined) ?? null,
    fundCampaignId: (body.fundCampaignId as string | undefined) ?? null,
    grantLine: (body.grantBudgetItemId as string | undefined) ?? null,
    coverBudgetId: (body.coverBudgetId as string | undefined) ?? null,
  };
  const refused = chargeRefusal(charge);
  if (refused) return refuse(refused);
  if (charge.coverBudgetId) {
    const why = coverRefusal(f, REQUESTER.id, charge.coverBudgetId, String(body.fiscalYearId));
    if (why) return refuse(why);
  }
  if (body.fiscalYearId !== f.fy.id) return refuse('Invalid Fiscal Year');
  const p: Purchase = {
    id: NEW_PR,
    number: `PR-${String(f.year)}-0074`,
    title,
    description: (body.description as string | undefined) ?? null,
    vendor: (body.vendor as string | undefined) ?? null,
    estimated: Number(raw),
    priority: String(body.priority ?? 'medium'),
    fiscalYearId: f.fy.id,
    ...charge,
    status: 'draft',
    requestedBy: REQUESTER.id,
    created: f.now.toISOString(),
    updated: f.now.toISOString(),
  };
  state.purchases.push(p);
  return { status: 201, body: requestRow(p, false) };
}

/** get_purchase_request, scoped as _requester_scope scopes it, or as a cover line's owner reads it. */
function visible(id: string): Purchase | undefined {
  const p = state.purchases.find((x) => x.id === id);
  if (!p) return undefined;
  if (p.requestedBy === person(state.who).id) return p;
  const cover = state.covers.find((c) => c.entityId === p.id);
  const l = state.lines.find((x) => x.id === cover?.coverBudgetId);
  const owner = l ? ownerOf(l) : null;
  return owner && (HELD[person(state.who).id] ?? []).includes(owner) ? p : undefined;
}

/** PurchaseRequestUpdate, then FinanceService.update_purchase_request (apply_updates). */
function updateRequest(f: Fixtures, id: string, body: Record<string, unknown>): Outcome {
  const p = visible(id);
  if (!p || p.requestedBy !== person(state.who).id)
    return { status: 404, body: { detail: 'Purchase request not found' } };
  if (!['draft', 'submitted'].includes(p.status)) return refuse('Cannot edit a purchase request in this status');
  const pick = <K extends keyof Purchase>(key: string, field: K): Purchase[K] =>
    (key in body ? (body[key] ?? null) : p[field]) as Purchase[K];
  const charge = {
    budgetId: pick('budgetId', 'budgetId'),
    fundCampaignId: pick('fundCampaignId', 'fundCampaignId'),
    grantLine: pick('grantBudgetItemId', 'grantLine'),
    coverBudgetId: pick('coverBudgetId', 'coverBudgetId'),
  };
  const refused = chargeRefusal(charge);
  if (refused) return refuse(refused);
  const year = (body.fiscalYearId as string | undefined) ?? p.fiscalYearId;
  // _assert_cover_for_write: only a newly named line, or one carried into another year.
  if (charge.coverBudgetId && (charge.coverBudgetId !== p.coverBudgetId || year !== p.fiscalYearId)) {
    const why = coverRefusal(f, p.requestedBy, charge.coverBudgetId, year);
    if (why) return refuse(why);
  }
  if ('title' in body) p.title = String(body.title);
  if ('estimatedAmount' in body) p.estimated = Number(body.estimatedAmount);
  if ('priority' in body) p.priority = String(body.priority);
  if ('description' in body) p.description = (body.description as string | null) ?? null;
  if ('vendor' in body) p.vendor = (body.vendor as string | null) ?? null;
  p.fiscalYearId = year;
  Object.assign(p, charge);
  p.updated = f.now.toISOString();
  return { status: 200, body: requestRow(p, false) };
}

/** FinanceService.submit_purchase_request, with _hold_for_cover. */
function submitRequest(f: Fixtures, id: string): Outcome {
  const p = visible(id);
  if (!p || p.requestedBy !== person(state.who).id)
    return { status: 404, body: { detail: 'Purchase request not found' } };
  if (p.status !== 'draft') return refuse('Only draft requests can be submitted');
  if (p.coverBudgetId) {
    // _assert_cover_for_submit: the cover line checked again as it stands.
    const why = coverRefusal(f, p.requestedBy, p.coverBudgetId, p.fiscalYearId);
    if (why) return refuse(why);
    p.status = 'pending_approval';
    state.covers.push({
      id: COVER,
      entityId: p.id,
      coverBudgetId: p.coverBudgetId,
      status: 'pending',
      actedBy: null,
      actedAt: null,
      reason: null,
      overridden: false,
      created: f.now.toISOString(),
    });
  } else {
    p.status = 'pending_approval';
  }
  p.updated = f.now.toISOString();
  return { status: 200, body: requestRow(p, true) };
}

/** CoverApprovalResponse. */
const coverRow = (c: CoverRecord) => ({
  id: c.id,
  status: c.status,
  entityType: 'purchase_request',
  entityId: c.entityId,
  coverBudgetId: c.coverBudgetId,
  actedBy: c.actedBy,
  actedAt: c.actedAt,
  reason: c.reason,
  overridden: c.overridden,
  entityTitle: null,
  entityNumber: null,
  entityAmount: null,
  requesterName: null,
});

/** pending_cover_approvals with cover_approval_subjects: never the grant/cover split. */
function pendingCovers() {
  const held = HELD[person(state.who).id] ?? [];
  return state.covers
    .filter((c) => c.status === 'pending')
    .filter((c) => {
      const l = state.lines.find((x) => x.id === c.coverBudgetId);
      const owner = l ? ownerOf(l) : null;
      return owner !== null && held.includes(owner);
    })
    .sort((a, b) => a.created.localeCompare(b.created))
    .map((c) => {
      const p = state.purchases.find((x) => x.id === c.entityId);
      const requester = p?.requestedBy === REQUESTER.id ? REQUESTER.full_name : 'Unknown';
      return {
        ...coverRow(c),
        entityTitle: p?.title ?? null,
        entityNumber: p?.number ?? null,
        entityAmount: p ? money(p.estimated) : null,
        requesterName: requester,
      };
    });
}

/** FinanceService.approve_cover, through _lock_cover_decision and _authorize_cover_actor. */
function approveCover(f: Fixtures, id: string, body: Record<string, unknown>): Outcome {
  const c = state.covers.find((x) => x.id === id);
  if (!c) return { status: 404, body: { detail: 'Cover approval not found' } };
  const p = state.purchases.find((x) => x.id === c.entityId);
  if (c.status !== 'pending') return { status: 409, body: { detail: 'This cover has already been decided.' } };
  if (!p || p.status !== 'pending_approval') {
    return { status: 409, body: { detail: 'This request is no longer waiting for approval' } };
  }
  const actor = person(state.who);
  if (actor.id === p.requestedBy) {
    return { status: 403, body: { detail: 'You cannot approve your own purchase request.' } };
  }
  const l = state.lines.find((x) => x.id === c.coverBudgetId);
  const owner = l ? ownerOf(l) : null;
  const reason = typeof body.reason === 'string' ? body.reason.trim() || null : null;
  if (!owner || !(HELD[actor.id] ?? []).includes(owner)) {
    // Nobody here may override (approvals.admin with finance.approve).
    return { status: 403, body: { detail: 'Only the owner of the cover line can decide this.' } };
  }
  c.status = 'approved';
  c.actedBy = actor.id;
  c.actedAt = f.later.toISOString();
  c.reason = reason;
  c.overridden = false;
  // _route_purchase_request: the department's chain has one step, so it waits there.
  p.status = 'pending_approval';
  p.updated = f.later.toISOString();
  return { status: 200, body: coverRow(c) };
}

/** PurchaseRequestResponse; the detail and submit endpoints add steps, the cover's name and decision. */
function requestRow(p: Purchase, detail: boolean) {
  const cover = state.covers.find((c) => c.entityId === p.id);
  const routed =
    p.status === 'pending_approval' && !state.covers.some((c) => c.entityId === p.id && c.status === 'pending');
  const undecided = ['draft', 'submitted', 'pending_approval'].includes(p.status);
  return {
    id: p.id,
    organizationId: ORG,
    requestNumber: p.number,
    fiscalYearId: p.fiscalYearId,
    budgetId: p.budgetId,
    functionalClass: null,
    effectiveFunctionalClass: detail ? 'program' : null,
    fundCampaignId: p.fundCampaignId,
    fundName: null,
    grantBudgetItemId: p.grantLine,
    grantTitle: detail && p.grantLine ? 'Regional Communications Grant' : null,
    grantLineName: detail && p.grantLine === RADIOS_LINE ? 'Portable radios' : null,
    fundShortfall: null,
    // grant_warnings then redact_grant_figures: the viewer holds no grant-figure permission.
    grantWarnings:
      detail && undecided && p.grantLine === RADIOS_LINE && p.estimated > RADIOS_AVAILABLE ? [FIGURE_FREE_WARNING] : [],
    coverBudgetId: p.coverBudgetId,
    coverBudgetName:
      detail && p.coverBudgetId ? (state.lines.find((l) => l.id === p.coverBudgetId)?.category ?? null) : null,
    grantPortion: null,
    coverPortion: null,
    coverApproval: detail && cover ? coverRow(cover) : null,
    requestedBy: p.requestedBy,
    title: p.title,
    description: p.description,
    vendor: p.vendor,
    estimatedAmount: money(p.estimated),
    actualAmount: null,
    paidDifference: null,
    status: p.status,
    priority: p.priority,
    approvedBy: null,
    approvedAt: null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    awaitingSecondApproval: false,
    approveRefusal: null,
    denialReason: null,
    orderedAt: null,
    receivedAt: null,
    paidAt: null,
    qbExportedAt: null,
    notes: null,
    receiptUrl: null,
    receiptDocumentId: null,
    receiptFileUrl: null,
    apparatusId: null,
    facilityId: null,
    reimbursementReportId: null,
    reimbursementReportNumber: null,
    reimbursementReportStatus: null,
    createdAt: p.created,
    updatedAt: p.updated,
    approvalSteps:
      detail && routed
        ? [
            {
              id: 'sr-chief-review',
              chainId: 'ch-purchases',
              stepId: 'st-chief-review',
              entityType: 'purchase_request',
              entityId: p.id,
              status: 'pending',
              assignedTo: null,
              actedBy: null,
              actedAt: null,
              notes: null,
              stepName: 'Chief review',
              stepOrder: 1,
              createdAt: p.updated,
              assigneeLabel: 'Fire Chief position',
              canAct: false,
              requiresOverride: false,
            },
          ]
        : [],
  };
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a finance request no route below
  // answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, person(state.who)));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants', 'finance'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/grants/public-names/waiting', (route) => json(route, []));
  // owned_budgets_query: the owner's position owns the Communications line.
  await page.route('**/api/v1/finance/my-budgets/summary', (route) =>
    json(route, { ownsAny: state.who === 'owner', plansNextYear: false })
  );
  await page.route('**/api/v1/finance/quickbooks/postings**', (route) => json(route, []));
  await page.route('**/api/v1/finance/settings', (route) =>
    json(route, {
      dualApprovalThreshold: null,
      dualApprovalThresholds: [],
      secondApproverPosition: null,
      secondApproverPositionName: null,
      substantiationMode: 'off',
      substantiationDays: 60,
      fundOverspendMode: 'warn',
      mileageRate: null,
      advanceReturnMethod: 'fixed_date',
    })
  );
  await page.route('**/api/v1/finance/funds', (route) => json(route, []));
  // list_grant_charge_options: the open grants' lines, names only.
  await page.route('**/api/v1/finance/grant-lines', (route) =>
    json(route, [
      {
        grantId: GRANT,
        grantTitle: 'Regional Communications Grant',
        lines: [
          { id: RADIOS_LINE, name: 'Portable radios', category: 'equipment' },
          { id: TRAINING_LINE, name: 'Radio training', category: 'training' },
        ],
      },
    ])
  );
  await page.route('**/api/v1/finance/grant-lines/*/shortfall-check', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const line = url.pathname.split('/').at(-2) ?? '';
    const body = req.postDataJSON() as Record<string, unknown>;
    state.checks.push({ path: url.pathname, body, who: state.who });
    if (![RADIOS_LINE, TRAINING_LINE].includes(line)) return json(route, { detail: 'Grant line not found' }, 404);
    const raw = String(body.amount ?? '');
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
      return json(route, { detail: [{ loc: ['body', 'amount'], msg: 'Input should be greater than 0' }] }, 422);
    }
    // Ten checks per member per line a day for a viewer without grant figures.
    const key = `${person(state.who).id}:${line}`;
    const used = (state.checksToday.get(key) ?? 0) + 1;
    state.checksToday.set(key, used);
    if (used > 10) {
      return json(
        route,
        { detail: 'Too many checks on this grant line today. Save the request and Finance will review the amount.' },
        429
      );
    }
    const available = line === RADIOS_LINE ? RADIOS_AVAILABLE : 600;
    return json(route, { short: Number(raw) > available });
  });
  await page.route('**/api/v1/finance/cover-lines**', (route) => {
    const year = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    return json(route, year === f.fy.id ? coverLines(state.who) : []);
  });
  await page.route('**/api/v1/finance/fiscal-years/options', (route) =>
    json(route, [{ id: f.fy.id, name: f.fy.name, status: 'active', requestDeadline: null, requestsOpen: false }])
  );
  await page.route('**/api/v1/finance/budgets/options**', (route) => {
    const year = new URL(route.request().url()).searchParams.get('fiscal_year_id');
    if (year !== f.fy.id) return json(route, []);
    return json(
      route,
      chargeable(state.who).map((l) => ({
        id: l.id,
        label: l.category,
        amountRemaining: null,
        categoryActive: l.categoryActive,
      }))
    );
  });
  await page.route('**/api/v1/finance/approval-chains/route-preview**', (route) =>
    json(route, {
      chainName: 'Purchases',
      manual: false,
      steps: [
        {
          name: 'Chief review',
          stepOrder: 1,
          stepType: 'approval',
          assigneeLabel: 'Fire Chief position',
          autoApproved: false,
        },
      ],
      secondApproverRequired: false,
    })
  );

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/finance/cover-approvals/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const rest = url.pathname.slice('/api/v1/finance/cover-approvals/'.length);
      if (rest === 'pending' && req.method() === 'GET') return json(route, pendingCovers());
      const [id = '', action] = rest.split('/');
      if (action === 'approve' && req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.decisions.push({ path: url.pathname, body, who: state.who });
        const out = approveCover(f, id, body);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );

  await page.route(
    (url) =>
      url.pathname === '/api/v1/finance/purchase-requests' ||
      url.pathname.startsWith('/api/v1/finance/purchase-requests/'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const [id = '', action] = url.pathname
        .slice('/api/v1/finance/purchase-requests'.length)
        .replace(/^\//, '')
        .split('/');
      if (id === '' && req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.creates.push({ path: url.pathname, body, who: state.who });
        const out = createRequest(f, body);
        return json(route, out.body, out.status);
      }
      if (id && action === undefined && req.method() === 'GET') {
        const p = visible(id);
        return p ? json(route, requestRow(p, true)) : json(route, { detail: 'Purchase request not found' }, 404);
      }
      if (id && action === undefined && req.method() === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.updates.push({ path: url.pathname, body, who: state.who });
        const out = updateRequest(f, id, body);
        return json(route, out.body, out.status);
      }
      if (id && action === 'submit' && req.method() === 'POST') {
        state.submits.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: req.postData(),
          who: state.who,
        });
        const out = submitRequest(f, id);
        return json(route, out.body, out.status);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ka-cover-grant-overrun', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();
  seed();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: REQUESTER.permissions });
  await mock(page, f);

  const main = page.getByRole('main');
  const toast = page.locator('[data-rht-toaster] [role="status"]');
  const formHeading = main.getByRole('heading', { name: 'New Purchase Request', level: 1 });
  const grant = main.locator('#pr-grantBudgetItemId');
  const grantLine = main.locator('#pr-grantBudgetItemId-line');
  const amount = main.locator('#pr-estimatedAmount');
  const cover = main.locator('#pr-coverBudgetId');
  const coverNotice = main.getByText(GRANT_COVER_COPY, { exact: true });
  const heading = main.getByRole('heading', { name: TITLE, level: 1 });
  const field = (label: string) =>
    main
      .locator('p.text-xs')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator('xpath=following-sibling::*[1]');
  const badge = (label: string) =>
    heading.locator('xpath=following-sibling::span[1]').filter({ hasText: new RegExp(`^${label}$`) });
  const section = main.locator('section[aria-labelledby="cover-approvals-title"]');
  const card = section.locator('li.card');

  // Off camera, the owner's queue and the request form once, so the dev
  // server has built their code before the shots reach them.
  state.who = 'owner';
  await page.goto('/finance/approvals');
  await main.getByText('Nothing is waiting on you.', { exact: true }).waitFor();
  state.who = 'requester';
  await page.goto('/finance/purchase-requests/new');
  await formHeading.waitFor();
  await expect(main.locator('#pr-fiscalYearId')).toHaveValue(f.fy.id);
  await main.locator('#pr-title').fill(TITLE);
  await main.locator('#pr-description').fill(DESCRIPTION);
  await main.locator('#pr-vendor').fill(VENDOR);
  await expect(main.getByText('Add a title and an amount to start saving a draft.')).toBeVisible();
  await expect(grant.locator('option')).toHaveText(['Not paid from a grant', 'Regional Communications Grant']);
  await settle(page);
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await page.waitForTimeout(300);
  expect(state.writes).toEqual([]);

  await recordShots(page, '8ka-cover-grant-overrun', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, grant);
      await page.waitForTimeout(700);
      await choose(page, grant, GRANT);
      await expect(grantLine.locator('option')).toHaveText([
        'Choose a line',
        'Portable radios (Equipment)',
        'Radio training (Training)',
      ]);
      await page.waitForTimeout(700);
      await choose(page, grantLine, RADIOS_LINE);
      await expect(grantLine.locator('option:checked')).toHaveText('Portable radios (Equipment)');
      // The budget line and fund boxes give way to the grant line.
      await expect(main.locator('#pr-budgetId')).toHaveCount(0);
      await expect(coverNotice).toHaveCount(0);
      expect(state.checks).toEqual([]);
    });

    await shot('amount', async () => {
      await centre(page, amount);
      await tap(page, amount);
      // A new form's amount holds 0; the member clears it before typing.
      await amount.fill('');
      await amount.pressSequentially('2400', { delay: 140 });
      await expect(amount).toHaveValue('2400');
      await expect(coverNotice).toBeVisible();
      // One check, once the typing stopped: a flag back, no figures.
      expect(state.checks).toEqual([
        {
          path: `/api/v1/finance/grant-lines/${RADIOS_LINE}/shortfall-check`,
          body: { amount: '2400.00' },
          who: 'requester',
        },
      ]);
      await centre(page, coverNotice);
      // The draft autosaves 1.5 s after the last keystroke, with
      // createPurchaseRequestPayload's body and no blank field in it.
      await expect.poll(() => state.creates.length, { timeout: 8000 }).toBe(1);
      expect(state.creates).toEqual([
        {
          path: '/api/v1/finance/purchase-requests',
          who: 'requester',
          body: {
            title: TITLE,
            estimatedAmount: '2400.00',
            priority: 'medium',
            fiscalYearId: f.fy.id,
            description: DESCRIPTION,
            vendor: VENDOR,
            grantBudgetItemId: RADIOS_LINE,
          },
        },
      ]);
      await expect(main.getByText(/^Draft saved at 10:00\sAM$/)).toBeVisible();
    });

    await shot('cover', async () => {
      // Apparatus, Communications and Training: Public Education has no owner,
      // Station Supplies is the Lieutenant's own, Turnout Gear is restricted.
      await expect(cover.locator('option')).toHaveText([
        'Choose a budget line',
        'Apparatus',
        'Communications',
        'Training',
      ]);
      await centre(page, cover);
      await page.waitForTimeout(1500);
      await choose(page, cover, COMMS);
      await expect(cover.locator('option:checked')).toHaveText('Communications');
      // updatePurchaseRequestPayload: every field the form owns, blanks as null.
      await expect.poll(() => state.updates.length, { timeout: 8000 }).toBe(1);
      expect(state.updates).toEqual([
        {
          path: `/api/v1/finance/purchase-requests/${NEW_PR}`,
          who: 'requester',
          body: {
            title: TITLE,
            estimatedAmount: '2400.00',
            priority: 'medium',
            fiscalYearId: f.fy.id,
            description: DESCRIPTION,
            vendor: VENDOR,
            budgetId: null,
            fundCampaignId: null,
            grantBudgetItemId: RADIOS_LINE,
            coverBudgetId: COMMS,
          },
        },
      ]);
      await expect(main.getByText(/^Draft saved at 10:00\sAM$/)).toBeVisible();
    });

    await shot(
      'submit',
      async () => {
        const save = main.getByRole('button', { name: 'Save draft' });
        await centre(page, save);
        await tap(page, save);
        await expect(toast.filter({ hasText: 'Purchase request saved as a draft' })).toBeVisible();
        await heading.waitFor();
        // Save draft flushed nothing new: the autosave already held it.
        expect(state.writes).toEqual([
          `POST /api/v1/finance/grant-lines/${RADIOS_LINE}/shortfall-check`,
          'POST /api/v1/finance/purchase-requests',
          `PUT /api/v1/finance/purchase-requests/${NEW_PR}`,
        ]);
        await expect(badge('Draft')).toBeVisible();
        await expect(field('Paid from grant')).toHaveText('Regional Communications Grant — Portable radios');
        await expect(field('Covered by')).toHaveText('Communications');
        expect(state.submits).toEqual([]);
        await tap(page, main.getByRole('button', { name: 'Submit for Approval', exact: true }));
        await expect(toast.filter({ hasText: 'Purchase request submitted for approval' })).toBeVisible();
        expect(state.submits).toEqual([
          { path: `/api/v1/finance/purchase-requests/${NEW_PR}/submit`, query: {}, body: null, who: 'requester' },
        ]);
        await expect(badge('Pending Approval')).toBeVisible();
        await expect(field('Covered by')).toHaveText('Communications');
        const status = field('Covered by').locator('xpath=following-sibling::p[1]');
        await expect(status).toHaveText("Waiting on the line's owner");
        await expect(main.getByText(FIGURE_FREE_WARNING, { exact: true })).toBeVisible();
        await expect(main.getByText(/\$1,800|\$600/)).toHaveCount(0);
        await centre(page, field('Covered by'));
        // The two toasts would otherwise cover the page in the still.
        await expect(toast).toHaveCount(0, { timeout: 10_000 });
        await page.waitForTimeout(300);
      },
      async () => {
        // The line owner's phone, on Finance › Approvals.
        state.who = 'owner';
        await page.clock.setFixedTime(f.later);
        await page.goto('/finance/approvals');
        await card.first().waitFor();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await page.waitForTimeout(300);
      }
    );

    await shot('owner', async () => {
      await expect(main.getByRole('heading', { name: 'Approvals', level: 1 })).toBeVisible();
      await expect(section.getByRole('heading', { name: 'Cover approvals' })).toBeVisible();
      await expect(section.getByText(SECTION_TEXT, { exact: true })).toBeVisible();
      await expect(card).toHaveCount(1);
      await expect(card.getByRole('link', { name: TITLE })).toHaveAttribute(
        'href',
        `/finance/purchase-requests/${NEW_PR}`
      );
      await expect(card.getByText(`Purchase request · PR-${String(f.year)}-0074`, { exact: true })).toBeVisible();
      await expect(card.getByText('Requested by Sam Delgado', { exact: true })).toBeVisible();
      await expect(card.getByText('$2,400.00', { exact: true })).toBeVisible();
      // An owner with finance.request alone sees no step list.
      await expect(main.locator('table')).toHaveCount(0);
      await page.waitForTimeout(1400);
      await centre(page, card);
      await page.waitForTimeout(600);
    });

    await shot('approve', async () => {
      expect(state.decisions).toEqual([]);
      await tap(page, card.getByRole('button', { name: `Approve cover for ${TITLE}` }));
      await expect(toast.filter({ hasText: 'Covered. The request goes on to approval.' })).toBeVisible();
      expect(state.decisions).toEqual([
        { path: `/api/v1/finance/cover-approvals/${COVER}/approve`, body: {}, who: 'owner' },
      ]);
      await expect(main.getByText('Nothing is waiting on you.', { exact: true })).toBeVisible();
      await expect(card).toHaveCount(0);
      const p = state.purchases.find((x) => x.id === NEW_PR);
      expect(p?.status).toBe('pending_approval');
      expect(state.covers.map((c) => [c.status, c.actedBy, c.reason, c.overridden])).toEqual([
        ['approved', OWNER.id, null, false],
      ]);
      await page.waitForTimeout(1500);
    });
  });

  // The check, the autosave's create and update, the submit, the owner's
  // approval, and nothing else.
  expect(state.writes).toEqual([
    `POST /api/v1/finance/grant-lines/${RADIOS_LINE}/shortfall-check`,
    'POST /api/v1/finance/purchase-requests',
    `PUT /api/v1/finance/purchase-requests/${NEW_PR}`,
    `POST /api/v1/finance/purchase-requests/${NEW_PR}/submit`,
    `POST /api/v1/finance/cover-approvals/${COVER}/approve`,
  ]);
  expect([...state.unmocked]).toEqual([]);
});
