/** The organizer's switch for asking about food (owner decision 2026-12-02). */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RsvpSection } from './RsvpSection';
import { DEFAULT_FORM_DATA } from '../eventFormConstants';
import type { EventFormModel } from '../useEventFormModel';

const model = (update = vi.fn()) =>
  ({
    formData: { ...DEFAULT_FORM_DATA },
    update,
    fieldErrors: {},
    rsvpDeadlineRequired: false,
    toggleRsvpStatus: vi.fn(),
    tz: 'UTC',
  }) as unknown as Pick<
    EventFormModel,
    'formData' | 'update' | 'fieldErrors' | 'rsvpDeadlineRequired' | 'toggleRsvpStatus' | 'tz'
  >;

describe('RsvpSection dietary switch', () => {
  it('is off for a new event and turns on', async () => {
    const update = vi.fn();
    render(<RsvpSection model={model(update)} />);

    const box = screen.getByLabelText(/Ask about dietary restrictions/);
    expect(box).not.toBeChecked();
    await userEvent.setup().click(box);

    expect(update).toHaveBeenCalledWith({ ask_dietary_restrictions: true });
  });
});
