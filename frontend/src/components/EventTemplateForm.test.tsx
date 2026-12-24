import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCourses = vi.fn();
const getUsers = vi.fn();
const getStaffingVocabulary = vi.fn();
const getFallbackPositionOptions = vi.fn();
const getVisibleEventTypesWithCategories = vi.fn();
vi.mock('../services/api', () => ({
  eventService: {
    getFallbackPositionOptions: (...args: unknown[]) => getFallbackPositionOptions(...args) as unknown,
    getVisibleEventTypesWithCategories: (...args: unknown[]) => getVisibleEventTypesWithCategories(...args) as unknown,
  },
  trainingService: { getCourses: (...args: unknown[]) => getCourses(...args) as unknown },
  userService: { getUsers: (...args: unknown[]) => getUsers(...args) as unknown },
  eventRequestService: {
    getStaffingVocabulary: (...args: unknown[]) => getStaffingVocabulary(...args) as unknown,
  },
}));
vi.mock('../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (rank: string) => rank }) }));
// The category, program, phase and requirement lists a template's links are
// picked from and checked against. Reset in the top-level beforeEach.
const linkage = vi.hoisted(() => {
  const initial: Record<string, unknown> = {};
  return { value: initial };
});
vi.mock('../hooks/useTrainingLinkageData', () => ({
  useTrainingLinkageData: () => linkage.value,
}));
const offering = (lists: {
  categories?: unknown[];
  programs?: unknown[];
  phases?: unknown[];
  requirements?: unknown[];
}) => ({
  categories: lists.categories ?? [],
  programs: lists.programs ?? [],
  phases: lists.phases ?? [],
  requirements: lists.requirements ?? [],
  requirementsLoaded: true,
  loaded: { categories: true, requirements: true, programs: true, phasesFor: 'prog-1' },
  settled: true,
});

import { EventTemplateForm } from './EventTemplateForm';
import type { EventTemplate, EventTemplateCreate, EventTemplateTrainingDetails } from '../types/event';

// Every block starts from these; a block that needs others installs them in
// its own beforeEach (pitfall #28).
beforeEach(() => {
  getCourses.mockReset();
  getCourses.mockResolvedValue([]);
  getUsers.mockReset();
  getUsers.mockResolvedValue([]);
  // Unreadable unless a block says otherwise: the form then draws no signup
  // sheet and a save leaves the template's stored roles alone.
  getStaffingVocabulary.mockReset();
  getStaffingVocabulary.mockRejectedValue(new Error('unavailable'));
  getFallbackPositionOptions.mockReset();
  getFallbackPositionOptions.mockResolvedValue([
    { id: 'pos-trustee', name: 'Trustee' },
    { id: 'pos-secretary', name: 'Secretary' },
  ]);
  getVisibleEventTypesWithCategories.mockReset();
  getVisibleEventTypesWithCategories.mockResolvedValue({
    visible_event_types: [],
    custom_event_categories: [
      { value: 'open_house', label: 'Open House', color: 'bg-blue-100' },
      { value: 'work_party', label: 'Work Party', color: 'bg-green-100' },
    ],
    visible_custom_categories: ['open_house'],
    membership_types: [
      { value: 'active', label: 'Active' },
      { value: 'senior', label: 'Senior' },
    ],
  });
  linkage.value = offering({});
});

describe('EventTemplateForm reminder audience', () => {
  it('persists the selected reminder audience in the template', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/template name/i), 'Department meeting');
    await user.click(screen.getByRole('button', { name: 'Reminders' }));
    await user.click(screen.getByLabelText('Send reminders'));
    await user.selectOptions(screen.getByLabelText(/who should receive reminders/i), 'all');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        send_reminders: true,
        reminder_target: 'all',
      })
    );
  });

  it('preserves intentional zero-minute check-in windows', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/template name/i), 'Starts on time');
    await user.click(screen.getByRole('button', { name: /check-in settings/i }));
    await user.selectOptions(screen.getByLabelText(/check-in window type/i), 'window');
    await user.type(screen.getByLabelText(/minutes before start/i), '0');
    await user.type(screen.getByLabelText(/minutes after end/i), '0');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        check_in_minutes_before: 0,
        check_in_minutes_after: 0,
      })
    );
  });

  it('defaults mandatory templates to all-member reminders', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/template name/i), 'Mandatory meeting');
    await user.click(screen.getByRole('button', { name: /rsvp & attendance/i }));
    await user.click(screen.getByLabelText(/mandatory attendance/i));
    await user.click(screen.getByRole('button', { name: /reminders/i }));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        is_mandatory: true,
        send_reminders: true,
        reminder_target: 'all',
      })
    );
  });

  it('defaults mandatory templates after reminders are enabled first', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/template name/i), 'Mandatory meeting');
    await user.click(screen.getByRole('button', { name: /reminders/i }));
    await user.click(screen.getByLabelText(/send reminders/i));
    await user.click(screen.getByRole('button', { name: /rsvp & attendance/i }));
    await user.click(screen.getByLabelText(/mandatory attendance/i));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        is_mandatory: true,
        send_reminders: true,
        reminder_target: 'all',
      })
    );
  });

  it('never submits the none audience when reminders are re-enabled on edit', async () => {
    // A template saved with reminders off persists reminder_target 'none'.
    // Re-checking "Send reminders" must submit a real audience, not 'none' —
    // 'none' with send_reminders true makes the scheduler silently send nothing.
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{
          id: 'template-2',
          organization_id: 'org-1',
          name: 'Reminders were off',
          event_type: 'business_meeting',
          requires_rsvp: false,
          is_mandatory: false,
          allow_guests: false,
          require_checkout: false,
          send_reminders: false,
          reminder_target: 'none',
          reminder_schedule: [24],
          is_active: true,
          created_at: '2026-08-14T00:00:00Z',
          updated_at: '2026-08-14T00:00:00Z',
        }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Reminders' }));
    await user.click(screen.getByLabelText('Send reminders'));
    // The audience select must show the value that will actually be submitted
    expect(screen.getByLabelText(/who should receive reminders/i)).toHaveValue('going');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        send_reminders: true,
        reminder_target: 'going',
      })
    );
  });

  it('does not re-enable reminders when they were explicitly disabled', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{
          id: 'template-1',
          organization_id: 'org-1',
          name: 'No reminders',
          event_type: 'business_meeting',
          requires_rsvp: false,
          is_mandatory: false,
          allow_guests: false,
          require_checkout: false,
          send_reminders: true,
          reminder_target: 'going',
          reminder_schedule: [24],
          is_active: true,
          created_at: '2026-08-14T00:00:00Z',
          updated_at: '2026-08-14T00:00:00Z',
        }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    await user.click(screen.getByLabelText(/send reminders/i));
    await user.click(screen.getByRole('button', { name: /rsvp & attendance/i }));
    await user.click(screen.getByLabelText(/mandatory attendance/i));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        is_mandatory: true,
        send_reminders: false,
        reminder_target: 'none',
      })
    );
  });
});

