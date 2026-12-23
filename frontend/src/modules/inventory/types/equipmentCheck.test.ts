import { describe, it, expect } from 'vitest';
import {
  canRecordReplacementDate,
  checkItemStatusLabel,
  containerTypeLabel,
  normalizeCheckType,
  countedOnTruck,
  daysUntil,
  isPresetContainerType,
  submitterMaySwap,
  targetQuantity,
  isBelowCriticalMinimum,
  withLotAboard,
} from './equipmentCheck';
import type { CheckTemplateItem } from './equipmentCheck';

describe('containerTypeLabel', () => {
  it('maps known preset keys to their display label', () => {
    expect(containerTypeLabel('bag')).toBe('Bag');
    expect(containerTypeLabel('pack')).toBe('Pack');
    expect(containerTypeLabel('compartment')).toBe('Compartment');
  });

  it('returns a custom label verbatim', () => {
    expect(containerTypeLabel('Trauma Kit')).toBe('Trauma Kit');
  });

  it('falls back to Compartment when empty or missing', () => {
    expect(containerTypeLabel('')).toBe('Compartment');
    expect(containerTypeLabel(undefined)).toBe('Compartment');
    expect(containerTypeLabel(null)).toBe('Compartment');
  });
});

describe('isPresetContainerType', () => {
  it('is true for preset keys and empty (default) values', () => {
    expect(isPresetContainerType('bag')).toBe(true);
    expect(isPresetContainerType('')).toBe(true);
    expect(isPresetContainerType(undefined)).toBe(true);
  });

  it('is false for a custom label', () => {
    expect(isPresetContainerType('Trauma Kit')).toBe(false);
  });
});

describe('daysUntil', () => {
  // Moved here from CheckItemControls.test.tsx when the four controls were
  // deleted. The function outlived them: expiryUrgency, the sweep's expiry row
  // and the seal-blocker rule all count days with it.
  it('returns null for a missing or unparseable date', () => {
    expect(daysUntil(null, new Date())).toBeNull();
    expect(daysUntil('not-a-date', new Date())).toBeNull();
  });

  it('is zero on the day itself', () => {
    const today = new Date(2026, 7, 23);
    expect(daysUntil('2026-08-23', today)).toBe(0);
  });

  it('is negative once past', () => {
    const today = new Date(2026, 7, 23);
    expect(daysUntil('2026-08-20', today)).toBe(-3);
  });
});

describe('submitterMaySwap', () => {
  // The rule this mirrors lives in EquipmentCheckService.swap_item_lot. Each
  // case below is a branch of it, named by what the server does there.

  it('allows an expired position, which goes through the disposition path', () => {
    // That branch's ceiling is the expired units aboard, not a shortfall — so
    // replacing a drug that has gone out of date is always a submitter's to do.
    expect(submitterMaySwap(true, null, null)).toBe(true);
    expect(submitterMaySwap(true, 4, 4)).toBe(true);
  });

  it('refuses a position with no counted target', () => {
    // `_target_quantity` is null, so the no-disposition ceiling is zero and
    // every quantity exceeds it. This is the expiry-only row.
    expect(submitterMaySwap(false, null, null)).toBe(false);
    expect(submitterMaySwap(false, null, 2)).toBe(false);
  });

  it('allows a counted position that is genuinely short', () => {
    expect(submitterMaySwap(false, 4, 1)).toBe(true);
  });

  it('refuses a counted position that is full', () => {
    expect(submitterMaySwap(false, 4, 4)).toBe(false);
    expect(submitterMaySwap(false, 4, 6)).toBe(false);
  });

  it('reads an uncounted position as stocked, not as empty', () => {
    // `_on_truck` falls back to the target when there is no live count and no
    // lots aboard: nobody has counted since the position was defined, which is
    // not the same as an empty bracket. Zero here would invent a shortfall the
    // server will not find, and the swap it enables comes back 403.
    expect(submitterMaySwap(false, 4, null)).toBe(false);
  });
});

describe('targetQuantity', () => {
  const item = (over: Record<string, unknown>) =>
    ({
      id: 'i',
      compartmentId: 'c',
      name: 'X',
      sortOrder: 0,
      isRequired: true,
      hasExpiration: false,
      expirationWarningDays: 30,
      checkType: 'count',
      ...over,
    }) as never;

  it('prefers the required minimum where one is set', () => {
    expect(targetQuantity(item({ requiredQuantity: 6, expectedQuantity: 4 }))).toBe(6);
  });

  it('falls through a required minimum of zero, the way Python\u2019s `or` does', () => {
    // `_target_quantity` is `required_quantity or expected_quantity`, which is
    // falsy-based. `??` only filters null and undefined, so it would hand back
    // a target of zero — and a zero target reports every position as having
    // nothing to be short of, refusing a top-up the server allows.
    expect(targetQuantity(item({ requiredQuantity: 0, expectedQuantity: 4 }))).toBe(4);
  });

  it('reports null only when neither quantity is set', () => {
    expect(targetQuantity(item({}))).toBeNull();
  });

  it('keeps a target configured at zero, which Python returns rather than None', () => {
    // `0 or 0` is 0. Collapsing it to null would report a position somebody
    // deliberately set to hold nothing as having no target at all, and the
    // sweep would render a blank par for it.
    expect(targetQuantity(item({ requiredQuantity: 0, expectedQuantity: 0 }))).toBe(0);
  });
});

