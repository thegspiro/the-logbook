import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetProducts = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: { getProducts: (...args: unknown[]) => mockGetProducts(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { StoreCatalogTab } from './StoreCatalogTab';

const polo = {
  id: 'p-1',
  name: 'Polo',
  price: '20.00',
  status: 'active',
  trackStock: false,
  variants: [
    { id: 'v-1', label: 'M', isActive: true },
    { id: 'v-2', label: 'XS', isActive: false },
  ],
};

describe('StoreCatalogTab', () => {
  beforeEach(() => {
    mockGetProducts.mockReset();
    mockGetProducts.mockResolvedValue([polo]);
  });

  it('counts only the options still offered', async () => {
    render(<StoreCatalogTab />, { wrapper: ConfirmProvider });

    expect(await screen.findByText('1 option')).toBeInTheDocument();
  });

  it('does not call a failed load an empty catalog', async () => {
    mockGetProducts.mockRejectedValueOnce(new Error('Network Error'));
    const user = userEvent.setup();
    render(<StoreCatalogTab />, { wrapper: ConfirmProvider });

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText('No items yet')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Polo')).toBeInTheDocument();
  });
});
