import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';

const mockGet = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
vi.mock('../../services/api', () => ({
  trainingService: {
    getCategories: (...args: unknown[]) => mockGet(...args) as unknown,
    createCategory: (...args: unknown[]) => mockCreate(...args) as unknown,
    updateCategory: (...args: unknown[]) => mockUpdate(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { TrainingCategoriesPanel } from './TrainingCategoriesPanel';

const category = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  code: null,
  description: null,
  parent_category_id: null,
  sort_order: 0,
  active: true,
  ...extra,
});

const FIRE = category('fire', 'Fire', { code: 'FIRE', description: 'Suppression and rescue' });
const ROPES = category('ropes', 'Ropes', { parent_category_id: 'fire' });
const EMS = category('ems', 'EMS');
const OLD = category('old', 'Wildland', { active: false });

const refused = (detail: string) => ({ response: { status: 400, data: { detail } } });

describe('TrainingCategoriesPanel', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue([EMS, FIRE, ROPES, OLD]);
    mockCreate.mockReset();
    mockCreate.mockResolvedValue(category('new', 'Driver'));
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue(FIRE);
    vi.mocked(toast.error).mockReset();
    vi.mocked(toast.success).mockReset();
  });

  it('lists categories with what is inside them, and the retired ones apart', async () => {
    renderWithRouter(<TrainingCategoriesPanel />);

    const fire = await screen.findByRole('listitem', { name: 'Fire' });
    expect(within(fire).getByText('Suppression and rescue')).toBeInTheDocument();
    expect(within(fire).getByRole('listitem', { name: 'Ropes' })).toBeInTheDocument();
    const retired = screen.getByRole('list', { name: 'Retired categories' });
    expect(within(retired).getByText('Wildland')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith(false);
  });

  it('says so when there are none', async () => {
    mockGet.mockResolvedValue([]);
    renderWithRouter(<TrainingCategoriesPanel />);

    expect(await screen.findByText('No categories yet.')).toBeInTheDocument();
  });

  it('adds one, leaving blanks out', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    await user.type(screen.getByLabelText('Name'), ' Driver ');
    await user.selectOptions(screen.getByLabelText('Inside (optional)'), 'fire');
    await user.click(screen.getByRole('button', { name: 'Save category' }));

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        name: 'Driver',
        code: undefined,
        description: undefined,
        parent_category_id: 'fire',
      })
    );
    expect(toast.success).toHaveBeenCalledWith('Category added');
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('asks for a name before sending', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    await user.click(screen.getByRole('button', { name: 'Save category' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('A category needs a name.');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('clears an emptied field on an edit', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Edit Fire' }));
    await user.clear(screen.getByLabelText(/Description/));
    await user.click(screen.getByRole('button', { name: 'Save category' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('fire', { code: 'FIRE', description: null, parent_category_id: null })
    );
  });

  // Owner rule, 2026-11-05: a refused field is left out and the rest saves.
  it('saves the rest when the new name is refused', async () => {
    mockUpdate.mockRejectedValueOnce(refused('There is already a category called “EMS”.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Edit Fire' }));
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'EMS');
    await user.clear(screen.getByLabelText(/Short code/));
    await user.click(screen.getByRole('button', { name: 'Save category' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'There is already a category called “EMS”. It is still called “Fire”. Everything else was saved.'
    );
    expect(mockUpdate).toHaveBeenLastCalledWith('fire', {
      code: null,
      description: 'Suppression and rescue',
      parent_category_id: null,
    });
    expect(screen.getByLabelText('Name')).toHaveValue('EMS');
  });

  it('offers only places a category can go', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Edit EMS' }));
    expect(
      within(screen.getByLabelText('Inside (optional)'))
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['None, it stands on its own', 'Fire']);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Edit Fire' }));
    expect(screen.queryByLabelText('Inside (optional)')).not.toBeInTheDocument();
    expect(screen.getByText(/has subcategories, so it stays at the top/)).toBeInTheDocument();
  });

  it('retires one after saying what that does', async () => {
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Retire EMS' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Training already filed under it stays there and still counts toward the requirements that use it.'
    );
    await user.click(screen.getByRole('button', { name: 'Retire' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('ems', { active: false }));
    expect(toast.success).toHaveBeenCalledWith('Category retired');
  });

  it('gives the reason one cannot be restored', async () => {
    mockUpdate.mockRejectedValue(refused('There is already a category called “Wildland”.'));
    const user = userEvent.setup();
    renderWithRouter(<TrainingCategoriesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Restore Wildland' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('There is already a category called “Wildland”.'));
  });
});
