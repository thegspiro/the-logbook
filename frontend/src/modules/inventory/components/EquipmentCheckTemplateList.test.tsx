/**
 * App review B7 pass 7, EC2-33: a failed template load left the list empty,
 * and it read "No check templates configured" with a Create First Template
 * button, which led admins to re-create checklists that already exist.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

import { useAuthStore } from '../../../stores/authStore';
import { mockUser } from '../../../test/utils';
import { EquipmentCheckTemplateList } from './EquipmentCheckTemplateList';

const template = {
  id: 'tmpl-1',
  organizationId: 'org-1',
  name: 'Engine 1 Daily',
  checkTiming: 'start_of_shift',
  templateType: 'equipment',
  isActive: true,
  sortOrder: 0,
  compartments: [],
};

describe('EquipmentCheckTemplateList', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    useAuthStore.setState({ user: null });
    window.history.pushState({}, '', '/');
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

  it('lists the checklists at a shared station without the ways to change them', async () => {
    useAuthStore.setState({
      user: { ...mockUser, station: { id: 's-1', name: 'Quartermaster', areas: ['inventory'] } } as never,
    });
    mockGetTemplates.mockResolvedValue([template]);
    renderWithRouter(<EquipmentCheckTemplateList />);

    expect(await screen.findByText('Engine 1 Daily')).toBeInTheDocument();
    expect(screen.getByText(/cannot be changed at a shared station/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clone|Delete/ })).not.toBeInTheDocument();
  });

  // A plain <a href> reloaded the whole application to reach a page inside it:
  // the bundle, the session check and every store started over.
  it.each([
    ['Create Template', '/inventory/admin/checklists/templates/new'],
    ['Edit Engine 1 Daily', '/inventory/admin/checklists/templates/tmpl-1'],
  ])('opens %s inside the app', async (name, path) => {
    mockGetTemplates.mockResolvedValue([template]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentCheckTemplateList />);

    await user.click(await screen.findByRole('link', { name }));

    expect(window.location.pathname).toBe(path);
  });

  it('opens Create First Template inside the app', async () => {
    mockGetTemplates.mockResolvedValue([]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentCheckTemplateList />);

    await user.click(await screen.findByRole('link', { name: 'Create First Template' }));

    expect(window.location.pathname).toBe('/inventory/admin/checklists/templates/new');
  });

  // The hand-built h-5 pill was 20px tall to a fingertip; the shared track
  // carries the 44px touch target.
  it('draws the active switch with the shared toggle utilities', async () => {
    mockGetTemplates.mockResolvedValue([template]);
    renderWithRouter(<EquipmentCheckTemplateList />);

    const toggle = await screen.findByRole('switch', { name: 'Engine 1 Daily active' });
    expect(toggle).toHaveClass('toggle-track-sm', 'bg-theme-accent-red');
  });

  const item = (id: string, checkType: string) => ({ id, name: id, checkType });

  it('names the vehicle type and seats in words, and counts only lines a crew answers', async () => {
    mockGetTemplates.mockResolvedValue([
      {
        ...template,
        apparatusType: 'atv',
        assignedPositions: ['ems', 'driver'],
        compartments: [{ id: 'c1', name: 'Bed', items: [item('h', 'header'), item('t', 'text'), item('a', 'count')] }],
      },
    ]);
    renderWithRouter(<EquipmentCheckTemplateList />);

    expect(await screen.findByText('ATV / UTV')).toBeInTheDocument();
    expect(screen.getByText(/^EMT, /)).toBeInTheDocument();
    expect(screen.getByText(/1 compartment, 1 item/)).toBeInTheDocument();
  });

  it('says every template is inactive, not that nothing matched an empty search', async () => {
    mockGetTemplates.mockResolvedValue(
      ['a', 'b', 'c', 'd'].map((id) => ({ ...template, id, name: `List ${id}`, isActive: false }))
    );
    const user = userEvent.setup();
    renderWithRouter(<EquipmentCheckTemplateList />);

    await user.click(await screen.findByRole('checkbox', { name: 'Hide inactive templates' }));
    expect(screen.getByText('Every template is inactive.')).toBeInTheDocument();
    expect(screen.queryByText(/No templates matching/)).not.toBeInTheDocument();
  });
});
