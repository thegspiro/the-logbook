import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { Tags, Truck } from 'lucide-react';
import { renderWithRouter } from '../../test/utils';
import AdminHubLinkRow from './AdminHubLinkRow';

describe('AdminHubLinkRow', () => {
  it('describes each link with what its page holds, and keeps that out of its name', () => {
    renderWithRouter(
      <AdminHubLinkRow
        label="Catalog pages"
        activeId="categories"
        links={[
          { id: 'categories', label: 'Categories', hint: 'Organize items by type', path: '/categories', icon: Tags },
          { id: 'vendors', label: 'Vendors', hint: 'Who you buy from', path: '/vendors', icon: Truck },
        ]}
      />
    );

    expect(screen.getByRole('link', { name: 'Vendors' })).toHaveAccessibleDescription('Who you buy from');
    expect(screen.getByRole('link', { name: 'Categories' })).toHaveAttribute('aria-current', 'page');
  });
});