describe('EventTemplateForm clearing a field (workflow review W21)', () => {
  const template: EventTemplate = {
    id: 'tpl-1',
    organization_id: 'org-1',
    name: 'Monday Drill',
    event_type: 'training',
    default_title: 'Monday Night Drill',
    default_location: 'Station 1',
    default_duration_minutes: 120,
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    require_checkout: false,
    send_reminders: false,
    reminder_target: 'none',
    reminder_schedule: [],
    is_active: true,
    created_at: '2026-09-28T00:00:00Z',
    updated_at: '2026-09-28T00:00:00Z',
  };

  // An edit left out the fields it had emptied, and the update path reads an
  // omitted key as "leave alone": the old location and duration came back.
  it('sends a cleared field as null when editing, so the clear is saved', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={template} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.clear(screen.getByLabelText('Default Location'));
    await user.clear(screen.getByLabelText('Default Duration (minutes)'));
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ default_location: null, default_duration_minutes: null })
    );
  });

  // reminder_schedule is NOT NULL JSON, so an emptied schedule is an empty
  // list rather than null; omitting it kept the old schedule.
  it('sends an emptied reminder schedule as an empty list when editing', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...template, send_reminders: true, reminder_target: 'going', reminder_schedule: [168, 24] }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    await user.clear(screen.getByLabelText(/Reminder Schedule/));
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ reminder_schedule: [] }));
  });

  it('still leaves blank fields out when creating', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/template name/i), 'Bare');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    const sent = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('default_location');
    expect(sent).not.toHaveProperty('default_duration_minutes');
    expect(sent).not.toHaveProperty('reminder_schedule');
  });
});

