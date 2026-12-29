import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Officer's Guide — the training-shift beat of Chapter 3
 * ("For a driver or officer candidate, put them on a training shift"), on a
 * landscape tablet.
 *
 * Signed in as Capt. Robin Castillo, the shift's own officer, holding
 * scheduling.assign. Engine 2 seats four. Its day shift three days out has its
 * officer and two firefighters seated and the driver's seat open. The officer
 * ticks Driver/Operator training seat; the engine has no spare seat
 * (`spare_seats` 0), so the panel asks which crew seat the trainee uses and,
 * both firefighters' seats being held, who comes off. Lee Nakamura does (PUT
 * .../training-seats body asserted), and the board reads Officer, Driver
 * Trainer, Driving Candidate, Firefighter. From then on the shift carries
 * trainer_needed on the seat, as `_add_training_trainers` sets it, until Casey
 * Morgan, who holds Driver Trainer, takes the trainer's seat (POST body
 * asserted).
 *
 * Drew Larson, who is not enrolled in a program for the seat, is refused the
 * training seat with the backend's own words (`_not_in_training_refusal`,
 * behind `_safe_detail`'s "Unable to create assignment." prefix). Jamie Ortiz,
 * enrolled in the Driver/Operator program, takes it; the assignment comes
 * back as a training slot carrying Jamie's own program, which is what
 * `_settle_training_seat` writes whatever the form sent. Then Scheduling
 * Settings → General → Seat trainers, at the server's defaults. Jamie is a cleared
 * firefighter, so counts as crew in the seat given up (`counts_as_crew`).
 *
 * Scheduling schemas serialize snake_case (no alias generator); the shift
 * settings envelope is camelCase, as DEFAULT_SETTINGS is. Every name is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const DAY = zoneDay(3);
const STAMP = zoned(zoneDay(-30), 10, 0).toISOString();
const SHIFT_ID = 'shift-engine2-day';
const PROGRAM = { id: 'prog-driver', name: 'Driver/Operator Certification' };

const PERMISSIONS = [...TEST_USER.permissions, 'scheduling.assign', 'apparatus.view'];

const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};

interface Person {
  id: string;
  first: string;
  last: string;
}

const ROBIN: Person = { id: ME, first: 'Robin', last: 'Castillo' };
const SAM: Person = { id: 'u-sam', first: 'Sam', last: 'Okafor' };
const LEE: Person = { id: 'u-lee', first: 'Lee', last: 'Nakamura' };
const CASEY: Person = { id: 'u-casey', first: 'Casey', last: 'Morgan' };
const DREW: Person = { id: 'u-drew', first: 'Drew', last: 'Larson' };
const JAMIE: Person = { id: 'u-jamie', first: 'Jamie', last: 'Ortiz' };
const PEOPLE = [ROBIN, SAM, LEE, CASEY, DREW, JAMIE];
const nameOf = (p: Person) => `${p.first} ${p.last}`;

/** Holders of the driver seat's trainer card (Driver Trainer, the default). */
const DRIVER_TRAINERS = new Set([CASEY.id]);
/** Members with an active enrollment in a program whose target position is the driver's seat. */
const DRIVER_PROGRAM = new Map([[JAMIE.id, PROGRAM]]);

const REFUSAL =
  'Unable to create assignment. Member is not enrolled in an active training program for the Driver/Operator seat, so they cannot take its training seat';

const USERS = PEOPLE.map((p) => ({
  id: p.id,
  organization_id: ORG,
  username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
  email: `${p.first}.${p.last}@example.com`.toLowerCase(),
  first_name: p.first,
  middle_name: null,
  last_name: p.last,
  preferred_name: null,
  full_name: nameOf(p),
  display_name: null,
  membership_number: null,
  photo_url: null,
  status: 'active',
  membership_type: 'active',
  member_class: null,
  member_status: null,
  compliance_exempt: false,
  hire_date: null,
  rank: p === ROBIN ? 'captain' : 'firefighter',
  station: 'Station 2',
  platoon: null,
}));

const SEATS = ['officer', 'driver', 'firefighter', 'firefighter'].map((position) => ({
  position,
  required: true,
  allow_administrative_members: false,
}));

interface Seated {
  id: string;
  person: Person;
  position: string;
  is_training: boolean;
  training_program_id: string | null;
  training_program_name: string | null;
}

