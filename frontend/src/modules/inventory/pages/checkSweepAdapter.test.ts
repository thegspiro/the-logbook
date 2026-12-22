import { describe, expect, it } from 'vitest';

import { toLapStops } from './checkSweepAdapter';
import { contentsAreSealed, sealBlockers, shownQuantity, stillAsked, stopItems } from './checkLapModel';

import type { CheckTemplateCompartment, CheckTemplateItem } from '@/modules/inventory/types/equipmentCheck';

const item = (over: Partial<CheckTemplateItem> & { id: string }): CheckTemplateItem => ({
  compartmentId: 'c',
  name: over.id,
  sortOrder: 0,
  checkType: 'count',
  isRequired: true,
  hasExpiration: false,
  expirationWarningDays: 30,
  ...over,
});

const comp = (over: Partial<CheckTemplateCompartment> & { id: string }): CheckTemplateCompartment => ({
  templateId: 't',
  name: over.id,
  sortOrder: 0,
  items: [],
  ...over,
});

describe('toLapStops — structure', () => {
  it('walks the compartments in sort order, not payload order', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'b', sortOrder: 2 }), comp({ id: 'a', sortOrder: 1 })],
    });
    expect(stops.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('puts a pocket inside its bag rather than beside it', () => {
    // The accordion on main renders every compartment as a sibling, so a
    // pocket shows up next to the bag it is physically inside. This is the
    // deliberate change.
    const stops = toLapStops({
      compartments: [
        comp({ id: 'bag', sortOrder: 1 }),
        comp({ id: 'front', sortOrder: 1, parentCompartmentId: 'bag' }),
        comp({ id: 'main', sortOrder: 2, parentCompartmentId: 'bag' }),
      ],
    });
    expect(stops.map((s) => s.id)).toEqual(['bag']);
    expect(stops[0]?.children?.map((c) => c.id)).toEqual(['front', 'main']);
  });

  it('nests as deep as the template goes', () => {
    const stops = toLapStops({
      compartments: [
        comp({ id: 'bag' }),
        comp({ id: 'main', parentCompartmentId: 'bag' }),
        comp({ id: 'sleeve', parentCompartmentId: 'main' }),
      ],
    });
    expect(stops[0]?.children?.[0]?.children?.[0]?.id).toBe('sleeve');
  });

  it('drops a section divider, which is layout rather than a place', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'ems-section', isHeader: true }), comp({ id: 'cabinet' })],
    });
    expect(stops.map((s) => s.id)).toEqual(['cabinet']);
  });

  it('keeps a divider that somehow carries items, rather than losing them', () => {
    // Dropping a crew's items to honour a layout flag is the wrong trade.
    const stops = toLapStops({
      compartments: [comp({ id: 'odd', isHeader: true, items: [item({ id: 'gauze' })] })],
    });
    expect(stops.map((s) => s.id)).toEqual(['odd']);
  });

  it('keeps a compartment whose parent does not exist', () => {
    // A template edited across deploys is exactly where a dangling id turns
    // up, and an orphan is still a place on the truck.
    const stops = toLapStops({ compartments: [comp({ id: 'orphan', parentCompartmentId: 'deleted' })] });
    expect(stops.map((s) => s.id)).toEqual(['orphan']);
  });

  it('does not hang on a cycle, and loses nothing to one', () => {
    const stops = toLapStops({
      compartments: [
        comp({ id: 'a', parentCompartmentId: 'b' }),
        comp({ id: 'b', parentCompartmentId: 'a' }),
        comp({ id: 'c', parentCompartmentId: 'c' }),
      ],
    });
    expect(stops.map((s) => s.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('toLapStops — items placed on the checklist', () => {
  it('names the stop for the walk, and skips an emptied group', () => {
    const stops = toLapStops({
      compartments: [
        comp({ id: 'loose', name: '', isInline: true, items: [item({ id: 'radios', checkType: 'function' })] }),
        comp({ id: 'empty', name: '', isInline: true, sortOrder: 2 }),
      ],
    });
    expect(stops.map((s) => [s.id, s.name])).toEqual([['loose', 'On the checklist']]);
  });

  it('marks an unlinked Date line as taking a replacement date, and a linked one not', () => {
    const stops = toLapStops({
      compartments: [
        comp({
          id: 'c',
          items: [
            item({ id: 'pads', checkType: 'expiry' }),
            item({ id: 'epi', checkType: 'expiry', inventoryItemId: 'inv-1' }),
          ],
        }),
      ],
    });
    expect(stops[0]?.items.map((i) => i.takesReplacementDate)).toEqual([true, undefined]);
  });
});

describe('toLapStops — items', () => {
  it('takes par as the larger column where a template carries both', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'gauze', requiredQuantity: 10, expectedQuantity: 4 })] })],
    });
    expect(stops[0]?.items[0]?.expectedQuantity).toBe(10);
  });

  it('takes par from expectedQuantity above Min to Pass, and the floor from Min to Pass', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'gauze', requiredQuantity: 6, expectedQuantity: 10 })] })],
    });
    expect(stops[0]?.items[0]?.expectedQuantity).toBe(10);
    expect(stops[0]?.items[0]?.passFloor).toBe(6);
  });

  it('takes the floor from Critical Min when Min to Pass is blank', () => {
    const stops = toLapStops({
      compartments: [
        comp({ id: 'c', items: [item({ id: 'masks', expectedQuantity: 6, criticalMinimumQuantity: 2 })] }),
      ],
    });
    expect(stops[0]?.items[0]?.passFloor).toBe(2);
  });

  // EC2-23: a required item that is missing is a failure, and a crew says so
  // with a count of zero. A line set up to hold none has nothing to miss.
  it.each([
    [{ expectedQuantity: 4 }, 1],
    [{}, 1],
    [{ expectedQuantity: 0 }, undefined],
    [{ requiredQuantity: 0 }, 0],
  ])('fails a required count of zero when no minimum is set: %o', (over, floor) => {
    const stops = toLapStops({ compartments: [comp({ id: 'c', items: [item({ id: 'gauze', ...over })] })] });
    expect(stops[0]?.items[0]?.passFloor).toBe(floor);
  });

  it('carries no floor for an optional par-only count, and the unit it is counted in', () => {
    const stops = toLapStops({
      compartments: [
        comp({
          id: 'c',
          items: [item({ id: 'tape', isRequired: false, expectedQuantity: 4, unitOfMeasure: 'rolls' })],
        }),
      ],
    });
    expect(stops[0]?.items[0]?.passFloor).toBeUndefined();
    expect(stops[0]?.items[0]?.countUnit).toBe('rolls');
  });

  it('carries the last recorded count forward', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'gauze', requiredQuantity: 10 })] })],
      lastResults: { gauze: { status: 'pass', quantity_found: 12 } },
    });
    expect(shownQuantity(stops[0]?.items[0] as never)).toBe(12);
  });

  it('lets the running on-truck count outrank the last check', () => {
    // It carries everything used since: a crew that pulled two at 03:00 opens
    // at 2, not at the 4 the last check recorded.
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'gauze', requiredQuantity: 10, quantityOnTruck: 2 })] })],
      lastResults: { gauze: { status: 'pass', quantity_found: 4 } },
    });
    expect(stops[0]?.items[0]?.carriedQuantity).toBe(2);
  });

  it('carries a gauge reading, but never as a count', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'o2', checkType: 'level' })] })],
      lastResults: { o2: { status: 'pass', level_reading: 1800 } },
    });
    expect(stops[0]?.items[0]?.lastLevelReading).toBe(1800);
    expect(stops[0]?.items[0]?.carriedQuantity).toBeUndefined();
  });

  it('reads the soonest date aboard, not the position column', () => {
    // A position holding three boxes holds three dates, and the truck is
    // exposed by its oldest — reading the column reports whichever lot was
    // restocked last.
    const stops = toLapStops({
      compartments: [
        comp({
          id: 'c',
          items: [
            item({
              id: 'epi',
              checkType: 'expiry',
              hasExpiration: true,
              expirationDate: '2030-01-01',
              lotsAboard: [
                { id: 'l1', quantity: 1, isExpired: false, expirationDate: '2027-04-01' },
                { id: 'l2', quantity: 1, isExpired: false, expirationDate: '2026-11-01' },
              ],
            }),
          ],
        }),
      ],
    });
    expect(stops[0]?.items[0]?.expirationDate).toBe('2026-11-01');
  });

  it('ignores a date column the item does not claim to have', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'x', hasExpiration: false, expirationDate: '2026-09-09' })] })],
    });
    expect(stops[0]?.items[0]?.expirationDate).toBeUndefined();
  });

  it('carries the catalog link, so a screen can offer the replacement', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'epi', inventoryItemId: 'inv-1' })] })],
    });
    expect(stops[0]?.items[0]?.inventoryItemId).toBe('inv-1');
  });

  it('normalizes a legacy check type on the way through', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'c', items: [item({ id: 'siren', checkType: 'pass_fail' as never })] })],
    });
    expect(stops[0]?.items[0]?.checkType).toBe('function');
  });
});

