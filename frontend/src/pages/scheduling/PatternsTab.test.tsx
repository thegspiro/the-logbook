import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderWithRouter } from '../../test/utils';

const mockGetPatterns = vi.fn();
const mockGetTemplates = vi.fn();
const mockGenerate = vi.fn();
const mockCreatePattern = vi.fn();
const mockUpdatePattern = vi.fn();
const mockPlatoonsEnabled = vi.fn((): boolean => false);
const mockAutoGenerateWeeks = vi.fn((): number | null => null);
vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getPatterns: (...a: unknown[]) => mockGetPatterns(...a) as unknown,
    getTemplates: (...a: unknown[]) => mockGetTemplates(...a) as unknown,
    generateShiftsFromPattern: (...a: unknown[]) => mockGenerate(...a) as unknown,
    createPattern: (...a: unknown[]) => mockCreatePattern(...a) as unknown,
    updatePattern: (...a: unknown[]) => mockUpdatePattern(...a) as unknown,
  },
}));

vi.mock('../../modules/scheduling/store/schedulingStore', () => ({
  useSchedulingStore: () => ({
    members: [],
    loadMembers: vi.fn(),
    platoonsEnabled: mockPlatoonsEnabled(),
    autoGenerateWeeks: mockAutoGenerateWeeks(),
    loadSettings: vi.fn(),
  }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]): void => {
      mockToastSuccess(...a);
    },
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
  },
}));

import PatternsTab from './PatternsTab';

const PATTERN = {
  id: 'pat-1',
  name: 'A-Shift 24/48',
  pattern_type: 'platoon' as const,
  template_id: 'tpl-1',
  days_on: 1,
  days_off: 2,
  rotation_days: 3,
  start_date: '2026-10-01',
  is_active: true,
};

const TEMPLATE = {
  id: 'tpl-1',
  name: 'Day Shift A',
  start_time_of_day: '07:00',
  end_time_of_day: '19:00',
  is_active: true,
};

beforeEach(() => {
  mockPlatoonsEnabled.mockReset();
  mockPlatoonsEnabled.mockReturnValue(false);
  mockAutoGenerateWeeks.mockReset();
  mockAutoGenerateWeeks.mockReturnValue(null);
  mockGetPatterns.mockReset();
  mockGetPatterns.mockResolvedValue([PATTERN]);
  mockGetTemplates.mockReset();
  mockGetTemplates.mockResolvedValue([TEMPLATE]);
  mockGenerate.mockReset();
  mockGenerate.mockResolvedValue({ shifts_created: 11 });
  mockCreatePattern.mockReset();
  mockCreatePattern.mockResolvedValue({ ...PATTERN, id: 'pat-2' });
  mockUpdatePattern.mockReset();
  mockUpdatePattern.mockResolvedValue(PATTERN);
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
});