// Forms review F-3: an empty submit was refused by the browser's required
// bubble, which vanished after a few seconds and was tied to no field.
describe('EventTemplateForm required name and save errors', () => {
  it('names a missing template name under the field and focuses it', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    const name = screen.getByRole('textbox', { name: 'Template Name' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter a name for the template.');
    expect(name).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('puts a 422 from a rejected save on the field it names', async () => {
    const onSubmit = vi.fn().mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'default_location', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Drill');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    const field = await screen.findByRole('textbox', { description: 'Value is too long.' });
    expect(field).toHaveAccessibleName('Default Location');
    expect(field).toHaveFocus();
  });

  it('shows any other failed save inside the form', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Server unavailable'));
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Drill');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
  });
});

// Owner decision 2026-11-20: a Training template stores the session's
// training details, edited in a Training Details section.
describe('EventTemplateForm training details', () => {
  const PUMP = {
    id: 'course-pump',
    organization_id: 'org-1',
    name: 'Pump Operations',
    code: 'PUMP',
    training_type: 'skills_practice',
    credit_hours: 2,
    expiration_months: 24,
    instructor: 'Owen Kittredge',
    max_participants: 40,
    active: true,
    created_at: '',
    updated_at: '',
  };
  const OWEN = { id: 'm-owen', username: 'okitt', first_name: 'Owen', last_name: 'Kittredge', status: 'active' };
  const PUMP_DETAILS: EventTemplateTrainingDetails = {
    course_mode: 'library',
    course_id: PUMP.id,
    course_name: null,
    course_code: null,
    training_type: 'skills_practice',
    credit_hours: 2,
    credit_hours_source: 'course',
    instructor_id: OWEN.id,
    instructor: 'Owen Kittredge',
    issues_certification: false,
    certification_number_prefix: null,
    issuing_agency: null,
    expiration_months: null,
  };
  const stored: EventTemplate = {
    id: 'tpl-1',
    organization_id: 'org-1',
    name: 'Pump Drill',
    event_type: 'training',
    default_title: 'Pump Drill',
    default_duration_minutes: 120,
    max_attendees: 12,
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    require_checkout: false,
    send_reminders: false,
    reminder_target: 'none',
    reminder_schedule: [],
    is_active: true,
    created_at: '',
    updated_at: '',
    training_details: PUMP_DETAILS,
  };

  beforeEach(() => {
    getCourses.mockReset();
    getCourses.mockResolvedValue([PUMP]);
    getUsers.mockReset();
    getUsers.mockResolvedValue([OWEN]);
  });

  const sent = (onSubmit: ReturnType<typeof vi.fn>) => onSubmit.mock.calls[0]?.[0] as EventTemplateCreate;
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Save Template' }));

  it('loads the Course Library and members only once the type is Training', async () => {
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.queryByRole('heading', { name: 'Training Details' })).not.toBeInTheDocument();
    expect(getCourses).not.toHaveBeenCalled();
    expect(getUsers).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Event Type'), 'training');
    expect(screen.getByRole('heading', { name: 'Training Details' })).toBeInTheDocument();
    await waitFor(() => expect(getCourses).toHaveBeenCalledTimes(1));
    expect(getUsers).toHaveBeenCalledTimes(1);
  });

  it('saves a new Training template with its whole training details', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Rope Rescue');
    await user.selectOptions(screen.getByLabelText('Event Type'), 'training');
    await user.click(screen.getByRole('radio', { name: /One-off course name/ }));
    await user.type(screen.getByLabelText(/^Course Name/), 'Rope Rescue Ops');
    await user.selectOptions(screen.getByLabelText(/Training Type/), 'refresher');
    await save(user);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        event_type: 'training',
        training_details: {
          course_mode: 'oneoff',
          course_id: null,
          course_name: 'Rope Rescue Ops',
          course_code: null,
          training_type: 'refresher',
          credit_hours: null,
          credit_hours_source: 'duration',
          instructor_id: null,
          instructor: null,
          issues_certification: false,
          certification_number_prefix: null,
          issuing_agency: null,
          expiration_months: null,
          category_id: null,
          program_id: null,
          phase_id: null,
          requirement_id: null,
          attendance_requirement_ids: [],
          counts_toward_certification: true,
          auto_create_records: true,
          require_completion_confirmation: false,
          approval_deadline_days: 7,
        },
      })
    );
  });

  // Owner decision 2026-11-23: the links and completion settings are kept.
  describe('links and completion settings', () => {
    const CATEGORY = { id: 'cat-1', name: 'Pumps', active: true };
    const PROGRAM = { id: 'prog-1', name: 'Driver/Operator', active: true };
    const PHASE = { id: 'phase-1', program_id: 'prog-1', phase_number: 1, name: 'Phase 1' };
    const ATTENDANCE = { id: 'att-1', name: 'Company drills', requirement_type: 'session_attendance', active: true };
    const linked: EventTemplate = {
      ...stored,
      training_details: {
        ...PUMP_DETAILS,
        category_id: CATEGORY.id,
        program_id: PROGRAM.id,
        phase_id: PHASE.id,
        attendance_requirement_ids: [ATTENDANCE.id],
        counts_toward_certification: false,
        auto_create_records: true,
        require_completion_confirmation: true,
        approval_deadline_days: 14,
      },
    };

    it('opens a stored template on its links and saves them back', async () => {
      linkage.value = offering({
        categories: [CATEGORY],
        programs: [PROGRAM],
        phases: [PHASE],
        requirements: [ATTENDANCE],
      });
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<EventTemplateForm initialData={linked} onSubmit={onSubmit} onCancel={vi.fn()} />);

      expect(await screen.findByRole('checkbox', { name: /Company drills/ })).toBeChecked();
      await save(user);

      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(sent(onSubmit).training_details).toEqual(
        expect.objectContaining({
          category_id: CATEGORY.id,
          program_id: PROGRAM.id,
          phase_id: PHASE.id,
          attendance_requirement_ids: [ATTENDANCE.id],
          counts_toward_certification: false,
          require_completion_confirmation: true,
          approval_deadline_days: 14,
        })
      );
    });

    it('leaves out a link no longer active, with a note', async () => {
      linkage.value = offering({ categories: [], programs: [PROGRAM], phases: [PHASE], requirements: [] });
      const onSubmit = vi.fn();
      const user = userEvent.setup();
      render(<EventTemplateForm initialData={linked} onSubmit={onSubmit} onCancel={vi.fn()} />);

      expect(
        await screen.findByText("This template's category is no longer offered, so Category starts empty.")
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "One of this template's Counts toward attendance requirements is no longer active, so it is left unticked."
        )
      ).toBeInTheDocument();
      await save(user);

      expect(sent(onSubmit).training_details).toEqual(
        expect.objectContaining({ category_id: null, program_id: PROGRAM.id, attendance_requirement_ids: [] })
      );
    });
  });

  it('leaves the key out of a new template of another type', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Monthly Meeting');
    await save(user);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('training_details');
  });

  it('clears them when an edited Training template becomes another type', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Event Type'), 'business_meeting');
    await save(user);

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ event_type: 'business_meeting', training_details: null })
    );
  });

  it('opens a stored template on its details, refreshed from the course', async () => {
    getCourses.mockResolvedValue([{ ...PUMP, credit_hours: 3 }]);
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await waitFor(() => expect(screen.getByLabelText(/Credit Hours/)).toHaveValue(3));
    expect(screen.getByLabelText(/^Course/, { selector: 'select' })).toHaveValue(PUMP.id);
    expect(screen.getByLabelText(/Lead Instructor/)).toHaveValue(OWEN.id);
    await save(user);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent(onSubmit).training_details).toEqual(
      expect.objectContaining({ course_id: PUMP.id, credit_hours: 3, credit_hours_source: 'course' })
    );
  });

  it('opens on No course yet, with a note, when the stored course is no longer listed', async () => {
    getCourses.mockResolvedValue([]);
    render(<EventTemplateForm initialData={stored} onSubmit={vi.fn()} onCancel={vi.fn()} />);

    expect(
      await screen.findByText(
        "This template's course is no longer in the Course Library, so the session starts on No course yet."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /No course yet/ })).toBeChecked();
  });

  it('pre-fills from a picked library course without touching Max Attendees', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm initialData={{ ...stored, training_details: null }} onSubmit={onSubmit} onCancel={vi.fn()} />
    );

    await user.click(screen.getByRole('radio', { name: /From the Course Library/ }));
    expect(await screen.findByRole('option', { name: 'PUMP - Pump Operations' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/^Course/, { selector: 'select' }), PUMP.id);
    expect(screen.getByLabelText(/Training Type/)).toHaveValue('skills_practice');
    expect(screen.getByLabelText(/Credit Hours/)).toHaveValue(2);
    await save(user);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent(onSubmit).max_attendees).toBe(12);
    expect(sent(onSubmit).training_details).toEqual(
      expect.objectContaining({
        course_mode: 'library',
        course_id: PUMP.id,
        credit_hours: 2,
        credit_hours_source: 'course',
        instructor_id: OWEN.id,
        issues_certification: true,
        expiration_months: 24,
      })
    );
  });

  // An edit saves the rest and keeps the stored training details (owner
  // single-save rule, 2026-11-05); only a create refuses outright.
  it('names a library choice with no course under Course, and saves the rest without the details', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm initialData={{ ...stored, training_details: null }} onSubmit={onSubmit} onCancel={vi.fn()} />
    );

    await user.click(screen.getByRole('radio', { name: /From the Course Library/ }));
    await save(user);

    expect(screen.getByLabelText(/^Course/, { selector: 'select' })).toHaveAccessibleDescription(
      'Choose a course from the Course Library.'
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('training_details');
    expect(onSubmit.mock.calls[0]?.[1]).toEqual({ keepOpen: true });
  });

  it("puts a 422 on a training detail's field", async () => {
    const onSubmit = vi.fn().mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'training_details.course_name', message: 'Value is too long.' }] },
      },
    });
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Ropes');
    await user.selectOptions(screen.getByLabelText('Event Type'), 'training');
    await user.click(screen.getByRole('radio', { name: /One-off course name/ }));
    await user.type(screen.getByLabelText(/^Course Name/), 'Ropes');
    await save(user);

    const field = await screen.findByRole('textbox', { description: /Value is too long\./ });
    expect(field).toHaveAccessibleName(/Course Name/);
  });
});

