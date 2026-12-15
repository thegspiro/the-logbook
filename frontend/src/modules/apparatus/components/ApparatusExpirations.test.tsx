import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ApparatusExpiration } from '../types';
import { describeStanding, expirationsToShow } from '../utils/expirations';
import { ApparatusExpirations } from './ApparatusExpirations';

const entry = (overrides: Partial<ApparatusExpiration>): ApparatusExpiration => ({
  kind: 'inspection',
  expiresOn: '2027-03-14',
  standing: 'current',
  daysRemaining: 120,
  ...overrides,
});

describe('describeStanding', () => {
  it('counts the days since an expired date', () => {
    expect(describeStanding(entry({ standing: 'expired', daysRemaining: -3 }))).toBe('Expired 3 days ago');
    expect(describeStanding(entry({ standing: 'expired', daysRemaining: -1 }))).toBe('Expired 1 day ago');
  });

  it('counts down to a date expiring soon', () => {
    expect(describeStanding(entry({ standing: 'expiring_soon', daysRemaining: 45 }))).toBe('Expires in 45 days');
    expect(describeStanding(entry({ standing: 'expiring_soon', daysRemaining: 1 }))).toBe('Expires in 1 day');
    expect(describeStanding(entry({ standing: 'expiring_soon', daysRemaining: 0 }))).toBe('Expires today');
  });

  it('says nothing more about a current date', () => {
    expect(describeStanding(entry({ standing: 'current' }))).toBeNull();
  });
});

describe('expirationsToShow', () => {
  it('shows every date that needs attention, and not the current ones', () => {
    const expired = entry({ kind: 'inspection', standing: 'expired', daysRemaining: -2 });
    const soon = entry({ kind: 'insurance', standing: 'expiring_soon', daysRemaining: 30 });
    const current = entry({ kind: 'warranty', standing: 'current', daysRemaining: 400 });

    expect(expirationsToShow([expired, soon, current])).toEqual([expired, soon]);
  });

  it('shows the next date due when none needs attention', () => {
    const first = entry({ kind: 'registration', daysRemaining: 90 });
    const second = entry({ kind: 'warranty', daysRemaining: 400 });

    expect(expirationsToShow([first, second])).toEqual([first]);
  });
});

describe('ApparatusExpirations', () => {
  it('names the date, formats it as a calendar date and grades it', () => {
    render(
      <ApparatusExpirations
        apparatus={{
          isArchived: false,
          expirations: [
            entry({ kind: 'registration', expiresOn: '2027-01-31', standing: 'expiring_soon', daysRemaining: 12 }),
          ],
        }}
      />
    );

    expect(screen.getByText('Registration')).toBeInTheDocument();
    // A calendar date: the 31st in every timezone, never shifted to the 30th.
    expect(screen.getByText('Jan 31, 2027')).toBeInTheDocument();
    expect(screen.getByText('Expires in 12 days')).toHaveClass('text-amber-800');
  });

  it('marks an expired date in red', () => {
    render(
      <ApparatusExpirations
        apparatus={{ isArchived: false, expirations: [entry({ standing: 'expired', daysRemaining: -5 })] }}
      />
    );

    expect(screen.getByText('Expired 5 days ago')).toHaveClass('text-red-900');
  });

  it('reads "None recorded" when no date is set', () => {
    render(<ApparatusExpirations apparatus={{ isArchived: false, expirations: [] }} />);

    expect(screen.getByText('None recorded')).toBeInTheDocument();
  });

  it('is blank for an archived unit', () => {
    const { container } = render(<ApparatusExpirations apparatus={{ isArchived: true, expirations: [] }} />);

    expect(container).toBeEmptyDOMElement();
  });
});
