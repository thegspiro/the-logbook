/**
 * The visit cost on a screening record (owner decisions 2026-12-16 to 18).
 *
 * The officer sees the visit's price, can set this one visit's cost and who
 * paid the clinic, and a blank box returns the visit to its price.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ScreeningCharge, ScreeningChargeUpdate, ScreeningRecord } from '../types';

const getRecordCharge = vi.fn<(id: string) => Promise<ScreeningCharge | null>>();
const updateRecordCharge = vi.fn<(id: string, payload: ScreeningChargeUpdate) => Promise<ScreeningCharge>>();
const listSubjects = vi.fn();
vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getRecordCharge: (id: string) => getRecordCharge(id),
    updateRecordCharge: (id: string, payload: ScreeningChargeUpdate) => updateRecordCharge(id, payload),
    listSubjects: () => listSubjects() as unknown,
  },
}));

import { ScreeningChargeSection } from './ScreeningChargeSection';
import { ScreeningRecordForm } from './ScreeningRecordForm';

const charge: ScreeningCharge = {
  screening_record_id: 'rec-1',
  visit_date: '2026-12-01',
  standard_cost: '150.00',
  cost_override: null,
  cost: '150.00',
  paid_by: 'department',
};

const record = (fields: Partial<ScreeningRecord>): ScreeningRecord => ({
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  screening_type: 'physical_exam',
  status: 'passed',
  completed_date: '2026-12-01',
  self_recorded: false,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...fields,
});

const costBox = () => screen.getByRole('textbox', { name: /this visit's cost/i });

describe('ScreeningChargeSection', () => {
  beforeEach(() => {
    getRecordCharge.mockReset();
    getRecordCharge.mockResolvedValue(structuredClone(charge));
    updateRecordCharge.mockReset();
    updateRecordCharge.mockImplementation((_id, payload) =>
      Promise.resolve({
        ...charge,
        cost_override: payload.cost_override ?? null,
        cost: payload.cost_override ?? charge.standard_cost,
        paid_by: payload.paid_by ?? charge.paid_by,
      })
    );
    listSubjects.mockReset();
  });

  it("shows the visit's price", async () => {
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);

    expect(await screen.findByText(/Priced at \$150\.00 when the visit was recorded/)).toBeInTheDocument();
    expect(getRecordCharge).toHaveBeenCalledWith('rec-1');
  });

  it("saves the officer's figure and who paid", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);
    await user.type(await screen.findByRole('textbox', { name: /this visit's cost/i }), '$80.5');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Who paid the clinic' }), 'member');

    await user.click(screen.getByRole('button', { name: 'Save cost' }));

    expect(updateRecordCharge).toHaveBeenCalledWith('rec-1', { cost_override: '80.50', paid_by: 'member' });
    expect(await screen.findByRole('status')).toHaveTextContent('Cost saved: $80.50.');
  });

  it('sends a blank box as null, returning the visit to its price', async () => {
    const user = userEvent.setup();
    getRecordCharge.mockResolvedValue({ ...charge, cost_override: '80.00', cost: '80.00' });
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);
    await user.clear(await screen.findByRole('textbox', { name: /this visit's cost/i }));

    await user.click(screen.getByRole('button', { name: 'Save cost' }));

    expect(updateRecordCharge).toHaveBeenCalledWith('rec-1', { cost_override: null, paid_by: 'department' });
  });

  it('refuses an amount that is not dollars and cents, without saving', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);
    await user.type(await screen.findByRole('textbox', { name: /this visit's cost/i }), '12.345');

    await user.click(screen.getByRole('button', { name: 'Save cost' }));

    expect(costBox()).toHaveAccessibleDescription(/dollars and cents/);
    expect(updateRecordCharge).not.toHaveBeenCalled();
  });

  it('saves on Enter in the cost box rather than submitting the record', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={onSave} onClose={vi.fn()} />);
    await user.type(await screen.findByRole('textbox', { name: /this visit's cost/i }), '90{Enter}');

    expect(updateRecordCharge).toHaveBeenCalledWith('rec-1', { cost_override: '90.00', paid_by: 'department' });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('says so when a recorded visit has no charge yet', async () => {
    getRecordCharge.mockResolvedValue(null);
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);

    expect(await screen.findByText(/Not recorded yet/)).toBeInTheDocument();
  });

  it('reports a cost that could not be saved', async () => {
    const user = userEvent.setup();
    updateRecordCharge.mockRejectedValue(new Error('Network down'));
    renderWithRouter(<ScreeningChargeSection recordId="rec-1" />);
    await screen.findByRole('textbox', { name: /this visit's cost/i });

    await user.click(screen.getByRole('button', { name: 'Save cost' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  });
});

describe('ScreeningRecordForm — visit cost', () => {
  beforeEach(() => {
    getRecordCharge.mockReset();
    getRecordCharge.mockResolvedValue(structuredClone(charge));
    updateRecordCharge.mockReset();
    listSubjects.mockReset();
  });

  it('appears on a saved record that says the visit took place', async () => {
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByRole('group', { name: 'Visit cost' })).toBeInTheDocument();
  });

  it('saves the record but stays open over an unsaved cost change', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={onSave} onClose={vi.fn()} />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who paid the clinic' }), 'member');

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: 'passed' }), { keepOpen: true });
    expect(await screen.findByText(/The visit cost below is not saved yet/)).toBeInTheDocument();
    expect(updateRecordCharge).not.toHaveBeenCalled();
  });

  it('closes as usual when the save waives the visit, which removes its cost', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={onSave} onClose={vi.fn()} />);
    await user.type(await screen.findByRole('textbox', { name: /this visit's cost/i }), '125');
    await user.selectOptions(screen.getByRole('combobox', { name: /status/i }), 'waived');

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: 'waived' }));
    expect(screen.queryByText(/The visit cost below is not saved yet/)).not.toBeInTheDocument();
  });

  it('asks before closing over an unsaved cost change', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={vi.fn()} onClose={onClose} />);
    await user.type(await screen.findByRole('textbox', { name: /this visit's cost/i }), '90');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
  });

  it('saves the record once the cost change is saved', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    updateRecordCharge.mockResolvedValue({ ...charge, paid_by: 'member' });
    renderWithRouter(<ScreeningRecordForm record={record({})} requirements={[]} onSave={onSave} onClose={vi.fn()} />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Who paid the clinic' }), 'member');
    await user.click(screen.getByRole('button', { name: 'Save cost' }));
    await screen.findByRole('status');

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: 'passed' }));
  });

  it.each([
    ['a booking', { status: 'scheduled' as const, completed_date: undefined, scheduled_date: '2099-01-01' }],
    ['a waiver', { status: 'waived' as const }],
    ['a result with no date', { completed_date: undefined }],
  ])('is not offered on %s', (_label, fields) => {
    renderWithRouter(
      <ScreeningRecordForm record={record(fields)} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />
    );

    expect(screen.queryByRole('group', { name: 'Visit cost' })).not.toBeInTheDocument();
    expect(getRecordCharge).not.toHaveBeenCalled();
  });
});
