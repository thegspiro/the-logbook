import { describe, expect, it } from 'vitest';
import type { ApparatusOption, ShiftTemplateRecord } from '../services/api';
import { newShiftCrew } from './newShiftCrew';

const seat = (position: string) => ({ position, required: true });
const template = (extra: Partial<ShiftTemplateRecord>) =>
  ({ id: 't', name: 'T', min_staffing: 2, ...extra }) as ShiftTemplateRecord;
const engine = { id: 'e1', positions: [seat('officer'), seat('driver'), seat('firefighter')], min_staffing: 3 };

describe('newShiftCrew', () => {
  it("takes the template's seats and smallest crew when it names seats", () => {
    expect(newShiftCrew(template({ positions: [seat('ems')] }), engine as unknown as ApparatusOption)).toMatchObject({
      seats: [seat('ems')],
      from: 'template',
      minStaffing: 2,
    });
  });

  it("takes the vehicle's when the template names none", () => {
    expect(newShiftCrew(template({}), engine as unknown as ApparatusOption)).toEqual({
      seats: engine.positions,
      from: 'apparatus',
      minStaffing: 3,
    });
  });

  it('names nobody when neither does', () => {
    expect(newShiftCrew(template({}), undefined)).toEqual({ seats: [], from: null, minStaffing: 2 });
  });
});
