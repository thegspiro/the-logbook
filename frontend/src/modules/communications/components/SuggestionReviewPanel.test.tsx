import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ReviewSuggestionDetail, ReviewSuggestionSummary } from '../types/suggestions';

const mockList = vi.fn();
const mockGet = vi.fn();
const mockOptions = vi.fn();
const mockForward = vi.fn();
const mockUpdate = vi.fn();
const mockPublish = vi.fn();

vi.mock('../services/suggestionsService', () => ({
  suggestionsService: {
    listForReview: (...args: unknown[]) => mockList(...args) as unknown,
    getForReview: (...args: unknown[]) => mockGet(...args) as unknown,
    getForwardOptions: (...args: unknown[]) => mockOptions(...args) as unknown,
    forward: (...args: unknown[]) => mockForward(...args) as unknown,
    updateDisposition: (...args: unknown[]) => mockUpdate(...args) as unknown,
    publish: (...args: unknown[]) => mockPublish(...args) as unknown,
    getReviewAttachment: vi.fn(),
  },
}));

import SuggestionReviewPanel from './SuggestionReviewPanel';

const summary = (overrides: Partial<ReviewSuggestionSummary> = {}): ReviewSuggestionSummary => ({
  id: 's1',
  boxId: 'b1',
  boxName: 'Complaints',
  title: 'Engine 2 bay door',
  isAnonymous: true,
  submitterName: null,
  disposition: 'new',
  messageCount: 0,
  attachmentCount: 0,
  createdAt: '2026-09-23T12:00:00Z',
  timestampPrecision: 'day',
  viaForward: false,
  ...overrides,
});

const detail = (overrides: Partial<ReviewSuggestionDetail> = {}): ReviewSuggestionDetail => ({
  id: 's1',
  boxId: 'b1',
  boxName: 'Complaints',
  title: 'Engine 2 bay door',
  details: 'It sticks.',
  isAnonymous: true,
  submitterName: null,
  followUpEnabled: false,
  canFollowUp: false,
  disposition: 'new',
  internalNote: null,
  attachments: [],
  messages: [],
  createdAt: '2026-09-23T12:00:00Z',
  timestampPrecision: 'day',
  canForward: true,
  viaForward: false,
  forwards: [],
  timeline: [
    { disposition: 'new', publicResponse: null, createdAt: '2026-09-23T12:00:00Z', timestampPrecision: 'day' },
  ],
  boardEnabled: false,
  canPublish: false,
  voteCount: 0,
  ...overrides,
});

describe('SuggestionReviewPanel forwarding', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockOptions.mockReset();
    mockForward.mockReset();
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    mockGet.mockResolvedValue(detail());
    mockOptions.mockResolvedValue({
      positions: [{ id: 'p1', name: 'Apparatus Officer' }],
      members: [{ id: 'u1', name: 'Drew Member' }],
    });
  });

  it('forwards to the chosen positions and members', async () => {
    mockForward.mockResolvedValue(
      detail({ forwards: [{ id: 'f1', kind: 'position', targetId: 'p1', name: 'Apparatus Officer' }] })
    );
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Forward' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Apparatus Officer' }));
    await user.click(within(dialog).getByRole('button', { name: 'Forward' }));

    expect(mockForward).toHaveBeenCalledWith('s1', { positionIds: ['p1'], memberIds: [] });
    expect(await screen.findByRole('button', { name: 'Withdraw forward to Apparatus Officer' })).toBeInTheDocument();
  });

  it('lets a forward recipient review but not forward or withdraw', async () => {
    mockList.mockResolvedValue({ items: [summary({ viaForward: true })], total: 1 });
    mockGet.mockResolvedValue(
      detail({
        canForward: false,
        viaForward: true,
        forwards: [{ id: 'f1', kind: 'member', targetId: 'me', name: 'Me Member' }],
      })
    );
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    expect(await screen.findByText('Forwarded to you')).toBeInTheDocument();
    expect(await screen.findByText(/was forwarded to you/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Forward' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw forward/ })).not.toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel disposition changes', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockUpdate.mockReset();
    mockList.mockResolvedValue({ items: [summary(), summary({ id: 's2', title: 'Hose tester' })], total: 2 });
    mockGet.mockResolvedValue(detail());
  });

  it('drops a closed submission from the Open list and tells the page', async () => {
    mockUpdate.mockResolvedValue(detail({ disposition: 'accepted' }));
    const onReviewed = vi.fn();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} onReviewed={onReviewed} />);

    const user = userEvent.setup();
    const list = await screen.findByRole('list', { name: 'Submissions' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Disposition' }), 'accepted');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { name: 'Engine 2 bay door' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Submissions' })).getAllByRole('listitem')).toHaveLength(1);
    expect(
      within(screen.getByRole('list', { name: 'Submissions' })).queryByText('Engine 2 bay door')
    ).not.toBeInTheDocument();
    expect(onReviewed).toHaveBeenCalledTimes(1);
  });

  it('keeps a submission listed when only its note changes', async () => {
    mockUpdate.mockResolvedValue(detail({ internalNote: 'Asked the captain' }));
    const onReviewed = vi.fn();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} onReviewed={onReviewed} />);

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Internal note/), 'Asked the captain');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('s1', {
        internalNote: 'Asked the captain',
      })
    );
    expect(within(screen.getByRole('list', { name: 'Submissions' })).getAllByRole('listitem')).toHaveLength(2);
    expect(onReviewed).not.toHaveBeenCalled();
  });
});

