import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { YouthFiresetterCase, YouthFiresetterFormOptions } from '../../types/youthFiresetter';

const getFormOptions = vi.fn();
const listCases = vi.fn();
const createCase = vi.fn();
const updateCase = vi.fn();
const deleteCase = vi.fn();
const addSession = vi.fn();
const deleteSession = vi.fn();
const updateRetention = vi.fn();
vi.mock('../../services/youthFiresetterServices', () => ({
  youthFiresetterService: {
    getFormOptions: (...args: unknown[]) => getFormOptions(...args) as unknown,
    listCases: (...args: unknown[]) => listCases(...args) as unknown,
    createCase: (...args: unknown[]) => createCase(...args) as unknown,
    updateCase: (...args: unknown[]) => updateCase(...args) as unknown,
    deleteCase: (...args: unknown[]) => deleteCase(...args) as unknown,
    addSession: (...args: unknown[]) => addSession(...args) as unknown,
    deleteSession: (...args: unknown[]) => deleteSession(...args) as unknown,
    updateRetention: (...args: unknown[]) => updateRetention(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../utils/dateFormatting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/dateFormatting')>()),
  getTodayLocalDate: () => '2026-11-29',
}));
vi.mock('../../components/events/EventsPageHeader', () => ({
  EventsPageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}));

import { renderWithRouter } from '../../test/utils';
import YouthFiresetterCasesPage from './YouthFiresetterCasesPage';

const options: YouthFiresetterFormOptions = {
  referral_sources: [
    { value: 'school', label: 'School' },
    { value: 'parent_guardian', label: 'Parent or guardian' },
  ],
  referred_on_to: [
    { value: 'none', label: 'Not referred on' },
    { value: 'mental_health', label: 'Mental health services' },
  ],
  outcomes: [
    { value: 'completed', label: 'Completed the programme' },
    { value: 'declined', label: 'Declined' },
  ],
  members: [{ id: 'm1', name: 'Alex Rivera' }],
  retention_months: 24,
};

const aCase = (overrides: Partial<YouthFiresetterCase> = {}): YouthFiresetterCase => ({
  id: 'c1',
  referred_on: '2026-11-01',
  referral_source: 'school',
  child_first_name: 'Sam',
  child_age: 9,
  guardian_name: 'Pat Parent',
  guardian_phone: '703-555-0100',
  guardian_email: null,
  notes: null,
  referred_on_to: 'none',
  status: 'open',
  closed_on: null,
  outcome: null,
  details_cleared: false,
  sessions: [],
  created_at: '2026-11-01T15:00:00Z',
  ...overrides,
});

const openCase = async (user: ReturnType<typeof userEvent.setup>, name: string, verb = 'Open') => {
  const button = await screen.findByRole('button', { name: `${verb} the case for ${name}` });
  await vi.waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  return screen.findByRole('dialog', { name: `Case: ${name}` });
};

describe('YouthFiresetterCasesPage', () => {
  beforeEach(() => {
    for (const mock of [
      getFormOptions,
      listCases,
      createCase,
      updateCase,
      deleteCase,
      addSession,
      deleteSession,
      updateRetention,
    ])
      mock.mockReset();
    getFormOptions.mockResolvedValue(structuredClone(options));
    listCases.mockResolvedValue({ items: [aCase()], total: 1 });
  });

  it('lists open cases by first name and age, with who referred them', async () => {
    renderWithRouter(<YouthFiresetterCasesPage />);

    const card = await screen.findByRole('listitem', { name: 'Sam, 9' });
    expect(card).toHaveTextContent('Referred Nov 1, 2026 by school · 0 sessions');
    expect(listCases).toHaveBeenCalledWith({ status: 'open', limit: 50, offset: 0 });
    expect(screen.getByText(/These records concern children/)).toHaveTextContent(
      'Only those who work these cases, the Chief and system administrators can see this page'
    );
  });

  it('shows closed cases, or all, when asked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<YouthFiresetterCasesPage />);
    await screen.findByRole('listitem', { name: 'Sam, 9' });

    await user.click(screen.getByRole('button', { name: 'Closed' }));
    expect(listCases).toHaveBeenLastCalledWith({ status: 'closed', limit: 50, offset: 0 });
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(listCases).toHaveBeenLastCalledWith({ status: undefined, limit: 50, offset: 0 });
  });

  it('opens a case with a first name and age, leaving blank details out', async () => {
    const user = userEvent.setup();
    createCase.mockResolvedValue(aCase({ id: 'c2', child_first_name: 'Ana', child_age: 7 }));
    renderWithRouter(<YouthFiresetterCasesPage />);

    const button = await screen.findByRole('button', { name: 'Open a case' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Open a case' });
    await user.selectOptions(within(dialog).getByLabelText('Referred by'), 'parent_guardian');
    await user.type(within(dialog).getByLabelText('First name'), 'Ana');
    await user.type(within(dialog).getByLabelText('Age'), '7');
    await user.click(within(dialog).getByRole('button', { name: 'Open case' }));

    expect(createCase).toHaveBeenCalledWith({
      referred_on: '2026-11-29',
      referral_source: 'parent_guardian',
      child_first_name: 'Ana',
      child_age: 7,
      guardian_name: undefined,
      guardian_phone: undefined,
      guardian_email: undefined,
      notes: undefined,
      referred_on_to: 'none',
    });
    expect(screen.queryByLabelText(/surname|last name/i)).not.toBeInTheDocument();
  });

  it('saves a cleared detail as null', async () => {
    const user = userEvent.setup();
    updateCase.mockResolvedValue(aCase({ guardian_phone: null }));
    renderWithRouter(<YouthFiresetterCasesPage />);

    const dialog = await openCase(user, 'Sam, 9');
    await user.clear(within(dialog).getByLabelText('Phone'));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(updateCase).toHaveBeenCalledWith('c1', expect.objectContaining({ guardian_phone: null }));
  });

  it('records a session and closes the case with its outcome', async () => {
    const user = userEvent.setup();
    addSession.mockResolvedValue(
      aCase({
        sessions: [
          { id: 's1', held_on: '2026-11-20', minutes: 45, delivered_by: 'm1', delivered_by_name: 'Alex Rivera' },
        ],
      })
    );
    updateCase.mockResolvedValue(aCase({ status: 'closed', closed_on: '2026-11-29', outcome: 'completed' }));
    renderWithRouter(<YouthFiresetterCasesPage />);

    const dialog = await openCase(user, 'Sam, 9');
    const date = within(dialog).getByLabelText('Session date');
    await user.clear(date);
    await user.type(date, '2026-11-20');
    await user.type(within(dialog).getByLabelText('Minutes'), '45');
    await user.selectOptions(within(dialog).getByLabelText('Delivered by'), 'm1');
    await user.click(within(dialog).getByRole('button', { name: 'Record session' }));
    expect(addSession).toHaveBeenCalledWith('c1', { held_on: '2026-11-20', minutes: 45, delivered_by: 'm1' });
    expect(await within(dialog).findByText('Nov 20, 2026 · 45 min · Alex Rivera')).toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText('Outcome'), 'completed');
    await user.click(within(dialog).getByRole('button', { name: 'Close case' }));
    expect(updateCase).toHaveBeenCalledWith('c1', { status: 'closed', closed_on: '2026-11-29', outcome: 'completed' });
  });

  it('keeps details typed but not saved when a session is recorded', async () => {
    const user = userEvent.setup();
    addSession.mockResolvedValue(
      aCase({
        sessions: [{ id: 's1', held_on: '2026-11-29', minutes: 45, delivered_by: null, delivered_by_name: null }],
      })
    );
    renderWithRouter(<YouthFiresetterCasesPage />);

    const dialog = await openCase(user, 'Sam, 9');
    await user.type(within(dialog).getByLabelText(/Notes/), 'Matches found in his room');
    await user.click(within(dialog).getByRole('button', { name: 'Record session' }));
    await within(dialog).findByText(/Nov 29, 2026/);

    expect(within(dialog).getByLabelText(/Notes/)).toHaveValue('Matches found in his room');
  });

  it('shows a cleared case as read-only, with only delete left', async () => {
    const user = userEvent.setup();
    listCases.mockResolvedValue({
      items: [
        aCase({
          status: 'closed',
          closed_on: '2024-01-10',
          outcome: 'completed',
          details_cleared: true,
          child_first_name: null,
          child_age: null,
          guardian_name: null,
          guardian_phone: null,
        }),
      ],
      total: 1,
    });
    renderWithRouter(<YouthFiresetterCasesPage />);

    const dialog = await openCase(user, 'Details cleared', 'View');
    expect(within(dialog).getByText(/details were cleared after the retention period/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('First name')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Record session' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete case' })).toBeInTheDocument();
  });

  it('deletes a case only after confirming', async () => {
    const user = userEvent.setup();
    deleteCase.mockResolvedValue(undefined);
    renderWithRouter(<YouthFiresetterCasesPage />);

    const dialog = await openCase(user, 'Sam, 9');
    await user.click(within(dialog).getByRole('button', { name: 'Delete case' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Delete this case?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Keep it' }));
    expect(deleteCase).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Delete case' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Delete this case?' })).getByRole('button', {
        name: 'Delete case',
      })
    );
    expect(deleteCase).toHaveBeenCalledWith('c1');
  });

  it('saves how long a closed case keeps its details', async () => {
    const user = userEvent.setup();
    updateRetention.mockResolvedValue(12);
    renderWithRouter(<YouthFiresetterCasesPage />);

    const field = await screen.findByLabelText(/Keep a closed case's details for/);
    await user.clear(field);
    await user.type(field, '12');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateRetention).toHaveBeenCalledWith(12);
  });

  it('keeps the form failure on screen and says why a case cannot be opened', async () => {
    getFormOptions.mockRejectedValue(new Error('Options are down'));
    renderWithRouter(<YouthFiresetterCasesPage />);

    await screen.findByRole('listitem', { name: 'Sam, 9' });
    const button = screen.getByRole('button', { name: 'Open a case' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Options are down/);
  });
});
