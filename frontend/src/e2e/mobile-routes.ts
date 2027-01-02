/**
 * The route inventory the mobile passes share.
 *
 * Extracted from mobile-presentation.spec.ts so the presentation ratchet, the
 * accessibility pass and the coverage-integrity check all measure the same
 * list. Three copies of it would drift, and a route missing from one of them
 * is exactly the silent gap this whole area exists to prevent.
 */

import type { Page } from '@playwright/test';
import { signIn } from './helpers';
import type { MockOptions } from './helpers';

export interface RouteCheck {
  path: string;
  /**
   * Interactive elements rendering under 44x44. Now 0 for every route — treat
   * a failure here as "this control needs a mobile size", not "raise the
   * number". Checkbox and radio inputs are measured by their wrapping <label>,
   * since a native checkbox is 16px by design and cannot be padded.
   */
  maxSmallTargets: number;
  /**
   * Text nodes rendering below 12px. Now 0 everywhere — a failure means new
   * copy needs a mobile size, not a raised number. The 12px floor is applied
   * centrally in index.css for text-[10px]/text-[11px]; genuinely dense
   * fixed-size labels (chart axes, the pattern-builder grid) use smaller
   * arbitrary values and are deliberately exempt there.
   */
  maxTinyText: number;
  /**
   * Permissions this route needs on top of the base grant, when it is gated
   * behind something the base set does not carry.
   *
   * Per-route rather than one wider grant for everyone, because widening the
   * base set changes what *other* routes render: a route that had been quietly
   * measuring the dashboard starts measuring its real body, and any debt that
   * body carries turns this pass red for reasons unrelated to the route being
   * added. Scoping the grant keeps each addition to its own page.
   *
   * The cost is a re-sign-in when the set changes, so keep routes needing the
   * same extras adjacent in the list below.
   */
  permissions?: string[];
  /**
   * Fixture state this route needs before its real body will render.
   *
   * The sibling of `permissions`, and it exists for the same failure: a
   * permission the fixture lacks redirects to the dashboard, and a *setting*
   * the fixture lacks can silently substitute one page for another. Platoons is
   * the worked example — see `expectText` below.
   */
  fixture?: Omit<MockOptions, 'permissions'>;
  /**
   * Text that must be on the page for the visit to count as having reached it.
   *
   * A budget of 0 on a route that rendered something else is worse than no
   * entry at all: it reads as coverage. Two routes in this list have already
   * been that — /analytics and /profile matched no <Route>, fell through the
   * catch-all and reported the dashboard's numbers under their own names for as
   * long as the file existed.
   *
   * `phantom` in mobile-route-integrity.spec.ts catches only the version of
   * that where the path matches no route. It cannot catch a real route whose
   * page decides, at render time, to show a different section — which is
   * exactly what /scheduling/admin/settings/platoons does when the department
   * has platoons off: the section is filtered out of the list and
   * `visibleSection` falls back to General. Both this file's passes then
   * measured General twice and called one of them Platoons.
   */
  expectText?: string;
  /**
   * Controls that switch the route into another state, driven and measured
   * after the arrival render.
   *
   * The budgets above describe whatever a route puts on screen when you land on
   * it, and for most routes that is the whole page. For some it is a fraction:
   * /scheduling/admin/settings/shift-reports keeps seven subsections behind an
   * in-page tab strip held in `useState`, so six sevenths of it had never been
   * looked at, and the apparatus cards' edit forms are one click from a list
   * that measured clean. A budget of 0 over the visible seventh is not wrong,
   * but it is not what a reader takes it to mean either.
   *
   * `selector` must be scoped tightly enough to match only the intended
   * controls. `[data-mobile-scroll-region] button` is the cautionary example: it
   * also matches SettingsLayout's own section nav, so driving it navigates away
   * and the pass measures a different route under this one's name.
   *
   * Only the presentation pass drives these. The accessibility pass runs three
   * themes and an axe pass per route and already takes fifteen minutes; it
   * measures arrival only.
   */
  states?: {
    /** Scoped selector for the controls that switch state. */
    selector: string;
    /** Names the group in failure output: "/route [Rating Scale]". */
    label: string;
    /** Cap, so a data-driven strip cannot inflate the pass without warning. */
    max?: number;
    /**
     * Set only where a control in this group legitimately renders the screen the
     * route arrived on. A tab strip opens on its first subsection, so pressing
     * that tab reproduces arrival exactly and is not a failure.
     *
     * Everywhere else the first control *must* change the page — an Edit button
     * opens a form — so a state measuring the same as arrival means the click
     * did nothing and the coverage is being claimed without being taken. That is
     * the default, which is why this is opt-in rather than the other way round.
     */
    mayRepeatArrival?: boolean;
  }[];
}

/** Granted for every route; see the per-route `permissions` note above. */
export const BASE_PERMISSIONS = ['inventory.manage', 'facilities.manage'];

//: What every route under Scheduling Administration is gated on.
//:
//: `ProtectedRoute` asks for `scheduling.manage` and that alone is what decides
//: whether these pages render — the API is mocked here, so no server-side grant
//: is in play. `scheduling.view` rides along because permission matching is
//: literal (`manage` never implies `view`) and a real scheduling officer holds
//: both; a fixture that held only one would be modelling a role nobody has.
export const SCHEDULING_ADMIN = ['scheduling.manage', 'scheduling.view'];

/**
 * Sign in for a route, re-signing only when what it needs actually changed.
 *
 * Shared because all three passes need the identical decision and this file
 * exists so they cannot drift: a route that needs fixture state to render its
 * real body needs it in the accessibility and dialogs passes too, not only in
 * whichever one it was added for.
 *
 * Returns the state to pass to the next call.
 */
export interface SignInState {
  permissions: string[];
  fixture: string;
}

export const signInForRoute = async (
  page: Page,
  route: RouteCheck,
  state: SignInState | null
): Promise<SignInState> => {
  const permissions = route.permissions ? [...BASE_PERMISSIONS, ...route.permissions] : BASE_PERMISSIONS;
  const fixture = JSON.stringify(route.fixture ?? {});
  if (state && state.permissions.join() === permissions.join() && state.fixture === fixture) {
    return state;
  }
  await signIn(page, { ...route.fixture, permissions });
  return { permissions, fixture };
};

