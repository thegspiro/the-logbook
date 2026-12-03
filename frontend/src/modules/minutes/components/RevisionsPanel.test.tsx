import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';

const mockRevisions = vi.fn();
const mockVerify = vi.fn();

vi.mock('../services/api', () => ({
  minutesService: {
    getRevisions: (...a: unknown[]) => mockRevisions(...a) as unknown,
    verify: (...a: unknown[]) => mockVerify(...a) as unknown,
  },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import { RevisionsPanel } from './RevisionsPanel';
import { renderWithRouter } from '../../../test/utils';

const v2 = {
  id: 'r2',
  minutes_id: 'm1',
  version: 2,
  content_hash: 'c'.repeat(64),
  approved_by_name: 'Casey Chief',
  submitted_by_name: 'Sam Secretary',
  approved_at: '2026-10-05T12:00:00Z',
  superseded_at: null,
};
const v1 = {
  id: 'r1',
  minutes_id: 'm1',
  version: 1,
  content_hash: 'a'.repeat(64),
  approved_by_name: 'Casey Chief',
  approved_at: '2026-10-02T12:00:00Z',
  superseded_at: '2026-10-03T12:00:00Z',
  superseded_by_name: 'Sam Secretary',
  superseded_reason: 'The location was recorded wrongly',
};

describe('RevisionsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRevisions.mockReset();
    mockVerify.mockReset();
    mockRevisions.mockResolvedValue([v2, v1]);
    mockVerify.mockResolvedValue({ verified: true, version: 2, changed: [], detail: 'ok' });
  });

  it('confirms approved minutes match the version in force', async () => {
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByText('These minutes match version 2 as it was approved.')).toBeInTheDocument();
    expect(screen.getByText('In force')).toBeInTheDocument();
    expect(screen.getByText(/Approved .* by Casey Chief · submitted by Sam Secretary/)).toBeInTheDocument();
    expect(screen.getByText(`SHA-256 ${'c'.repeat(64)}`)).toBeInTheDocument();
  });

  it('keeps the replaced version with who reopened it and why', async () => {
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByText('Replaced')).toBeInTheDocument();
    expect(screen.getByText(/Reopened .* by Sam Secretary: The location was recorded wrongly/)).toBeInTheDocument();
  });

  it('names what changed when the record no longer matches', async () => {
    mockVerify.mockResolvedValue({
      verified: false,
      version: 2,
      changed: ['location', 'attendees'],
      detail: 'Differs from version 2 as approved.',
    });
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByText('These minutes no longer match version 2 as it was approved.')).toBeInTheDocument();
    expect(screen.getByText('Changed since approval: location, attendance.')).toBeInTheDocument();
  });

  // App review B6 pass 7, MM7-3: a failed load set the list empty, and on
  // approved minutes the panel then said "No approved version is on file yet",
  // a false statement about the record.
  it('says the versions could not be loaded rather than that none exist', async () => {
    mockRevisions.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The approved versions could not be loaded.');
    expect(screen.queryByText('No approved version is on file yet.')).not.toBeInTheDocument();
  });

  // MM7-4: two kinds of change the snapshot hashes had no label, so the
  // notice read "Changed since approval: closed_sessions".
  it('says a refresh failed when it keeps the versions it already showed', async () => {
    const view = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    expect(await screen.findByText('Replaced')).toBeInTheDocument();

    mockRevisions.mockRejectedValue(new Error('Server error'));
    view.rerender(<RevisionsPanel minutesId="m1" status="approved" version="t2" />);

    expect(await screen.findByText(/could not be refreshed/)).toBeInTheDocument();
    expect(screen.getByText('Replaced')).toBeInTheDocument();
  });

  // App review B6 pass 7: moving to other minutes kept the previous minutes'
  // versions and verdict when the new load failed.
  it("does not show one set of minutes' versions on another", async () => {
    const view = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    expect(await screen.findByText('Replaced')).toBeInTheDocument();

    mockRevisions.mockRejectedValue(new Error('Server error'));
    mockVerify.mockRejectedValue(new Error('Server error'));
    view.rerender(<RevisionsPanel minutesId="m2" status="approved" version="t9" />);

    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText('Replaced')).not.toBeInTheDocument();
    expect(screen.queryByText(/These minutes match/)).not.toBeInTheDocument();
  });

  it('ignores an answer for the previous minutes that lands late', async () => {
    let answerFirst: (v: unknown) => void = () => undefined;
    mockRevisions
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce([{ ...v2, id: 'r9', minutes_id: 'm2', version: 9 }]);
    const view = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    view.rerender(<RevisionsPanel minutesId="m2" status="approved" version="t9" />);
    expect(await screen.findByText(/Version 9/)).toBeInTheDocument();

    await act(async () => answerFirst([v2, v1]));

    expect(screen.getByText(/Version 9/)).toBeInTheDocument();
    expect(screen.queryByText('Replaced')).not.toBeInTheDocument();
  });

  it('says nothing about the new minutes until their versions have loaded', async () => {
    const view = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    expect(await screen.findByText('Replaced')).toBeInTheDocument();

    mockRevisions.mockReturnValue(new Promise(() => {}));
    mockVerify.mockReturnValue(new Promise(() => {}));
    view.rerender(<RevisionsPanel minutesId="m2" status="approved" version="t9" />);

    await waitFor(() => expect(mockRevisions).toHaveBeenCalledWith('m2'));
    expect(screen.queryByText(/No approved version is on file yet/)).not.toBeInTheDocument();
  });

  it('does not keep saying the load failed while a reload is in flight', async () => {
    mockRevisions.mockRejectedValueOnce(new Error('Server error'));
    const view = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();

    mockRevisions.mockReturnValue(new Promise(() => {}));
    mockVerify.mockReturnValue(new Promise(() => {}));
    view.rerender(<RevisionsPanel minutesId="m1" status="approved" version="t2" />);

    await waitFor(() => expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument());
  });

  it('names a change to the closed sessions or the adoption record in words', async () => {
    mockVerify.mockResolvedValue({
      verified: false,
      version: 2,
      changed: ['closed_sessions', 'adoption'],
      detail: 'Differs from version 2 as approved.',
    });
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByText('Changed since approval: closed sessions, adoption record.')).toBeInTheDocument();
  });

  it('explains minutes approved before versions were recorded', async () => {
    mockRevisions.mockResolvedValue([]);
    mockVerify.mockResolvedValue({
      verified: false,
      version: null,
      changed: [],
      detail: 'These minutes were approved before approved versions were recorded. Reopen and re-approve them.',
    });
    renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);

    expect(await screen.findByText('There is no approved version to check these minutes against.')).toBeInTheDocument();
    expect(screen.getByText(/approved before approved versions were recorded/)).toBeInTheDocument();
    expect(screen.getByText('No approved version is on file yet.')).toBeInTheDocument();
  });

  it('shows a reopened draft its history but does not verify it', async () => {
    mockRevisions.mockResolvedValue([v1]);
    renderWithRouter(<RevisionsPanel minutesId="m1" status="draft" version="t1" />);

    expect(await screen.findByText('Version 1')).toBeInTheDocument();
    expect(mockVerify).not.toHaveBeenCalled();
    expect(screen.queryByText(/match version/)).not.toBeInTheDocument();
  });

  it('shows nothing for a draft that was never approved', async () => {
    mockRevisions.mockResolvedValue([]);
    const { container } = renderWithRouter(<RevisionsPanel minutesId="m1" status="draft" version="t1" />);
    await waitFor(() => expect(mockRevisions).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('reloads when the minutes change', async () => {
    const { rerender } = renderWithRouter(<RevisionsPanel minutesId="m1" status="approved" version="t1" />);
    await screen.findByText('Version 2');
    expect(mockVerify).toHaveBeenCalledTimes(1);

    rerender(<RevisionsPanel minutesId="m1" status="approved" version="t2" />);
    await waitFor(() => expect(mockVerify).toHaveBeenCalledTimes(2));
  });
});
