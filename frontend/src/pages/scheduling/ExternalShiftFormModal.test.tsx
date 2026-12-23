import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const mockGetOptions = vi.fn();
const mockLog = vi.fn();

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getExternalApparatusOptions: (...args: unknown[]) => mockGetOptions(...args) as unknown,
    logExternalShift: (...args: unknown[]) => mockLog(...args) as unknown,
    updateExternalShift: vi.fn(),
  },
}));

// The real control is a date box beside hour and minute lists.
vi.mock('../../components/ux/DateTimeQuarterHour', () => ({
  default: ({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) => (
    <input id={id} aria-label={id} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import { ExternalShiftFormModal } from './ExternalShiftFormModal';

describe('ExternalShiftFormModal', () => {
  beforeEach(() => {
    mockGetOptions.mockReset();
    mockGetOptions.mockResolvedValue({ agencies: [] });
  });

  it('keeps Log shift and Cancel in the pinned footer, outside the scrolling fields', async () => {
    const onClose = vi.fn();
    renderWithRouter(<ExternalShiftFormModal isOpen onClose={onClose} onSaved={vi.fn()} />);

    expect(screen.getByTestId('modal-panel').tagName).toBe('FORM');
    const footer = screen.getByTestId('modal-footer');
    expect(within(footer).getByRole('button', { name: 'Log shift' })).toHaveAttribute('type', 'submit');

    await userEvent.setup().click(within(footer).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('sending an entry again (SCH2-41)', () => {
    const sentIds = () => mockLog.mock.calls.map(([body]) => (body as { client_request_id: string }).client_request_id);

    beforeEach(() => {
      mockLog.mockReset();
      mockLog.mockRejectedValue(new Error('Network Error'));
      mockGetOptions.mockResolvedValue({
        agencies: [{ id: 'ag-1', name: 'County', apparatus: [{ id: 'unit-1', name: 'Engine 42' }] }],
      });
    });

    it('repeats the id for the same entry and takes a new one once it is corrected', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ExternalShiftFormModal isOpen onClose={vi.fn()} onSaved={vi.fn()} />);
      await user.selectOptions(await screen.findByLabelText(/^Department/), 'ag-1');
      await user.selectOptions(screen.getByLabelText(/^Apparatus/), 'unit-1');
      fireEvent.change(screen.getByLabelText('external-shift-start'), { target: { value: '2025-06-03T07:00' } });
      fireEvent.change(screen.getByLabelText('external-shift-end'), { target: { value: '2025-06-03T19:00' } });
      const save = screen.getByRole('button', { name: 'Log shift' });

      await user.click(save);
      await waitFor(() => expect(save).toBeEnabled());
      await user.click(save);
      await waitFor(() => expect(save).toBeEnabled());
      await user.type(screen.getByLabelText(/^Position/), 'Driver');
      await user.click(save);

      const [first, again, corrected] = sentIds();
      expect(first).toMatch(/^[A-Za-z0-9-]{32,}$/);
      expect(again).toBe(first);
      expect(corrected).not.toBe(first);
    });
  });
});
