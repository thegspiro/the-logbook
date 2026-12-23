/**
 * The deadline belongs to the corrective actions: the payload drops it when
 * the actions are blank after trimming, so the dialog must not offer it then
 * either, or a deadline typed under whitespace-only actions vanishes on save.
 */
import { act, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getInspectionsPage: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    createInspection: vi.fn(),
    updateInspection: vi.fn(),
    deleteInspection: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { useInspectionForm } from '../hooks/useInspectionForm';
import InspectionRecordDialog from './InspectionRecordDialog';

describe('InspectionRecordDialog corrective action deadline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderWithActions = (actions: string) => {
    const { result } = renderHook(() => useInspectionForm({ facilityId: 'fac-1' }), {
      wrapper: ConfirmProvider,
    });
    act(() => {
      result.current.setField({ corrective_actions: actions });
    });
    render(<InspectionRecordDialog form={result.current} titleId="t" />, { wrapper: ConfirmProvider });
  };

  it('offers the deadline once there are corrective actions', () => {
    renderWithActions('Replace zone 3 horn');
    expect(screen.getByLabelText(/Corrective Action Deadline/)).toBeInTheDocument();
  });

  it('offers to mark the corrective actions done', () => {
    renderWithActions('Replace zone 3 horn');
    expect(screen.getByRole('checkbox', { name: 'The corrective actions are done' })).not.toBeChecked();
  });

  it('does not offer the deadline when the actions are only spaces', () => {
    renderWithActions('   ');
    expect(screen.queryByLabelText(/Corrective Action Deadline/)).not.toBeInTheDocument();
  });
});
