import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { renderWithRouter } from '../../test/utils';
import { AssetWidgetRegistry } from './AssetWidgetRegistry';
import type { AssetWidgetData } from './AssetWidgetRegistry';

const tile = (overrides: Partial<AssetWidgetData>): AssetWidgetData => ({
  id: 'inventory-low-stock',
  module: 'inventory',
  title: 'Low stock',
  count: 3,
  href: '/inventory?stock=low',
  empty_state: 'All stocked.',
  severity: 'warning',
  ...overrides,
});

describe('AssetWidgetRegistry', () => {
  it('promises filtered results on a tile that counts rows needing attention', () => {
    renderWithRouter(<AssetWidgetRegistry widgets={[tile({})]} />);

    // Named by what it shows, so saying the words on the card activates it.
    expect(screen.getByRole('button', { name: '3 Low stock View filtered results' })).toBeInTheDocument();
    expect(screen.getByText('View filtered results')).toBeInTheDocument();
  });

  it('names what is clear in one line rather than giving a zero a tile', () => {
    renderWithRouter(
      <AssetWidgetRegistry
        widgets={[
          tile({}),
          tile({ id: 'inventory-recalled-lots', title: 'Recalled lots', count: 0 }),
          tile({ id: 'inventory-overdue-returns', title: 'Overdue returns', count: 0 }),
        ]}
      />
    );

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText('Clear: Recalled lots, Overdue returns')).toBeInTheDocument();
  });

  it('leaves out what is listed above it, and the section with it', () => {
    renderWithRouter(<AssetWidgetRegistry widgets={[tile({})]} listed={new Set(['inventory-low-stock'])} />);

    expect(screen.queryByRole('region', { name: /Assets/ })).not.toBeInTheDocument();
  });
});