// Owner request 2026-12-11: an outreach template carries the volunteer signup
// sheet every event made from it opens.
describe('EventTemplateForm volunteer signup sheet', () => {
  const outreach: EventTemplate = {
    id: 'tpl-tour',
    organization_id: 'org-1',
    name: 'Station Tour',
    event_type: 'public_education',
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    require_checkout: false,
    send_reminders: false,
    reminder_target: 'going',
    reminder_schedule: [24],
    is_active: true,
    created_at: '',
    updated_at: '',
    staffing_roles: [
      { role: 'tour_guide', count: 2, essential: true },
      // Removed from the department's settings since the template was saved.
      { role: 'cook', count: 1, essential: true },
    ],
  };
  const submitted = (onSubmit: ReturnType<typeof vi.fn>) => onSubmit.mock.calls[0]?.[0] as EventTemplateCreate;

  beforeEach(() => {
    getStaffingVocabulary.mockResolvedValue({
      roles: [
        { value: 'tour_guide', label: 'Tour Guide' },
        { value: 'greeter', label: 'Greeter' },
      ],
      staffableEventTypes: ['public_education', 'fundraiser'],
    });
  });

  it('is offered only for a type that can open a sheet, and saves the roles added', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.type(screen.getByLabelText(/template name/i), 'Open House');
    await waitFor(() => expect(getStaffingVocabulary).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: 'Volunteer Sign-Up' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Event Type'), 'public_education');
    expect(await screen.findByRole('heading', { name: 'Volunteer Sign-Up' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add a role' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Role 1' }), 'greeter');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).staffing_roles).toEqual([{ role: 'greeter', count: 1 }]);
  });

  it("shows a template's roles, less one the department removed, and saves what is shown", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={outreach} onSubmit={onSubmit} onCancel={vi.fn()} />);

    expect(await screen.findByRole('combobox', { name: 'Role 1' })).toHaveValue('tour_guide');
    expect(screen.getByRole('spinbutton', { name: 'How many for role 1' })).toHaveValue(2);
    expect(screen.queryByRole('combobox', { name: 'Role 2' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).staffing_roles).toEqual([{ role: 'tour_guide', count: 2, essential: true }]);
  });

  it('clears the sheet with null when the last role is removed', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={outreach} onSubmit={onSubmit} onCancel={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Remove role 1' }));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).staffing_roles).toBeNull();
  });

  it('clears the sheet with null when the template moves to a type with no sheet', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={outreach} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await screen.findByRole('combobox', { name: 'Role 1' });

    await user.selectOptions(screen.getByLabelText('Event Type'), 'business_meeting');
    expect(screen.queryByRole('heading', { name: 'Volunteer Sign-Up' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).staffing_roles).toBeNull();
  });

  it("leaves the template's roles alone when the roles on offer cannot be read", async () => {
    getStaffingVocabulary.mockRejectedValue(new Error('offline'));
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={outreach} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await waitFor(() => expect(getStaffingVocabulary).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: 'Volunteer Sign-Up' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submitted(onSubmit)).not.toHaveProperty('staffing_roles');
    expect(submitted(onSubmit)).not.toHaveProperty('default_volunteer_setup_minutes');
  });

  // Owner decision, 2026-12-17: a template carries how long before the
  // start its volunteers are told to arrive.
  it("shows a template's volunteer setup time and saves the one picked", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...outreach, default_volunteer_setup_minutes: 30 }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    const setup = await screen.findByLabelText('Volunteer Setup');
    expect(setup).toHaveValue('30');
    await user.selectOptions(setup, '60');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).default_volunteer_setup_minutes).toBe(60);
  });

  it('keeps a stored setup time that is not one of the choices', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...outreach, default_volunteer_setup_minutes: 20 }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    expect(await screen.findByLabelText('Volunteer Setup')).toHaveValue('20');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).default_volunteer_setup_minutes).toBe(20);
  });

  it('clears the setup time with null when it is set back to none', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...outreach, default_volunteer_setup_minutes: 30 }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    await user.selectOptions(await screen.findByLabelText('Volunteer Setup'), '0');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).default_volunteer_setup_minutes).toBeNull();
  });
});

