import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AmountOrWithheld, AmountsWithheldNotice } from './AmountsWithheldNotice';

describe('AmountsWithheldNotice', () => {
  it('tells a cover-only reader why the amounts are missing', () => {
    render(<AmountsWithheldNotice withheld />);
    expect(screen.getByRole('note')).toHaveTextContent(
      'You are reading this request as the owner of the budget line asked to cover what its grant line cannot pay.'
    );
    expect(screen.getByRole('note')).toHaveTextContent('Its amounts are not shown here.');
  });

  it('renders nothing for anyone else', () => {
    const { container } = render(<AmountsWithheldNotice withheld={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('AmountOrWithheld', () => {
  it('says the amount is not shown where it was withheld', () => {
    const { container } = render(<AmountOrWithheld amount={null} withheld />);
    expect(container).toHaveTextContent('Not shown');
  });

  it('formats the amount otherwise', () => {
    const { container } = render(<AmountOrWithheld amount="400.00" withheld={false} />);
    expect(container).toHaveTextContent('$400.00');
  });
});