describe('SuggestionReviewPanel public response', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockUpdate.mockReset();
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
  });

  it('sends a response with the save and clears the box after', async () => {
    mockGet.mockResolvedValue(detail({ followUpEnabled: true, canFollowUp: true }));
    mockUpdate.mockResolvedValue(detail({ followUpEnabled: true, canFollowUp: true }));
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    const user = userEvent.setup();
    const box = await screen.findByLabelText(/Response to the submitter/);
    await user.type(box, '  We ordered a new seal.  ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('s1', {
        publicResponse: 'We ordered a new seal.',
      })
    );
    await vi.waitFor(() => expect(box).toHaveValue(''));
  });

  it('omits a blank response rather than sending an empty one', async () => {
    mockGet.mockResolvedValue(detail({ followUpEnabled: true, canFollowUp: true }));
    mockUpdate.mockResolvedValue(detail({ followUpEnabled: true, canFollowUp: true }));
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Response to the submitter/), '   ');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('s1', {
        publicResponse: undefined,
      })
    );
  });

  it('offers no response where nobody could read it', async () => {
    mockGet.mockResolvedValue(detail({ followUpEnabled: true, canFollowUp: false }));
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Engine 2 bay door' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Response to the submitter/)).not.toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel idea board', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockPublish.mockReset();
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
  });

  it('publishes a reviewer-written copy, not the submission', async () => {
    mockGet.mockResolvedValue(detail({ boardEnabled: true, canPublish: true }));
    mockPublish.mockResolvedValue(
      detail({
        boardEnabled: true,
        canPublish: true,
        publishedAt: '2026-09-24T10:00:00Z',
        publishedTitle: 'Bay door sensor',
        publishedSummary: 'Fit a sensor so the door stops sticking.',
      })
    );
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Publish to the board' }));
    const dialog = await screen.findByRole('dialog');
    // The summary starts empty: nothing of the original goes out unread.
    expect(within(dialog).getByLabelText('Summary')).toHaveValue('');
    const title = within(dialog).getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Bay door sensor');
    await user.type(within(dialog).getByLabelText('Summary'), 'Fit a sensor so the door stops sticking.');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

    expect(mockPublish).toHaveBeenCalledWith('s1', {
      title: 'Bay door sensor',
      summary: 'Fit a sensor so the door stops sticking.',
    });
    expect(await screen.findByRole('button', { name: 'Edit published copy' })).toBeInTheDocument();
  });

  it('does not let a forward recipient publish', async () => {
    mockGet.mockResolvedValue(detail({ boardEnabled: true, canPublish: false, canForward: false, viaForward: true }));
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    expect(await screen.findByText(/Only the box.s reviewers can publish it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish to the board' })).not.toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel intake answers', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
  });

  it('shows the answers and where the submission was routed from', async () => {
    mockGet.mockResolvedValue(
      detail({
        routedFromBoxName: 'General',
        intakeAnswers: [
          { questionId: 'q1', label: 'Is this a safety concern?', value: 'yes', display: 'Yes' },
          { questionId: 'q2', label: 'Where did it happen?', value: 'Engine 2', display: 'Engine 2' },
        ],
      })
    );
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    expect(await screen.findByText(/Sent here from General/)).toBeInTheDocument();
    expect(screen.getByText('Is this a safety concern?')).toBeInTheDocument();
    expect(screen.getByText('Engine 2')).toBeInTheDocument();
  });

  it('shows nothing extra for a submission without answers', async () => {
    mockGet.mockResolvedValue(detail());
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Engine 2 bay door' })).toBeInTheDocument();
    expect(screen.queryByText(/Sent here from/)).not.toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel save answering after another is opened (MSG2-29)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockUpdate.mockReset();
    mockList.mockResolvedValue({ items: [summary(), summary({ id: 's2', title: 'Hose tester' })], total: 2 });
    mockGet.mockImplementation((id: string) =>
      Promise.resolve(id === 's2' ? detail({ id: 's2', title: 'Hose tester' }) : detail())
    );
  });

  it('keeps the newly opened submission on screen', async () => {
    let resolveSave: (value: ReviewSuggestionDetail) => void = () => undefined;
    mockUpdate.mockImplementation(
      () =>
        new Promise<ReviewSuggestionDetail>((resolve) => {
          resolveSave = resolve;
        })
    );
    const user = userEvent.setup();
    const { rerender } = renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Disposition' }), 'under_review');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    rerender(<SuggestionReviewPanel boxes={[]} selectedId="s2" onSelect={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Hose tester' })).toBeInTheDocument();

    await act(async () => {
      resolveSave(detail({ disposition: 'under_review' }));
      await Promise.resolve();
    });

    expect(screen.getByRole('heading', { name: 'Hose tester' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Engine 2 bay door' })).not.toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel failed load (MSG2-28)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
    mockList.mockRejectedValue(new Error('Network Error'));
  });

  it('offers a retry instead of "No submissions"', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="" onSelect={vi.fn()} />);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No submissions')).not.toBeInTheDocument();

    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    await user.click(retry);

    expect(await screen.findByRole('list', { name: 'Submissions' })).toBeInTheDocument();
  });
});