describe('EventTemplateForm restricted meeting', () => {
  const board: EventTemplate = {
    id: 'tpl-board',
    organization_id: 'org-1',
    name: 'Board meeting',
    event_type: 'business_meeting',
    default_location: 'Board Room',
    default_location_id: 'loc-board',
    default_location_details: 'Use the side entrance',
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    require_checkout: false,
    send_reminders: false,
    reminder_target: 'none',
    reminder_schedule: [],
    is_active: true,
    created_at: '',
    updated_at: '',
    is_restricted: true,
    // pos-new is one the positions list, perhaps cached, has not caught up
    // with. The server leaves removed positions out of what it sends.
    audience_position_ids: ['pos-trustee', 'pos-new'],
    attendance_mode: 'hybrid',
    virtual_meeting_url: 'https://meet.example.org/board',
  };
  const submitted = (onSubmit: ReturnType<typeof vi.fn>) => onSubmit.mock.calls[0]?.[0] as EventTemplateCreate;

  it('saves a new restricted template with the positions ticked', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.type(screen.getByLabelText(/template name/i), 'Trustees');
    await user.click(screen.getByLabelText(/only invited members/i));
    await user.click(await screen.findByLabelText('Trustee'));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit)).toEqual(
      expect.objectContaining({
        is_restricted: true,
        audience_position_ids: ['pos-trustee'],
        attendance_mode: 'in_person',
      })
    );
    expect(submitted(onSubmit)).not.toHaveProperty('virtual_meeting_url');
  });

  it('keeps a saved position its positions list does not show', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    expect(await screen.findByLabelText('Trustee')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).audience_position_ids).toEqual(['pos-trustee', 'pos-new']);
    expect(submitted(onSubmit).virtual_meeting_url).toBe('https://meet.example.org/board');
  });

  it('clears the positions when the template is opened up', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.click(screen.getByLabelText(/only invited members/i));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit)).toEqual(expect.objectContaining({ is_restricted: false, audience_position_ids: [] }));
  });

  it('saves where its final minutes publish, and opens on the place saved', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...board, minutes_publish_target: 'public' }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );
    const publishTo = screen.getByLabelText('When final minutes are approved, publish to');
    expect(publishTo).toHaveValue('public');
    await user.selectOptions(publishTo, 'both');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit).minutes_publish_target).toBe('both');
  });

  it('keeps an opened-up template on the default place', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{ ...board, minutes_publish_target: 'both' }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );
    await user.click(screen.getByLabelText(/only invited members/i));

    expect(screen.queryByLabelText('When final minutes are approved, publish to')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));
    expect(submitted(onSubmit).minutes_publish_target).toBe('none');
  });

  it('clears the room when the meeting goes virtual', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.click(screen.getByLabelText('Virtual'));
    expect(screen.queryByLabelText('Default Location')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit)).toEqual(
      expect.objectContaining({
        attendance_mode: 'virtual',
        default_location: null,
        default_location_id: null,
        default_location_details: null,
      })
    );
  });

  it('shows the https guidance for a link typed without one', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    const link = screen.getByLabelText('Meeting Link');
    await user.clear(link);
    await user.type(link, 'meet.example.org/board');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(link).toHaveAccessibleDescription(/full https:\/\/ address/i);
    // An edit saves the rest and keeps the stored link, flagged until fixed.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('virtual_meeting_url');
    expect(onSubmit.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ name: 'Board meeting' }));
    expect(onSubmit.mock.calls[0]?.[1]).toEqual({ keepOpen: true });
    expect(await screen.findByText('Template saved, except meeting link.', { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText('Meeting Link')).toHaveValue('meet.example.org/board');
  });

  it('drops the link when the meeting goes in person', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.click(screen.getByLabelText('In person'));
    expect(screen.queryByLabelText('Meeting Link')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit)).toEqual(
      expect.objectContaining({ attendance_mode: 'in_person', virtual_meeting_url: null })
    );
  });

  it('refuses a link that is not https', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={board} onSubmit={onSubmit} onCancel={vi.fn()} />);
    const link = screen.getByLabelText('Meeting Link');
    await user.clear(link);
    await user.type(link, 'http://meet.example.org');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('virtual_meeting_url');
    expect(link).toHaveAttribute('aria-invalid', 'true');
    expect(link).toHaveAccessibleDescription(/full https:\/\/ address/i);
  });

  it('clears a stored sheet when restricting, even with the roles unreadable', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <EventTemplateForm
        initialData={{
          ...board,
          event_type: 'public_education',
          is_restricted: false,
          audience_position_ids: [],
          staffing_roles: [{ role: 'greeter', count: 2, essential: true }],
          default_volunteer_setup_minutes: 30,
        }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );
    await waitFor(() => expect(getStaffingVocabulary).toHaveBeenCalledTimes(1));
    await user.click(screen.getByLabelText(/only invited members/i));
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(submitted(onSubmit)).toEqual(
      expect.objectContaining({ is_restricted: true, staffing_roles: null, default_volunteer_setup_minutes: null })
    );
  });

  it('offers no signup sheet on a restricted outreach template', async () => {
    getStaffingVocabulary.mockResolvedValue({
      roles: [{ value: 'greeter', label: 'Greeter' }],
      staffableEventTypes: ['public_education'],
    });
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    await user.selectOptions(screen.getByLabelText('Event Type'), 'public_education');
    expect(await screen.findByRole('heading', { name: 'Volunteer Sign-Up' })).toBeInTheDocument();
    await user.click(screen.getByLabelText(/only invited members/i));

    expect(screen.queryByRole('heading', { name: 'Volunteer Sign-Up' })).not.toBeInTheDocument();
  });
});