const state = {
  trainingSeats: [] as { position: string; in_place_of?: string }[],
  assignments: [
    { id: 'a-robin', person: ROBIN, position: 'officer' },
    { id: 'a-sam', person: SAM, position: 'firefighter' },
    { id: 'a-lee', person: LEE, position: 'firefighter' },
  ].map((a) => ({
    ...a,
    is_training: false,
    training_program_id: null,
    training_program_name: null,
  })) as Seated[],
};
const seatBodies: unknown[] = [];
const assignBodies: Record<string, unknown>[] = [];

const assignmentOf = (a: Seated) => ({
  id: a.id,
  organization_id: ORG,
  shift_id: SHIFT_ID,
  user_id: a.person.id,
  user_name: nameOf(a.person),
  position: a.position,
  outreach_role: null,
  outreach_role_label: null,
  assignment_status: 'confirmed',
  assigned_by: ME,
  confirmed_at: STAMP,
  notes: null,
  is_training: a.is_training,
  training_program_id: a.training_program_id,
  training_program_name: a.training_program_name,
  training_evaluator_id: null,
  training_evaluator_name: null,
  on_leave: false,
  created_at: STAMP,
  updated_at: STAMP,
});

/**
 * The training seats as `_enrich_shift_dict` and `_add_training_trainers`
 * build them: the driver's seat has a trainer card (Driver Trainer), so it is
 * a trainer's from the moment the training seat exists, and the first seated
 * card holder is named. Casey holds training.manage, and the department has
 * not reserved trainee reports for the shift's officer, so Casey could
 * finish the report.
 */
function trainingPositions() {
  return state.trainingSeats.map(({ position, in_place_of }) => {
    const trainer = state.assignments.find((a) => a.position === position && DRIVER_TRAINERS.has(a.person.id));
    return {
      position,
      seat: `training:${position}`,
      in_place_of: in_place_of ?? null,
      trainer_needed: !trainer,
      trainer_user_id: trainer ? trainer.person.id : null,
      trainer_name: trainer ? nameOf(trainer.person) : null,
      trainer_can_evaluate: Boolean(trainer),
    };
  });
}

function shiftOf() {
  return {
    id: SHIFT_ID,
    organization_id: ORG,
    shift_date: dayKey(DAY),
    start_time: zoned(DAY, 7, 0).toISOString(),
    end_time: zoned(DAY, 19, 0).toISOString(),
    apparatus_id: 'app-engine2',
    apparatus_name: 'Engine 2',
    apparatus_unit_number: 'Engine 2',
    apparatus_type: 'engine',
    platoon: null,
    positions: null,
    apparatus_positions: SEATS,
    training_positions: trainingPositions(),
    spare_seats: 0,
    min_staffing: 4,
    template_id: null,
    late_signup_until: null,
    station_id: 'station-2',
    shift_officer_id: ME,
    shift_officer_name: nameOf(ROBIN),
    color: null,
    notes: null,
    activities: null,
    is_outreach: false,
    outreach_roles: [],
    outreach_title: null,
    duty_type: 'in_station',
    attendee_count: state.assignments.length,
    roster: state.assignments.map((a) => ({
      assignment_id: a.id,
      user_id: a.person.id,
      user_name: nameOf(a.person),
      position: a.position,
      outreach_role: null,
      outreach_role_label: null,
      status: 'confirmed',
      is_training: a.is_training,
      crew_seat: a.is_training ? 'firefighter' : null,
      counts_as_crew: true,
    })),
    call_count: 0,
    total_hours: null,
    is_finalized: false,
    finalized_at: null,
    finalized_by: null,
    status: 'scheduled',
    cancelled_at: null,
    cancelled_by: null,
    cancellation_reason: null,
    created_at: STAMP,
    updated_at: STAMP,
    created_by: ME,
    checkin_open: false,
    signup_closed_reason: null,
    platoon_roster: [],
  };
}

