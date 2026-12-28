/**
 * Elections › Past Meetings: checking a past meeting against the minutes and
 * confirming it, plus the reminder that some are still waiting.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import type { PastMeetingDetail, PastMeetingList, PastMeetingMember, PastMeetingSummary } from '../types/pastMeeting';

const service = vi.hoisted(() => ({
  list: vi.fn(),
  pendingCount: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  matchNames: vi.fn(),
  confirm: vi.fn(),
  reopen: vi.fn(),
  dismiss: vi.fn(),
  restore: vi.fn(),
}));
vi.mock('../services/pastMeetingService', () => ({ pastMeetingService: service }));
vi.mock('../services/api', () => ({
  // Read by the Governance section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
}));

let permissions: string[] = [];
vi.mock('../stores/authStore', () => {
  const state = {
    user: { id: 'u-sec' },
    checkPermission: (p: string) => permissions.includes(p),
  };
  return { useAuthStore: (pick?: (s: typeof state) => unknown) => (pick ? pick(state) : state) };
});

import PastMeetingsPage from './PastMeetingsPage';
import { PastMeetingsReminder } from '../modules/elections/components/pastMeetings/PastMeetingsReminder';

const summary = (over: Partial<PastMeetingSummary> = {}): PastMeetingSummary => ({
  id: 'm-nov',
  title: 'Business Meeting',
  meeting_type: 'business',
  meeting_date: '2026-11-09',
  state: 'pending',
  present: 1,
  recorded: 3,
  imported: true,
  confirmed_by_name: null,
  confirmed_at: null,
  ...over,
});
const OCTOBER = summary({ id: 'm-oct', meeting_date: '2026-10-12' });

const member = (user_id: string, name: string, over: Partial<PastMeetingMember> = {}): PastMeetingMember => ({
  user_id,
  name,
  present: false,
  excused: false,
  excused_reason: null,
  joined_after: false,
  excused_by_request: false,
  ...over,
});

const detail = (over: Partial<PastMeetingDetail> = {}): PastMeetingDetail => ({
  ...summary(),
  members: [
    member('u-ann', 'Ann Ng', { present: true }),
    member('u-ben', 'Ben Diaz'),
    member('u-sec', 'Sam Secretary'),
    member('u-new', 'Nia Newcomer', { joined_after: true }),
  ],
  may_excuse_self: false,
  approved: false,
  ...over,
});

const listOf = (meetings: PastMeetingSummary[], counts = { pending: 2, confirmed: 0, dismissed: 0 }) =>
  ({ meetings, total: meetings.length, counts }) satisfies PastMeetingList;

const open = (path = '/elections/past-meetings?meeting=m-nov') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <PastMeetingsPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  for (const mock of Object.values(service)) mock.mockReset();
  permissions = ['meetings.manage', 'elections.manage'];
  service.list.mockResolvedValue(listOf([summary(), OCTOBER]));
  service.get.mockResolvedValue(detail());
  for (const write of [service.confirm, service.reopen, service.dismiss, service.restore]) {
    write.mockResolvedValue(undefined);
  }
});

describe('the list', () => {
  it('says what is left and why it matters', async () => {
    open('/elections/past-meetings');
    expect(await screen.findByText('Finish this before the next election.')).toBeInTheDocument();
    expect(button('To confirm (2)')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: 'Check attendance, Monday, November 9, 2026' })).toHaveAttribute(
      'href',
      '/elections/past-meetings?meeting=m-nov'
    );
    expect(screen.getAllByText(/1 present in the imported records/)).toHaveLength(2);
  });

  it('shows the other lists', async () => {
    const user = userEvent.setup();
    open('/elections/past-meetings');
    await user.click(await screen.findByRole('button', { name: 'Not a meeting (0)' }));
    expect(service.list).toHaveBeenLastCalledWith('dismissed', 0, 50);
  });

  it('adds a missed meeting from its date and opens it', async () => {
    const user = userEvent.setup();
    service.create.mockResolvedValue(detail({ id: 'm-new' }));
    open('/elections/past-meetings');
    await user.click(await screen.findByRole('button', { name: 'Add a past meeting' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add meeting' }));
    expect(within(dialog).getByText('Enter the date of the meeting.')).toBeInTheDocument();
    expect(service.create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Date/), '2026-03-09');
    await user.click(within(dialog).getByRole('button', { name: 'Add meeting' }));
    expect(service.create).toHaveBeenCalledWith({
      meeting_date: '2026-03-09',
      meeting_type: 'business',
      title: undefined,
    });
    await waitFor(() => expect(service.get).toHaveBeenCalledWith('m-new'));
  });
});

describe('checking a meeting', () => {
  it('starts from the import, so agreeing is one press', async () => {
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole('checkbox', { name: 'Ann Ng' })).toBeChecked();
    expect(screen.getByText('1 present, 0 excused, 2 absent')).toBeInTheDocument();
    await user.click(button('Confirm'));
    expect(service.confirm).toHaveBeenCalledWith('m-nov', { present_user_ids: ['u-ann'], excused: [] });
  });

  it('goes on to the next older meeting', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Confirm and next' }));
    await waitFor(() => expect(service.get).toHaveBeenLastCalledWith('m-oct'));
  });

  it('ticks certain names and asks about the rest', async () => {
    const user = userEvent.setup();
    service.matchNames.mockResolvedValue([
      { text: 'S. Secretary', match: { user_id: 'u-sec', name: 'Sam Secretary' }, candidates: [] },
      { text: 'Diaz', match: null, candidates: [{ user_id: 'u-ben', name: 'Ben Diaz' }] },
      { text: 'Pat Gone', match: null, candidates: [] },
    ]);
    open();
    await user.type(await screen.findByLabelText('Members present'), 'S. Secretary, Diaz, Pat Gone');
    await user.click(button('Tick these names'));

    expect(await screen.findByText('1 member ticked from 3 names. 2 names to check.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Sam Secretary (you)' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Ben Diaz' })).not.toBeChecked();
    // The import found Ann; the minutes do not name her.
    expect(screen.getByText(/Ann Ng\. Untick anyone who was not/)).toBeInTheDocument();

    await user.click(button('Diaz is Ben Diaz'));
    expect(screen.getByRole('checkbox', { name: 'Ben Diaz' })).toBeChecked();
    await user.click(button('Skip Pat Gone'));
    expect(screen.queryByRole('list', { name: 'Names to check' })).not.toBeInTheDocument();
  });

  it('needs a reason to excuse, and offers no excusal of oneself', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Excuse Ben Diaz' }));
    expect(screen.queryByRole('button', { name: 'Excuse Sam Secretary' })).not.toBeInTheDocument();
    await user.click(button('Confirm'));
    expect(service.confirm).not.toHaveBeenCalled();
    const reason = screen.getByLabelText('Why Ben Diaz was excused');
    expect(reason).toHaveAccessibleDescription('Enter a reason of at least 5 characters.');
    await waitFor(() => expect(reason).toHaveFocus());

    await user.type(reason, 'On vacation');
    expect(screen.getByText('1 present, 1 excused, 1 absent')).toBeInTheDocument();
    await user.click(button('Confirm'));
    expect(service.confirm).toHaveBeenCalledWith('m-nov', {
      present_user_ids: ['u-ann'],
      excused: [{ user_id: 'u-ben', reason: 'On vacation' }],
    });
  });

  it('asks before confirming that nobody came', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('checkbox', { name: 'Ann Ng' }));
    await user.click(button('Confirm'));
    await user.click(await screen.findByRole('button', { name: 'Keep checking' }));
    expect(service.confirm).not.toHaveBeenCalled();
  });

  it('keeps the ticks when the server refuses', async () => {
    const user = userEvent.setup();
    service.confirm.mockRejectedValue(new Error('This meeting is already confirmed'));
    open();
    await user.click(await screen.findByRole('checkbox', { name: 'Ben Diaz' }));
    await user.click(button('Confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This meeting is already confirmed');
    expect(screen.getByRole('checkbox', { name: 'Ben Diaz' })).toBeChecked();
  });

  it('sets aside a date that was not a meeting', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Not a meeting' }));
    expect(service.dismiss).toHaveBeenCalledWith('m-nov');
  });
});

describe('a settled meeting', () => {
  it('is read only until it is reopened with a reason', async () => {
    const user = userEvent.setup();
    service.get.mockResolvedValueOnce(detail({ state: 'confirmed', confirmed_by_name: 'Pat Clerk' }));
    open();
    expect(await screen.findByText(/Confirmed by Pat Clerk/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(button('Reopen to correct it'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Ben was there');
    await user.click(within(dialog).getByRole('button', { name: 'Reopen' }));
    expect(service.reopen).toHaveBeenCalledWith('m-nov', 'Ben was there');
    expect(await screen.findByRole('checkbox', { name: 'Ann Ng' })).toBeInTheDocument();
  });

  it('sends an approved meeting to the Minutes page instead', async () => {
    service.get.mockResolvedValue(detail({ state: 'confirmed', approved: true }));
    open();
    expect(await screen.findByRole('link', { name: 'Minutes page' })).toHaveAttribute('href', '/minutes');
    expect(screen.queryByRole('button', { name: 'Reopen to correct it' })).not.toBeInTheDocument();
  });

  it('restores one marked as not a meeting', async () => {
    const user = userEvent.setup();
    service.get.mockResolvedValueOnce(detail({ state: 'dismissed' }));
    open();
    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(service.restore).toHaveBeenCalledWith('m-nov');
  });
});

describe('the reminder', () => {
  const remind = () =>
    render(
      <MemoryRouter>
        <PastMeetingsReminder />
      </MemoryRouter>
    );

  it('links an officer who can confirm', async () => {
    service.pendingCount.mockResolvedValue(3);
    remind();
    expect(await screen.findByText('3 past meetings are not confirmed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Confirm past meetings' })).toBeInTheDocument();
  });

  it('tells an officer who cannot whom to ask', async () => {
    permissions = ['elections.manage'];
    service.pendingCount.mockResolvedValue(1);
    remind();
    expect(await screen.findByText('1 past meeting is not confirmed')).toBeInTheDocument();
    expect(screen.getByText(/Ask your secretary/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says nothing when none wait, and asks nothing for a member', async () => {
    service.pendingCount.mockResolvedValue(0);
    const { container } = remind();
    await waitFor(() => expect(service.pendingCount).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    service.pendingCount.mockClear();
    permissions = [];
    remind();
    expect(service.pendingCount).not.toHaveBeenCalled();
  });
});