describe('PatternsTab', () => {
  it('names every field of a new pattern and says which mode is chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    const manual = screen.getByRole('button', { name: /Manual Setup/ });
    await user.click(manual);
    expect(manual).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Fire Dept Presets/ })).toHaveAttribute('aria-pressed', 'false');

    await user.selectOptions(screen.getByLabelText('Pattern Type'), 'platoon');
    for (const name of ['Days On', 'Days Off', 'Pattern Name *', 'Description']) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Shift Template *')).toBeInTheDocument();
    expect(screen.getByLabelText('Start Date *')).toBeInTheDocument();
    expect(screen.getByLabelText('End Date (optional)')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Pattern Type'), 'weekly');
    expect(screen.getByRole('group', { name: 'Active Days' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Sun' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('creates the Weekend Only preset as a weekly pattern with per-weekday shifts', async () => {
    mockGetTemplates.mockResolvedValue([
      TEMPLATE,
      { ...TEMPLATE, id: 'tpl-2', name: 'Night Shift A', start_time_of_day: '19:00', end_time_of_day: '07:00' },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(await screen.findByRole('button', { name: /Weekend Only/ }));

    expect(screen.getByLabelText('Pattern Name *')).toHaveValue('Weekend Only');
    await user.selectOptions(screen.getByLabelText(/Day Shift Template/), 'tpl-1');
    await user.selectOptions(screen.getByLabelText(/Night Shift Template/), 'tpl-2');
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-09');
    await user.click(screen.getByRole('button', { name: 'Create Pattern' }));

    expect(mockCreatePattern).toHaveBeenCalledWith({
      name: 'Weekend Only',
      description: expect.stringContaining('Friday night') as unknown,
      pattern_type: 'weekly',
      template_id: 'tpl-1',
      start_date: '2026-10-09',
      end_date: undefined,
      days_on: undefined,
      days_off: undefined,
      rotation_days: undefined,
      schedule_config: {
        weekday_shifts: { 0: ['day'], 5: ['night'], 6: ['day', 'night'] },
        weekdays: [0, 5, 6],
        day_template_id: 'tpl-1',
        night_template_id: 'tpl-2',
      },
    });
  });

  describe('a preset whose name promises a shift length', () => {
    const TWELVE = { ...TEMPLATE, duration_hours: 12 };
    const TWENTY_FOUR = {
      ...TEMPLATE,
      id: 'tpl-24',
      name: '24-hour tour',
      start_time_of_day: '07:00',
      end_time_of_day: '07:00',
      duration_hours: 24,
    };

    beforeEach(() => {
      mockGetTemplates.mockReset();
      mockGetTemplates.mockResolvedValue([TWELVE, TWENTY_FOUR]);
    });

    async function choose(preset: RegExp, templateId: string) {
      const user = userEvent.setup();
      renderWithRouter(<PatternsTab />);
      await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
      await user.click(await screen.findByRole('button', { name: preset }));
      await user.selectOptions(screen.getByLabelText('Shift Template *'), templateId);
      return user;
    }

    it('warns when a 24/48 is built on a 12-hour template', async () => {
      await choose(/24-Hour On \/ 48-Hour Off/, 'tpl-1');

      expect(screen.getByRole('status')).toHaveTextContent(
        /built on 24-hour shifts, but Day Shift A runs 12 hours, so each duty day gets one 12-hour shift/
      );
    });

    it('still lets the officer create it: halves are a real way to staff it', async () => {
      const user = await choose(/24-Hour On \/ 48-Hour Off/, 'tpl-1');
      await user.type(screen.getByLabelText('Start Date *'), '2026-10-09');
      await user.click(screen.getByRole('button', { name: 'Create Pattern' }));

      expect(mockCreatePattern).toHaveBeenCalledWith(expect.objectContaining({ template_id: 'tpl-1' }));
    });

    it('says nothing when the template matches', async () => {
      await choose(/24-Hour On \/ 48-Hour Off/, 'tpl-24');

      expect(screen.queryByText(/built on 24-hour shifts/)).not.toBeInTheDocument();
    });

    it('checks the 12-hour preset against 12 hours, not 24', async () => {
      await choose(/12-Hour Shifts/, 'tpl-24');

      expect(screen.getByRole('status')).toHaveTextContent(/built on 12-hour shifts, but 24-hour tour runs 24 hours/);
    });
  });

  describe('manual weekly pattern with separate day and night shifts', () => {
    const NIGHT_TEMPLATE = {
      ...TEMPLATE,
      id: 'tpl-2',
      name: 'Night Shift A',
      start_time_of_day: '19:00',
      end_time_of_day: '07:00',
    };

    beforeEach(() => {
      mockGetTemplates.mockReset();
      mockGetTemplates.mockResolvedValue([TEMPLATE, NIGHT_TEMPLATE]);
    });

    const openWeekendByHand = async (user: ReturnType<typeof userEvent.setup>) => {
      renderWithRouter(<PatternsTab />);
      await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
      await user.click(screen.getByRole('button', { name: /Manual Setup/ }));
      await user.selectOptions(screen.getByLabelText('Pattern Type'), 'weekly');
      // Defaults to Mon-Fri; switch to Sat and Sun.
      for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
        await user.click(screen.getByRole('button', { name: day }));
      }
      await user.click(screen.getByLabelText('Separate day and night shifts'));
      await user.type(screen.getByLabelText('Pattern Name *'), 'Weekends by hand');
      await user.type(screen.getByLabelText('Start Date *'), '2026-10-09');
    };

    it('sends the chosen shifts for each active day, defaulting a day to both', async () => {
      const user = userEvent.setup();
      await openWeekendByHand(user);

      const saturday = screen.getByRole('group', { name: 'Sat shifts' });
      await user.click(within(saturday).getByRole('button', { name: 'Day' }));
      expect(within(saturday).getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'false');

      await user.selectOptions(screen.getByLabelText(/Day Shift Template/), 'tpl-1');
      await user.selectOptions(screen.getByLabelText(/Night Shift Template/), 'tpl-2');
      await user.click(screen.getByRole('button', { name: 'Create Pattern' }));

      expect(mockCreatePattern).toHaveBeenCalledWith(
        expect.objectContaining({
          pattern_type: 'weekly',
          template_id: 'tpl-1',
          schedule_config: {
            weekdays: [0, 6],
            weekday_shifts: { 0: ['day', 'night'], 6: ['night'] },
            day_template_id: 'tpl-1',
            night_template_id: 'tpl-2',
          },
        })
      );
    });

    it('refuses a day with neither shift chosen', async () => {
      const user = userEvent.setup();
      await openWeekendByHand(user);

      const sunday = screen.getByRole('group', { name: 'Sun shifts' });
      await user.click(within(sunday).getByRole('button', { name: 'Day' }));
      await user.click(within(sunday).getByRole('button', { name: 'Night' }));
      await user.selectOptions(screen.getByLabelText(/Day Shift Template/), 'tpl-1');
      await user.selectOptions(screen.getByLabelText(/Night Shift Template/), 'tpl-2');
      await user.click(screen.getByRole('button', { name: 'Create Pattern' }));

      expect(mockToastError).toHaveBeenCalledWith('Choose Day, Night or both for every active day');
      expect(mockCreatePattern).not.toHaveBeenCalled();
    });

    it('will not let a night shift fall back to the day template', async () => {
      const user = userEvent.setup();
      await openWeekendByHand(user);

      await user.selectOptions(screen.getByLabelText(/Day Shift Template/), 'tpl-1');
      await user.click(screen.getByRole('button', { name: 'Create Pattern' }));

      expect(mockToastError).toHaveBeenCalledWith('Choose a night shift template');
      expect(mockCreatePattern).not.toHaveBeenCalled();
    });
  });

  describe('weekly pattern shifts in the list', () => {
    const WEEKEND = {
      ...PATTERN,
      id: 'pat-w',
      name: 'Weekend Only',
      pattern_type: 'weekly' as const,
      schedule_config: {
        weekdays: [0, 5, 6],
        weekday_shifts: { 5: ['night'], 6: ['day', 'night'], 0: ['day'] },
      },
    };

    it('names the shifts each covered weekday carries', async () => {
      mockGetPatterns.mockResolvedValue([WEEKEND]);
      renderWithRouter(<PatternsTab />);

      expect(await screen.findByText('Friday: Night')).toBeInTheDocument();
      expect(screen.getByText('Saturday: Day + Night')).toBeInTheDocument();
      expect(screen.getByText('Sunday: Day')).toBeInTheDocument();
      expect(screen.queryByText(/^Monday:/)).not.toBeInTheDocument();
    });

    it('ignores malformed weekday_shifts and keeps a plain weekly pattern as it was', async () => {
      mockGetPatterns.mockResolvedValue([
        {
          ...WEEKEND,
          schedule_config: { weekdays: [1], weekday_shifts: { 9: ['day'], x: ['night'], 1: 'day' } },
        },
      ]);
      renderWithRouter(<PatternsTab />);

      await screen.findByText('Weekend Only');
      expect(screen.queryByText('Weekly shifts')).not.toBeInTheDocument();
    });
  });

  it('describes the start date by what it does for the chosen pattern', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));

    await user.click(await screen.findByRole('button', { name: /Weekend Only/ }));
    expect(screen.getByText('Automatic generation starts on or after this date')).toBeInTheDocument();
    expect(screen.queryByText('The cycle begins counting from this date')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /24-Hour On \/ 48-Hour Off/ }));
    expect(screen.getByText('The cycle begins counting from this date')).toBeInTheDocument();
  });

  it('tells the officer about driver seats generation left unfilled', async () => {
    mockGenerate.mockResolvedValue({
      shifts_created: 11,
      driver_warnings: ['2026-10-04: driver seat left unfilled (no EVOC level for Engine 1)'],
    });
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Generate shifts from A-Shift 24/48' }));
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-01');
    await user.type(screen.getByLabelText('End Date *'), '2026-10-31');
    // Exactly one control is named "Generate", whatever the viewport.
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    expect(mockGenerate).toHaveBeenCalledWith('pat-1', { start_date: '2026-10-01', end_date: '2026-10-31' });
    expect(mockToastSuccess).toHaveBeenCalledWith('Generated 11 shifts');
    expect(mockToastError).toHaveBeenCalledWith(
      'One driver seat was left unfilled: 2026-10-04: driver seat left unfilled (no EVOC level for Engine 1)'
    );
  });

  it('explains a re-run that created nothing instead of reporting zero', async () => {
    mockGenerate.mockResolvedValue({ shifts_created: 0 });
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Generate Shifts' }));
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-01');
    await user.type(screen.getByLabelText('End Date *'), '2026-10-31');
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    expect(mockToastSuccess).toHaveBeenCalledWith(
      expect.stringMatching(/^No new shifts\. Dates already on the schedule/)
    );
    expect(mockToastError).not.toHaveBeenCalled();
  });
});