describe('countedOnTruck', () => {
  const item = (over: Record<string, unknown>) =>
    ({
      id: 'i',
      compartmentId: 'c',
      name: 'X',
      sortOrder: 0,
      isRequired: true,
      hasExpiration: false,
      expirationWarningDays: 30,
      checkType: 'count',
      ...over,
    }) as never;

  it('prefers the lots aboard, which carry actual units and actual dates', () => {
    // The scalar and the lots can disagree; the lots are the count of real
    // boxes, so keeping the scalar authoritative would let the two drift.
    expect(
      countedOnTruck(
        item({
          quantityOnTruck: 9,
          lotsAboard: [
            { id: 'a', quantity: 2, isExpired: false },
            { id: 'b', quantity: 3, isExpired: false },
          ],
        })
      )
    ).toBe(5);
  });

  it('falls back to the scalar count where no lots are aboard', () => {
    expect(countedOnTruck(item({ quantityOnTruck: 7 }))).toBe(7);
  });

  it('reports null when nothing has been counted, leaving the fallback to the caller', () => {
    expect(countedOnTruck(item({}))).toBeNull();
  });
});

describe('isBelowCriticalMinimum', () => {
  it('is critical only strictly below the minimum', () => {
    expect(isBelowCriticalMinimum(1, 2, 4)).toBe(true);
    expect(isBelowCriticalMinimum(2, 2, 4)).toBe(false);
    expect(isBelowCriticalMinimum(3, 2, 4)).toBe(false);
  });

  it('never calls a position that meets its target critical', () => {
    // The reported case: 2 of an expected 2, with the minimum set to 2.
    expect(isBelowCriticalMinimum(2, 2, 2)).toBe(false);
    // A minimum above the target still cannot make a full position critical.
    expect(isBelowCriticalMinimum(4, 5, 4)).toBe(false);
    expect(isBelowCriticalMinimum(3, 5, 4)).toBe(true);
  });

  it('is never critical without a minimum, and uses the minimum alone without a target', () => {
    expect(isBelowCriticalMinimum(0, null, 4)).toBe(false);
    expect(isBelowCriticalMinimum(0, undefined, null)).toBe(false);
    expect(isBelowCriticalMinimum(0, 1, null)).toBe(true);
  });
});

describe('presence', () => {
  it('is its own type, and the legacy present still means pass/fail', () => {
    expect(normalizeCheckType('presence')).toBe('presence');
    expect(normalizeCheckType('present')).toBe('function');
  });

  it('reads a filed answer in the words the crew used', () => {
    expect(checkItemStatusLabel('presence', 'pass')).toBe('Present');
    expect(checkItemStatusLabel('presence', 'fail')).toBe('Absent');
    expect(checkItemStatusLabel('presence', 'not_checked')).toBe('Not checked');
    expect(checkItemStatusLabel('function', 'fail')).toBe('Fail');
    expect(checkItemStatusLabel(undefined, 'pass')).toBe('Pass');
  });
});

describe('canRecordReplacementDate', () => {
  it('is only a Date line that inventory does not track', () => {
    expect(canRecordReplacementDate({ checkType: 'expiry' })).toBe(true);
    expect(canRecordReplacementDate({ checkType: 'expiry', inventoryItemId: 'inv-1' })).toBe(false);
    expect(
      canRecordReplacementDate({
        checkType: 'expiry',
        lotsAboard: [{ id: 'l1', lotNumber: 'A', quantity: 1 } as never],
      })
    ).toBe(false);
    expect(canRecordReplacementDate({ checkType: 'count' })).toBe(false);
  });
});

describe('withLotAboard', () => {
  const line = { id: 'i1', name: 'Epinephrine', checkType: 'expiry' } as CheckTemplateItem;
  const lot = (id: string, expirationDate?: string) => ({
    id,
    lotNumber: `LOT-${id}`,
    quantity: 1,
    isExpired: false,
    ...(expirationDate ? { expirationDate } : {}),
  });

  it('reads the number and date from the soonest lot, whatever the order', () => {
    const shown = withLotAboard({ ...line, lotsAboard: [lot('A'), lot('B', '2027-06-30'), lot('C', '2026-11-30')] });
    expect(shown).toMatchObject({ lotNumber: 'LOT-C', expirationDate: '2026-11-30', hasExpiration: true });
  });

  it("drops the line's own pair, which a lot has replaced", () => {
    const shown = withLotAboard({ ...line, lotNumber: 'TYPED', expirationDate: '2020-01-01', lotsAboard: [lot('A')] });
    expect(shown.lotNumber).toBe('LOT-A');
    expect(shown.expirationDate).toBeUndefined();
  });

  it('leaves a line with no lots as it is', () => {
    const typed = { ...line, lotNumber: 'TYPED', expirationDate: '2020-01-01' };
    expect(withLotAboard(typed)).toBe(typed);
  });
});
