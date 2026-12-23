import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { TrainingRecord } from '../../types/training';

const mockUpdateRecord = vi.fn();
vi.mock('../../services/api', () => ({
  trainingService: { updateRecord: (...args: unknown[]) => mockUpdateRecord(...args) as unknown },
}));
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (...args: unknown[]) => mockToastError(...args) as unknown },
}));

import { EditTrainingRecordModal } from './EditTrainingRecordModal';

const record = (overrides: Partial<TrainingRecord>): TrainingRecord => ({
  id: 'r1',
  organization_id: 'org-1',
  user_id: 'm1',
  course_name: 'Pump Operations',
  training_type: 'continuing_education',
  completion_date: '2026-03-01',
  hours_completed: 2,
  status: 'completed',
  created_at: '2026-03-01T00:00:00Z',
  updated_at: '2026-03-01T00:00:00Z',
  ...overrides,
});

const show = (shown: TrainingRecord) =>
  renderWithRouter(<EditTrainingRecordModal record={shown} onClose={vi.fn()} onSaved={vi.fn()} />);
const open = (overrides: Partial<TrainingRecord>) => show(record(overrides));

describe('EditTrainingRecordModal', () => {
  beforeEach(() => {
    mockUpdateRecord.mockReset();
    mockUpdateRecord.mockResolvedValue(record({}));
    mockToastError.mockReset();
  });

  // Recorded in minutes, 80 minutes is stored as 1.33 hours; a quarter-hour
  // step made the browser refuse to save any other field of that record.
  it('accepts the hours a record already holds', async () => {
    open({ hours_completed: 1.33, credit_hours: 1.33 });
    expect((await screen.findByLabelText<HTMLInputElement>('Hours completed')).validity.valid).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Credit hours').validity.valid).toBe(true);
  });

  it('saves a scheduled class that has no completion date yet', async () => {
    const user = userEvent.setup();
    const { completion_date: _none, ...scheduled } = record({ status: 'scheduled', scheduled_date: '2027-01-10' });
    show({ ...scheduled, hours_completed: 0 });
    await user.clear(await screen.findByLabelText('Course name'));
    await user.type(screen.getByLabelText('Course name'), 'Pump Operations II');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ course_name: 'Pump Operations II', completion_date: null }),
      undefined
    );
  });

  it('still asks for the date of a completed class', async () => {
    const user = userEvent.setup();
    open({});
    await user.clear(await screen.findByLabelText('Completion date'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(mockToastError).toHaveBeenCalledWith('Enter the completion date');
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });
});
