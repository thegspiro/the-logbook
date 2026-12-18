import { describe, expect, it } from 'vitest';
import { costSummary, parseCost } from './screeningCost';

describe('parseCost', () => {
  it('reads a blank box as no price', () => {
    expect(parseCost('   ')).toEqual({ value: null });
  });

  it.each([
    ['125', '125.00'],
    ['125.5', '125.50'],
    ['$1,250.75', '1250.75'],
    ['007', '7.00'],
    ['0', '0.00'],
  ])('reads %s as %s', (typed, sent) => {
    expect(parseCost(typed)).toEqual({ value: sent });
  });

  it.each(['-5', '12.345', 'abc', '1e3', '12.', '$', '125,50', '1,00', '12,3456', ',125'])('refuses %s', (typed) => {
    expect(parseCost(typed, 'Standard cost')).toEqual({
      error: 'Standard cost must be an amount in dollars and cents, such as 125 or 125.50.',
    });
  });

  it('refuses an amount the column cannot hold', () => {
    expect(parseCost('100000000')).toEqual({ error: 'Cost is too large.' });
  });
});

describe('costSummary', () => {
  it('is null for an unpriced requirement', () => {
    expect(costSummary({ standard_cost: null, position_costs: [], billing_cadence: 'per_visit' })).toBeNull();
  });

  it('leaves out a price whose position was removed', () => {
    expect(
      costSummary({
        standard_cost: null,
        position_costs: [
          { position_id: 'gone', position: 'Driver', cost: '80.00', position_removed: true },
          { position_id: 'eng', position: 'Driver', cost: '95.00' },
        ],
        billing_cadence: 'per_visit',
      })
    ).toBe('Cost: Driver $95.00. Billed per visit.');
  });

  it('names the standard and position prices and the billing', () => {
    expect(
      costSummary({
        standard_cost: '150.00',
        position_costs: [{ position: 'Interior Firefighter', cost: '425.50' }],
        billing_cadence: 'quarterly',
      })
    ).toBe('Cost: $150.00 per visit, Interior Firefighter $425.50. Billed quarterly.');
  });

  it('shows position prices without a standard one', () => {
    expect(
      costSummary({
        standard_cost: null,
        position_costs: [{ position: 'EMS', cost: '80.00' }],
        billing_cadence: 'monthly',
      })
    ).toBe('Cost: EMS $80.00. Billed monthly.');
  });
});
