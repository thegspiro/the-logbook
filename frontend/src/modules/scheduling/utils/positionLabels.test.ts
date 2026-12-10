/**
 * The board and the position-configuration screens have to agree about what
 * one seat is called. They did not: a template built with two EMT seats
 * listed them as "EMS" on the schedule, because the board printed the stored
 * token where the label belonged.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS } from '../types/shiftSettings';

const getCachedShiftSettings = vi.fn(() => DEFAULT_SETTINGS);

vi.mock('../services/shiftSettingsApi', () => ({
  getCachedShiftSettings: () => getCachedShiftSettings(),
  ensureShiftSettingsLoaded: () => Promise.resolve(DEFAULT_SETTINGS),
}));

// Imported after the mock is in place (store test pattern).
import { isDrivingSeat, positionLabel, rankEligibleSeatOptions, trainingSeatBase } from './positionLabels';

describe('positionLabel', () => {
  beforeEach(() => {
    getCachedShiftSettings.mockReset();
    getCachedShiftSettings.mockReturnValue(DEFAULT_SETTINGS);
  });

  it('names the ems seat the way the template form does', () => {
    expect(positionLabel('ems')).toBe('EMT');
  });

  it('folds the spellings that mean the same seat', () => {
    // Rows written before the backend settled on one token.
    expect(positionLabel('EMS')).toBe('EMT');
    expect(positionLabel('EMT')).toBe('EMT');
    expect(positionLabel(' emt ')).toBe('EMT');
  });

  it('names a training seat after the seat it trains for', () => {
    // The same wording `position_label` gives it in a reminder or on a
    // printed roster (backend/app/utils/positions.py).
    expect(positionLabel('training:driver')).toBe('Driver/Operator (training)');
    expect(positionLabel('Training:officer')).toBe('Officer (training)');
    expect(trainingSeatBase('training:driver')).toBe('driver');
    expect(trainingSeatBase('driver')).toBeNull();
    expect(trainingSeatBase('training:')).toBeNull();
  });

  it('resolves the rest of the built-in vocabulary', () => {
    expect(positionLabel('driver')).toBe('Driver/Operator');
    expect(positionLabel('officer')).toBe('Officer');
    expect(positionLabel('firefighter')).toBe('Firefighter');
  });

  it("gives a department's own seat the label the department chose", () => {
    getCachedShiftSettings.mockReturnValue({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'rescue_tech', label: 'Rescue Technician' }],
    });
    expect(positionLabel('rescue_tech')).toBe('Rescue Technician');
  });

  it('keeps a seat readable while its settings have not landed', () => {
    // The cache falls back to the built-in defaults until the load returns;
    // a nameless seat on a roster is worse than a slug.
    expect(positionLabel('rescue_tech')).toBe('rescue tech');
  });

  it('names nothing when there is no seat', () => {
    expect(positionLabel(null)).toBe('');
    expect(positionLabel(undefined)).toBe('');
    expect(positionLabel('  ')).toBe('');
  });
});

describe('rankEligibleSeatOptions', () => {
  beforeEach(() => {
    getCachedShiftSettings.mockReset();
    getCachedShiftSettings.mockReturnValue(DEFAULT_SETTINGS);
  });

  it("offers the department's own seats, under the label the department chose", () => {
    // SCHED-CUSTOM-SEAT: a custom seat is assignable now, so granting a rank
    // eligibility for it is how a department says who may fill it.
    getCachedShiftSettings.mockReturnValue({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'rescue_tech', label: 'Rescue Technician' }],
    });

    const options = rankEligibleSeatOptions();

    expect(options).toContainEqual({ value: 'rescue_tech', label: 'Rescue Technician' });
    expect(options.map((o) => o.value)).toContain('firefighter');
  });

  it('does not let a custom entry bring back the withheld medic seat', () => {
    getCachedShiftSettings.mockReturnValue({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'Paramedic', label: 'Medic' }],
    });

    expect(rankEligibleSeatOptions().map((o) => o.value.toLowerCase())).not.toContain('paramedic');
  });

  it('withholds the medic seat, which a certification confers and a rank must not', () => {
    // get_eligible_positions grants `paramedic` from step 3b, the member's
    // certifications as of the shift date. A rank that could hand it out would
    // outlive the card.
    expect(rankEligibleSeatOptions().map((o) => o.value)).not.toContain('paramedic');
  });

  it('names each built-in seat the way every other screen does', () => {
    const ems = rankEligibleSeatOptions().find((o) => o.value === 'ems');
    expect(ems?.label).toBe('EMT');
  });

  it('offers each built-in seat exactly once', () => {
    getCachedShiftSettings.mockReturnValue({
      ...DEFAULT_SETTINGS,
      customPositions: [{ value: 'officer', label: 'Company Officer' }],
    });

    expect(rankEligibleSeatOptions().filter((o) => o.value === 'officer')).toHaveLength(1);
  });
});

describe('isDrivingSeat', () => {
  beforeEach(() => {
    getCachedShiftSettings.mockReset();
    getCachedShiftSettings.mockReturnValue({
      ...DEFAULT_SETTINGS,
      customPositions: [
        { value: 'engineer', label: 'Engineer', drivesApparatus: true },
        { value: 'tillerman', label: 'Tillerman' },
      ],
    });
  });

  it('counts the driver seat and a custom seat marked as driving', () => {
    expect(isDrivingSeat('driver')).toBe(true);
    expect(isDrivingSeat(' Engineer ')).toBe(true);
  });

  it('does not count an unmarked custom seat or an empty one', () => {
    expect(isDrivingSeat('tillerman')).toBe(false);
    expect(isDrivingSeat('firefighter')).toBe(false);
    expect(isDrivingSeat(undefined)).toBe(false);
  });
});