describe('toLapStops — seals', () => {
  const bag = (over: Partial<CheckTemplateCompartment> = {}) =>
    comp({ id: 'bag', isSealed: true, items: [item({ id: 'morphine', requiredQuantity: 2 })], ...over });

  it('shows the tag on record before anybody has read it, without claiming it was read', () => {
    const stops = toLapStops({
      compartments: [bag()],
      lastSeals: { bag: { sealNumber: 'M2-40871', intact: true } },
    });
    expect(stops[0]?.seal?.tagNumber).toBe('M2-40871');
    expect(stops[0]?.seal?.status).toBeUndefined();
    expect(contentsAreSealed(stops[0] as never)).toBe(false);
  });

  it('records the crew confirming a matching tag', () => {
    const stops = toLapStops({
      compartments: [bag()],
      seals: { bag: { sealNumber: 'M2-40871', intact: true, confirmed: true, cleared: true } },
    });
    expect(stops[0]?.seal?.status).toBe('intact');
    expect(contentsAreSealed(stops[0] as never)).toBe(true);
  });

  it('keeps an intact-but-unrecognised tag out of the broken pile, and still counts', () => {
    // The tag is physically fine, so calling it broken puts a false record on
    // the check — but an unrecognised number is evidence the bag was opened,
    // so it clears nothing either.
    const stops = toLapStops({
      compartments: [bag()],
      seals: { bag: { sealNumber: 'X-999', intact: true, confirmed: true, cleared: false } },
    });
    expect(stops[0]?.seal?.status).toBe('intact');
    expect(stops[0]?.seal?.cleared).toBe(false);
    expect(contentsAreSealed(stops[0] as never)).toBe(false);
  });

  it('still asks for a line the tag had no count to stand behind, in a pocket too', () => {
    const [stop] = toLapStops({
      compartments: [
        bag({ items: [item({ id: 'morphine' }), item({ id: 'light' })] }),
        comp({ id: 'pocket', parentCompartmentId: 'bag', items: [item({ id: 'gauze' }), item({ id: 'tape' })] }),
      ],
      seals: {
        bag: {
          sealNumber: 'M2-40871',
          intact: true,
          confirmed: true,
          cleared: true,
          clearedItemIds: ['morphine', 'gauze'],
        },
      },
    });
    expect(stillAsked(stop as never).map((i) => i.id)).toEqual(['light', 'tape']);
  });

  it('records a broken seal', () => {
    const stops = toLapStops({
      compartments: [bag()],
      seals: { bag: { sealNumber: '', intact: false, confirmed: true, cleared: false } },
    });
    expect(stops[0]?.seal?.status).toBe('broken');
  });

  it('leaves an unsealed compartment with no seal at all', () => {
    const stops = toLapStops({ compartments: [comp({ id: 'cab' })] });
    expect(stops[0]?.isSealed).toBeUndefined();
    expect(stops[0]?.seal).toBeUndefined();
  });

  it('lets an expiring drug in a pocket override the bag it is sealed inside', () => {
    // End to end: the date has to survive the adapter for the seal rule to
    // see it, and the pocket has to be inside the bag for the rule to look.
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const stops = toLapStops({
      compartments: [
        bag(),
        comp({
          id: 'drug-pocket',
          parentCompartmentId: 'bag',
          items: [item({ id: 'epi', checkType: 'expiry', hasExpiration: true, expirationDate: soon })],
        }),
      ],
      seals: { bag: { sealNumber: 'M2-40871', intact: true, confirmed: true, cleared: true } },
    });
    expect(sealBlockers(stops[0] as never).map((i) => i.id)).toEqual(['epi']);
    expect(contentsAreSealed(stops[0] as never)).toBe(false);
    // And nothing was lost getting there.
    expect(stopItems(stops[0] as never).map((i) => i.id)).toEqual(['morphine', 'epi']);
  });
});