describe('EventTemplateForm audience rank mirrors', () => {
  beforeEach(() => {
    getFallbackPositionOptions.mockReset();
    getFallbackPositionOptions.mockResolvedValue([
      { id: 'pos-trustee', name: 'Trustee', slug: 'trustee' },
      { id: 'pos-ff', name: 'Firefighter', slug: 'firefighter', mirrors_rank: true },
    ]);
  });

  it('does not offer a rank mirror', async () => {
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByLabelText(/only invited members/i));

    expect(await screen.findByLabelText('Trustee')).toBeInTheDocument();
    expect(screen.queryByLabelText('Firefighter')).not.toBeInTheDocument();
  });

  it('shows a saved rank mirror so it can be removed', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    const saved: EventTemplate = {
      id: 'tpl-ff',
      organization_id: 'org-1',
      name: 'Crew meeting',
      event_type: 'business_meeting',
      requires_rsvp: false,
      is_mandatory: false,
      allow_guests: false,
      require_checkout: false,
      send_reminders: false,
      reminder_target: 'none',
      reminder_schedule: [],
      is_active: true,
      created_at: '',
      updated_at: '',
      is_restricted: true,
      audience_position_ids: ['pos-trustee', 'pos-ff'],
      attendance_mode: 'in_person',
      virtual_meeting_url: null,
    };
    render(<EventTemplateForm initialData={saved} onSubmit={onSubmit} onCancel={vi.fn()} />);

    const mirror = await screen.findByLabelText('Firefighter');
    expect(mirror).toBeChecked();
    await user.click(mirror);
    expect(screen.getByLabelText('Firefighter')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0]?.[0] as EventTemplateCreate).audience_position_ids).toEqual(['pos-trustee']);
  });
});

