import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getRequestFeedback = vi.fn();
const markFollowedUp = vi.fn();
const clearFollowUp = vi.fn();
const changeFollowUpNote = vi.fn();
vi.mock('../../services/outreachFeedbackServices', () => ({
  outreachFeedbackService: {
    getRequestFeedback: (...args: unknown[]) => getRequestFeedback(...args) as unknown,
    markFollowedUp: (...args: unknown[]) => markFollowedUp(...args) as unknown,
    clearFollowUp: (...args: unknown[]) => clearFollowUp(...args) as unknown,
    changeFollowUpNote: (...args: unknown[]) => changeFollowUpNote(...args) as unknown,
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
    changeFollowUpNote.mockReset();
  });

  it('shows the rating and each answer, and counts the Sensitive ones', async () => {
    getRequestFeedback.mockResolvedValue(FEEDBACK);
    renderSection();

    expect(await screen.findByText('Rated 2 of 5')).toBeInTheDocument();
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
    changeFollowUpNote.mockReset();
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

  it('changes the note on a follow-up, keeping who and when', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    changeFollowUpNote.mockResolvedValue({
      ...FOLLOWED_UP,
      follow_up: { ...FOLLOWED_UP.follow_up, note: 'Called the director and sent a letter' },
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    const box = screen.getByLabelText(/What was done/);
    expect(box).toHaveValue('Called the director');
    await user.type(box, ' and sent a letter ');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(changeFollowUpNote).toHaveBeenCalledWith('r1', 'Called the director and sent a letter');
    expect(await screen.findByText('Called the director and sent a letter')).toBeInTheDocument();
    expect(screen.getByText(/Sarah Chen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save note' })).not.toBeInTheDocument();
  });

  it('sends an explicit null to remove the note when the box is emptied', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    changeFollowUpNote.mockResolvedValue({ ...FOLLOWED_UP, follow_up: { ...FOLLOWED_UP.follow_up, note: null } });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    await user.clear(screen.getByLabelText(/What was done/));
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    // null, not undefined: undefined drops the key from the JSON, and on an
    // update an omitted key means "leave it alone" (CLAUDE.md pitfall #1).
    expect(changeFollowUpNote).toHaveBeenCalledWith('r1', null);
    expect(await screen.findByRole('button', { name: 'Add a note' })).toBeInTheDocument();
  });

  it('leaves the note as it was when the edit is cancelled', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    await user.type(screen.getByLabelText(/What was done/), ' typed by mistake');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(changeFollowUpNote).not.toHaveBeenCalled();
    expect(screen.getByText('Called the director')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit note' }));
    expect(screen.getByLabelText(/What was done/)).toHaveValue('Called the director');
  });

  it('keeps the edit open with what was typed when the save fails', async () => {
    const user = userEvent.setup();
    getRequestFeedback.mockResolvedValue(FOLLOWED_UP);
    changeFollowUpNote.mockRejectedValue(new Error('Network down'));
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit note' }));
    await user.type(screen.getByLabelText(/What was done/), ' again');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(await screen.findByLabelText(/What was done/)).toHaveValue('Called the director again');
  });

  it('offers no follow-up on a good rating', async () => {
    getRequestFeedback.mockResolvedValue({ ...FEEDBACK, rating: 5, low_rating: false });
    renderSection();

    expect(await screen.findByText('Rated 5 of 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark followed up' })).not.toBeInTheDocument();
  });
});
