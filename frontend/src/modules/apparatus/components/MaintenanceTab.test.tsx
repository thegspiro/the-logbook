/**
 * App review B2 pass 9:
 * - AP2-40: an open record with no due date read "Due N/A".
 * - AP2-41: the edit and delete icon buttons were ~28px, under the 44px a
 *   phone or touch screen needs.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ApparatusMaintenance } from '../types';

vi.mock('../services/api', () => ({
  apparatusMaintenanceService: { deleteMaintenanceRecord: vi.fn() },
}));
vi.mock('./MaintenanceRecordModal', () => ({ MaintenanceRecordModal: () => null }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ checkPermission: () => true }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { MaintenanceTab } from './MaintenanceTab';

const record = (overrides: Partial<ApparatusMaintenance>): ApparatusMaintenance =>
  ({
    id: 'm-1',
    apparatusId: 'ap-1',
    maintenanceType: { name: 'Pump test' },
    isCompleted: false,
    isOverdue: false,
    dueDate: null,
    scheduledDate: null,
    completedDate: null,
    ...overrides,
  }) as unknown as ApparatusMaintenance;

const renderTab = (records: ApparatusMaintenance[]) =>
  render(
    <MaintenanceTab
      maintenanceRecords={records}
      loadingTab={false}
      timezone="America/New_York"
      apparatusId="ap-1"
      onRefresh={vi.fn()}
    />
  );

describe('MaintenanceTab', () => {
  it('names the scheduled date when an open record has no due date', () => {
    renderTab([record({ scheduledDate: '2030-03-04' })]);
    expect(screen.getByText(/^Scheduled /)).toBeInTheDocument();
    expect(screen.queryByText(/N\/A/)).not.toBeInTheDocument();
  });

  it('says there is no due date when it has neither', () => {
    renderTab([record({})]);
    expect(screen.getByText('No due date')).toBeInTheDocument();
  });

  it('gives the row actions a touch-size target', () => {
    renderTab([record({ dueDate: '2030-03-04' })]);
    expect(screen.getByTitle('Edit record')).toHaveClass('touch-target-phone');
    expect(screen.getByTitle('Delete record')).toHaveClass('touch-target-phone');
  });
});
