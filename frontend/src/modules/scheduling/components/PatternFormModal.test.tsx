import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import PatternFormModal from './PatternFormModal';
import { emptyPatternForm, patternToFormData } from './shiftTemplateTypes';
import type { PatternFormData, ShiftTemplate } from './shiftTemplateTypes';

const templates = [
  { id: 'tpl-1', name: 'Day Shift', start_time_of_day: '08:00', end_time_of_day: '20:00' },
] as ShiftTemplate[];

const storedPattern: PatternFormData = {
  ...emptyPatternForm,
  name: '24/48 Rotation',
  description: 'A/B/C platoons',
  pattern_type: 'platoon',
  template_id: 'tpl-1',
  days_on: '1',
  days_off: '2',
  start_date: '2026-01-01',
  end_date: '2026-12-31',
};

describe('PatternFormModal payload', () => {
  const onSubmit = vi.fn<(data: Record<string, unknown>, options?: { keepOpen?: boolean }) => Promise<void>>();

  // Reset before installing the default, so no override leaks between tests
  // (CLAUDE.md pitfall #28).
  beforeEach(() => {
    onSubmit.mockReset();
    onSubmit.mockResolvedValue(undefined);
  });

  it('sends null for every cleared optional field when editing, so the clear persists', async () => {
    // The update endpoint reads exclude_unset: an omitted key keeps the stored
    // value, so "No template" or an emptied end date snapped back after save.
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={storedPattern}
        title="Edit Pattern"
        templates={templates}
      />
    );

    await user.clear(screen.getByLabelText('Description'));
    await user.selectOptions(screen.getByLabelText('Shift Template'), '');
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      name: '24/48 Rotation',
      pattern_type: 'platoon',
      start_date: '2026-01-01',
      description: null,
      template_id: null,
      rotation_days: 3,
      days_on: 1,
      days_off: 2,
      end_date: null,
    });
  });

  it('keeps no days off, and refuses a rotation with a blank', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={storedPattern}
        title="Edit Pattern"
        templates={templates}
      />
    );

    const daysOff = screen.getByLabelText(/^Days Off/);
    await user.clear(daysOff);
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));
    expect(screen.getByText('Enter a whole number of 0 or more.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(daysOff, '0');
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ days_on: 1, days_off: 0, rotation_days: 1 }));
  });

  it('does not offer days on and off for a cycle stored day by day', async () => {
    // Generation follows the stored days, so numbers typed here changed nothing.
    const user = userEvent.setup();
    const kelly = patternToFormData({
      name: 'Kelly',
      pattern_type: 'platoon',
      start_date: '2026-01-01',
      schedule_config: { cycle_pattern: ['on', 'off', 'on', 'off', 'on', 'off', 'off', 'off', 'off'] },
    });
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={kelly}
        title="Edit Pattern"
        templates={templates}
      />
    );

    expect(screen.queryByLabelText(/^Days On/)).not.toBeInTheDocument();
    expect(screen.getByText(/This pattern's 9-day cycle stays as it is here/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('days_on');
  });

  it('sends the values unchanged when editing without clearing anything', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={storedPattern}
        title="Edit Pattern"
        templates={templates}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        description: 'A/B/C platoons',
        template_id: 'tpl-1',
        rotation_days: 3,
        days_on: 1,
        days_off: 2,
        end_date: '2026-12-31',
      })
    );
  });

  it('omits blank optional fields when creating', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal isOpen onClose={vi.fn()} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

    await user.type(screen.getByLabelText(/^Name/), 'Daily Days');
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-02-01' } });
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0] ?? {};
    for (const key of ['description', 'template_id', 'rotation_days', 'days_on', 'days_off', 'end_date']) {
      expect(payload[key]).toBeUndefined();
    }
  });

  it('offers no weekly or custom type for a new pattern', () => {
    // This form has no weekday or date fields, so a weekly or custom pattern
    // saved from it carried no schedule_config and generated no shifts.
    renderWithRouter(
      <PatternFormModal isOpen onClose={vi.fn()} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

    const values = Array.from(
      screen.getByLabelText<HTMLSelectElement>(/^Pattern Type/).options,
      (option) => option.value
    );
    expect(values).toEqual(['daily', 'platoon']);
  });

  it('says a weekly pattern keeps its days here and points to New Pattern, not to the tab it is on', () => {
    // The form opens only from the Patterns tab's Edit, so a link to "the
    // Patterns tab" led nowhere. What the hint has to say is that this form
    // cannot change the days or dates.
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={{ ...storedPattern, pattern_type: 'weekly' }}
        title="Edit Pattern"
        templates={templates}
      />
    );

    expect(
      screen.getByText(
        "A weekly pattern's days and a custom pattern's dates stay as they are here. To change them, make a new pattern with New Pattern."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Patterns tab' })).not.toBeInTheDocument();
  });

  it('keeps a stored weekly pattern weekly when it is edited here', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={onSubmit}
        initialData={{ ...storedPattern, pattern_type: 'weekly' }}
        title="Edit Pattern"
        templates={templates}
      />
    );

    const select = screen.getByLabelText<HTMLSelectElement>(/^Pattern Type/);
    expect(select.value).toBe('weekly');
    expect(Array.from(select.options, (option) => option.value)).toEqual(['daily', 'weekly', 'platoon']);

    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ pattern_type: 'weekly' }));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('schedule_config');
  });
});