// A template that shifts or patterns use is deactivated rather than deleted.
// A pattern naming one still shows it; a new pattern is not offered it.
describe('PatternsTab with a deactivated template', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([{ ...TEMPLATE, is_active: false }]);
  });

  it('still names it on the pattern that uses it, and asks for inactive ones too', async () => {
    renderWithRouter(<PatternsTab />);

    expect(await screen.findByText(/Template: Day Shift A/)).toBeInTheDocument();
    expect(mockGetTemplates).toHaveBeenCalledWith({ active_only: false });
  });

  it('does not offer it to a new pattern', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(screen.getByRole('button', { name: /Manual Setup/ }));

    expect(within(screen.getByLabelText('Shift Template *')).queryByRole('option', { name: /Day Shift A/ })).toBeNull();
  });
});

// The server reports which patterns an inactive template is holding; the
// list says so, and only on those patterns.
describe('PatternsTab with a pattern held by an inactive template', () => {
  beforeEach(() => {
    mockGetPatterns.mockReset();
    mockGetPatterns.mockResolvedValue([
      { ...PATTERN, inactive_templates: ['Day Shift A'] },
      { ...PATTERN, id: 'pat-2', name: 'B-Shift 24/48', inactive_templates: [] },
    ]);
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([{ ...TEMPLATE, is_active: false }]);
  });

  it('warns that the pattern is not generating shifts', async () => {
    renderWithRouter(<PatternsTab />);

    const notices = await screen.findAllByRole('status');
    const held = notices.filter((n) =>
      n.textContent?.includes('Template inactive — this pattern is not generating shifts')
    );
    expect(held).toHaveLength(1);
    expect(held[0]).toHaveTextContent('Day Shift A');
  });

  it('does not offer Generate on the held pattern, which the server would refuse', async () => {
    renderWithRouter(<PatternsTab />);

    expect(await screen.findByRole('button', { name: 'Generate shifts from A-Shift 24/48' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate shifts from B-Shift 24/48' })).toBeEnabled();
  });
});

// W32-6: patterns were made and edited in two places, this section and a
// second form under Templates; only that one could edit. Editing lives here now.
describe('PatternsTab editing a pattern', () => {
  it('edits a pattern from its card and reloads the list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Edit A-Shift 24/48' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Pattern' });
    const name = within(dialog).getByLabelText(/^Name/);
    expect(name).toHaveValue('A-Shift 24/48');

    await user.clear(name);
    await user.type(name, 'A-Shift 24/48 (2027)');
    await user.click(within(dialog).getByRole('button', { name: 'Save Pattern' }));

    expect(mockUpdatePattern).toHaveBeenCalledWith(
      'pat-1',
      expect.objectContaining({ name: 'A-Shift 24/48 (2027)', template_id: 'tpl-1', days_on: 1, days_off: 2 })
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Pattern updated');
    expect(mockGetPatterns).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog', { name: 'Edit Pattern' })).not.toBeInTheDocument();
  });

  // The list reloads behind the dialog after a partial save; the form must
  // keep what the officer typed and the flag on the refused field.
  it('keeps the dialog, its values and the flagged field after a partial save', async () => {
    const user = userEvent.setup();
    mockUpdatePattern
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'end_date', message: 'Invalid date format.' }] } },
      })
      .mockResolvedValue(PATTERN);
    // A fresh list per call, as the API returns, so the reload re-renders.
    mockGetPatterns.mockImplementation(() => Promise.resolve([{ ...PATTERN }]));
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Edit A-Shift 24/48' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Pattern' });
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Renamed');
    await user.click(within(dialog).getByRole('button', { name: 'Save Pattern' }));

    const end = within(dialog).getByLabelText(/^End Date/);
    await waitFor(() => expect(end).toHaveAccessibleDescription('Invalid date format.'));
    await waitFor(() => expect(mockGetPatterns).toHaveBeenCalledTimes(2));
    // Let the reload land before reading the form back.
    await screen.findByRole('button', { name: 'Edit A-Shift 24/48' });
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Renamed');
    expect(end).toHaveAccessibleDescription('Invalid date format.');
    expect(mockToastSuccess).not.toHaveBeenCalledWith('Pattern updated');
  });

  it("warns in the edit form when the pattern's template is inactive", async () => {
    const user = userEvent.setup();
    mockGetPatterns.mockResolvedValue([{ ...PATTERN, inactive_templates: ['Day Shift A'] }]);
    mockGetTemplates.mockResolvedValue([{ ...TEMPLATE, is_active: false }]);
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Edit A-Shift 24/48' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Pattern' });
    expect(dialog).toHaveTextContent('Template inactive — this pattern is not generating shifts');
  });
});

