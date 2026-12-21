import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CoverLineItem } from './CoverLineItem';

describe('CoverLineItem', () => {
  it('shows nothing without a cover line', () => {
    const { container } = render(<CoverLineItem request={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('names the line and the owner’s decision, without a split when portions are absent', () => {
    render(
      <CoverLineItem
        request={{
          coverBudgetId: 'b1',
          coverBudgetName: 'Apparatus Fuel',
          grantPortion: null,
          coverPortion: null,
          coverApproval: {
            id: 'c1',
            status: 'pending',
            entityType: 'purchase_request',
            entityId: 'p1',
            coverBudgetId: 'b1',
            overridden: false,
          },
        }}
      />
    );
    expect(screen.getByText('Apparatus Fuel')).toBeInTheDocument();
    expect(screen.getByText("Waiting on the line's owner")).toBeInTheDocument();
    expect(screen.queryByText(/Grant \$/)).not.toBeInTheDocument();
  });

  it('shows the split once the portions are set, and a denial reason', () => {
    render(
      <CoverLineItem
        request={{
          coverBudgetId: 'b1',
          coverBudgetName: 'Apparatus Fuel',
          grantPortion: '300.00',
          coverPortion: '50.00',
          coverApproval: {
            id: 'c1',
            status: 'denied',
            reason: 'No room',
            entityType: 'check_request',
            entityId: 'p1',
            coverBudgetId: 'b1',
            overridden: false,
          },
        }}
      />
    );
    expect(screen.getByText(/Grant \$300\.00 · Cover line \$50\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Refused by the line’s owner: No room/)).toBeInTheDocument();
  });
});
