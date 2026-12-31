/**
 * Tests for the cohort generation wizard.
 *
 * The preview step is what these protect: an officer must see every computed
 * date (and any that had to move) before fifteen events land on the department
 * calendar, and the edits they make there must reach the generate call.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'react-hot-toast';

const mockPreviewSchedule = vi.fn();
const mockCreateCohort = vi.fn();
const mockGetCourses = vi.fn();
const mockGetUsers = vi.fn();
const mockGetLocations = vi.fn();

vi.mock('../../services/api', () => ({
  courseCohortService: {
    previewSchedule: (...args: unknown[]) => mockPreviewSchedule(...args) as unknown,
    createCohort: (...args: unknown[]) => mockCreateCohort(...args) as unknown,
  },
  trainingService: {
    getCourses: (...args: unknown[]) => mockGetCourses(...args) as unknown,
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
  locationsService: {
    getLocations: (...args: unknown[]) => mockGetLocations(...args) as unknown,
  },
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import { CohortWizard } from './CohortWizard';

const course = {
  id: 'course-1',
  organization_id: 'org-1',
  name: 'Recruit School',
  training_type: 'orientation' as const,
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const preview = {
  course_id: 'course-1',
  course_name: 'Recruit School',
  start_date: '2026-09-08',
  timezone: 'America/New_York',
  suggested_blackout_dates: ['2026-11-26'],
  warnings: [],
  classes: [
    {
      course_class_id: 'cc1',
      sequence: 1,
      title: 'Orientation',
      scheduled_start: '2026-09-08T23:00:00Z',
      scheduled_end: '2026-09-09T02:00:00Z',
      warnings: [],
    },
    {
      course_class_id: 'cc2',
      sequence: 2,
      title: 'SCBA Operations',
      scheduled_start: '2026-09-09T23:00:00Z',
      scheduled_end: '2026-09-10T02:00:00Z',
      warnings: ['Moved from 2026-09-12 to 2026-09-14 — 2026-09-12 is a weekend.'],
    },
  ],
};

const advanceTo = async (user: ReturnType<typeof userEvent.setup>, step: 'schedule' | 'preview') => {
  await user.selectOptions(screen.getByLabelText('Course'), 'course-1');
  await user.click(screen.getByRole('button', { name: /Next/i }));
  if (step === 'preview') {
    await user.click(screen.getByRole('button', { name: /Next/i }));
  }
};

const rooms = [
  { id: 'loc-hall', name: 'Training Hall' },
  { id: 'loc-annex', name: 'Annex' },
];

beforeEach(() => {
  vi.clearAllMocks();
  // Reset, not just clear: a queued *Once value would survive clearAllMocks
  // into the next test (CLAUDE.md pitfall #28).
  [mockPreviewSchedule, mockCreateCohort, mockGetCourses, mockGetUsers, mockGetLocations].forEach((m) => m.mockReset());
  mockGetLocations.mockResolvedValue(rooms);
  mockGetCourses.mockResolvedValue([course]);
  mockGetUsers.mockResolvedValue([
    { id: 'u1', first_name: 'Dana', last_name: 'Reyes', email: 'dana@fd.org', status: 'active' },
  ]);
  mockPreviewSchedule.mockResolvedValue(preview);
});

describe('CohortWizard', () => {
  it('starts on the course step with the loaded courses', async () => {
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    expect(screen.getByRole('option', { name: /Recruit School/ })).toBeInTheDocument();
  });

  // W27-4: a course with an empty syllabus was offered and failed only at the
  // preview, under a hint saying the course must already have classes.
  it('offers only courses with classes on their syllabus', async () => {
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await screen.findByRole('option', { name: /Recruit School/ });
    expect(mockGetCourses).toHaveBeenCalledWith(true, { withClasses: true });
  });

  it('requires a course before advancing', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Next/i }));

    // Still on step one — no preview was requested.
    expect(mockPreviewSchedule).not.toHaveBeenCalled();
  });

  it('previews the schedule when leaving the schedule step', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await waitFor(() => {
      expect(mockPreviewSchedule).toHaveBeenCalledTimes(1);
    });
    const call = mockPreviewSchedule.mock.calls[0]?.[0] as {
      course_id: string;
      date_roll_policy: string;
    };
    expect(call.course_id).toBe('course-1');
    expect(call.date_roll_policy).toBe('none');
  });

  it('shows every computed class, and surfaces dates that had to move', async () => {
    mockPreviewSchedule.mockResolvedValue({ ...preview, timezone: 'UTC' });
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await waitFor(() => {
      expect(screen.getByText('Orientation')).toBeInTheDocument();
    });
    expect(screen.getByText('SCBA Operations')).toBeInTheDocument();
    // The zone named is the one the times are drawn in.
    expect(screen.getByText(/Times shown in America\/New_York/)).toBeInTheDocument();
    // The roll warning must be visible before anything is created.
    expect(screen.getByText(/Moved from 2026-09-12 to 2026-09-14/)).toBeInTheDocument();
  });

  it('offers the holidays inside the course span as blackout dates', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await waitFor(() => {
      expect(screen.getByText('Holidays in this range')).toBeInTheDocument();
    });
    // The date the chip carries is the date it must offer. A suggested
    // blackout is a bare calendar date; run through a timezone-aware
    // formatter it renders a day early west of UTC, so Thanksgiving is
    // offered as the 25th and ticking it blacks out the wrong day.
    expect(screen.getByRole('button', { name: 'Nov 26, 2026' })).toBeInTheDocument();
  });

  it('skipping a class removes it from the generated count', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await waitFor(() => {
      expect(screen.getByText(/2 classes from/)).toBeInTheDocument();
    });

    const skipBoxes = screen.getAllByLabelText('Skip this class');
    await user.click(skipBoxes[0] as HTMLElement);

    await waitFor(() => {
      expect(screen.getByText(/1 class from/)).toBeInTheDocument();
    });
  });

  it('sends skip overrides and the roster to the generate call', async () => {
    mockCreateCohort.mockResolvedValue({ id: 'co1', classes: [{ id: 'x' }] });
    const onComplete = vi.fn();
    const user = userEvent.setup();
    render(<CohortWizard onComplete={onComplete} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await waitFor(() => {
      expect(screen.getByText('Orientation')).toBeInTheDocument();
    });

    const skipBoxes = screen.getAllByLabelText('Skip this class');
    await user.click(skipBoxes[1] as HTMLElement);

    // Preview -> Roster
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await waitFor(() => {
      expect(screen.getByText(/Dana/)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('checkbox', { name: /Dana/i }));

    // Roster -> Confirm
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.click(screen.getByRole('button', { name: /Generate 1 class/i }));

    await waitFor(() => {
      expect(mockCreateCohort).toHaveBeenCalledTimes(1);
    });
    const payload = mockCreateCohort.mock.calls[0]?.[0] as {
      classes?: { course_class_id: string; skip: boolean }[];
      member_user_ids?: string[];
      course_id: string;
    };
    expect(payload.course_id).toBe('course-1');
    expect(payload.classes).toEqual([
      { course_class_id: 'cc2', skip: true, scheduled_start: undefined, scheduled_end: undefined },
    ]);
    expect(payload.member_user_ids).toEqual(['u1']);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('offers only current members on the roster step', async () => {
    mockGetUsers.mockResolvedValue([
      { id: 'u1', first_name: 'Dana', last_name: 'Reyes', email: 'dana@fd.org', status: 'active' },
      { id: 'u2', first_name: 'Pat', last_name: 'Ng', email: 'pat@fd.org', status: 'probationary' },
      { id: 'u3', first_name: 'Lee', last_name: 'Park', email: 'lee@fd.org', status: 'deceased' },
    ]);
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');
    await waitFor(() => {
      expect(screen.getByText('Orientation')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Next/i }));

    expect(await screen.findByRole('checkbox', { name: /Dana/i })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Pat/i })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Lee/i })).not.toBeInTheDocument();
  });

  // A shared station shows no email addresses.
  it('tells two members of the same name apart by their membership number', async () => {
    mockGetUsers.mockResolvedValue([
      { id: 'u1', first_name: 'Alex', last_name: 'Rivera', membership_number: '42', status: 'active' },
      { id: 'u2', first_name: 'Alex', last_name: 'Rivera', membership_number: '87', status: 'active' },
    ]);
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');
    await waitFor(() => {
      expect(screen.getByText('Orientation')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Next/i }));

    expect(await screen.findByRole('checkbox', { name: /Alex Rivera\s*#42/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Search members'), '87');
    expect(screen.getByRole('checkbox', { name: /Alex Rivera\s*#87/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /#42/ })).not.toBeInTheDocument();
  });

  it('cancels out of the wizard from the first step', async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={onCancel} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Cancel/i }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('CohortWizard rooms', () => {
  const roomPreview = {
    ...preview,
    classes: [
      {
        ...preview.classes[0],
        location_id: 'loc-hall',
        location_name: 'Training Hall',
        location_source: 'cohort',
        warnings: ['Location already booked: "Board Meeting"'],
      },
      { ...preview.classes[1], location_id: 'loc-hall', location_name: 'Training Hall', location_source: 'cohort' },
    ],
  };

  beforeEach(() => {
    mockPreviewSchedule.mockReset();
    mockPreviewSchedule.mockResolvedValue(roomPreview);
  });

  const toPreviewWithHall = async (user: ReturnType<typeof userEvent.setup>) => {
    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await user.selectOptions(screen.getByLabelText('Course'), 'course-1');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.selectOptions(await screen.findByLabelText(/^Room/), 'loc-hall');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await screen.findByText('Orientation');
  };

  it("sends the cohort's room to the preview and shows each class's room and clash", async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await toPreviewWithHall(user);

    expect(mockPreviewSchedule).toHaveBeenCalledWith(expect.objectContaining({ location_id: 'loc-hall' }));
    expect(screen.getAllByText("Training Hall — the cohort's room")).toHaveLength(2);
    expect(screen.getByText('Location already booked: "Board Meeting"')).toBeInTheDocument();
  });

  it('re-checks a class moved to another room, and generates it there', async () => {
    mockCreateCohort.mockResolvedValue({ id: 'co1', classes: [{ id: 'x' }, { id: 'y' }] });
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await toPreviewWithHall(user);

    await user.selectOptions(screen.getByLabelText('Room for Orientation'), 'loc-annex');

    await waitFor(() => expect(mockPreviewSchedule).toHaveBeenCalledTimes(2));
    expect(mockPreviewSchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({
        location_id: 'loc-hall',
        classes: [expect.objectContaining({ course_class_id: 'cc1', location_id: 'loc-annex', skip: false })],
      })
    );
    // The pick survives the re-check rather than being reset by it.
    expect(screen.getByLabelText('Room for Orientation')).toHaveValue('loc-annex');

    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.click(await screen.findByRole('button', { name: /Next/i }));
    expect(screen.getByText('Training Hall', { selector: 'dd' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Generate 2 classes/i }));

    await waitFor(() => expect(mockCreateCohort).toHaveBeenCalledTimes(1));
    expect(mockCreateCohort).toHaveBeenCalledWith(
      expect.objectContaining({
        location_id: 'loc-hall',
        classes: [expect.objectContaining({ course_class_id: 'cc1', location_id: 'loc-annex' })],
      })
    );
  });

  it('still generates without a room when the location list fails to load', async () => {
    mockGetLocations.mockReset();
    mockGetLocations.mockRejectedValue(new Error('down'));
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await advanceTo(user, 'preview');

    await screen.findByText('Orientation');
    expect(screen.queryByLabelText('Room for Orientation')).not.toBeInTheDocument();
  });
});

describe('CohortWizard cohort details (CC-2)', () => {
  beforeEach(() => {
    mockCreateCohort.mockReset();
    mockCreateCohort.mockResolvedValue({ id: 'co1', classes: [{ id: 'x' }, { id: 'y' }] });
  });

  const toConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
    // Preview -> Roster -> Confirm
    await screen.findByText('Orientation');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.click(await screen.findByRole('button', { name: /Next/i }));
  };

  it('sends description, notes, duration, RSVP and auto-record choices to the generate call', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText('Course'), 'course-1');
    await user.type(screen.getByLabelText(/^Description/), '  Fall academy  ');
    await user.type(screen.getByLabelText(/^Notes/), 'Bring turnouts');
    await user.click(screen.getByRole('button', { name: /Next/i }));

    await user.type(await screen.findByLabelText(/^Default class length/), '90');
    await user.click(screen.getByRole('button', { name: /Next/i }));

    // The preview is computed with the same default the classes will get.
    await waitFor(() => expect(mockPreviewSchedule).toHaveBeenCalledTimes(1));
    expect(mockPreviewSchedule).toHaveBeenCalledWith(expect.objectContaining({ default_duration_minutes: 90 }));

    await toConfirm(user);
    const rsvp = screen.getByRole('checkbox', { name: /Ask members to RSVP/i });
    const autoRecords = screen.getByRole('checkbox', { name: /Start an in-progress training record/i });
    expect(rsvp).toBeChecked();
    expect(autoRecords).toBeChecked();
    await user.click(rsvp);
    await user.click(autoRecords);

    await user.click(screen.getByRole('button', { name: /Generate 2 classes/i }));
    await waitFor(() => expect(mockCreateCohort).toHaveBeenCalledTimes(1));
    expect(mockCreateCohort).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Fall academy',
        notes: 'Bring turnouts',
        default_duration_minutes: 90,
        requires_rsvp: false,
        auto_create_records: false,
      })
    );
  });

  it('omits blank optional fields and sends the schema defaults for the switches', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await user.selectOptions(screen.getByLabelText('Course'), 'course-1');
    await user.type(screen.getByLabelText(/^Description/), '   ');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await toConfirm(user);
    await user.click(screen.getByRole('button', { name: /Generate 2 classes/i }));

    await waitFor(() => expect(mockCreateCohort).toHaveBeenCalledTimes(1));
    const payload = mockCreateCohort.mock.calls[0]?.[0] as Record<string, unknown>;
    // A create omits a blank field rather than sending "" (CLAUDE.md pitfall #1).
    expect(payload.description).toBeUndefined();
    expect(payload.notes).toBeUndefined();
    expect(payload.default_duration_minutes).toBeUndefined();
    expect(payload.requires_rsvp).toBe(true);
    expect(payload.auto_create_records).toBe(true);
  });

  it('refuses a default class length outside 1-1440 minutes before previewing', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByLabelText('Course')).toBeInTheDocument();
    });
    await user.selectOptions(screen.getByLabelText('Course'), 'course-1');
    await user.click(screen.getByRole('button', { name: /Next/i }));
    await user.type(await screen.findByLabelText(/^Default class length/), '2000');
    await user.click(screen.getByRole('button', { name: /Next/i }));

    expect(await screen.findByText(/between 1 and 1440 minutes/)).toBeInTheDocument();
    expect(mockPreviewSchedule).not.toHaveBeenCalled();
  });

  it('rebuilds the dates as soon as a holiday is ticked, and generates with it', async () => {
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByLabelText('Course');
    await advanceTo(user, 'preview');
    await user.click(await screen.findByRole('button', { name: 'Nov 26, 2026' }));

    await waitFor(() => expect(mockPreviewSchedule).toHaveBeenCalledTimes(2));
    expect(mockPreviewSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ blackout_dates: ['2026-11-26'] }));
    expect(await screen.findByRole('button', { name: 'Nov 26, 2026' })).toHaveAttribute('aria-pressed', 'true');

    await toConfirm(user);
    await user.click(screen.getByRole('button', { name: /Generate 2 classes/i }));
    await waitFor(() => expect(mockCreateCohort).toHaveBeenCalledTimes(1));
    expect(mockCreateCohort).toHaveBeenCalledWith(expect.objectContaining({ blackout_dates: ['2026-11-26'] }));
  });

  it('tells the officer what the generated cohort needs looking at', async () => {
    mockCreateCohort.mockResolvedValue({
      id: 'co1',
      classes: [{ id: 'x' }],
      warnings: ['Dana Reyes: they have not finished Firefighter I'],
    });
    const user = userEvent.setup();
    render(
      <>
        <Toaster />
        <CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />
      </>
    );
    await screen.findByLabelText('Course');
    await advanceTo(user, 'preview');
    await toConfirm(user);
    await user.click(screen.getByRole('button', { name: /Generate 2 classes/i }));

    expect(await screen.findByText('Dana Reyes: they have not finished Firefighter I')).toBeInTheDocument();
    expect(screen.getAllByText('Generated 1 class').length).toBeGreaterThan(0);
  });

  it('names the first and last class by date, not by syllabus order', async () => {
    const [first, second] = preview.classes;
    mockPreviewSchedule.mockResolvedValue({
      ...preview,
      classes: [{ ...first, scheduled_start: '2026-10-20T23:00:00Z', scheduled_end: '2026-10-21T02:00:00Z' }, second],
    });
    const user = userEvent.setup();
    render(<CohortWizard onComplete={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByLabelText('Course');
    await advanceTo(user, 'preview');
    await toConfirm(user);

    const values = screen.getAllByRole('definition').map((dd) => dd.textContent);
    expect(values.slice(-2)).toEqual([expect.stringContaining('Sep 9'), expect.stringContaining('Oct 20')]);
  });
});