// Owner single-save rule (2026-11-05, docs/KNOWN_LIMITATIONS.md "Forms —
// Save With an Error"): an edit saves every field it can and keeps the
// refused one flagged; a create saves nothing until it is fixed.
describe('EventTemplateForm saves an edit around a refused field', () => {
  const stored: EventTemplate = {
    id: 'tpl-1',
    organization_id: 'org-1',
    name: 'Drill night',
    description: 'Weekly',
    event_type: 'business_meeting',
    requires_rsvp: false,
    is_mandatory: false,
    allow_guests: false,
    require_checkout: false,
    send_reminders: false,
    reminder_target: 'none',
    reminder_schedule: [],
    is_active: true,
    created_at: '',
    updated_at: '',
  };

  it('saves the rest of an edit with the name left blank', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.clear(screen.getByRole('textbox', { name: 'Template Name' }));
    await user.clear(screen.getByLabelText('Description'));
    await user.type(screen.getByLabelText('Description'), 'Monthly');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const body: unknown = onSubmit.mock.calls[0]?.[0];
    const options: unknown = onSubmit.mock.calls[0]?.[1];
    expect(body).not.toHaveProperty('name');
    expect(body).toEqual(expect.objectContaining({ description: 'Monthly' }));
    expect(options).toEqual({ keepOpen: true });
    const name = screen.getByRole('textbox', { name: 'Template Name' });
    expect(name).toHaveAccessibleDescription('Enter a name for the template.');
    expect(name).toHaveFocus();
    expect(screen.getByText('Template saved, except template name.', { exact: false })).toBeInTheDocument();
  });

  it('closes normally when nothing was refused', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[1]).toBeUndefined();
  });

  it('resends an edit without a field the server refused', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ loc: ['body', 'description'], msg: 'Too long' }] } },
      })
      .mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<EventTemplateForm initialData={stored} onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]?.[0]).not.toHaveProperty('description');
    expect(onSubmit.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ name: 'Drill night' }));
    expect(onSubmit.mock.calls[1]?.[1]).toEqual({ keepOpen: true });
    expect(await screen.findByLabelText('Description')).toHaveAccessibleDescription('Too long.');
  });

  it('still saves nothing on a create with a refused field', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.type(screen.getByRole('textbox', { name: 'Template Name' }), 'Board');
    await user.click(screen.getByLabelText('Virtual'));
    await user.type(screen.getByLabelText('Meeting Link'), 'meet.example.org');
    await user.click(screen.getByRole('button', { name: 'Save Template' }));

    expect(screen.getByLabelText('Meeting Link')).toHaveAccessibleDescription(/full https:\/\/ address/i);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('EventTemplateForm mandatory attendance and check-in', () => {
  it('opens the reminders it switches on, and switches none on when unticked', async () => {
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /rsvp & attendance/i }));
    const mandatory = screen.getByLabelText('Mandatory attendance');

    await user.click(mandatory);
    const reminders = await screen.findByLabelText('Send reminders');
    expect(reminders).toBeChecked();

    await user.click(reminders);
    await user.click(mandatory);
    expect(screen.getByLabelText('Send reminders')).not.toBeChecked();
  });

  it('takes the minutes before the start for a flexible window too', async () => {
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /check-in/i }));

    await user.selectOptions(screen.getByLabelText(/check-in window/i), 'flexible');

    expect(screen.getByLabelText('Minutes Before Start')).toBeInTheDocument();
    expect(screen.queryByLabelText('Minutes After End')).not.toBeInTheDocument();
  });
});

