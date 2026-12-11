/**
 * The requirement editor's escalation limit: days out of compliance before the
 * chief's monthly email names a member. An edit sends every value it owns, and
 * an emptied box is an explicit null so the stored limit is cleared rather
 * than kept (Pitfall #1).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../contexts/ConfirmContext';

vi.mock('../../hooks/useCourseLibrary', () => ({
  useCourseLibrary: () => ({ courses: [], loading: false, error: null }),
}));

vi.mock('../../services/api', () => ({
  eventService: { getVisibleEventTypesWithCategories: () => Promise.resolve({ membership_types: [] }) },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { RequirementModal } from './RequirementModal';
import type { TrainingRequirement } from '../../types/training';

const LABEL = /^Tell the chief after this many days out of compliance/;

const existing: TrainingRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Hours',
  requirement_type: 'hours',
  source: 'department',
  required_hours: 24,
  frequency: 'annual',
  year: 2026,
  applies_to_all: true,
  due_date_type: 'calendar_period',
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const renderModal = (requirement: TrainingRequirement | null, onSave: () => Promise<void>) =>
  render(
    <ConfirmProvider>
      <RequirementModal requirement={requirement} categories={[]} onClose={vi.fn()} onSave={onSave} />
    </ConfirmProvider>
  );

const savedBody = (onSave: ReturnType<typeof vi.fn>) => (onSave.mock.calls[0] ?? [])[0] as Record<string, unknown>;

describe('RequirementModal escalation limit', () => {
  const onSave = vi.fn();

  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(undefined);
  });

  it('labels the field and explains blank and zero', () => {
    renderModal(existing, onSave);
    const field = screen.getByLabelText(LABEL);
    expect(field).toHaveAccessibleDescription(/Leave blank to never escalate\. 0 means at the next month-end\./);
  });

  it('sends the limit typed into an edit', async () => {
    const user = userEvent.setup();
    renderModal(existing, onSave);

    await user.type(screen.getByLabelText(LABEL), '30');
    await user.click(screen.getByRole('button', { name: 'Update Requirement' }));
    await user.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(savedBody(onSave).escalate_after_days).toBe(30);
  });

  it('sends null when an edit empties the limit', async () => {
    const user = userEvent.setup();
    renderModal({ ...existing, escalate_after_days: 45 }, onSave);

    const field = screen.getByLabelText(LABEL);
    expect(field).toHaveValue(45);
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: 'Update Requirement' }));
    await user.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(savedBody(onSave)).toHaveProperty('escalate_after_days', null);
  });

  it('keeps zero as zero, not as blank', async () => {
    const user = userEvent.setup();
    renderModal(existing, onSave);

    await user.type(screen.getByLabelText(LABEL), '0');
    await user.click(screen.getByRole('button', { name: 'Update Requirement' }));
    await user.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(savedBody(onSave).escalate_after_days).toBe(0);
  });
});
