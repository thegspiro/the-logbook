import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Apparatus } from '../types';
import { ApparatusOverviewTab } from './ApparatusOverviewTab';

describe('ApparatusOverviewTab', () => {
  it('labels a tank recorded as 0 instead of printing a stray zero', () => {
    const apparatus = { id: 'a-1', unitNumber: 'U-1', minStaffing: 1, tankCapacityGallons: 0 } as Apparatus;
    render(
      <ApparatusOverviewTab
        currentApparatus={apparatus}
        apparatusType={undefined}
        nfpaEnabled={false}
        timezone="America/New_York"
      />
    );

    expect(screen.getByText('0 gal')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });
});
