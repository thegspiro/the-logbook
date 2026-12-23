/**
 * The requirement form's due-date settings: what is on screen is what is
 * saved, and a setting that needs a value asks for it (application review,
 * 2026-12-23).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '../../contexts/ConfirmContext';

vi.mock('../../hooks/useCourseLibrary', () => ({
  useCourseLibrary: () => ({ courses: [], loading: false, error: null }),
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../services/api', () => ({
  eventService: { getVisibleEventTypesWithCategories: () => Promise.resolve({ membership_types: [] }) },
}));

import { RequirementModal } from './RequirementModal';

const onSave = vi.fn();
const renderModal = () =>
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <RequirementModal requirement={null} categories={[]} onClose={vi.fn()} onSave={onSave} />
      </ConfirmProvider>
    </MemoryRouter>
  );
const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Create Requirement' }));

describe('RequirementModal due dates', () => {
  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const fillBasics = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText(/^Name/), 'Annual Hours');
    await user.type(screen.getByLabelText(/^Required Hours/), '8');
  };

  it('asks for the date a fixed-date requirement is due', async () => {
    const user = userEvent.setup();
    renderModal();
    await fillBasics(user);
    await user.click(screen.getByRole('radio', { name: /^Fixed Date/ }));
    await save(user);

    expect(screen.getByLabelText(/^Due Date/)).toHaveAccessibleDescription(/Choose the date/);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('does not save a due date the form no longer shows', async () => {
    const user = userEvent.setup();
    renderModal();
    await fillBasics(user);
    await user.click(screen.getByRole('radio', { name: /^Fixed Date/ }));
    fireEvent.change(screen.getByLabelText(/^Due Date/), { target: { value: '2027-03-01' } });
    await user.click(screen.getByRole('radio', { name: /^Calendar Period/ }));
    await save(user);

    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ due_date: null, due_date_type: 'calendar_period' });
  });

  it('asks for the months of a rolling period instead of saying every 0 months', async () => {
    const user = userEvent.setup();
    renderModal();
    await fillBasics(user);
    await user.click(screen.getByRole('radio', { name: /^Rolling/ }));
    const months = screen.getByLabelText(/^Rolling Period/);
    await user.clear(months);

    expect(months).toHaveValue(null);
    expect(screen.queryByText(/every 0 months/)).not.toBeInTheDocument();
    await save(user);
    expect(months).toHaveAccessibleDescription(/whole number of months/);
    expect(onSave).not.toHaveBeenCalled();

    await user.type(months, '1');
    expect(screen.getByText(/every month from the last completion/)).toBeInTheDocument();
    await save(user);
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ rolling_period_months: 1 });
  });

  it('undoes what choosing Certification filled in when the type changes again', async () => {
    const user = userEvent.setup();
    renderModal();
    const type = screen.getByLabelText(/^Requirement Type/);
    await user.selectOptions(type, 'certification');
    expect(screen.getByLabelText('Training Type')).toHaveValue('certification');
    expect(screen.getByRole('radio', { name: /^Cert Period/ })).toBeChecked();

    await user.selectOptions(type, 'hours');

    expect(screen.getByLabelText('Training Type')).toHaveValue('');
    expect(screen.getByRole('radio', { name: /^Calendar Period/ })).toBeChecked();
  });

  it("starts a new requirement on the department's year", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Still 2026 in New York.
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    renderModal();

    expect(screen.getByLabelText('Year')).toHaveValue(2026);
  });
});
