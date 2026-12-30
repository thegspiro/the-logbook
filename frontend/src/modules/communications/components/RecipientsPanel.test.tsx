/**
 * The Recipients tab shows the backend's report and links each message to the
 * screen that changes it. Nothing here re-counts: the totals asserted are the
 * ones the mocked report carries.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import type { EmailTemplate, RecipientReport } from '../types';

const { mockRecipients } = vi.hoisted(() => ({ mockRecipients: vi.fn() }));

vi.mock('../../../services/api', () => ({
  messageHistoryService: {
    recipients: (...args: unknown[]) => mockRecipients(...args) as unknown,
  },
}));

import RecipientsPanel from './RecipientsPanel';

const report = (overrides: Partial<RecipientReport> = {}): RecipientReport => ({
  channel: 'email',
  days: 30,
  max_days: 90,
  since: '2026-11-11T12:00:00Z',
  until: '2026-12-11T12:00:00Z',
  total: 321,
  member_count: 12,
  non_member_count: 4,
  hidden_count: 7,
  messages: [
    {
      key: 'shift_decline',
      label: 'Shift Decline Notice',
      sensitive: false,
      subjects_hidden: false,
      withheld_subject_count: 0,
      total: 300,
      member_count: 2,
      non_member_count: 4,
      last_sent_at: '2026-12-10T08:00:00Z',
      recipients: [
        { user_id: 'u1', name: 'Rosa Alvarez', positions: ['Chief'], count: 200, last_sent_at: '2026-12-10T08:00:00Z' },
        { user_id: 'u2', name: 'Mo Okafor', positions: [], count: 96, last_sent_at: '2026-12-09T08:00:00Z' },
      ],
      positions: [{ position_id: 'p1', name: 'Chief', count: 200 }],
      subjects: [],
    },
    {
      key: 'member_dropped',
      label: 'Member Dropped',
      sensitive: false,
      subjects_hidden: false,
      withheld_subject_count: 0,
      total: 14,
      member_count: 1,
      non_member_count: 0,
      last_sent_at: null,
      recipients: [{ user_id: 'u1', name: 'Rosa Alvarez', positions: ['Chief'], count: 14, last_sent_at: null }],
      positions: [],
      subjects: [],
    },
    {
      key: 'evaluation_overdue',
      label: 'Evaluation Overdue',
      sensitive: true,
      subjects_hidden: false,
      withheld_subject_count: 0,
      total: 7,
      member_count: 0,
      non_member_count: 0,
      last_sent_at: null,
      recipients: [],
      positions: [],
      subjects: [],
    },
  ],
  positions: [
    {
      position_id: 'p1',
      name: 'Chief',
      holders: [{ user_id: 'u1', name: 'Rosa Alvarez' }],
      total: 214,
      messages: [{ key: 'shift_decline', label: 'Shift Decline Notice', count: 200, last_sent_at: null }],
      members: [
        { user_id: 'u1', name: 'Rosa Alvarez', count: 190, current: true },
        { user_id: 'u2', name: 'Mo Okafor', count: 24, current: false },
      ],
    },
    { position_id: 'p2', name: 'Secretary', holders: [], total: 0, messages: [], members: [] },
  ],
  ...overrides,
});

const templates = [{ id: 't1', template_type: 'shift_decline', name: 'Shift Decline Notice' }] as EmailTemplate[];

const LocationProbe = () => <output data-testid="location">{useLocation().search}</output>;

const renderPanel = (search = '?tab=recipients') =>
  render(
    <MemoryRouter initialEntries={[`/communications/email-templates${search}`]}>
      <RecipientsPanel templates={templates} />
      <LocationProbe />
    </MemoryRouter>
  );

describe('RecipientsPanel', () => {
  beforeEach(() => {
    mockRecipients.mockReset();
    mockRecipients.mockResolvedValue(report());
  });

  it('asks for the email report over 30 days by default and shows its totals', async () => {
    renderPanel();

    expect(await screen.findByText('321 emails')).toBeInTheDocument();
    expect(mockRecipients).toHaveBeenCalledWith({ channel: 'email', days: 30 });
    expect(screen.getByText('12 members')).toBeInTheDocument();
    expect(screen.getByText(/4 went to addresses that are not members/)).toBeInTheDocument();
    expect(screen.getByText(/the log is kept for 90 days/)).toBeInTheDocument();
  });

  it('counts one member as "1 member" in the summary and on a message', async () => {
    mockRecipients.mockResolvedValue(report({ member_count: 1 }));
    renderPanel();

    expect(await screen.findByText('1 member')).toBeInTheDocument();
    expect(screen.getByText(/^14 sent to 1 member$/)).toBeInTheDocument();
  });

  it('opens a message to list who received it and where to change it', async () => {
    const user = userEvent.setup();
    renderPanel();

    const row = await screen.findByRole('button', { name: /Shift Decline Notice/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await user.click(row);

    expect(row).toHaveAttribute('aria-expanded', 'true');
    const members = within(screen.getByRole('list', { name: 'Members who received Shift Decline Notice' }));
    expect(members.getByText('Rosa Alvarez')).toBeInTheDocument();
    expect(members.getByText(/200 received/)).toBeInTheDocument();
    expect(screen.getByText('Chief (200)', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/Not matched to a member: 4/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Template and copies (CC)' })).toHaveAttribute(
      'href',
      '/communications/email-templates?tab=templates&template=shift_decline'
    );
    expect(screen.getByRole('link', { name: 'Scheduling notification settings' })).toHaveAttribute(
      'href',
      '/scheduling/admin/settings/notifications'
    );
  });

  it('offers no template link for a message the department has no template for', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: /Member Dropped/ }));

    expect(screen.queryByRole('link', { name: 'Template and copies (CC)' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Member Emails & Texts' })).toBeInTheDocument();
  });

  it('counts a sensitive message without offering its recipients', async () => {
    renderPanel();

    expect(await screen.findByText('Evaluation Overdue')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Evaluation Overdue/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Recipients are not shown for evaluation, medical screening, leave, waiver and staffing clearance messages.'
      )
    ).toBeInTheDocument();
  });

  it('says how many subject lines were left out for a restricted event or a targeted message', async () => {
    const messages = report().messages.map((m) => ({
      ...m,
      withheld_subject_count: m.key === 'shift_decline' ? 3 : 0,
    }));
    mockRecipients.mockResolvedValue(report({ messages }));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: /Shift Decline Notice/ }));

    expect(
      screen.getByText(
        '3 subject lines are not shown: they belong to a restricted event or to a message that was not sent to everyone.'
      )
    ).toBeInTheDocument();
  });

  it('says when a notification lists its recipients but not its subject lines', async () => {
    const messages = report().messages.map((m) => ({ ...m, subjects_hidden: m.key === 'shift_decline' }));
    mockRecipients.mockResolvedValue(report({ messages }));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: /Shift Decline Notice/ }));

    expect(screen.getByText('Rosa Alvarez')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Subject lines are not shown for this notification because they can name a member or quote a record.'
      )
    ).toBeInTheDocument();
  });

  it('says nothing about subject lines for a message that hides none', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: /Shift Decline Notice/ }));

    expect(screen.getByText('Rosa Alvarez')).toBeInTheDocument();
    expect(screen.queryByText(/Subject lines are not shown/)).not.toBeInTheDocument();
  });

  it('lists positions with their holders, and names earlier holders counted under one', async () => {
    const user = userEvent.setup();
    renderPanel('?tab=recipients&view=position');

    const chief = await screen.findByRole('button', { name: /Chief/ });
    expect(within(chief).getByText(/Held by Rosa Alvarez/)).toBeInTheDocument();
    expect(within(chief).getByText(/214 emails received/)).toBeInTheDocument();
    expect(
      screen.getByText(/7 evaluation, medical screening, leave, waiver and staffing clearance emails are left out/)
    ).toBeInTheDocument();
    await user.click(chief);

    expect(screen.getByRole('list', { name: 'Messages received as Chief' })).toBeInTheDocument();
    expect(screen.getByText(/earlier holders while they held it: Mo Okafor \(24\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Secretary/ }));
    expect(screen.getByText('Nothing was sent to a holder of this position in the period.')).toBeInTheDocument();
  });

  it('keeps the tab in the URL when the view, channel or period changes', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('321 emails');

    await user.click(screen.getByRole('button', { name: 'By position' }));
    expect(screen.getByTestId('location')).toHaveTextContent('?tab=recipients&view=position');

    mockRecipients.mockResolvedValue(report({ channel: 'in_app' }));
    await user.click(screen.getByRole('button', { name: 'In-app notifications' }));
    await waitFor(() => expect(mockRecipients).toHaveBeenLastCalledWith({ channel: 'in_app', days: 30 }));
    expect(screen.getByTestId('location')).toHaveTextContent('tab=recipients');
    expect(await screen.findByRole('link', { name: 'Notification rules' })).toHaveAttribute(
      'href',
      '/notifications?tab=rules'
    );

    await user.selectOptions(screen.getByLabelText('Period'), '90');
    await waitFor(() => expect(mockRecipients).toHaveBeenLastCalledWith({ channel: 'in_app', days: 90 }));
  });

  it('offers no period longer than the log is kept, and shows the period the report used', async () => {
    mockRecipients.mockResolvedValue(report({ days: 45, max_days: 45 }));
    renderPanel('?tab=recipients&days=365');
    await screen.findByText('321 emails');

    const period = screen.getByLabelText<HTMLSelectElement>('Period');
    expect(period.value).toBe('45');
    expect(
      within(period)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Last 7 days', 'Last 30 days', 'Last 45 days']);
  });

  it('filters rows by a member name', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('321 emails');

    await user.type(screen.getByLabelText('Search'), 'okafor');

    expect(screen.getByRole('button', { name: /Shift Decline Notice/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Member Dropped/ })).not.toBeInTheDocument();
  });

  it('says so when nothing was sent, rather than showing an empty list', async () => {
    mockRecipients.mockResolvedValue(report({ total: 0, member_count: 0, non_member_count: 0, messages: [] }));
    renderPanel();

    expect(await screen.findByText('No emails were sent in the last 30 days')).toBeInTheDocument();
  });

  it('reports a failed load and retries', async () => {
    mockRecipients.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderPanel();

    expect(await screen.findByText('The recipient report could not be loaded.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('321 emails')).toBeInTheDocument();
  });
});