// The settings a template left out: an event made from it opened without them.
describe('EventTemplateForm event settings', () => {
  const stored: EventTemplate = {
    id: 'tpl-1',
    organization_id: 'org-1',
    name: 'Interest night',
    event_type: 'recruitment',
    custom_category: 'open_house',
    requires_rsvp: false,
    allowed_rsvp_statuses: ['going', 'maybe'],
    is_mandatory: true,
    mandatory_membership_types: ['senior'],
    allow_guests: false,
    require_checkout: false,
    allow_guest_check_in: true,
    guest_check_in_creates_prospect: true,
    send_reminders: false,
    reminder_target: 'none',
    reminder_schedule: [],
    is_active: true,
    created_at: '',
    updated_at: '',
  };
  const edit = (patch: Partial<EventTemplate> = {}) => {
    const onSubmit = vi.fn();
    render(<EventTemplateForm initialData={{ ...stored, ...patch }} onSubmit={onSubmit} onCancel={vi.fn()} />);
    return { onSubmit, user: userEvent.setup() };
  };
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Save Template' }));

  it('shows what the template keeps, and saves it back unchanged', async () => {
    const { onSubmit, user } = edit();

    expect(await screen.findByRole('option', { name: 'Open House' })).toBeInTheDocument();
    expect(screen.getByLabelText('Event Category')).toHaveValue('open_house');
    expect(screen.getByLabelText('Only these member types')).toBeChecked();
    expect(screen.getByLabelText('Senior')).toBeChecked();
    expect(screen.getByLabelText('Active')).not.toBeChecked();
    expect(screen.getByLabelText('Going')).toBeChecked();
    expect(screen.getByLabelText('Not Going')).not.toBeChecked();
    expect(screen.getByLabelText('Maybe')).toBeChecked();
    expect(screen.getByLabelText('Allow guest (non-member) sign-in')).toBeChecked();
    expect(screen.getByLabelText('Add guests to the prospective members pipeline')).toBeChecked();

    await save(user);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_category: 'open_house',
        allowed_rsvp_statuses: ['going', 'maybe'],
        is_mandatory: true,
        mandatory_membership_types: ['senior'],
        allow_guest_check_in: true,
        guest_check_in_creates_prospect: true,
      })
    );
  });

  it('sends null for what an edit takes away', async () => {
    const { onSubmit, user } = edit();
    await screen.findByRole('option', { name: 'Open House' });
    await user.selectOptions(screen.getByLabelText('Event Category'), '');
    await user.click(screen.getByLabelText('All members'));
    await user.click(screen.getByLabelText('Allow guest (non-member) sign-in'));
    expect(screen.queryByLabelText('Add guests to the prospective members pipeline')).not.toBeInTheDocument();

    await save(user);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_category: null,
        is_mandatory: true,
        mandatory_membership_types: null,
        allow_guest_check_in: false,
        guest_check_in_creates_prospect: false,
      })
    );
  });

  it('opens a mandatory template with no member types on All members', () => {
    edit({ mandatory_membership_types: null });
    expect(screen.getByLabelText('All members')).toBeChecked();
    expect(screen.queryByLabelText('Senior')).not.toBeInTheDocument();
  });

  it('keeps Mandatory as stored when no member type is ticked, and says why', async () => {
    const { onSubmit, user } = edit({ is_mandatory: false, mandatory_membership_types: null, requires_rsvp: true });
    await user.click(screen.getByLabelText('Mandatory attendance'));
    await user.click(screen.getByLabelText('Only these member types'));
    await user.click(screen.getByRole('button', { name: /rsvp & attendance/i }));
    await save(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('is_mandatory');
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('mandatory_membership_types');
    expect(onSubmit.mock.calls[0]?.[1]).toEqual({ keepOpen: true });
    // The folded section is opened, so the refusal can be seen and fixed.
    expect(await screen.findByLabelText('Active')).toHaveAccessibleDescription(
      'Select at least one member type, or choose All members.'
    );
  });

  it('never leaves members without an answer to give', async () => {
    const { user } = edit({ allowed_rsvp_statuses: ['going'] });
    expect(screen.getByLabelText('Going')).toBeDisabled();
    await user.click(screen.getByLabelText('Maybe'));
    expect(screen.getByLabelText('Going')).toBeEnabled();
  });

  it('shows a category and a member type the department has removed', async () => {
    edit({ custom_category: 'gone_category', mandatory_membership_types: ['gone_type'] });
    expect(await screen.findByLabelText('gone_type (not a current member type)')).toBeChecked();
    expect(screen.getByRole('option', { name: 'gone_category (no longer an event category)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Event Category')).toHaveValue('gone_category');
  });

  it('leaves blanks out of a new template', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<EventTemplateForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    await user.type(screen.getByLabelText(/template name/i), 'Plain');
    await save(user);

    const body: unknown = onSubmit.mock.calls[0]?.[0];
    expect(body).not.toHaveProperty('custom_category');
    expect(body).not.toHaveProperty('mandatory_membership_types');
    expect(body).toEqual(
      expect.objectContaining({
        allowed_rsvp_statuses: ['going', 'not_going'],
        allow_guest_check_in: false,
        guest_check_in_creates_prospect: false,
      })
    );
  });
});
