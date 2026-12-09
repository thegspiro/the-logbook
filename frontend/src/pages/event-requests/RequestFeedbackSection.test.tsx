import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getRequestFeedback = vi.fn();
const markFollowedUp = vi.fn();
const clearFollowUp = vi.fn();
const editFollowUpNote = vi.fn();
vi.mock('../../services/outreachFeedbackServices', () => ({
  outreachFeedbackService: {
    getRequestFeedback: (...args: unknown[]) => getRequestFeedback(...args) as unknown,
    markFollowedUp: (...args: unknown[]) => markFollowedUp(...args) as unknown,
    clearFollowUp: (...args: unknown[]) => clearFollowUp(...args) as unknown,
    editFollowUpNote: (...args: unknown[]) => editFollowUpNote(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { ConfirmProvider } from '../../contexts/ConfirmContext';
import RequestFeedbackSection from './RequestFeedbackSection';

const FEEDBACK = {
  rating: 2,
  submitted_at: '2026-11-23T17:00:00Z',
  form_name: 'Outreach feedback',
  answers: [
    { question: 'How did the visit go?', answer: '2' },
    { question: 'What could we do better?', answer: 'Arrive earlier' },
  ],
  sensitive_answers: 1,
  rating_scale_max: 5,
  low_rating: true,
  follow_up: null,
};

const FOLLOWED_UP = {
  ...FEEDBACK,
  follow_up: {
    followed_up_at: '2026-11-25T15:00:00Z',
    followed_up_by_name: 'Sarah Chen',
    note: 'Called the director',
  },
};

const renderSection = () =>
  render(
    <ConfirmProvider>
      <RequestFeedbackSection requestId="r1" />
    </ConfirmProvider>
  );

describe('RequestFeedbackSection', () => {
  beforeEach(() => {
    getRequestFeedback.mockReset();
    markFollowedUp.mockReset();
    clearFollowUp.mockReset();
    editFollowUpNote.mockReset();
  });

  it('shows the rating and each answer, and counts the Sensitive ones', async () => {
    getRequestFeedback.mockResolvedValue(FEEDBACK);
    renderSection();

    expect(await screen.findByText('Rated 2')).toBeInTheDocument();
    expect(screen.getByText('Arrive earlier')).toBeInTheDocument();
    expect(screen.getByText(/1 answer is to a question marked Sensitive/)).toBeInTheDocument();
    expect(getRequestFeedback).toHaveBeenCalledWith('r1');
  });

  it('says so when the requester has not answered', async () => {
    getRequestFeedback.mockResolvedValue(null);
    renderSection();

    expect(await screen.findByText('The requester has not sent feedback.')).toBeInTheDocument();
  });
});

describe('RequestFeedbackSection follow-up', () => {
  beforeEach(() => {
    getRequestFeedback.mockReset();
    markFollowedUp.mockReset();
    clearFollowUp.mockReset();
    editFollowUpNote.mockReset();
  });

  it('marks an open low rating as followed up, with what was done', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FEEDBACK);
    markFollowedUp.mockResolvedValue(FOLLOWED_UP);
    renderSection();

    expect(await screen.findByText('Not yet followed up')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/What was done/), '  Called the director ');
    await user.click(screen.getByRole('button', { name: 'Mark followed up' }));

    expect(markFollowedUp).toHaveBeenCalledWith('r1', 'Called the director');
    expect(await screen.findByText('Followed up')).toBeInTheDocument();
    expect(screen.getByText('Called the director')).toBeInTheDocument();
    expect(screen.getByText(/Sarah Chen/)).toBeInTheDocument();
  });

  it('sends no note when none was written', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FEEDBACK);
    markFollowedUp.mockResolvedValue({ ...FOLLOWED_UP, follow_up: { ...FOLLOWED_UP.follow_up, note: null } });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Mark followed up' }));

    expect(markFollowedUp).toHaveBeenCalledWith('r1', undefined);
  });

  it('clears a mark made in error once confirmed', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    clearFollowUp.mockResolvedValue(FEEDBACK);
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Not followed up after all' }));
    await user.click(await screen.findByRole('button', { name: 'Mark as open' }));

    expect(clearFollowUp).toHaveBeenCalledWith('r1');
    expect(await screen.findByText('Not yet followed up')).toBeInTheDocument();
  });

  it('edits the note on a follow-up, starting from the saved one', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    editFollowUpNote.mockResolvedValue({
      ...FOLLOWED_UP,
      follow_up: { ...FOLLOWED_UP.follow_up, note: 'Called the director and visited' },
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    const box = screen.getByLabelText(/What was done/);
    expect(box).toHaveValue('Called the director');
    await user.type(box, ' and visited ');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(editFollowUpNote).toHaveBeenCalledWith('r1', 'Called the director and visited');
    expect(await screen.findByText('Called the director and visited')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save note' })).not.toBeInTheDocument();
    expect(markFollowedUp).not.toHaveBeenCalled();
  });

  it('sends null to remove the note when the box is emptied', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    editFollowUpNote.mockResolvedValue({ ...FOLLOWED_UP, follow_up: { ...FOLLOWED_UP.follow_up, note: null } });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    await user.clear(screen.getByLabelText(/What was done/));
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(editFollowUpNote).toHaveBeenCalledWith('r1', null);
  });

  it('cancelling an edit keeps the saved note and sends nothing', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    await user.type(screen.getByLabelText(/What was done/), ' typo');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByText('Called the director')).toBeInTheDocument();
    expect(screen.queryByLabelText(/What was done/)).not.toBeInTheDocument();
    expect(editFollowUpNote).not.toHaveBeenCalled();
  });

  it('offers no follow-up on a good rating', async () => {
    getRequestFeedback.mockResolvedValue({ ...FEEDBACK, rating: 5, low_rating: false });
    renderSection();

    expect(await screen.findByText('Rated 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark followed up' })).not.toBeInTheDocument();
  });
});