describe('PatternsTab pausing a pattern', () => {
  it('pauses an active pattern and does not offer Generate on a paused one', async () => {
    const user = userEvent.setup();
    mockGetPatterns.mockReset();
    mockGetPatterns.mockResolvedValueOnce([PATTERN]).mockResolvedValue([{ ...PATTERN, is_active: false }]);
    renderWithRouter(<PatternsTab />);

    await screen.findByRole('button', { name: 'Generate shifts from A-Shift 24/48' });
    // The first pattern opens on load, so its Pause button is already showing.
    await user.click(screen.getByRole('button', { name: 'Pause A-Shift 24/48' }));

    expect(mockUpdatePattern).toHaveBeenCalledWith('pat-1', { is_active: false });
    expect(await screen.findByRole('button', { name: 'Resume A-Shift 24/48' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate shifts from A-Shift 24/48' })).toBeDisabled();
  });

  // The refresh after a pause replaced the whole list with a spinner, so the
  // page lost its scroll position and the next card jumped under the pointer.
  it('keeps the list on screen while it refreshes', async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => undefined;
    mockGetPatterns.mockReset();
    mockGetPatterns
      .mockResolvedValueOnce([PATTERN])
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    renderWithRouter(<PatternsTab />);

    await user.click(await screen.findByRole('button', { name: 'Pause A-Shift 24/48' }));
    await waitFor(() => expect(mockGetPatterns).toHaveBeenCalledTimes(2));

    expect(screen.queryByText('Loading shift patterns…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause A-Shift 24/48' })).toBeInTheDocument();
    release([{ ...PATTERN, is_active: false }]);
    expect(await screen.findByRole('button', { name: 'Resume A-Shift 24/48' })).toBeInTheDocument();
  });
});

// Pausing a pattern sets it inactive, and the list endpoint answers active
// patterns only unless asked. The list asked without the flag, so pausing a
// pattern made it vanish, and its Resume could not be reached from here.
describe('PatternsTab with a paused pattern', () => {
  const PAUSED = { ...PATTERN, id: 'pat-paused', name: 'Summer Reserve Rotation', is_active: false };

  beforeEach(() => {
    mockGetPatterns.mockReset();
    // As the server does: inactive patterns only when asked for.
    mockGetPatterns.mockImplementation((params?: { active_only?: boolean }) =>
      Promise.resolve(params?.active_only === false ? [PATTERN, PAUSED] : [PATTERN])
    );
  });

  // Pause and Resume sit in a card's details, and only the first card opens
  // on load, so open the paused one the way an officer would.
  const openPausedCard = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: /Summer Reserve Rotation/, expanded: false }));
  };

  it('lists it, badged Paused, with Resume', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    expect(await screen.findByText('Summer Reserve Rotation')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
    await openPausedCard(user);
    expect(screen.getByRole('button', { name: 'Resume Summer Reserve Rotation' })).toBeInTheDocument();
  });

  it('resumes it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);

    await openPausedCard(user);
    await user.click(screen.getByRole('button', { name: 'Resume Summer Reserve Rotation' }));

    expect(mockUpdatePattern).toHaveBeenCalledWith('pat-paused', { is_active: true });
  });
});

