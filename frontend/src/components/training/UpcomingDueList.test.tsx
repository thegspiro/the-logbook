import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { UpcomingDueList } from './UpcomingDueList';
import type { UpcomingItem } from '../../utils/trainingUpcoming';

const skill = (overrides: Partial<UpcomingItem> = {}): UpcomingItem => ({
  key: 'skill-1',
  kind: 'skill',
  title: 'SCBA Donning',
  detail: 'Skills test expires',
  date: '2026-12-01',
  days: 49,
  urgency: 'soon',
  ...overrides,
});

describe('UpcomingDueList skills tests', () => {
  it('reads "Expires <date> · N days" for a pass that has not lapsed', () => {
    render(<UpcomingDueList items={[skill()]} />);
    expect(screen.getByText('SCBA Donning')).toBeInTheDocument();
    expect(screen.getByText('Skills test expires')).toBeInTheDocument();
    expect(screen.getByText(/^Expires .* · 49 days$/)).toBeInTheDocument();
  });

  it('reads "Expired N days ago", not "Overdue", for a lapsed pass', () => {
    render(<UpcomingDueList items={[skill({ days: -3, urgency: 'overdue', detail: 'Skills test expired' })]} />);
    expect(screen.getByText('Expired 3 days ago')).toBeInTheDocument();
  });
});

describe('UpcomingDueList shortfalls', () => {
  const short = (overrides: Partial<UpcomingItem>): UpcomingItem =>
    skill({
      key: 'short-1',
      kind: 'shortfall',
      title: 'Annual Hours',
      detail: '',
      date: null,
      days: null,
      ...overrides,
    });

  it('prints a quarter hour still to earn as it is', () => {
    render(<UpcomingDueList items={[short({ amountShort: 1.25, shortUnit: 'hrs' })]} />);
    expect(screen.getByText('1.25 hrs to go')).toBeInTheDocument();
  });

  it('names what is still to do in its own unit', () => {
    render(<UpcomingDueList items={[short({ amountShort: 1, shortUnit: 'shift' })]} />);
    expect(screen.getByText('1 shift to go')).toBeInTheDocument();
  });
});
