/**
 * The budget category screening costs are charged to (owner decision,
 * 2026-12-16: chosen in settings).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGet = vi.fn();
const mockUpdate = vi.fn();
vi.mock('../services/api', () => ({
  screeningCostSettingsService: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    update: (...args: unknown[]) => mockUpdate(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { renderWithRouter } from '@/test/utils';
import { useAuthStore } from '@/stores/authStore';
import { ScreeningCostSettingsCard } from './ScreeningCostSettingsCard';
import type { BudgetCategory } from '../types';

const category = (id: string, name: string, isActive = true) =>
  ({ id, name, isActive, organizationId: 'org', sortOrder: 0 }) as BudgetCategory;

const categories = [category('cat-med', 'Medical'), category('cat-old', 'Old line', false)];

const signIn = (permissions: string[]) => {
  useAuthStore.setState({ user: { id: 'u-1', permissions } as never });
};

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockResolvedValue({ budgetCategoryId: null, budgetCategoryName: null });
  mockUpdate.mockReset();
  mockUpdate.mockResolvedValue({ budgetCategoryId: 'cat-med', budgetCategoryName: 'Medical' });
  signIn(['finance.manage']);
});

describe('ScreeningCostSettingsCard', () => {
  it('leaves out a category its inactive parent closes', async () => {
    const closed = { ...category('cat-eq', 'Medical equipment'), inactiveThrough: 'Equipment' };
    renderWithRouter(<ScreeningCostSettingsCard categories={[...categories, closed]} />);

    await screen.findByText(/No budget category is chosen/);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['None', 'Medical']);
  });

  it('shows a saved category that has closed, and lets it be cleared', async () => {
    const user = userEvent.setup();
    mockGet.mockResolvedValue({ budgetCategoryId: 'cat-old', budgetCategoryName: 'Old line' });
    mockUpdate.mockResolvedValue({ budgetCategoryId: null, budgetCategoryName: null });
    renderWithRouter(<ScreeningCostSettingsCard categories={[category('cat-old', 'Old line', false)]} />);

    expect(await screen.findByText(/Old line is closed/)).toBeInTheDocument();
    const select = screen.getByLabelText(/^Budget category/);
    expect(select).toHaveValue('cat-old');
    expect(screen.getByRole('option', { name: 'Old line (closed)' })).toBeDisabled();

    await user.selectOptions(select, '');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith(null);
  });

  it('says when no category is chosen and offers only active ones', async () => {
    renderWithRouter(<ScreeningCostSettingsCard categories={categories} />);

    expect(await screen.findByText(/No budget category is chosen/)).toBeInTheDocument();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['None', 'Medical']);
  });

  it('saves the chosen category and says so', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningCostSettingsCard categories={categories} />);

    await user.selectOptions(await screen.findByLabelText(/^Budget category/), 'cat-med');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith('cat-med');
    expect(await screen.findByText(/charged to Medical/)).toBeInTheDocument();
  });

  it('clears the choice with null', async () => {
    mockGet.mockResolvedValue({ budgetCategoryId: 'cat-med', budgetCategoryName: 'Medical' });
    mockUpdate.mockResolvedValue({ budgetCategoryId: null, budgetCategoryName: null });
    const user = userEvent.setup();
    renderWithRouter(<ScreeningCostSettingsCard categories={categories} />);

    await user.selectOptions(await screen.findByLabelText(/^Budget category/), '');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdate).toHaveBeenCalledWith(null);
  });

  it('shows a refusal in the card', async () => {
    mockUpdate.mockRejectedValue({
      response: { status: 400, data: { detail: "Choose one of the department's active budget categories." } },
    });
    const user = userEvent.setup();
    renderWithRouter(<ScreeningCostSettingsCard categories={categories} />);

    await user.selectOptions(await screen.findByLabelText(/^Budget category/), 'cat-med');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/active budget categories/);
  });

  it('shows the choice without a form to someone who cannot change it', async () => {
    signIn(['finance.view']);
    mockGet.mockResolvedValue({ budgetCategoryId: 'cat-med', budgetCategoryName: 'Medical' });
    renderWithRouter(<ScreeningCostSettingsCard categories={categories} />);

    expect(await screen.findByText(/charged to Medical/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
});
