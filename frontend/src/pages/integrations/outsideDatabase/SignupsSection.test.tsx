import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type {
  OutsideDatabaseOverview,
  OutsideEventView,
  SignupsPullCounts,
  SignupsPullSave,
  SignupsPullView,
} from '../../../modules/integrations/types/outsideDatabase';

const service = {
  getSignups: vi.fn(),
  listValues: vi.fn(),
  previewSignups: vi.fn(),
  saveSignups: vi.fn(),
  pullSignups: vi.fn(),
  decideEvent: vi.fn(),
  setSignupsNightly: vi.fn(),
};

vi.mock('../../../modules/integrations/services/outsideDatabaseApi', () => ({
  outsideDatabaseService: Object.fromEntries(
    [
      'getSignups',
      'listValues',
      'previewSignups',
      'saveSignups',
      'pullSignups',
      'decideEvent',
      'setSignupsNightly',
    ].map((name) => [name, (...args: unknown[]) => service[name as keyof typeof service](...args) as unknown])
  ),
}));

import { SignupsSection } from './SignupsSection';
import { startingSignups } from './signupsMapping';

const table = (name: string, ...names: string[]) => ({
  name,
  is_view: false,
  estimated_rows: 4,
  comment: '',
  columns: names.map((column) => ({
    name: column,
    column_type: 'varchar(40)',
    nullable: true,
    primary_key: column === 'id',
    comment: '',
    readable: true,
    sample_hidden: false,
  })),
});

const overview: OutsideDatabaseOverview = {
  server_version: '8.0.40',
  seen_as: null,
  write_access: 'none',
  tables_truncated: false,
  tables: [
    table('events', 'id', 'title', 'starts_at'),
    table('event_signups', 'id', 'event_id', 'member_id', 'answer'),
    table('members', 'id', 'badge'),
  ],
  suggested_hours: null,
  suggested_signups: {
    table: 'event_signups',
    id_column: 'id',
    event_column: 'event_id',
    event_table: 'events',
    event_key: 'id',
    event_title_column: 'title',
    event_start_column: 'starts_at',
    link_column: 'member_id',
    member_table: 'members',
    member_key: 'id',
    membership_number: 'badge',
    answer_column: 'answer',
  },
};

const breakfast = { id: 'ours-1', title: 'Annual Pancake Breakfast', starts_at: '2027-02-01T13:00:00Z' };
const drill = { id: 'ours-2', title: 'Company Drill', starts_at: '2027-02-03T23:00:00Z' };

const events: OutsideEventView[] = [
  {
    source_event_id: '7',
    title: 'Pancake Breakfast',
    starts_at: '2027-02-01T13:00:00Z',
    signups: 2,
    status: 'linked',
    decided: false,
    event: breakfast,
    suggestions: [],
  },
  {
    source_event_id: '8',
    title: 'Hose Testing',
    starts_at: '2027-02-03T23:00:00Z',
    signups: 1,
    status: 'undecided',
    decided: false,
    event: null,
    suggestions: [drill],
  },
];

const counts = (changes: Partial<SignupsPullCounts> = {}): SignupsPullCounts => ({
  events: 2,
  events_linked: 1,
  events_undecided: 1,
  new_signups: 2,
  known_signups: 0,
  already_here: 0,
  answer_differs: 0,
  changed: 0,
  missing: 0,
  ignored: 0,
  unknown_members: [],
  unknown_member_count: 0,
  new_answers: {},
  refused: {},
  ...changes,
});

const pullView = (changes: Partial<SignupsPullView> = {}): SignupsPullView => ({
  source_system: 'Rescue App',
  mapping: { ...startingSignups(overview.suggested_signups), answers: { yes: 'going' } },
  locked: true,
  nightly: false,
  pulled_once: true,
  last_run_at: '2027-01-01T08:00:00Z',
  last_error: null,
  last_counts: counts(),
  events,
  event_choices: [breakfast, drill],
  ...changes,
});

const renderSection = (props: Partial<React.ComponentProps<typeof SignupsSection>> = {}) =>
  renderWithRouter(
    <SignupsSection overview={overview} looking={false} onLook={vi.fn()} onPulled={vi.fn()} {...props} />
  );

