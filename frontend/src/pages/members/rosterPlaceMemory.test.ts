import { beforeEach, describe, expect, it } from 'vitest';

import { readRosterPlace, rosterPlaceKey, writeRosterPlace } from './rosterPlaceMemory';

const PLACE = { page: 3, row: 7, offset: -12 };

describe('rosterPlaceMemory', () => {
  beforeEach(() => localStorage.clear());

  it('returns where this member was in this list today', () => {
    writeRosterPlace('me', '2026-12-26', 'current', PLACE);

    expect(readRosterPlace('me', '2026-12-26', 'current')).toEqual(PLACE);
  });

  it("forgets yesterday's place, and removes every member's from earlier days", () => {
    writeRosterPlace('me', '2026-12-25', 'current', PLACE);
    writeRosterPlace('alex', '2026-12-25', 'current', PLACE);

    expect(readRosterPlace('me', '2026-12-26', 'current')).toBeNull();
    expect(localStorage.getItem(rosterPlaceKey('me'))).toBeNull();
    expect(localStorage.getItem(rosterPlaceKey('alex'))).toBeNull();
  });

  it('does not use a place from a differently filtered list', () => {
    writeRosterPlace('me', '2026-12-26', 'dropped', PLACE);

    expect(readRosterPlace('me', '2026-12-26', 'current')).toBeNull();
  });

  it('keeps the place in one list when another is opened', () => {
    writeRosterPlace('me', '2026-12-26', 'dropped', PLACE);
    writeRosterPlace('me', '2026-12-26', 'active', { page: 1, row: null, offset: 0 });

    expect(readRosterPlace('me', '2026-12-26', 'dropped')).toEqual(PLACE);
  });

  it('keeps only the most recent lists', () => {
    for (const view of ['a', 'b', 'c', 'd', 'e']) writeRosterPlace('me', '2026-12-26', view, PLACE);

    expect(readRosterPlace('me', '2026-12-26', 'a')).toBeNull();
    expect(readRosterPlace('me', '2026-12-26', 'e')).toEqual(PLACE);
  });

  it("never hands one member's place to another on the same computer", () => {
    writeRosterPlace('someone-else', '2026-12-26', 'current', PLACE);

    expect(readRosterPlace('me', '2026-12-26', 'current')).toBeNull();
  });

  it('ignores a stored value it cannot read', () => {
    localStorage.setItem(rosterPlaceKey('me'), '{not json');
    expect(readRosterPlace('me', '2026-12-26', 'current')).toBeNull();

    writeRosterPlace('me', '2026-12-26', 'current', { ...PLACE, page: 0 });
    expect(readRosterPlace('me', '2026-12-26', 'current')).toBeNull();
  });
});
