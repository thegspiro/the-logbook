import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { renderWithRouter } from '../test/utils';
import type { EventListItem } from '../types/event';
import { CalendarView } from './CalendarView';

const renderCalendar = (timezone: string) =>
  render(
    <MemoryRouter>
      <CalendarView events={[]} timezone={timezone} />
    </MemoryRouter>
  );

describe('CalendarView', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Still 31 October in Los Angeles, already 1 November in Auckland.
    vi.setSystemTime(new Date('2026-11-01T03:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on the department's month, not the browser's", () => {
    const { unmount } = renderCalendar('America/Los_Angeles');
    expect(screen.getByRole('heading', { name: 'October 2026' })).toBeInTheDocument();
    unmount();

    renderCalendar('Pacific/Auckland');
    expect(screen.getByRole('heading', { name: 'November 2026' })).toBeInTheDocument();
  });

  it('steps over a year end one year at a time', () => {
    renderCalendar('UTC');
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: 'January 2027' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: 'December 2026' })).toBeInTheDocument();
  });
});

const event = (patch: Partial<EventListItem>) =>
  ({
    id: 'e1',
    title: 'Wildland camp',
    event_type: 'training',
    start_datetime: '2026-03-10T18:00:00Z',
    end_datetime: '2026-03-12T16:00:00Z',
    is_cancelled: false,
    ...patch,
  }) as EventListItem;

const day = (n: number) => screen.getByRole('button', { name: new RegExp(`^March ${n}, 2026`) });

describe('CalendarView events', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-04T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an event on every day it runs, with both ends in the day list', () => {
    renderWithRouter(<CalendarView events={[event({})]} timezone="UTC" />);

    expect(day(9)).not.toHaveTextContent('Wildland camp');
    for (const n of [10, 11, 12]) expect(day(n)).toHaveTextContent('Wildland camp');
    expect(day(13)).not.toHaveTextContent('Wildland camp');

    fireEvent.click(day(11));
    expect(screen.getByText(/Mar 10.*6:00 PM.*Mar 12.*4:00 PM/)).toBeInTheDocument();
  });

  it('leaves an event that ends at midnight off the next day', () => {
    renderWithRouter(<CalendarView events={[event({ end_datetime: '2026-03-11T00:00:00Z' })]} timezone="UTC" />);

    expect(day(10)).toHaveTextContent('Wildland camp');
    expect(day(11)).not.toHaveTextContent('Wildland camp');
  });

  it('marks a cancelled event in the grid, not only once its day is opened', () => {
    renderWithRouter(<CalendarView events={[event({ is_cancelled: true })]} timezone="UTC" />);

    expect(day(10)).toHaveTextContent('Cancelled: Wildland camp');
  });
});