describe('SignupsSection', () => {
  beforeEach(() => {
    Object.values(service).forEach((mock) => mock.mockReset());
    service.getSignups.mockResolvedValue({ pull: null });
    service.listValues.mockResolvedValue({ values: [{ value: 'yes', rows: 2 }], truncated: false });
    service.previewSignups.mockResolvedValue({
      counts: counts({ answer_differs: 1, unknown_members: ['999'], unknown_member_count: 1 }),
      events,
    });
    service.saveSignups.mockResolvedValue({ pull: pullView({ last_counts: null, events: [] }) });
    service.pullSignups.mockResolvedValue({ counts: counts(), events });
  });

  it('asks for a look at the tables first', async () => {
    renderSection({ overview: null });
    expect(await screen.findByText(/Choose Look inside above first/)).toBeInTheDocument();
  });

  it('goes from a guess to a preview to recorded sign-ups', async () => {
    const user = userEvent.setup();
    renderSection();

    expect(await screen.findByText(/a guess from the names/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Name of the other application/), 'Rescue App');
    await screen.findByLabelText('What yes means');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Say what at least one answer means.');
    expect(service.previewSignups).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('What yes means'), 'going');
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    const preview = await screen.findByRole('region', { name: '2 sign-ups to bring over' });
    expect(preview).toHaveTextContent('2 upcoming events there, 1 matched to one here.');
    expect(preview).toHaveTextContent('Goes to Annual Pancake Breakfast');
    expect(preview).toHaveTextContent('No clear match.');
    expect(preview).toHaveTextContent("1 sign-up answered differently here. The Logbook's answer stays.");
    expect(preview).toHaveTextContent('Not recognized as members here, so their sign-ups stay behind: 999');
    const sent = service.previewSignups.mock.calls[0]?.[0] as SignupsPullSave;
    expect(sent).toMatchObject({
      source_system: 'Rescue App',
      mapping: { table: 'event_signups', event_table: 'events', member_table: 'members', answers: { yes: 'going' } },
    });
    expect(service.saveSignups).not.toHaveBeenCalled();

    service.getSignups.mockResolvedValue({ pull: pullView() });
    await user.click(within(preview).getByRole('button', { name: 'Save and bring over' }));
    expect(await screen.findByText('2 new sign-ups recorded.')).toBeInTheDocument();
    expect(service.saveSignups).toHaveBeenCalledWith(sent);
    expect(service.pullSignups).toHaveBeenCalledTimes(1);
  });

  it('lets a person choose the event for one without a clear match', async () => {
    const user = userEvent.setup();
    service.getSignups.mockResolvedValue({ pull: pullView() });
    service.decideEvent.mockResolvedValue({ pull: pullView() });
    renderSection({ overview: null });
    expect(await screen.findByText(/1 event without a clear match/)).toBeInTheDocument();
    const choice = screen.getByLabelText('Logbook event for Hose Testing');
    expect(choice).toHaveDisplayValue('Not decided');
    await user.selectOptions(choice, 'ours-2');
    expect(service.decideEvent).toHaveBeenCalledWith({ source_event_id: '8', event_id: 'ours-2', left_out: false });
    await user.selectOptions(screen.getByLabelText('Logbook event for Hose Testing'), 'Leave out');
    expect(service.decideEvent).toHaveBeenLastCalledWith({ source_event_id: '8', event_id: null, left_out: true });
  });

  it('keeps nightly pulls off until a person has pulled once', async () => {
    service.getSignups.mockResolvedValue({ pull: pullView({ pulled_once: false, last_counts: null }) });
    renderSection({ overview: null });
    expect(await screen.findByRole('switch', { name: 'Bring new sign-ups over every night' })).toBeDisabled();
  });

  it('turns nightly pulls on', async () => {
    const user = userEvent.setup();
    service.getSignups.mockResolvedValue({ pull: pullView() });
    service.setSignupsNightly.mockResolvedValue({ pull: pullView({ nightly: true }) });
    renderSection({ overview: null });
    await user.click(await screen.findByRole('switch', { name: 'Bring new sign-ups over every night' }));
    expect(service.setSignupsNightly).toHaveBeenCalledWith(true);
    expect(await screen.findByRole('switch', { checked: true })).toBeInTheDocument();
  });

  it('reports a pull that failed after the set-up was saved', async () => {
    const user = userEvent.setup();
    service.pullSignups.mockRejectedValue(new Error('Nothing answered at db.example.org'));
    renderSection();
    await user.type(await screen.findByLabelText(/Name of the other application/), 'Rescue App');
    await user.selectOptions(await screen.findByLabelText('What yes means'), 'going');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await user.click(await screen.findByRole('button', { name: 'Save and bring over' }));
    expect(await screen.findByText('Nothing answered at db.example.org')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check for new sign-ups' })).toBeEnabled();
  });
});
