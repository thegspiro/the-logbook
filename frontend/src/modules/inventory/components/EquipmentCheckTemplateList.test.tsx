/**
 * App review B7 pass 7, EC2-33: a failed template load left the list empty,
 * and it read "No check templates configured" with a Create First Template
 * button, which led admins to re-create checklists that already exist.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';

const mockGetTemplates = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getEquipmentCheckTemplates: (...a: unknown[]) => mockGetTemplates(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { EquipmentCheckTemplateList } from './EquipmentCheckTemplateList';

describe('EquipmentCheckTemplateList', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
  });

  it('says the templates could not be loaded instead of that none are configured', async () => {
    mockGetTemplates.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<EquipmentCheckTemplateList />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The check templates could not be loaded.');
    expect(screen.queryByText('No check templates configured')).not.toBeInTheDocument();
  });

  it('still says so when there really are none', async () => {
    mockGetTemplates.mockResolvedValue([]);
    renderWithRouter(<EquipmentCheckTemplateList />);

    expect(await screen.findByText('No check templates configured')).toBeInTheDocument();
  });
});