const body = (request: Request) => request.postDataJSON() as Record<string, unknown>;

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) =>
    json(route, { settings: DEFAULT_SETTINGS, stored: true })
  );
  await page.route('**/api/v1/qualifications', (route) => json(route, { built_in: [], department: [] }));
  await page.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [shiftOf()]));
  await page.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  // The officer is already on the shift, so nothing here is theirs to claim.
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) return json(route, { [SHIFT_ID]: [] });
    return json(route, {
      positions: [],
      open_positions: [],
      is_excluded: false,
    });
  });
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/unavailable-members`, (route) =>
    json(route, { unavailable_user_ids: [], leave_requested_user_ids: [] })
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/attendance`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/my-attendance`, (route) => json(route, null));
  await page.route(`**/api/v1/equipment-checks/shifts/${SHIFT_ID}/checklists`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/training-seats`, (route) => {
    const sent = body(route.request());
    seatBodies.push(sent);
    state.trainingSeats = sent.positions as typeof state.trainingSeats;
    state.assignments = state.assignments.filter((a) => a.id !== sent.remove_assignment_id);
    return json(route, shiftOf());
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/assignments`, (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return json(route, state.assignments.map(assignmentOf));
    const sent = body(request);
    assignBodies.push(sent);
    const person = PEOPLE.find((p) => p.id === sent.user_id);
    const position = String(sent.position ?? '');
    if (!person) return json(route, { detail: 'Unable to create assignment. Member not found' }, 400);
    const base = position.startsWith('training:') ? position.slice('training:'.length) : null;
    const program = base === 'driver' ? DRIVER_PROGRAM.get(person.id) : undefined;
    // `_validate_assignment_candidate`: a training seat takes only a member
    // enrolled in a program for it. An officer assigning the real seat waives
    // the trainer rule, so Casey (or anyone qualified) is seated there.
    if (base && !program) return json(route, { detail: REFUSAL }, 400);
    const seated: Seated = {
      id: `a-${person.first.toLowerCase()}`,
      person,
      position,
      is_training: Boolean(base),
      training_program_id: program?.id ?? null,
      training_program_name: program?.name ?? null,
    };
    state.assignments.push(seated);
    return json(route, { ...assignmentOf(seated), evoc_warnings: [], overtime_warnings: [] }, 201);
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}`, (route) => json(route, shiftOf()));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 09-pipelines-officer-05-training-seats', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`/scheduling?shift=${SHIFT_ID}`);
  await settle(page);

  const panel = page.getByRole('dialog').filter({ hasText: 'Crew Board' }).first();
  const seats = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Training seats' }) });
  const onBoard = (person: Person) => panel.getByText(nameOf(person)).first();
  const note = seats.getByText('Driver/Operator trainer needed.');
  const search = panel.getByRole('textbox', { name: 'Search members' });
  const picker = panel.getByRole('listbox', { name: 'Select a member' });
  const assignButton = panel.getByRole('button', {
    name: 'Assign',
    exact: true,
  });

  const pickMember = async (person: Person) => {
    await tap(page, search);
    await search.fill('');
    await search.pressSequentially(person.first, { delay: 60 });
    await page.waitForTimeout(300);
    await picker.selectOption(person.id);
    await page.waitForTimeout(400);
    await centre(page, assignButton);
    await tap(page, assignButton);
  };

  await recordShots(page, '09-pipelines-officer-05-training-seats', async (shot) => {
    await shot('open', async () => {
      await panel.getByText('Crew Board').waitFor();
      await panel.getByText(nameOf(SAM)).first().waitFor();
      // The dialog focuses its first control, and a focus ring on Edit reads as a cue to press it.
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await page.waitForTimeout(2500);
      await centre(page, seats.getByRole('heading', { name: 'Training seats' }));
    });

    await shot('tick', async () => {
      const box = seats.getByRole('checkbox', {
        name: 'Driver/Operator training seat',
      });
      await page.waitForTimeout(600);
      await tap(page, box);
      await expect(box).toBeChecked();
      await centre(page, seats.getByText('This apparatus has no spare seat.'));
    });

    await shot('give', async () => {
      await choose(page, seats.getByLabel('The trainee uses'), 'firefighter');
      await page.waitForTimeout(1500);
      await choose(page, seats.getByLabel('That seat is taken. Who comes off the shift?'), 'a-lee');
    });

    await shot('confirm', async () => {
      await tap(page, seats.getByRole('button', { name: 'Add the training seat' }));
      const agree = page.getByRole('button', { name: 'Take them off' });
      await agree.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, agree);
      await agree.waitFor({ state: 'hidden' });
      // The dialog can close before the save has gone out.
      await expect
        .poll(() => seatBodies)
        .toEqual([
          {
            positions: [{ position: 'driver', in_place_of: 'firefighter' }],
            remove_assignment_id: 'a-lee',
          },
        ]);
    });

    await shot('board', async () => {
      const candidate = panel.getByRole('button', {
        name: 'Assign someone as Driving Candidate',
        exact: true,
      });
      await candidate.waitFor();
      await expect(panel.getByText(nameOf(LEE))).toHaveCount(0);
      await centre(page, candidate);
    });

    await shot('needed', async () => {
      await note.waitFor();
      await expect(seats.getByText('No designated trainer is in the Driver/Operator seat.')).toBeVisible();
      await centre(page, note);
    });

    await shot('rule', async () => {
      const driverSeat = panel.getByRole('button', {
        name: 'Assign someone as Driver Trainer',
        exact: true,
      });
      await centre(page, driverSeat);
      await page.waitForTimeout(1200);
      await centre(page, note);
    });

    await shot('assign', async () => {
      const driverSeat = panel.getByRole('button', {
        name: 'Assign someone as Driver Trainer',
        exact: true,
      });
      await centre(page, driverSeat);
      await tap(page, driverSeat);
      await expect(panel.locator('#assign-position')).toHaveValue('driver');
      await pickMember(CASEY);
      await page.getByText('Member assigned').first().waitFor();
      const sent = assignBodies.at(-1);
      if (sent?.user_id !== CASEY.id || sent.position !== 'driver')
        throw new Error(`trainer assignment ${JSON.stringify(sent)}`);
    });

    await shot('cleared', async () => {
      const trainer = seats.getByText(`Driver/Operator trainer: ${nameOf(CASEY)}`);
      await trainer.waitFor();
      await expect(note).toHaveCount(0);
      await centre(page, trainer);
    });

    await shot(
      'refused',
      async () => {
        const assignTrainee = panel.getByRole('button', {
          name: 'Assign someone as Driving Candidate',
          exact: true,
        });
        await centre(page, assignTrainee);
        await tap(page, assignTrainee);
        await expect(panel.locator('#assign-position')).toHaveValue('training:driver');
        await pickMember(DREW);
        await page.getByText(REFUSAL).first().waitFor();
        const sent = assignBodies.at(-1);
        if (sent?.user_id !== DREW.id || sent.position !== 'training:driver')
          throw new Error(`refused assignment ${JSON.stringify(sent)}`);
      },
      // A refusal stays up until it is closed, and would cover the crew board.
      async () => {
        await page.getByRole('button', { name: 'Close this notice' }).first().click();
        await page.getByText(REFUSAL).first().waitFor({ state: 'hidden' });
      }
    );

    await shot('enrolled', async () => {
      await page.waitForTimeout(600);
      await pickMember(JAMIE);
      await page.getByText('Member assigned').first().waitFor();
      const sent = assignBodies.at(-1);
      if (sent?.user_id !== JAMIE.id || sent.position !== 'training:driver')
        throw new Error(`trainee assignment ${JSON.stringify(sent)}`);
      await centre(page, onBoard(JAMIE));
    });

    await shot('counts', async () => {
      const filled = panel.getByText('4 assigned');
      await filled.first().waitFor();
      await centre(page, filled.first());
      await page.waitForTimeout(3500);
      await centre(page, onBoard(JAMIE));
    });

    await shot(
      'program',
      async () => {
        const offer = seats.getByRole('button', {
          name: `Make ${nameOf(CASEY)} the evaluator for ${nameOf(JAMIE)}’s report`,
        });
        await centre(page, offer);
      },
      async () => {
        await page.goto('/scheduling/admin/settings/general');
        await settle(page);
        // The General body loads after the shell; cut back only once it is drawn.
        await page.getByRole('heading', { name: 'Seat trainers' }).waitFor();
        await page.getByRole('combobox', { name: 'Driver/Operator trainer card' }).waitFor();
        await page.waitForTimeout(500);
      }
    );

    await shot('settings', async () => {
      const heading = page.getByRole('heading', { name: 'Seat trainers' });
      await heading.waitFor();
      await page.waitForTimeout(600);
      await centre(page, heading);
    });

    await shot('cards', async () => {
      const driverCard = page.getByRole('combobox', {
        name: 'Driver/Operator trainer card',
      });
      const officerCard = page.getByRole('combobox', {
        name: 'Officer trainer card',
      });
      await expect(driverCard).toHaveValue('driver_trainer');
      await expect(officerCard).toHaveValue('officer_trainer');
      await centre(page, page.getByText('Choose the qualification that makes a member a designated trainer'));
    });

    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
