import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type {
  HoursPullCounts,
  HoursPullSave,
  HoursPullView,
  OutsideDatabaseOverview,
} from '../../../modules/integrations/types/outsideDatabase';

const service = {
  getHours: vi.fn(),
  listValues: vi.fn(),
  previewHours: vi.fn(),
  saveHours: vi.fn(),
  pullHours: vi.fn(),
  setNightly: vi.fn(),
};
const mockNavigate = vi.fn();

vi.mock('../../../modules/integrations/services/outsideDatabaseApi', () => ({
  outsideDatabaseService: Object.fromEntries(
    ['getHours', 'listValues', 'previewHours', 'saveHours', 'pullHours', 'setNightly'].map((name) => [
      name,
      (...args: unknown[]) => service[name as keyof typeof service](...args) as unknown,
    ])
  ),
}));
vi.mock('react-router', async () => ({
  ...(await vi.importActual('react-router')),
  useNavigate: () => mockNavigate,
}));

import { HoursSection } from './HoursSection';
import { startingMapping } from './hoursMapping';

const columns = (...names: string[]) =>
  names.map((name) => ({
    name,
    column_type: 'varchar(40)',
    nullable: true,
    primary_key: name === 'id',
    comment: '',
    readable: true,
    sample_hidden: false,
  }));

const overview: OutsideDatabaseOverview = {
  server_version: '8.0.40',
  seen_as: null,
  write_access: 'none',
  tables_truncated: false,
  tables: [
    {
      name: 'hour_logs',
      is_view: false,
      estimated_rows: 9,
      comment: '',
      columns: columns('id', 'member_id', 'activity', 'start_time', 'end_time', 'status'),
    },
    {
      name: 'members',
      is_view: false,
      estimated_rows: 4,
      comment: '',
      columns: columns('id', 'badge', 'email'),
    },
  ],
  suggested_signups: null,
  suggested_hours: {
    table: 'hour_logs',
    id_column: 'id',
    link_column: 'member_id',
    member_table: 'members',
    member_key: 'id',
    membership_number: 'badge',
    start_column: 'start_time',
    end_column: 'end_time',
    kind_column: 'activity',
  },
};

const counts = (changes: Partial<HoursPullCounts> = {}): HoursPullCounts => ({
  rows_read: 9,
  new_rows: 7,
  known_rows: 0,
  changed_rows: 0,
  missing_rows: 0,
  ignored: 0,
  before_start: 0,
  unfinished: 2,
  unreadable: 0,
  unreadable_examples: [],
  new_activities: {},
  by_kind: [{ kind: 'shift', rows: 7, hours: 84 }],
  ...changes,
});

const pullView = (changes: Partial<HoursPullView> = {}): HoursPullView => ({
  source_system: 'Rescue App',
  mapping: { ...startingMapping(overview.suggested_hours), kinds: { Shift: 'shift' } },
  locked: true,
  nightly: false,
  approved_kinds: [],
  last_run_at: '2026-12-01T08:00:00Z',
  last_error: null,
  last_counts: counts(),
  last_imported: null,
  waiting: 7,
  review_import_id: 'import-1',
  ...changes,
});

const renderSection = (props: Partial<React.ComponentProps<typeof HoursSection>> = {}) =>
  renderWithRouter(<HoursSection overview={overview} looking={false} onLook={vi.fn()} onPulled={vi.fn()} {...props} />);

describe('HoursSection', () => {
  beforeEach(() => {
    Object.values(service).forEach((mock) => mock.mockReset());
    mockNavigate.mockReset();
    service.getHours.mockResolvedValue({ pull: null });
    service.listValues.mockResolvedValue({
      values: [
        { value: 'Shift', rows: 7 },
        { value: 'Lunch', rows: 2 },
      ],
      truncated: false,
    });
    service.previewHours.mockResolvedValue({
      counts: counts({ new_activities: { Lunch: 2 } }),
      examples: [{ 'Membership Number': '101', Date: '2026-12-01' }],
    });
    service.saveHours.mockResolvedValue({ pull: pullView({ last_counts: null }) });
    service.pullHours.mockResolvedValue({ counts: counts(), import_id: 'import-1' });
  });

  it('asks for a look at the tables first', async () => {
    renderSection({ overview: null });
    expect(await screen.findByText(/Choose Look inside above first/)).toBeInTheDocument();
  });

  it('goes from a guess to a preview to an import to review', async () => {
    const user = userEvent.setup();
    renderSection();

    expect(await screen.findByText(/a guess from the names/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Column that points to a member/)).toHaveValue('member_id');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Name the other application.');
    expect(service.previewHours).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Name of the other application/), 'Rescue App');
    await user.selectOptions(await screen.findByLabelText('What Shift is'), 'shift');
    await user.type(screen.getByLabelText(/Unit when a shift names none/), 'Station 1');
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    const preview = await screen.findByRole('region', { name: '7 rows to bring over' });
    expect(preview).toHaveTextContent('Shift: 7 rows, 84 hours');
    expect(preview).toHaveTextContent('Lunch, 2 rows');
    expect(preview).toHaveTextContent('2 rows with no end time or hours yet');
    const sent = service.previewHours.mock.calls[0]?.[0] as HoursPullSave;
    expect(sent.source_system).toBe('Rescue App');
    expect(sent.mapping).toMatchObject({
      table: 'hour_logs',
      member_table: 'members',
      membership_number: 'badge',
      kinds: { Shift: 'shift' },
      default_unit: 'Station 1',
      email: null,
    });
    expect(service.saveHours).not.toHaveBeenCalled();

    await user.click(within(preview).getByRole('button', { name: 'Save and bring over for review' }));
    await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/integrations/historical-import/import-1'));
    expect(service.saveHours).toHaveBeenCalledWith(sent);
  });

  it('retires a preview once the set-up changes', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.type(await screen.findByLabelText(/Name of the other application/), 'Rescue App');
    await user.selectOptions(await screen.findByLabelText('What Shift is'), 'shift');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('enter the unit');
    await user.type(screen.getByLabelText(/Unit when a shift names none/), 'Station 1');
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('region', { name: '7 rows to bring over' });
    await user.selectOptions(screen.getByLabelText(/Times are written in/), 'utc');
    expect(screen.queryByRole('region', { name: '7 rows to bring over' })).not.toBeInTheDocument();
  });

  it('keeps nightly pulls off until a first import is approved', async () => {
    service.getHours.mockResolvedValue({ pull: pullView() });
    renderSection({ overview: null });
    expect(await screen.findByRole('switch', { name: 'Bring new hours over every night' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Review the import' })).toHaveAttribute(
      'href',
      '/integrations/historical-import/import-1'
    );
  });

  it('turns nightly pulls on, and says what the last one left', async () => {
    const user = userEvent.setup();
    service.getHours.mockResolvedValue({
      pull: pullView({ approved_kinds: ['shift'], last_imported: 5, waiting: 2 }),
    });
    service.setNightly.mockResolvedValue({ pull: pullView({ approved_kinds: ['shift'], nightly: true }) });
    renderSection({ overview: null });
    expect(await screen.findByText('5 new rows imported. 2 rows waiting for your review.')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Bring new hours over every night' }));
    expect(service.setNightly).toHaveBeenCalledWith(true);
    expect(await screen.findByRole('switch', { checked: true })).toBeInTheDocument();
  });

  it('shows why the last pull failed', async () => {
    service.getHours.mockResolvedValue({ pull: pullView({ last_error: 'Nothing answered at db.example.org' }) });
    renderSection({ overview: null });
    expect(await screen.findByText('Nothing answered at db.example.org')).toBeInTheDocument();
  });
});
