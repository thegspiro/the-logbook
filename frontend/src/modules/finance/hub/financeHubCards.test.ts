/**
 * Finance Administration's cards match the routes they target.
 *
 * `checkPermission` is exact match plus module wildcard: `finance.manage`
 * implies neither `finance.approve` nor `finance.configure_approvals`. So a
 * card's gate must be a SUBSET of its route's — narrower only hides the card,
 * wider is a link to Access Denied from a control the app itself offered.
 */

import { describe, it, expect } from 'vitest';
import { barePath, routeGate, routeSources } from '../../../test/routeGates';
import { FINANCE_HUB_CARDS, FINANCE_HUB_SECTIONS } from './financeHubCards';

const sources = routeSources();

const resolved = FINANCE_HUB_CARDS.map((card) => ({
  card,
  bare: barePath(card.path),
  gate: routeGate(sources, barePath(card.path)),
  offered: card.anyPermission ?? (card.permission ? [card.permission] : []),
}));

describe('finance hub cards', () => {
  // Every check below is "gate A is no wider than gate B", which passes
  // trivially if the resolver returns nothing, so pin the inputs first.
  it('has cards to check, every one of them permission- and module-gated', () => {
    expect(FINANCE_HUB_CARDS.length).toBeGreaterThan(8);
    for (const { card, gate } of resolved) {
      expect(gate.permissions.length, `${card.id}'s route resolved no permission gate`).toBeGreaterThan(0);
      expect(gate.module, `${card.id}'s route resolved no module gate`).toBe('finance');
    }
  });

  it('gives every card a unique id', () => {
    const ids = FINANCE_HUB_CARDS.map((card) => card.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('files every card under a declared section', () => {
    for (const card of FINANCE_HUB_CARDS) {
      expect(FINANCE_HUB_SECTIONS, `${card.id} is in an unrendered section`).toContain(card.section);
    }
  });

  it.each(resolved.map((entry) => [entry.card.id, entry] as const))('%s targets a route that exists', (_id, entry) => {
    expect(entry.gate.exists, `no <Route> defines ${entry.bare}`).toBe(true);
  });

  it.each(resolved.map((entry) => [entry.card.id, entry] as const))(
    '%s carries a permission gate no wider than its route',
    (_id, { card, bare, gate, offered }) => {
      expect(offered.length, `${card.id} is offered with no gate of its own`).toBeGreaterThan(0);
      const notAccepted = offered.filter((permission) => !gate.permissions.includes(permission));
      expect(notAccepted, `${card.id} advertises grants ${bare} does not accept`).toEqual([]);
    }
  );

  it.each(resolved.map((entry) => [entry.card.id, entry] as const))(
    '%s repeats its route module gate',
    (_id, { card, gate }) => {
      expect(card.requiresModule).toBe(gate.module);
    }
  );

  // A treasurer without medical screening rights has no other link to it.
  it('offers Screening Invoices to the treasurer', () => {
    const invoices = FINANCE_HUB_CARDS.find((card) => card.id === 'screening-invoices');
    expect(invoices?.permission).toBe('finance.manage');
  });

  // Named rather than left to the subset check: the route also admits a
  // member's `finance.request`, and the hub is for the officer who decides.
  it('offers Approvals to approvers only', () => {
    const approvals = FINANCE_HUB_CARDS.find((card) => card.id === 'approvals');
    expect(approvals?.permission).toBe('finance.approve');
    expect(approvals?.anyPermission).toBeUndefined();
  });
});
