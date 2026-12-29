/**
 * The shortfall notice on a payment's detail page: the amount for a viewer of
 * the fund's figures, and the bare fact for anyone else (owner decision of
 * 2026-12-28).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FundShortfallNotice } from './FundShortfallNotice';

describe('FundShortfallNotice', () => {
  it('names the amount when it is sent', () => {
    render(<FundShortfallNotice shortfall="20.00" overspent />);

    expect(screen.getByText('This is $20.00 more than its restricted fund has left.')).toBeInTheDocument();
  });

  it('says it is over without an amount when none is sent', () => {
    render(<FundShortfallNotice shortfall={null} overspent />);

    expect(screen.getByText('This is more than its restricted fund has left.')).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('is not shown when the payment fits', () => {
    const { container } = render(<FundShortfallNotice shortfall={null} overspent={false} />);

    expect(container).toBeEmptyDOMElement();
  });
});
