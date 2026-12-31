import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const listEventTaps = vi.fn();
vi.mock('../../services/nfcActivityService', () => ({
  nfcActivityService: { listEventTaps: (...args: unknown[]) => listEventTaps(...args) as unknown },
}));

import { useAuthStore } from '../../stores/authStore';
import { EventCardTapsCard } from './EventCardTapsCard';

const renderCard = () => render(<EventCardTapsCard eventId="e-1" tz="America/New_York" cardsEnabled />);

describe('EventCardTapsCard', () => {
  beforeEach(() => {
    listEventTaps.mockReset();
    listEventTaps.mockResolvedValue({ items: [], total: 0 });
    useAuthStore.setState({ user: { id: 'u1' } as never });
  });

  it("asks for the event's taps", async () => {
    renderCard();
    expect(await screen.findByRole('heading', { name: 'Card taps' })).toBeInTheDocument();
    expect(listEventTaps).toHaveBeenCalledWith('e-1', {}, 25, 0);
  });

  it('is not shown or asked for at a shared station', () => {
    useAuthStore.setState({ user: { id: 'u1', station: { id: 's1', name: 'Hall', areas: ['events'] } } as never });
    const { container } = renderCard();
    expect(container).toBeEmptyDOMElement();
    expect(listEventTaps).not.toHaveBeenCalled();
  });
});