describe('a new pattern generates what the form says', () => {
  const NIGHT = {
    ...TEMPLATE,
    id: 'tpl-2',
    name: 'Night Shift A',
    start_time_of_day: '19:00',
    end_time_of_day: '07:00',
  };

  const openManual = async (type: string) => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(screen.getByRole('button', { name: /Manual Setup/ }));
    await user.selectOptions(screen.getByLabelText('Pattern Type'), type);
    await user.type(screen.getByLabelText('Pattern Name *'), 'New one');
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-01');
    await user.selectOptions(screen.getByLabelText('Shift Template *'), 'tpl-1');
    return user;
  };
  const create = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Create Pattern' }));

  it('works the cycle out from the days on and off, the numbers generation follows', async () => {
    const user = await openManual('platoon');
    await user.clear(screen.getByLabelText('Days On'));
    await user.type(screen.getByLabelText('Days On'), '4');
    await user.clear(screen.getByLabelText('Days Off'));
    await user.type(screen.getByLabelText('Days Off'), '4');
    expect(screen.getByText(/The rotation repeats every 8 days\./)).toBeInTheDocument();
    await create(user);
    expect(mockCreatePattern).toHaveBeenCalledWith(
      expect.objectContaining({ days_on: 4, days_off: 4, rotation_days: 8 })
    );
  });

  it('takes no days off as an answer, and refuses a blank', async () => {
    const user = await openManual('platoon');
    await user.clear(screen.getByLabelText('Days Off'));
    await create(user);
    expect(mockCreatePattern).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Days Off'), '0');
    await create(user);
    expect(mockCreatePattern).toHaveBeenCalledWith(
      expect.objectContaining({ days_on: 1, days_off: 0, rotation_days: 1 })
    );
  });

  it('asks for the dates of a Custom Dates pattern and sends them', async () => {
    const user = await openManual('custom');
    await create(user);
    expect(mockToastError).toHaveBeenCalledWith('Add at least one date');
    expect(mockCreatePattern).not.toHaveBeenCalled();

    for (const date of ['2026-12-25', '2026-10-31']) {
      await user.type(screen.getByLabelText('Shift Dates *'), date);
      await user.click(screen.getByRole('button', { name: 'Add date' }));
    }
    await create(user);
    expect(mockCreatePattern).toHaveBeenCalledWith(
      expect.objectContaining({
        pattern_type: 'custom',
        schedule_config: { dates: ['2026-10-31', '2026-12-25'] },
      })
    );
  });

  it('refuses a date the pattern would never reach', async () => {
    const user = await openManual('custom');
    await user.type(screen.getByLabelText('Shift Dates *'), '2026-09-30');
    await user.click(screen.getByRole('button', { name: 'Add date' }));
    await create(user);
    expect(mockToastError).toHaveBeenCalledWith("Sep 30, 2026 is outside the pattern's start and end dates");
    expect(mockCreatePattern).not.toHaveBeenCalled();
  });

  it('refuses a weekly pattern with no day chosen', async () => {
    const user = await openManual('weekly');
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) await user.click(screen.getByRole('button', { name: day }));
    await create(user);
    expect(mockToastError).toHaveBeenCalledWith('Choose at least one active day');
    expect(mockCreatePattern).not.toHaveBeenCalled();
  });

  it('will not build the night shifts of a rotation from the day template', async () => {
    mockGetTemplates.mockResolvedValue([TEMPLATE, NIGHT]);
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(await screen.findByRole('button', { name: /^6-Day Schedule/ }));
    await user.selectOptions(screen.getByLabelText(/Day Shift Template/), 'tpl-1');
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-01');
    await create(user);
    expect(mockToastError).toHaveBeenCalledWith('Choose a night shift template');
    expect(mockCreatePattern).not.toHaveBeenCalled();
  });

  it('says when the platoons do not share the cycle evenly', async () => {
    mockPlatoonsEnabled.mockReturnValue(true);
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(await screen.findByRole('button', { name: /^24-Hour On/ }));
    expect(screen.getByText('Exactly one platoon is on duty for each shift.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Number of platoons'), '2');
    expect(screen.queryByText('Exactly one platoon is on duty for each shift.')).not.toBeInTheDocument();
    expect(screen.getByText(/some shifts have no platoon on duty and are not created/)).toBeInTheDocument();
  });
});