// A template that shifts or patterns still use is deactivated rather than
// deleted. It stays selected on a pattern that already names it, and is not
// offered to any other.
describe('PatternFormModal deactivated templates', () => {
  const withRetired = [
    ...templates,
    { id: 'tpl-old', name: 'Old Night Shift', start_time_of_day: '20:00', end_time_of_day: '08:00', is_active: false },
  ] as ShiftTemplate[];

  it('does not offer a deactivated template to a new pattern', () => {
    renderWithRouter(
      <PatternFormModal isOpen onClose={vi.fn()} onSubmit={vi.fn()} title="Create Pattern" templates={withRetired} />
    );

    expect(screen.getByRole('option', { name: /Day Shift/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Old Night Shift/ })).not.toBeInTheDocument();
  });

  it('keeps a deactivated template selected on a pattern that names it', () => {
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        initialData={{ ...storedPattern, template_id: 'tpl-old' }}
        title="Edit Pattern"
        templates={withRetired}
      />
    );

    expect(screen.getByLabelText('Shift Template')).toHaveValue('tpl-old');
  });
});

// Forms review F-3: the dialog leaned on the browser's own `required` bubble,
// which vanishes after a moment and names nothing the member can come back to.
describe('PatternFormModal validation', () => {
  const onSubmit = vi.fn<(data: Record<string, unknown>, options?: { keepOpen?: boolean }) => Promise<void>>();

  beforeEach(() => {
    onSubmit.mockReset();
    onSubmit.mockResolvedValue(undefined);
  });

  const renderCreate = () =>
    renderWithRouter(
      <PatternFormModal isOpen onClose={vi.fn()} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

  it('names each missing field on the field and focuses the first', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    const name = screen.getByLabelText(/^Name/);
    expect(name).toHaveAccessibleDescription('Enter a name for the pattern.');
    expect(name).toHaveFocus();
    expect(screen.getByLabelText(/^Start Date/)).toHaveAccessibleDescription('Choose the date the pattern starts.');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses an end date before the start date', async () => {
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText(/^Name/), 'Daily Days');
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2026-01-01' } });
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    expect(screen.getByLabelText('End Date')).toHaveAccessibleDescription(
      'The end date must be on or after the start date.'
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('puts a server refusal on the field it names, and keeps the dialog open', async () => {
    onSubmit.mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'name', message: 'A pattern with this name already exists.' }], code: 'LB-VAL-001' },
      },
    });
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(
      <PatternFormModal isOpen onClose={onClose} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

    await user.type(screen.getByLabelText(/^Name/), 'Daily Days');
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-02-01' } });
    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    const name = screen.getByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveAccessibleDescription('A pattern with this name already exists.'));
    expect(name).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('PatternFormModal errors and leaving', () => {
  const onSubmit = vi.fn<(data: Record<string, unknown>, options?: { keepOpen?: boolean }) => Promise<void>>();

  beforeEach(() => {
    onSubmit.mockReset();
    onSubmit.mockResolvedValue(undefined);
  });

  it('puts a server refusal on the field it names and leaves the dialog open', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    onSubmit.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'start_date', message: 'Invalid date format.' }] } },
    });
    renderWithRouter(
      <PatternFormModal isOpen onClose={onClose} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-02-01' } });
    // Enter in a field submits: the dialog is a real form (forms review F-7).
    await user.type(screen.getByLabelText(/^Name/), 'Daily Days{Enter}');

    const start = screen.getByLabelText(/^Start Date/);
    await waitFor(() => expect(start).toHaveAccessibleDescription('Invalid date format.'));
    expect(start).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText(/start_date/)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('on edit saves the rest without a refused field and stays open with it flagged', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    onSubmit
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'end_date', message: 'Invalid date format.' }] } },
      })
      .mockResolvedValue(undefined);
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        initialData={storedPattern}
        title="Edit Pattern"
        templates={templates}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    const end = screen.getByLabelText(/^End Date/);
    await waitFor(() => expect(end).toHaveAccessibleDescription('Invalid date format.'));
    expect(onSubmit).toHaveBeenCalledTimes(2);
    const [rest, options] = onSubmit.mock.calls[1] ?? [];
    expect(rest && 'end_date' in rest).toBe(false);
    expect(rest?.name).toBe('24/48 Rotation');
    expect(options).toEqual({ keepOpen: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says on the field what a new pattern is missing, and saves nothing', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <PatternFormModal isOpen onClose={vi.fn()} onSubmit={onSubmit} title="Create Pattern" templates={templates} />
    );

    await user.click(screen.getByRole('button', { name: 'Save Pattern' }));

    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter a name for the pattern.');
    expect(screen.getByLabelText(/^Name/)).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Start Date/)).toHaveAccessibleDescription('Choose the date the pattern starts.');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('asks before Escape discards a changed pattern', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithRouter(
      <PatternFormModal
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        initialData={storedPattern}
        title="Edit Pattern"
        templates={templates}
      />
    );

    await user.type(screen.getByLabelText(/^Name/), ' (2027)');
    await user.keyboard('{Escape}');

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('24/48 Rotation (2027)');
  });
});
