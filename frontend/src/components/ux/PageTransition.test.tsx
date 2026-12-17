import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { PageTransition } from './PageTransition';

describe('PageTransition', () => {
  it('applies the shared CSS page-spacing boundary', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <PageTransition>
          <h1>Dashboard</h1>
        </PageTransition>
      </MemoryRouter>
    );

    // The layout marker intentionally has no ARIA role; it is visual CSS plumbing.
    // eslint-disable-next-line testing-library/no-node-access
    expect(screen.getByRole('heading', { name: 'Dashboard' }).closest('[data-page-layout]')).toHaveAttribute(
      'data-page-layout',
      'application'
    );
  });

  // RouteAnnouncer owns the page announcement. A second live region here read
  // every signed-in navigation out twice, and read a record page's placeholder
  // title before the announcer read its real one.
  it('adds no live region of its own', () => {
    render(
      <MemoryRouter>
        <PageTransition>
          <h1>Members</h1>
        </PageTransition>
      </MemoryRouter>
    );

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
