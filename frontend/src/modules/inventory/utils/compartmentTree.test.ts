import { describe, it, expect } from 'vitest';
import { flattenCompartmentTree, insertRootAt } from './compartmentTree';
import type { CheckTemplateCompartment } from '../types/equipmentCheck';

function comp(over: Partial<CheckTemplateCompartment> & { id: string; name: string }): CheckTemplateCompartment {
  return {
    templateId: 'tmpl',
    sortOrder: 0,
    items: [],
    ...over,
  };
}

function item(id: string, name: string) {
  return {
    id,
    compartmentId: 'x',
    name,
    sortOrder: 0,
    checkType: 'function' as const,
    isRequired: false,
    hasExpiration: false,
    expirationWarningDays: 30,
  };
}

describe('flattenCompartmentTree', () => {
  it('keeps top-level compartments as separate cards', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Cab', sortOrder: 0, items: [item('i1', 'Radio')] }),
      comp({ id: 'b', name: 'Rear', sortOrder: 1, items: [item('i2', 'Hose')] }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['Cab', 'Rear']);
  });

  it('merges a child compartment under its parent with a sub-header', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Cabinet', items: [item('i1', 'Gloves')] }),
      comp({
        id: 'b',
        name: 'Trauma Bag',
        containerType: 'bag',
        parentCompartmentId: 'a',
        items: [item('i2', 'Tourniquet')],
      }),
    ]);
    expect(compartments).toHaveLength(1);
    const names = compartments[0]?.items.map((i) => i.name);
    // Parent item, then a synthetic bag sub-header, then the child's item.
    expect(names).toEqual(['Gloves', '› Bag: Trauma Bag', 'Tourniquet']);
  });

  it('recurses to any depth — a pack inside a bag inside a compartment', () => {
    const { compartments, storagePathByItemId } = flattenCompartmentTree([
      comp({ id: 'c', name: 'Compartment', items: [item('i1', 'Flashlight')] }),
      comp({
        id: 'bag',
        name: 'Airway Bag',
        containerType: 'bag',
        parentCompartmentId: 'c',
        items: [item('i2', 'BVM')],
      }),
      comp({
        id: 'pack',
        name: 'IV Pack',
        containerType: 'pack',
        parentCompartmentId: 'bag',
        items: [item('i3', 'IV Catheter')],
      }),
    ]);
    expect(compartments).toHaveLength(1);
    const names = compartments[0]?.items.map((i) => i.name);
    // The grandchild's item must NOT be dropped (the bug this fixes).
    expect(names).toContain('IV Catheter');
    expect(names).toEqual(['Flashlight', '› Bag: Airway Bag', 'BVM', '› › Pack: IV Pack', 'IV Catheter']);
    // Storage path reflects the full location for reports.
    expect(storagePathByItemId.get('i3')).toBe('Compartment › Airway Bag › IV Pack');
    expect(storagePathByItemId.get('i1')).toBe('Compartment');
  });

  it('orders siblings by sortOrder', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'p', name: 'Parent', items: [] }),
      comp({
        id: 'second',
        name: 'Second',
        parentCompartmentId: 'p',
        sortOrder: 2,
        items: [],
      }),
      comp({
        id: 'first',
        name: 'First',
        parentCompartmentId: 'p',
        sortOrder: 1,
        items: [],
      }),
    ]);
    const headers = compartments[0]?.items.filter((i) => i.checkType === 'header').map((i) => i.name);
    expect(headers).toEqual(['› First', '› Second']);
  });

  it('gives a sealed child its own card instead of merging it into the parent', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Airway Cabinet', items: [item('i1', 'Suction')] }),
      comp({
        id: 'bag',
        name: 'Trauma Bag',
        parentCompartmentId: 'a',
        isSealed: true,
        items: [item('i2', 'Gauze')],
      }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['Airway Cabinet', 'Airway Cabinet › Trauma Bag']);
    // The seal's own items belong to its card, not the parent's list.
    expect(compartments[0]?.items.map((i) => i.id)).toEqual(['i1']);
    expect(compartments[1]?.items.map((i) => i.id)).toEqual(['i2']);
    expect(compartments[1]?.isSealed).toBe(true);
  });

  it('keeps a sealed bag\u2019s own descendants inside its card', () => {
    const { compartments, storagePathByItemId } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Cabinet', items: [] }),
      comp({ id: 'bag', name: 'Bag', parentCompartmentId: 'a', isSealed: true, items: [item('i1', 'Gauze')] }),
      comp({ id: 'pack', name: 'Pack', parentCompartmentId: 'bag', items: [item('i2', 'Splint')] }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['Cabinet', 'Cabinet \u203a Bag']);
    expect(compartments[1]?.items.map((i) => i.id)).toEqual(['i1', 'subheader-pack', 'i2']);
    // The submitted record still says exactly where the item lives.
    expect(storagePathByItemId.get('i2')).toBe('Cabinet \u203a Bag \u203a Pack');
  });

  it('leaves an unsealed sibling of a sealed bag merged into the parent', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Cabinet', items: [] }),
      comp({ id: 'bag', name: 'Bag', parentCompartmentId: 'a', isSealed: true, sortOrder: 0, items: [] }),
      comp({ id: 'tray', name: 'Tray', parentCompartmentId: 'a', sortOrder: 1, items: [item('i3', 'Tape')] }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['Cabinet', 'Cabinet \u203a Bag']);
    expect(compartments[0]?.items.map((i) => i.id)).toEqual(['subheader-tray', 'i3']);
  });

  // An outer seal found broken says nothing about an inner one still intact.
  // Merged into its parent, that inner seal would have no card to be recorded
  // on and the crew would lose the shortcut it is entitled to.
  it('gives a sealed pouch inside a sealed bag its own card too', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'Cabinet', items: [] }),
      comp({ id: 'bag', name: 'Bag', parentCompartmentId: 'a', isSealed: true, items: [item('i1', 'Gauze')] }),
      comp({
        id: 'pouch',
        name: 'Pouch',
        parentCompartmentId: 'bag',
        isSealed: true,
        items: [item('i2', 'Morphine')],
      }),
    ]);

    const names = compartments.map((c) => c.name);
    expect(names).toContain('Cabinet \u203a Bag');
    expect(names).toContain('Cabinet \u203a Bag \u203a Pouch');
    const bag = compartments.find((c) => c.name === 'Cabinet \u203a Bag');
    const pouch = compartments.find((c) => c.name === 'Cabinet \u203a Bag \u203a Pouch');
    // The pouch's contents belong to the pouch, not to the bag around it.
    expect(pouch?.items.map((i) => i.id)).toEqual(['i2']);
    expect(bag?.items.map((i) => i.id)).toEqual(['i1']);
    expect(pouch?.isSealed).toBe(true);
  });

  it('keeps every item when locations are each other’s parent, and does not hang', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'a', name: 'A', parentCompartmentId: 'b', items: [item('i1', 'Radio')] }),
      comp({ id: 'b', name: 'B', parentCompartmentId: 'a', items: [item('i2', 'Hose')] }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['A']);
    expect(compartments[0]?.items.map((i) => i.id)).toEqual(['i1', 'subheader-b', 'i2']);
  });

  it('gives a location whose parent is missing a card of its own, with what is inside it', () => {
    const { compartments } = flattenCompartmentTree([
      comp({ id: 'cab', name: 'Cab', items: [item('i1', 'Radio')] }),
      comp({ id: 'bag', name: 'Bag', parentCompartmentId: 'gone', items: [item('i2', 'Mask')] }),
      comp({ id: 'pouch', name: 'Pouch', parentCompartmentId: 'bag', items: [item('i3', 'Airway')] }),
    ]);
    expect(compartments.map((c) => c.name)).toEqual(['Cab', 'Bag']);
    expect(compartments[1]?.items.map((i) => i.id)).toEqual(['i2', 'subheader-pouch', 'i3']);
  });
});

describe('insertRootAt', () => {
  const node = (id: string, parentCompartmentId = '') => ({ id, parentCompartmentId });

  it('puts the new row before the top-level row at that position', () => {
    const next = insertRootAt([node('cab'), node('rear')], node('loose'), 1);
    expect(next.map((n) => n.id)).toEqual(['cab', 'loose', 'rear']);
  });

  it('never lands between a location and what is nested inside it', () => {
    const next = insertRootAt([node('bag'), node('pocket', 'bag'), node('rear')], node('loose'), 1);
    expect(next.map((n) => n.id)).toEqual(['bag', 'pocket', 'loose', 'rear']);
  });

  it('appends past the last row, and goes first at zero', () => {
    expect(insertRootAt([node('cab')], node('loose'), 5).map((n) => n.id)).toEqual(['cab', 'loose']);
    expect(insertRootAt([node('cab')], node('loose'), 0).map((n) => n.id)).toEqual(['loose', 'cab']);
  });
});