describe('the pattern list', () => {
  it('shows the rotation generation follows, not the stored number', async () => {
    mockGetPatterns.mockResolvedValue([{ ...PATTERN, days_on: 1, days_off: 1, rotation_days: 3 }]);
    renderWithRouter(<PatternsTab />);
    expect(await screen.findByText('2 days')).toBeInTheDocument();
    expect(screen.queryByText('3 days')).not.toBeInTheDocument();
  });

  it('says it could not load instead of saying there are none', async () => {
    mockGetPatterns.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The shift patterns could not be loaded.');
    expect(screen.queryByText('No patterns yet')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('A-Shift 24/48')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('with automatic generation', () => {
  const NOTE = /Shifts are added automatically every day/;

  const createPattern = async () => {
    const user = userEvent.setup();
    renderWithRouter(<PatternsTab />);
    await user.click(await screen.findByRole('button', { name: 'New Pattern' }));
    await user.click(screen.getByRole('button', { name: /Manual Setup/ }));
    await user.type(screen.getByLabelText('Pattern Name *'), 'Weekdays');
    await user.selectOptions(screen.getByLabelText('Shift Template *'), 'tpl-1');
    await user.type(screen.getByLabelText('Start Date *'), '2026-10-09');
    await user.click(screen.getByRole('button', { name: 'Create Pattern' }));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Pattern created'));
  };

  it('says a pattern fills itself, and how far ahead', async () => {
    mockAutoGenerateWeeks.mockReturnValue(12);
    renderWithRouter(<PatternsTab />);
    expect(await screen.findByText('Shifts are added automatically every day, 12 weeks ahead.')).toBeInTheDocument();
  });

  it('says nothing when the setting is off', async () => {
    renderWithRouter(<PatternsTab />);
    await screen.findByText('A-Shift 24/48');
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it.each([
    ['paused', { is_active: false }],
    ['held by an inactive template', { inactive_templates: ['Day Shift A'] }],
    ['past its end date', { end_date: '2020-01-01' }],
  ])('does not claim it for a pattern that is %s', async (_why, change) => {
    mockAutoGenerateWeeks.mockReturnValue(12);
    mockGetPatterns.mockResolvedValue([{ ...PATTERN, ...change }]);
    renderWithRouter(<PatternsTab />);
    await screen.findByText('A-Shift 24/48');
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('reports the shifts made as the pattern was saved, and the seats left empty', async () => {
    mockCreatePattern.mockResolvedValue({
      ...PATTERN,
      auto_generated: { shifts_created: 48, driver_warnings: [], seat_warnings: ['2026-10-09: Jo not seated'] },
    });
    await createPattern();
    expect(mockToastSuccess).toHaveBeenCalledWith('Generated 48 shifts');
    expect(mockToastError).toHaveBeenCalledWith('One member was not seated: 2026-10-09: Jo not seated');
  });

  it('says why no shifts were made', async () => {
    mockCreatePattern.mockResolvedValue({
      ...PATTERN,
      auto_generated: { shifts_created: 0, error: 'Unable to generate shifts. No template.' },
    });
    await createPattern();
    expect(mockToastError).toHaveBeenCalledWith('Unable to generate shifts. No template.');
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
  });

  it('reports only the pattern when nothing was generated with it', async () => {
    mockCreatePattern.mockResolvedValue({ ...PATTERN, auto_generated: null });
    await createPattern();
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
    expect(mockToastError).not.toHaveBeenCalled();
  });
});
