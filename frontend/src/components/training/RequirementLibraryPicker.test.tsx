import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RequirementLibraryPicker } from './RequirementLibraryPicker';
import type { TrainingRequirementEnhanced } from '../../types/training';

const requirement = (overrides: Partial<TrainingRequirementEnhanced>): TrainingRequirementEnhanced =>
  ({
    id: 'r1',
    name: 'Live Fire',
    requirement_type: 'hours',
    frequency: 'annual',
    active: true,
    ...overrides,
  }) as TrainingRequirementEnhanced;

const renderPicker = (overrides: Partial<TrainingRequirementEnhanced>) =>
  render(
    <RequirementLibraryPicker idPrefix="t" requirements={[requirement(overrides)]} selectedId="" onChange={vi.fn()} />
  );

describe('RequirementLibraryPicker summary line', () => {
  // "biannual" is stored for a two-year cycle; printed raw it reads as twice a year.
  it('says how often as the requirement form does', () => {
    renderPicker({ frequency: 'biannual', required_hours: 1 });
    expect(screen.getByText('Training hours · 1 hr · Every 2 years')).toBeInTheDocument();
  });

  it('counts one of a thing as one', () => {
    renderPicker({
      requirement_type: 'shifts',
      required_shifts: 1,
      checklist_items: [{ id: 'i1', text: 'Read the SOP', member_visible: true }],
      recency_days: 1,
    });
    expect(screen.getByText('Shifts · 1 shift · 1 item · Annual · within the last 1 day')).toBeInTheDocument();
  });
});