export const ALL_ROUTES: RouteCheck[] = [
  { path: '/dashboard', maxSmallTargets: 0, maxTinyText: 0 },
  {
    path: '/dashboard?tab=department',
    maxSmallTargets: 0,
    maxTinyText: 0,
    // The tab and its panel are drawn only for a holder of the duties behind them.
    permissions: ['members.manage', 'apparatus.manage'],
    expectText: 'Your work as Assistant Membership Coordinator and Apparatus Officer',
  },
  // Granted the manage permission its header buttons are gated on, so the
  // header check in mobile-presentation.spec.ts has buttons to measure here:
  // without it this route's header renders none, and a lopsided row or a
  // stretched icon button in it would never be seen.
  { path: '/events', maxSmallTargets: 0, maxTinyText: 0, permissions: ['events.manage'] },
  // The rest of the Events section strip. Each `expectText` is drawn only by
  // its populated fixture (helpers.ts), never by an empty state.
  {
    path: '/events/templates',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'Pancake Breakfast',
  },
  {
    path: '/events/attendance-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'My phone died before I could scan the QR code; I was there the whole time.',
  },
  // The CRR log: a manager's view, so resident details render on the
  // activity that has them.
  {
    path: '/events/crr-activities',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['crr.record', 'crr.view_contact'],
    expectText: 'Jordan Whitfield-Castellanos',
  },
  // Juvenile firesetter cases, open filter first: the long first name and
  // guardian details stress the case card and its dialog.
  {
    path: '/events/youth-firesetter',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['youth_firesetter.manage'],
    expectText: 'Maximiliano-Alejandro, 11',
  },
  {
    path: '/events/analytics',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['analytics.view'],
    expectText: 'Annual Awards Banquet and Installation of Officers',
  },
  { path: '/members', maxSmallTargets: 0, maxTinyText: 0 },
  // Every member reaches it; the fixture puts a request to decide on screen.
  { path: '/members/leave-requests', maxSmallTargets: 0, maxTinyText: 0 },
  // Every member reaches it once the department turns it on; the fixture
  // board is on, ranked with medals and a leadership-only list.
  { path: '/members/hours-board', maxSmallTargets: 0, maxTinyText: 0 },
  // `crew` serves the caller's crew opt-in (helpers.ts says why).
  {
    path: '/members/my-crew',
    maxSmallTargets: 0,
    maxTinyText: 0,
    fixture: { crew: true },
    expectText: 'Maria Rodriguez-Castellanos',
  },
  { path: '/members/admin', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  {
    path: '/members/add',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['users.create'],
    expectText: 'Add New Member',
  },
  // The hub's other three tabs. Add and Import stand on `users.create` as well,
  // so without it the hub falls back to the roster and measures that instead.
  {
    path: '/members/admin?tab=add',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage', 'users.create'],
    expectText: 'Add New Member',
  },
  {
    path: '/members/admin?tab=import',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage', 'users.create'],
    expectText: 'Import Members from CSV',
  },
  {
    path: '/members/admin?tab=settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    expectText: 'Roster settings',
  },
  {
    path: '/members/admin/waivers',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    expectText: 'Waivers',
  },
  {
    path: '/members/admin/clearance',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.confirm_clearance'],
    expectText: 'CPR and AED for the Professional Rescuer',
  },
  {
    path: '/members/admin/reporting-lines',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    expectText: 'Reporting Lines',
  },
  {
    path: '/members/admin/advancements',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    expectText: 'Tier Confirmations',
  },
  // The edit page reads the member through `/users/:id/with-roles`, the
  // audit history through `/users/:id/roles`; the catch-all `{}` has
  // no id, so without the record these measure their load-error states.
  {
    path: '/members/admin/edit/1',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Edit Member: Alex Tester',
  },
  // The other tabs, each a different body the bare address does not draw.
  {
    path: '/members/admin/edit/1?tab=contact',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Emergency Contacts',
  },
  {
    path: '/members/admin/edit/1?tab=membership',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Department Information',
  },
  {
    path: '/members/admin/edit/1?tab=staffing',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Qualifications',
  },
  {
    path: '/members/admin/edit/1?tab=account',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Account Status',
  },
  {
    path: '/members/admin/history/1',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { memberRecord: true },
    expectText: 'Audit History',
  },
  // All five sections of this settings screen, each listed rather than left to
  // a representative, because each renders a different body under one shell.
  //
  // The first two were exempt until toggle-track grew to a 44px hit box: they
  // are toggle-only, so a single 44x24 switch was the whole of their debt and
  // the entry recording that said to list them the moment it was fixed.
  //
  // `members.manage` alone on ranks and tiers on purpose — it is what those
  // routes stand on *and* what their endpoints accept, so it is the grant a real
  // roster officer arrives with, and the one fixture that would catch route gate
  // and endpoint gate drifting apart again.
  {
    path: '/members/admin/settings/visibility',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage', 'settings.manage'],
  },
  {
    path: '/members/admin/settings/ids',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage', 'settings.edit'],
  },
  { path: '/members/admin/settings/ranks', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // The membership ladder. Its rows carry controls the rank ladder has no
  // equivalent of — a reorder pair, a rights disclosure and a remove button, all
  // of which the fixture's two rungs put on screen.
  { path: '/members/admin/settings/tiers', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // Leave of absence settings, with requests on so the approver picker and the
  // rule choice render.
  { path: '/members/admin/settings/leave', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // Clearance to staff: four reasons, each with its own switches.
  { path: '/members/admin/settings/clearance', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // Suspension: three switches, read from the organization settings fixture.
  { path: '/members/admin/settings/suspension', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // Leaving members: the positions copied, the addresses and one switch.
  {
    path: '/members/admin/settings/leaving',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage'],
    fixture: { roles: true },
  },
  // Hours board settings: one list, so the filter pickers render.
  { path: '/members/admin/settings/hours-board', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage'] },
  // EVOC needs a grant from another module entirely: the levels are served by
  // the apparatus API, so without `apparatus.manage` the page filters the
  // section out and redirects, and the pass would measure Operational Ranks
  // under EVOC's name.
  {
    path: '/members/admin/settings/evoc',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['members.manage', 'apparatus.manage'],
  },
  { path: '/members/check-in-station', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.check_in'] },
  { path: '/members/admin/id-cards', maxSmallTargets: 0, maxTinyText: 0, permissions: ['members.manage_id_cards'] },
  { path: '/documents', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/members/1/training', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/admin/audit-log', maxSmallTargets: 0, maxTinyText: 0, permissions: ['audit.view'] },
  { path: '/admin/security-alerts', maxSmallTargets: 0, maxTinyText: 0, permissions: ['audit.view'] },
  // Each `expectText` is drawn only by its populated fixture (helpers.ts).
  {
    path: '/admin/errors',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['audit.view'],
    expectText: 'Error Code Reference (2 codes)',
  },
  {
    path: '/admin/platform-analytics',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage'],
    expectText: 'Top Error Types',
  },
  // The rest of Training Administration's tabs. Every one of these brought its
  // own padded page container into the hub's column and was indented twice on
  // a phone; `expectText` names something only that tab's body renders, since
  // the hub's tab strip carries every tab's label on every visit.
  {
    path: '/training/admin?page=dashboard&tab=overview',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Training Officer Dashboard',
  },
  {
    path: '/training/admin?page=dashboard&tab=expiring-certs',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Expiring Certifications',
  },
  {
    path: '/training/admin?page=dashboard&tab=waivers',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Total',
  },
  {
    path: '/training/admin?page=records&tab=submissions',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Review Submissions',
  },
  {
    path: '/training/admin?page=records&tab=sessions',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Create Training Session',
  },
  {
    path: '/training/admin?page=records&tab=shift-reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Shift Completion Reports',
  },
  {
    path: '/training/admin?page=skills-testing&tab=templates',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Tests This Month',
  },
  {
    path: '/training/admin?page=skills-testing&tab=tests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Candidate: E2E User · Examiner: Alex Johnson',
  },
  {
    path: '/training/admin?page=enhancements&tab=reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Reports & Analytics',
  },
  {
    path: '/training/admin?page=dashboard&tab=compliance',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
  },
  // Training Administration's Setup page, the module's settings, one entry per
  // tab: each tab is its own `?tab=` URL rather than in-page state. Three of
  // them render full-page components that brought their own page container
  // into the hub's, which at 320px left 241px of content and scrolled the page
  // sideways. `expectText` is what proves each visit reached its tab — the
  // metrics one names a string its load-error state does not contain.
  {
    path: '/training/admin?page=setup&tab=requirements',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Training Requirements',
  },
  {
    path: '/training/admin?page=setup&tab=courses',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Add Course',
  },
  {
    path: '/training/admin?page=setup&tab=pipelines',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'New Pipeline',
  },
  {
    path: '/training/admin?page=curriculum&tab=pipelines&view=new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Create Training Pipeline',
  },
  {
    path: '/training/admin?page=settings&tab=member-visibility',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Training Hours Summary',
  },
  {
    path: '/training/admin?page=setup&tab=manual-entry',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Manual Shift Entry',
  },
  {
    path: '/training/admin?page=setup&tab=integrations',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'External Training Integrations',
  },
  {
    path: '/training/admin?page=setup&tab=import',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Import Historical Training',
  },
  {
    path: '/training/admin?page=setup&tab=metrics',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Available in Training',
  },
  // Every one of these crashed the Training hub through the ErrorBoundary the
  // first time it was measured: each read its API response unchecked, and the
  // catch-all `{}` in helpers.ts is exactly the malformed 200 a captive portal
  // serves. They are listed so a regression is a red build rather than a dead
  // tab. Most measure their empty or load-error state against that mock, which
  // is the state that used to crash — so where that state is an error message,
  // the message is the `expectText`: it proves the tab rendered its own body
  // and not the ErrorBoundary, which a bare entry cannot tell apart.
  {
    path: '/training/admin?page=records&tab=member-status',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Behind on requirements',
  },
  {
    path: '/training/admin?page=enhancements&tab=recertification',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Recertification Pathways',
  },
  {
    path: '/training/admin?page=enhancements&tab=competency',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Competency Matrices',
  },
  {
    path: '/training/admin?page=enhancements&tab=instructors',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Instructor Qualifications',
  },
  {
    path: '/training/admin?page=enhancements&tab=effectiveness',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Training Effectiveness',
  },
  {
    path: '/training/admin?page=enhancements&tab=multi-agency',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Multi-Agency Training',
  },
  {
    path: '/training/admin?page=compliance&tab=annual-report',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage', 'compliance.manage'],
    expectText: 'Failed to load annual compliance report',
  },
  {
    path: '/training/admin?page=compliance&tab=iso-readiness',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage', 'compliance.manage'],
    expectText: 'Failed to load ISO readiness data',
  },
  {
    path: '/training/admin?page=compliance&tab=record-completeness',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage', 'compliance.manage'],
    expectText: 'Failed to load record completeness data',
  },
  {
    path: '/training/admin?page=compliance&tab=attestations',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage', 'compliance.manage'],
    expectText: 'Failed to load attestation history',
  },
  {
    path: '/training/admin?page=compliance&tab=forecast',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage', 'compliance.manage'],
    expectText: 'Failed to load compliance forecast',
  },
  // Compliance rules, reached from the Compliance Officer dashboard. Its four
  // sections are in-page state, so they are driven as states.
  {
    path: '/training/compliance-config',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['compliance.manage'],
    expectText: 'Compliance Thresholds',
    states: [
      {
        selector: 'div[aria-label="Compliance configuration sections"] button',
        label: 'Compliance config section',
        max: 4,
        mayRepeatArrival: true,
      },
    ],
  },
  { path: '/events/1/monitoring', maxSmallTargets: 0, maxTinyText: 0, permissions: ['events.manage'] },
  // The Events hub's settings tab, reached the way the hub's gear button reaches
  // it. Its nine sections are held in `useState`, not the URL, so they are
  // listed as states: arrival alone measures Visibility and nothing else. The
  // hub header above it is the shared AdminHubFrame one, and this is the entry
  // that first measured it at 390px with a primary action beside the title.
  {
    path: '/events/admin?tab=past_events',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
  },
  {
    path: '/events/admin?tab=settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'Event Settings',
    states: [
      {
        selector: '[role="navigation"][aria-label="Event settings sections"] button',
        label: 'Event settings section',
        max: 9,
        mayRepeatArrival: true,
      },
    ],
  },
  {
    path: '/events/admin?tab=settings&section=attendance&page=meeting_waivers',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage', 'meetings.manage'],
    expectText: 'Positions copied on waiver decisions',
  },
  // Both crashed the Events hub on a malformed response; see the Training
  // block above.
  {
    path: '/events/admin?tab=create',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'Event Details',
  },
  // The Community Outreach Manager's home: attention cards, the planning
  // calendar (a compact month grid and a day list on a phone) and the year.
  {
    path: '/events/admin?tab=overview',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'Planning calendar',
  },
  {
    path: '/events/admin?tab=requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'Needs a reply',
    // The drawer a request opens in: the whole of the coordinator's work on a
    // request happens there, so it is measured at phone width like the list.
    states: [{ selector: 'li button[aria-haspopup="dialog"]', label: 'Request drawer', max: 1 }],
  },
  // The CRR log inside the hub, where its cards sit under the tab's own h2.
  {
    path: '/events/admin?tab=crr_activities',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage', 'crr.view_contact'],
    expectText: 'Jordan Whitfield-Castellanos',
  },
  // The cases inside the hub, for an events manager who also holds the
  // youth firesetter permission (the Chief).
  {
    path: '/events/admin?tab=youth_firesetter',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage', 'youth_firesetter.manage'],
    expectText: 'Maximiliano-Alejandro, 11',
  },
  // The outreach report: KPI row, two charts and the events list, which a
  // phone draws as a stacked list rather than the desktop table.
  {
    path: '/events/admin?tab=community',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['events.manage'],
    expectText: 'People reached',
  },
  { path: '/training/my-training', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/training/submit', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/training/courses', maxSmallTargets: 0, maxTinyText: 0 },
  // manage: so its Manage programs link renders.
  { path: '/training/programs', maxSmallTargets: 0, maxTinyText: 0, permissions: ['training.manage'] },
  // The rest of the member and officer training screens. Each `expectText`
  // is drawn only from its populated fixture (helpers.ts) or its own form,
  // never by an empty state or the "shift officers only" notice.
  {
    path: '/training/member-visibility',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.configure'],
    expectText: 'Training Hours Summary',
  },
  {
    path: '/training/record-crew',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Who was there?',
  },
  {
    path: '/training/cohorts',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Emergency Vehicle Operator Course — Winter Weekend Intensive',
  },
  {
    path: '/training/log-shift',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Overall Shift Narrative',
  },
  { path: '/training/knowledge-tests', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Pump Operations' },
  { path: '/training/skills-testing', maxSmallTargets: 0, maxTinyText: 0, expectText: 'SCBA Donning and Doffing' },
  {
    path: '/training/skills-testing/templates/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Add Criterion',
  },
  {
    path: '/training/skills-testing/test/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['training.manage'],
    expectText: 'Begin Evaluation',
  },
  // manage: so its header buttons render — see the note on /events.
  { path: '/scheduling', maxSmallTargets: 0, maxTinyText: 0, permissions: SCHEDULING_ADMIN },
  // Every route under /scheduling/admin is gated on `scheduling.manage`, which
  // is not in BASE_PERMISSIONS — so without these the loop measured
  // ProtectedRoute's Access Denied screen on all four. That passes every budget
  // while testing nothing about the page, which is the worst state a ratchet can
  // be in: it reports coverage it does not have.
  { path: '/scheduling/admin', maxSmallTargets: 0, maxTinyText: 0, permissions: SCHEDULING_ADMIN },
  { path: '/scheduling/admin/planning', maxSmallTargets: 0, maxTinyText: 0, permissions: SCHEDULING_ADMIN },
  { path: '/scheduling/admin/closeout', maxSmallTargets: 0, maxTinyText: 0, permissions: SCHEDULING_ADMIN },
  {
    path: '/scheduling/admin/reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: [...SCHEDULING_ADMIN, 'scheduling.report', 'scheduling.assign'],
  },
  // Measured once helpers.ts served templates, patterns, history imports, the
  // platoon overview and the position roster; before, three drew empty states
  // and Platoons and Positions threw on the catch-all's `{}`.
  {
    path: '/scheduling/admin/planning/templates',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: '24-Hour Engine Company Platoon Rotation',
  },
  {
    path: '/scheduling/admin/planning/patterns',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'A/B/C 24/48 Rotation',
  },
  {
    path: '/scheduling/admin/history-import',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Legacy CAD export Jan-Jun 2024 (Stations 1-3).csv',
  },
  {
    path: '/scheduling/admin/signup-reviews',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: '2 sign-ups, and 41 more older than 18 months',
  },
  // With platoons on: off, the page leads with a banner saying so, and the
  // groups under it are not what a department using platoons sees.
  {
    path: '/scheduling/admin/platoons',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    fixture: { platoonsEnabled: true },
    expectText: 'Christopher Montgomery-Vasquez-Whitfield',
  },
  {
    path: '/scheduling/admin/positions',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Christopher Montgomery-Vasquez-Whitfield',
  },
  // A shift is named in the URL, as the QR code on the apparatus names one; the
  // bare path asks "Which shift?" and has nothing else to measure.
  {
    path: '/scheduling/checkin?shift=e2e-shift-checkin',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Shift Check-In',
  },
  // Communications, measured once helpers.ts served templates, the member-email
  // policy and opt-outs, the photo-use roster, suggestion boxes and department
  // messages; before, Messages threw on the catch-all's `{}` and the rest drew
  // empty states. One grant set for all seven, so they share a sign-in.
  {
    path: '/communications/email-templates',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'Start-of-Shift Briefing',
  },
  {
    path: '/communications/member-emails',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'Required by your department',
  },
  {
    path: '/communications/member-emails/opt-outs',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'Linh Nguyen',
  },
  {
    path: '/communications/photo-use-consent',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'Christopher Montgomery-Vasquez-Whitfield',
  },
  {
    path: '/communications/suggestion-boxes',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'Confidential Concerns',
  },
  {
    path: '/suggestions',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    // The box picker's label, which carries the required marker ("Suggestion
    // box *"): with several boxes none is preselected, so it is the one text
    // only the submit form shows.
    expectText: 'Suggestion box *',
  },
  {
    path: '/communications/messages',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage', 'notifications.manage', 'suggestions.manage', 'users.view_consents'],
    expectText: 'County burn ban in effect through Sunday',
  },
  { path: '/admin-hours', maxSmallTargets: 0, maxTinyText: 0 },
  {
    path: '/admin-hours/manage',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['admin_hours.manage'],
    expectText: 'Public education and community risk reduction',
  },
  { path: '/notifications?tab=inbox', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/inventory', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/inventory/my-equipment', maxSmallTargets: 0, maxTinyText: 0 },
  // Measured once helpers.ts served an item list, the storage areas and the
  // summaries; before, the first two drew their empty states. inventory.manage
  // is in the base grant.
  {
    path: '/inventory/items',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Globe G-Xtreme Turnout Coat, Size 44 Regular',
  },
  { path: '/inventory/storage-areas', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Radio Charging Cabinet' },
  { path: '/inventory/import', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Import Inventory from CSV' },
  // inventory.check_manage is a distinct grant from inventory.manage, and
  // checkPermission compares literally — without it this hub renders Access
  // Denied, which passes both budgets while measuring an error page.
  // Inventory Administration and the pages its hub links to. Four of them
  // (Pool, Members, Charges, Impact Planner) crashed to the error screen on a
  // malformed response while this list did not name them; `expectText` is the
  // page's own heading, so a redirect or a substituted screen cannot pass.
  {
    path: '/inventory/admin',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Inventory Administration',
  },
  {
    path: '/inventory/admin/quartermaster',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Who is at the counter?',
  },
  {
    path: '/inventory/admin/setup',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Inventory Setup',
  },
  {
    path: '/inventory/admin/items',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Inventory Items',
  },
  {
    path: '/inventory/admin/pool',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Pool Items',
  },
  {
    path: '/inventory/admin/categories',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Categories',
  },
  {
    path: '/inventory/admin/maintenance',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Maintenance & Inspections',
  },
  {
    path: '/inventory/admin/members',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Member Gear',
  },
  {
    path: '/inventory/admin/charges',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Charge Management',
  },
  {
    path: '/inventory/admin/returns',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Return Requests',
  },
  {
    path: '/inventory/admin/requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Gear Requests',
  },
  {
    path: '/inventory/admin/write-offs',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Write-Off Requests',
  },
  {
    path: '/inventory/admin/reorder',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Reorder Requests',
  },
  {
    path: '/inventory/admin/kits',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Gear Kits',
  },
  {
    path: '/inventory/admin/variant-groups',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Variant Groups',
  },
  {
    path: '/inventory/admin/allowances',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Issuance Allowances',
  },
  {
    path: '/inventory/admin/vendors',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Vendors',
  },
  {
    path: '/inventory/admin/impact-planner',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
    expectText: 'Impact Planner',
  },
  {
    path: '/inventory/admin/checklists',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage'],
  },
  {
    path: '/inventory/admin/checklists/templates/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage'],
    expectText: 'Build from scratch',
  },
  // The equipment-check screens a crew and its officers use day to day. Each
  // was exempt until helpers.ts served the equipment-check reads; four of them
  // threw on the catch-all's `{}`. One grant set for all six, so they share a
  // sign-in, and an `expectText` only the populated page renders.
  {
    path: '/inventory/admin/checklists/reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Jordan Okonkwo-Fitzgerald',
  },
  {
    path: '/inventory/admin/checklists/supply',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Epinephrine Auto-Injector, Adult 0.3 mg',
  },
  {
    path: '/inventory/admin/checklists/catalog-links',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Halligan Bar',
  },
  {
    path: '/inventory/checklists',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Out of service since 11 Nov: hydraulic leak on the aerial turntable',
  },
  {
    path: '/inventory/checklists/log',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Every expected check, including the ones that did not happen',
  },
  {
    path: '/inventory/checklists/my',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Engine Weekly SCBA and Tool Inventory',
  },
  // The page picks no apparatus on its own; `?apparatus=` is how a crew lands
  // on one from the fleet board, and it is what puts a body on the page here.
  {
    path: '/inventory/checklists/apparatus-inventory?apparatus=e2e-app-m2',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'inventory.check_view'],
    expectText: 'Dextrose 50% Syringe',
  },
  // Also needs settings.manage: its four values are written through the
  // organization-settings endpoint, so the checklist grant is not enough.
  // Written through the organization-settings endpoint, so it needs the
  // settings grant; inventory.view is what its read asks for.
  {
    path: '/inventory/put-away',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
  },
  {
    path: '/inventory/shelf-audit',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
  },
  {
    path: '/inventory/admin/nfc/enroll',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
  },
  {
    path: '/inventory/admin/nfc/tags',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
  },
  {
    path: '/inventory/kiosk',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.kiosk'],
  },
  {
    path: '/inventory/admin/not-seen',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.manage'],
  },
  {
    path: '/inventory/admin/nfc',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.view', 'settings.manage'],
  },
  {
    path: '/inventory/admin/checklists/settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.check_manage', 'settings.manage'],
  },
  // apparatus.view is not in BASE_PERMISSIONS, so this measured Access Denied
  // — a ninth route in the same state as the eight corrected above. What
  // surfaced it was the `page-has-heading-one` rule: the refusal screen's
  // heading is an h2, so a route stuck on it has no h1 at all.
  // manage: so its header buttons render — see the note on /events.
  { path: '/apparatus', maxSmallTargets: 0, maxTinyText: 0, permissions: ['apparatus.view', 'apparatus.manage'] },
  {
    path: '/apparatus/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['apparatus.view', 'apparatus.create'],
    expectText: 'Add Apparatus',
  },
  { path: '/apparatus-basic', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/locations', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/locations/qr-codes', maxSmallTargets: 0, maxTinyText: 0 },
  {
    path: '/locations/card-readers',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['locations.manage'],
    // The catch-all `{}` mock is a malformed 200; the page must show its own
    // load error, not the ErrorBoundary.
    expectText: 'Unable to load card readers',
  },
  { path: '/facilities', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/facilities/settings', maxSmallTargets: 0, maxTinyText: 0 },
  // Each `expectText` is drawn only by its populated fixture (helpers.ts).
  {
    path: '/facilities/maintenance',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Annual overhead bay door service — springs, rollers and safety reversing sensors',
  },
  {
    path: '/facilities/inspections',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Electrical panel and emergency lighting inspection',
  },
  { path: '/governance/org-chart', maxSmallTargets: 0, maxTinyText: 0 },
  // manage: so its header buttons render — see the note on /events.
  { path: '/elections', maxSmallTargets: 0, maxTinyText: 0, permissions: ['elections.manage'] },
  // manage: so its header buttons render — see the note on /events.
  { path: '/minutes', maxSmallTargets: 0, maxTinyText: 0, permissions: ['minutes.manage'] },
  // The secretary's attendance and waiver screens (`meetings.manage`) and the
  // minutes outlines and settings (`minutes.manage`). Each `expectText` is
  // drawn only by its populated fixture (helpers.ts) or its own form.
  {
    path: '/minutes/attendance',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['meetings.manage'],
    expectText: 'Attended 37.5% of business meetings in the last 12 months; 50% is required to vote.',
  },
  {
    path: '/minutes/attendance/waiver-settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['meetings.manage'],
    expectText: 'Positions copied on waiver decisions',
  },
  {
    path: '/minutes/attendance/waiver-report',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['meetings.manage'],
    expectText: 'Jordan Alvarez',
  },
  // No permission of its own: the queue lists only requests routed to the
  // viewer, and the fixture marks the pending one as theirs to decide.
  { path: '/meetings/waiver-requests', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Waiting for a decision (1)' },
  {
    path: '/minutes/outlines',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['minutes.manage'],
    expectText: 'Make default',
  },
  {
    path: '/minutes/settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['minutes.manage'],
    expectText: 'How attendance is listed',
  },
  { path: '/action-items', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/forms', maxSmallTargets: 0, maxTinyText: 0, permissions: ['forms.manage'] },
  { path: '/store', maxSmallTargets: 0, maxTinyText: 0, permissions: ['storefront.view'] },
  {
    path: '/store/orders',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['storefront.view'],
    expectText: 'ORD-2026-0142',
  },
  // The store console: its overview, Orders and Payments tabs crashed on a
  // malformed response; see the Training hub block above.
  {
    path: '/inventory/admin/store',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['storefront.manage', 'storefront.view'],
    expectText: 'Order workflow',
  },
  {
    path: '/inventory/admin/store?tab=orders',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['storefront.manage', 'storefront.view'],
    expectText: 'Search orders',
  },
  {
    path: '/inventory/admin/store?tab=payments',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['storefront.manage', 'storefront.view'],
    expectText: 'Inbound payments',
  },
  { path: '/prospective-members', maxSmallTargets: 0, maxTinyText: 0, permissions: ['prospective_members.manage'] },
  // The coordinator's pipeline settings and the assigned member's two lists.
  // `prospectiveMembers` serves their data opt-in (helpers.ts says why), and
  // each `expectText` is drawn only from it, never by an empty state.
  {
    path: '/prospective-members/settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['prospective_members.manage'],
    fixture: { prospectiveMembers: true },
    expectText: 'Volunteer Firefighter Recruitment',
  },
  {
    path: '/prospective-members/my-applicants',
    maxSmallTargets: 0,
    maxTinyText: 0,
    fixture: { prospectiveMembers: true },
    expectText: 'Anastasia Vandenberg-Okonkwo',
  },
  {
    path: '/prospective-members/sign-offs',
    maxSmallTargets: 0,
    maxTinyText: 0,
    fixture: { prospectiveMembers: true },
    expectText: 'Panel interview with two officers; both sign once the interview is complete.',
  },
  // /analytics and /profile were listed here from the day this file was written
  // and match no <Route>: both fell through the catch-all to the dashboard,
  // which is why the three of them reported an identical 24 targets and 1249
  // characters. The real analytics dashboard is /admin/analytics behind
  // analytics.view; the real account screen is /account, below.
  { path: '/admin/analytics', maxSmallTargets: 0, maxTinyText: 0, permissions: ['analytics.view'] },
  { path: '/messages', maxSmallTargets: 0, maxTinyText: 0 },
  // Without settings.manage this route redirects and the pass measures the
  // dashboard under the name "/settings" — a green line for a page that never
  // rendered. Granting it is what makes the entry mean anything.
  { path: '/settings', maxSmallTargets: 0, maxTinyText: 0, permissions: ['settings.manage'] },
  // Role management reads /roles, which ten other screens also read; the
  // `roles` fixture serves it here only.
  {
    path: '/settings/roles',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['positions.manage_permissions'],
    fixture: { roles: true },
    expectText: 'Apparatus & Equipment Committee',
  },
  // The second of the seven SettingsLayout screens, and the only other one that
  // needs no grant. Two screens is what keeps the shared shell honest: a fix to
  // the section strip that only suits one screen's section list fails here.
  // All five /members/admin/settings sections above are the third, reaching the
  // same shell through five different bodies.
  //
  // Those five were the toggle-track story: they carried one 44x24 switch each
  // and nothing else, so growing the switch's hit box to 44px was the whole of
  // what stood between them and a budget of 0. That is done, and they are
  // listed.
  //
  // The six /scheduling/admin/settings sections below were the fourth, and they
  // are the screen this note used to describe as unlistable. Since 2026-10-25
  // they no longer reach the shell: they render inside the Scheduling
  // Administration header, whose page strip is their section nav. Every number it
  // carried was a guess and the guess was low: "17 controls under 44px, mostly
  // toggle-track". Measuring it once the two ErrorBoundary crashes and the one
  // overflow were fixed — earlier categories mask the tap budget — gave 80,
  // spread 11, 16, 11, 17, 22 and 3, and none of them was a toggle. They were
  // bare checkboxes whose wrapping label was 20px tall, 21x16 "Edit" links,
  // 26-36px chips and a few 20px text buttons: a sweep of nine patterns rather
  // than one utility, which is what the entries below now stand on.
  //
  {
    path: '/scheduling/admin/settings/general',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Overtime advisory',
  },
  {
    path: '/scheduling/admin/settings/apparatus',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Apparatus Type Defaults',
    // Edit opens an inline form on the card, and the form is where this screen
    // keeps most of its controls; the card list measures clean without it.
    //
    // One group per card, rather than one `button:text-is("Edit")` group capped
    // at two. Both cards render the same form from opposite arms of
    // PositionListEditor, so one of each is the coverage worth having and the
    // other thirteen apparatus rows are repetition — but an unscoped selector
    // cannot express that. It also cannot survive being driven: opening a row
    // replaces its own Edit button, so the second click lands on whatever moved
    // into that index and the resource card is never reached at all.
    states: [
      {
        selector: '.card-secondary:has(h3:text-is("Apparatus Type Defaults")) button:text-is("Edit")',
        label: 'Edit apparatus type',
        max: 1,
      },
      {
        selector: '.card-secondary:has(h3:text-is("Event Resource Defaults")) button:text-is("Edit")',
        label: 'Edit resource type',
        max: 1,
      },
    ],
  },
  // The first version of this entry carried neither `fixture` nor `expectText`
  // and a comment saying general and platoons "render the same panel today".
  // They did, and not for the reason given: the fixture serves
  // `platoons_enabled: false`, so the page filtered Platoons out of its section
  // list and fell back to General. Both passes measured the General body twice
  // and reported one of them under this URL — tap 0, AA 0, and about the wrong
  // page. `PlatoonRosterPanel` could have carried any amount of debt.
  {
    path: '/scheduling/admin/settings/platoons',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    fixture: { platoonsEnabled: true },
    // The roster panel's own heading, not the section head's title: it proves
    // the body rendered, which is the thing that was not happening.
    expectText: 'Platoon Roster',
  },
  {
    path: '/scheduling/admin/settings/eligibility',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Save Eligibility Settings',
  },
  {
    path: '/scheduling/admin/settings/notifications',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    // A control that renders once the organization settings have loaded,
    // not the panel heading, which renders before they have.
    expectText: 'Enable decline/drop notifications',
  },
  {
    path: '/scheduling/admin/settings/outside-apparatus',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Add a department',
  },
  // Seven subsections behind an in-page tab strip, all seven now driven and
  // measured. Six of them had never been looked at, and the debt they held was
  // 143 controls under 44px: 99 in Feedback Defaults, 38 in Apparatus Skills, 6
  // in Form Sections, 9 in Rating Scale, 0 in Post-Shift Validation and Review
  // Workflow. Almost all of the 99 were the three or four 12x12 icon buttons a
  // tag chip carries; the rest were apparatus-type chips at 32px, checkbox rows
  // at 40px, an "Add level" link at 16px and four Saves at 34-36px.
  //
  // An earlier hand count put those at 38/6/6/9/9 and it was wrong for the same
  // reason the strip needed a mechanism: clicks aimed at a coordinate on a
  // smooth-scrolling strip land on the neighbouring tab, so the count was taken
  // against the wrong screens. `unchangedStates` in the presentation pass exists
  // because of that, and fails a driven state that renders content already
  // measured.
  {
    path: '/scheduling/admin/settings/shift-reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: SCHEDULING_ADMIN,
    expectText: 'Turn shift reports on or off, and choose what they include.',
    // The strip, scoped by its own label. The panel's <nav> and SettingsLayout's
    // are both `data-mobile-scroll-region`, and the outer one navigates.
    states: [
      {
        selector: '[aria-label="Shift report settings sections"] button',
        label: 'subsection',
        // The panel opens on "What's turned on", so the first tab in this strip
        // renders exactly what arrival rendered. Measured, not assumed: both
        // come out at tap 0/22 and 1291 characters.
        mayRepeatArrival: true,
      },
    ],
  },
  // Two remain unlisted, each measured rather than assumed:
  //
  // /communications/email-templates is two-thirds done: its four list filters
  // are 44px now and its breadcrumb no longer overflows 320px, both fixed here.
  // What is left is a heading-order jump — the shell's <h1>, then <h3> group
  // headers with an <h4> beneath them — which is a heading hierarchy to
  // re-level across the page and its list, not a control to resize. The six
  // sections above had the near side of the same defect (h1 straight to a card's
  // <h3>) and it was fixed the way every other settings screen does it, with a
  // SettingsPanelHead <h2> opening the panel; email-templates needs more than
  // that, because its <h4>s have to move too.
  //
  // The events and department-setup panels are a different problem entirely:
  // they render inside a hub route rather than at a path of their own, so there
  // is no address for this pass to visit and no amount of debt paid down
  // changes that. Covering them means giving them routes or measuring them
  // another way.
  // Held off by toggle-track and on the pass now that it is 44px: both of its
  // sub-44px controls were switches, and both its unnamed selects are named.
  { path: '/elections/settings', maxSmallTargets: 0, maxTinyText: 0, permissions: ['elections.manage'] },
  { path: '/elections/attendance', maxSmallTargets: 0, maxTinyText: 0, permissions: ['elections.manage'] },
  { path: '/elections/past-meetings', maxSmallTargets: 0, maxTinyText: 0, permissions: ['meetings.manage'] },
  { path: '/account', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/testing', maxSmallTargets: 0, maxTinyText: 0 },

  //: The nine modules that had no route here at all.
  //:
  //: Every one of their 56 routes sat in the inventory as `exempt` under the
  //: same generated sentence — "covered by its representative module route" —
  //: naming a representative route that did not exist, because none of these
  //: modules had one. So the manifest reported full coverage for a fifth of
  //: the application that had never been measured at a phone width.
  //:
  //: What that concealed, on first measurement: /medical-supplies died through
  //: the ErrorBoundary, and the other eight carried 39 controls under 44px and
  //: 7 elements running off the side of the screen between them.
  { path: '/finance', maxSmallTargets: 0, maxTinyText: 0, permissions: ['finance.view'] },
  // Exempt until the fixtures above gave it data: the catch-all's `{}` threw in
  // the summary tiles, so a visit would have measured the ErrorBoundary. The
  // manage grant draws the schedule controls and the row actions as well.
  {
    path: '/finance/dues',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Collection Rate',
  },
  //: The rest of Finance. Each sat in the inventory as exempt under the
  //: generated "covered by its representative module route" sentence, and none
  //: could have been measured: the catch-all's `{}` drew every list as empty,
  //: and took budget amendments and reports down through the ErrorBoundary.
  //: The fixtures in helpers.ts give each a populated body, and `expectText` is
  //: a string only that populated body draws. The manage grant is on every one
  //: so the officer controls are measured too; the two that need more come last.
  //: Written out rather than mapped from a list: mobile-route-integrity.spec.ts
  //: finds each path in this file as an object literal's first key, so it
  //: would not see a mapped one.
  {
    path: '/finance/budgets',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Apparatus Maintenance',
  },
  {
    path: '/finance/my-budgets',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Apparatus Maintenance',
  },
  {
    path: '/finance/budget-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'No request yet',
  },
  {
    path: '/finance/budget-requests/review',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Apparatus Maintenance',
  },
  {
    path: '/finance/budget-amendments',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Grant award for turnout gear replacement',
  },
  {
    path: '/finance/purchase-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'PR-2026-0012',
  },
  {
    path: '/finance/expenses',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'ER-2026-0031',
  },
  {
    path: '/finance/check-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'CR-2026-0008',
  },
  {
    path: '/finance/reimbursement-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'EMT-Basic spring course',
  },
  {
    path: '/finance/purchase-requests/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.request'],
    expectText: 'New Purchase Request',
  },
  {
    path: '/finance/expenses/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.request'],
    expectText: 'New Expense Report',
  },
  {
    path: '/finance/check-requests/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.request'],
    expectText: 'New Check Request',
  },
  {
    path: '/finance/reimbursement-requests/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.request'],
    expectText: 'New Reimbursement Request',
  },
  {
    path: '/finance/my-dues',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: '2026 Annual Membership Dues',
  },
  {
    path: '/finance/reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Apparatus Maintenance',
  },
  {
    path: '/finance/screening-invoices',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Billed $150.00 more than the visits marked',
  },
  {
    path: '/finance/settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'FY 2026',
  },
  {
    path: '/finance/settings/quickbooks',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    // The page's own section heading: "QuickBooks Export" is also the name of
    // this page in the menu, which is on screen while the page is still loading.
    expectText: 'Budget categories',
  },
  {
    path: '/finance/settings/reimbursement-types',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage'],
    expectText: 'Tuition and books for an EMT-Basic course',
  },
  {
    path: '/finance/approvals',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage', 'finance.approve'],
    expectText: 'Replacement SCBA cylinders (6)',
  },
  {
    path: '/finance/settings/approval-chains',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['finance.view', 'finance.manage', 'finance.configure_approvals'],
    expectText: 'Purchases over $1,000',
  },
  { path: '/grants', maxSmallTargets: 0, maxTinyText: 0, permissions: ['fundraising.view'] },
  //: The rest of Grants & Fundraising, on the same footing as Finance above:
  //: exempt under the generated sentence, drawn empty by the catch-all, and
  //: Zeffy and Reports taken down through the ErrorBoundary. The fixtures in
  //: helpers.ts give each a populated body, and `expectText` is a string only
  //: that body draws; the manage grant measures the officer controls too.
  {
    path: '/grants/opportunities',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Assistance to Firefighters Grant (AFG)',
  },
  {
    path: '/grants/applications',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'State Volunteer Fire Assistance',
  },
  {
    path: '/grants/campaigns',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Thermal Imaging Camera Drive',
  },
  {
    path: '/grants/donors',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Harrington Family Foundation',
  },
  {
    path: '/grants/donations',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Oakville Hardware & Supply',
  },
  {
    path: '/grants/opportunities/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Add Grant Opportunity',
  },
  {
    path: '/grants/applications/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'New Grant Application',
  },
  {
    path: '/grants/donations/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Record Donation',
  },
  {
    path: '/grants/pledges',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Thermal Imaging Camera Drive',
  },
  {
    path: '/grants/events',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Pancake Breakfast',
  },
  {
    path: '/grants/zeffy',
    maxSmallTargets: 0,
    maxTinyText: 0,
    // finance.manage draws the Confirm member button on the held dues
    // payment (ADV2-11), so it is measured with the rest.
    permissions: ['fundraising.view', 'fundraising.manage', 'finance.manage'],
    expectText: 'D. Alvarez',
  },
  {
    path: '/grants/reports',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['fundraising.view', 'fundraising.manage'],
    expectText: 'Total Applications',
  },
  { path: '/reports', maxSmallTargets: 0, maxTinyText: 0, permissions: ['reports.view'] },
  { path: '/reports/saved', maxSmallTargets: 0, maxTinyText: 0, permissions: ['reports.view', 'reports.manage'] },
  {
    path: '/reports/evaluations',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['evaluations.configure', 'evaluations.manage'],
  },
  {
    path: '/reports/evaluations/conduct',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['evaluations.conduct', 'evaluations.manage'],
  },
  { path: '/reports/evaluations/mine', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/medical-screening', maxSmallTargets: 0, maxTinyText: 0, permissions: ['medical_screening.view'] },
  {
    path: '/medical-screening/first-annuals',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['medical_screening.approve_gap'],
    expectText: 'Alex Morgan',
  },
  { path: '/medical-screening/info', maxSmallTargets: 0, maxTinyText: 0 },
  // The link shortener: the list with a live and a switched-off link, and one
  // link's clicks. Each `expectText` is drawn only by its populated fixture.
  { path: '/links', maxSmallTargets: 0, maxTinyText: 0, permissions: ['links.manage'], expectText: 'Open house flyer' },
  {
    path: '/links/e2e-link-1',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['links.manage'],
    expectText: 'Clicks per day',
  },
  { path: '/history', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/history/media', maxSmallTargets: 0, maxTinyText: 0 },
  { path: '/history/documents', maxSmallTargets: 0, maxTinyText: 0 },
  // The rest of the archive's list and form screens. `history.manage` is what
  // the forms, the importer and the settings screen are gated on; each
  // `expectText` is drawn only by its populated fixture (helpers.ts) or its form.
  { path: '/history/people', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Robert Doyle' },
  {
    path: '/history/people/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'Add to the archive',
  },
  {
    path: '/history/import',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'roster-1976-2000.csv',
  },
  {
    path: '/history/media/upload',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'People in every file',
  },
  {
    path: '/history/documents/upload',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'Transcription',
  },
  { path: '/history/albums', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Centennial Parade, 1923' },
  { path: '/history/timeline', maxSmallTargets: 0, maxTinyText: 0, expectText: 'The Mill Street fire' },
  { path: '/history/events', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Centennial parade' },
  {
    path: '/history/events/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'What happened',
  },
  { path: '/history/articles', maxSmallTargets: 0, maxTinyText: 0, expectText: 'A century on Elm Street' },
  {
    path: '/history/articles/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'Add a reference',
  },
  { path: '/history/apparatus', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Hand-drawn hose reel' },
  {
    path: '/history/apparatus/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'Unit numbers',
  },
  { path: '/history/stations', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Hose House No. 2' },
  {
    path: '/history/stations/new',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: 'Names over time',
  },
  {
    path: '/history/honor-roll',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Lost when the roof of the Grange Hall collapsed during an interior attack.',
  },
  {
    path: '/history/settings',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['history.manage'],
    expectText: '3 records · retired',
  },
  { path: '/medical-supplies', maxSmallTargets: 0, maxTinyText: 0, permissions: ['inventory.view_medical'] },
  {
    path: '/medical-supplies/categories',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['inventory.view_medical', 'inventory.manage'],
    fixture: { medicalCategories: true },
    expectText: 'Airway management',
  },
  {
    path: '/admin/stations',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['system.manage_stations'],
    expectText: "Quartermaster's office",
  },
  { path: '/ip-security', maxSmallTargets: 0, maxTinyText: 0, permissions: ['security.manage'] },
  {
    path: '/ip-security/my-requests',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: '203.0.113.48',
  },
  { path: '/integrations', maxSmallTargets: 0, maxTinyText: 0, permissions: ['integrations.manage'] },
  {
    path: '/claude/connections',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Claude on the station tablet',
  },
  {
    path: '/integrations/historical-import',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['integrations.historical_import'],
    expectText: 'Historical Data Import',
  },
  {
    path: '/integrations/mysql-database',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['integrations.historical_import'],
    expectText: 'Prepare the other server',
  },
  { path: '/admin/public-portal', maxSmallTargets: 0, maxTinyText: 0, permissions: ['settings.manage'] },
  {
    path: '/admin/public-website',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage'],
    expectText: 'Public Website',
  },
  {
    path: '/admin/public-website?tab=look',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage'],
    expectText: 'Your apparatus colors',
  },
  {
    path: '/admin/public-website?tab=pages&page=support',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage'],
    expectText: 'Fundraising goals',
  },
  {
    path: '/admin/public-website/news',
    maxSmallTargets: 0,
    maxTinyText: 0,
    permissions: ['settings.manage'],
    expectText: 'Website News',
  },
  //: The onboarding wizard is 22 routes and none was measured. It is also the
  //: one flow reached before any session exists — a chief standing in the
  //: apparatus bay with a phone, setting the department up — so it is the last
  //: place a 36px control or a stepper running off the screen should survive.
  //: Step 1 is the representative: the remaining steps render the same shell,
  //: the same progress strip and the same form utilities.
  //:
  //: "Render the same shell" is an assumption, and it was wrong once: the
  //: per-module configuration step (since removed) built its own root, so it
  //: had no `#main-content` and the skip link pointed at nothing. Reaching a
  //: step here is not the fix — one redirects to step 1 unless the onboarding
  //: store is seeded, so the pass would measure step 1 twice and report it as
  //: coverage. `skipLinkTarget.test.ts` checks the assumption directly instead,
  //: on every page that owns its shell.
  { path: '/onboarding/start', maxSmallTargets: 0, maxTinyText: 0 },
  // The pages a member reaches before signing in, from an email link or the
  // sign-in screen, and as often as not on a phone. Each renders the same
  // whether or not a session exists, so the pass's sign-in does not change
  // what is measured.
  { path: '/forgot-password', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Send Reset Link' },
  // The token rides in the fragment, as the reset email sends it.
  { path: '/reset-password#token=e2e-reset-token', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Set New Password' },
  // These passes are signed in, so setup asks before it signs them out. The
  // code screens a signed-out station shows are in shared-stations.spec.ts.
  {
    path: '/station',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Somebody is signed in here',
  },
  { path: '/station-sign-in', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Where you are signed in' },
  { path: '/privacy', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Privacy Policy' },
  { path: '/terms', maxSmallTargets: 0, maxTinyText: 0, expectText: 'Terms of Service' },
  {
    path: '/public/minutes',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Regular Business Meeting — November 2026',
  },
  // The token rides in the fragment, as the ballot email sends it.
  {
    path: '/ballot#token=e2e-ballot-token',
    maxSmallTargets: 0,
    maxTinyText: 0,
    expectText: 'Admit Alexandra Montgomery-Fitzgerald to full membership',
  },
];

// Useful when diagnosing one newly exposed permission-gated body locally;
// omitted in CI and normal runs, where the complete list always executes. Both
// passes read this one, so a local filter narrows them together.
const routeFilter = process.env.MOBILE_ROUTE_FILTER;
export const ROUTES = routeFilter ? ALL_ROUTES.filter(({ path }) => path.includes(routeFilter)) : ALL_ROUTES;

/**
 * One of `parts` contiguous slices of ROUTES, which between them hold every
 * route exactly once.
 *
 * The three route-walking sweeps (accessibility, dialogs, presentation) each
 * declare one test per slice. A sweep written as a single test cannot be
 * divided by a shard or a worker count, and by 2026-11-19 the accessibility
 * one had become a 55-72 minute CI job. The part counts are chosen so every
 * sweep test takes about the same time, roughly ten minutes: `--shard`
 * balances on the number of tests, so equal tests are what make its split an
 * even one. See the `frontend-e2e` matrix in ci.yml.
 */
export const routesInPart = (part: number, parts: number): RouteCheck[] =>
  ROUTES.filter((_, index) => Math.floor((index * parts) / ROUTES.length) === part);

/** iPhone 14/15 class — the narrow end of what members actually carry. */
export const PHONE = { width: 390, height: 844 };

/** Apple's HIG and WCAG 2.5.5 both land here; the codebase already uses it. */
export const MIN_TAP = 44;
export const MIN_FONT_PX = 12;

/**
 * WCAG 2.1 SC 1.4.10 Reflow names 320 CSS px as the width content must reflow
 * to without a second scroll direction — it is what 400% zoom on a 1280px
 * desktop comes to, and it is also a real device: an iPhone SE in portrait is
 * 375px, and 320px is the narrowest phone still in service. Measuring only at
 * PHONE (390px) leaves the criterion untested at the width it actually names.
 */
export const NARROW = { width: 320, height: 640 };
