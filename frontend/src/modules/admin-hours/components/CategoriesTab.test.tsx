import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { AdminHoursCategory } from '../types';
import CategoriesTab from './CategoriesTab';

let categories: AdminHoursCategory[];
let categoriesLoadFailed = false;
const fetchCategories = vi.fn();
const createCategory = vi.fn();
const updateCategory = vi.fn();
const clearError = vi.fn();

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: (selector: (state: unknown) => unknown) =>
    selector({
      categories,
      categoriesLoading: false,
      categoriesLoadFailed,
      fetchCategories: (...args: unknown[]) => fetchCategories(...args) as unknown,
      createCategory: (...args: unknown[]) => createCategory(...args) as unknown,
      updateCategory: (...args: unknown[]) => updateCategory(...args) as unknown,
      deleteCategory: vi.fn(),
      clearError,
    }),
}));

vi.mock('../services/api', () => ({
  adminHoursEntryService: { exportCsv: vi.fn() },
  adminHoursSeedService: { seedDefaults: vi.fn() },
}));

const baseCategory: AdminHoursCategory = {
  id: 'category-1',
  organizationId: 'org-1',
  name: 'Building Maintenance',
  description: null,
  color: '#3B82F6',
  requireApproval: false,
  autoApproveUnderHours: null,
  maxHoursPerSession: 12,
  isActive: true,
  sortOrder: 0,
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-01T00:00:00Z',
};

describe('CategoriesTab approval labels', () => {
  beforeEach(() => {
    categories = [baseCategory];
  });

  it('scopes auto-approval to clocked sessions and says manual entries are reviewed', () => {
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);

    expect(screen.getByText('Approval: Not required')).toBeInTheDocument();
    expect(screen.getByText('Manual entries: always reviewed')).toBeInTheDocument();
  });

  it('shows the under-hours threshold only where approval is otherwise required', () => {
    categories = [
      { ...baseCategory, id: 'required', name: 'Required', requireApproval: true, autoApproveUnderHours: 4 },
      { ...baseCategory, id: 'open', name: 'Open', requireApproval: false, autoApproveUnderHours: 2 },
    ];
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);

    expect(screen.getByText('Auto-approved under 4h')).toBeInTheDocument();
    // With approval off every clocked session is approved, so a threshold is noise.
    expect(screen.queryByText(/under 2h/)).not.toBeInTheDocument();
  });

  it('does not render a stray 0 for a zero threshold', () => {
    categories = [{ ...baseCategory, requireApproval: true, autoApproveUnderHours: 0 }];
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);

    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('explains in the form which entries the approval settings govern', () => {
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);
    fireEvent.click(screen.getByTitle('Edit'));

    expect(screen.getByRole('checkbox', { name: /require approval/i })).toHaveAccessibleDescription(
      /hours a member logs manually always go to an officer for review/i
    );
  });
});

describe('CategoriesTab server refusals', () => {
  beforeEach(() => {
    categories = [baseCategory];
    createCategory.mockReset();
    clearError.mockReset();
  });

  it("puts a new category's refused name under the name, instead of the store's toast", async () => {
    createCategory.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
    });
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Add Category/ }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Grounds' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create category' }));

    const name = screen.getByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
    expect(name).toHaveAccessibleDescription('Name is too long — keep it to 200 characters.');
    expect(name).toHaveFocus();
    expect(clearError).toHaveBeenCalled();
  });
});

// App review B15 pass 7: a failed load read "No categories yet" and offered
// Load Default Categories, which matches by name and so re-created any default
// the department had renamed.
describe('CategoriesTab when the categories could not be loaded', () => {
  beforeEach(() => {
    categories = [];
    categoriesLoadFailed = true;
    fetchCategories.mockReset();
  });

  afterEach(() => {
    categoriesLoadFailed = false;
  });

  it('says the load failed and offers a retry, not the defaults', () => {
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByRole('button', { name: /Load Default Categories/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/No categories yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(fetchCategories).toHaveBeenCalledWith(true);
  });
});

describe('CategoriesTab editing', () => {
  const pumper = { ...baseCategory, id: 'category-2', name: 'Pumper Washing' };

  beforeEach(() => {
    categories = [baseCategory, pumper];
    updateCategory.mockReset();
  });

  // App review B15 pass 7: an error flagged on one category stayed on the
  // form when the officer moved on to edit another.
  it("does not carry one category's field error to the next one edited", () => {
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Building Maintenance' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Name/ }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Give the category a name.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Pumper Washing' }));

    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Pumper Washing');
    expect(screen.queryByText('Give the category a name.')).not.toBeInTheDocument();
  });

  // App review B15 pass 7: Save changes had no in-flight guard, so a double
  // tap sent the update twice.
  it('saves an edit once however fast Save is pressed', async () => {
    let finish: () => void = () => undefined;
    updateCategory.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Pumper Washing' }));

    const save = screen.getByRole('button', { name: 'Save changes' });
    fireEvent.click(save);
    fireEvent.click(save);

    expect(updateCategory).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument());
  });
});

describe('CategoriesTab reactivating', () => {
  beforeEach(() => {
    categories = [baseCategory, { ...baseCategory, id: 'retired', name: 'Old Duties', isActive: false }];
    updateCategory.mockReset();
    updateCategory.mockResolvedValue(undefined);
  });

  it('offers it on a retired category only, and sends just that change', async () => {
    renderWithRouter(<CategoriesTab onDataReload={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Reactivate Building Maintenance' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate Old Duties' }));

    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('retired', { is_active: true }));
  });
});
