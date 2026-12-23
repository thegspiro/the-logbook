import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '../../modules/scheduling/types/shiftSettings';

const cached = vi.hoisted(() => ({ settings: {}, arrive: () => {} }));
vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  getCachedShiftSettings: () => cached.settings,
  ensureShiftSettingsLoaded: () =>
    new Promise<void>((resolve) => {
      cached.arrive = resolve;
    }),
}));

import { RosterSeatFilter } from './RosterSeatFilter';
import { SeatPeriod } from './rosterSeatPeriod';

describe('RosterSeatFilter', () => {
  beforeEach(() => {
    cached.settings = { ...DEFAULT_SETTINGS };
  });

  it("offers the department's own seats once its settings arrive, and Captain and Lieutenant", async () => {
    const period = Object.values(SeatPeriod)[0] as SeatPeriod;
    render(<RosterSeatFilter position="" period={period} onChange={vi.fn()} />);
    expect(screen.getByRole('option', { name: 'Time as Captain' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Time as Lieutenant' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Time as Swimmer' })).not.toBeInTheDocument();

    cached.settings = { ...DEFAULT_SETTINGS, customPositions: [{ value: 'swimmer', label: 'Swimmer' }] };
    cached.arrive();

    expect(await screen.findByRole('option', { name: 'Time as Swimmer' })).toBeInTheDocument();
  });
});
