import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalMemberFullView, HistoricalMemberMemberView } from '../types';

const mockGetPerson = vi.fn();
const mockListTitles = vi.fn();
const mockListRevisions = vi.fn();
const mockUnpublish = vi.fn();
const mockReplacePeriods = vi.fn();

const mockPersonMedia = vi.fn();
const mockPersonDocuments = vi.fn();
const mockPersonEvents = vi.fn();
const mockPersonTimeline = vi.fn();

const mockRelatedArticles = vi.fn((..._args: unknown[]) => Promise.resolve([] as unknown[]));
vi.mock('../services/api', () => ({
  // The page's Articles section; none here unless a test says so.
  historyArticleService: { relatedTo: (...args: unknown[]) => mockRelatedArticles(...args) as unknown },
  historyService: {
    getPerson: (...args: unknown[]) => mockGetPerson(...args) as unknown,
    replacePeriods: (...args: unknown[]) => mockReplacePeriods(...args) as unknown,
    listTitles: (...args: unknown[]) => mockListTitles(...args) as unknown,
    unpublish: (...args: unknown[]) => mockUnpublish(...args) as unknown,
    listRevisions: (...args: unknown[]) => mockListRevisions(...args) as unknown,
  },
  historyMediaService: {
    personMedia: (...args: unknown[]) => mockPersonMedia(...args) as unknown,
  },
  historyDocumentService: {
    personDocuments: (...args: unknown[]) => mockPersonDocuments(...args) as unknown,
  },
  historyEventService: {
    personEvents: (...args: unknown[]) => mockPersonEvents(...args) as unknown,
  },
  historyTimelineService: {
    personTimeline: (...args: unknown[]) => mockPersonTimeline(...args) as unknown,
  },
  mediaFileUrl: (id: string, which: string) => `/api/v1/history/media/${id}/${which}`,
  documentFileUrl: (id: string, which: string) => `/api/v1/history/documents/${id}/${which}`,
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import HistoryPersonPage from './HistoryPersonPage';
import { useAuthStore } from '../../../stores/authStore';

const base = {
  id: 'p1',
  display_name: 'John Smith',
  first_name: 'John',
  middle_name: null,
  last_name: 'Smith',
  suffix: null,
  nickname: null,
  badge_number: '12',
  biography_html: '<p>Served on Engine 3.</p>',
  is_memorial: true,
  is_line_of_duty_death: true,
  service_periods: [
    {
      id: 'sp1',
      start_date: '1951-01-01',
      start_precision: 'year' as const,
      start_circa: false,
      end_date: '1962-01-01',
      end_precision: 'year' as const,
      end_circa: false,
      is_ongoing: false,
      notes: null,
      titles: [{ id: 't1', name: 'Foreman' }],
    },
  ],
  relations: [],
};

const memberView = (): HistoricalMemberMemberView => ({
  ...base,
  view: 'member',
  publication_level: 'members',
  death_date: '1962-07-14',
  death_date_precision: 'day',
  death_date_circa: false,
});

const fullView = (overrides: Partial<HistoricalMemberFullView> = {}): HistoricalMemberFullView => ({
  ...base,
  view: 'full',
  publication_level: 'members',
  user_id: null,
  linked_member_name: null,
  birth_date: '1920-03-04',
  birth_date_precision: 'day',
  birth_date_circa: false,
  biography: 'Served on Engine 3.',
  addresses: '12 Main St',
  verification_sources: null,
  research_notes: null,
  death_date: '1962-07-14',
  death_date_precision: 'day',
  death_date_circa: false,
  death_date_visibility: 'members',
  death_circumstances: null,
  death_circumstances_visibility: 'historian',
  burial_location: null,
  burial_location_visibility: 'historian',
  published_at: null,
  revision_number: 2,
  public_revision_number: null,
  public_changes_pending: false,
  clearance_required: true,
  cleared_for_public: false,
  clearance: null,
  can_edit: true,
  can_publish: true,
  created_at: '2026-11-01T12:00:00Z',
  updated_at: '2026-11-01T12:00:00Z',
  ...overrides,
});

const renderPage = (tab?: string) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[`/history/people/p1${tab ? `?tab=${tab}` : ''}`]}>
        <Routes>
          <Route path="/history/people/:personId" element={<HistoryPersonPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('HistoryPersonPage', () => {
  beforeEach(() => {
    mockGetPerson.mockReset();
    mockListTitles.mockReset();
    mockListTitles.mockResolvedValue([]);
    mockListRevisions.mockReset();
    mockListRevisions.mockResolvedValue([]);
    mockPersonMedia.mockReset();
    mockPersonMedia.mockResolvedValue([]);
    mockPersonDocuments.mockReset();
    mockPersonDocuments.mockResolvedValue([]);
    mockPersonEvents.mockReset();
    mockPersonEvents.mockResolvedValue([]);
    mockPersonTimeline.mockReset();
    mockPersonTimeline.mockResolvedValue([]);
  });

  it('shows the events the person took part in and their own timeline', async () => {
    mockGetPerson.mockResolvedValue(memberView());
    mockPersonEvents.mockResolvedValue([
      {
        id: 'e1',
        title: 'Mill fire',
        start_date: '1911-03-04',
        start_precision: 'day',
        start_circa: false,
        end_date: null,
        end_precision: 'year',
        end_circa: false,
        place: null,
        station_name: null,
        event_type_name: 'Fire or incident',
        publication_level: 'members',
        role: 'Commanded',
      },
    ]);
    mockPersonTimeline.mockResolvedValue([
      {
        key: 'title:p1:sp1:t1',
        kind: 'title',
        date: '1955-01-01',
        precision: 'year',
        circa: false,
        end_date: null,
        end_precision: null,
        end_circa: false,
        label: 'John Smith became Foreman',
        detail: null,
        record_type: 'member',
        record_id: 'p1',
        event_type_id: null,
        event_type_name: null,
        publication_level: 'members',
      },
    ]);
    renderPage('events');
    expect(await screen.findByRole('link', { name: 'Mill fire' })).toHaveAttribute('href', '/history/events/e1');
    expect(screen.getByText('Commanded')).toBeInTheDocument();
    expect(mockPersonEvents).toHaveBeenCalledWith('p1');
    await userEvent.click(await screen.findByRole('tab', { name: 'Timeline' }));
    expect(await screen.findByRole('heading', { name: 'Timeline' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'John Smith became Foreman' })).toHaveAttribute(
      'href',
      '/history/people/p1'
    );
    expect(mockPersonTimeline).toHaveBeenCalledWith('p1');
  });

  it('asks before a family link discards dates not saved yet', async () => {
    mockGetPerson.mockImplementation((id: string) =>
      Promise.resolve(
        fullView(
          id === 'p2'
            ? { id, display_name: 'Ada Smith' }
            : {
                relations: [
                  {
                    id: 'r1',
                    other_member_id: 'p2',
                    other_display_name: 'Ada Smith',
                    relation_type: 'parent_of',
                    relationship: 'Child',
                    label: null,
                  } as unknown as HistoricalMemberFullView['relations'][number],
                ],
              }
        )
      )
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dates' }));
    await userEvent.click(screen.getByRole('button', { name: 'They left and came back' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Family' }));
    await userEvent.click(screen.getByRole('link', { name: 'Ada Smith' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stay here' }));
    expect(screen.getByRole('heading', { name: 'John Smith' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'Ada Smith' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('heading', { name: 'Ada Smith' })).toBeInTheDocument();
  });

  it('follows a family link at once when nothing was changed', async () => {
    mockGetPerson.mockImplementation((id: string) =>
      Promise.resolve(
        fullView(
          id === 'p2'
            ? { id, display_name: 'Ada Smith' }
            : {
                relations: [
                  {
                    id: 'r1',
                    other_member_id: 'p2',
                    other_display_name: 'Ada Smith',
                    relationship: 'Child',
                  },
                ],
              }
        )
      )
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dates' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Family' }));
    await userEvent.click(screen.getByRole('link', { name: 'Ada Smith' }));
    expect(await screen.findByRole('heading', { name: 'Ada Smith' })).toBeInTheDocument();
  });

  it('shows a member the published record and nothing of the Historian’s', async () => {
    mockGetPerson.mockResolvedValue(memberView());
    renderPage();

    expect(await screen.findByRole('heading', { name: 'John Smith' })).toBeInTheDocument();
    expect(screen.getByText('Died in the line of duty')).toBeInTheDocument();
    expect(screen.getByText('· Foreman')).toBeInTheDocument();
    expect(screen.queryByText('Historian only')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument();
    expect(mockListTitles).not.toHaveBeenCalled();
  });

  describe('the linked account', () => {
    // The member record, with its service start and end dates, is for those
    // who manage the membership; history.manage alone does not open it (owner
    // decision, 2026-12-20).
    const initialAuth = useAuthStore.getState();
    const holding = (held: string[]) =>
      useAuthStore.setState({ checkPermission: (permission: string) => held.includes(permission) });
    afterEach(() => useAuthStore.setState(initialAuth, true));

    it('links a membership manager to the member record', async () => {
      holding(['history.manage', 'members.manage']);
      mockGetPerson.mockResolvedValue(fullView({ user_id: 'u-9', linked_member_name: 'Dana Former' }));
      renderPage();

      expect(await screen.findByRole('link', { name: 'Dana Former' })).toHaveAttribute('href', '/members/u-9');
    });

    it('names the account without a link for a historian who does not manage the membership', async () => {
      holding(['history.manage']);
      mockGetPerson.mockResolvedValue(fullView({ user_id: 'u-9', linked_member_name: 'Dana Former' }));
      renderPage();

      expect(await screen.findByText('Dana Former')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Dana Former' })).not.toBeInTheDocument();
    });
  });

  it('says when a record was started because the member left', async () => {
    mockGetPerson.mockResolvedValue(fullView({ added_on_departure: true }));
    renderPage();

    expect(await screen.findByText(/Started automatically when this member left the department/)).toBeInTheDocument();
  });

  it('says nothing about it on a record somebody has worked on', async () => {
    mockGetPerson.mockResolvedValue(fullView({ added_on_departure: false }));
    renderPage();

    expect(await screen.findByText('Historian only')).toBeInTheDocument();
    expect(screen.queryByText(/Started automatically/)).not.toBeInTheDocument();
  });

  it('shows the Historian the research fields', async () => {
    mockGetPerson.mockResolvedValue(fullView());
    renderPage();

    expect(await screen.findByText('Historian only')).toBeInTheDocument();
    expect(screen.getByText('12 Main St')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Edit/ })).toBeInTheDocument();
  });

  it('holds public publishing until the server says the record is cleared', async () => {
    mockGetPerson.mockResolvedValue(fullView());
    renderPage();

    const publish = await screen.findByRole('button', { name: 'Publish to the public' });
    expect(publish).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submit for public clearance' })).toBeInTheDocument();
  });

  it('points the Historian at the Public website setting, not a feed still to come', async () => {
    mockGetPerson.mockResolvedValue(fullView());
    renderPage();

    expect(await screen.findByText(/History → Titles, lists and clearance → Public website/)).toBeInTheDocument();
    expect(screen.queryByText(/not connected yet/)).not.toBeInTheDocument();
  });

  it('lets a cleared record go public', async () => {
    mockGetPerson.mockResolvedValue(fullView({ cleared_for_public: true }));
    renderPage();

    expect(await screen.findByRole('button', { name: 'Publish to the public' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Submit for public clearance' })).not.toBeInTheDocument();
  });

  it('takes a public record straight back to draft, or back to members', async () => {
    mockGetPerson.mockResolvedValue(fullView({ publication_level: 'public' }));
    mockUnpublish.mockReset();
    mockUnpublish.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Return to draft' }));
    expect(mockUnpublish).toHaveBeenLastCalledWith('p1', 'draft');

    await user.click(await screen.findByRole('button', { name: 'Members only' }));
    expect(mockUnpublish).toHaveBeenLastCalledWith('p1', 'members');
  });

  it('offers deleting only a draft', async () => {
    mockGetPerson.mockResolvedValue(fullView({ publication_level: 'draft' }));
    renderPage();
    expect(await screen.findByRole('button', { name: /Delete/ })).toBeInTheDocument();
  });

  it('offers the Historian a merge', async () => {
    mockGetPerson.mockResolvedValue(fullView());
    renderPage();
    expect(await screen.findByRole('link', { name: /Merge with/ })).toHaveAttribute('href', '/history/people/p1/merge');
  });

  it('moves to the kept record when the address was forwarded by a merge', async () => {
    mockGetPerson.mockImplementation((id: string) =>
      Promise.resolve(id === 'p1' ? fullView({ id: 'p2', redirected_from: 'p1' }) : fullView({ id: 'p2' }))
    );
    renderPage();
    expect(await screen.findByRole('heading', { name: 'John Smith' })).toBeInTheDocument();
    expect(mockGetPerson).toHaveBeenLastCalledWith('p2');
  });

  it('shows the photos the person is tagged in', async () => {
    mockGetPerson.mockResolvedValue(memberView());
    mockPersonMedia.mockResolvedValue([
      {
        id: 'm1',
        kind: 'photo',
        title: 'Engine 3, 1962',
        taken_date: '1962-01-01',
        taken_date_precision: 'year',
        taken_date_circa: false,
        duration_seconds: null,
        has_thumbnail: true,
        publication_level: 'members',
      },
    ]);
    renderPage('media');
    expect(await screen.findByRole('link', { name: /Engine 3, 1962/ })).toHaveAttribute('href', '/history/media/m1');
    expect(mockPersonMedia).toHaveBeenCalledWith('p1');
  });

  it('shows the documents the person is tagged in', async () => {
    mockGetPerson.mockResolvedValue(memberView());
    mockPersonDocuments.mockResolvedValue([
      {
        id: 'd1',
        kind: 'pdf',
        title: 'Letter of thanks, 1962',
        taken_date: '1962-01-01',
        taken_date_precision: 'year',
        taken_date_circa: false,
        document_type_name: 'Letter',
        page_count: 2,
        has_thumbnail: false,
        publication_level: 'members',
      },
    ]);
    renderPage('media');
    expect(await screen.findByRole('link', { name: /Letter of thanks, 1962/ })).toHaveAttribute(
      'href',
      '/history/documents/d1'
    );
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
    expect(mockPersonDocuments).toHaveBeenCalledWith('p1');
  });

  it('drops an open form when a family link leads to another record', async () => {
    // Both at the same revision, so the server could not tell a save apart.
    mockGetPerson.mockImplementation((id: string) =>
      Promise.resolve(
        fullView(
          id === 'p1'
            ? {
                relations: [
                  { id: 'r1', other_member_id: 'p2', other_display_name: 'Ann Smith', relationship: 'Sister' },
                ],
              }
            : { id, display_name: 'Ann Smith' }
        )
      )
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit dates' }));
    expect(screen.getByRole('button', { name: 'Save dates' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Family' }));
    await userEvent.click(screen.getByRole('link', { name: 'Ann Smith' }));
    expect(await screen.findByRole('heading', { name: 'Ann Smith', level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Edit dates' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save dates' })).not.toBeInTheDocument();
  });

  it('says plainly when a record cannot be read', async () => {
    mockGetPerson.mockRejectedValue(Object.assign(new Error('nope'), { response: { status: 404 } }));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Person not found' })).toBeInTheDocument();
  });

  it('shows the record, and says so, when only the title list fails', async () => {
    mockGetPerson.mockResolvedValue(fullView());
    mockListTitles.mockReset();
    mockListTitles.mockRejectedValueOnce(new Error('The title list is down'));
    mockListTitles.mockResolvedValue([]);
    renderPage('positions');
    expect(await screen.findByRole('heading', { name: 'John Smith' })).toBeInTheDocument();
    expect(await screen.findByText(/The title list is down/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/The title list is down/)).not.toBeInTheDocument());
  });

  describe('the tabs', () => {
    const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

    it('gives a reader only the sections with something in them', async () => {
      mockGetPerson.mockResolvedValue(memberView());
      renderPage();
      await waitFor(() => expect(tabNames()).toEqual(['Overview', 'Positions']));
      await userEvent.click(screen.getByRole('tab', { name: 'Positions' }));
      expect(screen.getByRole('heading', { name: 'Positions held' })).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('gives the Historian a tab for every section they can add to', async () => {
      mockGetPerson.mockResolvedValue(fullView({ service_periods: [] }));
      renderPage();
      await waitFor(() => expect(tabNames()).toEqual(['Overview', 'Positions', 'Events', 'Family']));
    });

    it('edits dates and positions one at a time, since both save the same list', async () => {
      mockGetPerson.mockResolvedValue(fullView());
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Edit dates' }));
      await userEvent.click(screen.getByRole('tab', { name: 'Positions' }));
      expect(screen.getByRole('button', { name: 'Add a position' })).toBeDisabled();
      expect(screen.getByText(/Save or cancel the dates of service/)).toBeInTheDocument();
    });

    it('closes the form and reads the record again once the dates are saved', async () => {
      mockGetPerson.mockResolvedValue(fullView());
      mockReplacePeriods.mockReset();
      mockReplacePeriods.mockResolvedValue(fullView());
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Edit dates' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
      expect(await screen.findByRole('button', { name: 'Edit dates' })).toBeInTheDocument();
      expect(mockGetPerson).toHaveBeenCalledTimes(2);
    });
  });
});