describe('toLapStops — items placed directly on the checklist', () => {
  it('becomes a stop with no heading, named only for the strip', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'loose', name: '', isInline: true, items: [item({ id: 'chocks' })] })],
    });
    expect(stops[0]).toMatchObject({ id: 'loose', isInline: true, name: 'On the checklist' });
  });

  it('skips an emptied group, which is not a place to stand', () => {
    const stops = toLapStops({
      compartments: [comp({ id: 'loose', name: '', isInline: true }), comp({ id: 'cab', sortOrder: 1 })],
    });
    expect(stops.map((s) => s.id)).toEqual(['cab']);
  });
});

describe('toLapStops — replacement dates', () => {
  it('lets the crew date a replacement only on a line nothing else tracks', () => {
    const [stop] = toLapStops({
      compartments: [
        comp({
          id: 'cab',
          items: [
            item({ id: 'pads', checkType: 'expiry' }),
            item({ id: 'epi', checkType: 'expiry', inventoryItemId: 'inv-1' }),
            item({ id: 'gauze', checkType: 'count' }),
          ],
        }),
      ],
    });
    const takes = Object.fromEntries((stop?.items ?? []).map((i) => [i.id, i.takesReplacementDate === true]));
    expect(takes).toEqual({ pads: true, epi: false, gauze: false });
  });
});
