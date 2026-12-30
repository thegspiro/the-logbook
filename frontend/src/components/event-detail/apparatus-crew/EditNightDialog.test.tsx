/**
 * App review B2 pass 8.
 *
 * - AP2-27: the dialog was always `isDirty`, so closing one nobody had
 *   touched still asked "Discard your changes?".
 * - AP2-28: removing a seat that members had asked for gave no warning; the
 *   save declined their requests without the coordinator being told.
 */

const mockUpdatePlan = vi.fn();
const mockEditorOptions = vi.fn();

vi.mock('../../../services/api', () => ({
  apparatusEventService: {
    updateNightPlan: (...args: unknown[]) => mockUpdatePlan(...args) as unknown,
    getEditorOptions: (...args: unknown[]) => mockEditorOptions(...args) as unknown,
    removePlan: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import {
  ApparatusEventEvocMode,
  ApparatusEventSeatType,
  type CrewBoard,
  type CrewSeat,
} from '../../../types/apparatusEvent';
import EditNightDialog from './EditNightDialog';
import { useAuthStore } from '../../../stores/authStore';
import type { CurrentUser } from '../../../types/auth';

const seat = (id: string, name: string, overrides: Partial<CrewSeat> = {}): CrewSeat => ({
  id,
  name,
  seat_type: ApparatusEventSeatType.GENERAL,
  note: null,
  is_essential: true,
  user_id: null,
  user_name: null,
  assignment_method: null,
  is_me: false,
  checked_in: false,
  requests: [],
  ...overrides,
});

const board = (): CrewBoard => ({
  event_id: 'night-1',
  title: 'Santamobile 2026',
  event_type: 'public_education',
  start_datetime: '2026-12-20T23:00:00Z',
  end_datetime: '2026-12-21T02:00:00Z',
  location: null,
  is_cancelled: false,
  is_draft: false,
  attendance_finalized: false,
  template_id: 'tpl-1',
  template_name: 'Santamobile',
  evoc_mode: ApparatusEventEvocMode.ENFORCE,
  allow_self_signup: true,
  require_signup_approval: true,
  show_on_schedule: true,
  admin_hours_category_id: null,
  admin_hours_category_name: null,
  night_number: 1,
  night_count: 1,
  series: [],
  units: [
    {
      id: 'unit-1',
      apparatus_id: 'engine-1',
      unit_number: 'E1',
      apparatus_name: null,
      required_evoc_level_name: null,
      seats: [
        seat('seat-santa', 'Santa'),
        seat('seat-elf', 'Elf', {
          requests: [{ id: 'req-1', user_id: 'u-1', user_name: 'Kim Ortega', requested_at: '2026-12-01T00:00:00Z' }],
        }),
      ],
    },
  ],
  my_seat_id: null,
  my_request: null,
  can_manage: true,
  can_sign_up: true,
  warnings: [],
  last_seat_call: null,
  last_crew_message: null,
  crew_recipients: 0,
});

const renderDialog = () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderWithRouter(<EditNightDialog board={board()} onClose={onClose} onSaved={onSaved} onRemoved={vi.fn()} />);
  return { onClose, onSaved };
};

describe('EditNightDialog', () => {
  beforeEach(() => {
    mockUpdatePlan.mockReset();
    mockEditorOptions.mockReset();
    mockEditorOptions.mockResolvedValue({ apparatus: [], categories: [], mapped_event_types: ['public_education'] });
    mockUpdatePlan.mockResolvedValue({ ...board(), warnings: [] });
  });

  it('closes an untouched dialog without asking to discard', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Close modal' }));

    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText('Discard your changes?')).not.toBeInTheDocument();
  });

  it('does not offer to relax the driver check at a shared station', () => {
    useAuthStore.setState({ user: { station: { name: 'Hall', areas: ['events'] } } as unknown as CurrentUser });
    try {
      renderDialog();
      expect(screen.getByRole('option', { name: 'Enforce' })).toBeEnabled();
      expect(screen.getByRole('option', { name: 'Warn only' })).toBeDisabled();
      expect(screen.getByRole('option', { name: 'Don’t check' })).toBeDisabled();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  it('asks before discarding a renamed seat', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.type(screen.getByLabelText('Seat 1'), ' Claus');
    await user.click(screen.getByRole('button', { name: 'Close modal' }));

    expect(await screen.findByText('Discard your changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('warns before saving the removal of a seat members asked for', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'Remove seat 2' }));
    await user.click(screen.getByRole('button', { name: 'Save this night' }));

    expect(await screen.findByText(/Kim Ortega/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(mockUpdatePlan).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save this night' }));
    await user.click(await screen.findByRole('button', { name: 'Remove and decline' }));
    await waitFor(() => expect(mockUpdatePlan).toHaveBeenCalled());
  });

  it('saves a removal nobody asked about without a prompt', async () => {
    const user = userEvent.setup();
    const { onSaved } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Remove seat 1' }));
    await user.click(screen.getByRole('button', { name: 'Save this night' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});
