/**
 * The grant overspend warnings the server sends with a document: advice for
 * the approver and the treasurer, never a refusal (GF-7).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GrantWarningsNotice } from './GrantWarningsNotice';

describe('GrantWarningsNotice', () => {
  it('lists each warning and says it can still go ahead', () => {
    render(
      <GrantWarningsNotice
        warnings={[
          'Spending and reservations on this grant would be $50.00 over the $1,000.00 awarded.',
          'Budget line “SCBA packs” would be $20.00 over its $400.00 budget.',
        ]}
      />
    );

    const items = screen.getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Spending and reservations on this grant would be $50.00 over the $1,000.00 awarded.',
      'Budget line “SCBA packs” would be $20.00 over its $400.00 budget.',
    ]);
    expect(screen.getByText(/can still be approved and paid/)).toBeInTheDocument();
  });

  it('renders nothing when there is nothing to warn about', () => {
    const { container } = render(<GrantWarningsNotice warnings={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a response that carries no warnings', () => {
    const { container } = render(<GrantWarningsNotice warnings={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
