import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Template } from './answerFields';

it('renders spaced and unspaced prompt placeholders with their exact IDs', () => {
  render(<Template prompt="Use {{ blank1 }} then {{blank-2}}." render={(id) => <input aria-label={id} />} />);
  expect(screen.getByRole('textbox', { name: 'blank1' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'blank-2' })).toBeInTheDocument();
  expect(screen.queryByText(/\{\{/)).not.toBeInTheDocument();
});
