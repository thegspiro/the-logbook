/** A member's saved dietary and accessibility needs (owner decision 2026-12-02). */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';

const mockGet = vi.fn();
const mockSet = vi.fn();
vi.mock('../../services/api', () => ({
  userService: {
    getMyEventNeeds: (...a: unknown[]) => mockGet(...a) as unknown,
    setMyEventNeeds: (...a: unknown[]) => mockSet(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { EventNeedsSettings } from './EventNeedsSettings';

describe('EventNeedsSettings', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockSet.mockReset();
    mockGet.mockResolvedValue({ dietary_restrictions: 'Vegetarian', accessibility_needs: null });
    mockSet.mockImplementation((needs: unknown) => Promise.resolve(needs));
  });

  it('shows what is saved and saves a change, a cleared box as null', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventNeedsSettings />);

    const dietary = await screen.findByLabelText(/Dietary restrictions/);
    expect(dietary).toHaveValue('Vegetarian');
    await user.clear(dietary);
    await user.type(screen.getByLabelText(/Accessibility needs/), '  Ramp access ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockSet).toHaveBeenCalledWith({ dietary_restrictions: null, accessibility_needs: 'Ramp access' });
  });

  it('says so when the saved needs cannot be loaded, rather than showing blank boxes', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    renderWithRouter(<EventNeedsSettings />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Dietary restrictions/)).not.toBeInTheDocument();
  });

  // Owner decision 2026-12-03: a member is told who sees these before typing
  // them, and that both are theirs to leave out.
  it('says who sees what is entered, and that sharing it is optional', async () => {
    renderWithRouter(<EventNeedsSettings />);

    const notice = await screen.findByRole('note');
    expect(notice).toHaveTextContent('Shared with the people running an event');
    expect(notice).toHaveTextContent(
      /When you RSVP as going or maybe, what you enter here is shown to the people running/
    );
    expect(notice).toHaveTextContent(/Dietary restrictions are shown only for events that serve food/);
    expect(notice).toHaveTextContent(/Both boxes are optional/);
    // Owner decisions 2026-12-05 and 2026-12-07.
    expect(notice).toHaveTextContent(/Saving here also updates your RSVPs to events that have not ended yet/);
    expect(notice).toHaveTextContent(/stops showing what you entered 30 days after it ends/);
  });
});