describe('SuggestionReviewPanel overlapping list loads (MSG2-29)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGet.mockReset();
  });

  it('keeps the list for the current filter when an older answer arrives last', async () => {
    const resolvers = new Map<string, (value: { items: ReviewSuggestionSummary[]; total: number }) => void>();
    mockList.mockImplementation(
      (params: { disposition: string }) =>
        new Promise((resolve) => {
          resolvers.set(params.disposition, resolve);
        })
    );
    const user = userEvent.setup();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="" onSelect={vi.fn()} />);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'accepted');
    await waitFor(() => expect(resolvers.has('accepted')).toBe(true));

    await act(async () => {
      resolvers.get('accepted')?.({ items: [summary({ id: 's3', title: 'Accepted idea' })], total: 1 });
      await Promise.resolve();
    });
    expect(await screen.findByText('Accepted idea')).toBeInTheDocument();
    await act(async () => {
      resolvers.get('open')?.({ items: [summary({ id: 's4', title: 'Open idea' })], total: 1 });
      await Promise.resolve();
    });

    expect(screen.getByText('Accepted idea')).toBeInTheDocument();
    expect(screen.queryByText('Open idea')).not.toBeInTheDocument();
  });

  it('takes a submission out of a list filtered to the status it left', async () => {
    mockGet.mockResolvedValue(detail());
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    mockUpdate.mockResolvedValue(detail({ disposition: 'accepted' }));
    const user = userEvent.setup();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'new');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Disposition' }), 'accepted');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('No submissions')).toBeInTheDocument();
  });

  it('saves only what the reviewer changed, so a stale screen cannot undo another reviewer', async () => {
    mockGet.mockResolvedValue(detail({ internalNote: 'Ask facilities.' }));
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    mockUpdate.mockResolvedValue(detail());
    const user = userEvent.setup();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    await user.clear(await screen.findByLabelText(/Internal note/));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(JSON.parse(JSON.stringify(mockUpdate.mock.calls[0]?.[1]))).toEqual({ internalNote: null });
  });

  it('keeps an edit made the moment the submission appears', async () => {
    mockGet.mockResolvedValue(detail({ internalNote: 'Ask facilities.' }));
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    const edited = new Promise<HTMLElement>((resolve) => {
      const observer = new MutationObserver(() => {
        const field = screen.queryByLabelText(/Internal note/);
        if (!field) return;
        observer.disconnect();
        fireEvent.change(field, { target: { value: 'Ask the chief.' } });
        resolve(field);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);

    const field = await edited;
    await screen.findByRole('button', { name: 'Save' });
    expect(field).toHaveValue('Ask the chief.');
  });

  it('says so when the people to forward to cannot be loaded, and tries again', async () => {
    mockGet.mockResolvedValue(detail());
    mockList.mockResolvedValue({ items: [summary()], total: 1 });
    mockOptions.mockReset();
    mockOptions
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ positions: [], members: [{ id: 'u1', name: 'Drew Member' }] });
    const user = userEvent.setup();
    renderWithRouter(<SuggestionReviewPanel boxes={[]} selectedId="s1" onSelect={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Forward' }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText('Unable to load people to forward to.')).toBeInTheDocument();
    expect(within(dialog).queryByText('Loading…')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /try again/i }));

    expect(await within(dialog).findByRole('checkbox', { name: 'Drew Member' })).toBeInTheDocument();
  });
});
