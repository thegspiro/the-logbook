/**
 * App review B17 pass 8 (EV2-56): the RSVP deadline's time selects read
 * "Time hour", like every unnamed picker, and a time picked before a date was
 * dated on the browser's today rather than the department's.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RsvpSection } from './RsvpSection';
import { DEFAULT_FORM_DATA } from '../eventFormConstants';
import type { EventFormModel } from '../useEventFormModel';

type RsvpModel = Pick<
  EventFormModel,
  'formData' | 'update' | 'fieldErrors' | 'rsvpDeadlineRequired' | 'toggleRsvpStatus' | 'tz'
>;

const model = (update: RsvpModel['update']): RsvpModel => ({
  formData: { ...DEFAULT_FORM_DATA, requires_rsvp: true, rsvp_deadline: '' },
  update,
  fieldErrors: {},
  rsvpDeadlineRequired: true,
  toggleRsvpStatus: vi.fn(),
  tz: 'America/New_York',
});

describe('RsvpSection deadline picker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names its time controls after the deadline', () => {
    render(<RsvpSection model={model(vi.fn())} />);

    expect(screen.getByLabelText(/RSVP Deadline/)).toHaveAttribute('type', 'date');
    expect(screen.getByRole('combobox', { name: 'RSVP deadline time hour' })).toBeInTheDocument();
  });

  it("dates a time picked first on the department's today", async () => {
    // 04:30 UTC on 1 January is still 31 December in New York.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T04:30:00Z'));
    const update = vi.fn();
    render(<RsvpSection model={model(update)} />);

    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: /hour$/ }), '9');

    expect(update).toHaveBeenCalledWith({ rsvp_deadline: '2026-12-31T09:00' });
  });
});
