import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const listFeedback = vi.fn();
vi.mock('../../services/outreachFeedbackServices', () => ({
  outreachFeedbackService: { listFeedback: (...args: unknown[]) => listFeedback(...args) as unknown },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import RequestFeedbackList from './RequestFeedbackList';

const response = (overrides: Record<string, unknown>) => ({
  request_id: 'r1',
  contact_name: 'Priya Natarajan',
  organization_name: 'Willow Creek Preschool',
  outreach_type: 'Station Tour',
  event_date: '2026-11-20T15:00:00Z',
  submitted_at: '2026-11-24T17:00:00Z',
  rating: 5,
  low_rating: false,
  ...overrides,
});

const renderList = (onPeriodChange = vi.fn()) =>
  render(
    <MemoryRouter>
      <RequestFeedbackList period="year" onPeriodChange={onPeriodChange} />
    </MemoryRouter>
  );

describe('RequestFeedbackList', () => {
  beforeEach(() => {
    listFeedback.mockReset();
  });

  it('lists responses in the order the backend sent, flagging the low ones', async () => {
    listFeedback.mockResolvedValue({
      rating_scale_max: 5,
      responses: [
        response({ request_id: 'low', organization_name: 'Troop 12', rating: 2, low_rating: true }),
        response({ request_id: 'good' }),
      ],
    });
    renderList();

    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(2);
    const [first, second] = items;
    expect(within(first ?? document.body).getByText('Troop 12')).toBeInTheDocument();
    expect(within(first ?? document.body).getByText('Low rating')).toBeInTheDocument();
    expect(within(first ?? document.body).getByText('Rated 2 of 5')).toBeInTheDocument();
    expect(within(second ?? document.body).queryByText('Low rating')).not.toBeInTheDocument();
    expect(within(first ?? document.body).getByRole('link')).toHaveAttribute('href', '/events/admin/requests/low');
    expect(screen.getByText('2 responses, 1 with a low rating, listed first')).toBeInTheDocument();
    expect(listFeedback).toHaveBeenCalledWith('year');
  });

  it('says when nothing was received', async () => {
    listFeedback.mockResolvedValue({ rating_scale_max: null, responses: [] });
    renderList();

    expect(await screen.findByText(/No feedback received \(this year\)/)).toBeInTheDocument();
  });

  it('shows an error the list could not load', async () => {
    listFeedback.mockRejectedValue(new Error('Network down'));
    renderList();

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  });

  it('hands a new period to the board', async () => {
    listFeedback.mockResolvedValue({ rating_scale_max: 5, responses: [] });
    const onPeriodChange = vi.fn();
    renderList(onPeriodChange);

    await userEvent.selectOptions(screen.getByLabelText('Period'), 'quarter');

    expect(onPeriodChange).toHaveBeenCalledWith('quarter');
  });
});
