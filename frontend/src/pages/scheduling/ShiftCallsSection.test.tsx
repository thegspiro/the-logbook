/**
 * The write affordances here are gated on the department's call-tracking mode,
 * not only on the viewer's permission. The backend has always refused
 * `create_shift_call` / `update_shift_call` outside `detailed` mode; before the
 * gate this component still rendered its Log Call button to a count-only
 * department, so the only way to discover the refusal was a red toast after
 * typing out an incident.
 *
 * Reading and deleting stay available on purpose, and that is asserted here
 * rather than left to review: rows written before a mode switch are the
 * department's history, so they must remain visible and must remain clearable.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../contexts/ConfirmContext';

const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
    success: (...a: unknown[]): void => {
      mockToastSuccess(...a);
    },
  },
}));

const mockGetShiftCalls = vi.fn();
const mockCreateCall = vi.fn();
const mockUpdateCall = vi.fn();
const mockDeleteCall = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getShiftCalls: (...a: unknown[]) => mockGetShiftCalls(...a) as unknown,
    createCall: (...a: unknown[]) => mockCreateCall(...a) as unknown,
    updateCall: (...a: unknown[]) => mockUpdateCall(...a) as unknown,
    deleteCall: (...a: unknown[]) => mockDeleteCall(...a) as unknown,
    getFeatureSettings: () =>
      Promise.resolve({
        call_tracking: {
          mode: 'detailed',
          call_types: [
            { slug: 'fire', label: 'Fire', active: true },
            { slug: 'mva', label: 'Motor Vehicle Accident', active: true },
            { slug: 'brush', label: 'Brush Fire', active: false },
          ],
        },
      }),
  },
}));

import { ShiftCallsSection } from './ShiftCallsSection';

const call = {
  id: 'call-1',
  shift_id: 'shift-1',
  incident_type: 'structure fire',
  incident_number: 'CAD-9',
  dispatched_at: null,
  on_scene_at: null,
  cleared_at: null,
  cancelled_en_route: false,
  medical_refusal: false,
  responding_members: [],
  notes: null,
};

const renderSection = (props: { canManage?: boolean; canLog?: boolean } = {}) =>
  render(
    <ConfirmProvider>
      <ShiftCallsSection shiftId="shift-1" canManage={props.canManage ?? true} canLog={props.canLog ?? true} tz="UTC" />
    </ConfirmProvider>
  );

describe('ShiftCallsSection', () => {
  // Per CLAUDE.md #28: state the implementation this block depends on rather
  // than inheriting whatever ran last, and reset before installing it.
  beforeEach(() => {
    mockGetShiftCalls.mockReset();
    mockGetShiftCalls.mockResolvedValue([]);
    mockCreateCall.mockReset();
    mockUpdateCall.mockReset();
    mockDeleteCall.mockReset();
  });

  describe('when the department logs individual calls', () => {
    it('offers Log Call', async () => {
      renderSection({ canLog: true });
      expect(await screen.findByRole('button', { name: /log call/i })).toBeInTheDocument();
    });

    it('offers Edit on a recorded call', async () => {
      mockGetShiftCalls.mockResolvedValue([call]);
      renderSection({ canLog: true });
      expect(await screen.findByRole('button', { name: /edit call/i })).toBeInTheDocument();
    });
  });

  describe('when the department does not log individual calls', () => {
    it('does not offer Log Call', async () => {
      mockGetShiftCalls.mockResolvedValue([call]);
      renderSection({ canLog: false });
      // Wait for the row, so "absent" is a decision this component made and
      // not merely the loading state that precedes every render.
      expect(await screen.findByText('structure fire')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /log call/i })).not.toBeInTheDocument();
    });

    it('does not offer Edit, but still offers Remove', async () => {
      mockGetShiftCalls.mockResolvedValue([call]);
      renderSection({ canLog: false });
      expect(await screen.findByRole('button', { name: /remove call/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /edit call/i })).not.toBeInTheDocument();
    });

    it('says why logging is unavailable rather than just dropping the button', async () => {
      mockGetShiftCalls.mockResolvedValue([call]);
      renderSection({ canLog: false });
      expect(await screen.findByText(/no longer logs individual calls/i)).toBeInTheDocument();
    });

    it('renders nothing at all when there is no history to show', async () => {
      mockGetShiftCalls.mockResolvedValue([]);
      const { container } = renderSection({ canLog: false });
      // A count-only department should not carry an empty "Calls" heading on
      // every shift panel its officers open.
      await waitFor(() => expect(container).toBeEmptyDOMElement());
    });
  });

  describe('when the viewer cannot manage the shift', () => {
    it('shows the calls read-only even with logging on', async () => {
      mockGetShiftCalls.mockResolvedValue([call]);
      renderSection({ canManage: false, canLog: true });
      expect(await screen.findByText('structure fire')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /log call/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /remove call/i })).not.toBeInTheDocument();
    });
  });
});

describe('ShiftCallsSection — the incident type comes from the department list', () => {
  beforeEach(() => {
    mockGetShiftCalls.mockReset();
    mockGetShiftCalls.mockResolvedValue([]);
    mockCreateCall.mockReset();
    mockCreateCall.mockResolvedValue({ ...call, incident_type: 'Motor Vehicle Accident' });
  });

  it('offers the active types and stores the chosen label', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /log call/i }));

    const select = screen.getByLabelText(/Incident Type/);
    expect(await screen.findByRole('option', { name: 'Motor Vehicle Accident' })).toBeInTheDocument();
    // Retired: not offered for a new call.
    expect(screen.queryByRole('option', { name: 'Brush Fire' })).not.toBeInTheDocument();

    await user.selectOptions(select, 'Motor Vehicle Accident');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      expect(mockCreateCall).toHaveBeenCalledWith(
        'shift-1',
        expect.objectContaining({ incident_type: 'Motor Vehicle Accident' })
      );
    });
  });

  it('keeps the wording of a call logged before the picker when editing it', async () => {
    mockGetShiftCalls.mockResolvedValue([call]);
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /edit call/i }));

    expect(screen.getByLabelText(/Incident Type/)).toHaveValue('structure fire');
  });
});

describe('ShiftCallsSection — clearing a field on edit', () => {
  const recorded = {
    ...call,
    incident_number: 'CAD-9',
    dispatched_at: '2026-01-01T10:00:00Z',
    cleared_at: '2026-01-01T11:00:00Z',
    notes: 'Mutual aid from Station 4',
  };

  beforeEach(() => {
    mockGetShiftCalls.mockReset();
    mockGetShiftCalls.mockResolvedValue([recorded]);
    mockCreateCall.mockReset();
    mockCreateCall.mockResolvedValue(recorded);
    mockUpdateCall.mockReset();
    mockUpdateCall.mockResolvedValue(recorded);
  });

  it('sends null for every emptied optional field, so the clear persists', async () => {
    // The update endpoint reads exclude_unset: an omitted key keeps the stored
    // value, so an emptied incident number came back after a success toast.
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /edit call/i }));

    await user.clear(screen.getByLabelText('Incident #'));
    fireEvent.change(screen.getByLabelText('Dispatched'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Cleared'), { target: { value: '' } });
    await user.clear(screen.getByLabelText('Notes'));
    await user.click(screen.getByRole('button', { name: 'Update Call' }));

    await waitFor(() => {
      expect(mockUpdateCall).toHaveBeenCalledWith(
        'call-1',
        expect.objectContaining({ incident_number: null, dispatched_at: null, cleared_at: null, notes: null })
      );
    });
  });

  it('still omits blank fields when logging a new call', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /log call/i }));
    await user.selectOptions(screen.getByLabelText(/Incident Type/), 'Fire');
    await user.click(screen.getByRole('button', { name: 'Save Call' }));

    await waitFor(() => expect(mockCreateCall).toHaveBeenCalled());
    const payload = mockCreateCall.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.incident_number).toBeUndefined();
    expect(payload.notes).toBeUndefined();
    expect(payload.dispatched_at).toBeUndefined();
    expect(payload.cleared_at).toBeUndefined();
  });
});

describe('ShiftCallsSection — removing a call', () => {
  // A one-tap delete took a logged incident off the shift's count with no way
  // back. It now asks first, and a refusal (a finalized shift) says why.
  beforeEach(() => {
    mockGetShiftCalls.mockReset();
    mockGetShiftCalls.mockResolvedValue([call]);
    mockDeleteCall.mockReset();
    mockDeleteCall.mockResolvedValue(undefined);
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  it('asks first, naming the call', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /remove call/i }));

    expect(await screen.findByText(/Remove the structure fire #CAD-9 call from this shift\?/)).toBeInTheDocument();
    expect(mockDeleteCall).not.toHaveBeenCalled();
  });

  it('does nothing when the officer keeps it', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /remove call/i }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep it' })).not.toBeInTheDocument());
    expect(mockDeleteCall).not.toHaveBeenCalled();
    expect(screen.getByText('structure fire')).toBeInTheDocument();
  });

  it('removes it once confirmed', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /remove call/i }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(mockDeleteCall).toHaveBeenCalledWith('call-1'));
    expect(mockToastSuccess).toHaveBeenCalledWith('Call removed');
  });

  it("shows the server's reason when the removal is refused", async () => {
    mockDeleteCall.mockRejectedValue({
      response: {
        status: 400,
        data: { detail: 'Cannot remove a call from a finalized shift. Reopen the shift first.' },
      },
    });
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /remove call/i }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'Cannot remove a call from a finalized shift. Reopen the shift first.'
      )
    );
  });
});

// A refused load (a 403 for a shift the member may not view, a 500) left the
// list empty, and the section said "No calls logged for this shift." — a
// claim about the shift it had no grounds for.
describe('ShiftCallsSection — a load that failed', () => {
  beforeEach(() => {
    mockGetShiftCalls.mockReset();
    mockGetShiftCalls.mockRejectedValue({
      response: { status: 403, data: { detail: 'You are not eligible to view this shift' } },
    });
    mockToastError.mockReset();
  });

  it('says the calls could not be loaded instead of that none are logged', async () => {
    renderSection({ canLog: true });
    expect(await screen.findByText(/calls could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No calls logged for this shift.')).not.toBeInTheDocument();
  });

  // Reading and writing are authorized differently: the list needs a
  // scheduling grant, while logging a call also admits the shift's named
  // officer. A refused list says nothing about whether a write is allowed.
  it('still offers Log Call to someone who may write', async () => {
    renderSection({ canManage: true, canLog: true });
    expect(await screen.findByText(/calls could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log call/i })).toBeInTheDocument();
  });

  it('still says so in a department that no longer logs calls', async () => {
    renderSection({ canLog: false });
    expect(await screen.findByText(/calls could not be loaded/i)).toBeInTheDocument();
  });

  // Calls are shown to the crew, the shift's officer and scheduling
  // administrators. For anyone else it is a rule, not a failure to report.
  it('is left out, without an error, for someone the calls are not shown to', async () => {
    renderSection({ canManage: false, canLog: true });
    await waitFor(() => expect(screen.queryByText(/calls/i)).not.toBeInTheDocument());
    expect(mockGetShiftCalls).toHaveBeenCalledWith('shift-1');
    expect(mockToastError).not.toHaveBeenCalled();
  });

  // The panel around this section reports the same refusal for the shift. The
  // two toasts share an id so react-hot-toast shows the refusal once.
  it('reports the failure under the shift-wide load toast id', async () => {
    renderSection({ canLog: true });
    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(mockToastError).toHaveBeenCalledWith('You are not eligible to view this shift', {
      id: 'shift-load:shift-1',
    });
  });
});
